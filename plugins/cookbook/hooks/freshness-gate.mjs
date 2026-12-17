#!/usr/bin/env node
// The freshness gate as a hook (recipes/freshness.md), one file for three providers:
//   Claude Code  hooks/hooks.json            node freshness-gate.mjs
//   Codex        ~/.codex/hooks.json         node freshness-gate.mjs --provider codex
//   Gemini       ~/.gemini/config/hooks.json node freshness-gate.mjs --provider gemini
// It tells a chat at its first message what its branch and Cookbook are behind and what changed
// lately, and refuses a first change while the branch is behind what landed
// (freshness-gate-lib.mjs decides, skills/cookbook/scripts/freshness.mjs measures). It never
// fails a session: whatever goes wrong here, it prints nothing and the call goes ahead.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { userHome } from "../skills/cookbook/scripts/recent-state.mjs";

const SELF = fileURLToPath(import.meta.url);
const KEEP_MS = 7 * 24 * 3_600_000;
const SYNC_EVERY_MS = 5 * 60_000;
const MAX_STATE_BYTES = 256_000;

// A step that keeps the gate's own notes. It may fail (a full disk, a home folder that is
// read-only or sandboxed) and must never take the answer with it.
const quietly = (step) => {
  try {
    step();
  } catch {
    // the answer stands without it
  }
};

// The commit check in the clone a folder is in, when that clone is one of ours: its row
// (freshness-setup.mjs installCommitHook), or null.
const commitHook = async (cwd, home) => {
  const { installCommitHook, ourClone } = await import("../skills/cookbook/scripts/freshness-setup.mjs");
  const git = ourClone(cwd);
  return git ? installCommitHook(git, { home }) : null;
};

const startSync = (root) => spawn(process.execPath, [join(root, "skills", "cookbook", "scripts", "freshness-setup.mjs"), "sync"], { detached: true, stdio: "ignore" }).unref();

