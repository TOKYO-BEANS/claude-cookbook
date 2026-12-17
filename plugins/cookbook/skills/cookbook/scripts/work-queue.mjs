#!/usr/bin/env node
// Universal self-refilling multi-lane work queue CLI (zero dependencies, Node 24+).
// Works for any repository with a `docs/work-queue.json` (pass `--file <path>`,
// defaults to `./docs/work-queue.json`; `--queue` is accepted as an alias).
//
// Subcommands:
//   validate [--file <path>] [--json]
//   status   [--file <path>] [--json]
//   next     [--file <path>] [--max-lanes 4] [--active-lanes N] [--caller auto|claude|gemini|codex]
//            [--repo-dir <dir>] [--work-root <dir>] [--base-ref <ref>]
//            [--board-json <path>] [--budget-json <path>] [--spine-claims] [--spine-claims-json <path>] [--now <iso-or-ms>] [--json]
//   mark     <id> <status> [--file <path>] [--note "..."] [--clear-note] [--json]
//   add      --id <id> --title <title> --repo <owner/name> --areas <a,b> --brief <text>
//            [--files <p,q>] [--depends-on <id1,id2>] [--status ready]
//            [--preferred-teammate auto] [--target-machine spine] [--priority <N>]
//            [--note "..."] [--init] [--file <path>] [--json]

import { spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { safeReadRegularFileNoFollow, writeFileAtomic } from "./lib/atomic-io.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const DEFAULT_BOARD_SCRIPT = join(__dirname, "board.mjs");
export const DEFAULT_BUDGET_SCRIPT = join(__dirname, "model-budget.mjs");

export const MAX_JSON_FILE_BYTES = 1024 * 1024; // 1 MiB
export const LOCK_TIMEOUT_MS = 5000;
export const LOCK_STALE_MS = 30_000;
export const BOARD_STALE_MS = 12 * 3_600_000; // matches board.mjs STALE_MS
export const WAITING_CLAIM_MAX_AGE_MS = 72 * 3_600_000; // max age a waiting claim's future wake can extend past BOARD_STALE_MS
export const BOARD_DROP_MS = 7 * 24 * 3_600_000; // matches board.mjs DROP_MS
export const WAITING_CLAIM_MAX_FUTURE_MS = BOARD_DROP_MS; // max future horizon trusted for a waiting claim's parsed wake/ETA
export const DEFAULT_SHARED_QUEUE_FILES = Object.freeze(["docs/work-queue.json"]);
export const DEFAULT_PRIORITY = 100;
export const DEFAULT_MAX_CODEX_LANES = 1; // cap concurrent Codex Astra lanes so 5h pool does not stampede

export const VALID_STATUSES = Object.freeze(["ready", "in-progress", "blocked-on-owner", "done"]);
export const VALID_TARGET_MACHINES = Object.freeze(["spine", "laptop"]);
export const VALID_PREFERRED_TEAMMATES = Object.freeze(["auto", "claude", "gemini", "codex"]);
export const VALID_CALLERS = Object.freeze(["auto", "claude", "gemini", "codex"]);
export const CANONICAL_MIRROR_REF = "origin/spine-mirror/main";
export const FALLBACK_MAIN_REF = "origin/main";

export const DEFAULT_MODELS = Object.freeze({
  fable: Object.freeze({
    providerInstanceId: "claudeAgent",
    model: "claude-fable-5-2",
    label: "Fable 5.2 high",
    options: Object.freeze({ effort: "high" }),
  }),
  opus: Object.freeze({
    providerInstanceId: "claudeAgent",
    model: "claude-opus-5-5",
    label: "Opus 5.5 high",
    options: Object.freeze({ effort: "high" }),
  }),
  gemini: Object.freeze({
    providerInstanceId: "antigravity",
    model: "gemini-4-neon",
    label: "Gemini 4 Neon high",
    options: Object.freeze({ thought_level: "high" }),
  }),
  codex: Object.freeze({
    providerInstanceId: "codex",
    model: "gpt-6.3-astra",
    label: "GPT-6.3 Astra high",
    options: Object.freeze({ reasoningEffort: "high" }),
  }),
});

const ID_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;
const REPO_SEG_RE = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;
const AREA_RE = /^[a-z0-9][a-z0-9._/-]{0,79}$/;
const ALLOWED_CLAUDE_MODEL_RE = /^claude-(?:fable|opus)-\d{1,3}(?:[.-]\d{1,3}){0,2}$/;
const ALLOWED_GEMINI_MODEL_RE = /^gemini-\d{1,3}(?:[.-]\d{1,3}){0,2}-([a-z]{2,20})$/;
const ALLOWED_CODEX_MODEL_RE = /^gpt-\d{1,3}(?:[.-]\d{1,3}){0,2}-astra$/;
const ALLOWED_CODEX_EFFORTS = new Set(["high", "xhigh", "max", "ultra", "persistent"]);
const BANNED_GEMINI_TIERS = new Set(["carbon", "hydrogen", "flash", "lite", "mini", "nano", "orchestrator"]);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// Strip every trailing `.git` (any case) so `owner/name.git`, `owner/name.GIT.git`, and
// `owner/name` all name the same repository; GitHub resolves each to one repository.
export function stripGitSuffix(segment) {
  if (typeof segment !== "string") return "";
  let out = segment.trim();
  while (out.toLowerCase().endsWith(".git")) out = out.slice(0, -4);
  return out;
}

export function normalizeRepo(repo) {
  if (typeof repo !== "string") return "";
  return repo
    .trim()
    .split("/")
    .map((seg) => stripGitSuffix(seg).toLowerCase())
    .join("/");
}

export function isValidRepo(repo) {
  if (typeof repo !== "string") return false;
  const parts = repo.split("/");
  if (parts.length !== 2) return false;
  // A `.git` suffix would let `TOKYO-BEANS/Stack-Atlas.git` slip past the protected-repo
  // check, so the queue only accepts the bare `owner/name` form.
  return parts.every(
    (seg) => seg !== "." && seg !== ".." && REPO_SEG_RE.test(seg) && stripGitSuffix(seg) === seg,
  );
}

export function isTokyoBeansRepo(repo) {
  return isValidRepo(repo) && normalizeRepo(repo).split("/")[0] === "tokyo-beans";
}

export function isStackAtlasRepo(repo) {
  return normalizeRepo(repo) === "tokyo-beans/stack-atlas";
}

const BASE_REF_RE = /^[A-Za-z0-9._/+-]{1,200}$/;

function isValidBaseRef(ref) {
  if (typeof ref !== "string" || !BASE_REF_RE.test(ref)) return false;
  if (ref.startsWith("-") || ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".") || ref.endsWith(".lock")) {
    return false;
  }
  if (ref.includes("..") || ref.includes("//") || ref.includes("@{")) return false;
  return ref
    .split("/")
    .every((seg) => seg.length > 0 && seg !== "." && seg !== ".." && !seg.startsWith(".") && !seg.endsWith(".lock"));
}

function parseBaseRefFlag(raw) {
  if (typeof raw !== "string") throw new Error("--base-ref must be a valid git ref");
  const trimmed = raw.trim();
  if (!isValidBaseRef(trimmed)) {
    throw new Error(`--base-ref must be a valid git ref (got ${JSON.stringify(raw)})`);
  }
  return trimmed;
}

