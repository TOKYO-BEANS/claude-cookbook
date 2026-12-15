#!/usr/bin/env node
// Hook of the Cookbook plugin (SessionStart, UserPromptSubmit, PostToolUse): tells a session
// which model the budget asks for, and nothing about the account's usage (the figures are
// printed only when the script is run). A session start gets the advice; later events are silent
// until the advice changes, so a long turn hears it while it can still switch. After a tool, the
// bash gate in model-budget-gate.sh starts this file at most once per five minutes per session and
// never for a subagent, so a change is heard within minutes, not at the next tool call. Only a session
// start may read over the network (one read per ten minutes for all sessions); every other
// event uses a saved reading, the script's own or T3 Code's. The list of banked resets is used
// only while T3 Code's file shows it, and saved nowhere; in the minutes that file has none, a
// session keeps the advice it has, for an hour at most. It writes only its own state folder,
// and never fails a session: any error ends in silence and exit code 0.
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EVENTS = ["SessionStart", "UserPromptSubmit", "PostToolUse"];
const SESSION = /^[A-Za-z0-9_-]{1,80}$/;
const POINTER = "What to do with it: the Cookbook page recipes/model-budget.md.";
const KEEP_MS = 14 * 86400000;

const stdin = async () => {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
};

let budgetModPromise = null;
const loadBudgetMod = () => (budgetModPromise ??= import(new URL("../skills/cookbook/scripts/model-budget.mjs", import.meta.url)));

