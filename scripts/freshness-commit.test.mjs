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
import { REFUSE_CODE as COMMIT_REFUSES, commitCheck, splitArgs } from "../plugins/cookbook/hooks/freshness-commit.mjs";
import { DISPATCH_MARK, PRIOR_SUFFIX, REFUSE_CODE, dispatcherText, installCommitHook, ourClone, ourClones, report } from "../plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs";
import { gitBin } from "../plugins/cookbook/skills/cookbook/scripts/freshness.mjs";
import { ensureMirror, run as recentState } from "../plugins/cookbook/skills/cookbook/scripts/recent-state.mjs";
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
// git by absolute path: a test's own PATH (a fake git first) never reaches the trampoline.
const SHIM = String.raw`const { spawnSync } = require("node:child_process");
const GIT = ${JSON.stringify(gitBin() ?? "git")};
const { lstatSync, readFileSync, statSync } = require("node:fs");
const { basename, dirname, join, resolve } = require("node:path");
const me = basename(process.argv0);
// As the kernel would start it: only a "#!/bin/sh" script (with its flags), else "cannot execute".
const run = (file) => {
  const first = readFileSync(file, "utf8").split("\n")[0];
  if (!/^#!\s*\/bin\/sh(\s|$)/.test(first)) {
    process.stderr.write("trampoline: " + file + " is not a #!/bin/sh script\n");
    process.exit(126);
  }
  const flags = first.replace(/^#!\s*\/bin\/sh/, "").trim().split(/\s+/).filter(Boolean);
  process.exit(spawnSync("/bin/sh", [...flags, file, ...process.argv.slice(1)], { stdio: "inherit" }).status ?? 1);
};
if (me === "prepare-commit-msg") {
  // The repository's own hooks folder: its core.hooksPath (without the trampoline's), else <common>/hooks.
  const own = { ...process.env };
  for (const k of ["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"]) delete own[k];
  const set = String(spawnSync(GIT, ["config", "--get", "core.hooksPath"], { encoding: "utf8", env: own }).stdout).trim();
  const common = resolve(String(spawnSync(GIT, ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).stdout).trim());
  const hook = join(set ? resolve(set) : join(common, "hooks"), "prepare-commit-msg");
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
  // `keep`: the mirror keeps its last fetch (two minutes), so it does not see this landing yet.
  const land = (file, text, at = src, { keep = false } = {}) => {
    writeFileSync(join(at, file), text);
    git(at, "add", "-A");
    git(at, "commit", "-q", "-m", `land ${file}`);
    // The mirror fetches again at the next check (a fetch is kept two minutes otherwise).
    const stamp = join(home, ".local", "share", "claude-cookbook", "freshness", "fetched", NAME);
    if (!keep && existsSync(stamp)) utimesSync(stamp, new Date(0), new Date(0));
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
  const mirror = (name) => join(home, ".local", "share", "claude-cookbook", "recent", "mirrors", `${name}.git`);
  return { root, home, src, env, run, git, sh, hook, hookText, cmd, land, clone, merge, head, mirror, done: () => rmSync(root, { recursive: true, force: true }) };
}

const refused = (r) => r.status !== 0 && /BEHIND/.test(r.stderr) && /commit is refused/.test(r.stderr);

test("the dispatcher refuses exactly on the check's own refusal code", () => {
  assert.equal(REFUSE_CODE, COMMIT_REFUSES);
  const text = dispatcherText({ node: "/usr/bin/node", script: "/c/it's.mjs", home: "/h/o'me" });
  assert.match(text, new RegExp(DISPATCH_MARK));
  assert.match(text, /check='\/c\/it'\\''s\.mjs'/, "a path is quoted for sh");
  // The home whose mirror is measured is the one install wrote, never the commit's HOME.
  assert.match(text, /home='\/h\/o'\\''me'/);
  assert.match(text, /"\$check" --home "\$home" "\$@"/);
  assert.doesNotMatch(text, /Every commit/, "porcelain commits, not every commit (recipes/freshness-commit.md)");
  // Nothing is looked up on the commit's PATH: env by absolute path, the hook's folder from $0.
  assert.match(text, /^  \/usr\/bin\/env -u NODE_OPTIONS/m);
  assert.doesNotMatch(text, /dirname|^\s*env /m);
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

test("merging a landing newer than the mirror's copy passes (the merge holds the copy's head); merging an own branch while behind does not", { ...REAL, timeout: 90_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    writeFileSync(join(a, "mine.md"), "m\n");
    w.git(a, "add", "-A");
    assert.equal(w.run(a, ["commit", "-q", "-m", "mine0"]).status, 0, "control: current, committed");
    // An own side branch, made while current.
    w.git(a, "switch", "-q", "-c", "side");
    writeFileSync(join(a, "side.md"), "s\n");
    w.git(a, "add", "-A");
    assert.equal(w.run(a, ["commit", "-q", "-m", "side"]).status, 0, "control: current, committed");
    w.git(a, "switch", "-q", "t3/job");
    w.land("one.md", "1\n");
    // The check fetches the mirror (it now holds one.md) and refuses.
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"])));
    // Merging the own side branch while behind is no merge of what landed: refused.
    assert.ok(refused(w.run(a, ["merge", "-q", "--no-ff", "--no-edit", "side"])));
    w.run(a, ["merge", "--abort"]);
    // A newer landing the mirror's copy does not hold yet (its fetch is kept two minutes).
    const one = w.git(w.src, "rev-parse", "HEAD");
    const two = w.land("two.md", "2\n", undefined, { keep: true });
    const mirrorTip = () => w.git(w.mirror(NAME), "rev-parse", "refs/heads/spine-mirror/main");
    assert.equal(mirrorTip(), one, "the mirror's copy lacks the newer landing");
    const r = w.merge(a);
    assert.equal(r.status, 0, `merge of the newer landing: ${r.stderr}`);
    assert.equal(w.run(a, ["rev-parse", "-q", "--verify", "HEAD^2"]).status, 0, "a merge commit was made");
    assert.deepEqual([mirrorTip(), w.git(a, "rev-parse", "HEAD^2")], [one, two], "passed as holding the mirror's head, not as landed history");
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
    // A tool that writes its own hook over the dispatcher (a reinstall): a second earlier hook is
    // never parked where the dispatcher would not run it; the clone is reported until the owner merges them.
    const before2 = readdirSync(hooks).sort();
    writeFileSync(join(hooks, "prepare-commit-msg"), "#!/bin/sh\nexit 0\n");
    assert.deepEqual([installCommitHook(git, opts).state, installCommitHook(git, { ...opts, write: false }).state], ["conflict", "conflict"]);
    assert.deepEqual(readdirSync(hooks).sort(), before2, "nothing moved");
    assert.equal(readFileSync(join(hooks, "prepare-commit-msg"), "utf8"), "#!/bin/sh\nexit 0\n");
    rmSync(join(hooks, "prepare-commit-msg"));
    assert.equal(installCommitHook(git, opts).state, "wired", "control: merged by hand, installed again");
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
    // An includeIf is judged for this clone, as git judges it: one for other folders changes nothing.
    w.git(a, "config", "includeIf.gitdir:/nowhere/.path", inc);
    assert.equal(installCommitHook(git, opts).state, "wired", "an includeIf for other folders");
    w.git(a, "config", `includeIf.gitdir:${a}/.path`, inc);
    assert.deepEqual([installCommitHook(git, opts).state, installCommitHook(git, opts).file], ["custom", "/elsewhere"], "an includeIf for this clone");
    w.git(a, "config", "--remove-section", `includeIf.gitdir:${a}/`);
    // The same in the user's own settings (a common way to switch commit identity per folder).
    writeFileSync(join(w.home, ".gitconfig"), `[includeIf "gitdir:${join(w.root, "elsewhere")}/"]\n\tpath = ${inc}\n`);
    assert.equal(installCommitHook(git, opts).state, "wired", "a global includeIf for other folders");
    writeFileSync(join(w.home, ".gitconfig"), `[includeIf "gitdir:${a}/"]\n\tpath = ${inc}\n`);
    assert.equal(installCommitHook(git, opts).state, "custom", "a global includeIf for this clone");
    rmSync(join(w.home, ".gitconfig"));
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
    writeFileSync(join(theirs, ".git", "hooks", "prepare-commit-msg"), dispatcherText({ node: process.execPath, script: SCRIPT, home: w.home }));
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
    const r = spawnSync(process.execPath, [SCRIPT, "--home", w.home, ".git/COMMIT_EDITMSG", "message"], {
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
      writeFileSync(hook, dispatcherText({ node: process.execPath, script, home: w.home }));
      chmodSync(hook, 0o755);
      const r = w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, said);
    }
    // The commit's own NODE_OPTIONS never reaches the check (and the commit is still refused).
    const marker = join(w.root, "node-options-ran");
    const evil = join(w.root, "evil.cjs");
    writeFileSync(evil, `require("fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`);
    writeFileSync(hook, dispatcherText({ node: process.execPath, script: SCRIPT, home: w.home }));
    chmodSync(hook, 0o755);
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"], { NODE_OPTIONS: `--require ${evil}` })));
    assert.equal(existsSync(marker), false);
  } finally {
    w.done();
  }
});

