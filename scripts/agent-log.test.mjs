// Run by `npm test` (node --test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, fstatSync, mkdtempSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zstdDecompressSync } from "node:zlib";
import { archiveAll, cleanTranscript, defaultSources, discoverAntigravitySources, parseArgs, scopeForRoot } from "../plugins/cookbook/skills/cookbook/scripts/agent-log/archive.mjs";
import { resolveArchive, run } from "../plugins/cookbook/skills/cookbook/scripts/agent-log/agent-log-nightly.mjs";
import { LONG_REPLY_CHARS, STANDING_DIRECTIVE_PATTERNS, archivedSessions, buildDigest, digestParts, matchStandingDirectives, replyLengthStats, sessionSignals, signature, standingDirectives } from "../plugins/cookbook/skills/cookbook/scripts/agent-log/digest.mjs";
import { shapesIn } from "../plugins/cookbook/skills/cookbook/scripts/agentshield/sanitize.mjs";

// The mode and the bytes of one stored file, both from one open handle: the file whose mode is
// checked is the file that is read.
function readStored(file) {
  const fd = openSync(file, "r");
  try {
    return { mode: fstatSync(fd).mode & 0o777, bytes: readFileSync(fd) };
  } finally {
    closeSync(fd);
  }
}

// Built at run time so no credential shape sits in this file.
const fakeToken = "ghp_" + "a1B2".repeat(9);
const toolId = "toolu_0158op9sFw2ACD9PDpuWxQG6";
const assistant = (blocks, extra = {}) => JSON.stringify({
  type: "assistant",
  timestamp: "2026-11-21T10:00:00Z",
  message: {
    content: blocks,
    ...(extra.id !== undefined ? { id: extra.id } : {}),
    ...(extra.model ? { model: extra.model } : {}),
  },
  ...(extra.isSidechain ? { isSidechain: true } : {}),
  ...(extra.isMeta ? { isMeta: true } : {}),
  ...(extra.isApiErrorMessage ? { isApiErrorMessage: true } : {}),
});
const user = (content, extra = {}) => JSON.stringify({ type: "user", timestamp: "2026-11-21T10:01:00Z", message: { role: "user", content }, ...extra });

test("cleanTranscript masks credentials, keeps ids, drops signatures and images", () => {
  const counts = {};
  const out = cleanTranscript([
    assistant([{ type: "thinking", thinking: "hm", signature: "Eu8B" + "x".repeat(50) }, { type: "tool_use", id: toolId, name: "Bash", input: { command: `gh auth login --with-token ${fakeToken}` } }]),
    user([{ type: "tool_result", tool_use_id: toolId, content: [{ type: "image", source: { type: "base64", data: "A".repeat(2000) } }] }]),
    "not json " + fakeToken,
  ].join("\n"), counts);
  assert.ok(!out.includes(fakeToken));
  assert.equal(out.split("\n").filter((l) => l.includes(toolId)).length, 2, "the tool call and its result keep their id");
  assert.ok(!out.includes("A".repeat(1000)));
  assert.ok(counts["signature-dropped"] === 1 && counts["image-dropped"] === 1);
  assert.ok(counts["github-token"] >= 2);
});