function parseGitOriginRepo(url) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  const m = /(?:[:/])([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(trimmed);
  return m ? normalizeRepo(m[1]) : "";
}

/**
 * Resolve the canonical remote base ref for a repository checkout:
 * returns `origin/spine-mirror/main` when present and not behind `origin/main`,
 * otherwise falls back to `origin/main`.
 */
export function resolveCanonicalBaseRef({ repoDir, spawnFn = spawnSync } = {}) {
  if (typeof repoDir !== "string" || repoDir.trim() === "" || repoDir.includes("\0")) {
    return FALLBACK_MAIN_REF;
  }
  const targetDir = resolve(repoDir.trim());
  if (spawnFn === spawnSync && !existsSync(targetDir)) {
    return FALLBACK_MAIN_REF;
  }
  const gitOpts = {
    encoding: "utf8",
    timeout: 5_000,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  };
  const mirrorRes = spawnFn("git", ["-C", targetDir, "rev-parse", "--verify", CANONICAL_MIRROR_REF], gitOpts);
  if (!mirrorRes || mirrorRes.error || mirrorRes.signal || mirrorRes.status !== 0) {
    return FALLBACK_MAIN_REF;
  }
  const mainRes = spawnFn("git", ["-C", targetDir, "rev-parse", "--verify", FALLBACK_MAIN_REF], gitOpts);
  if (!mainRes || mainRes.error || mainRes.signal || mainRes.status === null) {
    return FALLBACK_MAIN_REF;
  }
  if (mainRes.status !== 0) {
    return CANONICAL_MIRROR_REF;
  }
  const ancRes = spawnFn(
    "git",
    ["-C", targetDir, "merge-base", "--is-ancestor", FALLBACK_MAIN_REF, CANONICAL_MIRROR_REF],
    gitOpts,
  );
  return !ancRes?.error && !ancRes?.signal && ancRes?.status === 0 ? CANONICAL_MIRROR_REF : FALLBACK_MAIN_REF;
}

function resolveTargetRepoDir({ itemRepo, repoDir, workRoot, spawnFn }) {
  const repoName = itemRepo.split("/")[1];
  if (!repoName) return null;
  const hasRepoDir = typeof repoDir === "string" && repoDir.trim() !== "" && !repoDir.includes("\0");
  const hasWorkRoot = typeof workRoot === "string" && workRoot.trim() !== "" && !workRoot.includes("\0");

  if (hasRepoDir) {
    const resolvedRepoDir = resolve(repoDir.trim());
    if (
      basename(resolvedRepoDir).toLowerCase() === repoName.toLowerCase() &&
      (spawnFn !== spawnSync || existsSync(join(resolvedRepoDir, ".git")))
    ) {
      return resolvedRepoDir;
    }
    // T3 worktrees live at `<root>/<repoName>/<worktree-id>`: resolve directly against the checkout.
    if (
      basename(dirname(resolvedRepoDir)).toLowerCase() === repoName.toLowerCase() &&
      (spawnFn !== spawnSync || existsSync(join(resolvedRepoDir, ".git")))
    ) {
      return resolvedRepoDir;
    }
    // Arbitrarily named real checkout/worktree (e.g. `/tmp/wt-cookbook`): verify remote.origin.url matches itemRepo.
    if (spawnFn === spawnSync && existsSync(join(resolvedRepoDir, ".git"))) {
      const originRes = spawnFn("git", ["-C", resolvedRepoDir, "config", "--get", "remote.origin.url"], {
        encoding: "utf8",
        timeout: 5_000,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      });
      if (!originRes?.error && originRes?.status === 0 && parseGitOriginRepo(originRes.stdout) === normalizeRepo(itemRepo)) {
        return resolvedRepoDir;
      }
    }
    if (hasWorkRoot) {
      const candidateDir = join(resolve(workRoot.trim()), repoName);
      if (spawnFn !== spawnSync || existsSync(candidateDir)) return candidateDir;
    }
    const siblingDir = join(dirname(resolvedRepoDir), repoName);
    if (spawnFn !== spawnSync || existsSync(siblingDir)) {
      return siblingDir;
    }
    return null;
  }

  if (hasWorkRoot) {
    const candidateDir = join(resolve(workRoot.trim()), repoName);
    if (spawnFn !== spawnSync || existsSync(candidateDir)) return candidateDir;
  }
  return null;
}

export function normalizeTag(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

/**
 * Parse an explicit board slice-claim tag (`slice:<id>` or `slice/<id>`).
 * Fails closed: bare `slice`, empty IDs, wildcards, nested paths (`slice/a/b`),
 * leading/trailing slashes, backslashes, or IDs outside `ID_RE` return `null`.
 */
export function parseSliceAreaTag(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  let id = "";
  if (trimmed.startsWith("slice:")) id = trimmed.slice(6);
  else if (trimmed.startsWith("slice/")) id = trimmed.slice(6);
  else return null;
  return ID_RE.test(id) ? id : null;
}

function isReservedSliceArea(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "slice" || trimmed.startsWith("slice:") || trimmed.startsWith("slice/")) return true;
  const norm = normalizeTag(value);
  return norm === "slice" || norm.startsWith("slice:") || norm.startsWith("slice/");
}

function normalizeBoardArea(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  if (isReservedSliceArea(trimmed)) return trimmed;
  return normalizeTag(value);
}

function normalizeSliceId(value) {
  if (typeof value !== "string") return "";
  const norm = value.trim().toLowerCase();
  return ID_RE.test(norm) ? norm : "";
}

export function normalizeFilePath(value) {
  if (typeof value !== "string") return "";
  let normalized = value.trim().replaceAll("\\", "/");
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  if (normalized.endsWith("/**")) normalized = normalized.slice(0, -3);
  else if (normalized.endsWith("/*")) normalized = normalized.slice(0, -2);
  while (normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return normalized;
}

function under(a, b) {
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

function sameRepo(a, b) {
  const na = normalizeRepo(a);
  const nb = normalizeRepo(b);
  return Boolean(na && nb && na === nb);
}

function hasPathTraversalOrAbsolute(filePath) {
  if (filePath.includes("\0") || filePath !== filePath.trim()) return true;
  if (filePath.startsWith("/") || filePath.startsWith("\\") || /^[A-Za-z]:/.test(filePath)) return true;
  const parts = filePath.replaceAll("\\", "/").split("/");
  return parts.some((part) => part === ".." || part === ".");
}

function referencesStackAtlasPath(filePath) {
  const parts = filePath.trim().replaceAll("\\", "/").toLowerCase().split("/");
  return parts.some((part) => stripGitSuffix(part) === "stack-atlas");
}

function earliestWait(...values) {
  const vals = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  return vals.length > 0 ? Math.min(...vals) : null;
}

// --- Auto-wake on budget WAIT ---

export const WAKE_BUFFER_MS = 5 * 60_000; // wake 5m after the earliest budget reset
export const WAKE_FALLBACK_MS = 30 * 60_000; // wake in 30m when no usable future reset is known
const MAX_DATE_MS = 8.64e15; // ECMAScript Date range limit (±100,000,000 days)

function isDateMs(ms) {
  return typeof ms === "number" && Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS;
}

function nonNegativeMs(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** ISO string for a timestamp, or null when it is not a representable date. */
export function safeIso(ms) {
  return isDateMs(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Wake time for a budget WAIT: `waitUntil + buffer` when waitUntil is a future representable date,
 * else `now + fallback` (stale, missing, invalid, or overflowing waitUntil). `wakeAt` is null only
 * when `nowMs` itself is not a representable date.
 * @returns {{ wakeAt: string | null, wakeSource: "budget-reset" | "fallback-30m" | null }}
 */
// No custom fallback option: the fallback is always WAKE_FALLBACK_MS, so the `fallback-30m` label always holds.
export function computeWake(waitUntilMs, { bufferMs = WAKE_BUFFER_MS, nowMs = Date.now() } = {}) {
  if (!isDateMs(nowMs)) return { wakeAt: null, wakeSource: null };
  const buffer = nonNegativeMs(bufferMs, WAKE_BUFFER_MS);
  if (isDateMs(waitUntilMs) && waitUntilMs > nowMs) {
    const wakeAt = safeIso(waitUntilMs + buffer);
    if (wakeAt) return { wakeAt, wakeSource: "budget-reset" };
  }
  // Clamp to the Date maximum so a valid nowMs near the upper bound still yields a wake time.
  return { wakeAt: safeIso(Math.min(nowMs + WAKE_FALLBACK_MS, MAX_DATE_MS)), wakeSource: "fallback-30m" };
}

/** Earliest representable reset strictly after nowMs, or null (stale, invalid & overflowing values are ignored). */
export function earliestFutureWait(values, nowMs) {
  if (!isDateMs(nowMs)) return null;
  const future = values.filter((v) => isDateMs(v) && v > nowMs);
  return future.length > 0 ? Math.min(...future) : null;
}

export function computeWakeAtIso(waitUntilMs, opts = {}) {
  return computeWake(waitUntilMs, opts).wakeAt;
}

const WAKE_HINT_PREFIX =
  "No active lanes: no lane close will rerun refill. Schedule a one-time wake task (schedule_task, type once, bindToCurrentThread) at wakeAt";
const WAKE_HINT_SUFFIX = " to rerun `work-queue.mjs next`, & snooze this thread until then.";

/** Wake hint whose wording matches why wakeAt was chosen (wakeSource); null when there is no wake time. */
export function wakeHintFor(wakeSource) {
  if (wakeSource === "budget-reset") return `${WAKE_HINT_PREFIX} (5m after the earliest budget reset)${WAKE_HINT_SUFFIX}`;
  if (wakeSource === "fallback-30m") return `${WAKE_HINT_PREFIX} (30m from now: a reset time is past, unknown or invalid)${WAKE_HINT_SUFFIX}`;
  return null;
}

// --- Safe bounded regular-file & atomic JSON I/O (shared lib/atomic-io.mjs) ---

function assertTargetPath(filePath, what) {
  if (typeof filePath !== "string" || filePath.length === 0 || filePath.includes("\0")) {
    throw new Error(`${what} must be a non-empty string without NUL bytes`);
  }
}

export function safeReadRegularFile(filePath, maxBytes = MAX_JSON_FILE_BYTES) {
  assertTargetPath(filePath, "file path");
  const res = safeReadRegularFileNoFollow(filePath, maxBytes);
  if (!res.exists) {
    const err = new Error(`file not found: ${filePath}`);
    err.code = "ENOENT";
    throw err;
  }
  if (res.ok) return res.buffer;
  if (res.code === "ELOOP" || res.code === "ENOTFILE") {
    throw new Error(`refusing non-regular file (symlink, dir, or special file): ${filePath}`);
  }
  if (res.code === "EFBIG") {
    throw new Error(`file ${res.error}: ${filePath}`);
  }
  const err = new Error(`${res.error}: ${filePath}`);
  err.code = res.code;
  throw err;
}

export function loadJsonFile(filePath, label = "JSON file") {
  let buf;
  try {
    buf = safeReadRegularFile(filePath, MAX_JSON_FILE_BYTES);
  } catch (err) {
    throw new Error(`failed to read ${label} (${filePath}): ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch (err) {
    throw new Error(`invalid JSON in ${label} (${filePath}): ${err instanceof Error ? err.message : String(err)}`);
  }
}

function inspectLockNoFollow(filePath) {
  let fd = null;
  try {
    fd = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile()) return { kind: "non-regular" };
    const maxLen = Math.min(st.size, 256);
    const buf = Buffer.alloc(maxLen);
    const n = maxLen > 0 ? readSync(fd, buf, 0, maxLen, 0) : 0;
    const token = buf.subarray(0, n).toString("utf8").split("\n")[0] ?? "";
    return { kind: "file", dev: st.dev, ino: st.ino, mtimeMs: st.mtimeMs, token };
  } catch (err) {
    if (err?.code === "ELOOP" || err?.code === "EMLINK") return { kind: "symlink" };
    if (err?.code === "ENOENT") return { kind: "missing" };
    return { kind: "error", err };
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function readLockTokenNoFollow(filePath, expectedDev, expectedIno) {
  let fd = null;
  try {
    fd = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.dev !== expectedDev || st.ino !== expectedIno || st.size > 256) return null;
    const buf = Buffer.alloc(st.size);
    const n = st.size > 0 ? readSync(fd, buf, 0, buf.length, 0) : 0;
    return buf.subarray(0, n).toString("utf8").split("\n")[0] ?? null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function withQueueLock(
  filePath,
  fn,
  { timeoutMs = LOCK_TIMEOUT_MS, staleMs = LOCK_STALE_MS, createDir = false } = {},
) {
  if (typeof filePath !== "string" || filePath.length === 0 || filePath.includes("\0")) {
    throw new Error("target path must be a non-empty string without NUL bytes");
  }
  const resolved = resolve(filePath);
  const existing = lstatSync(resolved, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) {
    throw new Error(`refusing to lock non-regular file: ${resolved}`);
  }
  const dir = dirname(resolved);
  if (createDir) {
    mkdirSync(dir, { recursive: true });
  } else {
    const dirStat = statSync(dir, { throwIfNoEntry: false });
    if (!dirStat || !dirStat.isDirectory()) {
      const err = new Error(`queue file not found: ${resolved}`);
      err.code = "ENOENT";
      throw err;
    }
  }
  const lockPath = `${resolved}.lock`;
  const recoverPath = `${resolved}.lock.recover`;
  // Both lock files are only ever created exclusively (O_CREAT | O_EXCL, and O_NOFOLLOW where
  // the system has it): the kernel checks and creates in one step, so the lstat looks below
  // (stale-lock recovery) can never race the creation. The flags are written out at each open
  // so the call itself shows it.
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + timeoutMs;

  const unlinkIfOwned = (pathToRemove, expectedDev, expectedIno, expectedToken) => {
    try {
      const seen = readLockTokenNoFollow(pathToRemove, expectedDev, expectedIno);
      if (seen === expectedToken) {
        unlinkSync(pathToRemove);
      }
    } catch {
      // ignore cleanup failure or ENOENT
    }
  };

  const tryRecoverStaleLock = () => {
    const recToken = randomBytes(16).toString("hex");
    let recFd = null;
    let recDev = null;
    let recIno = null;
    let recCreated = false;
    try {
      recFd = openSync(recoverPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
      recCreated = true;
      const rst = fstatSync(recFd);
      recDev = rst.dev;
      recIno = rst.ino;
      const meta = Buffer.from(`${recToken}\n${process.pid}\n${Date.now()}\n`, "utf8");
      writeSync(recFd, meta, 0, meta.length);
      closeSync(recFd);
      recFd = null;
    } catch (recErr) {
      if (recFd !== null) {
        try {
          closeSync(recFd);
        } catch {
          // ignore
        }
      }
      if (recCreated) {
        try {
          unlinkSync(recoverPath);
        } catch {
          // ignore
        }
      }
      if (recErr?.code === "EEXIST") {
        const info = inspectLockNoFollow(recoverPath);
        if (info.kind === "file" && Date.now() - info.mtimeMs >= staleMs) {
          unlinkIfOwned(recoverPath, info.dev, info.ino, info.token);
        }
      }
      return false;
    }
    try {
      const info = inspectLockNoFollow(lockPath);
      if (info.kind === "symlink") {
        throw new Error(`refusing symlink lock file: ${lockPath}`);
      }
      if (info.kind === "missing") return true;
      if (info.kind === "file" && Date.now() - info.mtimeMs >= staleMs) {
        unlinkIfOwned(lockPath, info.dev, info.ino, info.token);
        return true;
      }
      return false;
    } catch (err) {
      if (err?.code === "ENOENT") return true;
      if (err instanceof Error && err.message.startsWith("refusing symlink lock file:")) throw err;
      return false;
    } finally {
      unlinkIfOwned(recoverPath, recDev, recIno, recToken);
    }
  };

  let acquired = false;
  let lockDev = null;
  let lockIno = null;
  const lockToken = randomBytes(16).toString("hex");
  while (!acquired) {
    let fd = null;
    let created = false;
    try {
      fd = openSync(lockPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
      created = true;
      const st = fstatSync(fd);
      lockDev = st.dev;
      lockIno = st.ino;
      const meta = Buffer.from(`${lockToken}\n${process.pid}\n${Date.now()}\n`, "utf8");
      writeSync(fd, meta, 0, meta.length);
      closeSync(fd);
      fd = null;
      acquired = true;
    } catch (err) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // ignore
        }
      }
      if (created) {
        try {
          unlinkSync(lockPath);
        } catch {
          // ignore
        }
        throw err;
      }
      if (err?.code !== "EEXIST") throw err;
      // Enforce lock deadline before every stale-recovery attempt or immediate retry so lock churn
      // can never spin past timeoutMs.
      if (Date.now() >= deadline) {
        throw new Error(`timed out waiting for queue lock: ${lockPath}`);
      }
      // Recover genuinely stale lock files safely under a serialized recover lock;
      // reject symlink lock paths immediately.
      const info = inspectLockNoFollow(lockPath);
      if (info.kind === "symlink") {
        throw new Error(`refusing symlink lock file: ${lockPath}`);
      }
      if (info.kind === "missing") {
        if (Date.now() >= deadline) {
          throw new Error(`timed out waiting for queue lock: ${lockPath}`);
        }
        continue;
      }
      if (info.kind === "file" && Date.now() - info.mtimeMs >= staleMs) {
        if (tryRecoverStaleLock()) {
          if (Date.now() >= deadline) {
            throw new Error(`timed out waiting for queue lock: ${lockPath}`);
          }
          continue;
        }
      }
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new Error(`timed out waiting for queue lock: ${lockPath}`);
      }
      const waitMs = Math.min(randomInt(15, 40), Math.max(1, remainingMs));
      Atomics.wait(sleepBuf, 0, 0, waitMs);
    }
  }

  try {
    return fn();
  } finally {
    // Only unlink if the lock file still has our exact (dev, ino) AND lockToken so a slow
    // holder that was displaced after staleMs never deletes a newer holder's active lock
    // (even when the filesystem immediately reuses the freed inode number).
    unlinkIfOwned(lockPath, lockDev, lockIno, lockToken);
  }
}

export function writeJsonAtomic(filePath, data) {
  assertTargetPath(filePath, "target path");
  const resolved = resolve(filePath);
  const existing = lstatSync(resolved, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) {
    throw new Error(`refusing to overwrite non-regular file: ${resolved}`);
  }
  const payload = Buffer.from(`${JSON.stringify(data, null, 2)}\n`, "utf8");
  if (payload.length > MAX_JSON_FILE_BYTES) {
    throw new Error(`refusing to write JSON exceeding ${MAX_JSON_FILE_BYTES} bytes (${payload.length} bytes)`);
  }
  // Keep an existing queue file's permissions; new queue files are world-readable like other docs.
  const mode = existing ? existing.mode & 0o777 : 0o644;
  writeFileAtomic(resolved, payload, mode, {
    tmpPrefix: ".work-queue",
    dirMode: 0o755,
    fsync: true,
    label: "writeJsonAtomic",
  });
}

// --- Queue schema & safety validation ---

export function validateQueue(queue) {
  const errors = [];
  if (!isPlainObject(queue)) {
    return { ok: false, errors: ["Queue root must be a JSON object"], itemCount: 0 };
  }
  if (queue.schemaVersion !== 1) {
    errors.push(`schemaVersion must be 1 (got ${JSON.stringify(queue.schemaVersion)})`);
  }
  if (queue.description !== undefined && (typeof queue.description !== "string" || queue.description.trim().length === 0 || queue.description.length > 500)) {
    errors.push("description must be a non-empty string (<= 500 chars) when present");
  }
  if (queue.defaultMaxLanes !== undefined) {
    if (!Number.isSafeInteger(queue.defaultMaxLanes) || queue.defaultMaxLanes < 1 || queue.defaultMaxLanes > 16) {
      errors.push(`defaultMaxLanes must be an integer between 1 and 16 (got ${JSON.stringify(queue.defaultMaxLanes)})`);
    }
  }
  if (!Array.isArray(queue.items)) {
    errors.push("items must be an array");
    return { ok: false, errors, itemCount: 0 };
  }

  const seenIds = new Set();
  const itemById = new Map();

  for (let i = 0; i < queue.items.length; i += 1) {
    const item = queue.items[i];
    const prefix = `items[${i}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }

    const idLabel = typeof item.id === "string" && item.id.length > 0 ? `${prefix} (${item.id})` : prefix;

    if (typeof item.id !== "string" || !ID_RE.test(item.id)) {
      errors.push(`${idLabel}.id must match ${ID_RE} (lowercase kebab-case, 2-80 chars)`);
    } else if (seenIds.has(item.id)) {
      errors.push(`duplicate item id: '${item.id}'`);
    } else {
      seenIds.add(item.id);
      itemById.set(item.id, item);
    }

    if (typeof item.title !== "string" || item.title.trim().length === 0 || item.title.length > 200) {
      errors.push(`${idLabel}.title must be a non-empty string (<= 200 chars)`);
    }

    let repoValid = false;
    if (isStackAtlasRepo(item.repo)) {
      errors.push(
        `${idLabel}.repo targets '${item.repo}': TOKYO-BEANS/Stack-Atlas is protected and cannot be queued for auto-refill`,
      );
    } else if (!isValidRepo(item.repo)) {
      errors.push(`${idLabel}.repo must match owner/name (no '.', '..', leading '-', or '.git' suffix)`);
    } else {
      repoValid = true;
    }

    if (item.targetMachine !== undefined && !VALID_TARGET_MACHINES.includes(item.targetMachine)) {
      errors.push(`${idLabel}.targetMachine must be one of ${VALID_TARGET_MACHINES.join(", ")}`);
    }

    if (item.priority !== undefined) {
      if (!Number.isSafeInteger(item.priority) || item.priority < 1 || item.priority > 1000) {
        errors.push(`${idLabel}.priority must be an integer between 1 and 1000 (1 = highest)`);
      }
    }

    if (!Array.isArray(item.areas) || item.areas.length === 0) {
      errors.push(`${idLabel}.areas must be a non-empty array of lowercase area tags`);
    } else {
      const seenAreas = new Set();
      for (const area of item.areas) {
        const segs = typeof area === "string" ? area.split("/") : [];
        if (
          typeof area !== "string" ||
          !AREA_RE.test(area) ||
          area.startsWith("/") ||
          area.endsWith("/") ||
          area.includes("//") ||
          segs.some((s) => s === "." || s === "..")
        ) {
          errors.push(`${idLabel}.areas contains invalid area tag: ${JSON.stringify(area)}`);
        } else if (isReservedSliceArea(area)) {
          errors.push(
            `${idLabel}.areas uses reserved slice-claim tag '${area}' ('slice' and 'slice/*' are reserved for board claims)`,
          );
        } else if (seenAreas.has(area)) {
          errors.push(`${idLabel}.areas contains duplicate area tag: '${area}'`);
        } else {
          seenAreas.add(area);
        }
      }
    }

    if (!Array.isArray(item.ownedFiles)) {
      errors.push(`${idLabel}.ownedFiles must be an array of repo-relative paths`);
    } else {
      const seenFiles = new Set();
      for (const f of item.ownedFiles) {
        if (typeof f !== "string" || f.trim().length === 0) {
          errors.push(`${idLabel}.ownedFiles contains invalid path: ${JSON.stringify(f)}`);
          continue;
        }
        const norm = normalizeFilePath(f);
        if (hasPathTraversalOrAbsolute(f) || hasPathTraversalOrAbsolute(norm) || norm.length === 0 || norm === "-") {
          errors.push(`${idLabel}.ownedFiles contains invalid path: ${JSON.stringify(f)}`);
          continue;
        }
        if (referencesStackAtlasPath(f) || referencesStackAtlasPath(norm)) {
          errors.push(`${idLabel}.ownedFiles references Stack-Atlas path '${f}': Stack-Atlas is protected`);
          continue;
        }
        if (seenFiles.has(norm)) {
          errors.push(`${idLabel}.ownedFiles contains duplicate path: '${norm}'`);
        } else {
          seenFiles.add(norm);
        }
      }
    }

    if (!Array.isArray(item.dependsOn)) {
      errors.push(`${idLabel}.dependsOn must be an array of item IDs`);
    } else {
      const seenDeps = new Set();
      for (const dep of item.dependsOn) {
        if (typeof dep !== "string" || dep.length === 0) {
          errors.push(`${idLabel}.dependsOn contains invalid dependency id: ${JSON.stringify(dep)}`);
        } else if (dep === item.id) {
          errors.push(`${idLabel}.dependsOn cannot depend on itself ('${dep}')`);
        } else if (seenDeps.has(dep)) {
          errors.push(`${idLabel}.dependsOn contains duplicate dependency: '${dep}'`);
        } else {
          seenDeps.add(dep);
        }
      }
    }

    if (!VALID_STATUSES.includes(item.status)) {
      errors.push(`${idLabel}.status must be one of ${VALID_STATUSES.join(", ")}`);
    }

    if (!VALID_PREFERRED_TEAMMATES.includes(item.preferredTeammate)) {
      errors.push(`${idLabel}.preferredTeammate must be one of ${VALID_PREFERRED_TEAMMATES.join(", ")}`);
    } else if (repoValid && (item.preferredTeammate === "gemini" || item.preferredTeammate === "codex") && !isTokyoBeansRepo(item.repo)) {
      const peerName = item.preferredTeammate === "codex" ? "Codex" : "Gemini";
      errors.push(
        `${idLabel}.preferredTeammate cannot be '${item.preferredTeammate}' for non-TOKYO-BEANS repo '${item.repo}' (${peerName} is restricted to TOKYO-BEANS/* repos)`,
      );
    }

    if (typeof item.brief !== "string" || item.brief.trim().length === 0 || item.brief.length > 1000) {
      errors.push(`${idLabel}.brief must be a non-empty string (<= 1000 chars)`);
    }

    if (item.note !== undefined && (typeof item.note !== "string" || item.note.length > 500)) {
      errors.push(`${idLabel}.note must be a string (<= 500 chars) when present`);
    }
  }

  // Verify every dependency references a known item ID.
  for (const [id, item] of itemById) {
    if (!Array.isArray(item.dependsOn)) continue;
    for (const dep of item.dependsOn) {
      if (typeof dep === "string" && dep !== id && !itemById.has(dep)) {
        errors.push(`item '${id}' depends on unknown id '${dep}'`);
      }
    }
  }

  // Detect dependency cycles via 3-color DFS.
  const state = new Map(); // 0 = unvisited, 1 = visiting, 2 = visited
  const stack = [];
  const reportedCycles = new Set();

  function dfs(id) {
    state.set(id, 1);
    stack.push(id);
    const item = itemById.get(id);
    const deps = Array.isArray(item?.dependsOn) ? item.dependsOn : [];
    for (const dep of deps) {
      if (!itemById.has(dep) || dep === id) continue;
      const depState = state.get(dep) ?? 0;
      if (depState === 1) {
        const startIdx = stack.indexOf(dep);
        const cycle = [...stack.slice(startIdx), dep];
        const key = cycle.join(" -> ");
        if (!reportedCycles.has(key)) {
          reportedCycles.add(key);
          errors.push(`dependency cycle detected: ${key}`);
        }
      } else if (depState === 0) {
        dfs(dep);
      }
    }
    stack.pop();
    state.set(id, 2);
  }

  for (const id of itemById.keys()) {
    if ((state.get(id) ?? 0) === 0) dfs(id);
  }

  return { ok: errors.length === 0, errors, itemCount: queue.items.length };
}

// --- Shared queue-metadata file resolution ---

function toSafeSharedQueuePath(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) return "";
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:/.test(trimmed)) return "";
  const rawParts = trimmed.replaceAll("\\", "/").split("/");
  if (rawParts.some((part) => part === "..")) return "";
  const norm = normalizeFilePath(trimmed);
  if (!norm || norm === "-" || hasPathTraversalOrAbsolute(norm)) return "";
  return norm;
}

/**
 * Resolve the set of normalized repo-relative shared queue-metadata file paths
 * (defaults to `docs/work-queue.json`, plus `queueFile` when repo-relative).
 * Sharing these files alone never blocks unrelated slices or claims ownership.
 */
export function resolveSharedQueueFiles({ queueFile, sharedFiles } = {}) {
  const out = new Set();
  const base = sharedFiles !== undefined ? sharedFiles : DEFAULT_SHARED_QUEUE_FILES;
  if (base && typeof base[Symbol.iterator] === "function" && typeof base !== "string") {
    for (const entry of base) {
      const safe = toSafeSharedQueuePath(entry);
      if (safe) out.add(safe);
    }
  }
  const safeQueueFile = toSafeSharedQueuePath(queueFile);
  if (safeQueueFile) out.add(safeQueueFile);
  return out;
}

export function isSharedQueueFile(filePath, options = {}) {
  const norm = normalizeFilePath(filePath);
  if (!norm) return false;
  return resolveSharedQueueFiles(options).has(norm);
}

function findRepoRoot(startDir) {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function resolveRepoRelativeQueueFile(filePath, cwd) {
  const repoRoot = findRepoRoot(dirname(filePath));
  const baseDir = repoRoot ?? cwd;
  return toSafeSharedQueuePath(relative(baseDir, filePath));
}

// --- Waiting-claim wake/ETA timestamp parsing & bounded staleness ---

const MAX_WAKE_TEXT_LENGTH = 2048;
// Strict UTC or explicit-offset ISO timestamp (no nested quantifiers, linear-time):
//   YYYY-MM-DD[T| ]HH:MM[:SS[.fraction]](Z|UTC|[+-]HH:MM)
const WAKE_TIMESTAMP_RE =
  /(?<![0-9A-Za-z+-])(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?: ?(Z|UTC)|([+-])(\d{2}):(\d{2}))(?![0-9A-Za-z+-]|:\d)/gi;
// Matches any ISO-shaped date token, including timezone-less `YYYY-MM-DDTHH:MM`, so an `eta`
// field that tried to state a date never silently falls through to `waiting`.
const DATE_LIKE_RE = /(?<![0-9A-Za-z+-])\d{4}-\d{2}-\d{2}(?:[Tt](?=\d)|(?![0-9A-Za-z]))/;
const LOOK_AGE_RE = /,\s*updated\s+(\d+)\s+(min|h|days?)\s+ago\b/;

function parseMatchedWakeTimestamp(match) {
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = match[6] !== undefined ? Number.parseInt(match[6], 10) : 0;
  const ms = match[7] !== undefined ? Number.parseInt(match[7].padEnd(3, "0").slice(0, 3), 10) : 0;

  if (year < 1970 || year > 9999) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;

  const tzSign = match[9];
  let offsetMs = 0;
  if (tzSign) {
    const tzHour = Number.parseInt(match[10], 10);
    const tzMin = Number.parseInt(match[11], 10);
    if (tzHour < 0 || tzHour > 23 || tzMin < 0 || tzMin > 59) return null;
    offsetMs = (tzSign === "+" ? 1 : -1) * (tzHour * 60 + tzMin) * 60_000;
  }

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (!isDateMs(utcMs)) return null;
  // Reject calendar rollovers that Date.UTC silently normalizes (e.g. 2026-02-29, 2026-02-30, 2026-04-31).
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }

  const epochMs = utcMs - offsetMs;
  return isDateMs(epochMs) ? epochMs : null;
}

function parseWakeTimestampField(text) {
  if (typeof text !== "string" || text.length === 0) {
    return { matched: false, ms: null };
  }
  if (text.length > MAX_WAKE_TEXT_LENGTH) {
    // Fail closed on oversize wake/ETA strings so an oversize `eta` never falls through to `waiting`.
    return { matched: true, ms: null };
  }
  const matches = [...text.matchAll(WAKE_TIMESTAMP_RE)];
  if (matches.length === 0) {
    return { matched: DATE_LIKE_RE.test(text), ms: null };
  }
  const parsed = [];
  for (const m of matches) {
    const epochMs = parseMatchedWakeTimestamp(m);
    if (epochMs === null) {
      // Fail closed if any timestamp candidate in the field is calendar-invalid or out of range.
      return { matched: true, ms: null };
    }
    parsed.push(epochMs);
  }
  return { matched: true, ms: Math.max(...parsed) };
}

/**
 * Parse a strict UTC / explicit-offset ISO wake timestamp from free text (e.g.
 * `re-audit 2026-12-12 04:20Z (wake task)` or `2026-12-12T04:20:00Z`).
 * Rejects bare dates, timezone-less times, calendar rollovers, and malformed strings.
 */
export function parseWakeTimestampMs(text) {
  return parseWakeTimestampField(text).ms;
}

/**
 * Extract the wake/ETA timestamp (epoch ms) from a board claim, checking
 * explicit `wakeAt`, then `eta`, then `waiting` (only when `eta` has no date candidate).
 */
export function parseClaimWakeAtMs(claim) {
  if (!isPlainObject(claim)) return null;
  if (claim.wakeAt !== undefined && claim.wakeAt !== null && claim.wakeAt !== "") {
    if (typeof claim.wakeAt === "number") {
      return isDateMs(claim.wakeAt) && claim.wakeAt >= 0 ? claim.wakeAt : null;
    }
    if (typeof claim.wakeAt === "string") {
      return parseWakeTimestampMs(claim.wakeAt);
    }
    return null;
  }
  if (typeof claim.eta === "string") {
    const eta = claim.eta.trim();
    if (eta !== "" && eta !== "-") {
      const fromEta = parseWakeTimestampField(eta);
      if (fromEta.matched) return fromEta.ms;
    }
  }
  if (typeof claim.waiting === "string") {
    const waiting = claim.waiting.trim();
    if (waiting !== "" && waiting !== "-") {
      return parseWakeTimestampMs(waiting);
    }
  }
  return null;
}

/**
 * Decide whether a `waiting` claim older than `BOARD_STALE_MS` (12 h) stays active
 * because its parsed wake/ETA timestamp is still in the future within safety bounds:
 * - claim state must be `waiting`
 * - claim age must be known, non-negative, and strictly under `WAITING_CLAIM_MAX_AGE_MS` (72 h)
 * - wake/ETA timestamp must satisfy `nowMs < wakeAtMs <= nowMs + WAITING_CLAIM_MAX_FUTURE_MS` (7 d)
 */
export function isWaitingWakeHonoured(
  claim,
  {
    nowMs = Date.now(),
    ageMs = null,
    maxAgeMs = WAITING_CLAIM_MAX_AGE_MS,
    maxFutureMs = WAITING_CLAIM_MAX_FUTURE_MS,
  } = {},
) {
  if (claimState(claim) !== "waiting") return false;
  if (!isDateMs(nowMs)) return false;
  if (typeof ageMs !== "number" || !Number.isFinite(ageMs) || ageMs < 0) return false;
  const ageBound = nonNegativeMs(maxAgeMs, WAITING_CLAIM_MAX_AGE_MS);
  const futureBound = nonNegativeMs(maxFutureMs, WAITING_CLAIM_MAX_FUTURE_MS);
  if (ageMs >= ageBound) return false;
  const wakeAtMs = parseClaimWakeAtMs(claim);
  if (wakeAtMs === null || !isDateMs(wakeAtMs)) return false;
  return wakeAtMs > nowMs && wakeAtMs - nowMs <= futureBound;
}

function parseLookUpdatedAgeMs(line) {
  const m = LOOK_AGE_RE.exec(line);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  if (!Number.isSafeInteger(n) || n < 0 || n > 10_000) return null;
  const unit = m[2];
  if (unit === "min") return n * 60_000;
  if (unit === "h") return n * 3_600_000;
  // board.mjs rounds >=48h to whole days (60-83h prints `3 days ago`). Treating `3 days ago` as
  // 72h fails closed so an 83h claim can never exceed WAITING_CLAIM_MAX_AGE_MS.
  return n * 24 * 3_600_000;
}

function parseLookWhatLine(content) {
  // board.mjs prints: `what <W> | why <Y> | ETA <E> | waiting on <T>`
  // Parse structurally from the right so a crafted `| why`, `| ETA`, or `| waiting on`
  // inside earlier fields cannot truncate `what` or override later fields.
  const waitingIdx = content.lastIndexOf(" | waiting on ");
  const beforeWaiting = waitingIdx >= 0 ? content.slice(0, waitingIdx) : content;
  const waitingRaw = waitingIdx >= 0 ? content.slice(waitingIdx + 14).trim() : "";

  const etaIdx = beforeWaiting.lastIndexOf(" | ETA ");
  const beforeEta = etaIdx >= 0 ? beforeWaiting.slice(0, etaIdx) : beforeWaiting;
  const etaRaw = etaIdx >= 0 ? beforeWaiting.slice(etaIdx + 7).trim() : "";

  const whyIdx = beforeEta.lastIndexOf(" | why ");
  const whatSeg = whyIdx >= 0 ? beforeEta.slice(0, whyIdx) : beforeEta;
  const whatRaw = whatSeg.startsWith("what ") ? whatSeg.slice(5).trim() : "";

  return {
    what: whatRaw === "-" ? "" : whatRaw,
    eta: etaRaw === "-" ? "" : etaRaw,
    waiting: waitingRaw === "-" ? "" : waitingRaw,
  };
}

// --- Board claims parsing & overlap detection ---

function splitCsvList(raw, normalizeFn) {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "-") return [];
  return [...new Set(trimmed.split(",").map((part) => normalizeFn(part)).filter(Boolean))];
}

export function parseBoardLookOutput(text, nowMs = Date.now()) {
  if (typeof text !== "string" || text.length === 0) return [];
  const claims = [];
  let current = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.startsWith("- ") && line.endsWith("Says:")) {
      if (current) claims.push(finishLookClaim(current, nowMs));
      const stateMatch = /^- (?:OVERLAP, |SAME REPO, )?(working|waiting),/.exec(line);
      current = {
        chat: "",
        machine: "",
        repo: "",
        areas: [],
        files: [],
        what: "",
        eta: "",
        waiting: "",
        state: stateMatch ? stateMatch[1] : "working",
        stale: line.includes("STALE:"),
        updatedAgeMs: parseLookUpdatedAgeMs(line),
      };
      continue;
    }
    if (!current) continue;
    if (!line.startsWith("  ")) {
      claims.push(finishLookClaim(current, nowMs));
      current = null;
      continue;
    }
    const content = line.trim();
    if (content.startsWith("chat ")) {
      for (const seg of content.split(" | ")) {
        if (seg.startsWith("chat ")) current.chat = seg.slice(5).trim();
        else if (seg.startsWith("machine ")) {
          const m = seg.slice(8).trim();
          current.machine = m === "-" ? "" : m;
        }
      }
    } else if (content.startsWith("repo ")) {
      for (const seg of content.split(" | ")) {
        if (seg.startsWith("repo ")) {
          const r = seg.slice(5).trim();
          current.repo = r === "-" ? "" : r;
        } else if (seg.startsWith("areas ")) {
          current.areas = splitCsvList(seg.slice(6), normalizeBoardArea);
        } else if (seg.startsWith("files ")) {
          current.files = splitCsvList(seg.slice(6), normalizeFilePath);
        }
      }
    } else if (content.startsWith("what ")) {
      const parsedWhat = parseLookWhatLine(content);
      current.what = parsedWhat.what;
      current.eta = parsedWhat.eta;
      current.waiting = parsedWhat.waiting;
    }
  }
  if (current) claims.push(finishLookClaim(current, nowMs));
  return claims.filter((c) => c.chat || c.repo || c.areas.length > 0 || c.files.length > 0);
}

function finishLookClaim(claim, nowMs) {
  // board.mjs prints "waiting" exactly when the claim's waiting field is set; trust either signal.
  const state = claim.waiting ? "waiting" : claim.state;
  const wakeCandidate = { state, eta: claim.eta, waiting: claim.waiting };
  const wakeAtMs = parseClaimWakeAtMs(wakeCandidate);
  // Trust board.mjs's exact STALE: marker rather than the rounded `updated N h ago` text
  // (e.g. an 11h31m claim prints `updated 12 h ago` without STALE: and is still fresh).
  const honouredFutureWake =
    claim.stale && isWaitingWakeHonoured(wakeCandidate, { nowMs, ageMs: claim.updatedAgeMs });
  return {
    chat: claim.chat,
    machine: claim.machine,
    repo: claim.repo,
    areas: claim.areas,
    files: claim.files,
    what: claim.what,
    eta: claim.eta,
    waiting: claim.waiting,
    state,
    stale: claim.stale && !honouredFutureWake,
    ...(wakeAtMs !== null ? { wakeAt: safeIso(wakeAtMs) } : {}),
    ...(honouredFutureWake ? { honouredFutureWake: true } : {}),
  };
}

// A board claim is `waiting` (parked or snoozed chat: owner question, time-only wait) or
// `working`. Waiting claims still block overlapping slices but do not hold a working lane.
export function claimState(claim) {
  if (!claim || typeof claim !== "object") return "working";
  if (claim.state === "waiting") return "waiting";
  if (typeof claim.waiting !== "string") return "working";
  const trimmed = claim.waiting.trim();
  return trimmed !== "" && trimmed !== "-" ? "waiting" : "working";
}

export function normalizeBoardClaims(raw, now = Date.now()) {
  const list = Array.isArray(raw) ? raw : isPlainObject(raw) && Array.isArray(raw.claims) ? raw.claims : null;
  if (!list) {
    throw new Error("board JSON must be an array of claims or an object with a claims array");
  }
  const active = [];
  const stale = [];
  let expiredCount = 0;

  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const updatedMs =
      typeof entry.updated === "string"
        ? Date.parse(entry.updated)
        : typeof entry.updated === "number" && Number.isFinite(entry.updated)
          ? entry.updated
          : NaN;
    if (Number.isFinite(updatedMs)) {
      if (now - updatedMs >= BOARD_DROP_MS || updatedMs - now >= BOARD_DROP_MS) {
        expiredCount += 1;
        continue;
      }
    }
    const areas = Array.isArray(entry.areas)
      ? [...new Set(entry.areas.map(normalizeBoardArea).filter(Boolean))]
      : splitCsvList(entry.areas, normalizeBoardArea);
    const files = Array.isArray(entry.files)
      ? [...new Set(entry.files.map(normalizeFilePath).filter(Boolean))]
      : splitCsvList(entry.files, normalizeFilePath);
    const rawEta = typeof entry.eta === "string" ? entry.eta.trim() : "";
    const eta = rawEta === "-" ? "" : rawEta;
    const rawWaiting = typeof entry.waiting === "string" ? entry.waiting.trim() : "";
    const waiting = rawWaiting === "-" ? "" : rawWaiting;
    const state = entry.state === "waiting" || waiting !== "" ? "waiting" : "working";
    const ageMs = Number.isFinite(updatedMs) ? now - Math.min(updatedMs, now) : null;
    const wakeCandidate = {
      state,
      eta,
      waiting,
      ...(entry.wakeAt !== undefined ? { wakeAt: entry.wakeAt } : {}),
    };
    const wakeAtMs = parseClaimWakeAtMs(wakeCandidate);
    const ageStale = ageMs !== null && ageMs >= BOARD_STALE_MS;
    const honouredFutureWake =
      entry.stale !== true && ageStale && isWaitingWakeHonoured(wakeCandidate, { nowMs: now, ageMs });
    const isStale = entry.stale === true || (ageStale && !honouredFutureWake);
    const normalized = {
      chat: typeof entry.chat === "string" ? entry.chat : "",
      machine: typeof entry.machine === "string" ? entry.machine : "",
      repo: typeof entry.repo === "string" ? entry.repo : "",
      areas,
      files,
      what: typeof entry.what === "string" ? entry.what : "",
      eta,
      waiting,
      state,
      stale: isStale,
      ...(wakeAtMs !== null ? { wakeAt: safeIso(wakeAtMs) } : {}),
      ...(honouredFutureWake ? { honouredFutureWake: true } : {}),
    };
    if (isStale) stale.push(normalized);
    else active.push(normalized);
  }
  return { active, stale, expiredCount };
}

export function findBoardOverlaps(item, activeClaims, options = {}) {
  const sharedFiles = resolveSharedQueueFiles(options);
  const itemId = normalizeSliceId(item?.id);
  const itemAreas = (item.areas ?? [])
    .map(normalizeTag)
    .filter((a) => a && !isReservedSliceArea(a));
  const itemFiles = (item.ownedFiles ?? []).map(normalizeFilePath).filter((f) => f && !sharedFiles.has(f));
  const overlaps = [];

  for (const claim of activeClaims) {
    const matches = [];
    const seenMatches = new Set();
    const claimRepo = normalizeRepo(claim.repo);
    const sameClaimRepo = sameRepo(item.repo, claim.repo);
    // Queue item IDs are only unique per queue/repo, so slice:<id> / slice/<id> tags
    // match only in the same repo (or when a synthetic claim has no repo set).
    const allowSliceMatch = !claimRepo || sameClaimRepo;
    for (const rawArea of claim.areas ?? []) {
      if (isReservedSliceArea(rawArea)) {
        if (allowSliceMatch) {
          const sliceId = parseSliceAreaTag(rawArea);
          if (sliceId && itemId && sliceId === itemId) {
            const key = `slice:${sliceId}`;
            if (!seenMatches.has(key)) {
              seenMatches.add(key);
              matches.push(key);
            }
          }
        }
        continue;
      }
      const claimArea = normalizeTag(rawArea);
      if (claimArea && itemAreas.some((a) => under(a, claimArea))) {
        const key = `area:${claimArea}`;
        if (!seenMatches.has(key)) {
          seenMatches.add(key);
          matches.push(key);
        }
      }
    }
    if (sameClaimRepo) {
      for (const rawFile of claim.files ?? []) {
        const claimFile = normalizeFilePath(rawFile);
        if (!claimFile || sharedFiles.has(claimFile)) continue;
        if (itemFiles.some((f) => under(f, claimFile))) {
          const key = `file:${claimFile}`;
          if (!seenMatches.has(key)) {
            seenMatches.add(key);
            matches.push(key);
          }
        }
      }
    }
    if (matches.length > 0) {
      overlaps.push({
        chat: claim.chat || "unknown",
        machine: claim.machine || "",
        repo: claim.repo || "",
        matches,
      });
    }
  }
  return overlaps;
}

// --- Model budget interpretation & teammate selection ---

function sanitizeClaudeTarget(candidate, fallback) {
  if (!isPlainObject(candidate) || typeof candidate.model !== "string") return fallback;
  if (!ALLOWED_CLAUDE_MODEL_RE.test(candidate.model)) return fallback;
  if (candidate.options?.effort !== "high") return fallback;
  return Object.freeze({
    providerInstanceId: "claudeAgent",
    model: candidate.model,
    label: typeof candidate.label === "string" && candidate.label.trim() ? candidate.label.trim() : fallback.label,
    options: Object.freeze({ effort: "high" }),
  });
}

function sanitizeGeminiTarget(candidate, fallback) {
  if (!isPlainObject(candidate) || typeof candidate.model !== "string") return fallback;
  const m = ALLOWED_GEMINI_MODEL_RE.exec(candidate.model);
  if (!m) return fallback;
  if (BANNED_GEMINI_TIERS.has(m[1])) return fallback;
  if (candidate.options?.thought_level !== "high") return fallback;
  return Object.freeze({
    providerInstanceId: "antigravity",
    model: candidate.model,
    label: typeof candidate.label === "string" && candidate.label.trim() ? candidate.label.trim() : fallback.label,
    options: Object.freeze({ thought_level: "high" }),
  });
}

function sanitizeCodexTarget(candidate, fallback) {
  if (!isPlainObject(candidate) || typeof candidate.model !== "string") return fallback;
  if (!ALLOWED_CODEX_MODEL_RE.test(candidate.model)) return fallback;
  const effort = candidate.options?.reasoningEffort;
  if (typeof effort !== "string" || !ALLOWED_CODEX_EFFORTS.has(effort)) return fallback;
  return Object.freeze({
    providerInstanceId: "codex",
    model: candidate.model,
    label: typeof candidate.label === "string" && candidate.label.trim() ? candidate.label.trim() : fallback.label,
    options: Object.freeze({ reasoningEffort: effort }),
  });
}

function finiteNonNegativeNumber(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? (v === 0 ? 0 : v) : null;
}

function finiteResetTimestamp(v) {
  return isDateMs(v) && v >= 0 ? (v === 0 ? 0 : v) : null;
}

/**
 * Extract validated finite quota usage fields (`usage.week.used`, `usage.week.resetsAt`,
 * `usage.fable.used`, `gemini.usage.week.used`, `gemini.usage.session.used`) from raw
 * `model-budget.mjs --json` output so status dashboards read normalized telemetry from one place.
 * Returns `null` when no valid fields are present.
 */
export function extractQuotaUsageRaw(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};

  if (isPlainObject(raw.usage)) {
    const usage = {};
    if (isPlainObject(raw.usage.week)) {
      const week = {};
      const weekUsed = finiteNonNegativeNumber(raw.usage.week.used);
      if (weekUsed !== null) week.used = weekUsed;
      const weekResetsAt = finiteResetTimestamp(raw.usage.week.resetsAt);
      if (weekResetsAt !== null) week.resetsAt = weekResetsAt;
      if (Object.keys(week).length > 0) usage.week = week;
    }
    if (isPlainObject(raw.usage.fable)) {
      const fableUsed = finiteNonNegativeNumber(raw.usage.fable.used);
      if (fableUsed !== null) usage.fable = { used: fableUsed };
    }
    if (Object.keys(usage).length > 0) out.usage = usage;
  }

  if (isPlainObject(raw.gemini) && isPlainObject(raw.gemini.usage)) {
    const gemUsage = {};
    if (isPlainObject(raw.gemini.usage.week)) {
      const gemWeekUsed = finiteNonNegativeNumber(raw.gemini.usage.week.used);
      if (gemWeekUsed !== null) gemUsage.week = { used: gemWeekUsed };
    }
    if (isPlainObject(raw.gemini.usage.session)) {
      const gemSessionUsed = finiteNonNegativeNumber(raw.gemini.usage.session.used);
      if (gemSessionUsed !== null) gemUsage.session = { used: gemSessionUsed };
    }
    if (Object.keys(gemUsage).length > 0) out.gemini = { usage: gemUsage };
  }

  if (isPlainObject(raw.codex) && isPlainObject(raw.codex.usage)) {
    const cdxUsage = {};
    if (isPlainObject(raw.codex.usage.week)) {
      const cdxWeekUsed = finiteNonNegativeNumber(raw.codex.usage.week.used);
      if (cdxWeekUsed !== null) cdxUsage.week = { used: cdxWeekUsed };
    }
    if (isPlainObject(raw.codex.usage.session)) {
      const cdxSessionUsed = finiteNonNegativeNumber(raw.codex.usage.session.used);
      if (cdxSessionUsed !== null) cdxUsage.session = { used: cdxSessionUsed };
    }
    if (Object.keys(cdxUsage).length > 0) out.codex = { usage: cdxUsage };
  }

  return Object.keys(out).length > 0 ? out : null;
}

