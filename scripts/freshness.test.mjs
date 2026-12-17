// The freshness gate (recipes/freshness.md). The replay is the case of 17 December 2026: a chat
// on a branch 6 commits behind what landed, a Cookbook 2 landings old loaded, no catch-up run.
// It must be told at its first message and refused at its first change, as Claude Code, as Codex
// and as Gemini, until the branch holds what landed.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PASS_MS, PROMPT_MS, PROVIDERS, RETRY_MS, START_BUDGET_MS, TOOL_BUDGET_MS, commits, decide, normalize, patchFiles, render, shellTargets } from "../plugins/cookbook/hooks/freshness-gate-lib.mjs";
import { bounded, check, checkoutAt, verdictOf } from "../plugins/cookbook/skills/cookbook/scripts/freshness.mjs";
import { GEMINI_HOOK, codexTrust, gateCommand, install, withCodexGate, withGeminiGate } from "../plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs";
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
      assert.equal(edit.state.repos["sign-in-tools"].okAt, NOW);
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
  assert.deepEqual(normalize({ hookEventName: "PreToolUse", conversationId: "c", cwd: "/w", toolCall: { name: "run_command", args: { CommandLine: "node /s/bin/spine.mjs bridge submit --repo-dir /r/x --wait" } } }, "gemini"), { kind: "tool", session: "c", cwd: "/w", sub: false, paths: ["/r/x"], submit: true });
});

test("a commit or a submit is found in a shell command, with the folder it names", () => {
  assert.deepEqual(shellTargets("git commit -m x", "/w"), { submit: false, dirs: ["/w"] });
  assert.deepEqual(shellTargets("cd /r/a && git add -A && git commit -qm x", "/w"), { submit: false, dirs: ["/r/a"] });
  assert.deepEqual(shellTargets("git -C '/r/b c' -c user.name=x commit -m x", "/w"), { submit: false, dirs: ["/r/b c"] });
  assert.deepEqual(shellTargets("git --no-pager commit", "/w"), { submit: false, dirs: ["/w"] });
  assert.deepEqual(shellTargets("node /home/agent/work/spine/bin/spine.mjs bridge submit --repo TOKYO-BEANS/x --repo-dir sub --wait", "/w"), { submit: true, dirs: ["/w/sub"] });
  for (const other of ["git log --grep commit", "git status", "git commit-graph write", "echo recommit", "spine bridge sync --push-mirror", ""]) assert.equal(shellTargets(other, "/w"), null, other);
  // A folder held in a variable is not known: the chat's own folder is never guessed for it.
  assert.equal(shellTargets('WT="/tmp/x"; cd "$WT" && git commit -m x', "/w"), null);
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
  const seen = { repos: { x: { toldAt: NOW, checkedAt: NOW, okAt: NOW } }, cookbookAt: NOW };
  let verdict = "current";
  const check = async () => ({ verdict, cookbookStale: false, text: `now ${verdict}` });
  assert.equal((await decide({ norm: start, now: NOW + PROMPT_MS - 1, state: seen, locate: at("x"), check: () => assert.fail("too soon") })).context, "");
  assert.equal((await decide({ norm: start, now: NOW + PROMPT_MS, state: seen, locate: at("x"), check })).context, "");
  verdict = "behind";
  const r = await decide({ norm: start, now: NOW + PROMPT_MS, state: seen, locate: at("x"), check });
  assert.equal(r.context, "now behind");
  assert.equal(r.state.repos.x.okAt, undefined, "a branch found behind loses its pass, so its next change is measured");
  assert.match((await decide({ norm: tool(), now: NOW + PROMPT_MS + 1, state: r.state, locate: at("x"), check })).deny, /now behind/);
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

test("Codex trust is read, never written: none until both of the gate's hooks have a trust entry", () => {
  const home = mkdtempSync(join(tmpdir(), "freshness-trust-"));
  try {
    assert.equal(codexTrust({ home }), "none", "no config at all");
    mkdirSync(join(home, ".codex"), { recursive: true });
    const file = join(home, ".codex", "hooks.json");
    const config = join(home, ".codex", "config.toml");
    writeFileSync(config, `model = "x"\n\n[hooks.state."${file}:pre_tool_use:0:0"]\ntrusted_hash = "sha256:aa"\n`);
    assert.equal(codexTrust({ home }), "none", "one of the two is not enough");
    const one = readFileSync(config, "utf8");
    writeFileSync(config, `${one}\n[hooks.state."${file}:user_prompt_submit:0:0"]\ntrusted_hash = "sha256:bb"\n`);
    const before = readFileSync(config, "utf8");
    assert.equal(codexTrust({ home }), "recorded");
    install({ home, node: "/usr/bin/node" });
    assert.equal(readFileSync(config, "utf8"), before, "the installer never touches Codex's config, where the trust lives");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a commit is found word by word, and a crafted command costs no more than its length", () => {
  for (const yes of ["git commit", "git commit -m x", "cd /r && git commit", "git -C /r commit -m x", "git -C \"/a b\" -c user.name=x --no-pager commit", "(git commit)", "x; git commit; y", "git --git-dir=/r/.git commit"]) assert.equal(commits(yes), true, yes);
  for (const no of ["git log --grep commit", "git status", "git commit-graph write", "echo recommit", "/usr/bin/gitx commit", "echo git; commit", "git -C commit", ""]) assert.equal(commits(no), false, no);
  // The shape the scanner named for the old single pattern: it doubled the work with every repeat.
  const crafted = `git${" -C \" -C \"".repeat(20_000)} x`;
  const started = process.hrtime.bigint();
  assert.equal(commits(crafted), false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 500, "one pass over 180 000 characters");
});

test("property: finding a commit never throws and takes one pass, whatever the command", () => {
  fc.assert(fc.property(fc.array(fc.constantFrom("git", "-C", "-c", "commit", "--x=1", "\"", "'", " ", ";", "&&", "(", ")", "a b", "\n"), { maxLength: 400 }), (parts) => typeof commits(parts.join(" ")) === "boolean"));
});