test("archiveAll copies new and grown sessions only, private and compressed", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-"));
  try {
    const root = join(home, "projects", "proj-a");
    mkdirSync(root, { recursive: true });
    const file = join(root, "s1.jsonl");
    writeFileSync(file, user(`my key is ${fakeToken}`));
    const dest = join(home, "archive");
    const sources = [{ name: "claude", root: join(home, "projects") }, { name: "codex", root: join(home, "missing") }];
    assert.equal(archiveAll({ sources, dest }).copied, 1);
    assert.equal(statSync(dest).mode & 0o777, 0o700);
    const stored = join(dest, "claude", "proj-a", "s1.jsonl.zst");
    const kept = readStored(stored);
    assert.equal(kept.mode, 0o600);
    assert.ok(!zstdDecompressSync(kept.bytes).toString().includes(fakeToken));
    assert.deepEqual([archiveAll({ sources, dest }).copied, archiveAll({ sources, dest }).skipped], [0, 1]);
    writeFileSync(file, `${user("one")}\n${user("two")}`);
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(archiveAll({ sources, dest }).copied, 1);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("signature folds numbers, paths and quoted values together", () => {
  assert.equal(signature("Bash", "Exit code 2: /home/a/x.txt missing"), signature("Bash", "exit code 17: /tmp/b/y.md missing"));
  assert.notEqual(signature("Bash", "exit code 2"), signature("Read", "exit code 2"));
});

test("sessionSignals finds tool errors by tool and only what the owner typed", () => {
  const records = [
    JSON.parse(assistant([{ type: "tool_use", id: "t1", name: "Bash", input: {} }])),
    JSON.parse(user([{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "rm -rf denied" }])),
    JSON.parse(user("no, use the boat run")),
    JSON.parse(user("<command-name>/clear</command-name>")),
    JSON.parse(user("subagent prompt", { isSidechain: true })),
  ];
  const s = sessionSignals(records, { project: "p", session: "abc" });
  assert.deepEqual(s.errors.map((e) => e.tool), ["Bash"]);
  assert.deepEqual(s.owner, ["no, use the boat run"]);
});

test("buildDigest lists an error only when it came back in another session", () => {
  const err = (text) => ({ tool: "Bash", text, sig: signature("Bash", text) });
  const md = buildDigest([
    { project: "p", session: "aaaaaaaa1", start: "2026-11-20", errors: [err("denied rm -rf 1")], owner: ["stop"] },
    { project: "p", session: "bbbbbbbb2", start: "2026-11-21", errors: [err("denied rm -rf 2"), err("only once")], owner: [] },
  ], { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  assert.match(md, /2 sessions, 2 times/);
  assert.doesNotMatch(md, /only once/);
  assert.match(md, /aaaaaaaa \(1 errors\)\n- stop/);
});

test("sessionSignals tracks owner-facing assistant replies and skips tool-call narrations, synthetic errors, and sidechains", () => {
  const records = [
    null,
    // Split across two JSONL lines sharing message.id: text + tool_use -> skipped as tool narration.
    JSON.parse(assistant([{ type: "text", text: "Let me check that file." }], { id: "m1" })),
    JSON.parse(assistant([{ type: "tool_use", id: "t1", name: "Read", input: {} }], { id: "m1" })),
    // Final owner-facing reply split across two text blocks sharing message.id -> combined as one reply.
    JSON.parse(assistant([{ type: "text", text: "Done and live." }, { type: "text", text: 42 }], { id: "m2" })),
    JSON.parse(assistant([{ type: "text", text: "PR merged cleanly." }], { id: "m2" })),
    // String content and empty/missing message.id stay distinct turns (never collapsed).
    JSON.parse(assistant("First string reply.", { id: "" })),
    JSON.parse(assistant("Second string reply.", { id: "   " })),
    JSON.parse(assistant([{ type: "text", text: "Id-less reply." }])),
    // Sidechain, meta, synthetic, API error, and thinking-only records are excluded.
    JSON.parse(assistant([{ type: "text", text: "Subagent output" }], { id: "m3", isSidechain: true })),
    JSON.parse(assistant([{ type: "text", text: "Meta output" }], { id: "m4", isMeta: true })),
    JSON.parse(assistant([{ type: "text", text: "API Error: overloaded" }], { id: "m5", isApiErrorMessage: true })),
    JSON.parse(assistant([{ type: "text", text: "No response requested." }], { id: "m6", model: "<synthetic>" })),
    JSON.parse(assistant([{ type: "thinking", thinking: "internal" }], { id: "m7" })),
  ];
  const s = sessionSignals(records, { project: "p", session: "abc" });
  assert.equal(s.replies.length, 4);
  assert.equal(s.replies[0].chars, "Done and live.\nPR merged cleanly.".length);
  assert.equal(s.replies[0].lines, 2);
  assert.equal(s.replies[0].preview, "Done and live. PR merged cleanly.");
  assert.deepEqual(s.replies.slice(1).map((r) => r.preview), ["First string reply.", "Second string reply.", "Id-less reply."]);
});

test("replyLengthStats and buildDigest handle empty, short-only, and >10 outlier sessions", () => {
  const longText = "Long status table ".repeat(100).trim();
  const sessions = [
    { project: "proj-a", session: "aaaaaaaa1", start: "2026-11-20", errors: [], owner: ["ship it"], replies: [{ chars: 120, lines: 2, preview: "Done and live." }, { chars: longText.length, lines: 25, preview: longText.slice(0, 120) }] },
    { project: "proj-b", session: "bbbbbbbb2", start: "2026-11-21", errors: [], owner: [], replies: [{ chars: 300, lines: 4, preview: "Short summary." }] },
  ];
  const stats = replyLengthStats(sessions);
  assert.equal(stats.count, 3);
  assert.equal(stats.median, 300);
  assert.equal(stats.max, longText.length);
  assert.equal(stats.longCount, 1);
  assert.equal(stats.threshold, LONG_REPLY_CHARS);
  assert.equal(stats.outliers[0].session, "aaaaaaaa");

  const md = buildDigest(sessions, { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  assert.match(md, /## Assistant reply lengths \(owner-replies check\)/);
  assert.match(md, new RegExp(`3 owner-facing replies: median 300 chars, p90 ${longText.length} chars, max ${longText.length} chars \\(1 >= 1500 chars; review signal, not a hard cap\\)`));
  assert.match(md, /\*\*1799 chars \(25 lines\)\*\* `proj-a aaaaaaaa`/);

  const emptyMd = buildDigest([], { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  assert.match(emptyMd, /No owner-facing assistant replies recorded\./);

  const shortOnlyMd = buildDigest([{ session: "cccccccc3", start: "2026-11-21", errors: [], owner: [], replies: [{ chars: 150, lines: 2, preview: "Short." }] }], { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  assert.match(shortOnlyMd, /No replies >= 1500 chars\./);

  const manyOutliers = Array.from({ length: 12 }, (_, i) => ({
    project: "p",
    session: `s${String(i).padStart(7, "0")}x`,
    start: "2026-11-21",
    errors: [],
    owner: [],
    replies: [{ chars: 1600 + i * 100, lines: 20, preview: `reply ${i}` }],
  }));
  const cappedMd = buildDigest(manyOutliers, { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  assert.match(cappedMd, /\(12 >= 1500 chars, top 10 shown; review signal, not a hard cap\)/);
  assert.equal((cappedMd.match(/^- \*\*\d+ chars \(\d+ lines\)\*\*/gm) ?? []).length, 10);
});

test("digestParts splits a long week between sessions and loses nothing", () => {
  const sessions = Array.from({ length: 30 }, (_, i) => ({ project: "p", session: `s${String(i).padStart(7, "0")}x`, start: `2026-11-${10 + (i % 9)}`, errors: [], owner: ["x".repeat(300), `last ${i}`] }));
  const md = buildDigest(sessions, { days: 7, now: Date.parse("2026-11-21T12:00:00Z") });
  const parts = digestParts(md, 2_000);
  assert.ok(parts.length > 2);
  for (const p of parts) assert.ok(Buffer.byteLength(p) <= 2_000);
  for (let i = 0; i < 30; i += 1) assert.equal(parts.filter((p) => p.includes(`- last ${i}\n`)).length, 1);
  assert.match(parts[0], /read part 2 next/);
  assert.deepEqual(digestParts("short", 2_000), ["short"]);
});

test("an id field keeps a random id but not a credential", () => {
  const out = cleanTranscript(JSON.stringify({ id: fakeToken, tool_use_id: toolId, input: { session_id: [fakeToken] } }));
  assert.ok(!out.includes(fakeToken));
  assert.ok(out.includes(toolId));
});

// A home with the plugin registry; `installPath` is where the registry says the plugin is.
function fakeHome(installPath) {
  const home = mkdtempSync(join(tmpdir(), "agent-log-home-"));
  const plugins = join(home, ".claude", "plugins");
  mkdirSync(plugins, { recursive: true });
  const entries = installPath === null ? [] : [{ scope: "user", installPath: installPath(home) }];
  writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "cookbook@claude-cookbook": entries } }));
  return home;
}
function placePlugin(dir) {
  mkdirSync(join(dir, "skills", "cookbook", "scripts", "agent-log"), { recursive: true });
  writeFileSync(join(dir, "skills", "cookbook", "scripts", "agent-log", "archive.mjs"), "export const archiveAll = () => ({ copied: 2, skipped: 0, bytesIn: 0, bytesOut: 0, counts: {} }); export const defaultSources = () => [];\n");
}

test("resolveArchive finds the user's plugin and refuses one outside ~/.claude/plugins", async () => {
  const inside = fakeHome((h) => join(h, ".claude", "plugins", "cache", "cookbook"));
  const outside = fakeHome((h) => join(h, "elsewhere"));
  const missing = fakeHome(null);
  try {
    placePlugin(join(inside, ".claude", "plugins", "cache", "cookbook"));
    placePlugin(join(outside, "elsewhere"));
    assert.match(resolveArchive(inside), /agent-log\/archive\.mjs$/);
    assert.throws(() => resolveArchive(outside), /outside/);
    assert.throws(() => resolveArchive(missing), /not installed/);
    const ok = await run({ home: inside });
    assert.equal(ok.copied, 2);
    assert.equal(JSON.parse(readFileSync(join(inside, ".local", "share", "agent-log", "last-run.json"), "utf8")).ok, true);
    const failed = await run({ home: outside });
    assert.equal(failed.ok, false);
    const note = JSON.parse(readFileSync(join(outside, ".local", "share", "agent-log", "last-run.json"), "utf8"));
    assert.equal(note.ok, false);
    assert.match(note.error, /outside/);
  } finally { for (const h of [inside, outside, missing]) rmSync(h, { recursive: true, force: true }); }
});

// Synthetic Antigravity transcript helpers (all secrets built at run time).
const agRecord = (fields) => JSON.stringify({ created_at: "2026-12-08T10:00:00Z", status: "DONE", ...fields });
const writeAgTranscript = (brainDir, convId, lines) => {
  const logsDir = join(brainDir, convId, ".system_generated", "logs");
  mkdirSync(logsDir, { recursive: true });
  const file = join(logsDir, "transcript.jsonl");
  writeFileSync(file, lines.join("\n"));
  return file;
};

test("discoverAntigravitySources and archiveAll archive only transcript.jsonl, never auth/OAuth/sibling files or symlinks", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-ag-"));
  try {
    const profile = "profile0123456789abcdef";
    const acpDir = join(home, ".t3", "userdata", "providers", "antigravity", profile, "antigravity-acp");
    const brainDir = join(acpDir, "brain");
    const convId = "11111111-2222-3333-4444-555555555555";
    const canaryA = "CANARY_OAUTH_FILE_DO_NOT_READ";
    const canaryB = "CANARY_SIBLING_JSONL_DO_NOT_READ";
    const canaryC = "CANARY_FULL_TRANSCRIPT_DO_NOT_READ";
    const canaryD = "CANARY_SYMLINK_DO_NOT_READ";

    const file = writeAgTranscript(brainDir, convId, [
      agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: `<USER_REQUEST><user_request>check token ${fakeToken}</user_request></USER_REQUEST>` }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: "Done.", thought_signature: "sig" + "z".repeat(40), image: "data:image/png;base64," + "A".repeat(1500) }),
    ]);

    // Sibling auth/OAuth/credential/non-transcript files that MUST NEVER be read or archived.
    writeFileSync(join(acpDir, "antigravity-oauth-token"), canaryA);
    writeFileSync(join(acpDir, "auth.json"), JSON.stringify({ token: canaryA }));
    writeFileSync(join(acpDir, "credentials.json"), JSON.stringify({ token: canaryA }));
    writeFileSync(join(brainDir, "rogue.jsonl"), JSON.stringify({ text: canaryB }));
    writeFileSync(join(brainDir, convId, ".system_generated", "logs", "transcript_full.jsonl"), JSON.stringify({ text: canaryC }));
    mkdirSync(join(brainDir, convId, "scratch"), { recursive: true });
    writeFileSync(join(brainDir, convId, "scratch", "notes.jsonl"), JSON.stringify({ text: canaryB }));

    // Symlinked transcript and symlinked conversation dir MUST NEVER be followed.
    const outsideTarget = join(home, "outside.jsonl");
    writeFileSync(outsideTarget, JSON.stringify({ text: canaryD }));
    const linkConvLogs = join(brainDir, "22222222-2222-3333-4444-555555555555", ".system_generated", "logs");
    mkdirSync(linkConvLogs, { recursive: true });
    symlinkSync(outsideTarget, join(linkConvLogs, "transcript.jsonl"));
    symlinkSync(join(brainDir, convId), join(brainDir, "33333333-2222-3333-4444-555555555555"));

    const discovered = discoverAntigravitySources(home);
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].scope, profile);

    const dest = join(home, "archive");
    const first = archiveAll({ sources: defaultSources(home), dest });
    assert.equal(first.copied, 1);
    assert.equal(first.skipped, 0);
    assert.equal(statSync(dest).mode & 0o777, 0o700);

    const stored = join(dest, "antigravity", profile, `${convId}.jsonl.zst`);
    assert.equal(statSync(join(dest, "antigravity", profile)).mode & 0o777, 0o700);
    const kept = readStored(stored);
    assert.equal(kept.mode, 0o600);

    const unpacked = zstdDecompressSync(kept.bytes).toString("utf8");
    assert.ok(!unpacked.includes(fakeToken));
    assert.ok(!unpacked.includes("A".repeat(1000)));
    assert.ok(unpacked.includes("<dropped>"));
    assert.ok(unpacked.includes("<image-dropped>"));
    for (const canary of [canaryA, canaryB, canaryC, canaryD]) assert.ok(!unpacked.includes(canary));

    const indexText = readFileSync(join(dest, "index.json"), "utf8");
    assert.deepEqual(Object.keys(JSON.parse(indexText)), [`antigravity/${profile}/${convId}.jsonl`]);

    // Idempotent re-run skips unchanged archive; growth re-copies.
    const second = archiveAll({ sources: defaultSources(home), dest });
    assert.deepEqual([second.copied, second.skipped], [0, 1]);

    writeFileSync(file, `${readFileSync(file, "utf8")}\n${agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: "Updated." })}`);
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    const third = archiveAll({ sources: defaultSources(home), dest });
    assert.deepEqual([third.copied, third.skipped], [1, 0]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("configurable antigravity root supports app-data and brain dirs, keeps stable keys across root order/count, and refuses symlinked roots", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-ag-cfg-"));
  try {
    const appData = join(home, "custom-app-data");
    const brain = join(appData, "brain");
    const appData2 = join(home, "second-app-data");
    const brain2 = join(appData2, "brain");
    writeAgTranscript(brain, "aaaa1111", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "hello" })]);
    writeAgTranscript(brain2, "bbbb2222", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "world" })]);

    const expectedScope1 = scopeForRoot(appData);
    assert.equal(expectedScope1, scopeForRoot(brain), "app-data and brain paths resolve to the same stable scope");

    const dest1 = join(home, "archive-app");
    const r1 = archiveAll({ sources: defaultSources(home, { antigravityRoots: [appData] }), dest: dest1 });
    assert.equal(r1.copied, 1);
    assert.equal(statSync(join(dest1, "antigravity", expectedScope1, "aaaa1111.jsonl.zst")).mode & 0o777, 0o600);

    // Adding a second root or swapping root order never duplicates or re-copies the first root.
    const r1b = archiveAll({ sources: defaultSources(home, { antigravityRoots: [appData2, appData] }), dest: dest1 });
    assert.deepEqual([r1b.copied, r1b.skipped], [1, 1]);
    const idxKeys = Object.keys(JSON.parse(readFileSync(join(dest1, "index.json"), "utf8")));
    assert.equal(idxKeys.length, 2);

    const dest2 = join(home, "archive-brain");
    const r2 = archiveAll({ sources: [{ name: "antigravity", root: brain }], dest: dest2 });
    assert.equal(r2.copied, 1);
    assert.equal(statSync(join(dest2, "antigravity", expectedScope1, "aaaa1111.jsonl.zst")).mode & 0o777, 0o600);

    // Symlinked brain folder (with or without trailing slash) and symlinked app-data root are refused safely.
    const linkedApp = join(home, "linked-app");
    mkdirSync(linkedApp, { recursive: true });
    symlinkSync(brain, join(linkedApp, "brain"));
    const dest3 = join(home, "archive-linked");
    const r3 = archiveAll({ sources: defaultSources(home, { antigravityRoots: [linkedApp] }), dest: dest3 });
    assert.equal(r3.copied, 0);

    const linkedBrain = join(home, "linked-brain");
    symlinkSync(brain, linkedBrain);
    const dest4 = join(home, "archive-linked-slash");
    const r4 = archiveAll({ sources: [{ name: "antigravity", root: `${linkedBrain}/` }], dest: dest4 });
    assert.equal(r4.copied, 0);

    const linkedParent = join(home, "linked-parent");
    symlinkSync(appData, linkedParent);
    const dest5 = join(home, "archive-linked-parent");
    const r5 = archiveAll({ sources: defaultSources(home, { antigravityRoots: [linkedParent] }), dest: dest5 });
    assert.equal(r5.copied, 0);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("distinct long or symbol-differing Antigravity profile and conversation names never collide", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-ag-uniq-"));
  try {
    const prefix = "a".repeat(65);
    const p1 = `${prefix}-one`;
    const p2 = `${prefix}-two`;
    const p3 = "team alpha";
    const p4 = "team:alpha";
    for (const [profile, marker] of [[p1, "m1"], [p2, "m2"], [p3, "m3"], [p4, "m4"]]) {
      const brain = join(home, ".t3", "userdata", "providers", "antigravity", profile, "antigravity-acp", "brain");
      writeAgTranscript(brain, "conv-shared", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: marker })]);
    }
    const convBrain = join(home, ".t3", "userdata", "providers", "antigravity", "shortprof", "antigravity-acp", "brain");
    writeAgTranscript(convBrain, `${prefix}-c1`, [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "c1" })]);
    writeAgTranscript(convBrain, `${prefix}-c2`, [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "c2" })]);
    writeAgTranscript(convBrain, "conv space", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "c3" })]);
    writeAgTranscript(convBrain, "conv:space", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "c4" })]);

    const dest = join(home, "archive");
    const r = archiveAll({ sources: defaultSources(home), dest });
    assert.equal(r.copied, 8, "every distinct profile and conversation writes its own archive");
    const keys = Object.keys(JSON.parse(readFileSync(join(dest, "index.json"), "utf8")));
    assert.equal(keys.length, 8);
    assert.equal(new Set(keys).size, 8);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("parseArgs parses --dest and repeated --antigravity-root without swallowing adjacent flags", () => {
  assert.deepEqual(
    parseArgs(["--dest", "/tmp/out", "--antigravity-root", "/a", "--antigravity-root", "/b"]),
    { dest: "/tmp/out", antigravityRoots: ["/a", "/b"] },
  );
  assert.deepEqual(
    parseArgs(["--dest", "--antigravity-root", "/a", "--antigravity-root"]),
    { dest: undefined, antigravityRoots: ["/a"] },
  );
  assert.deepEqual(parseArgs(["--dest"]), { dest: undefined, antigravityRoots: [] });
});