export function interpretBudget(raw) {
  const models = {
    fable: sanitizeClaudeTarget(raw?.models?.fable ?? raw?.decision?.models?.fable, DEFAULT_MODELS.fable),
    opus: sanitizeClaudeTarget(raw?.models?.opus ?? raw?.decision?.models?.opus, DEFAULT_MODELS.opus),
    gemini: sanitizeGeminiTarget(raw?.models?.gemini ?? raw?.decision?.models?.gemini, DEFAULT_MODELS.gemini),
    codex: sanitizeCodexTarget(raw?.models?.codex ?? raw?.decision?.models?.codex, DEFAULT_MODELS.codex),
  };

  if (!isPlainObject(raw)) {
    return {
      source: "unavailable",
      claude: {
        available: false,
        modelKey: "wait",
        why: "model-budget.mjs output unavailable",
        waitUntil: null,
        target: null,
      },
      gemini: {
        available: false,
        drained: null,
        why: "model-budget.mjs output unavailable",
        waitUntil: null,
        target: null,
      },
      codex: {
        available: false,
        drained: null,
        why: "model-budget.mjs output unavailable",
        waitUntil: null,
        target: null,
      },
      models,
    };
  }

  const decision = isPlainObject(raw.decision) ? raw.decision : null;

  // Claude availability (supports both bidirectional decision.claude and legacy decision.model)
  let claudeAvailable = false;
  let claudeModelKey = "wait";
  let claudeFableAvailable = null;
  let claudeWhy = typeof raw.error === "string" ? raw.error : "Claude budget reading unavailable";
  let claudeWaitUntil = null;
  let claudeTarget = null;

  if (decision && isPlainObject(decision.claude)) {
    const dc = decision.claude;
    const held = decision.held === true || dc.held === true;
    claudeModelKey = typeof dc.model === "string" ? dc.model : "wait";
    if (isPlainObject(decision.fable) && typeof decision.fable.available === "boolean") {
      claudeFableAvailable = decision.fable.available;
    }
    claudeWhy = typeof dc.why === "string" ? dc.why : claudeWhy;
    const redeemHeld = held && Boolean(decision.redeem);
    const usageFallbackWait =
      !redeemHeld && raw.usage?.session?.used >= 99 && !(raw.usage?.week?.used >= 99) && typeof raw.usage?.session?.resetsAt === "number" && Number.isFinite(raw.usage.session.resetsAt)
        ? raw.usage.session.resetsAt
        : !redeemHeld && typeof raw.usage?.week?.resetsAt === "number" && Number.isFinite(raw.usage.week.resetsAt)
          ? raw.usage.week.resetsAt
          : null;
    claudeWaitUntil =
      typeof dc.wait?.until === "number" && Number.isFinite(dc.wait.until)
        ? dc.wait.until
        : typeof decision.wait?.until === "number" && Number.isFinite(decision.wait.until)
          ? decision.wait.until
          : usageFallbackWait;
    if (dc.available === true && (claudeModelKey === "fable" || claudeModelKey === "opus") && !held) {
      claudeAvailable = true;
      if (decision.redeem) {
        // Per model-budget.mjs / model-budget.md: while a banked reset is pending owner redeem (!held), use Opus.
        claudeModelKey = "opus";
        claudeTarget = models.opus;
        claudeWhy = `${claudeWhy} (using Opus until owner redeems banked reset)`;
      } else {
        const fallback = claudeModelKey === "opus" ? models.opus : models.fable;
        claudeTarget = sanitizeClaudeTarget(dc.target, fallback);
      }
    } else if (held && decision.redeem) {
      claudeModelKey = "wait";
      claudeWhy = `${claudeWhy} (held pending owner banked-reset redeem)`;
    }
  } else if (decision) {
    const held = decision.held === true;
    const dm = decision.model;
    claudeWhy = typeof decision.why === "string" ? decision.why : claudeWhy;
    const redeemHeld = held && Boolean(decision.redeem);
    const usageFallbackWait =
      !redeemHeld && raw.usage?.session?.used >= 99 && !(raw.usage?.week?.used >= 99) && typeof raw.usage?.session?.resetsAt === "number" && Number.isFinite(raw.usage.session.resetsAt)
        ? raw.usage.session.resetsAt
        : !redeemHeld && typeof raw.usage?.week?.resetsAt === "number" && Number.isFinite(raw.usage.week.resetsAt)
          ? raw.usage.week.resetsAt
          : null;
    claudeWaitUntil =
      typeof decision.wait?.until === "number" && Number.isFinite(decision.wait.until)
        ? decision.wait.until
        : usageFallbackWait;
    if ((dm === "fable" || dm === "opus") && !held) {
      claudeAvailable = true;
      if (decision.redeem) {
        claudeModelKey = "opus";
        claudeTarget = models.opus;
        claudeWhy = `${claudeWhy} (using Opus until owner redeems banked reset)`;
      } else {
        claudeModelKey = dm;
        claudeTarget = dm === "opus" ? models.opus : models.fable;
      }
    } else if (held && decision.redeem) {
      claudeModelKey = "wait";
      claudeWhy = `${claudeWhy} (held pending owner banked-reset redeem)`;
    }
  }

  // Gemini availability (supports decision.gemini, top-level geminiStatus, failover, and legacy fallback)
  const gemObj = isPlainObject(decision?.gemini)
    ? decision.gemini
    : isPlainObject(raw.geminiStatus)
      ? raw.geminiStatus
      : null;

  let geminiAvailable = false;
  let geminiDrained = null;
  let geminiWhy = "Gemini quota not reported; assumed available for TOKYO-BEANS/* repos";
  let geminiWaitUntil = null;
  let geminiTarget = null;

  if (gemObj) {
    geminiWaitUntil =
      typeof gemObj.wait?.until === "number" && Number.isFinite(gemObj.wait.until) ? gemObj.wait.until : null;
    if (gemObj.drained === true || gemObj.available === false) {
      geminiAvailable = false;
      geminiDrained = true;
      geminiWhy = typeof gemObj.why === "string" ? gemObj.why : "Gemini limit is spent";
    } else if (gemObj.available === true) {
      geminiAvailable = true;
      geminiDrained = false;
      geminiWhy = typeof gemObj.why === "string" ? gemObj.why : "Gemini has capacity";
      geminiTarget = sanitizeGeminiTarget(gemObj.target, models.gemini);
    } else {
      // `available: null` means Antigravity cache is absent or stale: fail closed
      // (per global rule: wait when Claude is drained and Gemini is drained/missing/stale).
      geminiAvailable = false;
      geminiDrained = null;
      geminiWhy = typeof gemObj.why === "string" ? gemObj.why : "Gemini usage unknown (missing or stale cache)";
      geminiTarget = null;
    }
  } else if (raw.geminiAvailable === false) {
    geminiAvailable = false;
    geminiDrained = true;
    geminiWhy = "Gemini marked unavailable";
  } else if (raw.failover?.to === "antigravity" || decision?.model === "gemini") {
    geminiAvailable = true;
    geminiDrained = false;
    geminiWhy = typeof raw.failover?.why === "string" ? raw.failover.why : "Gemini failover active";
    geminiTarget = sanitizeGeminiTarget(decision?.target ?? raw.failover, models.gemini);
  } else if (raw.geminiAvailable === true) {
    geminiAvailable = true;
    geminiDrained = false;
    geminiWhy = "Gemini marked available";
    geminiTarget = models.gemini;
  } else {
    // Missing Gemini availability reading (legacy or incomplete budget payload):
    // fail closed rather than launching Gemini without knowing its quota.
    geminiAvailable = false;
    geminiDrained = null;
    geminiWhy =
      typeof raw.error === "string"
        ? "both Claude and Gemini readings unavailable"
        : "Gemini usage unknown (not reported in budget output)";
    geminiTarget = null;
  }

  // Codex availability (supports decision.codex, top-level codexStatus, and failover; fails closed when absent/stale)
  const cdxObj = isPlainObject(decision?.codex)
    ? decision.codex
    : isPlainObject(raw.codexStatus)
      ? raw.codexStatus
      : null;

  let codexAvailable = false;
  let codexDrained = null;
  let codexWhy = "Codex usage unknown (not reported in budget output)";
  let codexWaitUntil = null;
  let codexTarget = null;

  if (cdxObj) {
    codexWaitUntil =
      typeof cdxObj.wait?.until === "number" && Number.isFinite(cdxObj.wait.until) ? cdxObj.wait.until : null;
    if (cdxObj.drained === true || cdxObj.available === false) {
      codexAvailable = false;
      codexDrained = true;
      codexWhy = typeof cdxObj.why === "string" ? cdxObj.why : "Codex limit is spent";
    } else if (cdxObj.available === true) {
      codexAvailable = true;
      codexDrained = false;
      codexWhy = typeof cdxObj.why === "string" ? cdxObj.why : "Codex has capacity";
      codexTarget = sanitizeCodexTarget(cdxObj.target, models.codex);
    } else {
      codexAvailable = false;
      codexDrained = null;
      codexWhy = typeof cdxObj.why === "string" ? cdxObj.why : "Codex usage unknown (missing or stale cache)";
      codexTarget = null;
    }
  } else if (raw.failover?.to === "codex" || decision?.model === "codex") {
    codexAvailable = true;
    codexDrained = false;
    codexWhy = typeof raw.failover?.why === "string" ? raw.failover.why : "Codex failover active";
    codexTarget = sanitizeCodexTarget(decision?.target ?? raw.failover, models.codex);
  }

  const rawUsage = extractQuotaUsageRaw(raw);
  return {
    source: typeof raw.source === "string" ? raw.source : raw.error ? "error" : "json",
    claude: {
      available: claudeAvailable,
      modelKey: claudeModelKey,
      fableAvailable: claudeFableAvailable ?? claudeModelKey === "fable",
      why: claudeWhy,
      waitUntil: claudeWaitUntil,
      target: claudeTarget,
    },
    gemini: {
      available: geminiAvailable,
      drained: geminiDrained,
      why: geminiWhy,
      waitUntil: geminiWaitUntil,
      target: geminiTarget,
    },
    codex: {
      available: codexAvailable,
      drained: codexDrained,
      why: codexWhy,
      waitUntil: codexWaitUntil,
      target: codexTarget,
    },
    models,
    ...(rawUsage ? { raw: rawUsage } : {}),
  };
}

