// One board look per session (duplicate-work audit #5, 17 December 2026): `board.mjs look` and
// `claim` stamp the look, and each owner-answers gate takes a fresh stamp in place of asking
// for the same look again. A stale, future-dated or missing stamp still stops the call.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EDIT_PASS_MS, LAUNCH_PASS_MS, decideAsk, decideEdit, decideLaunch, decidePrompt, listedAll, run as hookRun } from "../plugins/cookbook/hooks/owner-answers-lib.mjs";
import { openStore } from "../plugins/cookbook/hooks/owner-answers-store.mjs";
import { parseClaim, run as boardRun } from "../plugins/cookbook/skills/cookbook/scripts/board.mjs";
import { lookFile, markLook, parseLook, readLook } from "../plugins/cookbook/skills/cookbook/scripts/lib/look-stamp.mjs";

const NOW = Date.parse("2026-12-17T20:00:00Z");
const MIN = 60_000;
const SESSION = "6faa08ef-2f98-462f-81a6-c046ecd4b556";
const REPO = "tokyo-beans/claude-cookbook";
const env = { T3CODE_THREAD_ID: "mcp:launch:dea6f7ce18065e66" };
const ask = { session_id: SESSION, tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which one?" }] } };
const edit = { session_id: SESSION, tool_name: "Edit", tool_input: { file_path: "/x/a.mjs" } };
const launch = { session_id: SESSION, tool_name: "mcp__t3-code__t3_thread_launch", tool_input: { environmentId: "spine" } };
const prompt = { session_id: SESSION, hook_event_name: "UserPromptSubmit" };
const denied = (r) => r.output?.hookSpecificOutput?.permissionDecision === "deny";
const look = (at, repos = {}) => ({ at, repos });

const tmp = () => mkdtempSync(join(tmpdir(), "look-stamp-"));

test("start note: a fresh board look skips it; none or a stale one still tells it", () => {
  assert.equal(decidePrompt({ input: prompt, env, now: NOW, look: look(NOW - 5 * MIN) }).output, null);
  assert.ok(decidePrompt({ input: prompt, env, now: NOW }).output);
  assert.ok(decidePrompt({ input: prompt, env, now: NOW, look: look(NOW - EDIT_PASS_MS) }).output);
  assert.ok(decidePrompt({ input: prompt, env, now: NOW, look: look(NOW + 10 * MIN) }).output, "future-dated is no look");
});

test("question gate: a fresh board look passes; none or a stale one stops", () => {
  assert.ok(!denied(decideAsk({ input: ask, env, now: NOW, ledgerText: "", look: look(NOW - 20 * MIN) })));
  assert.ok(denied(decideAsk({ input: ask, env, now: NOW, ledgerText: "" })));
  assert.ok(denied(decideAsk({ input: ask, env, now: NOW, ledgerText: "", look: look(NOW - EDIT_PASS_MS - 1) })));
  assert.ok(denied(decideAsk({ input: ask, env, now: NOW, ledgerText: "", look: look(NOW + 10 * MIN) })), "future-dated is no look");
});

test("write gate: a fresh claim in this repository and a fresh thread list pass; anything less stops", () => {
  const listed = { threadListAt: NOW - 20 * MIN };
  const claimed = look(NOW - 20 * MIN, { [REPO]: NOW - 20 * MIN });
  assert.ok(!denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: claimed })));
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO })));
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, look: claimed })), "no thread list: step 1 not taken");
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: { threadListAt: NOW - EDIT_PASS_MS }, look: claimed })), "stale thread list");
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: claimed, onDefault: true })), "the default branch is still said");
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: look(NOW - MIN) })), "a look is not the claim this gate asks for");
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: look(NOW - MIN, { "tokyo-beans/spine": NOW - MIN }) })));
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: look(NOW, { [REPO]: NOW - EDIT_PASS_MS }) })));
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: listed, look: look(NOW, { [REPO]: NOW + 10 * MIN }) })), "future-dated claim");
  assert.ok(denied(decideEdit({ input: edit, env, now: NOW, repo: REPO, state: { threadListAt: NOW + 10 * MIN }, look: claimed })), "future-dated thread list");
});

