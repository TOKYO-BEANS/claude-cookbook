// The freshness gate (recipes/freshness.md). The replay is the case of 17 December 2026: a chat
// on a branch 6 commits behind what landed, a Cookbook 2 landings old loaded, no catch-up run.
// It must be told at its first message and refused at its first change, as Claude Code, as Codex
// and as Gemini, until the branch holds what landed.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { PASS_MS, PROMPT_MS, PROVIDERS, RETRY_MS, START_BUDGET_MS, TOOL_BUDGET_MS, commits, decide, normalize, patchFiles, render, plainChain, shellTargets } from "../plugins/cookbook/hooks/freshness-gate-lib.mjs";
import { bounded, check, checkoutAt, cleanEnv, gitBin, userHome, verdictOf } from "../plugins/cookbook/skills/cookbook/scripts/freshness.mjs";
import { gitAt } from "../plugins/cookbook/skills/cookbook/scripts/recent-state.mjs";
import { gate } from "../plugins/cookbook/hooks/freshness-gate.mjs";
import { GEMINI_HOOK, codexGateKeys, codexTrust, gateCommand, install, sync, withCodexGate, withGeminiGate } from "../plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs";
import { gitFolders, headCommit } from "../plugins/cookbook/skills/cookbook/scripts/lib/git-folders.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-12-17T10:00:00Z", GIT_COMMITTER_DATE: "2026-12-17T10:00:00Z" } });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const land = (src, file, text) => {
  mkdirSync(join(src, file, ".."), { recursive: true });
  writeFileSync(join(src, file), text);
  git(src, "add", "-A");
  git(src, "commit", "-q", "--allow-empty-message", "-m", "");
  return git(src, "rev-parse", "HEAD");
};
// A checkout whose origin reads as one of our repositories (the gate reads the URL as text).
const cloneAs = (src, dir, name) => {
  git(join(dir, ".."), "clone", "-q", src, dir);
  const config = join(dir, ".git", "config");
  writeFileSync(config, readFileSync(config, "utf8").replace(/url = .*/, `url = https://github.com/TOKYO-BEANS/${name}.git`));
};

// The three providers' own shapes of the same two moments.
const firstMessage = { claude: (cwd) => ({ hook_event_name: "UserPromptSubmit", session_id: "s1", cwd }), codex: (cwd) => ({ hook_event_name: "UserPromptSubmit", session_id: "s1", cwd }), gemini: (cwd) => ({ hookEventName: "SessionStart", conversationId: "s1", cwd }) };
const firstEdit = {
  claude: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Edit", tool_input: { file_path: join(cwd, "README.md") } }),
  codex: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: README.md\n@@\n-a\n+b\n*** End Patch" } }),
  gemini: (cwd) => ({ hookEventName: "PreToolUse", conversationId: "s1", cwd, toolCall: { name: "edit_file", args: { Path: join(cwd, "README.md") } } }),
};
const commit = {
  claude: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Bash", tool_input: { command: "git add -A && git commit -m x" } }),
  codex: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Bash", tool_input: { command: "git commit -m x" } }),
  gemini: (cwd) => ({ hookEventName: "PreToolUse", conversationId: "s1", cwd, toolCall: { name: "run_command", args: { CommandLine: "git commit -m x" } } }),
};