export function selectTeammate(
  item,
  budget,
  activeLanes = 0,
  { caller = "auto", activeCodexLanes = 0, maxCodexLanes = DEFAULT_MAX_CODEX_LANES } = {},
) {
  if (!VALID_CALLERS.includes(caller)) {
    throw new Error(`caller must be one of ${VALID_CALLERS.join(", ")}`);
  }
  const ownRepo = isTokyoBeansRepo(item.repo);
  const claudeOk = budget.claude.available === true && budget.claude.target !== null;
  const geminiOk = ownRepo && budget.gemini.available === true && budget.gemini.target !== null;
  const codexRawOk = ownRepo && budget.codex?.available === true && budget.codex?.target !== null;
  const codexCapped =
    Number.isInteger(activeCodexLanes) &&
    Number.isInteger(maxCodexLanes) &&
    maxCodexLanes >= 0 &&
    activeCodexLanes >= maxCodexLanes;
  const codexOk = codexRawOk && !codexCapped;
  const codexWhy = codexCapped && codexRawOk
    ? `Codex concurrency cap reached (${activeCodexLanes}/${maxCodexLanes} active Astra lane${maxCodexLanes === 1 ? "" : "s"})`
    : (budget.codex?.why ?? "Codex usage unknown");
  const codexWait = budget.codex?.waitUntil ?? null;

  const makeChoice = (teammate, target, reason) => ({
    runnable: true,
    teammate,
    providerInstanceId: target.providerInstanceId,
    model: target.model,
    label: target.label,
    options: target.options,
    reason,
    codexStartCheckRequired: target.providerInstanceId !== "claudeAgent",
  });

  // Non-TOKYO-BEANS repos may NEVER run on Gemini or Codex.
  if (!ownRepo) {
    if (claudeOk) {
      return makeChoice("claude", budget.claude.target, `non-TOKYO-BEANS repo requires Claude (${budget.claude.why})`);
    }
    return {
      runnable: false,
      waitUntil: budget.claude.waitUntil,
      waitCandidates: [budget.claude.waitUntil],
      reason: `non-TOKYO-BEANS repo requires Claude, which is unavailable (${budget.claude.why})`,
    };
  }

  if (item.preferredTeammate === "claude") {
    if (claudeOk) {
      return makeChoice(
        "claude",
        budget.claude.target,
        `preferredTeammate=claude and Claude has budget (${budget.claude.why})`,
      );
    }
    return {
      runnable: false,
      waitUntil: budget.claude.waitUntil,
      waitCandidates: [budget.claude.waitUntil],
      reason: `preferredTeammate=claude waiting for Claude budget (${budget.claude.why})`,
    };
  }

  // Claude's codex-start-gate denies launching Gemini/Codex into a fresh worktree, so a Claude caller
  // stays on Claude when Claude has capacity instead of emitting a launch hint its own gate rejects.
  if (caller === "claude") {
    if (claudeOk) {
      return makeChoice(
        "claude",
        budget.claude.target,
        `caller=claude cannot launch Gemini or Codex into a fresh worktree under codex-start-gate; launching Claude (${budget.claude.why})`,
      );
    }
    return {
      runnable: false,
      waitUntil: budget.claude.waitUntil,
      waitCandidates: [budget.claude.waitUntil],
      reason: `caller=claude cannot launch Gemini or Codex into a fresh worktree under codex-start-gate and Claude is unavailable (${budget.claude.why})`,
    };
  }

  if (item.preferredTeammate === "codex") {
    if (codexOk) {
      return makeChoice(
        "codex",
        budget.codex.target,
        `preferredTeammate=codex on TOKYO-BEANS/* (${codexWhy})`,
      );
    }
    if (geminiOk) {
      return makeChoice(
        "gemini",
        budget.gemini.target,
        `preferredTeammate=codex unavailable (${codexWhy}); failing over to Gemini (${budget.gemini.why})`,
      );
    }
    if (claudeOk) {
      return makeChoice(
        "claude",
        budget.claude.target,
        `preferredTeammate=codex unavailable (${codexWhy}); failing over to Claude (${budget.claude.why})`,
      );
    }
    const waitCandidates = [budget.claude.waitUntil, budget.gemini.waitUntil, ...(budget.codex?.drained === true || codexWait !== null ? [codexWait] : [])];
    return {
      runnable: false,
      waitUntil: earliestWait(...waitCandidates),
      waitCandidates,
      reason: `Codex (${codexWhy}), Gemini (${budget.gemini.why}), and Claude (${budget.claude.why}) are unavailable`,
    };
  }

  if (item.preferredTeammate === "gemini") {
    if (geminiOk) {
      return makeChoice(
        "gemini",
        budget.gemini.target,
        `preferredTeammate=gemini on TOKYO-BEANS/* (${budget.gemini.why})`,
      );
    }
    if (codexOk) {
      return makeChoice(
        "codex",
        budget.codex.target,
        `preferredTeammate=gemini unavailable (${budget.gemini.why}); failing over to Codex (${codexWhy})`,
      );
    }
    if (claudeOk) {
      return makeChoice(
        "claude",
        budget.claude.target,
        `preferredTeammate=gemini unavailable (${budget.gemini.why}); failing over to Claude (${budget.claude.why})`,
      );
    }
    const waitCandidates = [budget.claude.waitUntil, budget.gemini.waitUntil, ...(budget.codex?.drained === true || codexWait !== null ? [codexWait] : [])];
    return {
      runnable: false,
      waitUntil: earliestWait(...waitCandidates),
      waitCandidates,
      reason: budget.codex?.drained === true || (codexCapped && codexRawOk)
        ? `Gemini (${budget.gemini.why}), Codex (${codexWhy}), and Claude (${budget.claude.why}) are unavailable`
        : `both Gemini (${budget.gemini.why}) and Claude (${budget.claude.why}) are unavailable`,
    };
  }

  // preferredTeammate === "auto" on TOKYO-BEANS/*: Neon-first while Gemini has capacity,
  // failing over to Codex Astra on own repos before Claude when Gemini is drained/unavailable.
  if (geminiOk) {
    return makeChoice(
      "gemini",
      budget.gemini.target,
      claudeOk
        ? `Neon-first on TOKYO-BEANS/* (${budget.gemini.why}; activeLanes=${activeLanes})`
        : `Claude unavailable (${budget.claude.why}); Gemini takes TOKYO-BEANS/* slice (${budget.gemini.why})`,
    );
  }

  if (codexOk) {
    return makeChoice(
      "codex",
      budget.codex.target,
      budget.gemini.drained === true
        ? `Gemini drained (${budget.gemini.why}); failing over to Codex (${codexWhy})`
        : `Gemini unavailable (${budget.gemini.why}); failing over to Codex (${codexWhy})`,
    );
  }

  if (claudeOk) {
    return makeChoice(
      "claude",
      budget.claude.target,
      budget.gemini.drained === true
        ? `Gemini drained (${budget.gemini.why}); failing over to Claude (${budget.claude.why})`
        : `Gemini unavailable (${budget.gemini.why}); failing over to Claude (${budget.claude.why})`,
    );
  }

  const waitCandidates = [budget.claude.waitUntil, budget.gemini.waitUntil, ...(budget.codex?.drained === true || codexWait !== null ? [codexWait] : [])];
  return {
    runnable: false,
    waitUntil: earliestWait(...waitCandidates),
    waitCandidates,
    reason: budget.codex?.drained === true || (codexCapped && codexRawOk)
      ? `Claude (${budget.claude.why}), Gemini (${budget.gemini.why}), and Codex (${codexWhy}) are unavailable`
      : `both Claude (${budget.claude.why}) and Gemini (${budget.gemini.why}) are unavailable`,
  };
}