test("an owner's own hooks folder (core.hooksPath, husky) is never claimed as checked, whatever its hook holds; nothing is written there", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    const git = gitFolders(a);
    const opts = { home: w.home, node: process.execPath, script: SCRIPT };
    assert.equal(installCommitHook(git, { ...opts, write: false }).state, "missing", "control: the default folder");
    mkdirSync(join(a, "own-hooks"));
    w.git(a, "config", "core.hooksPath", "own-hooks");
    const file = join(a, "own-hooks", "prepare-commit-msg");
    // Hooks that mention the check every way a reading could be fooled: a working call, a
    // commented one, one after exit 0, one in a hook that is not executable.
    const call = `${process.execPath} ${SCRIPT} "$@"`;
    for (const [text, mode] of [[`#!/bin/sh\n${call}\n`, 0o755], [`#!/bin/sh\n# ${call}\n`, 0o755], [`#!/bin/sh\nexit 0\n${call}\n`, 0o755], [`#!/bin/sh\n${call}\n`, 0o644]]) {
      writeFileSync(file, text);
      chmodSync(file, mode);
      assert.deepEqual([installCommitHook(git, opts).state, installCommitHook(git, opts).file], ["custom", join(a, "own-hooks")], text);
      assert.equal(readFileSync(file, "utf8"), text, "the owner's hook is never written");
    }
  } finally {
    w.done();
  }
});

