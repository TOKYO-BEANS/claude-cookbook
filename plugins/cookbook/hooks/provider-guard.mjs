#!/usr/bin/env node
// PreToolUse & PostToolUse hook of the Cookbook plugin: provider-guard
// (provider-guard-lib.mjs, recipes/provider-guardrails.md). Blocks malformed/oversized
// T3 MCP calls before dispatch and breaks recurring 4xx/auth/missing-cred/orphaned-bg
// retry loops immediately after a failed call. Keeps one small counter-only file per
// session under ~/.local/share/claude-cookbook/provider-guard/sessions (never prompts,
// args, or error text) and fails open on any internal error.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { safeReadRegularFileNoFollow, writeJsonAtomic } from "../skills/cookbook/scripts/lib/atomic-io.mjs";
import { MATCHER_RE, run } from "./provider-guard-lib.mjs";

const KEEP_MS = 14 * 86_400_000;
const MAX_STATE_BYTES = 8_192;

let out = null;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (typeof input?.tool_name === "string" && MATCHER_RE.test(input.tool_name)) {
    const dir = join(homedir(), ".local", "share", "claude-cookbook", "provider-guard", "sessions");
    const file = (session) =>
      join(dir, `${createHash("sha256").update(String(session)).digest("hex").slice(0, 40)}.json`);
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
      const now = Date.now();
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const p = join(dir, name);
        try {
          const st = lstatSync(p);
          if (st.isFile() && now - st.mtimeMs > KEEP_MS) rmSync(p, { force: true });
        } catch {
          // cleaned by another session
        }
      }
    };
    out = run({ input, env: process.env, io: { readState, writeState } });
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;