test("launch gate: a board look and a thread list inside its ten minutes pass; either missing, older or future-dated stops", () => {
  const listed = { threadListAt: NOW - 2 * MIN };
  assert.ok(!denied(decideLaunch({ input: launch, env, now: NOW, state: listed, look: look(NOW - 3 * MIN) })));
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW })));
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW, look: look(NOW - 3 * MIN) })), "no thread list");
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW, state: { threadListAt: NOW - LAUNCH_PASS_MS }, look: look(NOW - 3 * MIN) })));
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW, state: listed, look: look(NOW - LAUNCH_PASS_MS) })));
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW, state: listed, look: look(NOW + 10 * MIN) })), "future-dated look");
  assert.ok(denied(decideLaunch({ input: launch, env, now: NOW, state: { threadListAt: NOW + 10 * MIN }, look: look(NOW - 3 * MIN) })), "future-dated thread list");
});

test("only a thread list across every project and only open chats counts as step 1", () => {
  assert.equal(listedAll({ allProjects: true, settled: false, includeSubagents: false }), true);
  assert.equal(listedAll({ allProjects: true }), false);
  assert.equal(listedAll({ settled: false }), false);
  assert.equal(listedAll({ allProjects: true, settled: true }), false);
  assert.equal(listedAll({ allProjects: true, settled: false, titleContains: "Cookbook" }), false, "narrowed by title");
  assert.equal(listedAll({ allProjects: true, settled: false, limit: 5 }), false, "cut by a limit");
});

test("a fresh look and thread list do not quiet the laptop-load note of a launch", () => {
  const r = decideLaunch({ input: { ...launch, tool_input: {} }, env, now: NOW, state: { threadListAt: NOW - MIN }, look: look(NOW - MIN), load: { near: true, reasons: ["memory 92% used"] } });
  assert.ok(denied(r));
  assert.doesNotMatch(r.output.hookSpecificOutput.permissionDecisionReason, /Parallel-chats check/);
  assert.match(r.output.hookSpecificOutput.permissionDecisionReason, /Laptop load/);
});