test("install and status report every clone's state and exit 1 on any gap; 0 only when all is in place", { ...REAL, timeout: 90_000 }, async () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"), { install: false });
    const clones = [gitFolders(a)];
    const scripts = join(w.home, ".claude", "plugins", "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks");
    const askCodex = async () => null;
    const run = (cmd) => report({ cmd, home: w.home, clones, askCodex });
    // The commit script is not in the Cookbook clone yet.
    let r = await run("status");
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /git commit check: missing[\s\S]*is not in the Cookbook clone yet/);
    mkdirSync(scripts, { recursive: true });
    writeFileSync(join(scripts, "freshness-commit.mjs"), "");
    r = await run("status");
    assert.deepEqual([r.code, /git commit check: missing/.test(r.lines.join("\n"))], [1, true], "missing");
    r = await run("install");
    assert.deepEqual([r.code, /git commit check: wired \(written\)/.test(r.lines.join("\n"))], [0, true], r.lines.join("\n"));
    r = await run("status");
    assert.equal(r.code, 0, `all in place: ${r.lines.join("\n")}`);
    // core.hooksPath: a gap.
    w.git(a, "config", "core.hooksPath", "own-hooks");
    r = await run("status");
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /git commit check: custom[\s\S]*not installed there[\s\S]*Spine's submit check/);
    w.git(a, "config", "--unset", "core.hooksPath");
    // A second earlier hook.
    const hooks = join(a, ".git", "hooks");
    writeFileSync(join(hooks, `prepare-commit-msg${PRIOR_SUFFIX}`), "#!/bin/sh\nexit 0\n");
    writeFileSync(join(hooks, "prepare-commit-msg"), "#!/bin/sh\nexit 0\n");
    r = await run("install");
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /git commit check: conflict[\s\S]*merge the two/);
    rmSync(hooks, { recursive: true, force: true });
    // A hooks folder that cannot be written.
    writeFileSync(hooks, "not a folder\n");
    r = await run("install");
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /git commit check: unreadable[\s\S]*could not be read or written/);
    rmSync(hooks);
    assert.equal((await run("install")).code, 0, "control: back in place");
    // Gemini wired, its gate script gone from the Cookbook clone.
    mkdirSync(join(w.home, ".gemini", "config"), { recursive: true });
    r = await run("install");
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /gate: the script [\s\S]*freshness-gate\.mjs is not in the Cookbook clone/);
    writeFileSync(join(scripts, "freshness-gate.mjs"), "");
    r = await run("status");
    assert.equal(r.code, 0, `control: gate there: ${r.lines.join("\n")}`);
  } finally {
    w.done();
  }
});

