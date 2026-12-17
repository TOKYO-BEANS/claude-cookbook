#!/usr/bin/env node
// PreToolUse hook of the Cookbook plugin: the artifact gate (artifact-gate-lib.mjs,
// recipes/owner-replies.md). Runs only on claude.ai artifact publishes and Claude Docs batches;
// reads the session transcript for the owner's own words and, for publish_files, the local page
// files it names. Writes nothing; fails open on any internal error.
import { readFileSync } from "node:fs";
import { safeReadRegularFileNoFollow } from "../skills/cookbook/scripts/lib/atomic-io.mjs";
import { decide, MATCHER_RE, ownerStance, ownerTexts } from "./artifact-gate-lib.mjs";

const MAX_PAGE_BYTES = 2_000_000;

// A regular file the call names, opened once (no symlink follow, size capped); "" otherwise.
const readSmall = (path) => {
  try {
    const res = safeReadRegularFileNoFollow(path, MAX_PAGE_BYTES);
    return res.ok && res.exists && Buffer.isBuffer(res.buffer) ? res.buffer.toString("utf8") : "";
  } catch {
    return "";
  }
};

let out = null;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const tool = String(input?.tool_name ?? "");
  if (MATCHER_RE.test(tool)) {
    let transcript = "";
    try {
      transcript = input.transcript_path ? readFileSync(input.transcript_path, "utf8") : "";
    } catch {
      transcript = "";
    }
    const stance = ownerStance(ownerTexts(transcript));
    out = decide({ tool, input: input.tool_input ?? {}, stance, readFile: readSmall });
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;
