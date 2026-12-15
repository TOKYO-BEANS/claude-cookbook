// Tests for plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs
// (recipes/spine-roundtrip.md): pure parsers/planners and real git round-trip scenarios.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_REFUSED,
  baseBranchName,
  evaluateStaleWorktree,
  isT3WorktreePath,
  main,
  parseWorktreeList,
  pickHopBranch,
  prepareReturn,
  prune,
  reclaim,
  validateBranchName,
} from "../plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs";

const SCRIPT = fileURLToPath(new URL("../plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs", import.meta.url));

function runGit(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr || r.stdout}`);
  }
  return r.stdout.trim();
}

let templateFixture = null;
function ensureTemplateFixture() {
  if (templateFixture) return templateFixture;
  const root = mkdtempSync(join(tmpdir(), "worktree-rt-template-"));
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  const bare = join(root, "origin.git");
  const mainRepo = join(root, "repo");
  mkdirSync(bare, { recursive: true });
  mkdirSync(mainRepo, { recursive: true });
  runGit(bare, ["init", "--bare", "-b", "main"]);
  runGit(mainRepo, ["init", "-b", "main"]);
  runGit(mainRepo, ["config", "user.name", "Test Agent"]);
  runGit(mainRepo, ["config", "user.email", "agent@example.test"]);
  writeFileSync(join(mainRepo, "README.md"), "base\n");
  runGit(mainRepo, ["add", "README.md"]);
  runGit(mainRepo, ["commit", "-m", "initial"]);
  runGit(mainRepo, ["remote", "add", "origin", bare]);
  runGit(mainRepo, ["push", "-u", "origin", "main"]);
  runGit(mainRepo, ["remote", "set-head", "origin", "main"]);
  templateFixture = { bare, mainRepo };
  return templateFixture;
}

function makeFixtureRepo(t) {
  const tmpl = ensureTemplateFixture();
  const root = mkdtempSync(join(tmpdir(), "worktree-rt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bare = join(root, "origin.git");
  const mainRepo = join(root, "repo");
  const t3Root = join(root, ".t3", "worktrees", "demo");
  cpSync(tmpl.bare, bare, { recursive: true });
  cpSync(tmpl.mainRepo, mainRepo, { recursive: true });
  mkdirSync(t3Root, { recursive: true });
  runGit(mainRepo, ["remote", "set-url", "origin", bare]);

  return { root, bare, mainRepo, t3Root };
}

function commitFile(dir, name, content, msg) {
  writeFileSync(join(dir, name), content);
  runGit(dir, ["add", name]);
  runGit(dir, ["commit", "-m", msg]);
  return runGit(dir, ["rev-parse", "HEAD"]);
}

test("pure helpers: porcelain parser, branch naming, T3 path detection, safety evaluation", () => {
  const parsed = parseWorktreeList([
    "worktree /home/agent/work/demo",
    "HEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "branch refs/heads/main",
    "",
    "worktree /home/agent/.t3/worktrees/demo/feat-1",
    "HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "branch refs/heads/feat/one",
    "locked reason here",
    "",
    "worktree /home/agent/.t3/worktrees/demo/gone",
    "HEAD cccccccccccccccccccccccccccccccccccccccc",
    "detached",
    "prunable gitdir file points to non-existent location",
    "",
  ].join("\n"));
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].branch, "main");
  assert.equal(parsed[1].branch, "feat/one");
  assert.equal(parsed[1].locked, true);
  assert.equal(parsed[1].lockedReason, "reason here");
  assert.equal(parsed[2].detached, true);
  assert.equal(parsed[2].prunable, true);

  assert.equal(baseBranchName("feat/foo"), "feat/foo");
  assert.equal(baseBranchName("feat/foo-rt-1"), "feat/foo");
  assert.equal(baseBranchName("feat/foo-rt-12"), "feat/foo");
  assert.equal(baseBranchName("feat/foo-rt-1-rt-2"), "feat/foo");
  assert.equal(pickHopBranch("feat/foo", ["refs/heads/feat/foo", "refs/heads/feat/foo-rt-1", "refs/remotes/origin/feat/foo-rt-2"]), "feat/foo-rt-3");
  assert.equal(pickHopBranch("feat/foo-rt-1", ["refs/heads/feat/foo-rt-1"]), "feat/foo-rt-2");

  assert.equal(isT3WorktreePath("/home/agent/.t3/worktrees/demo/slug"), true);
  assert.equal(isT3WorktreePath("C:\\Users\\user\\.t3\\worktrees\\demo\\slug"), true);
  assert.equal(isT3WorktreePath("/home/agent/work/demo"), false);

  assert.equal(validateBranchName("feat/clean-branch_1"), true);
  for (const bad of ["", "-leading", "a..b", "a b", "feat.lock", "a@{1}", "feat/"]) {
    assert.equal(validateBranchName(bad), false, bad);
  }

  const safeCheck = evaluateStaleWorktree({
    wt: { path: "/tmp/x/.t3/worktrees/demo/old", head: "a".repeat(40), branch: "feat/x", locked: false, bare: false, prunable: false },
    mainPath: "/tmp/x/repo",
    currentPath: "/tmp/x/.t3/worktrees/demo/new",
    exists: true,
    statusText: "",
    isAncestor: true,
    inProgressOps: [],
    allowOutsideT3: false,
  });
  assert.equal(safeCheck.safe, true);
  assert.deepEqual(safeCheck.reasons, []);
});

test("full spine -> laptop -> spine round-trip: prepare-return preserves edits, reclaim removes clean stale worktree and restores branch", (t) => {
  const { mainRepo, t3Root } = makeFixtureRepo(t);
  const origWt = join(t3Root, "orig-spine");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/demo", origWt, "main"]);
  commitFile(origWt, "a.txt", "from spine\n", "spine commit");
  runGit(origWt, ["push", "-u", "origin", "feat/demo"]);

  // Simulate laptop transfer onto feat/demo, adding a commit + staged and unstaged edits.
  const laptopWt = join(t3Root, "laptop-copy");
  runGit(mainRepo, ["worktree", "add", "--detach", laptopWt, "feat/demo"]);
  runGit(laptopWt, ["switch", "-c", "laptop-temp"]);
  commitFile(laptopWt, "b.txt", "from laptop\n", "laptop commit");
  writeFileSync(join(laptopWt, "staged.txt"), "staged edit\n");
  runGit(laptopWt, ["add", "staged.txt"]);
  writeFileSync(join(laptopWt, "unstaged.txt"), "unstaged edit\n");

  // Dry-run does not switch branch.
  const dry = prepareReturn({ repo: laptopWt, dryRun: true });
  assert.equal(dry.exitCode, EXIT_OK);
  assert.equal(dry.hopBranch, "laptop-temp-rt-1");
  assert.equal(runGit(laptopWt, ["symbolic-ref", "--short", "HEAD"]), "laptop-temp");

  // Real prepare-return switches to hop branch while keeping staged + unstaged edits.
  const prep = prepareReturn({ repo: laptopWt, branch: "feat/demo-rt-1" });
  assert.equal(prep.exitCode, EXIT_OK);
  assert.equal(prep.hopBranch, "feat/demo-rt-1");
  assert.equal(runGit(laptopWt, ["symbolic-ref", "--short", "HEAD"]), "feat/demo-rt-1");
  assert.equal(readFileSync(join(laptopWt, "staged.txt"), "utf8"), "staged edit\n");
  assert.equal(readFileSync(join(laptopWt, "unstaged.txt"), "utf8"), "unstaged edit\n");

  // Simulate returned worktree on spine on feat/demo-rt-1 (cleanly created without collision!).
  // Remove laptop simulation first or put returned worktree on a second hop branch (like separate host).
  runGit(laptopWt, ["switch", "--detach"]);
  const returnedWt = join(t3Root, "returned-spine");
  runGit(mainRepo, ["worktree", "add", returnedWt, "feat/demo-rt-1"]);
  // Carry an uncommitted edit into the returned worktree to prove reclaim keeps it intact.
  writeFileSync(join(returnedWt, "wip.txt"), "kept across reclaim\n");

  // Dry-run reclaim reports stale worktree without removing it.
  const dryRec = reclaim({ repo: returnedWt, branch: "feat/demo", dryRun: true });
  assert.equal(dryRec.ok, true);
  assert.equal(dryRec.removedWorktree, origWt);
  assert.equal(existsSync(origWt), true);

  // Real reclaim removes stale clean origWt, moves feat/demo to HEAD, switches to feat/demo, deletes hop branch.
  const rec = reclaim({ repo: returnedWt });
  assert.equal(rec.ok, true);
  assert.equal(rec.exitCode, EXIT_OK);
  assert.equal(rec.branch, "feat/demo");
  assert.equal(rec.removedWorktree, origWt);
  assert.equal(rec.deletedHopBranch, "feat/demo-rt-1");
  assert.equal(existsSync(origWt), false, "stale clean spine worktree removed");
  assert.equal(runGit(returnedWt, ["symbolic-ref", "--short", "HEAD"]), "feat/demo");
  assert.equal(readFileSync(join(returnedWt, "wip.txt"), "utf8"), "kept across reclaim\n");
  assert.equal(readFileSync(join(returnedWt, "b.txt"), "utf8"), "from laptop\n");
  // Upstream tracking restored.
  assert.equal(runGit(returnedWt, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]), "origin/feat/demo");
  // Idempotent on second run.
  const again = reclaim({ repo: returnedWt, branch: "feat/demo" });
  assert.equal(again.ok, true);
  assert.equal(again.alreadyReclaimed, true);
});

test("reclaim refuses when stale worktree is dirty (tracked or untracked), unmerged, locked, in-progress, or outside .t3/worktrees", (t) => {
  const { mainRepo, t3Root, root } = makeFixtureRepo(t);
  const origWt = join(t3Root, "orig");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/safe", origWt, "main"]);
  commitFile(origWt, "base.txt", "v1\n", "base commit");

  const retWt = join(t3Root, "returned");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/safe-rt-1", retWt, "feat/safe"]);
  commitFile(retWt, "more.txt", "v2\n", "newer commit");

  // 1. Untracked file in stale worktree -> refused.
  writeFileSync(join(origWt, "stray.txt"), "unsaved\n");
  let res = reclaim({ repo: retWt, branch: "feat/safe" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /dirty working tree/);
  assert.equal(existsSync(origWt), true);
  rmSync(join(origWt, "stray.txt"));

  // 2. Modified tracked file in stale worktree -> refused.
  writeFileSync(join(origWt, "base.txt"), "edited\n");
  res = reclaim({ repo: retWt, branch: "feat/safe" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /dirty working tree/);
  runGit(origWt, ["checkout", "--", "base.txt"]);

  // 3. Locked stale worktree -> refused.
  runGit(mainRepo, ["worktree", "lock", "--reason", "busy", origWt]);
  res = reclaim({ repo: retWt, branch: "feat/safe" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /locked \(busy\)/);
  runGit(mainRepo, ["worktree", "unlock", origWt]);

  // 4. In-progress merge marker in stale worktree gitdir -> refused.
  const origGitDir = runGit(origWt, ["rev-parse", "--git-dir"]);
  writeFileSync(join(origGitDir, "MERGE_HEAD"), `${"a".repeat(40)}\n`);
  res = reclaim({ repo: retWt, branch: "feat/safe" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /in-progress git operation \(MERGE_HEAD\)/);
  rmSync(join(origGitDir, "MERGE_HEAD"));

  // 5. Unmerged commit in stale worktree -> refused.
  commitFile(origWt, "diverged.txt", "only in stale\n", "unmerged commit");
  res = reclaim({ repo: retWt, branch: "feat/safe" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /not an ancestor/);
  assert.equal(existsSync(origWt), true);

  // 6. Worktree outside .t3/worktrees -> refused by default, allowed with --allow-outside-t3.
  const outsideWt = join(root, "manual-wt");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/manual", outsideWt, "main"]);
  const retManual = join(t3Root, "ret-manual");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/manual-rt-1", retManual, "feat/manual"]);
  res = reclaim({ repo: retManual, branch: "feat/manual" });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, EXIT_REFUSED);
  assert.match(res.reasons.join("; "), /outside \.t3\/worktrees/);
  assert.equal(existsSync(outsideWt), true);

  const forcedPath = reclaim({ repo: retManual, branch: "feat/manual", allowOutsideT3: true });
  assert.equal(forcedPath.ok, true);
  assert.equal(existsSync(outsideWt), false);

  // 7. Symlink inside .t3/worktrees pointing outside -> refused by default (resolves realpath).
  const realOutside = join(root, "real-outside-wt");
  const symlinkInside = join(t3Root, "symlink-escape");
  mkdirSync(realOutside, { recursive: true });
  symlinkSync(realOutside, symlinkInside);
  const symCheck = evaluateStaleWorktree({
    wt: { path: symlinkInside, head: "a".repeat(40), branch: "feat/sym", locked: false, bare: false, prunable: false },
    mainPath: mainRepo,
    currentPath: retManual,
    exists: true,
    statusText: "",
    isAncestor: true,
    inProgressOps: [],
    allowOutsideT3: false,
  });
  assert.equal(symCheck.safe, false);
  assert.match(symCheck.reasons.join("; "), /outside \.t3\/worktrees/);
});

test("prepare-return refuses default branch and detached HEAD", (t) => {
  const { mainRepo, t3Root } = makeFixtureRepo(t);
  assert.throws(() => prepareReturn({ repo: mainRepo }), /on default branch "main"/);

  const detWt = join(t3Root, "detached");
  runGit(mainRepo, ["worktree", "add", "--detach", detWt, "main"]);
  assert.throws(() => prepareReturn({ repo: detWt }), /detached HEAD/);
});

test("prune removes only clean merged .t3/worktrees worktrees and keeps dirty, unmerged, locked, outside, and current", (t) => {
  const { mainRepo, t3Root, root } = makeFixtureRepo(t);
  const mergedClean = join(t3Root, "merged-clean");
  const mergedDirty = join(t3Root, "merged-dirty");
  const unmerged = join(t3Root, "unmerged");
  const outside = join(root, "outside-clean");
  const current = join(t3Root, "current-wt");

  runGit(mainRepo, ["worktree", "add", "-b", "done/1", mergedClean, "main"]);
  runGit(mainRepo, ["worktree", "add", "-b", "done/2", mergedDirty, "main"]);
  writeFileSync(join(mergedDirty, "untracked.txt"), "keep me\n");
  runGit(mainRepo, ["worktree", "add", "-b", "wip/1", unmerged, "main"]);
  commitFile(unmerged, "wip.txt", "unmerged\n", "wip");
  runGit(mainRepo, ["worktree", "add", "-b", "done/out", outside, "main"]);
  runGit(mainRepo, ["worktree", "add", "-b", "done/cur", current, "main"]);

  // Default 24h min-age keeps freshly created clean worktrees (protects active sibling chats at origin/main).
  const freshDry = prune({ repo: current, dryRun: true });
  assert.equal(freshDry.removed.length, 0);
  assert.ok(freshDry.kept.some((k) => k.path === mergedClean && k.reasons.some((r) => /recently active/.test(r))));

  // With default 24h min-age and an aged clock (+25h), worktreeAgeMs proves an old clean merged worktree is removed
  // while one touched < 24h before `now` stays protected.
  const recentWt = join(t3Root, "merged-recent");
  runGit(mainRepo, ["worktree", "add", "-b", "done/recent", recentWt, "main"]);
  const futureNow = Date.now() + 25 * 3_600_000;
  const recentTouchMs = futureNow - 2 * 3_600_000; // only 2h old relative to futureNow
  const agedDry = prune({
    repo: current,
    dryRun: true,
    now: futureNow,
    stat: (p) => (p.startsWith(recentWt) ? { mtimeMs: recentTouchMs } : statSync(p)),
  });
  assert.equal(agedDry.removed.length, 1);
  assert.equal(agedDry.removed[0].path, mergedClean);
  assert.ok(agedDry.kept.some((k) => k.path === recentWt && k.reasons.some((r) => /recently active/.test(r))));

  // Real default-min-age prune at futureNow removes mergedClean (aged >= 24h) and keeps recentWt (< 24h).
  const agedRun = prune({
    repo: current,
    now: futureNow,
    stat: (p) => (p.startsWith(recentWt) ? { mtimeMs: recentTouchMs } : statSync(p)),
  });
  assert.equal(agedRun.removed.length, 1);
  assert.equal(agedRun.removed[0].path, mergedClean);
  assert.equal(existsSync(mergedClean), false);
  assert.equal(existsSync(recentWt), true);
  assert.equal(existsSync(mergedDirty), true);
  assert.equal(existsSync(unmerged), true);
  assert.equal(existsSync(outside), true);
  assert.equal(existsSync(current), true);

  // Explicit minAgeHours: 0 also removes the remaining clean merged worktree.
  const zeroRun = prune({ repo: current, minAgeHours: 0 });
  assert.equal(zeroRun.removed.length, 1);
  assert.equal(zeroRun.removed[0].path, recentWt);
  assert.equal(existsSync(recentWt), false);
});

test("prune prefers origin/spine-mirror/main when present and ahead of origin/main", (t) => {
  const { mainRepo, t3Root } = makeFixtureRepo(t);
  const current = join(t3Root, "current-spine");
  const landed = join(t3Root, "landed-on-spine");
  runGit(mainRepo, ["worktree", "add", "-b", "spine/cur", current, "main"]);
  runGit(mainRepo, ["worktree", "add", "-b", "spine/landed", landed, "main"]);
  const sha = commitFile(landed, "spine-only.txt", "landed via spine\n", "spine landing");
  // Simulate origin/spine-mirror/main ahead of origin/main while origin/main stays behind.
  runGit(mainRepo, ["update-ref", "refs/remotes/origin/spine-mirror/main", sha]);
  const res = prune({ repo: current, minAgeHours: 0, dryRun: true });
  assert.equal(res.target, "origin/spine-mirror/main");
  assert.equal(res.removed.length, 1);
  assert.equal(res.removed[0].path, landed);
});

test("CLI exit codes and JSON output work end-to-end via node", (t) => {
  const { mainRepo, t3Root } = makeFixtureRepo(t);
  const wt = join(t3Root, "cli-test");
  runGit(mainRepo, ["worktree", "add", "-b", "feat/cli", wt, "main"]);

  const bad = spawnSync(process.execPath, [SCRIPT, "unknown"], { encoding: "utf8" });
  assert.equal(bad.status, EXIT_ERROR);

  const prep = spawnSync(process.execPath, [SCRIPT, "prepare-return", "--repo", wt, "--json"], { encoding: "utf8" });
  assert.equal(prep.status, EXIT_OK);
  const data = JSON.parse(prep.stdout);
  assert.equal(data.originBranch, "feat/cli");
  assert.equal(data.hopBranch, "feat/cli-rt-1");
  assert.equal(
    data.reclaimCommand,
    'node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs" reclaim --branch feat/cli --hop feat/cli-rt-1'
  );

  const out = [];
  const err = [];
  assert.equal(main(["prune", "--repo", wt, "--dry-run"], { out: (s) => out.push(s), err: (s) => err.push(s) }), EXIT_OK);
  assert.match(out.join("\n"), /Would remove 0 stale worktree/);
  assert.equal(main(["prune", "--repo", wt, "--min-age-hours", ""], { out: (s) => out.push(s), err: (s) => err.push(s) }), EXIT_ERROR);
  assert.equal(main(["prune", "--unknown-flag"], { out: (s) => out.push(s), err: (s) => err.push(s) }), EXIT_ERROR);
  assert.equal(err.length, 2);
});
