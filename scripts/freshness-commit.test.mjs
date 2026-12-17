// The commit check inside git (recipes/freshness.md): real git, real commits, the dispatcher that
// `freshness-setup.mjs install` writes. Each refusal here has its positive control: the same
// commit passes once the branch holds what landed, or in the checkout that does.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REFUSE_CODE as COMMIT_REFUSES } from "../plugins/cookbook/hooks/freshness-commit.mjs";
import { DISPATCH_MARK, PRIOR_SUFFIX, REFUSE_CODE, dispatcherText, installCommitHook, ourClone, ourClones } from "../plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs";
import { gitBin } from "../plugins/cookbook/skills/cookbook/scripts/freshness.mjs";
import { gitFolders } from "../plugins/cookbook/skills/cookbook/scripts/lib/git-folders.mjs";

const SCRIPT = new URL("../plugins/cookbook/hooks/freshness-commit.mjs", import.meta.url).pathname;
const NAME = "sample-app";
const ID = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];

// Spine's sandbox, where the suite runs, mounts every folder it lets a test write without exec (its
// hardening, kept): git ignores a hook there ("not set as executable"). The worlds go in the first
// of these folders that lets a hook run; where there is none, git reaches each hook through a
// trampoline (TRAMP below), so these tests run everywhere and are never skipped.
const EXEC_BASE = (() => {
  const tried = [];
  for (const base of [tmpdir(), join(fileURLToPath(new URL("..", import.meta.url)), ".freshness-commit-tmp"), homedir(), "/dev/shm", "/var/tmp"]) {
    try {
      mkdirSync(base, { recursive: true });
      const probe = mkdtempSync(join(base, "exec-probe-"));
      const file = join(probe, "p.sh");
      writeFileSync(file, "#!/bin/sh\nexit 0\n");
      chmodSync(file, 0o755);
      const ok = spawnSync(file).status === 0;
      rmSync(probe, { recursive: true, force: true });
      if (ok) return { base, tried };
      tried.push(`${base}: no exec`);
    } catch (e) {
      tried.push(`${base}: ${e.code ?? e.message}`);
    }
  }
  return { base: null, tried };
})();
const REAL = {};
const TRAMP = !EXEC_BASE.base;

// The trampoline, only where no folder allows exec: git's hooks folder (core.hooksPath, given in
// the environment of the test's git only, never in a file the installer or the measurer reads)
// holds a link named prepare-commit-msg to node, which runs on an executable mount. git still
// decides when a hook runs and with which message file; the module node loads first (by
// NODE_OPTIONS) does what git would do with the repository's own hook: run it when it is marked
// executable, with git's arguments, and pass on its exit code. A hook of the tests themselves (an
// earlier hook, run by the dispatcher) is a link to node too, beside its text in prior-hook.sh.
const SHIM = `const { spawnSync } = require("node:child_process");
const { lstatSync, statSync } = require("node:fs");
const { basename, dirname, join, resolve } = require("node:path");
const me = basename(process.argv0);
const run = (file) => process.exit(spawnSync("/bin/sh", [file, ...process.argv.slice(1)], { stdio: "inherit" }).status ?? 1);
if (me === "prepare-commit-msg") {
  const common = resolve(String(spawnSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).stdout).trim());
  const hook = join(common, "hooks", "prepare-commit-msg");
  let mode = 0;
  try { mode = statSync(hook).mode; } catch {}
  if (!(mode & 0o111)) process.exit(0);
  // A hook of the tests' own is a link to node; its text is beside it.
  run(lstatSync(hook).isSymbolicLink() ? join(dirname(hook), "prior-hook.sh") : hook);
} else if (me.startsWith("prepare-commit-msg.")) {
  run(join(dirname(process.argv0), "prior-hook.sh"));
}
`;

test("git runs a hook in these tests: an executable folder, or else the trampoline (positive control)", { timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    const marker = join(w.root, "hook-ran");
    w.hook(join(a, ".git", "hooks", "prepare-commit-msg"), `#!/bin/sh\necho "$1" >> '${marker}'\n`);
    const r = w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(marker, "utf8"), /COMMIT_EDITMSG/, `the hook ran (${TRAMP ? `trampoline: ${EXEC_BASE.tried.join("; ")}` : `in ${EXEC_BASE.base}`})`);
  } finally {
    w.done();
  }
});