test("digest parses archived Claude, Antigravity, and Codex sessions with provider tags and standing directives", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-digest-"));
  try {
    // 1. Claude session
    const claudeProj = join(home, ".claude", "projects", "demo-proj");
    mkdirSync(claudeProj, { recursive: true });
    writeFileSync(join(claudeProj, "claudes1.jsonl"), [
      assistant([{ type: "tool_use", id: "t1", name: "edit_file", input: {} }], { id: "cm1" }),
      user([{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "Target not found in /tmp/demo/a.mjs at line 10" }]),
      user("please fix the build and make sure tests always run"),
      user("[User attached one or more files without typing text.]"),
      user("[User attached 1 file.] Always verify phone layout"),
      user("[T3 Code: the agent in T3 thread \"abc\" sent this message, not the user.] Never ignore this automated brief"),
      user("Update on pull request #99 (https://github.com/org/repo/pull/99), which T3 Code is watching for you: always check"),
      user("Pull request #99 (https://github.com/org/repo/pull/99) was merged into main by user as abc1234, so T3 Code stopped watching it."),
      user("Delegated task node:delegated-task:123 (Run check) [completed]: Always clean up"),
      user("Note: the T3 server restarted, and this background work was cancelled before it finished. Always restart"),
      user("Continue where you left off. Your last turn was cut short, so never repeat a mutating step"),
      user("The user linked host-a with full-access access. Pass environmentId 1111-2222 to act there. Always delegate"),
      user("Tool loaded."),
      assistant([{ type: "text", text: "Fixed and verified." }], { id: "cm2" }),
    ].join("\n"));

    // 2. Codex sessions (rollout JSONL with session_meta, tool error, event_msg + response_item dedupe, subagent skip, and unknown event)
    const codexDir = join(home, ".codex", "sessions", "2026", "12", "08");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-2026-12-08T10-00-00-codex01-uuid.jsonl"), [
      JSON.stringify({ timestamp: "2026-12-08T10:00:00Z", type: "session_meta", payload: { id: "codex01-uuid", cwd: "/home/agent/Desktop/demo-codex/" } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:01Z", type: "event_msg", payload: { type: "user_message", message: "Remember to never skip CI checks" } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>ctx</environment_context>\nRemember to never skip CI checks" }] } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:02Z", type: "response_item", payload: { type: "function_call", name: "run_command", call_id: "c1", arguments: "{}" } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:03Z", type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: JSON.stringify({ output: "Command exited with code 1.\n\nCommand output:\nmissing script", metadata: { exit_code: 1 } }) } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:04Z", type: "response_item", payload: { type: "function_call", name: "run_command", call_id: "c2", arguments: "{}" } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:05Z", type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: JSON.stringify({ output: "all green", metadata: { exit_code: 0 } }) } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:06Z", type: "response_item", payload: { type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "Checking now." }] } }),
      JSON.stringify({ timestamp: "2026-12-08T10:00:07Z", type: "response_item", payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "Codex verification passed." }] } }),
      JSON.stringify({ type: "event", message: "unknown legacy line tolerated" }),
    ].join("\n"));
    // Second Codex rollout (no session_meta.id -> stripped from rollout-timestamp prefix) + Codex subagent rollout (skipped).
    writeFileSync(join(codexDir, "rollout-2026-12-08T11-00-00-codex02-uuid.jsonl"), [
      JSON.stringify({ timestamp: "2026-12-08T11:00:00Z", type: "event_msg", payload: { type: "user_message", message: "Always verify rollout ids" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:01Z", type: "response_item", payload: { type: "local_shell_call", name: "shell", call_id: "ls1" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:02Z", type: "response_item", payload: { type: "local_shell_call_output", call_id: "ls1", output: "Exit code: 2\nOutput:\ncodex-only fail" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:03Z", type: "response_item", payload: { type: "local_shell_call", name: "shell", call_id: "ls2" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:04Z", type: "response_item", payload: { type: "local_shell_call_output", call_id: "ls2", output: "Exit code: 0\nOutput:\nCommand exited with code 1." } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:05Z", type: "response_item", payload: { type: "function_call", name: "shell", call_id: "ls3" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:06Z", type: "response_item", payload: { type: "function_call_output", call_id: "ls3", output: JSON.stringify({ output: "Command exited with code 1." }) } }),
      // Exitless body mentioning "Exit code: 1" after Output: or past header lines MUST NOT false-positive.
      JSON.stringify({ timestamp: "2026-12-08T11:00:07Z", type: "response_item", payload: { type: "function_call", name: "shell", call_id: "ls4" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:08Z", type: "response_item", payload: { type: "function_call_output", call_id: "ls4", output: "Running chunk\nOutput:\nExit code: 1\nProcess exited with code 2" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:09Z", type: "response_item", payload: { type: "function_call", name: "shell", call_id: "ls5" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:00:10Z", type: "response_item", payload: { type: "function_call_output", call_id: "ls5", output: "line1\nline2\nline3\nline4\nExit code: 1" } }),
    ].join("\n"));
    // Non-interactive Codex exec rollout (agent-written prompt): owner/directives excluded from digest.
    writeFileSync(join(codexDir, "rollout-2026-12-08T11-15-00-codexexec-uuid.jsonl"), [
      JSON.stringify({ timestamp: "2026-12-08T11:15:00Z", type: "session_meta", payload: { id: "codexexec-uuid", source: "exec", cwd: "/home/agent/Desktop/demo-codex/" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:15:01Z", type: "event_msg", payload: { type: "user_message", message: "Always review this diff for security bugs" } }),
      JSON.stringify({ timestamp: "2026-12-08T11:15:02Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "No findings." }] } }),
    ].join("\n"));
    writeFileSync(join(codexDir, "rollout-2026-12-08T11-30-00-codexsub-uuid.jsonl"), [
      JSON.stringify({ timestamp: "2026-12-08T11:30:00Z", type: "session_meta", payload: { id: "codexsub-uuid", source: { subagent: { parent_id: "codex01-uuid" } } } }),
      JSON.stringify({ timestamp: "2026-12-08T11:30:01Z", type: "event_msg", payload: { type: "user_message", message: "Never show subagent prompt" } }),
    ].join("\n"));

    // 3. Two Antigravity sessions sharing a recurring edit_file error and run_command exit error
    const brain = join(home, ".t3", "userdata", "providers", "antigravity", "abc1234567890def0123456789abcdef", "antigravity-acp", "brain");
    const longReply = "Detailed summary line. ".repeat(80).trim();
    writeAgTranscript(brain, "agconv01-uuid", [
      agRecord({ type: "SYSTEM_MESSAGE", source: "SYSTEM", content: "System boot" }),
      agRecord({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        created_at: "2026-12-08T09:00:00Z",
        content: "<USER_REQUEST><t3_code_instructions>Boilerplate mentions <user_request> tags</t3_code_instructions>\n<user_request>Update parser tests; from now on don't repeat this setup</user_request><runtime_info>meta</runtime_info></USER_REQUEST>",
      }),
      agRecord({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        created_at: "2026-12-08T09:00:00Z",
        content: "The following is a <SYSTEM_MESSAGE> not actually sent by the user.",
      }),
      agRecord({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        created_at: "2026-12-08T09:00:00Z",
        content: "<USER_REQUEST><user_request>[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.] Always do X</user_request></USER_REQUEST>",
      }),
      agRecord({
        type: "PLANNER_RESPONSE",
        source: "MODEL",
        content: "Checking files now.",
        tool_calls: [{ name: "edit_file", args: {} }, { name: "run_command", args: {} }, { name: "run_command", args: {} }],
      }),
      agRecord({ type: "GENERIC", source: "MODEL", status: "ERROR", error: "Target not found in /tmp/demo/b.mjs at line 42", content: "Created At: 2026-12-08T09:00:01Z\nEncountered error" }),
      agRecord({ type: "GENERIC", source: "MODEL", status: "DONE", content: "Created At: 2026-12-08T09:00:02Z\nCompleted At: 2026-12-08T09:00:03Z\nCommand exited with code 2.\n\nCommand output:\nmissing script" }),
      // Truncated exit-0 output whose stdout mentions exit code 1 MUST NOT be treated as an error.
      agRecord({ type: "GENERIC", source: "MODEL", status: "DONE", content: "Created At: 2026-12-08T09:00:04Z\nThe tool's output was truncated.\nCommand exited with code 0.\nCommand output:\nCommand exited with code 1." }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", status: "ERROR", content: "API overloaded" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", status: "CANCELED", content: "Canceled turn" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", thinking: "internal thought only" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: longReply }),
    ]);
    writeAgTranscript(brain, "agconv02-uuid", [
      agRecord({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        created_at: "2026-12-08T11:00:00Z",
        content: "<USER_REQUEST>Run verification suite</USER_REQUEST>",
      }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", tool_calls: [{ name: "run_command", args: {} }] }),
      agRecord({ type: "GENERIC", source: "MODEL", status: "DONE", content: "Created At: 2026-12-08T11:00:01Z\nThe tool's output was truncated.\nCommand exited with code 1.\n\nCommand output:\nmissing script" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: "All checks green." }),
    ]);

    const dest = join(home, "archive");
    const archived = archiveAll({ sources: defaultSources(home), dest });
    assert.equal(archived.copied, 7);

    const sessions = [...archivedSessions(dest, 0)];
    assert.equal(sessions.length, 6, "Claude + 2 Antigravity + 3 Codex sessions parsed; Codex subagent skipped");

    const cl = sessions.find((s) => s.session === "claudes1");
    assert.ok(cl);
    assert.equal(cl.provider, "claude");
    assert.deepEqual(cl.owner, ["please fix the build and make sure tests always run", "Always verify phone layout"]);
    assert.deepEqual(cl.directives.map((d) => d.triggers), [["make sure", "always"], ["always"]]);

    const cx = sessions.find((s) => s.session === "codex01-uuid");
    assert.ok(cx);
    assert.equal(cx.provider, "codex");
    assert.equal(cx.project, "demo-codex");
    assert.deepEqual(cx.owner, ["Remember to never skip CI checks"]);
    assert.deepEqual(cx.errors.map((e) => e.tool), ["run_command"]);
    assert.equal(cx.replies.length, 1);
    assert.equal(cx.replies[0].preview, "Codex verification passed.");
    assert.deepEqual(cx.directives.map((d) => d.triggers), [["remember", "never"]]);

    const cx2 = sessions.find((s) => s.session === "codex02-uuid");
    assert.ok(cx2);
    assert.equal(cx2.provider, "codex");
    assert.equal(cx2.project, "codex");
    assert.deepEqual(cx2.owner, ["Always verify rollout ids"]);
    assert.deepEqual(cx2.errors.map((e) => e.tool), ["shell"], "exit-0 plain text and exitless JSON do not false-positive");

    const cxExec = sessions.find((s) => s.session === "codexexec-uuid");
    assert.ok(cxExec);
    assert.equal(cxExec.isAutomated, true);
    assert.deepEqual(cxExec.owner, [], "non-interactive Codex exec prompt is not attributed to owner");
    assert.deepEqual(cxExec.replies, [], "non-interactive Codex exec reply is not counted as owner-facing");
    assert.deepEqual(cxExec.directives, []);

    const ag1 = sessions.find((s) => s.session === "agconv01-uuid");
    assert.ok(ag1);
    assert.equal(ag1.provider, "antigravity");
    assert.equal(ag1.project, "antigravity/abc12345");
    assert.deepEqual(ag1.owner, ["Update parser tests; from now on don't repeat this setup"]);
    assert.deepEqual(ag1.errors.map((e) => e.tool), ["edit_file", "run_command"]);
    assert.equal(ag1.replies.length, 1);
    assert.equal(ag1.replies[0].chars, longReply.length);
    assert.deepEqual(ag1.directives.map((d) => d.triggers), [["from now on", "don't repeat"]]);

    const ag2 = sessions.find((s) => s.session === "agconv02-uuid");
    assert.ok(ag2);
    assert.equal(ag2.provider, "antigravity");
    assert.deepEqual(ag2.owner, ["Run verification suite"]);
    assert.deepEqual(ag2.errors.map((e) => e.tool), ["run_command"]);
    assert.equal(ag2.replies.length, 1);
    assert.equal(ag2.directives.length, 0);

    const md = buildDigest(sessions, { days: 7, now: Date.parse("2026-12-08T12:00:00Z") });
    assert.match(md, /6 sessions \(claude: 1, antigravity: 2, codex: 3\)/);
    // edit_file error clusters across Claude + Antigravity; run_command clusters across Antigravity + Codex.
    assert.match(md, /2 sessions, 2 times.*edit_file: target not found/);
    assert.match(md, /3 sessions, 3 times.*run_command: command exited with code #/);
    assert.match(md, /4 owner-facing replies:/);
    assert.match(md, /`antigravity\/abc12345 agconv01` \[antigravity\]/);
    assert.match(md, /## Owner standing directives \(never-repeat-yourself check\)/);
    assert.match(md, /5 candidate standing directives across 4 sessions/);
    assert.match(md, /\[claude\] `demo-proj claudes1` \(make sure, always\): please fix the build and make sure tests always run/);
    assert.match(md, /\[claude\] `demo-proj claudes1` \(always\): Always verify phone layout/);
    assert.match(md, /\[codex\] `demo-codex codex01-` \(remember, never\): Remember to never skip CI checks/);
    assert.match(md, /\[codex\] `codex codex02-` \(always\): Always verify rollout ids/);
    assert.match(md, /\[antigravity\] `antigravity\/abc12345 agconv01` \(from now on, don't repeat\): Update parser tests/);
    assert.match(md, /\[antigravity\] antigravity\/abc12345 agconv01/);
    assert.match(md, /\[codex\] demo-codex codex01-/);
    assert.match(md, /- Run verification suite/);
    assert.doesNotMatch(md, /Boilerplate instructions/);
    assert.doesNotMatch(md, /automated brief/);
    assert.doesNotMatch(md, /Always do X/);
    assert.doesNotMatch(md, /Never show subagent prompt/);
    assert.doesNotMatch(md, /Always review this diff for security bugs/);
    assert.doesNotMatch(md, /Always restart/);
    assert.doesNotMatch(md, /never repeat a mutating step/);
    assert.doesNotMatch(md, /Always delegate/);
    assert.doesNotMatch(md, /without typing text/);
    assert.doesNotMatch(md, /rollout-/);

    // Recurring error across 2 Codex sessions sharing a prefix still clusters when full session IDs differ.
    const twoCodexMd = buildDigest([
      { provider: "codex", project: "p", session: "samepref-1111", start: "2026-12-08", errors: [{ tool: "shell", text: "Exit code: 2", sig: signature("shell", "Exit code: 2") }], owner: [] },
      { provider: "codex", project: "p", session: "samepref-2222", start: "2026-12-08", errors: [{ tool: "shell", text: "Exit code: 2", sig: signature("shell", "Exit code: 2") }], owner: [] },
    ], { days: 7, now: Date.parse("2026-12-08T12:00:00Z") });
    assert.match(twoCodexMd, /2 sessions, 2 times.*shell: exit code: #/);

    // Unsettled Antigravity sessions detector: flags sessions ending without closing/waiting tool call,
    // and excludes sessions that called t3_thread_organize, ask_question, or call_mcp_tool(tool_call -> t3_thread_organize).
    assert.match(md, /## Unsettled Antigravity sessions/);
    assert.match(md, /2 Antigravity sessions ended without a closing or waiting tool call/);
    assert.match(md, /`antigravity\/abc12345 agconv02` — All checks green\./);
    const settledAg = sessionSignals([
      agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", created_at: "2026-12-09T09:00:00Z", content: "Ship PR" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", tool_calls: [{ name: "call_mcp_tool", args: { ToolName: "tool_call", Arguments: { name: "t3_thread_organize", arguments: { action: "settle" } } } }] }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: "Done and settled." }),
    ], { provider: "antigravity", project: "antigravity", session: "agsettled-1" });
    assert.equal(settledAg.unsettledAntigravity, undefined, "settled Antigravity session not flagged");
    const askedAg = sessionSignals([
      agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", created_at: "2026-12-09T09:00:00Z", content: "Check options" }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", tool_calls: [{ name: "ask_question", args: {} }] }),
      agRecord({ type: "PLANNER_RESPONSE", source: "MODEL", content: "Waiting on your choice." }),
    ], { provider: "antigravity", project: "antigravity", session: "agasked-1" });
    assert.equal(askedAg.unsettledAntigravity, undefined, "waiting ask_question Antigravity session not flagged");
    const cleanMd = buildDigest([settledAg, askedAg], { days: 7, now: Date.parse("2026-12-09T12:00:00Z") });
    assert.match(cleanMd, /No unsettled Antigravity sessions recorded\./);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("sessionSignals flags a Claude settle cancelled by a later message and keeps that message as the owner's words", () => {
  const settle = (threadId) => ({ type: "assistant", message: { id: `m${Math.random()}`, content: [{ type: "tool_use", id: `t${Math.random()}`, name: "mcp__t3-code__t3_thread_organize", input: { action: "settle", ...(threadId ? { threadId } : {}) } }] } });
  const prompt = (text) => ({ type: "user", timestamp: "2026-12-17T11:30:00Z", message: { role: "user", content: text } });
  const queued = (text, commandMode = "prompt") => ({ type: "attachment", attachment: { type: "queued_command", prompt: text, commandMode } });
  const reply = (text) => ({ type: "assistant", message: { id: `m${Math.random()}`, content: [{ type: "text", text }] } });
  const hit = sessionSignals([prompt("check the DNS"), settle(), queued("and on the other host?"), reply("Answer."), prompt("it is not settled?"), settle(), reply("Fixed.")], { provider: "claude", project: "inbox", session: "abcd1234-x" });
  assert.deepEqual(hit.cancelledSettles, [{ message: "and on the other host?" }]);
  assert.ok(hit.owner.includes("and on the other host?"), "a mid-turn message is the owner's words");
  const clean = [
    sessionSignals([prompt("a"), settle(), queued("x"), reply("b"), settle()], { provider: "claude", project: "p", session: "resettled" }),
    sessionSignals([prompt("a"), settle(), queued("<task-notification>", "task-notification"), reply("b")], { provider: "claude", project: "p", session: "notified" }),
    sessionSignals([prompt("a"), settle("mcp:other"), queued("x"), reply("b")], { provider: "claude", project: "p", session: "otherthread" }),
  ];
  for (const s of clean) assert.equal(s.cancelledSettles, undefined, s.session);
  const md = buildDigest([hit, ...clean], { days: 7, now: Date.parse("2026-12-17T12:00:00Z") });
  assert.match(md, /## Settles cancelled by a later message \(Claude\)/);
  assert.match(md, /1 Claude session settled, then got a message/);
  assert.match(md, /`inbox abcd1234` — 1x, last message: and on the other host\?/);
  assert.match(buildDigest(clean, { days: 7 }), /No cancelled settles recorded\./);
});

test("matchStandingDirectives and standingDirectives detect all standing-rule cues without false positives", () => {
  assert.equal(STANDING_DIRECTIVE_PATTERNS.length, 6);
  assert.deepEqual(matchStandingDirectives("Please make sure this always runs and remember never to skip it"), ["make sure", "always", "remember", "never"]);
  assert.deepEqual(matchStandingDirectives("From now on do not repeat that mistake"), ["from now on", "don't repeat"]);
  assert.deepEqual(matchStandingDirectives("Don’t repeat this prompt"), ["don't repeat"]);
  assert.deepEqual(matchStandingDirectives("Fix the typo in README"), []);
  assert.deepEqual(matchStandingDirectives(""), []);
  assert.deepEqual(matchStandingDirectives(null), []);

  // Fallback extraction when synthetic session objects omit precomputed `directives`.
  const dirs = standingDirectives([
    { provider: "claude", project: "p", session: "11111111", start: "2026-12-09T10:00:00Z", owner: ["always check mobile view", "ok thanks"] },
    { provider: "codex", project: "q", session: "22222222", start: "2026-12-08T10:00:00Z", owner: ["make sure tests pass"] },
  ]);
  assert.equal(dirs.length, 2);
  assert.equal(dirs[0].provider, "codex");
  assert.deepEqual(dirs[0].triggers, ["make sure"]);
  assert.equal(dirs[1].provider, "claude");
  assert.deepEqual(dirs[1].triggers, ["always"]);
});

test("sessionSignals handles legacy Codex records, response_item user fallback, plain-text exit codes, and private intermediate dirs", () => {
  const s = sessionSignals([
    { timestamp: "2026-12-08T08:00:00Z", type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /repo\n<INSTRUCTIONS>ignore</INSTRUCTIONS>" }] },
    { timestamp: "2026-12-08T08:00:01Z", type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>\nMake sure linting runs" }] },
    { timestamp: "2026-12-08T08:00:02Z", type: "function_call", name: "shell", call_id: "fc1" },
    { timestamp: "2026-12-08T08:00:03Z", type: "function_call_output", call_id: "fc1", output: "Exit code: 2\nWall time: 0.1s\nOutput:\nlint failed" },
    { timestamp: "2026-12-08T08:00:03Z", type: "function_call", name: "exec_command", call_id: "fc2" },
    { timestamp: "2026-12-08T08:00:03Z", type: "function_call_output", call_id: "fc2", output: JSON.stringify({ output: "", metadata: { exit_code: 1 } }) },
    { timestamp: "2026-12-08T08:00:04Z", type: "event_msg", payload: { type: "agent_message", message: "Lint fixed." } },
  ], { project: "codex", session: "legacy1" });
  assert.equal(s.provider, "codex");
  assert.deepEqual(s.owner, ["Make sure linting runs"]);
  assert.deepEqual(s.errors.map((e) => e.tool), ["shell", "exec_command"]);
  assert.equal(s.errors[1].text, "exit code 1");
  assert.equal(s.replies.length, 1);
  assert.equal(s.replies[0].preview, "Lint fixed.");
  assert.deepEqual(s.directives.map((d) => d.triggers), [["make sure"]]);

  const home = mkdtempSync(join(tmpdir(), "agent-log-perms-"));
  try {
    const dest = join(home, "archive");
    mkdirSync(join(dest, "antigravity"), { recursive: true, mode: 0o755 });
    const brain = join(home, "app", "brain");
    writeAgTranscript(brain, "permconv1", [agRecord({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "hi" })]);
    archiveAll({ sources: [{ name: "antigravity", root: brain }], dest });
    assert.equal(statSync(join(dest, "antigravity")).mode & 0o777, 0o700, "intermediate provider dir hardened to 0700");

    // Containment guard refuses traversal source names before creating or chmodding outside dest.
    const rawRoot = join(home, "raw");
    mkdirSync(rawRoot, { recursive: true });
    writeFileSync(join(rawRoot, "s1.jsonl"), user("hi"));
    assert.throws(() => archiveAll({ sources: [{ name: "../escape", root: rawRoot }], dest }), /escapes destination/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("Proof Gate 1 redaction check: decompressed .jsonl.zst archives have zero secret matches while seeded canary is caught", () => {
  const home = mkdtempSync(join(tmpdir(), "agent-log-pg1-"));
  try {
    // Build synthetic multi-shape credentials at runtime (no literal secrets in source).
    const ghSecret = "ghp_" + "Zx9Q".repeat(9);
    const googleSecret = "AIza" + "Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr7";
    const anthropicSecret = "sk-ant-" + "k9M2".repeat(7);
    const awsSecret = "AKIA" + "9X8Y7Z6W5V4U3T2S";
    const bearerSecret = "Bearer " + "Ab34Cd56Ef78Gh90Ij12Kl34";
    const jwtSecret = ["eyJ" + "hbGciOiJIUzI1NiJ9", "eyJ" + "zdWIiOiIxMjM0NTY3In0", "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"].join(".");
    const assignedSecret = "api_" + "key=" + "Ab12Cd34".repeat(3);
    const canarySecret = "ghp_" + "CaNaRy78".repeat(5);

    const brain = join(home, "app", "brain");
    writeAgTranscript(brain, "pg1-conv-01", [
      agRecord({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        conversation_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        content: `<USER_REQUEST><user_request>Use ${ghSecret} and ${googleSecret} and ${anthropicSecret}</user_request></USER_REQUEST>`,
      }),
      agRecord({
        type: "GENERIC",
        source: "MODEL",
        status: "ERROR",
        error: `Auth failed with ${awsSecret}, ${bearerSecret}, token=${jwtSecret}`,
        content: assignedSecret,
      }),
    ]);

    const dest = join(home, "archive");
    const r = archiveAll({ sources: [{ name: "antigravity", root: brain }], dest });
    assert.equal(r.copied, 1);

    // Same scanner applied to every decompressed archive and to the seeded canary.
    const ID_FIELDS = new Set(["id", "uuid", "parentUuid", "leafUuid", "sessionId", "session_id", "conversationId", "conversation_id", "tool_use_id", "toolUseID", "requestId", "promptId", "call_id", "turn_id"]);
    const scanTranscriptSecrets = (text) => {
      const hits = [];
      const walkVal = (val, key = "") => {
        if (typeof val === "string") {
          const found = shapesIn(val).filter((s) => !(ID_FIELDS.has(key) && s === "long-random"));
          if (found.length) hits.push({ key, shapes: found });
        } else if (Array.isArray(val)) {
          for (const item of val) walkVal(item, key);
        } else if (val && typeof val === "object") {
          for (const [k, v] of Object.entries(val)) walkVal(v, k);
        }
      };
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        try { walkVal(JSON.parse(line)); } catch {
          const found = shapesIn(line);
          if (found.length) hits.push({ key: "<raw>", shapes: found });
        }
      }
      return hits;
    };

    const zstFiles = [];
    const collectZst = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) collectZst(p);
        else if (e.isFile() && e.name.endsWith(".jsonl.zst")) zstFiles.push(p);
      }
    };
    collectZst(dest);
    assert.equal(zstFiles.length, 1);

    const decompressed = zstdDecompressSync(readFileSync(zstFiles[0])).toString("utf8");
    assert.deepEqual(scanTranscriptSecrets(decompressed), [], "decompressed archive must have zero secret matches");
    for (const s of [ghSecret, googleSecret, anthropicSecret, awsSecret, jwtSecret]) {
      assert.ok(!decompressed.includes(s));
    }

    // Seed canary secret into a copy and verify the exact same scanner catches it.
    const seeded = `${decompressed}\n${agRecord({ type: "USER_INPUT", content: `leaked ${canarySecret}` })}`;
    const canaryHits = scanTranscriptSecrets(seeded);
    assert.ok(canaryHits.length > 0, "seeded canary secret must be caught by the same scanner");
    assert.ok(canaryHits.some((h) => h.shapes.includes("github-token")));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("cleanTranscript keeps a __proto__ key as a key of the copy, masked, and never as its prototype", () => {
  // Atlas Guard js-prototype-pollution-utility: out[k] = v with k "__proto__" set the copy's
  // prototype, so JSON.stringify dropped the key and its value. Object.fromEntries keeps it.
  const token = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
  const line = `{"type":"user","__proto__":{"note":"key ${token}"},"constructor":{"prototype":"kept"}}`;
  const out = JSON.parse(cleanTranscript(line));
  assert.ok(Object.hasOwn(out, "__proto__"), "the __proto__ key is still there");
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.ok(!JSON.stringify(out).includes(token), "its value is masked like any other");
  assert.deepEqual(out.constructor, { prototype: "kept" });
  assert.equal({}.note, undefined, "Object.prototype is untouched");
});

test("the digest counts a settle that names the chat's own thread (from currentThreadId), not one naming another thread", () => {
  const own = "mcp:launch:own";
  const settle = (threadId) => ({ type: "assistant", message: { id: `m${Math.random()}`, content: [{ type: "tool_use", id: `t${Math.random()}`, name: "mcp__t3-code__t3_thread_organize", input: { action: "settle", threadId } }] } });
  const listed = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: [{ type: "text", text: `{"projectId":null,"currentThreadId":"${own}","threads":[]}` }] }] } };
  const prompt = (text) => ({ type: "user", message: { role: "user", content: text } });
  const queued = { type: "attachment", attachment: { type: "queued_command", prompt: "late", commandMode: "prompt" } };
  const mine = sessionSignals([prompt("a"), listed, settle(own), queued], { provider: "claude", project: "p", session: "own-id" });
  assert.deepEqual(mine.cancelledSettles, [{ message: "late" }]);
  const sweep = sessionSignals([prompt("a"), listed, settle("mcp:other"), queued], { provider: "claude", project: "p", session: "sweep" });
  assert.equal(sweep.cancelledSettles, undefined);
});
