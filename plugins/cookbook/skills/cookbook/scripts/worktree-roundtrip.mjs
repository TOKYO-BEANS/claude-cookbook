#!/usr/bin/env node
// Safe spine <-> laptop T3 Code worktree round-trip helper (recipes/spine-roundtrip.md).
// Avoids Git "branch already used by worktree" collisions on t3_thread_handoff round-trips
// and safely removes stale handoff worktrees only when clean and merged/ancestor of HEAD.
//   node worktree-roundtrip.mjs prepare-return [--branch <hop>] [--repo <dir>] [--dry-run] [--json]
//   node worktree-roundtrip.mjs reclaim [--branch <orig>] [--hop <hop>] [--repo <dir>] [--allow-outside-t3] [--dry-run] [--json]
//   node worktree-roundtrip.mjs prune [--target <ref>] [--min-age-hours <h>] [--repo <dir>] [--allow-outside-t3] [--dry-run] [--json]
// Exit codes: 0 success/no-op, 1 usage or git error, 2 safety refusal (dirty/unmerged/locked/outside .t3).
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { branchLines, checkoutAt, measure } from "./freshness.mjs";
import { parseArgs } from "node:util";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_REFUSED = 2;
export const DEFAULT_PRUNE_MIN_AGE_HOURS = 24;
export const PORTABLE_SCRIPT_PATH = "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs";

export const IN_PROGRESS_MARKERS = Object.freeze([
  "MERGE_HEAD",
  "REBASE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
  "rebase-merge",
  "rebase-apply",
]);

const HOP_SUFFIX = /(?:-rt-\d+)+$/;
const UNSAFE_BRANCH_CHARS = /[\x00-\x1f\x7f ~^:?*[\]\\]/;
const SAFE_SHELL_TOKEN = /^[A-Za-z0-9._/@:+-]+$/;

function shArg(value) {
  const s = String(value);
  return SAFE_SHELL_TOKEN.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

export function normalizePath(p) {
  const s = String(p ?? "").replace(/\\/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

export function resolveRealPath(p) {
  const abs = resolve(String(p ?? ""));
  try {
    return normalizePath(realpathSync(abs));
  } catch {
    return normalizePath(abs);
  }
}

export function isT3WorktreePath(p) {
  const norm = normalizePath(p);
  return /(?:^|\/)\.t3\/worktrees\/[^/]+/.test(norm);
}

export function validateBranchName(name) {
  const s = String(name ?? "");
  if (!s || s.length > 200) return false;
  if (s.startsWith("-") || s.startsWith("/") || s.endsWith("/") || s.endsWith(".")) return false;
  if (s.includes("..") || s.includes("//") || s.includes("@{") || s.includes("/.") || s.endsWith(".lock")) return false;
  if (UNSAFE_BRANCH_CHARS.test(s)) return false;
  return true;
}

export function baseBranchName(branch) {
  const s = String(branch ?? "");
  const stripped = s.replace(HOP_SUFFIX, "");
  return stripped || s;
}

export function pickHopBranch(branch, existingRefs = []) {
  const base = baseBranchName(branch);
  const taken = new Set();
  for (const ref of existingRefs) {
    const r = String(ref ?? "");
    taken.add(r);
    if (r.startsWith("refs/heads/")) taken.add(r.slice("refs/heads/".length));
    if (r.startsWith("refs/remotes/origin/")) taken.add(r.slice("refs/remotes/origin/".length));
  }
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${base}-rt-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`could not find unused round-trip branch name for ${base}`);
}

export function parseWorktreeList(text) {
  const blocks = String(text ?? "").replace(/\r\n/g, "\n").trim().split(/\n\n+/);
  const out = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    const wt = {
      path: "",
      head: "",
      branch: "",
      detached: false,
      bare: false,
      locked: false,
      lockedReason: "",
      prunable: false,
      prunableReason: "",
    };
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) wt.path = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) wt.head = line.slice("HEAD ".length).trim();
      else if (line.startsWith("branch ")) {
        const ref = line.slice("branch ".length).trim();
        wt.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
      } else if (line === "detached") wt.detached = true;
      else if (line === "bare") wt.bare = true;
      else if (line === "locked" || line.startsWith("locked ")) {
        wt.locked = true;
        wt.lockedReason = line.slice("locked".length).trim();
      } else if (line === "prunable" || line.startsWith("prunable ")) {
        wt.prunable = true;
        wt.prunableReason = line.slice("prunable".length).trim();
      }
    }
    if (wt.path) out.push(wt);
  }
  return out;
}