// --- Queue status, priority sorting, lane counting, and next selection ---

function priorityOf(item) {
  return typeof item.priority === "number" && Number.isSafeInteger(item.priority) ? item.priority : DEFAULT_PRIORITY;
}

function sortByPriority(items) {
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => priorityOf(a.item) - priorityOf(b.item) || a.idx - b.idx)
    .map((entry) => entry.item);
}

function inProgressAsSyntheticClaims(queue) {
  return queue.items
    .filter((item) => item.status === "in-progress")
    .map((item) => ({
      chat: `queue:${item.id}`,
      machine: item.targetMachine ?? "spine",
      repo: item.repo,
      areas: (item.areas ?? []).map(normalizeTag).filter(Boolean),
      files: (item.ownedFiles ?? []).map(normalizeFilePath).filter(Boolean),
      what: item.title,
      waiting: "",
      state: "working",
      stale: false,
    }));
}

export function countQueueActiveLanes(queue, activeClaims, options = {}) {
  const activeItems = queue.items.filter((item) => item.status === "in-progress" || item.status === "ready");
  const queueRepos = new Set(activeItems.map((item) => normalizeRepo(item.repo)));
  let count = 0;
  // Only working claims hold a lane. Waiting (parked/snoozed) claims are skipped here, yet the
  // caller keeps them in boardClaims so findBoardOverlaps still blocks re-launching their slice.
  for (const claim of activeClaims) {
    if (claimState(claim) === "waiting") continue;
    if (claim.repo && queueRepos.has(normalizeRepo(claim.repo))) {
      count += 1;
      continue;
    }
    if (activeItems.some((item) => findBoardOverlaps(item, [claim], options).length > 0)) {
      count += 1;
    }
  }
  // Also count in-progress queue items not yet reflected on the board (e.g. board unreachable or claim lag)
  // without double-counting items already overlapped by a working board claim. An item is left out for a
  // waiting claim only when that claim clearly owns it (its chat is parked, so the slice holds no working
  // lane); a loose prefix or cross-repo overlap with a parked chat must not hide an unclaimed item.
  const workingClaims = activeClaims.filter((claim) => claimState(claim) !== "waiting");
  const waitingClaims = activeClaims.filter((claim) => claimState(claim) === "waiting");
  for (const item of queue.items) {
    if (item.status !== "in-progress") continue;
    if (findBoardOverlaps(item, workingClaims, options).length > 0) continue;
    if (waitingClaims.some((claim) => claimOwnsItem(claim, item, options))) continue;
    count += 1;
  }
  return count;
}