// One hook call: what the provider's hook prints (an object), or null for nothing.
// `deps` replaces the measuring, card lookup, commit-check install and background sync in tests:
// { check, checkoutAt, startSync, sessionCard, commitHook }.
export async function gate({ input, provider = "claude", home = userHome(), now = Date.now(), delegate = false, threadId = "", loadedRoot = resolve(dirname(SELF), ".."), deps = null }) {
  const { PROMPT_MS, START_BUDGET_MS, TOOL_BUDGET_MS, decide, normalize, ownSessionOf, render } = await import("./freshness-gate-lib.mjs");
  const { safeReadRegularFileNoFollow, writeFileAtomic } = await import("../skills/cookbook/scripts/lib/atomic-io.mjs");
  const d = deps ?? { ...(await import("../skills/cookbook/scripts/freshness.mjs")), startSync, commitHook };
  const norm = normalize(input, provider);
  if (!norm.kind || !norm.session) return null;
  const dir = join(home, ".local", "share", "claude-cookbook", "freshness", "state");
  const file = join(dir, `${createHash("sha256").update(`${provider}\n${norm.session}`).digest("hex").slice(0, 24)}.json`);
  let state = {};
  let had = false;
  try {
    // Never through a link, never more than a note's size.
    const got = safeReadRegularFileNoFollow(file, MAX_STATE_BYTES);
    const saved = got.ok && got.exists ? JSON.parse(got.buffer.toString("utf8")) : null;
    if (saved !== null && typeof saved === "object" && !Array.isArray(saved)) {
      state = saved;
      had = true;
    }
  } catch {
    state = {};
  }
  // An old Cookbook is brought up to date in the background, by this hook itself: nobody has
  // to remember the step (recipes/plugin-version.md) after a landing. At most once per five
  // minutes on this PC; the chat is told what it missed either way.
  let oldCookbook = false;
  const r = await decide({
    norm,
    now,
    state,
    delegate,
    locate: (path) => d.checkoutAt(path),
    check: async (path, { catchUp, kind }) => {
      const c = await d.check({ path, home, now, provider, loadedRoot, catchUp, budgetMs: kind === "start" ? START_BUDGET_MS : TOOL_BUDGET_MS });
      oldCookbook ||= Boolean(c.cb && !c.cb.error && ((c.cb.clone?.behind ?? 0) > 0 || (c.cb.loaded?.behind ?? 0) > 0));
      return c;
    },
  });
  // Per-model steering card (recipes/model-guidance.md): rides the same start events for every
  // conversation (delegates and subagents included), tracked per own conversation id so a parent's
  // card never suppresses a child's. Any failure leaves the session and freshness note untouched.
  let card = null;
  let cardFile = "";
  let cardState = {};
  let hadCard = false;
  if (norm.kind === "start") {
    const ownSession = ownSessionOf(input, provider);
    if (ownSession) {
      cardFile = join(dir, `card-${createHash("sha256").update(`${provider}\n${ownSession}`).digest("hex").slice(0, 24)}.json`);
      try {
        const gotCard = safeReadRegularFileNoFollow(cardFile, MAX_STATE_BYTES);
        const savedCard = gotCard.ok && gotCard.exists ? JSON.parse(gotCard.buffer.toString("utf8")) : null;
        if (savedCard !== null && typeof savedCard === "object" && !Array.isArray(savedCard)) {
          cardState = savedCard;
          hadCard = true;
        }
      } catch {
        cardState = {};
      }
    }
    try {
      const pickCard = d.sessionCard ?? (await import("../skills/cookbook/scripts/guidance-lib.mjs")).sessionCard;
      card = await pickCard({ provider, input, state: cardState, threadId, root: loadedRoot, home, now, sub: norm.sub });
    } catch {
      card = null;
    }
  }
  // The commit check inside git, put into this chat's clone if it is not there yet (a new clone,
  // one made since the last install): nobody has to remember it. A clone where it cannot be put is
  // said, never left silent: to the chat itself (never a subagent), at most once per PROMPT_MS, like
  // the branch note.
  let gap = "";
  let rState = r.state;
  if (norm.kind === "start" && !norm.sub) {
    try {
      const row = d.commitHook ? await d.commitHook(norm.cwd, home) : null;
      const setup = `node ${join(loadedRoot, "skills", "cookbook", "scripts", "freshness-setup.mjs")}`;
      const what =
        row?.state === "custom"
          ? "this clone points git at its own hooks folder (core.hooksPath, husky or the like), which the Cookbook never writes; Spine's submit check still refuses a stale branch (recipes/freshness-commit.md)."
          : `Run \`${setup} install\`${row?.state === "conflict" ? " and do what it prints for this clone (two earlier hooks to merge by hand)" : ""}.`;
      if (row && row.state !== "wired") gap = `Freshness check (the Cookbook, recipes/freshness.md): the commit check (git hook) is NOT in this clone (${row.state}, ${row.file}), so a commit here is not measured. ${what}`;
    } catch {
      gap = "Freshness check (the Cookbook, recipes/freshness.md): whether the commit check (git hook) is in this clone could not be checked, so a commit here may not be measured. Run `freshness-setup.mjs status`.";
    }
    if (gap) {
      const at = Number(rState?.commitGapAt);
      if (Number.isFinite(at) && now - at >= 0 && now - at < PROMPT_MS) gap = "";
      else rState = { ...rState, commitGapAt: now };
    }
  }
  const context = [card?.text, r.context, gap].filter(Boolean).join("\n\n");
  // The answer first. Everything after this line only keeps notes: none of it may lose a refusal.
  const out = render(provider, provider === "gemini" ? String(input?.hookEventName ?? "") : String(input?.hook_event_name ?? ""), { deny: r.deny, context });
  if (oldCookbook) {
    quietly(() => {
      const stamp = join(dirname(dir), "sync-started");
      let lately = false;
      try {
        const age = now - statSync(stamp).mtimeMs;
        lately = age >= 0 && age < SYNC_EVERY_MS;
      } catch {
        lately = false;
      }
      if (lately) return;
      mkdirSync(dirname(stamp), { recursive: true, mode: 0o700 });
      // Written beside and renamed over: a link put at this name is replaced, never followed.
      writeFileAtomic(stamp, "", 0o600);
      d.startSync(loadedRoot);
    });
  }
  const wroteState = rState !== state;
  const wroteCard = Boolean(card && card.state !== cardState && cardFile);
  if (wroteState) {
    quietly(() => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileAtomic(file, `${JSON.stringify(rState)}\n`, 0o600);
    });
  }
  if (wroteCard) {
    quietly(() => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileAtomic(cardFile, `${JSON.stringify(card.state)}\n`, 0o600);
    });
  }
  if ((wroteState && !had) || (wroteCard && !hadCard)) {
    quietly(() => {
      for (const name of readdirSync(dir)) {
        if (!/^(?:card-)?[0-9a-f]{24}\.json$/.test(name)) continue;
        quietly(() => {
          if (now - statSync(join(dir, name)).mtimeMs > KEEP_MS) unlinkSync(join(dir, name));
        });
      }
    });
  }
  return out;
}

// Started as a program (a hook), not loaded by a test. When the paths cannot be compared, the
// file's own name decides: a hook that stays silent for that reason would be a gate that is off.
const invoked = () => {
  const arg = process.argv[1];
  if (!arg) return false;
  try {
    return realpathSync(SELF) === realpathSync(arg);
  } catch {
    return basename(arg) === basename(SELF);
  }
};

if (invoked()) {
  let out = null;
  try {
    const { PROVIDERS } = await import("./freshness-gate-lib.mjs");
    const named = process.argv[process.argv.indexOf("--provider") + 1];
    const provider = process.argv.includes("--provider") && PROVIDERS.includes(named) ? named : "claude";
    const input = JSON.parse(readFileSync(0, "utf8"));
    const threadId = String(process.env.T3CODE_THREAD_ID ?? "");
    out = await gate({ input, provider, threadId, delegate: threadId.startsWith("thread:delegated-task:") });
  } catch {
    out = null;
  }
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exitCode = 0;
}
