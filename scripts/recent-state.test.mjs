// recent-state.mjs: newest-first catch-up for one repository or all projects (17 Dec 2026: an Inbox
// chat read an 18 Nov HANDOFF.md entry before the 16-17 Dec handoff/ files and live state).
import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  PRINT_LIMIT,
  clipForPrint,
  handoffDate,
  parseLog,
  pickHandoffs,
  probeFrom,
  providerOf,
  renderRepo,
  repoDirFor,
  run,
  sinceFrom,
  trustProblem,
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

test("run() on one repository, with fake git and T3 database", async () => {
  const files = {};
  const git = (_dir, args) => {
    const a = args.join(" ");
    if (a === "config --local --get remote.origin.url") return { ok: true, out: "https://github.com/TOKYO-BEANS/WeCare-Wix.git\n" };
    if (a === "config --local --list --name-only") return { ok: true, out: "core.repositoryformatversion\nremote.origin.url\nremote.origin.fetch\nbranch.main.remote\nbranch.main.merge\n" };
    if (a.startsWith("fetch")) return { ok: true, out: "" };
    if (a.startsWith("rev-parse")) return { ok: a.includes("origin/spine-mirror/main"), out: "" };
    if (a.startsWith("log --since")) return { ok: true, out: "\x1eabc1234\x1f2026-12-16\x1fSpine\x1f\x1f\n\nhandoff/2026-12-16-cutover.md\n" };
    if (a.startsWith("ls-tree")) return { ok: true, out: "HANDOFF.md\nhandoff/2026-12-16-cutover.md\nhandoff/2026-11-18-study.md\n" };
    if (a.includes(":handoff/2026-12-16-cutover.md")) return { ok: true, out: "# Cutover to Cloudflare, 16 December 2026\n" };
    if (a.includes(":handoff/2026-11-18-study.md")) return { ok: true, out: "# Study\n" };
    if (a.includes(":HANDOFF.md")) return { ok: true, out: "# Handoff\n\n## 18 November 2026: study\n" };
    if (a.includes(":CLAUDE.md")) return { ok: true, out: "Live probe: `dig +short NS example.com`\n" };
    return { ok: false, out: "" };
  };
  const chats = async () => [
    { id: "mcp:a", title: "Open one", updated: "2026-12-17T10:00:00Z", root: "/home/u/work/WeCare-Wix", open: true, provider: "Gemini" },
    { id: "mcp:b", title: "Old settled", updated: "2026-11-01T10:00:00Z", root: "/home/u/work/WeCare-Wix", open: false, provider: "Claude" },
  ];
  const { code, out } = await run({
    argv: ["--repo", "TOKYO-BEANS/WeCare-Wix", "--days", "7", "--probe"], now: NOW, home: "/home/u", git, chats,
    exists: (p) => p === "/home/u/work/WeCare-Wix/.git", mkdir: () => {}, write: (f, t) => { files[f] = t; },
  });
  assert.equal(code, 0);
  assert.match(out, /declared, not run by this script: `dig \+short NS example\.com`/, "a repo's command is printed, never run");
  assert.match(out, /2026-12-16 handoff\/2026-12-16-cutover\.md: Cutover to Cloudflare/);
  assert.match(out, /older than 2026-12-16: read the newer files first/);
  assert.match(out, /\[Gemini, open\] Open one/);
  assert.doesNotMatch(out, /Old settled/);
  assert.match(out, /abc1234 \[Spine\] \(no message\) handoff\/2026-12-16-cutover\.md/);
  assert.equal(Object.keys(files).length, 1);
  assert.match(Object.keys(files)[0], /^\/home\/u\/\.local\/share\/claude-cookbook\/recent\/WeCare-Wix-2026-12-17-12-00\.md$/);
  const missing = await run({ argv: ["--repo", "nope"], now: NOW, home: "/home/u", exists: () => false });
  assert.equal(missing.code, 2);
  const home = { home: "/home/u", exists: (p) => p.endsWith("/.git") };
  assert.equal(repoDirFor("/home/u/work/x", home), "/home/u/work/x");
  assert.equal(repoDirFor("/etc", home), null, "no path outside ~/work and ~/Desktop");
  assert.equal(repoDirFor("/home/u/work/x/../../.ssh", home), null);
  assert.equal(repoDirFor("TOKYO-BEANS/..", home), null);
  assert.equal(repoDirFor("TOKYO-BEANS/x", home), "/home/u/work/x");
});

const fakeGit = ({ url = "https://github.com/TOKYO-BEANS/r.git", keys = "remote.origin.url\nremote.origin.fetch\n", commits = "" } = {}) => {
  const calls = [];
  const git = (_dir, args) => {
    const a = args.join(" ");
    calls.push(a);
    if (a === "config --local --get remote.origin.url") return { ok: true, out: `${url}\n` };
    if (a === "config --local --list --name-only") return { ok: true, out: keys };
    if (a.startsWith("rev-parse")) return { ok: a.includes("spine-mirror"), out: "" };
    if (a.startsWith("log --since")) return { ok: true, out: commits };
    return { ok: true, out: "" };
  };
  return { git, calls };
};