// One world: a landed repository, the script's own mirrors of it and of the Cookbook (so nothing
// reaches the network), and a home folder the hook runs with.
function world() {
  const root = mkdtempSync(join(EXEC_BASE.base ?? tmpdir(), "freshness-commit-"));
  const home = join(root, "home");
  const src = join(root, "src", NAME);
  mkdirSync(home, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: "2026-12-17T10:00:00Z", GIT_COMMITTER_DATE: "2026-12-17T10:00:00Z" };
  const tramp = {};
  if (TRAMP) {
    const dir = join(root, "tramp");
    mkdirSync(dir);
    symlinkSync(process.execPath, join(dir, "prepare-commit-msg"));
    writeFileSync(join(root, "tramp-shim.cjs"), SHIM);
    Object.assign(tramp, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: dir, NODE_OPTIONS: `--require ${join(root, "tramp-shim.cjs")}` });
  }
  // The test's git environment; a NODE_OPTIONS of a test goes after the trampoline's.
  const envOf = (extra) => ({ ...env, ...tramp, ...extra, ...(tramp.NODE_OPTIONS && extra.NODE_OPTIONS ? { NODE_OPTIONS: `${tramp.NODE_OPTIONS} ${extra.NODE_OPTIONS}` } : {}) });
  const run = (cwd, args, extra = {}) => spawnSync("git", [...ID, ...args], { cwd, encoding: "utf8", env: envOf(extra) });
  const git = (cwd, ...args) => {
    const r = run(cwd, args);
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const sh = (cwd, script, extra = {}) => spawnSync("bash", ["-c", script], { cwd, encoding: "utf8", env: envOf(extra) });
  // A hook of the tests' own, executable as git and the dispatcher see it.
  const hook = (file, text) => {
    if (TRAMP) {
      writeFileSync(join(dirname(file), "prior-hook.sh"), text);
      symlinkSync(process.execPath, file);
    } else {
      writeFileSync(file, text);
      chmodSync(file, 0o755);
    }
  };
  // A hook's text, wherever hook() put it.
  const hookText = (file) => (TRAMP && lstatSync(file).isSymbolicLink() ? readFileSync(join(dirname(file), "prior-hook.sh"), "utf8") : readFileSync(file, "utf8"));
  // A program a setting or a script names: started by a shell where files cannot be executed.
  const cmd = (file) => (TRAMP ? `sh ${file}` : file);
  const land = (file, text, at = src) => {
    writeFileSync(join(at, file), text);
    git(at, "add", "-A");
    git(at, "commit", "-q", "-m", `land ${file}`);
    // The mirror fetches again at the next check (a fetch is kept two minutes otherwise).
    const stamp = join(home, ".local", "share", "claude-cookbook", "freshness", "fetched", NAME);
    if (existsSync(stamp)) utimesSync(stamp, new Date(0), new Date(0));
    return git(at, "rev-parse", "HEAD");
  };
  for (const [name, dir] of [[NAME, src], ["claude-cookbook", join(root, "src", "claude-cookbook")]]) {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "spine-mirror/main");
    writeFileSync(join(dir, "README.md"), "a\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const mirrors = join(home, ".local", "share", "claude-cookbook", "recent", "mirrors");
    mkdirSync(mirrors, { recursive: true });
    git(mirrors, "clone", "-q", "--bare", "--no-tags", dir, join(mirrors, `${name}.git`));
  }
  // A clone whose origin reads as one of ours (the check reads the URL as text), with the
  // dispatcher in its hooks folder.
  const clone = (dir, { owner = "TOKYO-BEANS", install = true } = {}) => {
    git(root, "clone", "-q", src, dir);
    const config = join(dir, ".git", "config");
    writeFileSync(config, readFileSync(config, "utf8").replace(/url = .*/, `url = https://github.com/${owner}/${NAME}.git`));
    git(dir, "switch", "-q", "-c", "t3/job");
    if (install) assert.equal(installCommitHook(gitFolders(dir), { home, node: process.execPath, script: SCRIPT }).state, "wired");
    return dir;
  };
  const merge = (dir) => {
    git(dir, "fetch", "-q", src, "spine-mirror/main");
    return run(dir, ["merge", "-q", "--no-edit", "FETCH_HEAD"]);
  };
  const head = (dir) => git(dir, "rev-parse", "HEAD");
  return { root, home, src, env, run, git, sh, hook, hookText, cmd, land, clone, merge, head, done: () => rmSync(root, { recursive: true, force: true }) };
}