export async function runNote({ rawInput, home = homedir(), now = Date.now(), readUsage: readUsageOverride } = {}) {
  try {
    const input = JSON.parse(rawInput);
    const event = input?.hook_event_name;
    const id = input?.session_id;
    // A subagent's events are not the thread's: only the main session is told, and only it marks the advice as said.
    if (EVENTS.includes(event) && typeof id === "string" && SESSION.test(id) && !input.agent_id) {
      const { DEFAULT_MODELS, RULES, advice, decide, readUsage: defaultReadUsage } = await loadBudgetMod();
      const readUsageFn = readUsageOverride ?? defaultReadUsage;
      const sessions = join(home, ".local", "share", "model-budget", "sessions");
      const seenFile = join(sessions, `${id}.json`);
      let seen = null;
      let state = {};
      try {
        const saved = JSON.parse(readFileSync(seenFile, "utf8"));
        if (typeof saved?.key === "string") {
          seen = saved.key;
          state = saved;
        }
      } catch {
        // first event of this session
      }
      // Only a session start may read over the network; a prompt or a tool event uses a saved reading.
      const r = await readUsageFn({ home, now, cacheOnly: event !== "SessionStart" });
      const models = r.models ?? DEFAULT_MODELS;
      let text = "";
      // Only the advice goes into the session: no usage figures, times, counts or error text.
      if (!r.usage) {
        // Said at a session start, and once when a session's saved reading goes stale.
        if (event === "SessionStart" || seen !== "unknown") {
          text = "Model budget: unknown. Keep this thread's model.";
          mkdirSync(sessions, { recursive: true });
          writeFileSync(seenFile, JSON.stringify({ key: "unknown", at: now, resets: state.resets, lostAt: state.lostAt }));
        }
      } else {
        const d = decide(r.usage, now, { gemini: r.gemini?.usage ?? null, codex: r.codex?.usage ?? null, models });
        // Every input of the advice text is in the key, so a change of advice is always said,
        // and unmentioned families never trigger spurious "Model budget changed" notices.
        const base = [d.model, d.redeem?.id ?? "", d.wait?.until ?? "", d.held ? "held" : ""];
        const peerModel = d.model === "gemini" || d.model === "codex";
        const fableFlag = d.redeem ? d.fable?.afterRedeem : d.fable?.available;
        const fableState = d.model !== "wait" && !peerModel ? (fableFlag ? "fable-ok" : "fable-cap") : "";
        const gemState = !d.redeem && d.failover?.from !== "antigravity" && d.model !== "wait" && !peerModel && d.gemini?.available === true ? "gem-ok" : "";
        const cdxState = !d.redeem && d.failover?.from !== "codex" && d.model !== "wait" && !peerModel && d.codex?.available === true ? "cdx-ok" : "";
        const shownFamilies = new Set();
        if (d.redeem) {
          if (!d.held) shownFamilies.add("opus");
          if (d.model !== "wait") {
            if (d.fable?.afterRedeem) {
              shownFamilies.add("fable");
              shownFamilies.add("opus");
            } else {
              shownFamilies.add(d.model);
            }
          }
        } else if (peerModel) {
          shownFamilies.add(d.model);
        } else if (d.model !== "wait") {
          shownFamilies.add("opus");
          if (d.fable?.available) shownFamilies.add("fable");
          if (d.failover?.from !== "antigravity" && d.gemini?.available === true) shownFamilies.add("gemini");
          if (d.failover?.from !== "codex" && d.codex?.available === true) shownFamilies.add("codex");
        }
        const customSlugs = ["opus", "fable", "gemini", "codex"]
          .filter((k) => shownFamilies.has(k) && models[k]?.model && models[k].model !== DEFAULT_MODELS[k].model)
          .map((k) => `${k}:${models[k].model}`);
        const redeemKind = d.redeem ? `kind:${d.redeem.kind}` : "";
        const waitDrained = d.model === "wait"
          ? [d.gemini?.drained ? "gem-spent" : "", d.codex?.drained ? "cdx-spent" : ""].filter(Boolean).join("+")
          : "";
        const extra = [
          fableState,
          gemState,
          cdxState,
          !d.redeem && d.failover ? `${d.failover.from}>${d.failover.to}:${d.failover.model}` : "",
          ...customSlugs,
          redeemKind,
          waitDrained,
        ].filter(Boolean);
        const key = [...base, ...extra].join("|");
        const said = advice(d, models);
        const resets = r.usage.resetsRead === true;
        // T3 Code's file has the list of banked resets only in the minutes its own read of them got
        // through (none for ten minutes and more at times), and the script saves no copy: that file
        // is not signed. So the advice is held here instead. A change of advice that comes while the
        // list is missing waits until the list is back, for RULES.staleMs (an hour) at most, unless a
        // limit is spent; after the hour the resets are "not read" and the change is said. The
        // session's file says whether the list was read at its last event (resets) and, while it is
        // missing after having been read, since when (lostAt); both are kept current on every
        // event, said or not. It holds what was said, never the list.
        const before = Number.isFinite(state.lostAt) && state.lostAt <= now ? state.lostAt : undefined;
        const lostAt = resets ? undefined : state.resets === true ? now : before;
        const waits = event !== "SessionStart" && seen !== null && seen !== key && seen !== "unknown" && lostAt !== undefined && d.model !== "wait" && !d.held && now - lostAt < RULES.staleMs;
        if (!waits) {
          if (event === "SessionStart" || seen === null) text = `${said} ${POINTER}`;
          else if (seen !== key) text = `Model budget changed. ${said} ${POINTER}`;
        }
        if (text || state.resets !== resets || state.lostAt !== lostAt) {
          mkdirSync(sessions, { recursive: true });
          writeFileSync(seenFile, JSON.stringify({ key: text ? key : seen, at: text ? now : state.at, resets, lostAt }));
        }
      }
      const stdout = text ? `${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } })}\n` : "";
      if (event === "SessionStart") {
        // Two files a session (the note's and the gate's): about 1,600 in 14 days at the rate of 18
        // November 2026, so the cap stays well above what the folder holds.
        try {
          for (const name of readdirSync(sessions).slice(0, 5000)) {
            if (!/\.(json|gate)$/.test(name)) continue;
            const file = join(sessions, name);
            try {
              if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
            } catch {
              // another session may have deleted this file concurrently
            }
          }
        } catch {
          // cleanup failure must never drop already-chosen SessionStart advice
        }
      }
      return stdout;
    }
  } catch {
    // silent: a broken note must never stop a session
  }
  return "";
}

const isMain = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return fileURLToPath(import.meta.url) === resolve(process.argv[1]);
  }
};

if (isMain()) {
  const out = await runNote({ rawInput: await stdin() });
  if (out) process.stdout.write(out);
  process.exitCode = 0;
}