test("the dispatcher's own default node is a program that runs", () => {
  const node = /^node='([^']+)'$/m.exec(dispatcherText())?.[1];
  assert.ok(node, "a node line");
  assert.equal(spawnSync(node, ["--version"], { encoding: "utf8" }).status, 0, node);
});

test("known gap, left to Spine's submit check: hooks pointed elsewhere for one call (GIT_CONFIG_*) are not run, so that commit is not measured", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    w.land("one.md", "1\n");
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"])), "control: an ordinary commit is refused");
    const r = w.run(a, ["commit", "-q", "--allow-empty", "-m", "y"], { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null" });
    assert.equal(r.status, 0, "out of scope (recipes/freshness-commit.md threat model): the hooks were turned off for this call");
  } finally {
    w.done();
  }
});

// Review rev_b40c988139db: the mirror and git's user config never follow the commit's HOME.
test("a commit run with another HOME is measured against the user's own mirror: a mirror that HOME holds is never read", { ...REAL, timeout: 60_000 }, () => {
  const w = world();
  try {
    const a = w.clone(join(w.root, "a"));
    // A home of the commit's choosing, whose mirror holds the old head: it would say up to date.
    const fake = join(w.root, "fake-home");
    const fakeMirrors = join(fake, ".local", "share", "claude-cookbook", "recent", "mirrors");
    mkdirSync(fakeMirrors, { recursive: true });
    w.git(w.root, "clone", "-q", "--bare", "--no-tags", w.mirror(NAME), join(fakeMirrors, `${NAME}.git`));
    w.git(w.root, "clone", "-q", "--bare", "--no-tags", w.mirror("claude-cookbook"), join(fakeMirrors, "claude-cookbook.git"));
    // Its fetch stamps are fresh: a check that used this home would read its old head and pass.
    const stamps = join(fake, ".local", "share", "claude-cookbook", "freshness", "fetched");
    mkdirSync(stamps, { recursive: true });
    for (const n of [NAME, "claude-cookbook"]) writeFileSync(join(stamps, n), "");
    const fakeTip = () => w.git(join(fakeMirrors, `${NAME}.git`), "rev-parse", "refs/heads/spine-mirror/main");
    const before = fakeTip();
    w.land("one.md", "1\n");
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"], { HOME: fake })), "refused: measured against the home install wrote");
    // Its stamps made stale: a check that used this home would fetch into its mirror.
    for (const n of [NAME, "claude-cookbook"]) utimesSync(join(stamps, n), new Date(0), new Date(0));
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"], { HOME: fake })));
    assert.equal(fakeTip(), before, "the commit's home mirror was never fetched into");
    assert.equal(existsSync(join(fakeMirrors, `${NAME}.git`, "FETCH_HEAD")), false, "no fetch was even tried there");
    // Positive control: a fetch into that home's mirror does move its head (review rev_3fb2a38adbef).
    assert.equal(ensureMirror({ name: NAME, home: fake, fetch: true }).fetched, true);
    assert.notEqual(fakeTip(), before, "control: such a fetch would have shown");
    // Control: the same commit with the home install wrote is refused too, and once merged passes.
    assert.ok(refused(w.run(a, ["commit", "-q", "--allow-empty", "-m", "x"])));
    assert.equal(w.merge(a).status, 0);
    assert.equal(w.run(a, ["commit", "-q", "--allow-empty", "-m", "y"], { HOME: fake }).status, 0, "control: current, committed with any HOME");
  } finally {
    w.done();
  }
});