test("a checkout with a foreign origin or a planted git config key is reported, and no other git runs in it", async () => {
  for (const [opts, why] of [
    [{ url: "https://github.com/someone-else/r.git" }, /origin is not github\.com\/TOKYO-BEANS/],
    [{ url: "ext::sh -c touch% /tmp/x" }, /origin is not/],
    [{ keys: "remote.origin.url\ncore.sshcommand\n" }, /unexpected keys \(core\.sshcommand\)/],
    [{ keys: "remote.origin.url\ncore.fsmonitor\n" }, /core\.fsmonitor/],
    [{ keys: "remote.origin.url\ncredential.helper\nalias.log\n" }, /credential\.helper, alias\.log/],
  ]) {
    assert.match(trustProblem("/home/u/work/r", { git: fakeGit(opts).git }), why);
    const { git, calls } = fakeGit(opts);
    const { code, out } = await run({ argv: ["--repo", "r"], now: NOW, home: "/home/u", git, chats: async () => [], exists: () => true, mkdir: () => {}, write: () => {} });
    assert.equal(code, 1);
    assert.match(out, /not read/);
    assert.ok(calls.length > 0 && calls.every((c) => c.startsWith("config --local")), `only config reads ran: ${calls}`);
  }
  assert.equal(trustProblem("/home/u/work/r", { git: fakeGit().git }), null, "a clean checkout passes");
});

test("--all: one line per project in the window, untrusted ones named, and a database error is never 'nothing happened'", async () => {
  const chats = async () => [
    { id: "a", title: "x", updated: "2026-12-16T10:00:00Z", root: "/home/u/work/busy", project: "busy", open: true, provider: "Gemini" },
    { id: "b", title: "y", updated: "2026-12-16T11:00:00Z", root: "/home/u/work/busy", project: "busy", open: false, provider: "Codex" },
    { id: "c", title: "z", updated: "2026-10-01T10:00:00Z", root: "/home/u/work/quiet", project: "quiet", open: false, provider: "Claude" },
    { id: "d", title: "w", updated: "2026-12-16T10:00:00Z", root: "/home/u/work/odd", project: "odd", open: true, provider: "Claude" },
  ];
  const git = (dir, args) => {
    const a = args.join(" ");
    if (a === "config --local --get remote.origin.url") return { ok: true, out: dir.endsWith("odd") ? "https://evil.example/r.git" : "https://github.com/TOKYO-BEANS/r.git" };
    if (a === "config --local --list --name-only") return { ok: true, out: "remote.origin.url\n" };
    if (a.startsWith("rev-parse")) return { ok: a.includes("spine-mirror"), out: "" };
    if (a.startsWith("log --since")) return { ok: true, out: dir.endsWith("busy") ? "\x1eabc\x1f2026-12-16\x1fSpine\x1f\x1f\n\nsrc/a.js\n" : "" };
    return { ok: true, out: "" };
  };
  const { code, out } = await run({ argv: ["--all", "--since", "2026-12-15T00:00:00Z", "--no-fetch"], now: NOW, home: "/home/u", git, chats, exists: () => true, mkdir: () => {}, write: () => {} });
  assert.equal(code, 0);
  assert.match(out, /- busy: 1 commits \(Spine 1\), chats active 2 \(Gemini 1, Codex 1\), 1 open/);
  assert.match(out, /- odd: not read: origin is not github\.com\/TOKYO-BEANS/);
  assert.doesNotMatch(out, /quiet/, "a project with nothing in the window is left out");
  assert.ok(Buffer.byteLength(out) <= PRINT_LIMIT);
  const broken = await run({ argv: ["--all"], now: NOW, home: "/home/u", git, chats: async () => { throw new Error("database is locked"); }, exists: () => true, mkdir: () => {}, write: () => {} });
  assert.equal(broken.code, 1);
  assert.match(broken.out, /NOT KNOWN[\s\S]*database is locked[\s\S]*not "nothing happened"/);
});

test("T3 Code's branch merge-base keys are plain data and do not make a checkout untrusted", () => {
  const keys = "core.repositoryformatversion\nremote.origin.url\nremote.origin.fetch\nbranch.t3/fix-x.t3-merge-base\nbranch.t3/fix-x.t3-merge-base-ref\nbranch.docs/a.b.gh-merge-base\n";
  const git = (_d, args) => ({ ok: true, out: args.includes("--get") ? "https://github.com/TOKYO-BEANS/r.git" : keys });
  assert.equal(trustProblem("/home/u/work/r", { git }), null);
});