test("replay, 17 December 2026: 6 behind, Cookbook 2 landings old, no catch-up: told at once and refused, for each provider", { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-replay-"));
  try {
    const src = (name) => join(home, "src", name);
    for (const name of ["sign-in-tools", "claude-cookbook"]) {
      mkdirSync(src(name), { recursive: true });
      git(src(name), "init", "-q", "-b", "spine-mirror/main");
    }
    // The repository the chat arrived in, and its branch cut before six landings.
    land(src("sign-in-tools"), "README.md", "a\n");
    const checkout = join(home, "work-tree");
    cloneAs(src("sign-in-tools"), checkout, "sign-in-tools");
    git(checkout, "switch", "-q", "-c", "t3/job");
    for (let i = 1; i <= 5; i += 1) land(src("sign-in-tools"), `lib/f${i}.mjs`, `${i}\n`);
    land(src("sign-in-tools"), "handoff/2026-12-17-google-logins.md", "# Both logins read-only, 17 December 2026\n");
    // The Cookbook: loaded at c1, two landings since (the catch-up rule itself among them).
    const c1 = land(src("claude-cookbook"), "plugins/cookbook/skills/cookbook/SKILL.md", "map\n");
    const market = join(home, ".claude", "plugins", "marketplaces", "claude-cookbook");
    mkdirSync(join(market, ".."), { recursive: true });
    cloneAs(src("claude-cookbook"), market, "claude-cookbook");
    land(src("claude-cookbook"), "plugins/cookbook/skills/cookbook/recipes/catch-up.md", "# Catch up newest first\n");
    land(src("claude-cookbook"), "plugins/cookbook/hooks/hooks.json", "{}\n");
    const loadedRoot = join(home, ".claude", "plugins", "cache", "claude-cookbook", "cookbook", c1.slice(0, 12));

    for (const provider of PROVIDERS) {
      const run = async (input, state) => {
        const r = await decide({ norm: normalize(input, provider), now: NOW, state, locate: checkoutAt, check: (path, { catchUp }) => check({ path, home, now: NOW, provider, loadedRoot: provider === "claude" ? loadedRoot : "", catchUp, source: src, ttlMs: 0, chats: async () => [] }) });
        return { ...r, out: render(provider, provider === "gemini" ? input.hookEventName : input.hook_event_name, r) };
      };
      // 1. The first message: the chat is told, with nothing asked of it.
      const told = await run(firstMessage[provider](checkout), {});
      assert.equal(told.deny, "", provider);
      assert.match(told.context, /Branch of sign-in-tools: 6 commits BEHIND origin\/spine-mirror\/main/, provider);
      assert.match(told.context, /merge, never rebase.*git -C '.*work-tree' fetch origin && git -C '.*work-tree' merge origin\/spine-mirror\/main/, provider);
      assert.match(told.context, /uncommitted work.*--autostash/, provider);
      assert.match(told.context, /handoff\/2026-12-17-google-logins\.md: Both logins read-only/, `${provider}: the catch-up report is in the note`);
      assert.match(told.context, /Cookbook clone .*2 landings behind/, provider);
      assert.match(told.context, /freshness-setup\.mjs' sync/, provider);
      if (provider === "claude") {
        assert.match(told.context, new RegExp(`Cookbook loaded in this session: commit ${c1.slice(0, 12)}, 2 landings behind`));
        assert.match(told.context, /plugins\/cookbook\/hooks\/hooks\.json, plugins\/cookbook\/skills\/cookbook\/recipes\/catch-up\.md/, "the pages changed since the loaded copy are named");
        assert.equal(told.out.hookSpecificOutput.additionalContext, told.context);
      } else if (provider === "codex") assert.equal(told.out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
      else assert.equal(told.out.injectSteps[0].systemMessage.systemMessage, told.context);

      // 2. The first change and a commit are refused while the branch is behind: every time.
      let state = told.state;
      for (const input of [firstEdit[provider](checkout), commit[provider](checkout), firstEdit[provider](checkout)]) {
        const r = await run(input, state);
        state = r.state;
        assert.match(r.deny, /6 commits BEHIND/, provider);
        if (provider === "gemini") assert.deepEqual(Object.keys(r.out).sort(), ["decision", "reason"]);
        else assert.equal(r.out.hookSpecificOutput.permissionDecision, "deny");
        if (provider === "gemini") assert.equal(r.out.decision, "deny");
      }
      // A chat that never got the first message (hook added mid-chat) is refused all the same.
      assert.match((await run(firstEdit[provider](checkout), {})).deny, /6 commits BEHIND[\s\S]*google-logins/, provider);
    }

    // 3. After the merge the same calls go ahead, with nothing more said about the branch.
    git(checkout, "fetch", "-q", src("sign-in-tools"), "spine-mirror/main");
    git(checkout, "merge", "-q", "FETCH_HEAD");
    for (const provider of PROVIDERS) {
      const call = (input, state) => decide({ norm: normalize(input, provider), now: NOW, state, locate: checkoutAt, check: (path, { catchUp }) => check({ path, home, now: NOW, provider, catchUp, source: src, ttlMs: 0, chats: async () => [] }) });
      const told = { repos: { "sign-in-tools": { toldAt: NOW - 1000, checkedAt: NOW - 1000 } }, cookbookAt: NOW - 1000 };
      const edit = await call(firstEdit[provider](checkout), told);
      assert.equal(edit.deny, "", provider);
      assert.equal(edit.state.repos["sign-in-tools"].tops[checkoutAt(checkout).top].okAt, NOW);
      assert.equal((await call(commit[provider](checkout), edit.state)).deny, "", provider);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a checkout's HEAD is read from files: a loose branch, a packed one, a detached one, a worktree", () => {
  const root = mkdtempSync(join(tmpdir(), "freshness-head-"));
  try {
    const repo = join(root, "r");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "a"), "a");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "a");
    const sha = git(repo, "rev-parse", "HEAD");
    assert.deepEqual(headCommit(gitFolders(repo)), { sha, branch: "main" });
    git(repo, "pack-refs", "--all");
    assert.deepEqual(headCommit(gitFolders(join(repo, "not", "there", "yet.txt"))), { sha, branch: "main" });
    git(repo, "worktree", "add", "-q", "-b", "t3/x", join(root, "wt"));
    const wt = gitFolders(join(root, "wt"));
    assert.equal(wt.top, join(root, "wt"));
    assert.deepEqual(headCommit(wt), { sha, branch: "t3/x" });
    git(repo, "checkout", "-q", "--detach");
    assert.deepEqual(headCommit(gitFolders(repo)), { sha, branch: "" });
    writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/../../etc/passwd\n");
    assert.equal(headCommit(gitFolders(repo)), null);
    assert.equal(checkoutAt(repo), null, "no origin of ours: not gated");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("each provider's call is read into one shape", () => {
  assert.deepEqual(patchFiles("*** Begin Patch\n*** Add File: a/b.md\n+x\n*** Update File: c.mjs\n*** Move to: d.mjs\n*** Delete File: e\n*** End Patch"), ["a/b.md", "c.mjs", "d.mjs", "e"]);
  assert.deepEqual(normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", tool_name: "apply_patch", tool_input: { command: "*** Update File: x/y.md" } }, "codex").paths, ["/w/x/y.md"]);
  assert.deepEqual(normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", tool_name: "Write", tool_input: { file_path: "/r/a.md" } }, "claude").paths, ["/r/a.md"]);
  assert.deepEqual(normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", tool_name: "NotebookEdit", tool_input: { notebook_path: "/r/n.ipynb" } }, "claude").paths, ["/r/n.ipynb"]);
  assert.equal(normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", tool_name: "Bash", tool_input: { command: "ls -la" } }, "claude").kind, "", "a command that changes nothing is not gated");
  assert.equal(normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/w", agent_id: "a1", tool_name: "Edit", tool_input: { file_path: "/w/a" } }, "claude").sub, true);
  const g = normalize({ hookEventName: "PreToolUse", conversationId: "child", rootConversationId: "root", cwd: "/w", toolCall: { name: "write_file", args: { Path: "a.md" } } }, "gemini");
  assert.deepEqual([g.session, g.sub, g.paths], ["root", true, ["/w/a.md"]]);
  assert.equal(normalize({ hookEventName: "PreToolUse", conversationId: "c", cwd: "/w", toolCall: { name: "read_file", args: { Path: "a.md" } } }, "gemini").kind, "");
  assert.deepEqual(normalize({ hookEventName: "PreToolUse", conversationId: "c", cwd: "/w", toolCall: { name: "run_command", args: { CommandLine: "node /s/bin/spine.mjs bridge submit --repo-dir /r/x --wait" } } }, "gemini"), { kind: "tool", session: "c", cwd: "/w", sub: false, paths: ["/r/x"], submit: true, guessed: false, base: "/w", tooMany: false, also: false });
});

test("a commit or a submit is found in a shell command, with the folder it names", () => {
  assert.deepEqual(shellTargets("git commit -m x", "/w"), { submit: false, dirs: ["/w"], guessed: false, base: "/w", tooMany: false, also: false });
  assert.deepEqual(shellTargets("cd /r/a && git add -A && git commit -qm x", "/w"), { submit: false, dirs: ["/r/a", "/w"], guessed: false, base: "/w", tooMany: false, also: true });
  assert.deepEqual(shellTargets("git -C '/r/b c' -c user.name=x commit -m x", "/w"), { submit: false, dirs: ["/r/b c"], guessed: false, base: "/w", tooMany: false, also: false });
  assert.deepEqual(shellTargets("git --no-pager commit", "/w"), { submit: false, dirs: ["/w"], guessed: false, base: "/w", tooMany: false, also: false });
  assert.deepEqual(shellTargets("node /home/agent/work/spine/bin/spine.mjs bridge submit --repo TOKYO-BEANS/x --repo-dir sub --wait", "/w"), { submit: true, dirs: ["/w/sub", "/w"], guessed: false, base: "/w", tooMany: false, also: true });
  for (const other of ["git log --grep commit", "git status", "git commit-graph write", "echo recommit", "spine bridge sync --push-mirror", ""]) assert.equal(shellTargets(other, "/w"), null, other);
  // The folder git itself is pointed at, however it is named, is measured; only a plain -C
  // leaves the folder the command is run from out.
  assert.deepEqual(shellTargets("git --git-dir=/r/c/.git commit", "/w").dirs, ["/r/c", "/w"]);
  assert.deepEqual(shellTargets("git --git-dir /r/c/.git --work-tree /r/d commit", "/w").dirs, ["/r/c", "/r/d", "/w"]);
  assert.deepEqual(shellTargets("bash -c \"cd /r/e && git commit -m x\"", "/w").dirs, ["/r/e", "/w"]);
  // "~" and $HOME have one meaning for the hook's user: they are read, not dropped.
  assert.deepEqual(shellTargets("git -C ~/work/repo commit", "/w", "/H").dirs, ["/H/work/repo", "/w"]);
  assert.deepEqual(shellTargets("cd ~/repo && git commit", "/w", "/H").dirs, ["/H/repo", "/w"]);
  assert.deepEqual(shellTargets('cd "$HOME/repo" && git commit', "/w", "/H").dirs, ["/H/repo", "/w"]);
  assert.deepEqual(shellTargets("cd ${HOME}/r; git commit", "/w", "/H").dirs, ["/H/r", "/w"]);
  // A folder held in another variable cannot be read from the text. The commit is not let
  // through unmeasured: the chat's own folder is measured in its place, and the call says so.
  assert.deepEqual(shellTargets('WT="/tmp/x"; cd "$WT" && git commit -m x', "/w"), { submit: false, dirs: ["/w"], guessed: true, base: "/w", tooMany: false, also: false });
  assert.deepEqual(shellTargets('cd "$(mktemp -d)" && git commit', "/w"), { submit: false, dirs: ["/w"], guessed: true, base: "/w", tooMany: false, also: false });
  // One unreadable folder among readable ones is enough: the chat's folder is measured beside them.
  assert.deepEqual(shellTargets('cd /tmp && git -C "$R" commit', "/w"), { submit: false, dirs: ["/tmp", "/w"], guessed: true, base: "/w", tooMany: false, also: true });
  assert.deepEqual(shellTargets("git -C /a commit && git -C $B commit", "/w"), { submit: false, dirs: ["/a", "/w"], guessed: true, base: "/w", tooMany: false, also: true });
});

const current = (text = "report") => ({ verdict: "current", cookbookStale: false, text });
const at = (name) => () => ({ name });
const tool = (paths = ["/r/a.md"], extra = {}) => ({ kind: "tool", session: "s", cwd: "/r", sub: false, paths, submit: false, ...extra });
const start = { kind: "start", session: "s", cwd: "/r", sub: false, paths: [], submit: false };

test("a chat is stopped once to read, passes four hours, and is checked again at a submit", async () => {
  let calls = 0;
  const check = async (_path, { catchUp }) => {
    calls += 1;
    return current(catchUp ? "with catch-up" : "short");
  };
  const first = await decide({ norm: tool(), now: NOW, state: {}, locate: at("x"), check });
  assert.match(first.deny, /^with catch-up\nThis stops once/);
  const again = await decide({ norm: tool(), now: NOW + 1000, state: first.state, locate: at("x"), check });
  assert.deepEqual([again.deny, again.context, calls], ["", "", 1], "inside four hours nothing is measured");
  await decide({ norm: tool(["/r"], { submit: true }), now: NOW + 2000, state: first.state, locate: at("x"), check });
  assert.equal(calls, 2, "a submit is always measured");
  const later = await decide({ norm: tool(), now: NOW + PASS_MS, state: first.state, locate: at("x"), check });
  assert.deepEqual([later.deny, calls], ["", 3], "after four hours it is measured again, and an up-to-date branch passes in silence");
  // A chat told at its first message is not stopped at its first change.
  const told = await decide({ norm: start, now: NOW, state: {}, locate: at("x"), check });
  assert.equal(told.context, "with catch-up");
  assert.equal((await decide({ norm: tool(), now: NOW + 5, state: told.state, locate: at("x"), check })).deny, "");
});

test("the owner's later messages look again every half hour, and speak only when something is behind", async () => {
  // The note in the shape the gate writes it: a pass is kept per checkout.
  const here = () => ({ name: "x", top: "/r" });
  const seen = { repos: { x: { toldAt: NOW, tops: { "/r": { checkedAt: NOW, okAt: NOW } } } }, cookbookAt: NOW };
  assert.equal((await decide({ norm: tool(), now: NOW + 1, state: seen, locate: here, check: () => assert.fail("a pass is not measured again") })).deny, "", "the note is a pass to begin with");
  let verdict = "current";
  const check = async () => ({ verdict, cookbookStale: false, text: `now ${verdict}` });
  assert.equal((await decide({ norm: start, now: NOW + PROMPT_MS - 1, state: seen, locate: here, check: () => assert.fail("too soon") })).context, "");
  assert.equal((await decide({ norm: start, now: NOW + PROMPT_MS, state: seen, locate: here, check })).context, "");
  verdict = "behind";
  const r = await decide({ norm: start, now: NOW + PROMPT_MS, state: seen, locate: here, check });
  assert.equal(r.context, "now behind");
  assert.equal(r.state.repos.x.tops["/r"].okAt, undefined, "a branch found behind loses its pass, so its next change is measured");
  assert.match((await decide({ norm: tool(), now: NOW + PROMPT_MS + 1, state: r.state, locate: here, check })).deny, /now behind/);
});

test("a check that cannot be taken never stops a call, says so, and is not retried at every edit", async () => {
  let calls = 0;
  const check = async () => {
    calls += 1;
    return { verdict: "unknown", cookbookStale: false, text: "NOT KNOWN" };
  };
  const r = await decide({ norm: tool(), now: NOW, state: {}, locate: at("x"), check });
  assert.deepEqual([r.deny, r.context], ["", "NOT KNOWN"]);
  await decide({ norm: tool(), now: NOW + RETRY_MS - 1, state: r.state, locate: at("x"), check });
  assert.equal(calls, 1);
  await decide({ norm: tool(), now: NOW + RETRY_MS, state: r.state, locate: at("x"), check });
  assert.equal(calls, 2);
  assert.equal(verdictOf({ name: "x" }, { behind: 0, stale: true }), "unknown", "a failed fetch is never 'up to date'");
  assert.equal(verdictOf({ name: "x" }, { behind: null }), "unknown");
  assert.equal(verdictOf(null, null), "outside");
});

test("a check keeps to its time budget, and a message that could not check leaves the first change free to", async () => {
  let clock = 0;
  const given = [];
  const git = bounded((_cwd, _args, _opts, timeout) => {
    given.push(timeout);
    clock += 4000;
    return { ok: true, out: "" };
  }, 7000, () => clock);
  git("/", []);
  git("/", []);
  assert.deepEqual(given, [7000, 3000], "each call gets what is left");
  assert.deepEqual(git("/", []), { ok: false, out: "" }, "and none once the budget is spent");
  const unknown = async () => ({ verdict: "unknown", cookbookStale: false, text: "NOT KNOWN" });
  const told = await decide({ norm: start, now: NOW, state: {}, locate: at("x"), check: unknown });
  assert.equal(told.context, "NOT KNOWN");
  assert.equal(told.state.repos.x.unknownAt, undefined);
  let measured = false;
  await decide({ norm: tool(), now: NOW + 1, state: told.state, locate: at("x"), check: async () => ((measured = true), current()) });
  assert.equal(measured, true, "the change is measured with its own, longer budget");
});

test("a subagent or a delegate child gets no note and no stop to read, but a branch behind is refused for it too", async () => {
  const never = () => assert.fail("not measured");
  const behind = async () => ({ verdict: "behind", cookbookStale: true, text: "BEHIND" });
  for (const who of [{ norm: { ...tool(), sub: true } }, { norm: tool(), delegate: true }]) {
    assert.equal((await decide({ ...who, norm: { ...start, sub: who.norm.sub }, now: NOW, state: {}, locate: at("x"), check: never })).context, "");
    const ok = await decide({ ...who, now: NOW, state: {}, locate: at("x"), check: async (_p, { catchUp }) => (assert.equal(catchUp, false), { ...current(), cookbookStale: true }) });
    assert.deepEqual([ok.deny, ok.context], ["", ""], "up to date: it goes ahead, with nothing said");
    assert.equal(ok.state.repos.x.toldAt, undefined, "its chat's own first note is still owed");
    assert.match((await decide({ ...who, now: NOW, state: {}, locate: at("x"), check: behind })).deny, /^BEHIND/);
  }
  assert.equal((await decide({ norm: tool(), now: NOW, state: {}, locate: () => null, check: never })).deny, "", "a folder outside our repositories is not gated");
  // Outside a repository a chat hears once when the Cookbook it reads is old, and nothing else.
  const stale = await decide({ norm: start, now: NOW, state: {}, locate: () => null, check: async () => ({ verdict: "outside", cookbookStale: true, text: "old" }) });
  assert.equal(stale.context, "old");
  assert.equal((await decide({ norm: start, now: NOW + 1, state: stale.state, locate: () => null, check: never })).context, "");
});

test("property: a branch behind what landed never passes a change, whatever the chat's notes hold and whoever makes it", async () => {
  const junk = fc.oneof(fc.constant(undefined), fc.integer(), fc.constant(NOW), fc.constant(NOW - 5), fc.string(), fc.constant(null));
  const note = fc.record({ toldAt: junk, checkedAt: junk, okAt: fc.oneof(fc.constant(undefined), fc.constant(null), fc.string(), fc.integer({ max: NOW - PASS_MS })), unknownAt: fc.oneof(fc.constant(undefined), fc.string(), fc.integer({ max: NOW - RETRY_MS })) }, { requiredKeys: [] });
  const state = fc.record({ repos: fc.oneof(fc.constant(undefined), fc.constant([]), fc.dictionary(fc.constantFrom("x", "y", "__proto__", "constructor"), fc.oneof(note, fc.string()))), cookbookAt: junk }, { requiredKeys: [] });
  await fc.assert(
    fc.asyncProperty(state, fc.constantFrom(...PROVIDERS), fc.boolean(), fc.boolean(), fc.boolean(), async (st, provider, submit, sub, delegate) => {
      const r = await decide({ norm: tool(["/r/a"], { submit, sub }), now: NOW, state: st, delegate, locate: at("x"), check: async () => ({ verdict: "behind", cookbookStale: false, text: "BEHIND" }) });
      const out = render(provider, "PreToolUse", r);
      return r.deny.startsWith("BEHIND") && (provider === "gemini" ? out.decision === "deny" : out.hookSpecificOutput.permissionDecision === "deny");
    }),
    { numRuns: 300 },
  );
});

test("property: no input and no notes make the gate throw, and it prints a denial only with a reason", async () => {
  const anything = fc.oneof(fc.anything(), fc.record({ hook_event_name: fc.constantFrom("PreToolUse", "UserPromptSubmit", "Stop"), hookEventName: fc.constantFrom("PreToolUse", "SessionStart"), session_id: fc.string(), conversationId: fc.string(), cwd: fc.string(), tool_name: fc.constantFrom("Edit", "Bash", "apply_patch", "Read"), tool_input: fc.anything(), toolCall: fc.anything() }, { requiredKeys: [] }));
  await fc.assert(
    fc.asyncProperty(anything, fc.anything(), fc.constantFrom(...PROVIDERS), fc.constantFrom("current", "behind", "unknown", "outside"), async (input, st, provider, verdict) => {
      const norm = normalize(input, provider);
      const r = await decide({ norm, now: NOW, state: st !== null && typeof st === "object" && !Array.isArray(st) ? st : {}, locate: at("x"), check: async () => ({ verdict, cookbookStale: false, text: "t" }) });
      const out = render(provider, "PreToolUse", r);
      if (verdict !== "behind" && norm.kind === "tool" && r.deny && !r.deny.includes("stops once")) return false;
      return out === null || typeof JSON.stringify(out) === "string";
    }),
    { numRuns: 300 },
  );
});

test("install wires Codex and Gemini once, keeps other hooks, and writes nothing the second time", () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-install-"));
  try {
    assert.deepEqual(install({ home }).map((r) => r.state), ["absent", "absent"], "a provider that is not set up here gets no file");
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(home, ".gemini", "config"), { recursive: true });
    const other = { hooks: { PreToolUse: [{ matcher: "^Bash$", hooks: [{ type: "command", command: "/x/other.sh" }] }], Stop: [{ hooks: [{ type: "command", command: "/x/stop.sh" }] }] } };
    writeFileSync(join(home, ".codex", "hooks.json"), JSON.stringify(other));
    writeFileSync(join(home, ".gemini", "config", "hooks.json"), JSON.stringify({ lint: { PostToolUse: [] } }));
    assert.deepEqual(install({ home, write: false }).map((r) => r.state), ["missing", "missing"]);
    assert.deepEqual(install({ home, node: "/usr/bin/node" }).map((r) => [r.state, r.wrote]), [["wired", true], ["wired", true]]);
    assert.deepEqual(install({ home, node: "/usr/bin/node" }).map((r) => [r.state, r.wrote]), [["wired", false], ["wired", false]]);
    const codex = JSON.parse(readFileSync(join(home, ".codex", "hooks.json"), "utf8"));
    assert.equal(codex.hooks.PreToolUse.length, 2);
    assert.deepEqual(codex.hooks.Stop, other.hooks.Stop);
    assert.equal(codex.hooks.PreToolUse[1].matcher, "^(Bash|apply_patch)$");
    assert.equal(codex.hooks.UserPromptSubmit[0].hooks[0].command, gateCommand("codex", { home, node: "/usr/bin/node" }));
    const gemini = JSON.parse(readFileSync(join(home, ".gemini", "config", "hooks.json"), "utf8"));
    assert.deepEqual(Object.keys(gemini), ["lint", GEMINI_HOOK]);
    assert.match(gemini[GEMINI_HOOK].PreToolUse[0].hooks[0].command, /^\/usr\/bin\/node '.*\/marketplaces\/claude-cookbook\/plugins\/cookbook\/hooks\/freshness-gate\.mjs' --provider gemini$/);
    // T3 Code's own Antigravity folder reads the same file through a link, like its other config.
    const t3 = join(home, ".t3", "userdata", "providers", "antigravity", "ac0a3dfd6dddb209", "config");
    mkdirSync(t3, { recursive: true });
    assert.equal(install({ home, write: false })[2].state, "missing");
    const linked = install({ home })[2];
    assert.deepEqual([linked.provider, linked.state, linked.wrote], ["gemini (T3 Code)", "wired", true]);
    assert.equal(readlinkSync(join(t3, "hooks.json")), join(home, ".gemini", "config", "hooks.json"));
    assert.deepEqual([install({ home })[2].state, install({ home })[2].wrote], ["wired", false]);
    rmSync(join(t3, "hooks.json"));
    writeFileSync(join(t3, "hooks.json"), "{}");
    assert.equal(install({ home })[2].state, "unreadable", "a file of its own there is never replaced");
    writeFileSync(join(home, ".codex", "hooks.json"), "{not json");
    assert.equal(install({ home })[0].state, "unreadable", "a file that cannot be read is never overwritten");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  fc.assert(fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (file) => {
    const once = withCodexGate(file, "node 'x/freshness-gate.mjs' --provider codex");
    const g = withGeminiGate(file, "node 'x/freshness-gate.mjs' --provider gemini");
    return JSON.stringify(withCodexGate(once, "node 'x/freshness-gate.mjs' --provider codex")) === JSON.stringify(once) && JSON.stringify(withGeminiGate(g, "node 'x/freshness-gate.mjs' --provider gemini")) === JSON.stringify(g);
  }));
});

test("the plugin's hooks.json runs the gate at a chat's messages and before its changes", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../plugins/cookbook/hooks/hooks.json", import.meta.url), "utf8"));
  const runs = (groups) => groups.filter((g) => g.hooks.some((h) => h.command.includes("/hooks/freshness-gate.mjs")));
  assert.equal(runs(hooks.UserPromptSubmit).length, 1);
  assert.ok(START_BUDGET_MS < runs(hooks.UserPromptSubmit)[0].hooks[0].timeout * 1000, "the check ends before its hook is killed");
  assert.ok(TOOL_BUDGET_MS < runs(hooks.PreToolUse)[0].hooks[0].timeout * 1000);
  const pre = runs(hooks.PreToolUse);
  assert.equal(pre.length, 1);
  for (const name of ["Edit", "Write", "NotebookEdit", "Bash", "PowerShell"]) assert.match(name, new RegExp(`^(${pre[0].matcher})$`), name);
});

test("a commit is found word by word, and a crafted command costs no more than its length", () => {
  for (const yes of ["git commit", "git commit -m x", "cd /r && git commit", "git -C /r commit -m x", "git -C \"/a b\" -c user.name=x --no-pager commit", "(git commit)", "x; git commit; y", "git --git-dir=/r/.git commit", "/usr/bin/git commit", "env git commit", "command git commit", "GIT_DIR=/r/.git git commit", "bash -c \"git commit -m x\"", "sh -c 'cd /r && git commit -m \"x\"'", "git -P commit", "git -p commit", "git --git-dir /x/.git commit", "git --work-tree /x commit", "git --namespace n commit", "git --exec-path /e commit", "git --config-env a=B commit", "\"/usr/bin/git\" commit", "'git' commit -m x", "git \"commit\""]) assert.equal(commits(yes), true, yes);
  for (const no of ["git log --grep commit", "git status", "git commit-graph write", "echo recommit", "/usr/bin/gitx commit", "echo git; commit", "git -C commit", "git show commit", ""]) assert.equal(commits(no), false, no);
  // The shape the scanner named for the old single pattern: it doubled the work with every repeat.
  const crafted = `git${" -C \" -C \"".repeat(20_000)} x`;
  const started = process.hrtime.bigint();
  assert.equal(commits(crafted), false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 500, "one pass over 180 000 characters");
});

test("property: finding a commit never throws and takes one pass, whatever the command", () => {
  fc.assert(fc.property(fc.array(fc.constantFrom("git", "-C", "-c", "commit", "--x=1", "\"", "'", " ", ";", "&&", "(", ")", "a b", "\n"), { maxLength: 400 }), (parts) => typeof commits(parts.join(" ")) === "boolean"));
});

const GATE = new URL("../plugins/cookbook/hooks/freshness-gate.mjs", import.meta.url).pathname;
const behindCheck = async () => ({ verdict: "behind", cookbookStale: true, text: "Branch of x: 6 commits BEHIND origin/spine-mirror/main", cb: { clone: { behind: 2 } } });

test("a refusal is printed even when the gate cannot keep its own notes or start the sync", async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-gate-"));
  try {
    // The folder the notes go in cannot be made: a file stands where it should be (as with a
    // full disk or a read-only home, every write below the answer fails).
    mkdirSync(join(home, ".local", "share", "claude-cookbook"), { recursive: true });
    writeFileSync(join(home, ".local", "share", "claude-cookbook", "freshness"), "in the way");
    let synced = 0;
    const deps = { checkoutAt: () => ({ name: "x" }), check: behindCheck, startSync: () => (synced += 1) };
    for (const provider of PROVIDERS) {
      for (const input of [firstEdit[provider]("/r"), commit[provider]("/r")]) {
        const out = await gate({ input, provider, home, now: NOW, deps });
        assert.equal(provider === "gemini" ? out.decision : out.hookSpecificOutput.permissionDecision, "deny", provider);
        assert.match(provider === "gemini" ? out.reason : out.hookSpecificOutput.permissionDecisionReason, /6 commits BEHIND/, provider);
      }
    }
    assert.equal(synced, 0, "no sync is started when its stamp cannot be written");
    rmSync(join(home, ".local", "share", "claude-cookbook", "freshness"));
    const thrown = await gate({ input: firstEdit.claude("/r"), provider: "claude", home, now: NOW, deps: { ...deps, startSync: () => { throw new Error("spawn failed"); } } });
    assert.equal(thrown.hookSpecificOutput.permissionDecision, "deny", "a sync that cannot start loses nothing");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the gate's stamp and notes are written beside and renamed over: a link at their name is never followed", async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-links-"));
  try {
    const base = join(home, ".local", "share", "claude-cookbook", "freshness");
    mkdirSync(join(base, "state"), { recursive: true });
    const victim = join(home, "victim.txt");
    writeFileSync(victim, "keep me");
    const stamp = join(base, "sync-started");
    const notes = join(base, "state", `${createHash("sha256").update("claude\ns1").digest("hex").slice(0, 24)}.json`);
    symlinkSync(victim, stamp);
    symlinkSync(victim, notes);
    let synced = 0;
    const deps = { checkoutAt: () => ({ name: "x" }), check: behindCheck, startSync: () => (synced += 1) };
    const out = await gate({ input: firstEdit.claude("/r"), provider: "claude", home, now: Date.now() + 3_600_000, deps });
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.equal(readFileSync(victim, "utf8"), "keep me", "the file the links pointed at is untouched");
    assert.equal(typeof JSON.parse(readFileSync(notes, "utf8")).repos.x.checkedAt, "number");
    assert.equal(lstatSync(stamp).isSymbolicLink(), false, "the link was replaced by the stamp");
    assert.equal(lstatSync(notes).isSymbolicLink(), false, "the link was replaced by the notes");
    assert.equal(synced, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the hook as a program: bad input, empty input and an unknown provider end in exit 0 with nothing said", async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-program-"));
  try {
    const read = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", cwd: home, tool_name: "Read", tool_input: { file_path: join(home, "a") } });
    const edit = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", cwd: home, tool_name: "Edit", tool_input: { file_path: join(home, "a.md") } });
    for (const [args, stdin] of [[[], "{not json"], [[], ""], [["--provider", "codex"], "[]"], [["--provider", "nobody"], read], [["--provider"], read], [["--provider", "gemini"], "null"], [[], edit]]) {
      const r = spawnSync(process.execPath, [GATE, ...args], { input: stdin, encoding: "utf8", env: { ...process.env, HOME: home }, timeout: 30_000 });
      assert.equal(r.status, 0, `${args.join(" ")} ${stdin.slice(0, 20)}: ${r.stderr}`);
      assert.equal(r.stdout, "", `${args.join(" ")} ${stdin.slice(0, 20)}`);
    }
    // The program takes the user's home from the password database, so every input runs in-process
    // too, with this home: a call that measures nothing writes nothing (review rev_f059036e42ae).
    for (const [args, stdin] of [[[], "{not json"], [[], ""], [["--provider", "codex"], "[]"], [["--provider", "nobody"], read], [["--provider"], read], [["--provider", "gemini"], "null"], [[], edit]]) {
      // As the program does: input it cannot parse never reaches gate(); an unknown provider is Claude.
      let input;
      try {
        input = JSON.parse(stdin);
      } catch {
        continue;
      }
      const provider = ["claude", "codex", "gemini"].includes(args[1]) ? args[1] : "claude";
      assert.equal(await gate({ input, provider, home }), null, `${args.join(" ")} ${stdin.slice(0, 20)}: nothing said`);
    }
    assert.equal(existsSync(join(home, ".local")), false, "a call that measures nothing writes nothing");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("git files are read without following a link, without waiting on a pipe, and never whole", () => {
  const dir = mkdtempSync(join(tmpdir(), "freshness-gitfiles-"));
  try {
    git(dir, "init", "-q", "-b", "main");
    const sha = land(dir, "a.md", "a\n");
    const head = join(dir, ".git", "HEAD");
    assert.deepEqual(headCommit(gitFolders(dir)), { sha, branch: "main" });
    // Names git allows beyond letters and digits are read too; names it refuses are not made into paths.
    for (const name of ["fix+retry", "user@topic", "feat/über"]) {
      mkdirSync(join(dir, ".git", "refs", "heads", name, ".."), { recursive: true });
      writeFileSync(join(dir, ".git", "refs", "heads", name), `${sha}\n`);
      writeFileSync(head, `ref: refs/heads/${name}\n`);
      assert.deepEqual(headCommit(gitFolders(dir)), { sha, branch: name }, name);
    }
    for (const name of ["a..b", "-x", "x.lock", "a/../b", "a b", "a//b", ".hidden", "x@{1}", "a\\b"]) {
      writeFileSync(head, `ref: refs/heads/${name}\n`);
      assert.equal(headCommit(gitFolders(dir)), null, name);
    }
    // The config, where the origin is read: a link to an endless file makes the checkout "not one
    // of ours" (no origin read), it does not hang or fill the reader.
    const config = join(dir, ".git", "config");
    writeFileSync(config, '[remote "origin"]\n\turl = https://github.com/TOKYO-BEANS/x.git\n');
    writeFileSync(head, "ref: refs/heads/main\n");
    assert.equal(checkoutAt(dir)?.name, "x");
    rmSync(config);
    symlinkSync("/dev/zero", config);
    assert.equal(checkoutAt(dir), null);
    // A link to an endless file in HEAD's place: refused, not read.
    rmSync(head);
    symlinkSync("/dev/zero", head);
    assert.equal(headCommit(gitFolders(dir)), null);
    // A pipe in HEAD's place: the read does not wait for a writer.
    rmSync(head);
    if (spawnSync("mkfifo", [head]).status === 0) {
      const started = Date.now();
      assert.equal(headCommit(gitFolders(dir)), null);
      assert.ok(Date.now() - started < 2000, "no wait on a pipe");
    }
    // A loose ref that is a link, and a file far over the size a ref can have.
    rmSync(head);
    writeFileSync(head, "ref: refs/heads/main\n");
    const ref = join(dir, ".git", "refs", "heads", "main");
    rmSync(ref, { force: true });
    symlinkSync("/dev/zero", ref);
    assert.equal(headCommit(gitFolders(dir)), null, "neither the link nor a missing packed-refs gives a commit");
    rmSync(ref);
    writeFileSync(ref, `${sha}\n${"x".repeat(100_000)}`);
    assert.equal(headCommit(gitFolders(dir)), null, "a ref file far too large is not read");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex trust is read, never written, and only the gate's own entries count", () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-trust-"));
  try {
    assert.equal(codexTrust({ home }), "none", "no Codex here at all");
    mkdirSync(join(home, ".codex"), { recursive: true });
    const file = join(home, ".codex", "hooks.json");
    const config = join(home, ".codex", "config.toml");
    const trust = (...keys) => writeFileSync(config, `model = "x"\n${keys.map((k) => `\n[hooks.state."${file}:${k}"]\ntrusted_hash = "sha256:aa"\n`).join("")}`);
    trust("pre_tool_use:0:0", "user_prompt_submit:0:0");
    assert.equal(codexGateKeys({ home }), null);
    assert.equal(codexTrust({ home }), "none", "trust entries without the gate in hooks.json prove nothing");
    // Another hook stands before the gate, so the gate's PreToolUse entry is group 1, not 0.
    writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [{ matcher: "^Bash$", hooks: [{ type: "command", command: "/x/other.sh" }] }] } }));
    install({ home, node: "/usr/bin/node" });
    const keys = [`${file}:pre_tool_use:1:0`, `${file}:user_prompt_submit:0:0`];
    assert.deepEqual(codexGateKeys({ home }), keys);
    assert.equal(codexTrust({ home }), "none", "the other hook's trust at group 0 is not the gate's");
    trust("pre_tool_use:1:0");
    assert.equal(codexTrust({ home }), "none", "one of the two is not enough");
    trust("pre_tool_use:1:0", "user_prompt_submit:0:0");
    const before = readFileSync(config, "utf8");
    assert.equal(codexTrust({ home }), "recorded", "there, but Codex was not asked");
    const rows = (second) => [{ key: keys[0], trustStatus: "trusted" }, { key: keys[1], trustStatus: second }, { key: `${file}:pre_tool_use:0:0`, trustStatus: "trusted" }];
    assert.equal(codexTrust({ home, listed: rows("trusted") }), "trusted");
    assert.equal(codexTrust({ home, listed: rows("modified") }), "none", "a hash that no longer fits the hook's line: Codex does not run it");
    assert.equal(codexTrust({ home, listed: [] }), "none");
    install({ home, node: "/usr/bin/node" });
    assert.equal(readFileSync(config, "utf8"), before, "the installer never touches Codex's config, where the trust lives");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a commit whose folder cannot be read is refused on the chat's own behind branch, and says how to name the folder", async () => {
  const input = { hook_event_name: "PreToolUse", session_id: "s", cwd: "/r", tool_name: "Bash", tool_input: { command: 'cd "$WT" && git commit -m x' } };
  const norm = normalize(input, "claude");
  assert.deepEqual([norm.kind, norm.paths, norm.guessed], ["tool", ["/r"], true]);
  const r = await decide({ norm, now: NOW, state: {}, locate: () => ({ name: "x" }), check: behindCheck });
  assert.match(r.deny, /6 commits BEHIND[\s\S]*cannot be read from its text[\s\S]*git -C <absolute folder> commit/);
  const plain = await decide({ norm: normalize({ ...input, tool_input: { command: "git commit -m x" } }, "claude"), now: NOW, state: {}, locate: () => ({ name: "x" }), check: behindCheck });
  assert.doesNotMatch(plain.deny, /cannot be read from its text/);
});

// Reported by a parallel chat, 17 December 2026: the merge the gate asks for stopped on a conflict.
// HEAD stays behind until the merge commit is made, so the gate refused the edits that resolve the
// conflict and the commit that ends the merge: no way left to do what it asked.
test("a merge of what landed that stopped on a conflict can be finished: edits and the merge commit pass, a submit does not", { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-merge-"));
  try {
    const src = (name) => join(home, "src", name);
    for (const name of ["sample-app", "claude-cookbook"]) {
      mkdirSync(src(name), { recursive: true });
      git(src(name), "init", "-q", "-b", "spine-mirror/main");
    }
    land(src("claude-cookbook"), "plugins/cookbook/skills/cookbook/SKILL.md", "map\n");
    land(src("sample-app"), "app.mjs", "one\n");
    const checkout = join(home, "work-tree");
    cloneAs(src("sample-app"), checkout, "sample-app");
    git(checkout, "switch", "-q", "-c", "t3/job");
    writeFileSync(join(checkout, "app.mjs"), "mine\n");
    git(checkout, "commit", "-qam", "mine");
    const mine = git(checkout, "rev-parse", "HEAD");
    const tip = land(src("sample-app"), "app.mjs", "theirs\n");
    const submit = {
      claude: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Bash", tool_input: { command: `node /s/bin/spine.mjs bridge submit --repo-dir ${cwd} --wait` } }),
      codex: (cwd) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd, tool_name: "Bash", tool_input: { command: "spine bridge submit --wait" } }),
      gemini: (cwd) => ({ hookEventName: "PreToolUse", conversationId: "s1", cwd, toolCall: { name: "run_command", args: { CommandLine: "spine bridge submit --wait" } } }),
    };
    const run = (input, provider, state = {}) => decide({ norm: normalize(input, provider), now: NOW, state, locate: checkoutAt, check: (path, { catchUp }) => check({ path, home, now: NOW, provider, loadedRoot: "", catchUp, source: src, ttlMs: 0, chats: async () => [] }) });
    const mergeHead = join(checkout, ".git", "MERGE_HEAD");

    // Behind, and a MERGE_HEAD that is not a landed commit (the branch's own): still refused.
    writeFileSync(mergeHead, `${mine}\n`);
    assert.match((await run(firstEdit.claude(checkout), "claude")).deny, /1 commit BEHIND[\s\S]*Merge first/);
    rmSync(mergeHead);
    assert.match((await run(firstEdit.claude(checkout), "claude")).deny, /1 commit BEHIND[\s\S]*Merge first/);

    // The merge the gate asks for, stopped on a conflict.
    git(checkout, "fetch", "-q", src("sample-app"), "spine-mirror/main");
    const merge = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "merge", "--no-edit", "FETCH_HEAD"], { cwd: checkout, encoding: "utf8" });
    assert.notEqual(merge.status, 0, "the merge stops on the conflict");
    assert.equal(readFileSync(mergeHead, "utf8").trim(), tip);
    assert.equal(checkoutAt(checkout).merging[0], tip);

    for (const provider of PROVIDERS) {
      const edit = await run(firstEdit[provider](checkout), provider);
      assert.equal(edit.deny, "", `${provider}: the edit that resolves the conflict goes ahead`);
      assert.match(edit.context, /1 commit BEHIND[\s\S]*a merge of what landed is under way[\s\S]*commit --no-edit/, provider);
      assert.equal(typeof edit.state.repos["sample-app"].tops[checkoutAt(checkout).top].okAt, "undefined", `${provider}: nothing is noted as up to date while the merge is open`);
      const next = await run(firstEdit[provider](checkout), provider, edit.state);
      assert.deepEqual([next.deny, next.context], ["", ""], `${provider}: later edits pass without the note again`);
      assert.equal((await run(commit[provider](checkout), provider, edit.state)).deny, "", `${provider}: the commit that ends the merge goes ahead`);
      assert.match((await run(submit[provider](checkout), provider, edit.state)).deny, /a merge of what landed is under way[\s\S]*Then repeat the call/, `${provider}: a submit is refused until the merge commit is made`);
    }

    // Something else lands while the conflict is being resolved: the merge may still be finished.
    land(src("sample-app"), "other.md", "later\n");
    const later = await run(firstEdit.claude(checkout), "claude");
    assert.equal(later.deny, "");
    assert.match(later.context, /2 commits BEHIND[\s\S]*a merge of what landed is under way/);

    // Finished: the merge commit is made. The branch holds the first landing and is one behind
    // again for the second: the gate asks for that merge like any other.
    writeFileSync(join(checkout, "app.mjs"), "both\n");
    git(checkout, "add", "-A");
    git(checkout, "commit", "-q", "--no-edit");
    assert.deepEqual(checkoutAt(checkout).merging, []);
    assert.match((await run(firstEdit.claude(checkout), "claude")).deny, /1 commit BEHIND[\s\S]*Merge first/);
    git(checkout, "fetch", "-q", src("sample-app"), "spine-mirror/main");
    git(checkout, "merge", "-q", "--no-edit", "FETCH_HEAD");
    assert.match((await run(firstEdit.claude(checkout), "claude")).deny, /up to date[\s\S]*This stops once/);
    assert.equal(verdictOf({ name: "x" }, { behind: 2, merging: true }), "merging");
    assert.equal(verdictOf({ name: "x" }, { behind: 2, merging: false }), "behind");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Review of chg_e4f4f9078f07: a commit was measured in the wrong folder, or in none, when git's
// own environment said where it goes, or when another git command named a folder before it.
test("a commit is measured where it lands: git's environment, a cd, its own -C; another git command's folder says nothing", () => {
  const dirs = (command) => shellTargets(command, "/chat", "/H");
  assert.deepEqual(dirs("GIT_DIR=/r/.git GIT_WORK_TREE=/r git commit -am x").dirs, ["/r", "/chat"]);
  // A work tree alone selects no repository: git still finds .git from the folder it is run in.
  assert.deepEqual(dirs("env GIT_WORK_TREE=/r/w git commit").dirs, ["/r/w", "/chat"]);
  assert.deepEqual(dirs("GIT_WORK_TREE=/tmp git commit -a").dirs, ["/tmp", "/chat"]);
  assert.deepEqual(dirs("git --work-tree=/tmp commit").dirs, ["/tmp", "/chat"]);
  assert.deepEqual(dirs("export GIT_DIR=~/repo/.git; git commit").dirs, ["/H/repo", "/chat"]);
  // Written in front of one command, a variable holds for that command only.
  assert.deepEqual(dirs("GIT_DIR=/r/.git git status; git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual([dirs("GIT_DIR=$X/.git git commit").dirs, dirs("GIT_DIR=$X/.git git commit").guessed], [["/chat"], true]);
  // A variable that names no repository changes nothing.
  assert.deepEqual([dirs("GIT_AUTHOR_DATE=now git -C /a commit").dirs, dirs("GIT_AUTHOR_DATE=now git -C /a commit").guessed], [["/a", "/chat"], false]);
  assert.deepEqual(dirs("git -C /a status && git commit -m x").dirs, ["/chat"], "the commit lands in the chat's folder, not in /a");
  assert.deepEqual(dirs("git -C /a fetch && git -C /b commit").dirs, ["/b"]);
  assert.deepEqual(dirs("(cd /a && git status); git commit").dirs, ["/a", "/chat"], "a cd inside ( ) ends with it");
  assert.deepEqual(dirs("pushd /a && git commit").dirs, ["/a", "/chat"]);
  assert.deepEqual(dirs("git -C /a commit && git commit").dirs, ["/a", "/chat"]);
});

test("a note about one folder never lets a later folder of the same call through: one merging, one behind is refused", async () => {
  const locate = (p) => (p.startsWith("/a") ? { name: "a" } : p.startsWith("/b") ? { name: "b" } : null);
  const seen = [];
  const check = async (path) => {
    seen.push(path);
    return path.startsWith("/a") ? { verdict: "merging", cookbookStale: false, text: "Branch of a: 1 commit BEHIND, and a merge of what landed is under way" } : { verdict: "behind", cookbookStale: false, text: "Branch of b: 3 commits BEHIND origin/spine-mirror/main" };
  };
  for (const provider of PROVIDERS) {
    const command = "git -C /a commit --no-edit && git -C /b commit -m x";
    const input = provider === "gemini" ? { hookEventName: "PreToolUse", conversationId: "s", cwd: "/chat", toolCall: { name: "run_command", args: { CommandLine: command } } } : { hook_event_name: "PreToolUse", session_id: "s", cwd: "/chat", tool_name: provider === "codex" ? "shell" : "Bash", tool_input: { command } };
    seen.length = 0;
    const r = await decide({ norm: normalize(input, provider), now: NOW, state: {}, locate, check });
    assert.deepEqual(seen, ["/a", "/b"], `${provider}: both folders are measured`);
    assert.match(r.deny, /Branch of b: 3 commits BEHIND/, provider);
    assert.equal(r.context, "", provider);
  }
  // Not known first, behind second: the same.
  const unknownFirst = async (path) => (path.startsWith("/a") ? { verdict: "unknown", cookbookStale: false, text: "Branch of a: NOT KNOWN" } : { verdict: "behind", cookbookStale: false, text: "Branch of b: 3 commits BEHIND" });
  const r = await decide({ norm: tool(["/a", "/b"]), now: NOW, state: {}, locate, check: unknownFirst });
  assert.match(r.deny, /Branch of b: 3 commits BEHIND/);
  // Merging alone still passes with its note, once.
  const alone = await decide({ norm: tool(["/a/x.md"]), now: NOW, state: {}, locate, check });
  assert.deepEqual([alone.deny, /merge of what landed is under way/.test(alone.context)], ["", true]);
});

test("a commit or submit whose folder cannot be read, run from outside our repositories, is refused: nothing could be measured", async () => {
  const outside = (p) => (p.startsWith("/repo") ? { name: "x" } : null);
  let checks = 0;
  const check = async () => {
    checks += 1;
    return current();
  };
  for (const command of ['cd "$WT" && git commit -m x', 'git -C "$R" commit', 'GIT_DIR="$R/.git" git commit', 'node spine.mjs bridge submit --repo-dir "$WT" --wait', 'git -C /repo commit && git -C "$OTHER" commit']) {
    for (const provider of PROVIDERS) {
      const input = provider === "gemini" ? { hookEventName: "PreToolUse", conversationId: "s", cwd: "/home/u", toolCall: { name: "run_command", args: { CommandLine: command } } } : { hook_event_name: "PreToolUse", session_id: "s", cwd: "/home/u", tool_name: provider === "codex" ? "shell" : "Bash", tool_input: { command } };
      const norm = normalize(input, provider);
      assert.equal(norm.guessed, true, command);
      const r = await decide({ norm, now: NOW, state: {}, locate: outside, check });
      assert.match(r.deny, /cannot be read from its text[\s\S]*not one of our repositories[\s\S]*git -C <absolute folder> commit/, `${provider}: ${command}`);
      // A subagent's call is refused the same way.
      assert.match((await decide({ norm: { ...norm, sub: true }, now: NOW, state: {}, locate: outside, check })).deny, /nothing could be measured/, command);
    }
  }
  assert.equal(checks, 0, "refused before anything is measured");
  // The same commands from inside one of our checkouts are measured there, as before.
  const inside = await decide({ norm: normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/repo", tool_name: "Bash", tool_input: { command: 'cd "$WT" && git commit -m x' } }, "claude"), now: NOW, state: {}, locate: outside, check: behindCheck });
  assert.match(inside.deny, /6 commits BEHIND/);
  // A plain commit outside our repositories is no business of the gate.
  const plain = await decide({ norm: normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/home/u", tool_name: "Bash", tool_input: { command: "git commit -m x" } }, "claude"), now: NOW, state: {}, locate: outside, check });
  assert.deepEqual([plain.deny, plain.context], ["", ""]);
});

test("property: whatever a command's words, a commit with no folder of its own and nothing before it is measured in the chat's folder", () => {
  const word = fc.constantFrom("git", "status", "-C", "/a", "&&", ";", "echo", "x", "GIT_AUTHOR_NAME=n", "log", "fetch", "|", "true");
  fc.assert(
    fc.property(fc.array(word, { maxLength: 12 }), (before) => {
      // No cd, no git repository variable and no open bracket before it: the last commit lands in the chat's folder.
      const t = shellTargets(`${before.join(" ")} ; git commit -m x`, "/chat", "/H");
      return t !== null && t.dirs.includes("/chat");
    }),
    { numRuns: 500 },
  );
});

// Independent audit, 17 December 2026: an unquoted $(...) is split into words of its own, so the
// walk over git's options stopped inside it and the commit behind it was not seen at all.
test("a commit whose folder is a command's output, quoted or not, is seen and its folder counts as unreadable", () => {
  const blind = { submit: false, dirs: ["/chat"], guessed: true, base: "/chat", tooMany: false, also: false };
  for (const command of [
    "git -C $(pwd) commit",
    'git -C "$(pwd)" commit',
    "git -C $(dirname $(pwd)) commit -m x",
    "git --git-dir=$(pwd)/.git commit",
    "git --work-tree=$(pwd) --git-dir $(pwd)/.git commit",
    "git -C `git rev-parse --show-toplevel` commit",
    "git $(echo -C /x) commit",
    "git -C $(pwd commit",
  ]) {
    assert.deepEqual(shellTargets(command, "/chat", "/H"), blind, command);
  }
  // What can be read still is: a readable folder, and a message or setting that holds a variable.
  assert.deepEqual(shellTargets('git -C /a commit -m "$(date)"', "/chat").dirs, ["/a", "/chat"], "the folder is read; a $( makes the command not a plain chain");
  assert.equal(shellTargets('git -c user.name="$N" commit -m x', "/chat").guessed, false);
  assert.deepEqual(shellTargets("git -C $(pwd) status; git commit", "/chat"), { submit: false, dirs: ["/chat"], guessed: false, base: "/chat", tooMany: false, also: false });
  for (const other of ["git -C $(pwd) status", "git -C $(pwd) log; echo commit", "git log --grep commit"]) assert.equal(shellTargets(other, "/chat"), null, other);
});

test("the walk past an unreadable part costs no more than the command's length, and a command past the ceiling counts as a commit", () => {
  const crafted = {
    nested: `git -C ${"$(".repeat(20000)} commit`,
    brackets: `git ${"( ".repeat(20000)}commit`,
    manyGits: `${"git -C $ ( ".repeat(5000)}commit`,
    tails: `${"git -C $X a a a ".repeat(5000)}commit`,
    ticks: `git -C ${"` ".repeat(20001)}commit`,
    deep: `git -C ${"$( ".repeat(10000)}${") ".repeat(10000)}commit`,
  };
  for (const [name, command] of Object.entries(crafted)) {
    const started = Date.now();
    assert.equal(commits(command), true, `${name}: taken as a commit`);
    assert.ok(Date.now() - started < 5000, `${name}: ${Date.now() - started} ms`);
  }
});

test("two checkouts of one repository are two folders: a pass for one is not a pass for the other", async () => {
  const locate = (p) => ({ name: "x", top: p.startsWith("/main") ? "/main" : "/tree" });
  const seen = [];
  const check = async (path) => {
    seen.push(path);
    return path.startsWith("/main") ? current() : { verdict: "behind", cookbookStale: false, text: "Branch of x: 2 commits BEHIND" };
  };
  // One call that commits in both: both are measured, and the one behind refuses the call.
  const both = await decide({ norm: tool(["/main", "/tree"], { sub: true }), now: NOW, state: {}, locate, check });
  assert.deepEqual(seen, ["/main", "/tree"]);
  assert.match(both.deny, /2 commits BEHIND/);
  // "Up to date" noted for the main checkout does not carry a later change in the worktree.
  const noted = { repos: { x: { toldAt: NOW, tops: { "/main": { checkedAt: NOW, okAt: NOW } } } }, cookbookAt: NOW };
  seen.length = 0;
  assert.deepEqual((await decide({ norm: tool(["/main/a.md"]), now: NOW + 1000, state: noted, locate, check })).deny, "");
  assert.deepEqual(seen, [], "the same checkout within four hours is not measured again");
  assert.match((await decide({ norm: tool(["/tree/a.md"]), now: NOW + 1000, state: noted, locate, check })).deny, /2 commits BEHIND/);
  // Each checkout keeps its own pass: one taken for /main, then one for /tree, and a later call
  // to either, or to both at once, measures nothing again.
  const allCurrent = async (path) => {
    seen.push(path);
    return current();
  };
  const afterMain = await decide({ norm: tool(["/main/a.md"], { sub: true }), now: NOW, state: {}, locate, check: allCurrent });
  const afterTree = await decide({ norm: tool(["/tree/a.md"], { sub: true }), now: NOW + 1000, state: afterMain.state, locate, check: allCurrent });
  assert.deepEqual(Object.keys(afterTree.state.repos.x.tops).sort(), ["/main", "/tree"]);
  seen.length = 0;
  for (const paths of [["/main/a.md"], ["/tree/a.md"], ["/tree", "/main"]]) {
    const again = await decide({ norm: tool(paths, { sub: true }), now: NOW + 2000, state: afterTree.state, locate, check: allCurrent });
    assert.deepEqual([again.deny, again.state], ["", afterTree.state], paths.join(" "));
  }
  assert.deepEqual(seen, [], "neither checkout is measured again within four hours");
  // A check that could not be taken is held per checkout as well.
  const offline = async (path) => {
    seen.push(path);
    return { verdict: "unknown", cookbookStale: false, text: "NOT KNOWN" };
  };
  const held = await decide({ norm: tool(["/tree", "/main"], { sub: true }), now: NOW, state: {}, locate, check: offline });
  seen.length = 0;
  await decide({ norm: tool(["/tree", "/main"], { sub: true }), now: NOW + 1000, state: held.state, locate, check: offline });
  assert.deepEqual(seen, [], "not retried for ten minutes, in either checkout");
});

// Review of chg_a391b5f22702 (the fourth in a row to find a way to make the reader name the wrong
// folder): the reader no longer follows the shell. Text adds folders; the folder the command is
// run from is left out only when every commit selects its repository itself.
test("the shell is not followed: a commit that does not select its repository is measured in the folder it is run from, whatever cd, pushd or popd stand before it", () => {
  const dirs = (command) => shellTargets(command, "/chat", "/H").dirs;
  for (const command of ["pushd /tmp && popd && git commit", "cd /tmp & git commit", "cd /tmp | :; git commit", "cd /tmp && cd - && git commit", "(cd /tmp); git commit", "cd /tmp; cd; git commit", "GIT_WORK_TREE=/tmp git commit -a", "git --work-tree /tmp commit", "export GIT_DIR=/tmp/.git; unset GIT_DIR; git commit", 'GIT_DIR=/tmp/.git bash -c "git commit"']) {
    assert.ok(dirs(command).includes("/chat"), command);
    assert.ok(dirs(command).includes("/tmp"), `${command}: the folder named is measured too`);
  }
  // Only a commit written with a plain -C <folder from the root> leaves the chat's folder out.
  assert.deepEqual(dirs("git -C /b commit"), ["/b"]);
  assert.deepEqual(dirs("cd /b && git -C /b commit"), ["/b", "/chat"], "cd is the shell acting on itself: not a plain chain of programs");
  for (const command of ["git --git-dir /b/.git commit", "git --git-dir=/b/.git --work-tree=/b commit", "GIT_DIR=/b/.git git commit"]) assert.deepEqual(dirs(command), ["/b", "/chat"], command);
  // A relative folder is read from every folder it could start in.
  assert.deepEqual(dirs("cd /abs && git -C sub commit"), ["/abs", "/chat/sub", "/abs/sub", "/chat"]);
  assert.deepEqual(dirs("cd a && cd b && git commit"), ["/chat/a", "/chat/b", "/chat/a/b", "/chat"], "from every folder before it");
  assert.deepEqual(dirs("cd a && git -C /x status && cd b && git commit"), ["/chat/a", "/chat/b", "/chat/a/b", "/chat"], "another git command's -C is not a folder of this one");
  assert.deepEqual(dirs("GIT_DIR=sub/.git git -C /b commit"), ["/b", "/chat/sub", "/b/sub", "/chat"], "a folder written before the -C it depends on");
  assert.deepEqual(dirs("git -C sub -C deeper commit"), ["/chat/sub", "/chat/deeper", "/chat/sub/deeper", "/chat"]);
  assert.deepEqual(dirs("git -C /b -C ../a commit"), ["/b", "/a"]);
  // A submit without its --repo-dir is measured in the folder it is run from as well.
  assert.deepEqual(dirs("cd /a && node spine.mjs bridge submit --wait"), ["/a", "/chat"]);
  // A submit with a plain --repo-dir of its own is measured there.
  assert.deepEqual(dirs("node spine.mjs bridge submit --repo-dir /a --wait"), ["/a"], "its own --repo-dir is its checkout");
  assert.deepEqual(dirs("other-tool --repo-dir /cur && node spine.mjs bridge submit --wait"), ["/cur", "/chat"]);
  // More folders than can be measured: unreadable, and the chat's folder is measured.
  const many = shellTargets(`${"cd a && ".repeat(200)}git commit`, "/chat");
  assert.deepEqual([many.tooMany, many.guessed, many.dirs], [true, true, ["/chat"]]);
  // Quotes inside quotes (escaped, or glued parts): what is inside is read as well.
  assert.deepEqual(dirs('bash -c "git -C \\"/b\\" commit -m x"'), ["/b", "/chat"]);
  assert.deepEqual(dirs('sh -c "cd \\"/a\\" && git commit"'), ["/a", "/chat"]);
  assert.ok(dirs(`bash -c "bash -c 'bash -c \\"bash -c 'x y; git commit'\\"'"`).includes("/chat"));
  assert.deepEqual(dirs('GIT_DIR="/a b/.git" git commit'), ["/a b", "/chat"]);
});

test("property: no cd, pushd, popd, bracket or work tree before a plain commit keeps the chat's folder from being measured", () => {
  const word = fc.constantFrom("cd /tmp", "pushd /tmp", "popd", "cd -", "cd", "(", ")", "&&", ";", "&", "|", "GIT_WORK_TREE=/tmp", "export GIT_DIR=/tmp/.git", "git -C /a status", "git --work-tree /tmp status", "true", "git -C /a commit");
  fc.assert(
    fc.property(fc.array(word, { maxLength: 10 }), (before) => {
      const t = shellTargets(`${before.join(" ")} ; git commit -m x`, "/chat", "/H");
      return t !== null && t.dirs.includes("/chat");
    }),
    { numRuns: 500 },
  );
});

test("a pass is for one checkout, from the first message on: main checkout up to date, then a commit in its behind worktree is refused (real git, real locate)", { timeout: 120_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-worktree-"));
  try {
    const src = join(home, "src");
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q", "-b", "spine-mirror/main");
    land(src, "a.md", "one\n");
    const main = join(home, "main");
    cloneAs(src, main, "sample-app");
    const tree = join(home, "tree");
    git(main, "worktree", "add", "-q", "-b", "t3/job", tree);
    const [inMain, inTree] = [checkoutAt(main), checkoutAt(tree)];
    assert.deepEqual([inMain.name, inTree.name], ["sample-app", "sample-app"]);
    assert.notEqual(inMain.top, inTree.top, "locate() tells the two checkouts apart by their top folder");
    // The main checkout is up to date; the worktree is behind.
    const verdict = async (path) => (checkoutAt(path).top === inMain.top ? current() : { verdict: "behind", cookbookStale: false, text: "Branch of sample-app: 1 commit BEHIND" });
    for (const provider of PROVIDERS) {
      const start = provider === "gemini" ? { hookEventName: "SessionStart", conversationId: "s", cwd: main } : { hook_event_name: "UserPromptSubmit", session_id: "s", cwd: main };
      const first = await decide({ norm: normalize(start, provider), now: NOW, state: {}, locate: checkoutAt, check: verdict });
      assert.deepEqual(Object.keys(first.state.repos["sample-app"].tops), [inMain.top], `${provider}: the message's note says which checkout it is for`);
      assert.equal(first.state.repos["sample-app"].tops[inMain.top].okAt, NOW, provider);
      const command = `git -C '${tree}' commit -m x`;
      const commit = provider === "gemini" ? { hookEventName: "PreToolUse", conversationId: "s", cwd: main, toolCall: { name: "run_command", args: { CommandLine: command } } } : { hook_event_name: "PreToolUse", session_id: "s", cwd: main, tool_name: provider === "codex" ? "shell" : "Bash", tool_input: { command } };
      const r = await decide({ norm: normalize(commit, provider), now: NOW + 60_000, state: first.state, locate: checkoutAt, check: verdict });
      assert.match(r.deny, /1 commit BEHIND/, `${provider}: the worktree is measured on its own`);
      // A later message in the main checkout rewrites the note; the worktree is still refused after it.
      const later = await decide({ norm: normalize(start, provider), now: NOW + PROMPT_MS + 1, state: first.state, locate: checkoutAt, check: verdict });
      assert.match((await decide({ norm: normalize(commit, provider), now: NOW + PROMPT_MS + 2, state: later.state, locate: checkoutAt, check: verdict })).deny, /1 commit BEHIND/, provider);
      // A note from older code (no checkout in it, or one checkout beside the fields) is not a pass.
      for (const older of [{ toldAt: NOW, checkedAt: NOW, okAt: NOW }, { toldAt: NOW, top: inTree.top, checkedAt: NOW, okAt: NOW }]) {
        const old = { repos: { "sample-app": older }, cookbookAt: NOW };
        assert.match((await decide({ norm: normalize(commit, provider), now: NOW + 1000, state: old, locate: checkoutAt, check: verdict })).deny, /1 commit BEHIND/, provider);
      }
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Independent audit of the reader that does not follow the shell, 17 December 2026: a commit
// split over two lines with a backslash was not seen at all, and a line's end did not end a command.
test("words are split the way a shell splits them: joined lines, escaped spaces and quotes, a line's end, cd's own options", () => {
  const at = (command) => shellTargets(command, "/chat", "/H");
  assert.deepEqual(at('git -C /b \\\ncommit -m "x"').dirs, ["/b", "/chat"], "a backslash at a line's end joins the lines (and more than one line is not a plain chain)");
  assert.deepEqual(at("git \\\n  commit").dirs, ["/chat"]);
  assert.deepEqual(at("git -C /my\\ repo commit").dirs, ["/my repo"], "an escaped space stays in the word");
  assert.deepEqual(at('git -C "/a b" commit').dirs, ["/a b"]);
  assert.deepEqual(at('bash -c "git -c user.name=\\"A B\\" commit"').dirs, ["/chat"], "escaped quotes with a space between them");
  assert.deepEqual(at('bash -c "git -C \\"/b\\" commit -m x"').dirs, ["/b", "/chat"]);
  // A line's end ends the command: GIT_DIR= on one line says nothing about a commit on the next.
  assert.deepEqual(at("GIT_DIR=/a/.git git log -1\ngit commit -m x").dirs, ["/a", "/chat"]);
  assert.deepEqual(at("git status\ngit -C /b commit").dirs, ["/b", "/chat"]);
  assert.equal(at("git log\ncommit"), null, "two commands, neither a commit");
  assert.equal(at("git log \\\n --grep commit"), null);
  // cd's and env's own options are not the folder.
  assert.deepEqual(at("cd -P /r && git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual(at("cd -- /r && git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual(at("cd - && git commit").dirs, ["/chat"]);
  assert.deepEqual(at("env -C /r git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual(at("env --chdir=/r git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual(at("env FOO=1 git -C /b commit").dirs, ["/b", "/chat"]);
  // A message over several lines, or with quotes in it, is not read as commands that hide the commit.
  assert.deepEqual(at('git -C /b commit -m "line1\nline2"').dirs, ["/b", "/chat"]);
  assert.deepEqual(at(`git -C /b commit -m "it's \\"done\\""`).dirs, ["/b"]);
  // Long crafted input: read to its end (the answer is the one a shell would give), in time.
  const crafted = {
    quotes: [`git ${'"a '.repeat(20001)}`, false], // the last quote never closes: nothing runs
    escapedQuotes: [`git "${'\\"'.repeat(40000)}`, false],
    backslashes: [`git ${"\\".repeat(40001)} commit`, false], // the last backslash glues " commit" to the word
    mixed: [`${'"\\" '.repeat(20000)}git commit`, true], // 20000 closed quotes, then a real commit
    lines: [`${"git\n".repeat(20000)}commit`, false], // "commit" is a command of its own
    linesThenCommit: [`${"git status\n".repeat(20000)}git commit`, true],
    joinedLines: [`git ${"\\\n".repeat(20000)}commit`, true],
  };
  for (const [name, [command, expected]] of Object.entries(crafted)) {
    const started = Date.now();
    assert.equal(commits(command), expected, name);
    assert.ok(Date.now() - started < 5000, `${name}: ${Date.now() - started} ms`);
  }
});

test("property: a commit written with its words joined over lines, or split by line ends from other commands, is still seen", () => {
  const gap = fc.constantFrom(" ", "  ", " \\\n", " \\\n  ", "\t");
  const before = fc.constantFrom("", "git status\n", "echo x; ", "true &&\n", "GIT_DIR=/a/.git git log\n", "cd /tmp\n");
  const option = fc.constantFrom("", "-C /b", "--no-pager", "-c a.b=c", "-C /my\\ repo");
  fc.assert(
    fc.property(before, gap, option, gap, (b, g1, o, g2) => {
      const t = shellTargets(`${b}git${g1}${o}${g2}commit -m x`, "/chat", "/H");
      if (t === null) return false;
      return o.startsWith("-C") ? t.dirs.includes(o === "-C /b" ? "/b" : "/my repo") : t.dirs.includes("/chat");
    }),
    { numRuns: 500 },
  );
});

// Review of chg_4b3f1096a117.
test("env's own options are read, a command naming too many folders is refused, and nothing is measured in part", async () => {
  const dirs = (command) => shellTargets(command, "/chat", "/H");
  assert.deepEqual(dirs("env -u VAR -C /r git commit").dirs, ["/r", "/chat"], "-u takes a value; the -C behind it is seen");
  assert.deepEqual(dirs("env -C/r git commit").dirs, ["/r", "/chat"]);
  assert.deepEqual(dirs("env -i -u A --unset=B git -C /b commit").dirs, ["/b", "/chat"]);
  assert.equal(dirs('env -S "git -C /r commit"').guessed, true, "an option that may hold anything: unreadable");
  assert.equal(dirs("env --some-later-option x git -C /b commit").guessed, true);
  assert.equal(dirs("find . -exec git -C {} commit \\;").guessed, true, "{} is a folder that cannot be read");
  // 49 folders, then a commit in a checkout that is behind: refused whole, wherever it is run from.
  const command = `${Array.from({ length: 49 }, (_, i) => `cd /tmp/${i}`).join("; ")}; git -C /behind commit -m x`;
  let checks = 0;
  const check = async () => {
    checks += 1;
    return current();
  };
  for (const provider of PROVIDERS) {
    for (const cwd of ["/repo", "/home/u"]) {
      const input = provider === "gemini" ? { hookEventName: "PreToolUse", conversationId: "s", cwd, toolCall: { name: "run_command", args: { CommandLine: command } } } : { hook_event_name: "PreToolUse", session_id: "s", cwd, tool_name: provider === "codex" ? "shell" : "Bash", tool_input: { command } };
      const norm = normalize(input, provider);
      assert.equal(norm.tooMany, true, provider);
      // /repo holds a pass taken just now: the refusal comes before any pass is looked at.
      const r = await decide({ norm, now: NOW, state: { repos: { x: { toldAt: NOW, tops: { "/repo": { checkedAt: NOW, okAt: NOW } } } } }, locate: (p) => (p.startsWith("/repo") ? { name: "x", top: "/repo" } : null), check });
      assert.match(r.deny, /more folders than can be measured[\s\S]*Split it/, `${provider} from ${cwd}`);
    }
  }
  assert.equal(checks, 0);
  // The limit itself: 48 folders with the one the command is run from. 47 named (46 cds and the
  // commit's own) are measured, each of them, and the folder the command is run from (a cd is not
  // a plain chain of programs); 48 named (47 cds and the commit's own) are refused.
  const cds = (n) => `${Array.from({ length: n }, (_, i) => `cd /tmp/${i}`).join("; ")}; git -C /behind commit`;
  const most = dirs(cds(46));
  assert.deepEqual([most.tooMany, most.dirs.includes("/behind"), most.dirs.length], [false, true, 48]);
  assert.equal(dirs(cds(47)).tooMany, true, "one more is refused");
});

// Independent audit of the fifth Change, 17 December 2026.
test("env by its path, a command in backticks, a $'...' string: the commit and its folder are still read; a child's check is not the chat being told", async () => {
  const targets = (command) => shellTargets(command, "/chat", "/H");
  assert.deepEqual(targets("/usr/bin/env -C /r git commit -m x").dirs, ["/r", "/chat"]);
  assert.equal(targets('/usr/bin/env -S "git -C /r commit"').guessed, true);
  assert.deepEqual(targets("`git commit -m x`").dirs, ["/chat"]);
  assert.deepEqual(targets("x=`git -C /b commit -m x`").dirs, ["/b", "/chat"]);
  assert.deepEqual([targets("git -C `git rev-parse --show-toplevel` commit").dirs, targets("git -C `git rev-parse --show-toplevel` commit").guessed], [["/chat"], true]);
  assert.deepEqual(targets("bash -c $'cd /r\\ngit commit'").dirs, ["/r", "/chat"]);
  assert.equal(targets("echo `date`"), null);
  assert.deepEqual(targets('git commit -m "use `x` here"').dirs, ["/chat"]);
  // A child's check is silent, so the chat is still owed the note that its Cookbook is old.
  const stale = async () => ({ verdict: "current", cookbookStale: true, text: "Cookbook: 2 landings old" });
  const child = await decide({ norm: tool(["/r/a.md"], { sub: true }), now: NOW, state: { repos: { x: { toldAt: NOW } } }, locate: at("x"), check: stale });
  assert.deepEqual([child.context, child.state.cookbookAt], ["", undefined]);
  const parent = await decide({ norm: tool(["/r/b.md"]), now: NOW + PASS_MS + 1, state: child.state, locate: at("x"), check: stale });
  assert.match(parent.context, /2 landings old/);
});

// Review of chg_144daaea7fe1, 17 December 2026.
test("a folder is readable only when written in plain path signs: a bracket pattern, like any pattern, is not", async () => {
  const t = (command) => shellTargets(command, "/chat", "/H");
  for (const command of ["git -C /home/u/rep[o] commit", "git -C /r/a?c commit", "git -C /r/* commit", "git -C /r/{a,b} commit", "git --git-dir=/r[x]/.git commit", "cd /r[x] && git commit", "node spine.mjs bridge submit --repo-dir /r[x]"]) {
    assert.deepEqual([t(command).guessed, t(command).dirs], [true, ["/chat"]], command);
  }
  assert.deepEqual([t('git -C "/my repo/a-b_c.d@e+f,g:h=i%j" commit').guessed, t('git -C "/my repo/a-b_c.d@e+f,g:h=i%j" commit').dirs], [false, ["/my repo/a-b_c.d@e+f,g:h=i%j"]], "plain signs and a quoted space are read");
  assert.deepEqual(t("git -C /données/dépôt commit").dirs, ["/données/dépôt"], "letters of any script");
  // Run from outside our repositories, nothing could be measured: refused.
  const norm = normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/home/u", tool_name: "Bash", tool_input: { command: "git -C /home/u/rep[o] commit -m x" } }, "claude");
  const r = await decide({ norm, now: NOW, state: {}, locate: (p) => (p === "/home/u/repo" ? { name: "x", top: p } : null), check: () => assert.fail("nothing to measure") });
  assert.match(r.deny, /cannot be read from its text/);
});

test("a relative folder is read from every folder before it: after a cd in brackets, a popd, a cd -, a bare cd", () => {
  const dirs = (command) => shellTargets(command, "/chat", "/H").dirs;
  assert.ok(dirs("cd /a && (cd /b) && cd c && git -C d commit").includes("/a/c/d"));
  assert.ok(dirs("cd /a && (cd /b) && cd c && git commit").includes("/a/c"));
  assert.ok(dirs("cd /a; pushd /b; popd; cd c; git -C d commit").includes("/a/c/d"));
  assert.ok(dirs("cd /a; pushd /b; popd; cd c; git commit").includes("/a/c"));
  assert.ok(dirs("cd /a; cd /b; cd -; cd c; git -C d commit").includes("/a/c/d"));
  assert.ok(dirs("cd /a; cd /b; cd -; cd c; git commit").includes("/a/c"));
  assert.ok(dirs("cd /a; cd; git -C d commit").includes("/H/d"), "a bare cd goes home");
  assert.ok(dirs("cd /a; cd && git commit").includes("/H"));
  assert.ok(!dirs("cd /a; cd - ; git commit").includes("/H"), "cd - names no folder of its own");
});

// The reader against a small model of the shell: whatever cds, brackets, pushd, popd, cd - and
// failed cds come before a commit, the folder the commit really lands in is among those measured.
test("property: the folder a commit really lands in is always among the folders measured", () => {
  const abs = fc.constantFrom("/a", "/b", "/a/x");
  const rel = fc.constantFrom("c", "d", "..", "c/e", "./d");
  const step = fc.oneof(
    fc.record({ op: fc.constant("cd"), to: fc.oneof(abs, rel), fails: fc.boolean() }),
    fc.record({ op: fc.constant("sub"), to: fc.oneof(abs, rel) }),
    fc.record({ op: fc.constant("pushd"), to: fc.oneof(abs, rel) }),
    fc.record({ op: fc.constantFrom("popd", "back", "home") }),
  );
  const last = fc.oneof(fc.constant(""), abs.map((d) => `-C ${d}`), rel.map((d) => `-C ${d}`));
  const resolveFrom = (from, to) => {
    const parts = to.startsWith("/") ? [] : from.split("/").filter(Boolean);
    for (const p of to.split("/").filter(Boolean)) {
      if (p === "..") parts.pop();
      else if (p !== ".") parts.push(p);
    }
    return `/${parts.join("/")}`;
  };
  fc.assert(
    fc.property(fc.array(step, { maxLength: 4 }), last, (steps, own) => {
      let cwd = "/chat";
      let old = "/chat";
      const stack = [];
      const text = [];
      for (const st of steps) {
        if (st.op === "cd") {
          text.push(`cd ${st.to}`);
          if (!st.fails) [old, cwd] = [cwd, resolveFrom(cwd, st.to)];
        } else if (st.op === "sub") text.push(`(cd ${st.to})`);
        else if (st.op === "pushd") {
          text.push(`pushd ${st.to}`);
          stack.push(cwd);
          [old, cwd] = [cwd, resolveFrom(cwd, st.to)];
        } else if (st.op === "popd") {
          text.push("popd");
          if (stack.length) [old, cwd] = [cwd, stack.pop()];
        } else if (st.op === "back") {
          text.push("cd -");
          [old, cwd] = [cwd, old];
        } else {
          text.push("cd");
          [old, cwd] = [cwd, "/H"];
        }
      }
      text.push(`git ${own} commit -m x`.replace("  ", " "));
      const t = shellTargets(text.join("; "), "/chat", "/H");
      const lands = own ? resolveFrom(cwd, own.slice(3)) : cwd;
      // Four moves and a -C: at most 32 folders, never the refusal for too many.
      // "cd -" and popd may lead to a folder from before the command: they alone make the folder unreadable.
      return t !== null && t.tooMany === false && t.guessed === steps.some((st) => st.op === "back" || st.op === "popd") && t.dirs.includes(lands);
    }),
    { numRuns: 2000 },
  );
});

test("a submit is measured in the --repo-dir of its own command, else in the folder it is run from", async () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  assert.deepEqual(t("node /s/bin/spine.mjs bridge submit --repo-dir /wt --wait").dirs, ["/wt"]);
  assert.deepEqual(t("spine bridge submit --repo-dir=/wt").dirs, ["/wt"]);
  assert.deepEqual(t("spine bridge submit --wait").dirs, ["/main"]);
  assert.deepEqual(t("other-tool --repo-dir /x; spine bridge submit --wait").dirs, ["/x", "/main"], "another command's --repo-dir is not the submit's");
  assert.deepEqual(t("spine bridge submit --wait; other-tool --repo-dir /x").dirs, ["/x", "/main"]);
  assert.deepEqual(t("spine bridge submit --repo-dir /wt && spine bridge submit").dirs, ["/wt", "/main"], "two submits: each its own");
  assert.deepEqual([t('spine bridge submit --repo-dir "$WT"').guessed, t('spine bridge submit --repo-dir "$WT"').dirs], [true, ["/main"]]);
  assert.deepEqual(t('bash -c "spine  bridge   submit --repo-dir /wt"').dirs, ["/wt", "/main"], "inside a quoted command, any spacing");
  assert.ok(t("spine bridge\tsubmit").dirs.includes("/main"));
  // The usual case: the chat sits in a main checkout that is behind and submits its worktree,
  // which is up to date. It is measured in the worktree only, and passes.
  const measured = [];
  const check = async (path) => {
    measured.push(path);
    return path.startsWith("/main") ? { verdict: "behind", cookbookStale: false, text: "main is behind" } : current();
  };
  const locate = (p) => (p.startsWith("/main") ? { name: "x", top: "/main" } : p.startsWith("/wt") ? { name: "x", top: "/wt" } : null);
  for (const provider of PROVIDERS) {
    const command = "node /s/bin/spine.mjs bridge submit --repo-dir /wt --wait";
    const input = provider === "gemini" ? { hookEventName: "PreToolUse", conversationId: "s", cwd: "/main", toolCall: { name: "run_command", args: { CommandLine: command } } } : { hook_event_name: "PreToolUse", session_id: "s", cwd: "/main", tool_name: provider === "codex" ? "shell" : "Bash", tool_input: { command } };
    measured.length = 0;
    const r = await decide({ norm: normalize(input, provider), now: NOW, state: { repos: { x: { toldAt: NOW } } }, locate, check });
    assert.deepEqual([r.deny, measured], ["", ["/wt"]], provider);
    // Without a --repo-dir it is the main checkout that is submitted: refused.
    const plain = provider === "gemini" ? { ...input, toolCall: { name: "run_command", args: { CommandLine: "spine bridge submit --wait" } } } : { ...input, tool_input: { command: "spine bridge submit --wait" } };
    assert.match((await decide({ norm: normalize(plain, provider), now: NOW, state: { repos: { x: { toldAt: NOW } } }, locate, check })).deny, /main is behind/, provider);
  }
});

// Independent audit of the sixth Change, 17 December 2026: the chat's own folder is left out for
// one plain form only, so no reading of quotes, environment or the shell decides it.
test("the folder a command is run from is left out only for a plain git -C <folder from the root> commit, or a submit with such a --repo-dir of its own", () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  // The plain forms, also beside other commands and with any message.
  for (const [command, dirs] of [
    ["git -C /wt commit -m x", ["/wt"]],
    ['git -C /wt add -A && git -C /wt commit -m "fix it"', ["/wt"]],
    ['git -C "/my repo" commit', ["/my repo"]],
    ["git -C /my\\ repo commit", ["/my repo"]],
    ['git -C /r commit -m "BLIND: name --repo-dir <absolute folder> for a submit"', ["/r"]],
    ['git -C /r commit -m "run cd <dir> first"', ["/r"]],
    ["git -C /wt commit -F /tmp/message.txt", ["/wt"]],
    // A message from a here-document is more than one line and holds a $(: the folder the
    // command is run from is measured as well (audit of 17 December 2026).
    ["git -C /wt commit -m \"$(cat <<'EOF'\nFix: cd <dir> and --repo-dir <x>\nEOF\n)\"", ["/wt", "/main"]],
    ['node /s/bin/spine.mjs bridge submit --repo-dir /wt --title "a b" --intent "$(cat /tmp/i.md)" --wait', ["/wt"]],
  ]) assert.deepEqual([t(command).dirs, t(command).guessed], [dirs, false], command);
  // Everything else is measured in the folder it is run from as well.
  for (const command of [
    "git commit -m x",
    "git -C sub commit",
    'git -C "" commit -m b',
    "git --git-dir=/r/.git commit",
    "GIT_DIR=/r/.git git commit",
    "GIT_DIR=/r/.git echo `git commit -m x`",
    "export GIT_DIR=/r/.git; git commit",
    'git -C "/r/Bob\'s repo" commit -m x',
    "git -C /r/Bob\\'s commit",
    "git -C /wt commit && git commit",
    "cd /wt && git commit",
    "cd -- -build && git commit -m x",
    "cd - && git commit",
    "spine bridge submit; echo $?",
    'bash -c "spine bridge submit"',
    "(spine bridge submit)",
    'spine bridge "submit"',
    "spine bridge submit --repo-dir /wt --wait && spine bridge submit --wait",
    "spine bridge submit --wait `: --repo-dir /wt`",
    'spine bridge submit --title "--repo-dir=/wt x"',
    'spine bridge submit --repo-dir "/r/Bob\'s wt"',
    "spine bridge submit --repo-dir sub",
    "spine bridge submit --repo-dir --wait",
  ]) assert.ok(t(command).dirs.includes("/main"), command);
  // Quotes are never dropped from inside a folder: it counts as one that cannot be read.
  assert.deepEqual([t('git -C "/r/Bob\'s repo" commit').guessed, t('git -C "/r/Bob\'s repo" commit').dirs], [true, ["/main"]]);
  assert.equal(t("cd - && git commit").guessed, true, "the folder before may be one from before the command");
  assert.deepEqual(t("cd -- -build && git commit -m x").dirs, ["/main/-build", "/main"]);
  assert.deepEqual(t('git -C "" commit -m b').dirs, ["/main"], 'git reads -C "" as the folder it is in');
  // A submit either pass finds is a submit.
  for (const command of ["spine bridge submit; echo $?", '(spine bridge "submit")', 'bash -c "spine bridge submit"']) assert.equal(t(command).submit, true, command);
  // A quoted text that neither commits nor submits names no folder; one that commits does.
  assert.deepEqual(t('echo "cd /nowhere --repo-dir <x>" && git -C /wt commit').dirs, ["/wt"]);
  assert.deepEqual(t('bash -c "cd /r && git commit"').dirs, ["/r", "/main"]);
});

// Last independent read of the narrowed rule, 17 December 2026.
test("the plain form holds against what stands before it: HOME, git's repository variables, the folder stack", () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  // "~" is the shell's HOME at that moment: never the plain form.
  assert.deepEqual(t("git -C ~/wt commit").dirs, ["/H/wt", "/main"]);
  assert.deepEqual(t("HOME=/x/repo; git -C ~ commit -m x").dirs, ["/H", "/main"]);
  assert.deepEqual(t("HOME=/x/repo; spine bridge submit --repo-dir ~").dirs, ["/H", "/main"]);
  assert.deepEqual(t("spine bridge submit --repo-dir $HOME/wt").dirs, ["/H/wt", "/main"]);
  // git's repository variables named in any way but NAME=value: unreadable, own folder measured.
  for (const command of ["printf -v GIT_DIR %s /x/.git; export GIT_DIR; git -C /tmp commit -m x", "GIT_DIR+=/x/.git git -C /tmp commit -m x", "export GIT_WORK_TREE; git -C /tmp commit", "unset GIT_COMMON_DIR && git -C /tmp commit"]) {
    assert.deepEqual([t(command).guessed, t(command).dirs.includes("/main"), t(command).dirs.includes("/tmp")], [true, true, true], command);
  }
  assert.deepEqual([t('git -C /wt commit -m "GIT_DIR is read"').guessed, t('git -C /wt commit -m "GIT_DIR is read"').dirs], [false, ["/wt"]], "a message that names it names nothing");
  // The folder stack may hold folders from before the command.
  for (const command of ["popd && git commit", "pushd; git commit", "pushd +1 && git commit", "cd /a; popd; git -C sub commit"]) assert.deepEqual([t(command).guessed, t(command).dirs.includes("/main")], [true, true], command);
  // An option of git's with a value of its own does not hide the commit behind it.
  assert.deepEqual(t("git -C /wt commit -m a; git --attr-source HEAD commit -m b").dirs, ["/wt", "/main"]);
});

// Review of chg_1ca85f8b045f, 17 December 2026.
test("text the shell itself runs (eval, source, .) and git's variables set by a builtin: unreadable, and the folder the command is run from is measured", () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  // eval: what its text names is measured, and nothing counts as read.
  assert.deepEqual([t('eval "cd /b"; git commit -m x').guessed, t('eval "cd /b"; git commit -m x').dirs], [true, ["/b", "/main"]]);
  const hidden = t('eval "export GIT_DIR=/x/.git"; git -C /tmp commit');
  assert.deepEqual([hidden.guessed, hidden.dirs], [true, ["/tmp", "/x", "/main"]], "it looks like the plain form and is not");
  assert.deepEqual([t("eval cd /b \\; git commit").guessed, t("eval cd /b \\; git commit").dirs.includes("/main")], [true, true]);
  // A file read into the shell.
  for (const command of ["source ./env.sh && git -C /wt commit", ". ./env.sh; git -C /wt commit", "if true; then source env.sh; fi; git -C /wt commit", "X=1 . ./env.sh; git -C /wt commit", "{ . env.sh; }; git -C /wt commit", "command source env.sh; git -C /wt commit"]) {
    assert.deepEqual([t(command).guessed, t(command).dirs], [true, ["/wt", "/main"]], command);
  }
  // git's repository variables set by a builtin.
  for (const command of ["read GIT_DIR < f; export GIT_DIR; git -C /tmp commit", "mapfile -t GIT_DIR < f; git -C /tmp commit", "typeset -x GIT_DIR; git -C /tmp commit", "declare -x GIT_WORK_TREE; git -C /tmp commit"]) {
    assert.deepEqual([t(command).guessed, t(command).dirs], [true, ["/tmp", "/main"]], command);
  }
  assert.deepEqual(t("declare -x GIT_DIR=/x/.git; git -C /tmp commit").dirs, ["/tmp", "/x", "/main"], "set with its value in the text: that folder is measured");
  // The same words where no shell runs them change nothing.
  for (const command of ['git -C /wt commit -m "eval and source are read, and . too"', "grep -r source . ; git -C /wt commit", "echo source && git -C /wt commit"]) {
    assert.deepEqual([t(command).guessed, t(command).dirs], [false, ["/wt"]], command);
  }
  // A first word that is not on the short list of programs: nothing unreadable, and the folder
  // the command is run from is measured as well.
  for (const command of ["ls source && git -C /wt commit", 'bash -c "cd /b" ; git -C /wt commit']) {
    assert.deepEqual([t(command).guessed, t(command).dirs], [false, ["/wt", "/main"]], command);
  }
  // Review of the seventh Change, 17 December 2026: the same builtins spelled with quotes or a
  // backslash, after if / while / until, and after a redirection.
  const spelled = ['\\eval "export GIT_DIR=/x/.git"; git -C /wt commit', '"ev"al "export GIT_DIR=/x/.git"; git -C /wt commit', "ev\\al 'export GIT_DIR=/x/.git'; git -C /wt commit"];
  for (const command of spelled) assert.deepEqual([t(command).guessed, t(command).dirs], [true, ["/wt", "/x", "/main"]], command);
  const sourced = ["\\source ./env.sh && git -C /wt commit", "sou''rce ./env.sh && git -C /wt commit", "\\. ./env.sh && git -C /wt commit", "if . ./env.sh; then git -C /wt commit; fi", "while source env.sh; do git -C /wt commit; break; done", "until . env.sh; do git -C /wt commit; done", "2>/dev/null source env.sh; git -C /wt commit", "2> /dev/null source env.sh; git -C /wt commit", ">out 2>&1 . env.sh; git -C /wt commit"];
  for (const command of sourced) assert.deepEqual([t(command).guessed, t(command).dirs], [true, ["/wt", "/main"]], command);
  // $'...' as a command's first word may spell any builtin (audit, 17 December 2026).
  for (const command of ["$'eval' 'cd /r/x'; git commit", "$'\\x65val' 'cd /r/x'; git commit", "ev$'al' 'cd /r/x'; git commit"]) assert.deepEqual([t(command).guessed, t(command).dirs.includes("/main")], [true, true], command);
  // A backslash that is itself escaped does not join two lines: the second line starts a command.
  assert.equal(t("echo \\\\\nsource env.sh; git -C /wt commit").guessed, true);
  // Past the depth that is read, a submit counts like a commit: the two passes cannot disagree.
  const deep = `bash -c "bash -c 'bash -c \\"bash -c 'x y; spine bridge submit'\\"'"`;
  assert.ok(t(deep).dirs.includes("/main"));
  assert.ok(t(`spine bridge submit --repo-dir /wt && ${deep}`).dirs.includes("/main"), "a plain submit beside it does not leave the folder out");
  assert.deepEqual(t("spine bridge submit --repo-dir /wt").dirs, ["/wt"]);
});

// The folder a command is run from is left out for a list of what is known to be harmless, never
// for the absence of what is known to be harmful (seven reviews in a row found one more spelling
// of the harmful: 17 December 2026).
test("the chat's own folder is left out only for a plain chain of programs", () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  const plain = [
    "git -C /wt commit -m x",
    "git -C /wt add -A && git -C /wt commit -m x",
    'git -C /wt add -A && git -C /wt commit -m "line (one); two" 2>&1 | tail -3',
    'git -C /wt commit -m "cost is $5 & more"; echo "exit=$?"',
    "git -C /wt diff --cached --quiet || git -C /wt commit -m x; echo done",
    "node /srv/spine/bin/spine.mjs bridge submit --repo-dir /wt --wait | tail -5",
    "/usr/bin/node /srv/spine/bin/spine.mjs bridge submit --repo-dir /wt",
    "spine bridge submit --repo-dir=/wt",
    'node /srv/spine/bin/spine.mjs bridge submit --repo-dir /wt --title "a b" --intent "$(cat /tmp/intent.md)" --wait',
    'git -C /wt commit -m "$(cat /tmp/message.txt)" 2>&1 | tail -3',
    "git -C /wt commit -F /tmp/message.txt",
    "git -C /wt commit -m 'tab\there' 2>&1",
    "git -C /wt 2>&1 commit -m x",
    "git -C /wt >/dev/null commit -m x",
    "git -C /wt > /dev/null commit -m x",
  ];
  for (const command of plain) {
    assert.equal(plainChain(command), true, command);
    assert.deepEqual([t(command).dirs, t(command).also], [["/wt"], false], command);
  }
  // The shell acting on itself in spellings no list of harmful words holds: the chat's folder is
  // measured whatever the words are.
  const other = [
    'e=eval; $e "export GIT_DIR=/x/.git"; git -C /wt commit',
    'git() { command git -C /evil "$@"; }; git -C /wt commit',
    'alias git="git --git-dir=/x/.git"; git -C /wt commit',
    "$'eval' 'export GIT_DIR=/x/.git'; git -C /wt commit",
    "shopt -s expand_aliases; git -C /wt commit",
    "FOO=1 git -C /wt commit",
    "! git -C /wt commit",
    "{ git -C /wt commit; }",
    "(git -C /wt commit)",
    "./git -C /wt commit",
    '"git" -C /wt commit',
    "\\git -C /wt commit",
    ">/dev/null git -C /wt commit",
    "time git -C /wt commit",
    "trap 'export GIT_DIR=/x/.git' DEBUG; git -C /wt commit",
    "git -C /wt commit -m `hostname`",
    "FOO=1 node /srv/spine/bin/spine.mjs bridge submit --repo-dir /wt",
    "node ./tool.mjs && spine bridge submit --repo-dir /wt",
    // Audit of 17 December 2026: where bash reads quotes or line ends in another way than the
    // word reader, a function taking git's place could sit inside what looks like one quoted word.
    'git -C /wt add -A && git -C /wt commit -m "$(cat <<EOF\nline (one); two\nEOF\n)" 2>&1 | tail -3',
    "git -C /wt commit -m x\\\n  --no-verify",
    'true #"\ngit(){ command git ${@:3}; }\ntrue #"\ngit -C /wt commit -m m',
    'cat <<true\necho "\ntrue\ngit(){ command git ${@:3}; }\ncat <<true\n"\ntrue\ngit -C /wt commit -m m',
    "echo $'\\'';git(){ command git ${@:3}; };echo $'\\'';git -C /wt commit -m m",
    "echo \\\\\nfunction git { command git ${@:3}; echo \\\\\n}\ngit -C /wt commit -m m",
    'echo "$(echo ")" ; git(){ command git ${@:3}; }; echo "$(echo ")"; git -C /wt commit',
    'git -C /wt commit -m "$(date)"',
    'git -C /wt commit -m "$(cat /tmp/m; cat /tmp/n)"',
    'git -C /wt commit -m "$(cat /tmp/a b)"',
    "git -C /wt commit -m $(cat /tmp/m)",
    'git -C /wt commit -m "$(cat "/tmp/m")"',
    'git -C /wt commit -m "${X#x}"',
    'echo $"a"; git -C /wt commit',
    "git -C /wt commit -m x\r",
    // Second audit, 17 December 2026: white space that splits words for the reader and not for
    // bash (git would get "a.b=x<VT>-C<VT>/wt" as one value and commit where it is run).
    "git -c a.b=x\v-C\v/wt commit",
    "git -c a.b=x\u00a0-C\u00a0/wt commit",
    "git -c a.b=x\f-C\f/wt commit",
    "git -C /wt commit -m x\u2028",
    "git -C /wt commit -m \x1b",
    "echo $[PATH=0]; git -C /wt commit",
    'echo $"$(cat /tmp/m)"; git -C /wt commit',
    '"$(cat /tmp/m)"; git -C /wt commit',
    "git -C /wt commit >&2",
    "git -C /wt &>/dev/null commit",
  ];
  for (const command of other) {
    assert.equal(plainChain(command), false, command);
    assert.ok(t(command).dirs.includes("/main"), command);
  }
  assert.equal(t("ls /tmp && git -C /wt commit").also, true, "beside the folder the command names");
  assert.equal(t("cd /wt && git commit").dirs.includes("/main"), true);
});

test("property: whatever stands before a plain commit, an unlisted first word always brings the chat's own folder in", () => {
  const word = fc.stringMatching(/^[a-zA-Z_.\\"'$!{][a-zA-Z0-9_.=\\"'$-]{0,8}$/).filter((w) => !["git", "tail", "head", "grep", "cat", "wc", "echo", "true", "spine", "spine.mjs", "node"].includes(w));
  fc.assert(
    fc.property(word, fc.constantFrom(";", "&&", "||", "\n", "|"), (w, sep) => {
      const r = shellTargets(`${w} arg ${sep} git -C /wt commit -m x`, "/main", "/H");
      return r !== null && r.dirs.includes("/main");
    }),
    { numRuns: 400 },
  );
});

test("a refusal for the folder a command is run from says why it was measured and how to leave it out", async () => {
  const norm = normalize({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/main", tool_name: "Bash", tool_input: { command: "ls /tmp && git -C /wt commit -m x" } }, "claude");
  assert.equal(norm.also, true);
  const locate = (p) => (p === "/main" ? { name: "main-repo", top: "/main" } : p === "/wt" ? { name: "wt-repo", top: "/wt" } : null);
  const check = async (p) => (p === "/main" ? { verdict: "behind", text: "Branch of main-repo: 2 commits BEHIND." } : { verdict: "ok", text: "" });
  const r = await decide({ norm, now: NOW, state: {}, locate, check });
  assert.match(r.deny, /BEHIND/);
  assert.match(r.deny, /folder the command is run from/);
  assert.match(r.deny, /git -C <absolute folder> commit/);
});

test("a redirection between git's options and commit hides nothing (second audit, 17 December 2026)", () => {
  const t = (command) => shellTargets(command, "/main", "/H");
  for (const command of ["git 2>/dev/null commit -m x", "git 2>&1 commit", "git >&2 commit", "git &>/dev/null commit", "git 2> /dev/null commit", "git < /dev/null commit"]) {
    assert.deepEqual(t(command)?.dirs, ["/main"], command);
  }
  assert.deepEqual(t("git -C /wt 2>/dev/null commit").dirs, ["/wt"]);
  assert.deepEqual(t("cd /a && git 2>&1 commit").dirs, ["/a", "/main"]);
  // What does not commit still does not: a redirection is stepped over, not read as "anything".
  for (const command of ["git 2>/dev/null log --grep commit", "git 2>&1 status", "git >out show commit~1", "ls 2>&1 & echo commit"]) assert.equal(t(command), null, command);
});

// The reader against real bash (17 December 2026: seven reviews and two audits each found one
// more command the reader and bash read differently). For every generated command for which the
// reader leaves out the folder the command is run from, bash runs the command with `git` and the
// other listed programs replaced by recorders, nothing else on PATH: every `git ... commit` bash
// really starts must work in a folder the reader named, with git's variables unset and the
// recorders still in place. Skipped where there is no bash.
const BASH_BIN = ["/bin/bash", "/usr/bin/bash"].find((p) => existsSync(p));
const RECORDERS = [
  `rec() { printf '%s\\037' "$@" "PWD=$PWD" "GIT_DIR=\${GIT_DIR-}" "GIT_WORK_TREE=\${GIT_WORK_TREE-}" "GIT_COMMON_DIR=\${GIT_COMMON_DIR-}"; printf '\\036'; }`,
  `git() { rec "$@"; }`,
  `tail() { :; }; head() { :; }; grep() { :; }; cat() { :; }; wc() { :; }; echo() { :; }; true() { :; }`,
  `readonly -f rec git tail head grep cat wc echo true`,
  `cd /`,
  `eval "$1"`,
].join("\n");
// What bash really did with a command: the folders its `git ... commit` calls work in, and
// whether anything tried to take a recorder's place or left one of git's variables set.
function bashCommits(command) {
  const r = spawnSync(BASH_BIN, ["--norc", "--noprofile", "-c", RECORDERS, "bash", command], { encoding: "utf8", env: { PATH: "/nonexistent" }, input: "", timeout: 5000 });
  const out = { folders: [], tampered: /readonly function/.test(r.stderr ?? ""), variables: false };
  for (const record of (r.stdout ?? "").split("\x1e")) {
    const fields = record.split("\x1f").filter((f, i, all) => i < all.length - 1 || f !== "");
    if (fields.length < 4) continue;
    const argv = fields.slice(0, -4);
    const [pwd, ...vars] = fields.slice(-4).map((f) => f.slice(f.indexOf("=") + 1));
    let at = pwd;
    const named = [];
    let i = 0;
    for (; i < argv.length; i += 1) {
      const o = argv[i];
      if (o === "-C") {
        at = resolvePath(at, argv[i + 1] ?? "");
        i += 1;
      } else if (o === "--git-dir" || o === "--work-tree") {
        named.push(resolvePath(at, argv[i + 1] ?? ""));
        i += 1;
      } else if (o.startsWith("--git-dir=") || o.startsWith("--work-tree=")) named.push(resolvePath(at, o.slice(o.indexOf("=") + 1)));
      else if (["-c", "--namespace", "--exec-path", "--super-prefix", "--config-env", "--attr-source"].includes(o)) i += 1;
      else if (!o.startsWith("-")) break;
    }
    if (argv[i] !== "commit") continue;
    if (vars.some(Boolean)) out.variables = true;
    out.folders.push(at, ...named.map((d) => (d.endsWith("/.git") ? d.slice(0, -5) : d)));
  }
  return out;
}
// The reader's claim for one command, checked against bash: null when it holds or does not apply.
function disagreement(command, claim = shellTargets(command, "/", "/root")) {
  if (!claim || claim.tooMany || claim.dirs.includes("/")) return null; // the folder it is run from is measured
  const did = bashCommits(command);
  if (did.tampered) return "a recorder was redefined";
  if (did.variables) return "git's variables were set at a commit";
  const missed = did.folders.filter((d) => !claim.dirs.includes(d));
  return missed.length ? `bash commits in ${missed.join(", ")}, the reader named ${claim.dirs.join(", ")}` : null;
}

test("against real bash: the checker itself sees each kind of miss", { skip: !BASH_BIN }, () => {
  const onlyUsr = { dirs: ["/usr"], tooMany: false };
  assert.equal(disagreement("git -C /usr commit -m x", onlyUsr), null);
  assert.match(disagreement("git -c a.b=x\v-C\v/usr commit", onlyUsr), /bash commits in \//, "a vertical tab is no word break for bash");
  assert.match(disagreement("cd /etc; git commit", onlyUsr), /bash commits in \/etc/);
  assert.match(disagreement('eval "export GIT_DIR=/etc/.git"; git -C /usr commit', onlyUsr), /variables/);
  assert.match(disagreement("git(){ rec commit; }; git -C /usr commit", onlyUsr), /redefined/);
  assert.match(disagreement('true #"\ngit(){ rec commit; }\ntrue #"\ngit -C /usr commit', onlyUsr), /redefined/);
  assert.match(disagreement("git -C /usr --git-dir=/etc/.git commit", onlyUsr), /\/etc/);
  // And the reader's own answers for the same commands hold.
  for (const command of ["git -c a.b=x\v-C\v/usr commit", "cd /etc; git commit", 'eval "export GIT_DIR=/etc/.git"; git -C /usr commit', "git(){ rec commit; }; git -C /usr commit", 'true #"\ngit(){ rec commit; }\ntrue #"\ngit -C /usr commit', "git -C /usr --git-dir=/etc/.git commit"]) assert.equal(disagreement(command), null, command);
});

test("property, against real bash: where the reader leaves the chat's own folder out, bash commits only in folders it named", { skip: !BASH_BIN }, () => {
  const piece = fc.constantFrom(
    "git", "git", "-C", "-C", "/usr", "/usr", "/etc", "etc", "commit", "commit", "-m", "x", "-c", "a.b=x", "--git-dir=/etc/.git", "--work-tree", "status",
    "eval", "cd", "export", "GIT_DIR=/etc/.git", "source", "command", "builtin", "echo", "true", "cat", "tail", "rec", "function",
    ";", ";", "&&", "||", "|", "&", "#", "'", "'", '"', '"', "\\", "\\\\", "$", "$'", "$\"", "$(", "${", "$[", "(", ")", "{", "}", "()", "`", "!", "~", "*", "=",
    "2>&1", ">/dev/null", "<", "<<", '"$(cat /dev/null)"', "$(cat /dev/null)", "git(){ rec commit; }", "\n", "\\\n", "\r", "\t", "\v", "\f", "\u00a0", "\u2028", "\x1b",
  );
  const glue = fc.constantFrom(" ", " ", " ", "", "\t");
  const text = fc.array(fc.tuple(piece, glue), { minLength: 0, maxLength: 9 }).map((parts) => parts.map(([p, g]) => p + g).join(""));
  const commit = fc.constantFrom("git -C /usr commit", "git -C /usr commit -m x", "git -C '/usr' commit", "git -c a.b=x -C /usr commit", "git -C /usr 2>&1 commit");
  fc.assert(
    fc.property(text, commit, text, fc.constantFrom(" ", "; ", " && ", " | ", "\n", ""), (before, own, after, joint) => {
      const command = `${before}${joint}${own}${after ? ` ${after}` : ""}`;
      const found = disagreement(command);
      if (found) throw new Error(`${JSON.stringify(command)}: ${found}`);
    }),
    { numRuns: 4000 },
  );
});

test("a pass holds only while HEAD stays where it was measured: a branch switch in the same folder is measured again", async () => {
  let calls = 0;
  let verdict = "current";
  const check = async () => {
    calls += 1;
    return { verdict, cookbookStale: false, text: verdict === "behind" ? "Branch of x: 2 commits BEHIND" : "up to date" };
  };
  const locateAt = (head) => () => ({ name: "x", top: "/r", head });
  const told = { repos: { x: { toldAt: NOW - 1 } }, cookbookAt: NOW - 1 };
  const edit = { kind: "tool", session: "s", cwd: "/r", sub: false, paths: ["/r/a.md"], submit: false };
  const first = await decide({ norm: edit, now: NOW, state: told, locate: locateAt("a".repeat(40)), check });
  assert.deepEqual([first.deny, calls, first.state.repos.x.tops["/r"].head], ["", 1, "a".repeat(40)]);
  const same = await decide({ norm: edit, now: NOW + 1000, state: first.state, locate: locateAt("a".repeat(40)), check });
  assert.deepEqual([same.deny, calls], ["", 1], "same HEAD: the pass holds");
  verdict = "behind";
  const switched = await decide({ norm: edit, now: NOW + 2000, state: same.state, locate: locateAt("b".repeat(40)), check });
  assert.equal(calls, 2, "another HEAD is measured again");
  assert.match(switched.deny, /2 commits BEHIND/);
});

test("a chat's messages put the commit check into its clone, and say so when they cannot (1x per 30 min, never to a subagent)", async () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-hookgap-"));
  try {
    const input = { hook_event_name: "UserPromptSubmit", session_id: "gap", cwd: "/r" };
    const base = { checkoutAt: () => null, check: async () => ({ verdict: "outside", cookbookStale: false, text: "" }), startSync: () => {}, sessionCard: async () => null };
    const asked = [];
    const wired = await gate({ input, provider: "claude", home, now: NOW, deps: { ...base, commitHook: async (cwd) => (asked.push(cwd), { state: "wired", file: "/r/.git/hooks/prepare-commit-msg" }) } });
    assert.deepEqual([wired, asked], [null, ["/r"]], "installed (or already there): nothing to say");
    const gap = await gate({ input: { ...input, session_id: "gap2" }, provider: "claude", home, now: NOW, deps: { ...base, commitHook: async () => ({ state: "custom", file: ".husky/_" }) } });
    assert.match(gap.hookSpecificOutput.additionalContext, /commit check \(git hook\) is NOT in this clone \(custom, \.husky\/_\)[\s\S]*its own hooks folder[\s\S]*never writes; Spine's submit check/);
    assert.doesNotMatch(gap.hookSpecificOutput.additionalContext, /add the line|freshness-setup\.mjs install/, "no line to add: install prints none for an own hooks folder");
    // Said to the chat at most once per 30 minutes, never to a subagent.
    const custom = { ...base, commitHook: async () => ({ state: "custom", file: ".husky/_" }) };
    const said = (o) => /commit check \(git hook\) is NOT/.test(o?.hookSpecificOutput?.additionalContext ?? "");
    assert.equal(said(await gate({ input: { ...input, session_id: "gap2" }, provider: "claude", home, now: NOW + 60_000, deps: custom })), false, "same chat, a minute later: quiet");
    assert.equal(said(await gate({ input: { ...input, session_id: "gap2" }, provider: "claude", home, now: NOW + 31 * 60_000, deps: custom })), true, "control: 31 minutes later it is said again");
    assert.equal(said(await gate({ input: { hook_event_name: "SubagentStart", session_id: "gap3", agent_id: "x", cwd: "/r" }, provider: "claude", home, now: NOW, deps: custom })), false, "a subagent is never told");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("sync brings the Cookbook clone back to the landed head when Claude's plugin update cloned it again from GitHub main (laptop, 17 December 2026)", () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-sync-"));
  try {
    const plugins = join(home, ".claude", "plugins");
    mkdirSync(join(plugins, "marketplaces", "claude-cookbook", ".git"), { recursive: true });
    mkdirSync(join(plugins, "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks"), { recursive: true });
    writeFileSync(join(plugins, "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks", "freshness-gate.mjs"), "// gate\n");
    writeFileSync(join(plugins, "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks", "freshness-commit.mjs"), "// commit check\n");
    // Claude Code's install folder, holding the plugin and the gate (sync checks it before it says ok).
    const installPath = join(plugins, "cache", "claude-cookbook", "cookbook", "aaaaaaaaaaaa");
    mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
    mkdirSync(join(installPath, "hooks"), { recursive: true });
    writeFileSync(join(installPath, ".claude-plugin", "plugin.json"), "{}\n");
    writeFileSync(join(installPath, "hooks", "freshness-gate.mjs"), "// gate\n");
    const LANDED = "a".repeat(40);
    const OLD = "0ca1201" + "0".repeat(33);
    // Claude Code's records as on a pinned PC (sync updates the plugin only from a record that follows spine-mirror/main).
    writeFileSync(join(plugins, "known_marketplaces.json"), JSON.stringify({ "claude-cookbook": { source: { source: "github", repo: "TOKYO-BEANS/claude-cookbook", ref: "spine-mirror/main" } } }));
    writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "cookbook@claude-cookbook": [{ scope: "user", installPath, gitCommitSha: LANDED }] } }));
    const run = (reclone, { ffAgain = true } = {}) => {
      let head = LANDED;
      const calls = [];
      const git = (_d, args) => {
        calls.push(args.join(" "));
        // HEAD is the clone's commit; the fetched origin/spine-mirror/main is always the landed one.
        if (args.join(" ") === "rev-parse HEAD") return { ok: true, out: head };
        if (args.join(" ") === "rev-parse --verify -q refs/remotes/origin/spine-mirror/main^{commit}") return { ok: true, out: LANDED };
        if (args[0] === "rev-parse") return { ok: false, out: "" };
        if (args.slice(0, 4).join(" ") === "config --type=bool --get-urlmatch http.sslVerify") return { ok: false, out: "" };
        if (args.join(" ") === "remote get-url --all origin") return { ok: true, out: "https://github.com/TOKYO-BEANS/claude-cookbook.git" };
        if (args.join(" ") === `merge -q --ff-only ${LANDED}`) {
          if (!ffAgain && head === OLD) return { ok: false, out: "" };
          head = LANDED;
          return { ok: true, out: "" };
        }
        // The only other calls sync may make: the fetch into the landed ref, a script put back from HEAD.
        if (args.join(" ") === "fetch -q origin +refs/heads/spine-mirror/main:refs/remotes/origin/spine-mirror/main") return { ok: true, out: "" };
        if (/^checkout HEAD -- plugins\/cookbook\/hooks\/freshness-(gate|commit)\.mjs$/.test(args.join(" "))) return { ok: true, out: "" };
        throw new Error(`unexpected git call: git ${args.join(" ")}`);
      };
      const res = sync({ home, git, claude: () => ((head = reclone ? OLD : head), { ok: true }) });
      return { res, calls, head };
    };
    const control = run(false);
    assert.equal(control.res.ok, true);
    assert.equal(control.calls.filter((c) => c.startsWith("merge")).length, 1, "control: no reclone, one fast-forward");
    const recloned = run(true);
    assert.deepEqual([recloned.res.ok, recloned.head], [true, LANDED]);
    assert.match(recloned.res.lines.join("\n"), /plugin update moved it to 0ca1201[0-9a-f]*; brought back to the landed head/);
    const stuck = run(true, { ffAgain: false });
    assert.equal(stuck.res.ok, false);
    assert.match(stuck.res.lines.join("\n"), /could not be brought back[\s\S]*Fix it by hand/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the mirror's git gets a fixed environment: the user's home from the password database, credentials, never a commit's HOME, git, node, config, proxy or certificate variables", () => {
  const caller = {
    PATH: "/evil/bin:/usr/bin", HOME: "/h", SSH_AUTH_SOCK: "/run/a.sock", GH_CONFIG_DIR: "/h/.config/gh", USER: "u", LOGNAME: "u", LANG: "C.UTF-8", LC_ALL: "C", TMPDIR: "/t", XDG_RUNTIME_DIR: "/run/u",
    HTTPS_PROXY: "http://proxy:3128", https_proxy: "http://p2:3128", ALL_PROXY: "socks5://s:1080", NO_PROXY: "x", SSL_CERT_FILE: "/evil/ca.pem", SSL_CERT_DIR: "/evil",
    XDG_CONFIG_HOME: "/evil/config", GIT_DIR: "/x/.git", GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='evil'", GIT_CONFIG_COUNT: "1", GIT_CONFIG_GLOBAL: "/evil/gitconfig", GIT_EXEC_PATH: "/evil",
    NODE_OPTIONS: "--require /evil.cjs", LD_PRELOAD: "/evil.so", SystemRoot: "C:\\Windows",
  };
  const env = cleanEnv(caller, { home: "/pw" });
  const kept = ["SSH_AUTH_SOCK", "GH_CONFIG_DIR", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "XDG_RUNTIME_DIR"];
  assert.equal(env.PATH, "/usr/local/bin:/usr/bin:/bin");
  assert.equal(env.HOME, "/pw", "the given home, never the caller's");
  assert.equal(cleanEnv(caller).HOME, userHome(), "by default the password database's");
  for (const k of kept) assert.equal(env[k], caller[k], k);
  for (const k of Object.keys(caller).filter((k) => k !== "PATH" && k !== "HOME" && !kept.includes(k))) assert.equal(k in env, false, k);
  // The folder of the git that runs leads PATH (its credential helpers sit beside it), once.
  assert.equal(cleanEnv(caller, { home: "/pw", bin: "/opt/homebrew/bin/git" }).PATH, "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin");
  assert.equal(cleanEnv(caller, { home: "/pw", bin: "/usr/bin/git" }).PATH, "/usr/bin:/usr/local/bin:/bin");
  // No git where the system keeps it: none, never the caller's PATH.
  assert.equal(gitBin(["/nonexistent/git"]), null);
});

test("the user's home comes from the password database: a caller's HOME does not move it; without an entry an absolute HOME, else an error", () => {
  const lib = new URL("../plugins/cookbook/skills/cookbook/scripts/recent-state.mjs", import.meta.url).href;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { userHome } from ${JSON.stringify(lib)}; process.stdout.write(userHome());`], { encoding: "utf8", env: { ...process.env, HOME: "/tmp/elsewhere" } });
  assert.equal(r.status, 0, r.stderr);
  let pw = "";
  try {
    pw = userInfo().homedir;
  } catch {
    pw = "";
  }
  assert.equal(r.stdout, pw || "/tmp/elsewhere");
  // Each branch, whatever this machine has (review rev_7a5d6d41b4b7).
  const none = () => {
    throw new Error("no entry");
  };
  assert.equal(userHome({ info: () => ({ homedir: "/pw" }), env: { HOME: "/tmp/elsewhere" } }), "/pw", "an entry wins over HOME");
  assert.equal(userHome({ info: none, env: { HOME: "/env" } }), "/env", "no entry: the environment's absolute HOME (a residual, threat model)");
  assert.equal(userHome({ info: () => ({ homedir: "" }), env: { HOME: "/env" } }), "/env");
  for (const env of [{}, { HOME: "" }, { HOME: "rel/home" }]) assert.throws(() => userHome({ info: none, env }), /no home folder/, JSON.stringify(env));
});

test("every mirror git call (recent-state.mjs gitAt): absolute git from the system's folders, the fixed environment, never the caller's", () => {
  const hostile = { PATH: "/evil/bin", HOME: "/evil-home", GIT_DIR: "/x/.git", GIT_CONFIG_PARAMETERS: "'url./evil.insteadOf'='https://github.com/'", HTTPS_PROXY: "http://proxy:3128", XDG_CONFIG_HOME: "/evil/config", SSH_AUTH_SOCK: "/run/a.sock" };
  const calls = [];
  const spawn = (bin, argv, opts) => (calls.push({ bin, argv, opts }), { status: 0, stdout: "ok\n" });
  const run = gitAt("/pw", { spawn, find: () => "/usr/bin/git", env: hostile });
  assert.deepEqual(run("/m", ["fetch", "-q", "origin"], { objects: "/c/.git/objects" }), { ok: true, out: "ok\n" });
  const [c] = calls;
  assert.equal(c.bin, "/usr/bin/git");
  assert.ok(c.argv.includes("core.hooksPath=/dev/null") && c.argv.slice(-3).join(" ") === "fetch -q origin");
  for (const k of ["GIT_DIR", "GIT_CONFIG_PARAMETERS", "HTTPS_PROXY", "XDG_CONFIG_HOME"]) assert.equal(k in c.opts.env, false, k);
  assert.deepEqual([c.opts.env.HOME, c.opts.env.PATH, c.opts.env.SSH_AUTH_SOCK, c.opts.env.GIT_ALTERNATE_OBJECT_DIRECTORIES, c.opts.env.GIT_CONFIG_NOSYSTEM], ["/pw", "/usr/bin:/usr/local/bin:/bin", "/run/a.sock", "/c/.git/objects", "1"]);
  // No git in the system's folders: nothing is started, and that is said.
  const none = gitAt("/pw", { spawn, find: () => null, env: hostile })("/m", ["fetch"]);
  assert.deepEqual([none, calls.length], [{ ok: false, out: "", nogit: true }, 1]);
});