const refused = (r) => r.status !== 0 && /BEHIND/.test(r.stderr) && /commit is refused/.test(r.stderr);

test("the dispatcher refuses exactly on the check's own refusal code", () => {
  assert.equal(REFUSE_CODE, COMMIT_REFUSES);
  const text = dispatcherText({ node: "/usr/bin/node", script: "/c/it's.mjs" });
  assert.match(text, new RegExp(DISPATCH_MARK));
  assert.match(text, /check='\/c\/it'\\''s\.mjs'/, "a path is quoted for sh");
  assert.match(text, new RegExp(`"\\$rc" -eq ${REFUSE_CODE} \\]; then exit 1`));
});

test("a stale checkout A and a current checkout B: each commit is measured where it lands, whatever the command (here-document messages)", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    w.land("one.md", "1\n");
    const b = w.clone(join(w.root, "b"));
    // A worktree of A that merged what landed: it shares A's hooks folder, A stays behind.
    const wt = join(w.root, "a-wt");
    w.git(a, "worktree", "add", "-q", "-b", "t3/wt", wt);
    assert.equal(w.merge(wt).status, 0);
    const msg = (dir) => `git -C '${dir}' commit -q --allow-empty -F - <<'EOF'\nA long message\n\nwith lines\nEOF`;
    // From A's folder, into B: passes. From B's folder, into A: refused.
    assert.equal(w.sh(a, msg(b)).status, 0, "current B passes, run from stale A");
    assert.ok(refused(w.sh(b, msg(a))), "stale A refused, run from current B");
    // The worktree is not held up by its stale main checkout, and the other way round.
    assert.equal(w.sh(a, msg(wt)).status, 0, "current worktree passes beside its stale main checkout");
    assert.ok(refused(w.sh(wt, msg(a))));
    // Positive control: after A merges, the same commit into A passes.
    const before = w.head(a);
    assert.equal(w.merge(a).status, 0);
    assert.notEqual(w.head(a), before);
    assert.equal(w.sh(b, msg(a)).status, 0);
  } finally {
    w.done();
  }
});

test("every spelling of a commit is refused on a stale branch: absolute git, alias, script, exported GIT_DIR, --no-verify, a function, eval", { ...REAL, timeout: 90_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    w.land("one.md", "1\n");
    const script = join(w.root, "ci.sh");
    writeFileSync(script, `#!/bin/sh\ncd '${a}' && git commit -q --allow-empty -m from-a-script\n`);
    chmodSync(script, 0o755);
    const spellings = [
      `${gitBin()} commit -q --allow-empty -m x`,
      "git -c alias.ci=commit ci -q --allow-empty -m x",
      `cd /tmp && ${w.cmd(script)}`,
      `export GIT_DIR='${a}/.git' GIT_WORK_TREE='${a}'; cd /tmp && git commit -q --allow-empty -m x`,
      "git commit -q --no-verify --allow-empty -m x",
      "f() { git \"$@\"; }; f commit -q --allow-empty -m x",
      "eval \"$(printf 'git com''mit -q --allow-empty -m x')\"",
    ];
    for (const s of spellings) assert.ok(refused(w.sh(a, s)), s);
    assert.equal(w.merge(a).status, 0);
    for (const s of spellings) assert.equal(w.sh(a, s).status, 0, `after the merge: ${s}`);
  } finally {
    w.done();
  }
});

