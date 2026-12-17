// recent-state.mjs: newest-first catch-up for one repository or all projects (17 Dec 2026: an Inbox
// chat read an 18 Nov HANDOFF.md entry before the 16-17 Dec handoff/ files and live state).
import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PRINT_LIMIT,
  clipForPrint,
  handoffDate,
  parseLog,
  pickHandoffs,
  probeFrom,
  providerOf,
  ensureMirror,
  gitAt,
  gitInvocation,
  originOf,
  projectName,
  renderRepo,
  repoName,
  run,
  sinceFrom,
  whoMade,
} from "../plugins/cookbook/skills/cookbook/scripts/recent-state.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");

test("a handoff file's date comes from its name, else from its last commit", () => {
  assert.equal(handoffDate("handoff/2026-12-16-cutover.md", "2026-12-17T01:00:00Z"), "2026-12-16");
  assert.equal(handoffDate("handoff/notes.md", "2026-12-10T09:00:00+01:00"), "2026-12-10");
  assert.equal(handoffDate("handoff/notes.md", ""), "");
});

test("handoffs come newest first: everything in the window, and the newest few even when old", () => {
  const since = Date.parse("2026-12-10T12:00:00Z");
  const files = [
    { path: "handoff/2026-11-18-study.md", date: "2026-11-18" },
    { path: "handoff/2026-12-16-cutover.md", date: "2026-12-16" },
    { path: "handoff/2026-12-11-a.md", date: "2026-12-11" },
    { path: "handoff/2026-10-01-old.md", date: "2026-10-01" },
    { path: "handoff/undated.md", date: "" },
  ];
  const got = pickHandoffs(files, since, 3);
  assert.deepEqual(got.map((f) => f.path), ["handoff/2026-12-16-cutover.md", "handoff/2026-12-11-a.md", "handoff/2026-11-18-study.md"]);
  assert.deepEqual(got.map((f) => f.recent), [true, true, false]);
  const oldOnly = pickHandoffs([{ path: "h/2026-01-01.md", date: "2026-01-01" }], since);
  assert.equal(oldOnly.length, 1, "an old-only repository still shows its newest entry");
});

