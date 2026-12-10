#!/usr/bin/env node
// UserPromptSubmit and PreToolUse hook of the Cookbook plugin: intake (intake-lib.mjs,
// recipes/intake.md). At a chat's first message it says once whether the chat is the Inbox
// (dispatch the job) or a project chat (the fast path); before an Inbox chat launches the
// job's chat it checks the brief's parts. It keeps one small file per session under
// ~/.local/share/claude-cookbook/intake (that a session was told, never a message), and never
// fails a session: whatever goes wrong here, the message or the tool call goes ahead.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

const KEEP_MS = 14 * 86400000;
let out = null;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const dir = join(homedir(), ".local", "share", "claude-cookbook", "intake", "sessions");
  // Named by a hash of the session id: any id works, and none can name a path.
  const file = (session) => join(dir, `${createHash("sha256").update(String(session)).digest("hex").slice(0, 40)}.json`);
  const readState = (session) => {
    try {
      const saved = JSON.parse(readFileSync(file(session), "utf8"));
      return typeof saved?.at === "number" ? saved : {};
    } catch {
      return {};
    }
  };
  // A later message of a told session ends here, before the library (and the model budget it
  // reads for nothing) loads.
  const told = input?.hook_event_name === "UserPromptSubmit" && typeof input?.session_id === "string" && input.session_id !== "" && input.session_id.length <= 500 && typeof readState(input.session_id).at === "number";
  if (!told) {
    const { isIntakeDir, run } = await import("./intake-lib.mjs");
    const writeState = (session, state) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(session), JSON.stringify(state));
      const now = Date.now();
      // At most 5000 a call, from a random place, so every file is reached in time.
      const names = readdirSync(dir);
      const from = Math.floor(Math.random() * Math.max(names.length, 1));
      for (const name of [...names.slice(from), ...names.slice(0, from)].slice(0, 5000)) {
        const path = join(dir, name);
        try {
          if (name.endsWith(".json") && now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { force: true });
        } catch {
          // another session's cleanup removed it first
        }
      }
    };
    out = run({ input, env: process.env, io: { readState, writeState, isIntakeDir: (cwd) => isIntakeDir(cwd) } });
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;