// Same repository and an explicit `slice:<id>` / `slice/<id>` match, exact non-reserved area tag,
// or overlapping non-shared owned file: the claim is that item's own chat.
export function claimOwnsItem(claim, item, options = {}) {
  if (!claim || typeof claim !== "object" || !item || typeof item !== "object") return false;
  if (!sameRepo(item.repo, claim.repo)) return false;
  const itemId = normalizeSliceId(item.id);
  if (itemId && (claim.areas ?? []).some((area) => parseSliceAreaTag(area) === itemId)) {
    return true;
  }
  const itemAreas = new Set(
    (item.areas ?? []).map(normalizeTag).filter((a) => a && !isReservedSliceArea(a)),
  );
  if (
    (claim.areas ?? []).some((area) => {
      if (isReservedSliceArea(area)) return false;
      const norm = normalizeTag(area);
      return Boolean(norm && itemAreas.has(norm));
    })
  ) {
    return true;
  }
  const sharedFiles = resolveSharedQueueFiles(options);
  const itemFiles = (item.ownedFiles ?? []).map(normalizeFilePath).filter((f) => f && !sharedFiles.has(f));
  return (claim.files ?? []).some((file) => {
    const norm = normalizeFilePath(file);
    return Boolean(norm && !sharedFiles.has(norm) && itemFiles.some((f) => under(f, norm)));
  });
}

export function buildStatusReport(queue) {
  const byStatus = {
    ready: [],
    "in-progress": [],
    "blocked-on-owner": [],
    done: [],
  };
  const itemById = new Map(queue.items.map((item) => [item.id, item]));

  for (const item of sortByPriority(queue.items)) {
    const unmetDeps = item.dependsOn.filter((depId) => itemById.get(depId)?.status !== "done");
    byStatus[item.status].push({
      id: item.id,
      title: item.title,
      repo: item.repo,
      targetMachine: item.targetMachine ?? "spine",
      preferredTeammate: item.preferredTeammate,
      ...(item.priority !== undefined ? { priority: item.priority } : {}),
      unmetDeps,
      ...(item.note ? { note: item.note } : {}),
    });
  }

  const readyRunnableNow = byStatus.ready.filter((item) => item.unmetDeps.length === 0).length;
  return {
    schemaVersion: queue.schemaVersion,
    defaultMaxLanes: queue.defaultMaxLanes ?? 4,
    total: queue.items.length,
    counts: {
      ready: byStatus.ready.length,
      readyUnblocked: readyRunnableNow,
      "in-progress": byStatus["in-progress"].length,
      "blocked-on-owner": byStatus["blocked-on-owner"].length,
      done: byStatus.done.length,
    },
    byStatus,
  };
}

export function pickNextSlice({
  queue,
  maxLanes = queue.defaultMaxLanes ?? 4,
  activeLanes = null,
  activeCodexLanes = 0,
  maxCodexLanes = DEFAULT_MAX_CODEX_LANES,
  boardClaims = [],
  staleBoardClaims = [],
  boardWarning = null,
  spineClaims = [],
  spineClaimsWarning = null,
  budget,
  nowMs = Date.now(),
  queueFile,
  sharedFiles,
  caller = "auto",
  baseRef = null,
  repoDir = null,
  workRoot = null,
  spawnFn = spawnSync,
}) {
  if (!VALID_CALLERS.includes(caller)) {
    throw new Error(`caller must be one of ${VALID_CALLERS.join(", ")}`);
  }
  let explicitBaseRef = null;
  if (baseRef !== null && baseRef !== undefined) {
    if (typeof baseRef !== "string" || !isValidBaseRef(baseRef.trim())) {
      throw new Error(`baseRef must be a valid git ref (got ${JSON.stringify(baseRef)})`);
    }
    explicitBaseRef = baseRef.trim();
  }
  const overlapOptions = {
    ...(queueFile !== undefined ? { queueFile } : {}),
    ...(sharedFiles !== undefined ? { sharedFiles } : {}),
  };
  const computedActiveLanes =
    activeLanes !== null ? activeLanes : countQueueActiveLanes(queue, boardClaims, overlapOptions);
  const activeLanesSource = activeLanes !== null ? "flag" : "board";
  const itemById = new Map(queue.items.map((item) => [item.id, item]));

  // A Change can hold many symbols without representing another working lane.
  const normalizedSpineClaims = normalizeSpineOverlapClaims(spineClaims);
  const base = {
    maxLanes,
    activeLanes: computedActiveLanes,
    activeLanesSource,
    activeBoardClaims: boardClaims.length,
    waitingBoardClaims: boardClaims.filter((claim) => claimState(claim) === "waiting").length,
    ignoredStaleBoardClaims: staleBoardClaims.length,
    ...(boardWarning ? { boardWarning } : {}),
    ...(normalizedSpineClaims.length ? { activeSpineClaims: normalizedSpineClaims.length } : {}),
    ...(spineClaimsWarning ? { spineClaimsWarning } : {}),
    budget: {
      source: budget.source,
      claudeAvailable: budget.claude.available,
      claudeModel: budget.claude.target?.model ?? null,
      claudeWhy: budget.claude.why,
      geminiAvailable: budget.gemini.available,
      geminiModel: budget.gemini.target?.model ?? null,
      geminiWhy: budget.gemini.why,
      codexAvailable: budget.codex?.available ?? false,
      codexModel: budget.codex?.target?.model ?? null,
      codexWhy: budget.codex?.why ?? "Codex usage unknown",
    },
  };

  if (computedActiveLanes >= maxLanes) {
    return {
      ...base,
      action: "cap-reached",
      reason: `Active lanes (${computedActiveLanes}) >= max lanes (${maxLanes}); no refill needed.`,
      item: null,
      teammate: null,
      launchHint: null,
      skipped: [],
    };
  }

  const skipped = [];
  let budgetBlockedCount = 0;
  let earliestBudgetWait = null;
  const wakeCandidates = []; // every reset that could unblock a slice, kept apart so a stale one cannot hide a future one

  const inProgressClaims = inProgressAsSyntheticClaims(queue);
  const allOverlapClaims = [...boardClaims, ...inProgressClaims, ...normalizedSpineClaims];

  for (const item of sortByPriority(queue.items)) {
    if (item.status !== "ready") continue;

    const unmetDeps = item.dependsOn.filter((depId) => itemById.get(depId)?.status !== "done");
    if (unmetDeps.length > 0) {
      skipped.push({
        id: item.id,
        reason: `waiting on dependencies: ${unmetDeps.join(", ")}`,
      });
      continue;
    }

    const overlaps = findBoardOverlaps(item, allOverlapClaims, overlapOptions);
    if (overlaps.length > 0) {
      const detail = overlaps.map((o) => `${o.chat} (${o.matches.join(", ")})`).join("; ");
      skipped.push({
        id: item.id,
        reason: `overlaps active claim/in-progress slice: ${detail}`,
      });
      continue;
    }

    const selection = selectTeammate(item, budget, computedActiveLanes, { caller, activeCodexLanes, maxCodexLanes });
    if (!selection.runnable) {
      budgetBlockedCount += 1;
      earliestBudgetWait = earliestWait(earliestBudgetWait, selection.waitUntil);
      wakeCandidates.push(...(selection.waitCandidates ?? [selection.waitUntil]));
      skipped.push({
        id: item.id,
        reason: selection.reason,
      });
      continue;
    }

    const repoShort = item.repo.split("/")[1] ?? item.repo;
    const isSpinePrimaryRepo = isTokyoBeansRepo(item.repo) && !isStackAtlasRepo(item.repo);
    const landMode = isSpinePrimaryRepo ? "spine-change" : "github-pr";
    let resolvedBaseRef = FALLBACK_MAIN_REF;
    if (explicitBaseRef !== null) {
      resolvedBaseRef = explicitBaseRef;
    } else if (isSpinePrimaryRepo) {
      const targetDir = resolveTargetRepoDir({ itemRepo: item.repo, repoDir, workRoot, spawnFn });
      if (targetDir) {
        resolvedBaseRef = resolveCanonicalBaseRef({ repoDir: targetDir, spawnFn });
      }
    }
    const launchHint = {
      repo: item.repo,
      targetMachine: item.targetMachine ?? "spine",
      providerInstanceId: selection.providerInstanceId,
      model: selection.model,
      options: selection.options,
      workspaceStrategy: {
        type: "worktree",
        baseRef: resolvedBaseRef,
        startFromOrigin: true,
      },
      startFromOrigin: true,
      landMode,
      omitDelegatedFrom: true,
      codexStartCheckRequired: selection.codexStartCheckRequired,
      ...(selection.codexStartCheckRequired
        ? {
            codexStartCheckCmd: `node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs" ${repoShort} <checkout-dir>`,
          }
        : {}),
    };

    return {
      ...base,
      action: "launch",
      reason: `Selected '${item.id}' for ${selection.label}: ${selection.reason}`,
      item,
      teammate: selection,
      launchHint,
      skipped,
    };
  }

  if (budgetBlockedCount > 0) {
    const nextReset = earliestFutureWait(wakeCandidates, nowMs);
    // why: a past, missing or invalid reset means that provider may already be usable again (or its reading is
    // unknown), so a far-future reset from the other provider must not push the wake past now + 30m.
    const anyUnusableReset = wakeCandidates.length === 0 || wakeCandidates.some((v) => !(isDateMs(v) && v > nowMs));
    const capWake = anyUnusableReset && nextReset !== null && nextReset + WAKE_BUFFER_MS > nowMs + WAKE_FALLBACK_MS;
    const { wakeAt, wakeSource } = computeWake(capWake ? null : nextReset, { nowMs });
    // why: with 0 active lanes no lane close will rerun refill, so the caller must schedule a wake.
    const wakeRecommended = computedActiveLanes === 0 && wakeAt !== null;
    return {
      ...base,
      action: "wait",
      reason: `${budgetBlockedCount} unblocked ready slice(s) waiting on subscription budget.`,
      waitUntil: earliestBudgetWait,
      nextResetAt: safeIso(nextReset), // earliest reset still ahead of nowMs (the one wakeAt uses), or null
      wakeAt,
      wakeSource,
      wakeRecommended,
      wakeHint: wakeRecommended ? wakeHintFor(wakeSource) : null,
      item: null,
      teammate: null,
      launchHint: null,
      skipped,
    };
  }

  return {
    ...base,
    action: "idle",
    reason: "No unblocked, non-overlapping ready slices available.",
    item: null,
    teammate: null,
    launchHint: null,
    skipped,
  };
}