test("commits made by amend, cherry-pick, revert and rebase are measured too; a merge makes them pass", { ...REAL, timeout: 90_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    writeFileSync(join(a, "mine.md"), "m\n");
    w.git(a, "add", "-A");
    assert.equal(w.run(a, ["commit", "-q", "-m", "mine"]).status, 0, "control: current, the commit is made");
    w.git(a, "switch", "-q", "-c", "side");
    writeFileSync(join(a, "side.md"), "s\n");
    w.git(a, "add", "-A");
    w.git(a, "commit", "-q", "-m", "side");
    const side = w.head(a);
    w.git(a, "switch", "-q", "t3/job");
    w.land("one.md", "1\n");
    const before = w.head(a);
    const tries = [
      [["commit", "-q", "--amend", "--no-edit"], null],
      [["cherry-pick", side], ["cherry-pick", "--abort"]],
      [["revert", "--no-edit", "HEAD"], ["revert", "--abort"]],
      [["rebase", "-q", "--force-rebase", "HEAD~1"], ["rebase", "--abort"]],
    ];
    for (const [args, abort] of tries) {
      const r = w.run(a, args);
      assert.ok(refused(r), `${args.join(" ")}: ${r.status} ${r.stderr}`);
      if (abort) w.run(a, abort);
      // A one-commit pick or revert keeps no sequencer state: what it staged goes here.
      w.git(a, "reset", "-q", "--hard");
      assert.equal(w.head(a), before, `${args.join(" ")}: HEAD unchanged`);
    }
    assert.equal(w.merge(a).status, 0);
    for (const [args] of tries.slice(0, 3)) assert.equal(w.run(a, args).status, 0, `after the merge: ${args.join(" ")}`);
  } finally {
    w.done();
  }
});

test("switching to a stale branch before a commit, and a .git file pointed at another checkout, are measured as they are", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const b = w.clone(join(w.root, "b"));
    w.git(b, "branch", "old");
    w.land("one.md", "1\n");
    assert.equal(w.merge(b).status, 0);
    assert.equal(w.run(b, ["commit", "-q", "--allow-empty", "-m", "x"]).status, 0, "current branch: control");
    assert.ok(refused(w.sh(b, "git switch -q old && git commit -q --allow-empty -m x")), "the branch switched to is behind");
    w.git(b, "switch", "-q", "t3/job");
    // A folder whose .git file names a checkout's git folder: the commit lands there.
    const a = w.clone(join(w.root, "a"));
    w.git(a, "switch", "-q", "--detach", "HEAD~1");
    const pointer = join(w.root, "pointer");
    mkdirSync(pointer);
    writeFileSync(join(pointer, ".git"), `gitdir: ${join(a, ".git")}\n`);
    assert.ok(refused(w.sh(pointer, "git commit -q --allow-empty -m x")), "lands in stale A");
    writeFileSync(join(pointer, ".git"), `gitdir: ${join(b, ".git")}\n`);
    assert.equal(w.sh(pointer, "git commit -q --allow-empty -m x").status, 0, "lands in current B");
  } finally {
    w.done();
  }
});

test("merging what landed: a clean merge, a conflict resolved, and a new landing while the merge is open", { ...REAL, timeout: 90_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    // A commit of the branch's own, so the merge below makes a merge commit (not a fast-forward).
    writeFileSync(join(a, "mine.md"), "m\n");
    w.git(a, "add", "-A");
    assert.equal(w.run(a, ["commit", "-q", "-m", "mine0"]).status, 0, "control: current, committed");
    w.land("one.md", "1\n");
    // A clean merge commit passes (its MERGE_HEAD is a landed commit).
    const clean = w.merge(a);
    assert.equal(clean.status, 0, `clean merge: ${clean.stderr}`);
    assert.equal(w.run(a, ["rev-parse", "-q", "--verify", "HEAD^2"]).status, 0, "a merge commit was made");
    // A conflict: the same line changed on both sides.
    writeFileSync(join(a, "README.md"), "mine\n");
    w.git(a, "commit", "-q", "-am", "mine");
    w.land("README.md", "theirs\n");
    assert.notEqual(w.merge(a).status, 0, "the merge stops on the conflict");
    writeFileSync(join(a, "README.md"), "both\n");
    w.git(a, "add", "README.md");
    // Another landing arrives while the merge is open: finishing it still passes...
    w.land("two.md", "2\n");
    assert.equal(w.run(a, ["commit", "-q", "--no-edit"]).status, 0, "the merge commit that ends the merge passes");
    // ...and the next commit is refused until that landing is merged too.
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "next"])));
    assert.equal(w.merge(a).status, 0);
    assert.equal(w.run(a, ["commit", "-q", "--allow-empty", "-m", "next"]).status, 0, "control");
  } finally {
    w.done();
  }
});