export function evaluateStaleWorktree({
  wt,
  mainPath,
  currentPath,
  exists = true,
  statusText = "",
  isAncestor = false,
  inProgressOps = [],
  allowOutsideT3 = false,
  ageMs = Infinity,
  minAgeMs = 0,
}) {
  const reasons = [];
  const wtReal = resolveRealPath(wt.path);
  const mainReal = resolveRealPath(mainPath);
  const curReal = resolveRealPath(currentPath);

  if (wtReal === mainReal) reasons.push("main worktree (never removed)");
  if (wtReal === curReal) reasons.push("current worktree (never removed)");
  if (wt.bare) reasons.push("bare worktree");
  if (wt.locked) reasons.push(wt.lockedReason ? `locked (${wt.lockedReason})` : "locked worktree");
  if (wt.prunable || !exists) reasons.push("directory missing/prunable (run git worktree prune if expected)");
  if (!allowOutsideT3 && (!isT3WorktreePath(wt.path) || !isT3WorktreePath(wtReal))) reasons.push("outside .t3/worktrees (pass --allow-outside-t3 only after checking)");
  if (inProgressOps.length) reasons.push(`in-progress git operation (${inProgressOps.join(", ")})`);
  const dirtyLines = String(statusText ?? "").split(/\r?\n/).filter((l) => l.length > 0);
  if (dirtyLines.length) reasons.push(`dirty working tree (${dirtyLines.length} path${dirtyLines.length === 1 ? "" : "s"})`);
  if (!isAncestor) reasons.push(`HEAD (${(wt.head || "unknown").slice(0, 12)}) is not an ancestor of target`);
  if (minAgeMs > 0 && (!Number.isFinite(ageMs) || ageMs < minAgeMs)) {
    const hrs = Math.round((minAgeMs / 3_600_000) * 10) / 10;
    const curHrs = Number.isFinite(ageMs) ? Math.max(0, Math.round((ageMs / 3_600_000) * 10) / 10) : "unknown";
    reasons.push(`recently active (${curHrs}h old, under --min-age-hours ${hrs})`);
  }

  return { safe: reasons.length === 0, reasons };
}

function defaultGit(cwd, args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return {
    code: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function mustGit(git, cwd, args, label) {
  const r = git(cwd, args);
  if (r.code !== 0) {
    const detail = (r.stderr || r.stdout || `exit ${r.code}`).trim();
    throw new Error(`${label}: ${detail}`);
  }
  return r.stdout;
}

function detectDefaultBranch(git, cwd) {
  const sym = git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (sym.code === 0) {
    const raw = sym.stdout.trim();
    if (raw.startsWith("origin/")) return raw.slice("origin/".length);
    if (raw) return raw;
  }
  for (const name of ["main", "master"]) {
    if (git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]).code === 0) return name;
  }
  return "";
}

function listInProgressOps(git, wtPath, exists = existsSync) {
  const gd = git(wtPath, ["rev-parse", "--git-dir"]);
  if (gd.code !== 0) return ["unreadable git-dir"];
  const raw = gd.stdout.trim();
  const gitDir = isAbsolute(raw) ? raw : resolve(wtPath, raw);
  return IN_PROGRESS_MARKERS.filter((m) => exists(join(gitDir, m)));
}

function worktreeAgeMs(git, wtPath, now = Date.now(), stat = statSync) {
  let latest = -Infinity;
  const touch = (p) => {
    try {
      const m = stat(p).mtimeMs;
      if (Number.isFinite(m) && m > latest) latest = m;
    } catch {
      // ignore missing path
    }
  };
  touch(wtPath);
  touch(join(wtPath, ".git"));
  const gd = git(wtPath, ["rev-parse", "--git-dir"]);
  if (gd.code === 0 && gd.stdout.trim()) {
    const raw = gd.stdout.trim();
    const gitDir = isAbsolute(raw) ? raw : resolve(wtPath, raw);
    touch(gitDir);
    touch(join(gitDir, "HEAD"));
    touch(join(gitDir, "index"));
  }
  return Number.isFinite(latest) ? Math.max(0, now - latest) : NaN;
}