// Reviews rev_09764dace55e, rev_9d6405d35142: the shared mirror's writers fetch with the fixed git
// and environment, whatever the caller's environment says.
test("the mirror's own fetches, under a hostile caller environment, record the real landed head (the commit check and recent-state.mjs)", { ...REAL, timeout: 90_000 }, async () => {
  const w = world();
  const saved = { ...process.env };
  try {
    const a = w.clone(join(w.root, "a"));
    // A decoy repository whose head would read as "up to date" for A, and a fake git first on PATH.
    const decoy = join(w.root, "decoy");
    w.git(w.root, "clone", "-q", w.src, decoy);
    writeFileSync(join(decoy, "decoy.md"), "d\n");
    w.git(decoy, "add", "-A");
    w.git(decoy, "commit", "-q", "-m", "decoy");
    const decoyHead = w.head(decoy);
    const bin = join(w.root, "fakebin");
    mkdirSync(bin);
    const marker = join(w.root, "fake-git-ran");
    writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> '${marker}'\nexit 1\n`);
    chmodSync(join(bin, "git"), 0o755);
    const hostile = { PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_PARAMETERS: `'url.${decoy}.insteadOf'='${w.src}'`, HTTPS_PROXY: "http://127.0.0.1:9", XDG_CONFIG_HOME: join(w.root, "xdg") };
    // The commit check: the outer git by absolute path; its environment reaches the hook. The decoy
    // also holds the landed base, so a refusal alone proves nothing: the mirror's head does.
    const landed = w.land("one.md", "1\n");
    assert.ok(refused(w.sh(a, `'${gitBin()}' ${ID.map((x) => `'${x}'`).join(" ")} commit -q --allow-empty -m x`, hostile)));
    assert.equal(w.git(w.mirror(NAME), "rev-parse", "refs/heads/spine-mirror/main"), landed, "the real landed head");
    assert.notEqual(w.git(w.mirror(NAME), "rev-parse", "refs/heads/spine-mirror/main"), decoyHead);
    // recent-state.mjs's own fetch, with its default git, in this process's environment made hostile.
    const again = w.land("two.md", "2\n");
    Object.assign(process.env, hostile, { GIT_DIR: join(w.root, "nowhere") });
    const out = await recentState({ argv: ["--repo", NAME, "--since", "2000-01-01T00:00:00Z"], home: w.home, chats: async () => [] });
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    assert.equal(out.code, 0, out.out);
    assert.equal(w.git(w.mirror(NAME), "rev-parse", "refs/heads/spine-mirror/main"), again, "recent-state fetched the real landing");
    assert.notEqual(w.run(w.mirror(NAME), ["cat-file", "-e", `${decoyHead}^{commit}`]).status, 0, "the decoy's commit never reached the mirror");
    assert.equal(existsSync(marker), false, existsSync(marker) ? readFileSync(marker, "utf8") : "the fake git never ran");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    w.done();
  }
});

// Reviews rev_986ecc6753e0, rev_e288740d750f: the dispatcher's arguments, old and new shapes.
test("the check reads the dispatcher's --home, an older dispatcher's call without it, and says NOT KNOWN for a bad --home, never a silent pass", async () => {
  assert.deepEqual(splitArgs([".git/COMMIT_EDITMSG", "message"]), { home: "", rest: [".git/COMMIT_EDITMSG", "message"], bad: false });
  assert.deepEqual(splitArgs(["--home", "/h", ".git/COMMIT_EDITMSG"]), { home: "/h", rest: [".git/COMMIT_EDITMSG"], bad: false });
  for (const v of [[], [""], ["relative/h"]]) assert.equal(splitArgs(["--home", ...v, ".git/COMMIT_EDITMSG"]).bad, true, JSON.stringify(v));
  const seen = [];
  const deps = { checkoutOfGitDir: (dir) => ({ name: "x", top: dir }), check: async (o) => (seen.push(o), { verdict: "behind", text: "BEHIND" }) };
  // An older dispatcher: message file and source only; measured, with no home given (the password database's).
  const old = await commitCheck({ args: [".git/COMMIT_EDITMSG", "message"], cwd: "/r", deps });
  assert.deepEqual([old.code, seen[0].path, "home" in seen[0]], [COMMIT_REFUSES, "/r/.git", false]);
  const now = await commitCheck({ args: ["--home", "/h", ".git/COMMIT_EDITMSG", "message"], cwd: "/r", deps });
  assert.deepEqual([now.code, seen[1].path, seen[1].home], [COMMIT_REFUSES, "/r/.git", "/h"]);
  for (const args of [["--home"], ["--home", "", ".git/COMMIT_EDITMSG"], ["--home", "h", ".git/COMMIT_EDITMSG"]]) {
    const r = await commitCheck({ args, cwd: "/r", deps });
    assert.equal(r.code, 0, JSON.stringify(args));
    assert.match(r.text, /NOT KNOWN for this commit/, JSON.stringify(args));
  }
  assert.equal(seen.length, 2, "a bad --home measures nothing");
});