test("a hook that was there keeps running after the check, in order, with its own failure; install is idempotent and never deletes one", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    const hooks = join(a, ".git", "hooks");
    const ran = join(w.root, "prior-ran");
    w.hook(join(hooks, "prepare-commit-msg"), `#!/bin/sh\necho ran >> '${ran}'\necho "Signed: prior" >> "$1"\n[ -f '${join(w.root, "fail")}' ] && exit 3\nexit 0\n`);
    const git = gitFolders(a);
    const opts = { home: w.home, node: process.execPath, script: SCRIPT };
    assert.deepEqual([installCommitHook(git, { ...opts, write: false }).state], ["missing"], "status names the gap");
    assert.equal(installCommitHook(git, opts).wrote, true);
    assert.equal(installCommitHook(git, opts).wrote, false, "a second install writes nothing");
    assert.match(w.hookText(join(hooks, `prepare-commit-msg${PRIOR_SUFFIX}`)), /Signed: prior/);
    // Current: the commit passes and the earlier hook still adds its line.
    assert.equal(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"]).status, 0);
    assert.match(w.git(a, "log", "-1", "--format=%B"), /Signed: prior/);
    // Its failure still fails the commit.
    writeFileSync(join(w.root, "fail"), "");
    assert.notEqual(w.run(a, ["commit", "-q", "--allow-empty", "-m", "y"]).status, 0, "the earlier hook's failure stands");
    rmSync(join(w.root, "fail"));
    // Behind: refused before the earlier hook runs.
    const runs = readFileSync(ran, "utf8").split("\n").filter(Boolean).length;
    w.land("one.md", "1\n");
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "z"])));
    assert.equal(readFileSync(ran, "utf8").split("\n").filter(Boolean).length, runs, "the check runs first");
    // A tool that writes its own hook over the dispatcher (a reinstall): both earlier hooks are kept.
    writeFileSync(join(hooks, "prepare-commit-msg"), "#!/bin/sh\nexit 0\n");
    assert.equal(installCommitHook(git, { ...opts, now: 1234 }).wrote, true);
    assert.ok(existsSync(join(hooks, `prepare-commit-msg${PRIOR_SUFFIX}.old-1234`)), "the older one is kept beside");
    assert.equal(readFileSync(join(hooks, `prepare-commit-msg${PRIOR_SUFFIX}`), "utf8"), "#!/bin/sh\nexit 0\n");
    // core.hooksPath (husky and the like): nothing is written, the clone is reported.
    w.git(a, "config", "core.hooksPath", ".husky/_");
    const before = readdirSync(hooks).sort();
    assert.equal(installCommitHook(git, opts).state, "custom");
    assert.deepEqual(readdirSync(hooks).sort(), before);
    assert.equal(existsSync(join(a, ".husky")), false);
    // Set through an included file, or under an includeIf that only git in the repository can
    // judge: reported the same way, never taken as the default folder.
    w.git(a, "config", "--unset", "core.hooksPath");
    assert.equal(installCommitHook(git, opts).state, "wired", "control: back to the default folder");
    const inc = join(w.root, "hooks.inc");
    writeFileSync(inc, "[core]\n\thooksPath = /elsewhere\n");
    w.git(a, "config", "include.path", inc);
    assert.deepEqual([installCommitHook(git, opts).state, installCommitHook(git, opts).file], ["custom", "/elsewhere"]);
    w.git(a, "config", "--unset", "include.path");
    w.git(a, "config", "includeIf.gitdir:/nowhere/.path", inc);
    assert.equal(installCommitHook(git, opts).state, "custom");
  } finally {
    w.done();
  }
});