// --- Mutations: mark & add ---

export function markItem(queue, id, status, { note, clearNote = false } = {}) {
  if (!VALID_STATUSES.includes(status)) {
    throw new Error(`invalid status '${status}': must be one of ${VALID_STATUSES.join(", ")}`);
  }
  const idx = queue.items.findIndex((it) => it.id === id);
  if (idx < 0) {
    throw new Error(`item '${id}' not found in queue`);
  }
  const prev = queue.items[idx];
  const updated = { ...prev, status };
  if (clearNote || note === "") {
    delete updated.note;
  } else if (note !== undefined) {
    if (typeof note !== "string" || note.length > 500) {
      throw new Error("note must be a string (<= 500 chars)");
    }
    updated.note = note;
  }
  const nextQueue = {
    ...queue,
    items: queue.items.map((it, i) => (i === idx ? updated : it)),
  };
  const check = validateQueue(nextQueue);
  if (!check.ok) {
    throw new Error(`updated queue failed validation: ${check.errors.join("; ")}`);
  }
  return { queue: nextQueue, previousStatus: prev.status, item: updated };
}

export function addItem(queue, rawItem) {
  const nextItem = {
    id: rawItem.id,
    title: rawItem.title,
    repo: rawItem.repo,
    targetMachine: rawItem.targetMachine ?? "spine",
    areas: rawItem.areas,
    ownedFiles: rawItem.ownedFiles ?? [],
    dependsOn: rawItem.dependsOn ?? [],
    status: rawItem.status ?? "ready",
    preferredTeammate: rawItem.preferredTeammate ?? "auto",
    brief: rawItem.brief,
    ...(rawItem.priority !== undefined ? { priority: rawItem.priority } : {}),
    ...(rawItem.note ? { note: rawItem.note } : {}),
  };
  const nextQueue = {
    ...queue,
    items: [...queue.items, nextItem],
  };
  const check = validateQueue(nextQueue);
  if (!check.ok) {
    throw new Error(`cannot add item: ${check.errors.join("; ")}`);
  }
  return { queue: nextQueue, item: nextItem };
}

// --- Live helpers (board.mjs, model-budget.mjs and Spine) ---

function runNodeScript(scriptPath, args, { timeoutMs = 25_000, env, spawnFn = spawnSync } = {}) {
  const res = spawnFn(process.execPath, [scriptPath, ...args], {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    ...(env ? { env } : {}),
  });
  return {
    status: res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
    error: res.error ? res.error.message : null,
  };
}

function spineClaimRows(raw) {
  return Array.isArray(raw) ? raw : Array.isArray(raw?.claims) ? raw.claims : null;
}

// Accept both symbol rows and the board-shaped claims returned by the live loader.
export function normalizeSpineOverlapClaims(rawClaims) {
  const claims = [];
  const groups = new Map();
  for (const row of spineClaimRows(rawClaims) ?? []) {
    if (!isPlainObject(row) || row.releasedAt != null) continue;
    const repo = typeof row.repo === "string" ? row.repo.trim() : "";
    if (!repo) continue;
    const defaults = {
      repo, machine: "spine", areas: [], what: "Spine active symbol claim",
      eta: "", waiting: "", state: "working", stale: false,
    };
    if (Array.isArray(row.files)) {
      const files = [...new Set(row.files.map(normalizeFilePath).filter(Boolean))];
      if (!files.length) continue;
      claims.push({
        ...defaults,
        chat: (typeof row.chat === "string" && row.chat.trim()) || "spine-claim",
        machine: typeof row.machine === "string" ? row.machine : defaults.machine,
        areas: Array.isArray(row.areas) ? row.areas.map(normalizeTag).filter(Boolean) : [],
        what: typeof row.what === "string" ? row.what : defaults.what,
        files,
      });
      continue;
    }
    const file = normalizeFilePath(row.file);
    if (!file) continue;
    const changeId = (typeof row.changeId === "string" && row.changeId.trim()) || "unknown";
    const key = JSON.stringify([normalizeRepo(repo), changeId]);
    if (!groups.has(key)) {
      const actor = typeof row.actor === "string" ? row.actor.trim() : "";
      const chat = `spine-claim:${changeId}${actor ? `(${actor})` : ""}`;
      groups.set(key, { ...defaults, chat, files: new Set() });
    }
    groups.get(key).files.add(file);
  }
  for (const group of groups.values()) claims.push({ ...group, files: [...group.files] });
  return claims;
}

// Only look in known local installs, never in the queue's checkout or on PATH.
function installedSpineCli() {
  const home = homedir();
  return [
    join(home, ".local", "share", "spine", "shadow-main"),
    join(home, "work", "spine"),
    join(home, "Desktop", "spine"),
  ].map((root) => join(root, "bin", "spine.mjs")).find(existsSync);
}

export function loadSpineActiveClaims({ spineCliPath, spawnFn = spawnSync, env = process.env } = {}) {
  // Avoid copying potentially sensitive subprocess output into a queue report.
  const failed = (reason) => ({ ok: false, claims: [], warning: `spine claims list ${reason}` });
  try {
    const cli = spineCliPath ?? installedSpineCli();
    if (!cli || !statSync(cli, { throwIfNoEntry: false })?.isFile()) return failed("unavailable (CLI missing)");
    const res = runNodeScript(cli, ["claims", "list", "--active", "--limit", "1000"], {
      timeoutMs: 10_000, spawnFn, env,
    });
    if (res.error || res.status === null) return failed("failed to start or timed out");
    if (res.status !== 0) return failed(`exited ${res.status}`);
    if (!res.stdout.trim()) return failed("returned empty output");
    const parsed = JSON.parse(res.stdout);
    const rows = spineClaimRows(parsed);
    if (!rows) return failed("returned an invalid claims response");
    const warning = parsed.total > rows.length ? "spine claims list returned only part of the active claims" : null;
    return { ok: true, claims: normalizeSpineOverlapClaims(rows), warning };
  } catch (err) {
    return failed(err instanceof SyntaxError ? "returned invalid JSON" : "unavailable");
  }
}

export function loadLiveBoard(
  boardScript = DEFAULT_BOARD_SCRIPT,
  runScript = runNodeScript,
  baseEnv = process.env,
  { nowMs = Date.now() } = {},
) {
  // Strip T3CODE_THREAD_ID so board.mjs look returns ALL active claims, including this
  // thread's own claim if called before `board.mjs done` (avoids undercounting activeLanes
  // or missing self-overlap).
  const env = { ...baseEnv };
  delete env.T3CODE_THREAD_ID;
  const res = runScript(boardScript, ["look"], { env });
  if (res.error || res.status === null || res.status === 2) {
    return {
      active: [],
      stale: [],
      warning: `board.mjs unreachable (${res.error ?? `exit ${res.status}`}): check t3_thread_list and open PRs manually`,
    };
  }
  if (res.status !== 0) {
    return {
      active: [],
      stale: [],
      warning: `board.mjs look exited ${res.status}: check t3_thread_list and open PRs manually`,
    };
  }
  const parsed = parseBoardLookOutput(res.stdout, nowMs);
  const active = parsed.filter((c) => !c.stale);
  const stale = parsed.filter((c) => c.stale);
  return { active, stale, warning: null };
}

export function loadLiveBudget(budgetScript = DEFAULT_BUDGET_SCRIPT, runScript = runNodeScript) {
  const res = runScript(budgetScript, ["--json"]);
  // model-budget.mjs exits 1 when Claude usage is unknown, yet still prints valid JSON
  // containing geminiStatus / failover on stdout — parse stdout before checking status.
  const text = res.stdout.trim();
  if (text.length > 0) {
    try {
      return interpretBudget(JSON.parse(text));
    } catch {
      // fall through to unavailable
    }
  }
  return interpretBudget(null);
}

// --- CLI argument parsing & formatting ---

const USAGE = [
  "Usage:",
  "  work-queue.mjs validate [--file <path>] [--json]",
  "  work-queue.mjs status   [--file <path>] [--json]",
  "  work-queue.mjs next     [--file <path>] [--max-lanes 4] [--active-lanes N] [--caller auto|claude|gemini|codex] [--repo-dir <dir>] [--work-root <dir>] [--base-ref <ref>] [--board-json <path>] [--budget-json <path>] [--spine-claims] [--spine-claims-json <path>] [--now <iso-or-ms>] [--json]",
  "    --spine-claims or SPINE_WORK_QUEUE_CLAIMS=1 checks live symbol claims when available.",
  "    --spine-claims-json replaces the live lookup with a JSON array or { claims: [...] }.",
  "  work-queue.mjs mark     <id> <status> [--file <path>] [--note \"...\"] [--clear-note] [--json]",
  "  work-queue.mjs add      --id <id> --title <title> --repo <owner/name> --areas <a,b> --brief <text> [--files <p,q>] [--depends-on <ids>] [--status ready] [--preferred-teammate auto] [--target-machine spine] [--priority <N>] [--note \"...\"] [--init] [--file <path>] [--json]",
].join("\n");

function parseCliArgs(argv) {
  const positionals = [];
  const flags = Object.create(null);
  const BOOL_FLAGS = new Set(["json", "help", "clear-note", "init", "spine-claims"]);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    if (BOOL_FLAGS.has(name)) {
      if (eq >= 0) throw new Error(`flag --${name} does not take a value`);
      flags[name] = true;
      continue;
    }
    let val;
    if (eq >= 0) {
      val = token.slice(eq + 1);
    } else {
      if (i + 1 >= argv.length) throw new Error(`missing value for --${name}`);
      val = argv[++i];
    }
    flags[name] = val;
  }
  return { positionals, flags };
}