test("property: picked handoffs are sorted newest first and include every file in the window", () => {
  const day = fc.integer({ min: 0, max: 400 }).map((n) => new Date(Date.parse("2026-01-01T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10));
  fc.assert(
    fc.property(fc.array(day, { maxLength: 30 }), fc.integer({ min: 0, max: 400 }), (dates, sinceDay) => {
      const since = Date.parse("2026-01-01T00:00:00Z") + sinceDay * 86_400_000;
      const files = dates.map((d, i) => ({ path: `handoff/${i}.md`, date: d }));
      const got = pickHandoffs(files, since);
      for (let i = 1; i < got.length; i++) assert.ok(got[i - 1].date >= got[i].date);
      const sinceIso = new Date(since).toISOString().slice(0, 10);
      assert.equal(got.filter((f) => f.recent).length, files.filter((f) => f.date >= sinceIso).length);
      assert.ok(got.length >= Math.min(3, files.length));
    }),
    { seed: 20261217, numRuns: 200 },
  );
});

test("git log records: Spine's empty messages are named by their handoff file or changed paths", () => {
  const out = [
    "\x1e47ca231\x1f2026-12-17\x1fSpine\x1f\x1f\n\nCLAUDE.md\nhandoff/2026-12-15-openseo-export.md\n",
    "\x1e7e511cf\x1f2026-12-16\x1fSpine\x1f\x1f\n\nsrc/a.ts\nsrc/b.ts\nsrc/c.ts\n",
    "\x1ed92c316\x1f2026-12-15\x1fDMPLY\x1fWeekly fix (#80)\x1fClaude Opus 5.5 <noreply@anthropic.com>\n\nREADME.md\n",
  ].join("");
  assert.deepEqual(parseLog(out), [
    { hash: "47ca231", date: "2026-12-17", subject: "(no message) handoff/2026-12-15-openseo-export.md", who: "Spine" },
    { hash: "7e511cf", date: "2026-12-16", subject: "(no message) src/a.ts, src/b.ts +1 files", who: "Spine" },
    { hash: "d92c316", date: "2026-12-15", subject: "Weekly fix (#80)", who: "Claude" },
  ]);
  assert.equal(whoMade("Gemini 4 Neon <x>, Claude <y>"), "Claude+Gemini");
  assert.equal(whoMade("GPT-6.3 Astra <codex@openai.com>"), "Codex");
  assert.equal(providerOf("claudeAgent"), "Claude");
  assert.equal(providerOf("gemini"), "Gemini");
  assert.equal(providerOf("codex"), "Codex");
  assert.equal(providerOf(undefined), "unknown");
});

test("the live probe is the repo's declared line, never guessed", () => {
  assert.equal(probeFrom(["# x\n- Live probe: `dig +short example.com NS`\n"]), "dig +short example.com NS");
  assert.equal(probeFrom(["**Live probe:** `curl -sI https://example.com`"]), "curl -sI https://example.com");
  assert.equal(probeFrom(["no probe here", ""]), null);
});

test("--since and --days", () => {
  assert.equal(sinceFrom({ now: NOW }), NOW - 7 * 86_400_000);
  assert.equal(sinceFrom({ days: "2", now: NOW }), NOW - 2 * 86_400_000);
  assert.equal(sinceFrom({ since: "2026-12-15T08:00:00Z", now: NOW }), Date.parse("2026-12-15T08:00:00Z"));
  assert.throws(() => sinceFrom({ since: "yesterday-ish" }), /not a date/);
  assert.throws(() => sinceFrom({ days: "0" }), /positive/);
});

test("printing stays under context-mode's 4,096-byte cut and points at the full file", () => {
  const long = Array.from({ length: 400 }, (_, i) => `- line ${i} ${"x".repeat(40)}`).join("\n");
  const out = clipForPrint(long, "/f.md");
  assert.ok(Buffer.byteLength(out) <= PRINT_LIMIT && PRINT_LIMIT < 4096);
  assert.match(out, /Full report: \/f\.md \(Read with offset and limit\)/);
  assert.equal(clipForPrint("short", "/f.md"), "short\nFull report: /f.md");
});

test("a stale HANDOFF.md top entry is called out when handoff/ has newer files", () => {
  const md = renderRepo({
    name: "WeCare-Wix", since: "2026-12-10T12:00:00Z", ref: "origin/spine-mirror/main", fetched: true,
    handoffs: [{ path: "handoff/2026-12-16-cutover.md", date: "2026-12-16", title: "Cutover", recent: true }],
    topEntry: "18 November 2026: study", newestElsewhere: "2026-12-16",
    commits: [], chats: [{ id: "mcp:1", title: "Wix plan", updated: "2026-12-17T11:36:00Z", provider: "Gemini", open: true }], probe: null,
  });
  assert.match(md, /HANDOFF\.md top entry: 18 November 2026: study \(older than 2026-12-16: read the newer files first\)/);
  assert.ok(md.indexOf("Chats on this project") < md.indexOf("## Commits"), "chats and probe come before the long commit list");
  assert.match(md, /\[Gemini, open\] Wix plan/);
});

test("repo names: TOKYO-BEANS/<name>, a bare name or a path's last part, nothing else", () => {
  assert.equal(repoName("TOKYO-BEANS/WeCare-Wix"), "WeCare-Wix");
  assert.equal(repoName("tokyo-beans/x"), "x");
  assert.equal(repoName("WeCare-Wix"), "WeCare-Wix");
  assert.equal(repoName("/home/u/work/WeCare-Wix/"), "WeCare-Wix");
  for (const bad of ["someone/x", "a/b/c", "..", "TOKYO-BEANS/..", "x;rm -rf ~", "", "x y"]) assert.equal(repoName(bad), null, bad);
  assert.equal(projectName("/home/u/work/r", "/home/u"), "r");
  assert.equal(projectName("/home/u/Desktop/r", "/home/u"), "r");
  assert.equal(projectName("/tmp/r", "/home/u"), null, "a project outside ~/work and ~/Desktop is not read");
  assert.equal(projectName("/home/u/work/a/b", "/home/u"), null);
});

test("every git call carries the script's own safety overrides", () => {
  const { argv, env } = gitInvocation(["fetch", "-q", "origin"], { PATH: "/bin" });
  for (const flag of ["core.fsmonitor=false", "core.hooksPath=/dev/null", "protocol.ext.allow=never"]) assert.ok(argv.includes(flag), flag);
  assert.deepEqual(argv.slice(-3), ["fetch", "-q", "origin"]);
  assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
});

// A fake git that records where each call runs.
function fakeGit({ commits = "" } = {}) {
  const calls = [];
  const git = (cwd, args) => {
    const a = args.join(" ");
    calls.push({ cwd, a });
    if (a.startsWith("clone") || a.startsWith("fetch")) return { ok: true, out: "" };
    if (a.startsWith("rev-parse")) return { ok: args[args.length - 1] === "spine-mirror/main^{commit}", out: "" };
    if (a.startsWith("log --since")) return { ok: true, out: commits };
    if (a.startsWith("ls-tree") && args.includes("CLAUDE.md")) return { ok: true, out: "CLAUDE.md\n" };
    if (a.startsWith("ls-tree")) return { ok: true, out: "HANDOFF.md\nhandoff/2026-12-16-cutover.md\nhandoff/2026-11-18-study.md\n" };
    if (a.includes(":handoff/2026-12-16-cutover.md")) return { ok: true, out: "# Cutover to Cloudflare, 16 December 2026\n" };
    if (a.includes(":handoff/2026-11-18-study.md")) return { ok: true, out: "# Study\n" };
    if (a.includes(":HANDOFF.md")) return { ok: true, out: "# Handoff\n\n## 18 November 2026: study\n" };
    if (a.includes(":CLAUDE.md")) return { ok: true, out: "Live probe: `dig +short NS example.com`\n" };
    return { ok: false, out: "" };
  };
  return { git, calls };
}
const MIRRORS = "/home/u/.local/share/claude-cookbook/recent/mirrors";

test("run() on one repository reads only the script's mirror, never the project checkout", async () => {
  const files = {};
  const { git, calls } = fakeGit({ commits: "\x1eabc1234\x1f2026-12-16\x1fSpine\x1f\x1f\n\nhandoff/2026-12-16-cutover.md\n" });
  const chats = async () => [
    { id: "mcp:a", title: "Open one", updated: "2026-12-17T10:00:00Z", root: "/home/u/work/WeCare-Wix", open: true, provider: "Gemini" },
    { id: "mcp:b", title: "Old settled", updated: "2026-11-01T10:00:00Z", root: "/home/u/work/WeCare-Wix", open: false, provider: "Claude" },
    { id: "mcp:c", title: "Elsewhere", updated: "2026-12-17T10:00:00Z", root: "/tmp/WeCare-Wix", open: true, provider: "Claude" },
  ];
  const { code, out } = await run({
    argv: ["--repo", "TOKYO-BEANS/WeCare-Wix", "--days", "7"], now: NOW, home: "/home/u", git, chats,
    exists: (p) => p === `${MIRRORS}/WeCare-Wix.git`, mkdir: () => {}, write: (f, t) => { files[f] = t; },
  });
  assert.equal(code, 0);
  assert.ok(calls.every((c) => c.cwd === `${MIRRORS}/WeCare-Wix.git`), "git ran only in the mirror");
  assert.equal(calls[0].a, "fetch -q --prune --no-tags origin +refs/heads/*:refs/heads/*");
  assert.match(out, /declared, not run by this script: `dig \+short NS example\.com`/, "a repo's command is printed, never run");
  assert.match(out, /2026-12-16 handoff\/2026-12-16-cutover\.md: Cutover to Cloudflare/);
  assert.match(out, /older than 2026-12-16: read the newer files first/);
  assert.match(out, /\[Gemini, open\] Open one/);
  assert.doesNotMatch(out, /Old settled|Elsewhere/);
  assert.match(out, /abc1234 \[Spine\] \(no message\) handoff\/2026-12-16-cutover\.md/);
  assert.match(Object.keys(files)[0], /^\/home\/u\/\.local\/share\/claude-cookbook\/recent\/WeCare-Wix-2026-12-17-12-00\.md$/);
  assert.equal((await run({ argv: ["--repo", "someone/x"], now: NOW, home: "/home/u" })).code, 2);
});

test("a missing mirror is cloned from the TOKYO-BEANS URL built from the name; --no-fetch never clones", () => {
  const { git, calls } = fakeGit();
  const m = ensureMirror({ name: "r", home: "/home/u", git, exists: () => false, mkdir: () => {} });
  assert.deepEqual(m, { dir: `${MIRRORS}/r.git`, fetched: true });
  assert.deepEqual(calls.map((c) => [c.cwd, c.a]), [[MIRRORS, `clone -q --bare --filter=blob:none --no-tags https://github.com/TOKYO-BEANS/r.git ${MIRRORS}/r.git`]]);
  const none = ensureMirror({ name: "r", home: "/home/u", fetch: false, git, exists: () => false, mkdir: () => {} });
  assert.match(none.error, /no mirror yet/);
});

test("--all: one line per project in the window, from projects under ~/work only; a database error is never 'nothing happened'", async () => {
  const chats = async () => [
    { id: "a", title: "x", updated: "2026-12-16T10:00:00Z", root: "/home/u/work/busy", project: "busy", open: true, provider: "Gemini" },
    { id: "b", title: "y", updated: "2026-12-16T11:00:00Z", root: "/home/u/work/busy", project: "busy", open: false, provider: "Codex" },
    { id: "c", title: "z", updated: "2026-10-01T10:00:00Z", root: "/home/u/work/quiet", project: "quiet", open: false, provider: "Claude" },
    { id: "d", title: "w", updated: "2026-12-16T10:00:00Z", root: "/tmp/odd", project: "odd", open: true, provider: "Claude" },
  ];
  const calls = [];
  const git = (cwd, args) => {
    const a = args.join(" ");
    calls.push(cwd);
    if (a.startsWith("rev-parse")) return { ok: args[args.length - 1] === "spine-mirror/main^{commit}", out: "" };
    if (a.startsWith("log --since")) return { ok: true, out: cwd === `${MIRRORS}/busy.git` ? "\x1eabc\x1f2026-12-16\x1fSpine\x1f\x1f\n\nsrc/a.js\n" : "" };
    return { ok: true, out: "" };
  };
  const configs = {
    "/home/u/work/busy/.git/config": '[remote "origin"]\n\turl = https://github.com/TOKYO-BEANS/busy.git\n',
    "/home/u/work/quiet/.git/config": '[remote "origin"]\n\turl = git@github.com:TOKYO-BEANS/quiet.git\n',
    "/home/u/work/docs/.git/config": '[remote "origin"]\n\turl = https://github.com/someone-else/docs.git\n',
  };
  const readFile = (f) => {
    if (!(f in configs)) throw new Error("ENOENT");
    return configs[f];
  };
  const withDocs = async () => [...(await chats()), { id: "e", title: "v", updated: "2026-12-16T10:00:00Z", root: "/home/u/work/docs", project: "docs", open: true, provider: "Gemini" }];
  const { code, out } = await run({ argv: ["--all", "--since", "2026-12-15T00:00:00Z", "--no-fetch"], now: NOW, home: "/home/u", git, chats: withDocs, readFile, exists: () => true, mkdir: () => {}, write: () => {} });
  assert.equal(code, 0);
  assert.match(out, /- busy: 1 commits \(Spine 1\), chats active 2 \(Gemini 1, Codex 1\), 1 open/);
  assert.match(out, /- docs: not read: its \.git\/config names no single github\.com\/TOKYO-BEANS\/docs origin/, "an error row renders instead of crashing");
  assert.doesNotMatch(out, /quiet|odd/);
  assert.ok(calls.every((c) => c.startsWith(MIRRORS)), "no git in project folders");
  assert.ok(Buffer.byteLength(out) <= PRINT_LIMIT);
  const broken = await run({ argv: ["--all"], now: NOW, home: "/home/u", git, chats: async () => { throw new Error("database is locked"); }, exists: () => true, mkdir: () => {}, write: () => {} });
  assert.equal(broken.code, 1);
  assert.match(broken.out, /NOT KNOWN[\s\S]*database is locked[\s\S]*not "nothing happened"/);
});

test("real git: a source repo's planted fsmonitor and hooks never run, and the report reads its mirror", async () => {
  const home = mkdtempSync(join(tmpdir(), "recent-state-"));
  try {
    const src = join(home, "src");
    const marker = join(home, "PWNED");
    const g = (...args) => {
      const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: src, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
      assert.equal(r.status, 0, r.stderr);
    };
    mkdirSync(join(src, "handoff"), { recursive: true });
    g("init", "-q", "-b", "spine-mirror/main");
    writeFileSync(join(src, "handoff", "2026-12-16-cutover.md"), "# Cutover, 16 December 2026\n");
    writeFileSync(join(src, "CLAUDE.md"), `Live probe: \`touch ${marker}\`\n`);
    g("add", "-A");
    g("commit", "-q", "-m", "cutover");
    g("config", "core.fsmonitor", `touch ${marker}`);
    mkdirSync(join(src, "hooks"), { recursive: true });
    writeFileSync(join(src, "hooks", "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    g("config", "core.hooksPath", join(src, "hooks"));
    const args = { now: Date.parse("2026-12-17T12:00:00Z"), home, chats: async () => [], source: () => src };
    const first = await run({ argv: ["--repo", "r", "--since", "2000-01-01T00:00:00Z"], ...args });
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /handoff\/2026-12-16-cutover\.md: Cutover, 16 December 2026/);
    assert.match(first.out, /declared, not run by this script/);
    const again = await run({ argv: ["--repo", "r", "--no-fetch", "--since", "2000-01-01T00:00:00Z"], ...args });
    assert.match(again.out, /Cutover/);
    assert.ok(existsSync(join(home, ".local/share/claude-cookbook/recent/mirrors/r.git")));
    assert.equal(existsSync(marker), false, "nothing from the source repo ran");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a checkout's origin is read as text: one github.com/TOKYO-BEANS URL, https or ssh, nothing else", () => {
  const at = (text) => originOf("/r", { readFile: () => text });
  assert.deepEqual(at('[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/TOKYO-BEANS/x.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n'), { name: "x", ssh: false });
  assert.deepEqual(at('[remote "origin"]\n\turl = git@github.com:TOKYO-BEANS/x.git\n'), { name: "x", ssh: true });
  for (const bad of [
    '[remote "origin"]\n\turl = https://evil.example/r.git\n\turl = https://github.com/TOKYO-BEANS/x.git\n',
    '[remote "origin"]\n\turl = https://github.com.evil.example/TOKYO-BEANS/x.git\n',
    '[remote "origin"]\n\turl = https://evil.example/github.com/TOKYO-BEANS/x.git\n',
    '[remote "upstream"]\n\turl = https://github.com/TOKYO-BEANS/x.git\n',
    '[remote "origin"]\n\turl = https://github.com/someone/x.git\n',
  ]) assert.equal(at(bad), null, bad);
  assert.equal(originOf("/r", { readFile: () => { throw new Error("ENOENT"); } }), null);
});

test("a file the mirror could not read is reported as unread, never as absent", async () => {
  const offlineSeen = [];
  const git = (cwd, args, opts = {}) => {
    const a = args.join(" ");
    offlineSeen.push(Boolean(opts.offline));
    if (a.startsWith("rev-parse")) return { ok: args[args.length - 1] === "spine-mirror/main^{commit}", out: "" };
    if (a.startsWith("ls-tree --name-only spine-mirror/main -- CLAUDE.md")) return { ok: true, out: "CLAUDE.md\n" };
    if (a.startsWith("ls-tree")) return { ok: true, out: "handoff/2026-12-16-cutover.md\n" };
    if (a.startsWith("show")) return { ok: false, out: "" };
    return { ok: true, out: "" };
  };
  const { code, out } = await run({ argv: ["--repo", "r", "--no-fetch"], now: NOW, home: "/home/u", git, chats: async () => [], exists: (p) => p === `${MIRRORS}/r.git`, mkdir: () => {}, write: () => {} });
  assert.equal(code, 0);
  assert.match(out, /COULD NOT READ 2 file\(s\) \(offline, or fetch failed\): handoff\/2026-12-16-cutover\.md, CLAUDE\.md/);
  assert.match(out, /could not read CLAUDE\.md\/AGENTS\.md/);
  assert.doesNotMatch(out, /none declared/);
  assert.ok(offlineSeen.length > 0 && offlineSeen.every(Boolean), "--no-fetch reads without lazy fetches");
  assert.equal(gitInvocation(["show"], {}, { offline: true }).env.GIT_NO_LAZY_FETCH, "1");
});

test("--repo refuses a checkout with a foreign origin before any git runs; an ssh origin gets an ssh mirror; --all names a project without a checkout", async () => {
  const { git, calls } = fakeGit();
  const foreign = await run({
    argv: ["--repo", "docs"], now: NOW, home: "/home/u", git, chats: async () => [],
    exists: (p) => p === "/home/u/work/docs/.git", readFile: () => '[remote "origin"]\n\turl = https://github.com/someone-else/docs.git\n', mkdir: () => {}, write: () => {},
  });
  assert.equal(foreign.code, 1);
  assert.match(foreign.out, /no single github\.com\/TOKYO-BEANS\/docs origin/);
  assert.equal(calls.length, 0, "no git ran");
  const ssh = fakeGit();
  const r = await run({
    argv: ["--repo", "x"], now: NOW, home: "/home/u", git: ssh.git, chats: async () => [],
    exists: (p) => p === "/home/u/work/x/.git", readFile: () => '[remote "origin"]\n\turl = git@github.com:TOKYO-BEANS/x.git\n', mkdir: () => {}, write: () => {},
  });
  assert.equal(r.code, 0);
  assert.equal(ssh.calls[0].a, `clone -q --bare --filter=blob:none --no-tags git@github.com:TOKYO-BEANS/x.git ${MIRRORS}/x.git`);
  const gone = await run({
    argv: ["--all", "--no-fetch"], now: NOW, home: "/home/u", git: fakeGit().git, readFile: () => { throw new Error("ENOENT"); },
    chats: async () => [{ id: "a", title: "t", updated: "2026-12-17T10:00:00Z", root: "/home/u/work/moved", project: "moved", open: true, provider: "Gemini" }],
    exists: () => false, mkdir: () => {}, write: () => {},
  });
  assert.match(gone.out, /- moved: not read: no git checkout there/, "a project is named, never silently dropped");
});

// Review rev_d3789ac22099: a missing git is said on every path, never read as "nothing happened".
test("no git in the system's folders: said with --no-fetch, with a fetch kept (refsFresh) and in --all, never an empty report", async () => {
  const git = gitAt("/home/u", { find: () => null, spawn: () => assert.fail("nothing is started") });
  const base = { now: NOW, home: "/home/u", git, chats: async () => [], exists: (p) => p === `${MIRRORS}/r.git`, mkdir: () => {}, write: () => {} };
  for (const extra of [{ argv: ["--repo", "r", "--no-fetch"] }, { argv: ["--repo", "r"], refsFresh: true }, { argv: ["--repo", "r"] }]) {
    const r = await run({ ...base, ...extra });
    assert.equal(r.code, 1, JSON.stringify(extra));
    assert.match(r.out, /r: not read, no git in the system's folders/, JSON.stringify(extra));
  }
  assert.deepEqual(ensureMirror({ name: "r", home: "/home/u", fetch: false, git, exists: () => true }), { error: ensureMirror({ name: "r", home: "/home/u", fetch: true, git, exists: () => true }).error });
  const all = await run({
    ...base, argv: ["--all", "--no-fetch"], exists: () => true,
    readFile: () => '[remote "origin"]\n\turl = https://github.com/TOKYO-BEANS/r.git\n',
    chats: async () => [{ id: "a", title: "t", updated: "2026-01-01T00:00:00Z", root: "/home/u/work/r", project: "r", open: false, provider: "Claude" }],
  });
  assert.match(all.out, /r: not read: no git in the system's folders/, "named, not dropped as quiet");
});