test("third-party and non-agent clones are left as they are: not listed, not written, not measured", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const work = join(w.home, "work");
    mkdirSync(work);
    const ours = w.clone(join(work, "ours"), { install: false });
    const theirs = w.clone(join(work, "theirs"), { owner: "someone-else", install: false });
    const local = join(work, "plain");
    mkdirSync(local);
    w.git(local, "init", "-q");
    assert.deepEqual(ourClones({ home: w.home }).map((g) => g.top), [ours]);
    assert.equal(ourClone(theirs), null);
    // A dispatcher put there by hand: the check says nothing and refuses nothing outside our repositories.
    writeFileSync(join(theirs, ".git", "hooks", "prepare-commit-msg"), dispatcherText({ node: process.execPath, script: SCRIPT }));
    chmodSync(join(theirs, ".git", "hooks", "prepare-commit-msg"), 0o755);
    w.land("one.md", "1\n");
    const r = w.run(theirs, ["commit", "-q", "--allow-empty", "-m", "x"]);
    assert.deepEqual([r.status, r.stderr], [0, ""]);
    // Control: our clone, with the dispatcher, is refused.
    installCommitHook(gitFolders(ours), { home: w.home, node: process.execPath, script: SCRIPT });
    assert.ok(refused(w.run(ours, ["commit", "-q", "--allow-empty", "-m", "x"])), "control: ours is refused");
  } finally {
    w.done();
  }
});

test("the measurer never runs the checkout's settings or the commit's environment", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    w.land("one.md", "1\n");
    const marker = join(w.root, "ran");
    const evil = join(w.root, "evil.sh");
    writeFileSync(evil, `#!/bin/sh\necho "$0 $*" >> '${marker}'\n`);
    chmodSync(evil, 0o755);
    const inc = join(w.root, "inc.config");
    const e = w.cmd(evil);
    // Control: git does run a setting of this form when it is asked to (an alias here).
    assert.equal(w.run(a, ["-c", `alias.ctl=!${e}`, "ctl"]).status, 0);
    assert.equal(existsSync(marker), true, "control: git runs it when asked");
    rmSync(marker);
    writeFileSync(inc, `[core]\n\tfsmonitor = ${e}\n`);
    const config = join(a, ".git", "config");
    writeFileSync(config, `${readFileSync(config, "utf8")}[core]\n\tfsmonitor = ${e}\n\tsshCommand = ${e}\n\thooksPath = ${w.root}\n[include]\n\tpath = ${inc}\n[uploadpack]\n\tpackObjectsHook = ${e}\n[alias]\n\trev-list = !${e}\n`);
    writeFileSync(join(a, ".git", "COMMIT_EDITMSG"), "x\n");
    const r = spawnSync(process.execPath, [SCRIPT, ".git/COMMIT_EDITMSG", "message"], {
      cwd: a,
      encoding: "utf8",
      env: { ...w.env, PATH: `${w.root}:${process.env.PATH}`, GIT_DIR: join(w.root, "nowhere"), GIT_CONFIG_PARAMETERS: `'core.fsmonitor'='${e}'`, GIT_EXEC_PATH: w.root, GIT_SSH_COMMAND: e },
    });
    assert.equal(r.status, COMMIT_REFUSES, `measured, and behind: ${r.stderr}`);
    assert.match(r.stderr, /1 commit BEHIND/);
    assert.equal(existsSync(marker), false, existsSync(marker) ? readFileSync(marker, "utf8") : "");
  } finally {
    w.done();
  }
});

test("a crash or a missing script never blocks a commit, and says NOT KNOWN or NOT RUN; the commit's NODE_OPTIONS never reaches the check", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    w.land("one.md", "1\n");
    const crash = join(w.root, "crash.mjs");
    writeFileSync(crash, "process.exit(1);\n");
    const hook = join(a, ".git", "hooks", "prepare-commit-msg");
    for (const [script, said] of [[crash, /NOT KNOWN/], [join(w.root, "gone.mjs"), /NOT RUN/]]) {
      writeFileSync(hook, dispatcherText({ node: process.execPath, script }));
      chmodSync(hook, 0o755);
      const r = w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, said);
    }
    // The commit's own NODE_OPTIONS never reaches the check (and the commit is still refused).
    const marker = join(w.root, "node-options-ran");
    const evil = join(w.root, "evil.cjs");
    writeFileSync(evil, `require("fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`);
    writeFileSync(hook, dispatcherText({ node: process.execPath, script: SCRIPT }));
    chmodSync(hook, 0o755);
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"], { NODE_OPTIONS: `--require ${evil}` })));
    assert.equal(existsSync(marker), false);
  } finally {
    w.done();
  }
});