function inspectWorktree(git, wt, { mainPath, currentPath, targetHead, allowOutsideT3, minAgeMs = 0, now = Date.now(), exists = existsSync, stat = statSync }) {
  const dirExists = exists(wt.path);
  let statusText = "";
  let inProgressOps = [];
  let ageMs = Infinity;
  if (dirExists && !wt.bare && !wt.prunable) {
    if (minAgeMs > 0) ageMs = worktreeAgeMs(git, wt.path, now, stat);
    inProgressOps = listInProgressOps(git, wt.path, exists);
    const st = git(wt.path, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]);
    statusText = st.code === 0 ? st.stdout : "?? unreadable-status\n";
  }
  const isAncestor = Boolean(
    wt.head &&
    targetHead &&
    git(currentPath, ["merge-base", "--is-ancestor", wt.head, targetHead]).code === 0
  );
  return evaluateStaleWorktree({
    wt,
    mainPath,
    currentPath,
    exists: dirExists,
    statusText,
    isAncestor,
    inProgressOps,
    allowOutsideT3,
    ageMs,
    minAgeMs,
  });
}

export function prepareReturn({ repo = ".", branch = "", dryRun = false, scriptPath = PORTABLE_SCRIPT_PATH, git = defaultGit } = {}) {
  const top = mustGit(git, repo, ["rev-parse", "--show-toplevel"], "not a git repository").trim();
  const sym = git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (sym.code !== 0 || !sym.stdout.trim()) {
    throw new Error("cannot prepare-return from detached HEAD; switch to a named branch first");
  }
  const currentBranch = sym.stdout.trim();
  const defaultBranch = detectDefaultBranch(git, top);
  if (defaultBranch && currentBranch === defaultBranch) {
    throw new Error(`on default branch "${currentBranch}"; no worktree branch hop needed`);
  }
  const originBranch = baseBranchName(currentBranch);
  const refsRaw = mustGit(git, top, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"], "list refs");
  const existingRefs = refsRaw.split(/\r?\n/).filter(Boolean);

  let hopBranch;
  if (branch) {
    if (!validateBranchName(branch) || git(top, ["check-ref-format", "--branch", branch]).code !== 0) {
      throw new Error(`invalid hop branch name: ${branch}`);
    }
    if (git(top, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).code === 0) {
      throw new Error(`hop branch "${branch}" already exists locally`);
    }
    hopBranch = branch;
  } else {
    hopBranch = pickHopBranch(originBranch, existingRefs);
  }

  if (!dryRun) {
    mustGit(git, top, ["switch", "-c", hopBranch], `switch to ${hopBranch}`);
  }
  const head = mustGit(git, top, ["rev-parse", "--short", "HEAD"], "read HEAD").trim();
  const scriptRef = scriptPath === PORTABLE_SCRIPT_PATH ? `"${PORTABLE_SCRIPT_PATH}"` : shArg(scriptPath);
  const reclaimCommand = `node ${scriptRef} reclaim --branch ${shArg(originBranch)} --hop ${shArg(hopBranch)}`;
  return {
    ok: true,
    exitCode: EXIT_OK,
    dryRun,
    repo: top,
    head,
    previousBranch: currentBranch,
    originBranch,
    hopBranch,
    reclaimCommand,
  };
}

export function reclaim({ repo = ".", branch = "", hop = "", allowOutsideT3 = false, dryRun = false, git = defaultGit, exists = existsSync } = {}) {
  const top = mustGit(git, repo, ["rev-parse", "--show-toplevel"], "not a git repository").trim();
  const currentPath = resolveRealPath(top);
  const sym = git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (sym.code !== 0 || !sym.stdout.trim()) {
    throw new Error("cannot reclaim from detached HEAD; switch to the hop branch first");
  }
  const currentBranch = sym.stdout.trim();
  const currentHead = mustGit(git, top, ["rev-parse", "HEAD"], "read HEAD").trim();

  const targetBranch = branch || (HOP_SUFFIX.test(currentBranch) ? baseBranchName(currentBranch) : "");
  if (!targetBranch) {
    throw new Error("pass --branch <original-branch> (current branch does not end in -rt-<n>)");
  }
  if (!validateBranchName(targetBranch) || git(top, ["check-ref-format", "--branch", targetBranch]).code !== 0) {
    throw new Error(`invalid branch name: ${targetBranch}`);
  }
  const hopBranch = hop || (currentBranch !== targetBranch ? currentBranch : "");
  if (hopBranch && (!validateBranchName(hopBranch) || git(top, ["check-ref-format", "--branch", hopBranch]).code !== 0)) {
    throw new Error(`invalid hop branch name: ${hopBranch}`);
  }

  const worktrees = parseWorktreeList(mustGit(git, top, ["worktree", "list", "--porcelain"], "list worktrees"));
  if (!worktrees.length) throw new Error("git worktree list returned no entries");
  const mainPath = resolveRealPath(worktrees[0].path);

  const stale = worktrees.find((wt) => wt.branch === targetBranch && resolveRealPath(wt.path) !== currentPath) || null;
  if (!stale && currentBranch === targetBranch) {
    return {
      ok: true,
      exitCode: EXIT_OK,
      dryRun,
      alreadyReclaimed: true,
      branch: targetBranch,
      removedWorktree: null,
      deletedHopBranch: null,
    };
  }

  if (stale) {
    const check = inspectWorktree(git, stale, { mainPath, currentPath, targetHead: currentHead, allowOutsideT3, exists });
    if (!check.safe) {
      return {
        ok: false,
        exitCode: EXIT_REFUSED,
        dryRun,
        branch: targetBranch,
        refusedWorktree: stale.path,
        reasons: check.reasons,
      };
    }
  }

  // Verify moving refs/heads/<targetBranch> to HEAD never drops commits.
  const hasTargetRef = git(top, ["show-ref", "--verify", "--quiet", `refs/heads/${targetBranch}`]).code === 0;
  if (hasTargetRef) {
    const anc = git(top, ["merge-base", "--is-ancestor", `refs/heads/${targetBranch}`, currentHead]);
    if (anc.code !== 0) {
      return {
        ok: false,
        exitCode: EXIT_REFUSED,
        dryRun,
        branch: targetBranch,
        refusedWorktree: stale?.path ?? null,
        reasons: [`local branch "${targetBranch}" has commits not in current HEAD`],
      };
    }
  }

  let removedWorktree = null;
  let deletedHopBranch = null;
  if (!dryRun) {
    if (stale) {
      mustGit(git, top, ["worktree", "remove", "--", stale.path], `remove stale worktree ${stale.path}`);
      removedWorktree = stale.path;
    }
    if (currentBranch !== targetBranch) {
      mustGit(git, top, ["branch", "-f", "--", targetBranch, "HEAD"], `update branch ${targetBranch}`);
      mustGit(git, top, ["switch", "--", targetBranch], `switch to ${targetBranch}`);
    }
    const hasRemote = git(top, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${targetBranch}`]).code === 0;
    if (hasRemote) {
      git(top, ["branch", `--set-upstream-to=origin/${targetBranch}`, "--", targetBranch]);
    }
    if (hopBranch && hopBranch !== targetBranch && git(top, ["show-ref", "--verify", "--quiet", `refs/heads/${hopBranch}`]).code === 0) {
      mustGit(git, top, ["branch", "-d", "--", hopBranch], `delete hop branch ${hopBranch}`);
      deletedHopBranch = hopBranch;
    }
  } else {
    removedWorktree = stale?.path ?? null;
    deletedHopBranch = hopBranch && hopBranch !== targetBranch ? hopBranch : null;
  }

  return {
    ok: true,
    exitCode: EXIT_OK,
    dryRun,
    alreadyReclaimed: false,
    branch: targetBranch,
    removedWorktree,
    deletedHopBranch,
  };
}

function resolvePruneTarget(git, top, target) {
  if (target) {
    const r = git(top, ["rev-parse", "--verify", `${target}^{commit}`]);
    if (r.code !== 0) throw new Error(`target ref "${target}" does not resolve to a commit`);
    return { ref: target, head: r.stdout.trim() };
  }
  let fallback = null;
  for (const candidate of ["origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master"]) {
    const r = git(top, ["rev-parse", "--verify", `${candidate}^{commit}`]);
    if (r.code === 0) {
      fallback = { ref: candidate, head: r.stdout.trim() };
      break;
    }
  }
  const mirror = git(top, ["rev-parse", "--verify", "refs/remotes/origin/spine-mirror/main^{commit}"]);
  if (mirror.code === 0) {
    const mirrorHead = mirror.stdout.trim();
    if (!fallback || mirrorHead === fallback.head || git(top, ["merge-base", "--is-ancestor", mirrorHead, fallback.head]).code !== 0) {
      return { ref: "origin/spine-mirror/main", head: mirrorHead };
    }
  }
  if (fallback) return fallback;
  throw new Error("could not resolve origin/spine-mirror/main or origin/HEAD; pass --target <ref>");
}

export function prune({
  repo = ".",
  target = "",
  minAgeHours = DEFAULT_PRUNE_MIN_AGE_HOURS,
  allowOutsideT3 = false,
  dryRun = false,
  now = Date.now(),
  git = defaultGit,
  exists = existsSync,
  stat = statSync,
} = {}) {
  if (!Number.isFinite(minAgeHours) || minAgeHours < 0) {
    throw new Error(`--min-age-hours must be a non-negative number (got ${minAgeHours})`);
  }
  const minAgeMs = minAgeHours * 3_600_000;
  const top = mustGit(git, repo, ["rev-parse", "--show-toplevel"], "not a git repository").trim();
  const currentPath = resolveRealPath(top);
  const resolved = resolvePruneTarget(git, top, target);
  const worktrees = parseWorktreeList(mustGit(git, top, ["worktree", "list", "--porcelain"], "list worktrees"));
  if (!worktrees.length) throw new Error("git worktree list returned no entries");
  const mainPath = resolveRealPath(worktrees[0].path);

  const removed = [];
  const kept = [];
  for (const wt of worktrees.slice(1)) {
    const check = inspectWorktree(git, wt, {
      mainPath,
      currentPath,
      targetHead: resolved.head,
      allowOutsideT3,
      minAgeMs,
      now,
      exists,
      stat,
    });
    if (!check.safe) {
      kept.push({ path: wt.path, branch: wt.branch || "(detached)", reasons: check.reasons });
      continue;
    }
    if (!dryRun) {
      mustGit(git, top, ["worktree", "remove", "--", wt.path], `remove worktree ${wt.path}`);
    }
    removed.push({ path: wt.path, branch: wt.branch || "(detached)", head: wt.head.slice(0, 12) });
  }

  return {
    ok: true,
    exitCode: EXIT_OK,
    dryRun,
    target: resolved.ref,
    targetHead: resolved.head.slice(0, 12),
    removed,
    kept,
  };
}

function formatText(cmd, res) {
  if (cmd === "prepare-return") {
    const verb = res.dryRun ? "Would switch" : "Switched";
    return [
      `${verb} ${res.previousBranch} -> ${res.hopBranch} at ${res.head} (keeps uncommitted edits; avoids branch collision on return).`,
      `Include in t3_thread_handoff continuationPrompt:`,
      `  ${res.reclaimCommand}`,
    ].join("\n");
  }
  if (cmd === "reclaim") {
    if (!res.ok) {
      return [
        `Refused to reclaim branch "${res.branch}"${res.refusedWorktree ? ` (stale worktree ${res.refusedWorktree})` : ""}:`,
        ...res.reasons.map((r) => `- ${r}`),
        "Inspect manually before removing or switching; never force-remove unverified work.",
      ].join("\n");
    }
    if (res.alreadyReclaimed) return `Already on branch "${res.branch}"; no stale worktree found.`;
    const prefix = res.dryRun ? "Dry-run: would reclaim" : "Reclaimed";
    const parts = [`${prefix} branch "${res.branch}"`];
    if (res.removedWorktree) parts.push(`${res.dryRun ? "remove" : "removed"} stale worktree ${res.removedWorktree}`);
    if (res.deletedHopBranch) parts.push(`${res.dryRun ? "delete" : "deleted"} hop branch ${res.deletedHopBranch}`);
    return `${parts.join("; ")}.`;
  }
  const verb = res.dryRun ? "Would remove" : "Removed";
  const lines = [`${verb} ${res.removed.length} stale worktree(s) merged into ${res.target} (${res.targetHead}); kept ${res.kept.length}.`];
  for (const w of res.removed) lines.push(`- ${res.dryRun ? "SAFE" : "REMOVED"} ${w.path} (${w.branch} @ ${w.head})`);
  for (const w of res.kept) lines.push(`- KEEP ${w.path} (${w.branch}): ${w.reasons.join("; ")}`);
  return lines.join("\n");
}

// After a reclaim the chat is on a branch that sat on another machine: say at once how far it is
// behind what landed, with the merge step (recipes/freshness.md). Never a reason to fail a reclaim.
function freshnessOf(repo) {
  try {
    const checkout = checkoutAt(resolve(repo));
    return checkout ? branchLines(checkout, measure({ checkout })) : [];
  } catch {
    return [];
  }
}

export function main(argv = process.argv.slice(2), io = { out: console.log, err: console.error, git: defaultGit, exists: existsSync, freshness: freshnessOf }) {
  const [cmd, ...rest] = argv;
  if (!cmd || !["prepare-return", "reclaim", "prune"].includes(cmd)) {
    io.err("usage: worktree-roundtrip.mjs prepare-return [--branch <hop>] [--repo <dir>] [--dry-run] [--json] | reclaim [--branch <orig>] [--hop <hop>] [--repo <dir>] [--allow-outside-t3] [--dry-run] [--json] | prune [--target <ref>] [--min-age-hours <h>] [--repo <dir>] [--allow-outside-t3] [--dry-run] [--json]");
    return EXIT_ERROR;
  }
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      allowPositionals: false,
      options: {
        repo: { type: "string", default: "." },
        branch: { type: "string", default: "" },
        hop: { type: "string", default: "" },
        target: { type: "string", default: "" },
        "min-age-hours": { type: "string", default: String(DEFAULT_PRUNE_MIN_AGE_HOURS) },
        "allow-outside-t3": { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
    }));
  } catch (e) {
    io.err(`worktree-roundtrip: ${e.message}`);
    return EXIT_ERROR;
  }

  try {
    let res;
    if (cmd === "prepare-return") {
      res = prepareReturn({ repo: values.repo, branch: values.branch, dryRun: values["dry-run"], git: io.git });
    } else if (cmd === "reclaim") {
      res = reclaim({
        repo: values.repo,
        branch: values.branch,
        hop: values.hop,
        allowOutsideT3: values["allow-outside-t3"],
        dryRun: values["dry-run"],
        git: io.git,
        exists: io.exists,
      });
    } else {
      const rawAge = values["min-age-hours"].trim();
      const minAgeHours = rawAge === "" ? NaN : Number(rawAge);
      res = prune({
        repo: values.repo,
        target: values.target,
        minAgeHours,
        allowOutsideT3: values["allow-outside-t3"],
        dryRun: values["dry-run"],
        git: io.git,
        exists: io.exists,
      });
    }
    if (cmd === "reclaim" && res.ok && !res.dryRun && typeof io.freshness === "function") res.freshness = io.freshness(values.repo);
    io.out(values.json ? JSON.stringify(res, null, 2) : [formatText(cmd, res), ...(res.freshness ?? [])].join("\n"));
    return res.exitCode;
  } catch (e) {
    if (values.json) io.out(JSON.stringify({ ok: false, exitCode: EXIT_ERROR, error: e.message }, null, 2));
    else io.err(`worktree-roundtrip: ${e.message}`);
    return EXIT_ERROR;
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  process.exitCode = main();
}