test("the stamp file: round trip, per-repository claims kept, bad shapes read as no look", () => {
  const dir = tmp();
  try {
    const e = { CLAUDE_CODE_SESSION_ID: SESSION, OWNER_ANSWERS_DIR: dir };
    assert.equal(markLook({ env: e, now: NOW - MIN, repo: "TOKYO-BEANS/claude-cookbook" }), true);
    assert.equal(markLook({ env: e, now: NOW, repo: "" }), true);
    assert.deepEqual(readLook(dir, SESSION), { at: NOW, repos: { [REPO]: NOW - MIN } });
    assert.equal(markLook({ env: { OWNER_ANSWERS_DIR: dir }, now: NOW }), false, "no session: nothing written");
    assert.deepEqual(readLook(dir, "other-session-0000"), { at: 0, repos: {} });
    writeFileSync(lookFile(dir, SESSION), "{not json");
    assert.deepEqual(readLook(dir, SESSION), { at: 0, repos: {} });
    assert.deepEqual(parseLook(JSON.stringify({ at: "x", repos: { "Bad Repo": NOW, [REPO]: 5 } })), { at: 0, repos: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("end to end: board look then claim, read through the hooks' own store, lets the question, write and launch gates pass", () => {
  const dir = tmp();
  try {
    const e = { ...env, CLAUDE_CODE_SESSION_ID: SESSION, OWNER_ANSWERS_DIR: dir };
    const files = new Map();
    const io = {
      read: () => [...files].map(([name, f]) => ({ name, sha: f.sha, claim: parseClaim(f.text) })),
      ensureBranch() {},
      put: (name, text) => files.set(name, { text, sha: String(files.size + 1) }),
      del: (name) => files.delete(name),
    };
    const onLook = (repo) => markLook({ env: e, now: NOW - 20 * MIN, repo });
    assert.equal(boardRun({ argv: ["look"], env: e, now: NOW - 21 * MIN, io, onLook }).code, 0);
    assert.equal(boardRun({ argv: ["claim", "--repo", "TOKYO-BEANS/claude-cookbook", "--what", "x"], env: e, now: NOW - 20 * MIN, io, onLook }).code, 0);
    const store = openStore({ OWNER_ANSWERS_DIR: dir });
    const hookIo = { ...store, repo: () => REPO, checkout: () => ({ repo: REPO, onDefault: false }), laptopLoad: () => null };
    assert.equal(hookRun({ input: { ...ask, hook_event_name: "PreToolUse" }, env, now: NOW, io: hookIo }), null);
    // Claimed, but no thread list yet: the write gate still stops.
    assert.ok(hookRun({ input: { ...edit, hook_event_name: "PreToolUse" }, env, now: NOW, io: hookIo }));
    const list = { session_id: SESSION, hook_event_name: "PostToolUse", tool_name: "mcp__t3-code__t3_thread_list", tool_input: { allProjects: true, settled: false } };
    // A list that is not the whole one, or a subagent's, notes nothing.
    hookRun({ input: { ...list, tool_input: { allProjects: false, settled: false } }, env, now: NOW - 19 * MIN, io: hookIo });
    hookRun({ input: { ...list, tool_input: { allProjects: true, settled: true } }, env, now: NOW - 19 * MIN, io: hookIo });
    hookRun({ input: { ...list, agent_id: "sub-1" }, env, now: NOW - 19 * MIN, io: hookIo });
    hookRun({ input: { ...list, tool_input: { allProjects: true, settled: false, titleContains: "Cookbook" } }, env, now: NOW - 19 * MIN, io: hookIo });
    hookRun({ input: list, env: { T3CODE_THREAD_ID: "thread:delegated-task:x" }, now: NOW - 19 * MIN, io: hookIo });
    assert.equal(store.readState(SESSION).threadListAt, undefined);
    hookRun({ input: list, env, now: NOW - 19 * MIN, io: hookIo });
    // The stop above already passes for 4 h by its own note; take that note away so only the
    // claim stamp and the thread-list note can let the edit through.
    const fresh = { ...edit, session_id: SESSION, hook_event_name: "PreToolUse" };
    const state = store.readState(SESSION);
    assert.equal(state.threadListAt, NOW - 19 * MIN);
    delete state.editLooks;
    store.writeState(SESSION, state);
    assert.equal(hookRun({ input: fresh, env, now: NOW, io: hookIo }), null);
    // The launch window is ten minutes: twenty minutes on, it asks again, as before.
    assert.ok(hookRun({ input: { ...launch, hook_event_name: "PreToolUse" }, env, now: NOW, io: hookIo }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("board done takes the repository's claim time away, so the write gate asks again", () => {
  const dir = tmp();
  try {
    const e = { ...env, CLAUDE_CODE_SESSION_ID: SESSION, OWNER_ANSWERS_DIR: dir };
    const files = new Map();
    const io = {
      read: () => [...files].map(([name, f]) => ({ name, sha: f.sha, claim: parseClaim(f.text) })),
      ensureBranch() {},
      put: (name, text) => files.set(name, { text, sha: String(files.size + 1) }),
      del: (name) => files.delete(name),
    };
    const onLook = (repo) => markLook({ env: e, now: NOW - 5 * MIN, repo });
    const onDone = (repo) => markLook({ env: e, now: NOW, repo, drop: true });
    boardRun({ argv: ["claim", "--repo", "TOKYO-BEANS/claude-cookbook", "--what", "x"], env: e, now: NOW - 5 * MIN, io, onLook, onDone });
    assert.equal(readLook(dir, SESSION).repos[REPO], NOW - 5 * MIN);
    assert.equal(boardRun({ argv: ["done"], env: e, now: NOW, io, onLook, onDone }).code, 0);
    assert.deepEqual(readLook(dir, SESSION), { at: NOW - 5 * MIN, repos: {} });
    // A claim moved to another repository drops the one it left.
    boardRun({ argv: ["claim", "--repo", "TOKYO-BEANS/claude-cookbook", "--what", "x"], env: e, now: NOW, io, onLook: (repo) => markLook({ env: e, now: NOW, repo }), onDone });
    boardRun({ argv: ["claim", "--repo", "TOKYO-BEANS/spine"], env: e, now: NOW + MIN, io, onLook: (repo) => markLook({ env: e, now: NOW + MIN, repo }), onDone });
    assert.deepEqual(Object.keys(readLook(dir, SESSION).repos), ["tokyo-beans/spine"]);
    const state = { threadListAt: NOW - MIN };
    assert.ok(denied(decideEdit({ input: edit, env, now: NOW + MIN, repo: REPO, state, look: readLook(dir, SESSION) })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the board stamps nothing when it cannot be read", () => {
  let told = 0;
  const io = { read: () => { throw Object.assign(new Error("gh: down"), { unreachable: true }); } };
  const r = boardRun({ argv: ["look"], env, now: NOW, io, onLook: () => told++ });
  assert.equal(r.code, 2);
  assert.equal(told, 0);
});

test("a stamp that cannot be written leaves the board's answer as it was", () => {
  const io = { read: () => [] };
  const r = boardRun({ argv: ["look"], env, now: NOW, io, onLook: () => { throw new Error("disk full"); } });
  assert.equal(r.code, 0);
});
