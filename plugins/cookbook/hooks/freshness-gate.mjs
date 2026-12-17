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
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const KEEP_MS = 7 * 24 * 3_600_000;
const SYNC_EVERY_MS = 5 * 60_000;
let out = null;
try {
  const { PROVIDERS, START_BUDGET_MS, TOOL_BUDGET_MS, decide, normalize, render } = await import("./freshness-gate-lib.mjs");
  const { check, checkoutAt } = await import("../skills/cookbook/scripts/freshness.mjs");
  const { writeFileAtomic } = await import("../skills/cookbook/scripts/lib/atomic-io.mjs");
  const named = process.argv[process.argv.indexOf("--provider") + 1];
  const provider = process.argv.includes("--provider") && PROVIDERS.includes(named) ? named : "claude";
  const input = JSON.parse(readFileSync(0, "utf8"));
  const norm = normalize(input, provider);
  if (norm.kind && norm.session) {
    const now = Date.now();
    const dir = join(homedir(), ".local", "share", "claude-cookbook", "freshness", "state");
    const file = join(dir, `${createHash("sha256").update(`${provider}\n${norm.session}`).digest("hex").slice(0, 24)}.json`);
    let state = {};
    let had = true;
    try {
      state = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      had = false;
      state = {};
    }
    // The plugin folder this hook runs from: a Claude Code session's is named by its commit.
    const loadedRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    // An old Cookbook is brought up to date in the background, by this hook itself: nobody has
    // to remember the step (recipes/plugin-version.md) after a landing. At most once per five
    // minutes on this PC; the chat is told what it missed either way.
    let oldCookbook = false;
    const r = await decide({
      norm,
      now,
      state,
      delegate: String(process.env.T3CODE_THREAD_ID ?? "").startsWith("thread:delegated-task:"),
      locate: (path) => checkoutAt(path),
      check: async (path, { catchUp, kind }) => {
        const c = await check({ path, now, provider, loadedRoot, catchUp, budgetMs: kind === "start" ? START_BUDGET_MS : TOOL_BUDGET_MS });
        oldCookbook ||= Boolean(c.cb && !c.cb.error && ((c.cb.clone.behind ?? 0) > 0 || (c.cb.loaded?.behind ?? 0) > 0));
        return c;
      },
    });
    if (oldCookbook) {
      const stamp = join(dirname(dir), "sync-started");
      let lately = false;
      try {
        const age = now - statSync(stamp).mtimeMs;
        lately = age >= 0 && age < SYNC_EVERY_MS;
      } catch {
        lately = false;
      }
      if (!lately) {
        mkdirSync(dirname(stamp), { recursive: true, mode: 0o700 });
        // Written beside and renamed over: a link put at this name is replaced, never followed.
        writeFileAtomic(stamp, "", 0o600);
        spawn(process.execPath, [join(loadedRoot, "skills", "cookbook", "scripts", "freshness-setup.mjs"), "sync"], { detached: true, stdio: "ignore" }).unref();
      }
    }
    if (r.state !== state) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileAtomic(file, `${JSON.stringify(r.state)}\n`, 0o600);
      if (!had) {
        for (const name of readdirSync(dir)) {
          if (!/^[0-9a-f]{24}\.json$/.test(name)) continue;
          try {
            if (now - statSync(join(dir, name)).mtimeMs > KEEP_MS) unlinkSync(join(dir, name));
          } catch {
            // another chat's turn at it
          }
        }
      }
    }
    out = render(provider, provider === "gemini" ? String(input?.hookEventName ?? "") : String(input?.hook_event_name ?? ""), r);
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;