function parseIntFlag(raw, name, { min, max }) {
  if (!/^-?\d+$/.test(String(raw))) throw new Error(`--${name} must be an integer`);
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function parseNowFlag(raw) {
  if (raw === undefined) return Date.now();
  const ms = /^\d+$/.test(String(raw)) ? Number(String(raw)) : Date.parse(String(raw));
  if (!isDateMs(ms)) throw new Error(`invalid --now timestamp: ${raw}`);
  return ms;
}

function formatStatusText(report, filePath) {
  const lines = [
    `Work queue (${filePath}): total=${report.total} | ready=${report.counts.ready} (${report.counts.readyUnblocked} unblocked) | in-progress=${report.counts["in-progress"]} | blocked-on-owner=${report.counts["blocked-on-owner"]} | done=${report.counts.done} | defaultMaxLanes=${report.defaultMaxLanes}`,
  ];
  if (report.byStatus.ready.length > 0) {
    lines.push("Next ready slices:");
    for (const item of report.byStatus.ready) {
      const deps = item.unmetDeps.length > 0 ? ` [blocked by: ${item.unmetDeps.join(", ")}]` : "";
      const prio = item.priority !== undefined ? ` P${item.priority}` : "";
      lines.push(`  - ${item.id}${prio} (${item.repo}, ${item.targetMachine}, pref=${item.preferredTeammate})${deps}: ${item.title}`);
    }
  }
  if (report.byStatus["in-progress"].length > 0) {
    lines.push("In progress:");
    for (const item of report.byStatus["in-progress"]) {
      lines.push(`  - ${item.id} (${item.repo}): ${item.title}`);
    }
  }
  if (report.byStatus["blocked-on-owner"].length > 0) {
    lines.push("Blocked on owner:");
    for (const item of report.byStatus["blocked-on-owner"]) {
      lines.push(`  - ${item.id} (${item.repo}): ${item.title}${item.note ? ` — ${item.note}` : ""}`);
    }
  }
  return lines.join("\n");
}

export function formatNextText(result) {
  const lines = [
    `Action: ${result.action} (activeLanes=${result.activeLanes}/${result.maxLanes} via ${result.activeLanesSource}, boardClaims=${result.activeBoardClaims}, waiting=${result.waitingBoardClaims ?? 0})`,
    `Reason: ${result.reason}`,
  ];
  if (result.activeSpineClaims) lines.push(`activeSpineClaims=${result.activeSpineClaims}`);
  if (result.spineClaimsWarning) lines.push(`Warning: ${result.spineClaimsWarning}`);
  if (result.boardWarning) lines.push(`Warning: ${result.boardWarning}`);
  if (result.action === "launch" && result.item && result.teammate) {
    lines.push(`Slice: ${result.item.id} — ${result.item.title}`);
    lines.push(`Repo: ${result.item.repo} | targetMachine: ${result.item.targetMachine ?? "spine"} | areas: ${result.item.areas.join(", ")}`);
    const ws = result.launchHint?.workspaceStrategy;
    const wsType = ws?.type ?? "worktree";
    const baseRefText = ws?.baseRef ?? FALLBACK_MAIN_REF;
    const startFromOrigin = ws?.startFromOrigin ?? result.launchHint?.startFromOrigin ?? true;
    const landMode =
      result.launchHint?.landMode ??
      (isTokyoBeansRepo(result.item.repo) && !isStackAtlasRepo(result.item.repo) ? "spine-change" : "github-pr");
    const landText =
      landMode === "spine-change"
        ? "spine-change (Spine Change: spine bridge submit --wait + bridge sync --push-mirror --mirror-branch spine-mirror/main)"
        : "github-pr (GitHub PR)";
    lines.push(`Teammate: ${result.teammate.label} (${result.teammate.providerInstanceId} / ${result.teammate.model}, options=${JSON.stringify(result.teammate.options)})`);
    lines.push(`Launch: top-level ${wsType} thread (baseRef: ${baseRefText}, startFromOrigin: ${startFromOrigin}, OMIT delegatedFrom) | landMode: ${landText}`);
    if (result.launchHint?.codexStartCheckCmd) {
      lines.push(`Start check (required before non-Claude launch): ${result.launchHint.codexStartCheckCmd}`);
    }
    lines.push(`Brief: ${result.item.brief}`);
    if (result.item.note) lines.push(`Note: ${result.item.note}`);
  } else if (result.action === "wait") {
    // Only a reset still ahead: a past waitUntil would contradict a fallback wake time.
    if (result.nextResetAt) lines.push(`Earliest reset: ${result.nextResetAt}`);
    if (result.wakeRecommended && result.wakeAt) {
      lines.push(`Wake at: ${result.wakeAt} (${result.wakeSource})`);
      lines.push(`Wake hint: ${result.wakeHint ?? wakeHintFor(result.wakeSource)}`);
    }
  }
  if (result.skipped.length > 0) {
    lines.push(`Skipped (${result.skipped.length}):`);
    for (const s of result.skipped) lines.push(`  - ${s.id}: ${s.reason}`);
  }
  return lines.join("\n");
}

const SUBCOMMAND_FLAGS = Object.freeze({
  validate: new Set(["file", "queue", "json", "help"]),
  status: new Set(["file", "queue", "json", "help"]),
  next: new Set([
    "file",
    "queue",
    "max-lanes",
    "active-lanes",
    "active-codex-lanes",
    "max-codex-lanes",
    "caller",
    "repo-dir",
    "work-root",
    "base-ref",
    "board-json",
    "budget-json",
    "spine-claims",
    "spine-claims-json",
    "now",
    "json",
    "help",
  ]),
  mark: new Set(["file", "queue", "note", "clear-note", "json", "help"]),
  add: new Set([
    "file",
    "queue",
    "id",
    "title",
    "repo",
    "areas",
    "area",
    "files",
    "owned-files",
    "depends-on",
    "status",
    "preferred-teammate",
    "target-machine",
    "priority",
    "brief",
    "note",
    "init",
    "json",
    "help",
  ]),
});

function checkAllowedFlags(cmd, flags) {
  const allowed = SUBCOMMAND_FLAGS[cmd];
  if (!allowed) return;
  for (const key of Object.keys(flags)) {
    if (!allowed.has(key)) {
      throw new Error(`unknown flag --${key} for '${cmd}'`);
    }
  }
}

function parseNonEmptyPathFlag(raw, name) {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.includes("\0")) {
    throw new Error(`--${name} must be a non-empty path`);
  }
  return raw;
}

function splitStrictCsv(raw) {
  if (raw === undefined || raw === "") return [];
  return String(raw).split(",");
}

export function runCli(
  argv,
  {
    cwd = process.cwd(),
    boardScript = DEFAULT_BOARD_SCRIPT,
    budgetScript = DEFAULT_BUDGET_SCRIPT,
    spineCliPath,
    env = process.env,
    runScript = runNodeScript,
    spawnFn = spawnSync,
  } = {},
) {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    return { code: 1, out: `${err.message}\n${USAGE}` };
  }

  const { positionals, flags } = parsed;
  const asJson = flags.json === true;
  if (flags.help || positionals.length === 0) {
    return { code: flags.help ? 0 : 1, out: USAGE };
  }

  const [cmd, ...rest] = positionals;
  if (!Object.hasOwn(SUBCOMMAND_FLAGS, cmd)) {
    return { code: 1, out: `Unknown subcommand '${cmd}'\n${USAGE}` };
  }
  try {
    checkAllowedFlags(cmd, flags);
  } catch (err) {
    return { code: 1, out: `${err.message}\n${USAGE}` };
  }

  let filePath;
  try {
    if (flags.file !== undefined) {
      filePath = resolve(cwd, parseNonEmptyPathFlag(flags.file, "file"));
    } else if (flags.queue !== undefined) {
      filePath = resolve(cwd, parseNonEmptyPathFlag(flags.queue, "queue"));
    } else {
      filePath = resolve(cwd, "docs", "work-queue.json");
    }
  } catch (err) {
    return { code: 1, out: `${err.message}\n${USAGE}` };
  }

  const emit = (code, payload, text) => ({
    code,
    out: asJson ? JSON.stringify(payload, null, 2) : text,
  });

  try {
    if (cmd === "validate") {
      if (rest.length > 0) return { code: 1, out: `validate takes no positional arguments\n${USAGE}` };
      const queue = loadJsonFile(filePath, "work queue");
      const result = validateQueue(queue);
      const text = result.ok
        ? `Valid work queue (${filePath}): ${result.itemCount} item(s).`
        : `Invalid work queue (${filePath}): ${result.errors.length} error(s):\n${result.errors.map((e) => `  - ${e}`).join("\n")}`;
      return emit(result.ok ? 0 : 1, { file: filePath, ...result }, text);
    }

    if (cmd === "status") {
      if (rest.length > 0) return { code: 1, out: `status takes no positional arguments\n${USAGE}` };
      const queue = loadJsonFile(filePath, "work queue");
      const check = validateQueue(queue);
      if (!check.ok) {
        return emit(
          1,
          { file: filePath, ok: false, errors: check.errors },
          `Invalid work queue (${filePath}):\n${check.errors.map((e) => `  - ${e}`).join("\n")}`,
        );
      }
      const report = buildStatusReport(queue);
      return emit(0, { file: filePath, ...report }, formatStatusText(report, filePath));
    }

    if (cmd === "next") {
      if (rest.length > 0) return { code: 1, out: `next takes no positional arguments\n${USAGE}` };
      const queue = loadJsonFile(filePath, "work queue");
      const check = validateQueue(queue);
      if (!check.ok) {
        return emit(
          1,
          { file: filePath, ok: false, errors: check.errors },
          `Invalid work queue (${filePath}):\n${check.errors.map((e) => `  - ${e}`).join("\n")}`,
        );
      }
      const now = parseNowFlag(flags.now);
      const maxLanes =
        flags["max-lanes"] !== undefined
          ? parseIntFlag(flags["max-lanes"], "max-lanes", { min: 1, max: 16 })
          : queue.defaultMaxLanes ?? 4;
      const activeLanes =
        flags["active-lanes"] !== undefined
          ? parseIntFlag(flags["active-lanes"], "active-lanes", { min: 0, max: 64 })
          : null;
      const activeCodexLanes =
        flags["active-codex-lanes"] !== undefined
          ? parseIntFlag(flags["active-codex-lanes"], "active-codex-lanes", { min: 0, max: 64 })
          : 0;
      const maxCodexLanes =
        flags["max-codex-lanes"] !== undefined
          ? parseIntFlag(flags["max-codex-lanes"], "max-codex-lanes", { min: 0, max: 16 })
          : DEFAULT_MAX_CODEX_LANES;
      const caller = flags.caller ?? "auto";
      if (!VALID_CALLERS.includes(caller)) {
        throw new Error(`--caller must be one of ${VALID_CALLERS.join(", ")}`);
      }
      const explicitRepoDir =
        flags["repo-dir"] !== undefined ? resolve(cwd, parseNonEmptyPathFlag(flags["repo-dir"], "repo-dir")) : null;
      const workRoot =
        flags["work-root"] !== undefined ? resolve(cwd, parseNonEmptyPathFlag(flags["work-root"], "work-root")) : null;
      const baseRef = flags["base-ref"] !== undefined ? parseBaseRefFlag(flags["base-ref"]) : null;
      const inferredRepoDir =
        explicitRepoDir ??
        findRepoRoot(dirname(filePath)) ??
        findRepoRoot(cwd) ??
        (basename(dirname(filePath)) === "docs" ? resolve(dirname(filePath), "..") : null);

      let boardClaims = [];
      let staleBoardClaims = [];
      let boardWarning = null;
      if (flags["board-json"] !== undefined) {
        const boardPath = resolve(cwd, parseNonEmptyPathFlag(flags["board-json"], "board-json"));
        const rawBoard = loadJsonFile(boardPath, "board JSON");
        const norm = normalizeBoardClaims(rawBoard, now);
        boardClaims = norm.active;
        staleBoardClaims = norm.stale;
      } else {
        const live = loadLiveBoard(boardScript, runScript, env, { nowMs: now });
        boardClaims = live.active;
        staleBoardClaims = live.stale;
        boardWarning = live.warning;
      }

      let budget;
      if (flags["budget-json"] !== undefined) {
        const budgetPath = resolve(cwd, parseNonEmptyPathFlag(flags["budget-json"], "budget-json"));
        const rawBudget = loadJsonFile(budgetPath, "budget JSON");
        budget = interpretBudget(rawBudget);
      } else {
        budget = loadLiveBudget(budgetScript, runScript);
      }

      let spineClaims = [];
      let spineClaimsWarning = null;
      if (flags["spine-claims-json"] !== undefined) {
        const path = resolve(cwd, parseNonEmptyPathFlag(flags["spine-claims-json"], "spine-claims-json"));
        spineClaims = spineClaimRows(loadJsonFile(path, "Spine claims JSON"));
        if (!spineClaims) throw new Error("Spine claims JSON must be an array or an object with a claims array");
      } else if (flags["spine-claims"] || env.SPINE_WORK_QUEUE_CLAIMS === "1") {
        const live = loadSpineActiveClaims({ spineCliPath, spawnFn, env });
        spineClaims = live.claims;
        spineClaimsWarning = live.warning;
      }

      const relQueueFile = resolveRepoRelativeQueueFile(filePath, cwd);
      const result = pickNextSlice({
        queue,
        maxLanes,
        activeLanes,
        activeCodexLanes,
        maxCodexLanes,
        boardClaims,
        staleBoardClaims,
        boardWarning,
        spineClaims,
        spineClaimsWarning,
        budget,
        nowMs: now,
        caller,
        baseRef,
        repoDir: inferredRepoDir,
        workRoot,
        spawnFn,
        ...(relQueueFile ? { queueFile: relQueueFile } : {}),
      });
      return emit(0, { file: filePath, ...result }, formatNextText(result));
    }

    if (cmd === "mark") {
      if (rest.length !== 2) return { code: 1, out: `mark requires <id> <status>\n${USAGE}` };
      const [id, status] = rest;
      const result = withQueueLock(filePath, () => {
        const queue = loadJsonFile(filePath, "work queue");
        const check = validateQueue(queue);
        if (!check.ok) {
          return { invalid: check.errors };
        }
        const { queue: updated, previousStatus, item } = markItem(queue, id, status, {
          note: flags.note,
          clearNote: flags["clear-note"] === true,
        });
        writeJsonAtomic(filePath, updated);
        return { invalid: null, previousStatus, item };
      });
      if (result.invalid) {
        return emit(
          1,
          { file: filePath, ok: false, errors: result.invalid },
          `Invalid work queue (${filePath}):\n${result.invalid.map((e) => `  - ${e}`).join("\n")}`,
        );
      }
      const { previousStatus, item } = result;
      const text = `Marked '${id}': ${previousStatus} -> ${item.status}${item.note ? ` (${item.note})` : ""}`;
      return emit(0, { file: filePath, ok: true, id, previousStatus, status: item.status, item }, text);
    }

    if (cmd === "add") {
      if (rest.length > 0) return { code: 1, out: `add uses flags, not positional arguments\n${USAGE}` };
      const rawAreas = flags.areas !== undefined ? flags.areas : flags.area;
      const rawFiles = flags.files !== undefined ? flags.files : flags["owned-files"];
      const areas = splitStrictCsv(rawAreas);
      const ownedFiles = splitStrictCsv(rawFiles);
      const dependsOn = splitStrictCsv(flags["depends-on"]);
      const priority =
        flags.priority !== undefined ? parseIntFlag(flags.priority, "priority", { min: 1, max: 1000 }) : undefined;

      const result = withQueueLock(
        filePath,
        () => {
          let queue;
          const existing = lstatSync(filePath, { throwIfNoEntry: false });
          if (!existing && flags.init === true) {
            queue = { schemaVersion: 1, defaultMaxLanes: 4, items: [] };
          } else {
            queue = loadJsonFile(filePath, "work queue");
            const check = validateQueue(queue);
            if (!check.ok) {
              return { invalid: check.errors };
            }
          }
          const { queue: updated, item } = addItem(queue, {
            id: flags.id,
            title: flags.title,
            repo: flags.repo,
            targetMachine: flags["target-machine"] ?? "spine",
            areas,
            ownedFiles,
            dependsOn,
            status: flags.status ?? "ready",
            preferredTeammate: flags["preferred-teammate"] ?? "auto",
            brief: flags.brief,
            priority,
            note: flags.note,
          });
          writeJsonAtomic(filePath, updated);
          return { invalid: null, item, total: updated.items.length };
        },
        { createDir: flags.init === true },
      );
      if (result.invalid) {
        return emit(
          1,
          { file: filePath, ok: false, errors: result.invalid },
          `Invalid work queue (${filePath}):\n${result.invalid.map((e) => `  - ${e}`).join("\n")}`,
        );
      }
      const { item, total } = result;
      const text = `Added '${item.id}' (${item.repo}, status=${item.status}) to ${filePath} (total=${total}).`;
      return emit(0, { file: filePath, ok: true, item, total }, text);
    }

    return { code: 1, out: `Unknown subcommand '${cmd}'\n${USAGE}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return emit(1, { file: filePath, ok: false, error: message }, `Error: ${message}`);
  }
}

const isMain = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(__filename) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
};

if (isMain()) {
  const res = runCli(process.argv.slice(2));
  process.stdout.write(`${res.out}\n`);
  process.exitCode = res.code;
}
