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
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

const startSync = (root) => spawn(process.execPath, [join(root, "skills", "cookbook", "scripts", "freshness-setup.mjs"), "sync"], { detached: true, stdio: "ignore" }).unref();

// One hook call: what the provider's hook prints (an object), or null for nothing.
// `deps` replaces the measuring and the background sync in tests: { check, checkoutAt, startSync }.
export async function gate({ input, provider = "claude", home = homedir(), now = Date.now(), delegate = false, loadedRoot = resolve(dirname(SELF), ".."), deps = null }) {
  const { START_BUDGET_MS, TOOL_BUDGET_MS, decide, normalize, render } = await import("./freshness-gate-lib.mjs");
  const { safeReadRegularFileNoFollow, writeFileAtomic } = await import("../skills/cookbook/scripts/lib/atomic-io.mjs");
  const d = deps ?? { ...(await import("../skills/cookbook/scripts/freshness.mjs")), startSync };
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
      const c = await d.check({ path, now, provider, loadedRoot, catchUp, budgetMs: kind === "start" ? START_BUDGET_MS : TOOL_BUDGET_MS });
      oldCookbook ||= Boolean(c.cb && !c.cb.error && ((c.cb.clone?.behind ?? 0) > 0 || (c.cb.loaded?.behind ?? 0) > 0));
      return c;
    },
  });
  // The answer first. Everything after this line only keeps notes: none of it may lose a refusal.
  const out = render(provider, provider === "gemini" ? String(input?.hookEventName ?? "") : String(input?.hook_event_name ?? ""), r);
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
  if (r.state !== state) {
    quietly(() => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileAtomic(file, `${JSON.stringify(r.state)}\n`, 0o600);
    });
    if (!had) {
      quietly(() => {
        for (const name of readdirSync(dir)) {
          if (!/^[0-9a-f]{24}\.json$/.test(name)) continue;
          quietly(() => {
            if (now - statSync(join(dir, name)).mtimeMs > KEEP_MS) unlinkSync(join(dir, name));
          });
        }
      });
    }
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
    out = await gate({ input, provider, delegate: String(process.env.T3CODE_THREAD_ID ?? "").startsWith("thread:delegated-task:") });
  } catch {
    out = null;
  }
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exitCode = 0;
}
