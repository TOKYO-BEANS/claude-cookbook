#!/usr/bin/env node
// PreToolUse, PostToolUse & PostToolUseFailure hook of the Cookbook plugin:
// provider-guard (provider-guard-lib.mjs, recipes/provider-guardrails.md).
// Scoped strictly to T3 Code MCP tools, blocks malformed/oversized/burst calls
// before dispatch, and breaks recurring 4xx/auth/missing-cred/orphaned-bg retry
// loops. Keeps one small locked counter-only file per session under
// ~/.local/share/claude-cookbook/provider-guard/sessions (never prompts, args,
// or error text) and fails open on any internal error.
import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { safeReadRegularFileNoFollow, writeJsonAtomic } from "../skills/cookbook/scripts/lib/atomic-io.mjs";
import { MATCHER_RE, run } from "./provider-guard-lib.mjs";

const KEEP_MS = 14 * 86_400_000;
const MAX_STATE_BYTES = 16_384;
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 350;
const SLEEP_ARR = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(ms) {
  Atomics.wait(SLEEP_ARR, 0, 0, ms);
}

let out = null;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (typeof input?.tool_name === "string" && MATCHER_RE.test(input.tool_name)) {
    const dir = join(homedir(), ".local", "share", "claude-cookbook", "provider-guard", "sessions");
    const key = (session) => createHash("sha256").update(String(session)).digest("hex").slice(0, 40);
    const file = (session) => join(dir, `${key(session)}.json`);
    const lockFile = (session) => join(dir, `${key(session)}.lock`);

    const locked = (session, fn) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const lp = lockFile(session);
      const deadline = Date.now() + LOCK_WAIT_MS;
      let acquired = false;
      while (Date.now() <= deadline) {
        try {
          const fd = openSync(lp, "wx", 0o600);
          closeSync(fd);
          acquired = true;
          break;
        } catch (err) {
          if (err?.code !== "EEXIST") break;
          try {
            const st = lstatSync(lp);
            if (st.isFile() && Date.now() - st.mtimeMs > LOCK_STALE_MS) {
              unlinkSync(lp);
              continue;
            }
          } catch {
            // released concurrently
          }
          sleepMs(10);
        }
      }
      try {
        return fn();
      } finally {
        if (acquired) {
          try {
            unlinkSync(lp);
          } catch {
            // already removed
          }
        }
      }
    };

    const readState = (session) => {
      try {
        const res = safeReadRegularFileNoFollow(file(session), MAX_STATE_BYTES);
        if (!res.ok || !res.exists || !Buffer.isBuffer(res.buffer)) return {};
        const saved = JSON.parse(res.buffer.toString("utf8"));
        return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
      } catch {
        return {};
      }
    };
    const writeState = (session, state) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeJsonAtomic(file(session), state, 0o600);
      wrote = true;
    };
    let wrote = false;
    out = run({ input, env: process.env, io: { locked, readState, writeState } });
    // Sweep expired session/lock files outside the per-session lock.
    if (wrote) {
      const now = Date.now();
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json") && !name.endsWith(".lock")) continue;
        const p = join(dir, name);
        try {
          const st = lstatSync(p);
          if (st.isFile() && now - st.mtimeMs > KEEP_MS) rmSync(p, { force: true });
        } catch {
          // cleaned by another session
        }
      }
    }
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;
