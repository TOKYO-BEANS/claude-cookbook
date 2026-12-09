// The decision of the Codex start gate (codex-start-gate.mjs runs it as a PreToolUse hook):
// before T3's delegate_task, create_threads or t3_thread_launch starts an agent that is not
// plainly Claude, the Codex start check must pass (skills/cookbook/scripts/
// codex-start-check.mjs, recipes/codex.md). A start it refuses, cannot check or cannot read
// is denied. Its words are fixed: nothing from the brief, the checkout or GitHub is repeated.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { REASONS, checkStart, plainRepoName } from "../skills/cookbook/scripts/codex-start-check.mjs";

export const DENIALS = {
  refused: "Codex is not started here:",
  brief: "Codex is not started: the brief needs exactly one line of the form Repository: TOKYO-BEANS/<name>, at the start of a line, with the plain repository name from the task.",
  checkout: "Not started: an agent that is not plainly Claude starts only in a checked TOKYO-BEANS/* checkout (no other project, other machine, scratch folder, unchecked worktree, or unknown field; t3_thread_launch is allowed only for Antigravity on this checked checkout or origin/main with startFromOrigin: true).",
  unread: "Codex is not started: the start check's hook could not read this call.",
  fallback: "A piece this stops goes to a cookbook:review subagent (recipes/codex.md).",
};
export const NOTE = "Codex start check: passed. The Cookbook Codex reads is not main's version: do not lean on a page changed since (recipes/codex.md).";

const STARTERS = /__(delegate_task|create_threads|t3_thread_launch)$/;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const given = (v) => v !== undefined && v !== null;
export const deny = (why) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `${why} ${DENIALS.fallback}` } });

class Unread extends Error {}

// The keys each call has today. A call or a thread with any other key is not `known`: a new
// key may name a provider or move the agent to another folder, so such a start is neither
// taken for Claude nor taken to run in this thread's own checkout.
const DELEGATE_KEYS = ["task", "target", "isolation", "mode", "role", "runtimeMode", "interactionMode", "timeoutMs", "title", "clientRequestId"];
const BATCH_KEYS = ["threads", "clientRequestId"];
const THREAD_KEYS = ["prompt", "target", "title", "runtimeMode", "interactionMode"];
const LAUNCH_KEYS = ["title", "message", "attachments", "clientRequestId", "delegatedFrom", "environmentId", "interactionMode", "modelSelection", "projectId", "runtimeMode", "scratch", "workspaceStrategy"];
const onlyKeys = (object, keys) => Object.keys(object).every((key) => keys.includes(key));

// Only a target that names nothing (it inherits this Claude session) or names Claude and a
// Claude model is left alone. Everything else is treated as non-Claude, and so is a target
// with a key this hook does not know: it may name a provider.
const TARGET_KEYS = new Set(["providerInstanceId", "driverKind", "model", "options", "environmentId", "projectId"]);
function plainlyClaude(target) {
  if (!given(target)) return true;
  if (!isObject(target) || !Object.keys(target).every((key) => TARGET_KEYS.has(key))) return false;
  const ids = [target.providerInstanceId, target.driverKind].filter(given);
  if (!ids.every((id) => typeof id === "string" && /^claudeAgent(_[0-9a-f-]{1,64})?$/.test(id))) return false;
  return !given(target.model) || (typeof target.model === "string" && /^claude-[a-z0-9.-]{1,60}$/.test(target.model));
}

// Antigravity running an explicit Gemini model (for automatic Claude->Gemini failover via t3_thread_launch).
function plainlyAntigravity(target) {
  if (!isObject(target) || !Object.keys(target).every((key) => TARGET_KEYS.has(key))) return false;
  const ids = [target.providerInstanceId, target.driverKind].filter(given);
  if (!ids.length || !ids.every((id) => typeof id === "string" && /^antigravity(_[0-9a-f-]{1,64})?$/.test(id))) return false;
  return typeof target.model === "string" && /^gemini-[a-z0-9.-]{1,60}$/.test(target.model);
}

function normPath(p) {
  if (typeof p !== "string" || !p || /^[\\/]{2}/.test(p)) return null;
  const win = /^[A-Za-z]:[\\/]/.test(p);
  if (!win && !isAbsolute(p)) return null;
  const out = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") return null;
    out.push(seg);
  }
  return win ? out.join("/").toLowerCase() : `/${out.join("/")}`;
}

const SAFE_ORIGIN_REF = /^origin\/(main|master|HEAD)$/;
const SAFE_BRANCH = /^[A-Za-z0-9._/-]{1,120}$/;

function allowedAntigravityWorkspace(ws, checkout) {
  if (ws === undefined) return { ok: true, kind: "root" };
  if (!isObject(ws)) return { ok: false };
  if (ws.type === "root") return onlyKeys(ws, ["type"]) ? { ok: true, kind: "root" } : { ok: false };
  if (ws.type === "existing_worktree") {
    if (!onlyKeys(ws, ["type", "worktreePath"])) return { ok: false };
    const a = normPath(ws.worktreePath);
    const b = normPath(checkout);
    return a !== null && b !== null && a === b ? { ok: true, kind: "existing" } : { ok: false };
  }
  if (ws.type === "worktree") {
    if (!onlyKeys(ws, ["type", "baseRef", "startFromOrigin", "branch"])) return { ok: false };
    if (ws.startFromOrigin !== true || typeof ws.baseRef !== "string" || !SAFE_ORIGIN_REF.test(ws.baseRef)) return { ok: false };
    if (ws.branch !== undefined) {
      if (typeof ws.branch !== "string" || !SAFE_BRANCH.test(ws.branch) || ws.branch.includes("..") || ws.branch.startsWith("/") || ws.branch.startsWith("-") || ws.branch.endsWith("/")) {
        return { ok: false };
      }
    }
    return { ok: true, kind: "origin-worktree" };
  }
  return { ok: false };
}

const hasDotDot = (p) => p.split(/[\\/]/).includes("..");
const badPointer = (p) => !p || /[\0\r\n]/.test(p) || /^[\\/]{2}/.test(p);

// Inspect .git on disk (walking up from realpath(checkout), without executing git) to locate
// the main checkout root of a linked worktree and its common gitDir. Fails closed ({ invalid: true })
// on missing paths, symlinks, UNC pointers, directory .git/commondir, symlink+.. traversals,
// or malformed gitfiles.
export function inspectGit(checkout) {
  if (typeof checkout !== "string" || !checkout || /^[\\/]{2}/.test(checkout)) return { invalid: true };
  const rootSt = lstatSync(checkout, { throwIfNoEntry: false });
  if (!rootSt || !rootSt.isDirectory()) return { invalid: true };
  let dir;
  try {
    dir = realpathSync(checkout);
  } catch {
    return { invalid: true };
  }
  if (/^[\\/]{2}/.test(dir)) return { invalid: true };
  while (true) {
    const dotGit = join(dir, ".git");
    const st = lstatSync(dotGit, { throwIfNoEntry: false });
    if (st) {
      if (st.isDirectory()) {
        if (lstatSync(join(dotGit, "commondir"), { throwIfNoEntry: false }) !== undefined) return { invalid: true };
        return { gitDir: dotGit, worktreeGitDir: dotGit, mainRoot: dir };
      }
      if (!st.isFile() || st.size > 4096) return { invalid: true };
      const text = readFileSync(dotGit, "utf8");
      const m = /^gitdir:\s*(.+?)\r?\n?$/.exec(text);
      if (!m) return { invalid: true };
      const raw = m[1].trim();
      if (badPointer(raw) || hasDotDot(raw)) return { invalid: true };
      const rawPath = isAbsolute(raw) ? raw : join(dir, raw);
      const gst = lstatSync(rawPath, { throwIfNoEntry: false });
      if (!gst || !gst.isDirectory()) return { invalid: true };
      let gitdir;
      try {
        gitdir = realpathSync(rawPath);
      } catch {
        return { invalid: true };
      }
      if (badPointer(gitdir)) return { invalid: true };
      const worktreesDir = dirname(gitdir);
      const commonDir = dirname(worktreesDir);
      if (basename(worktreesDir) !== "worktrees" || basename(commonDir) !== ".git") return { invalid: true };
      const wst = lstatSync(worktreesDir, { throwIfNoEntry: false });
      const cst = lstatSync(commonDir, { throwIfNoEntry: false });
      if (!wst?.isDirectory() || !cst?.isDirectory()) return { invalid: true };
      let realCommon;
      try {
        realCommon = realpathSync(commonDir);
      } catch {
        return { invalid: true };
      }
      const normRealCommon = normPath(realCommon);
      if (normRealCommon === null) return { invalid: true };
      // Verify commondir (if present) points strictly to realCommon with no symlink+.. redirection.
      const commonFile = join(gitdir, "commondir");
      const cfSt = lstatSync(commonFile, { throwIfNoEntry: false });
      if (cfSt !== undefined) {
        if (!cfSt.isFile() || cfSt.size > 4096) return { invalid: true };
        const cfRaw = readFileSync(commonFile, "utf8").trim();
        if (badPointer(cfRaw)) return { invalid: true };
        let cfTarget;
        if (cfRaw === "../..") {
          try {
            cfTarget = realpathSync(join(gitdir, "..", ".."));
          } catch {
            return { invalid: true };
          }
        } else if (isAbsolute(cfRaw) && !hasDotDot(cfRaw)) {
          try {
            cfTarget = realpathSync(cfRaw);
          } catch {
            return { invalid: true };
          }
        } else {
          return { invalid: true };
        }
        const normCf = normPath(cfTarget);
        if (normCf === null || normCf !== normRealCommon) return { invalid: true };
      }
      return { gitDir: realCommon, worktreeGitDir: gitdir, mainRoot: dirname(realCommon) };
    }
    const parent = dirname(dir);
    if (parent === dir) return { invalid: true };
    dir = parent;
  }
}

const STANDARD_ORIGIN_FETCH = "+refs/heads/*:refs/remotes/origin/*";
const SAFE_SECTIONS = new Set(["core", "remote", "branch", "user", "pull", "push", "merge", "diff", "gc", "pack", "rerere", "status", "color", "commit", "tag", "init", "submodule"]);
const SAFE_CORE_KEYS = new Set(["repositoryformatversion", "filemode", "bare", "logallrefupdates", "ignorecase", "precomposeunicode", "autocrlf", "symlinks", "eol", "longpaths", "fscache", "quotepath", "safecrlf"]);
const SAFE_ORIGIN_KEYS = new Set(["url", "fetch", "pushurl", "tagopt", "prune", "prunetags", "skipfetchall"]);

// Read the [remote "origin"] url from gitDir/config without running git, using strict
// section and key allowlists. Fails closed (null) on non-plain files, worktree-local config
// (config.worktree), any section outside SAFE_SECTIONS (e.g. include/includeIf/url/http/
// extensions/credential/protocol/fetch), backslash escapes or legacy dot syntax, unsafe
// [core] or [remote "origin"] keys (e.g. sshCommand, vcs, proxy, uploadpack, mirror),
// backslash continuations, duplicate/quoted/commented URLs, or missing/non-standard fetch.
export function readOriginUrl(gitDir, worktreeGitDir = null) {
  if (lstatSync(join(gitDir, "config.worktree"), { throwIfNoEntry: false }) !== undefined) return null;
  if (worktreeGitDir && worktreeGitDir !== gitDir && lstatSync(join(worktreeGitDir, "config.worktree"), { throwIfNoEntry: false }) !== undefined) return null;
  const cfg = join(gitDir, "config");
  const st = lstatSync(cfg, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size > 262144) return null;
  let section = null; // "origin" | "core" | "other"
  const urls = [];
  let fetches = 0;
  for (const raw of readFileSync(cfg, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[")) {
      const sec = /^\[([^\]]+)\](?:\s*[#;].*)?$/.exec(line);
      if (!sec) return null; // inline key or malformed section header
      const hdr = sec[1].trim();
      if (hdr.includes("\\")) return null; // backslash escapes in subsection headers (e.g. [remote "\origin"])
      const secName = hdr.split(/\s+/)[0].toLowerCase();
      if (!SAFE_SECTIONS.has(secName)) return null; // blocks include, includeIf, url, extensions, http, dot-syntax, etc.
      if (secName === "remote") {
        const remoteSub = /^remote\s+"([^"]+)"$/i.exec(hdr);
        if (!remoteSub) return null;
        section = remoteSub[1] === "origin" ? "origin" : "other";
      } else if (secName === "core") {
        if (!/^core$/i.test(hdr)) return null;
        section = "core";
      } else {
        section = "other";
      }
      continue;
    }
    if (section === "core") {
      if (raw.trimEnd().endsWith("\\")) return null;
      const kv = /^([A-Za-z0-9-]+)(?:\s*=|\s*(?:[#;].*)?$)/.exec(line);
      if (!kv || !SAFE_CORE_KEYS.has(kv[1].toLowerCase())) return null;
    } else if (section === "origin") {
      if (raw.trimEnd().endsWith("\\")) return null;
      const kv = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(line);
      if (!kv) return null;
      const key = kv[1].toLowerCase();
      if (!SAFE_ORIGIN_KEYS.has(key)) return null;
      const val = kv[2].trim();
      if (key === "url") {
        if (!val || /["'#;\s\\]/.test(val)) return null;
        urls.push(val);
      } else if (key === "fetch") {
        if (val !== STANDARD_ORIGIN_FETCH) return null;
        fetches += 1;
      }
    }
  }
  return urls.length === 1 && fetches >= 1 ? urls[0] : null;
}

const originMatchesRepo = (url, repo) => {
  if (typeof url !== "string") return false;
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:)TOKYO-BEANS\/([A-Za-z0-9._-]+?)(?:\.git)?$/i.exec(url);
  return m !== null && m[1] === repo && url.includes(`TOKYO-BEANS/${repo}`);
};

// The agents one call would start: who runs each, its brief, whether the call holds known
// keys only, and whether it runs in this thread's own checkout (or an allowed Antigravity
// t3_thread_launch workspace).
function startsOf(tool, toolInput, checkout) {
  if (!isObject(toolInput)) throw new Unread();
  if (tool === "delegate_task") {
    const shared = toolInput.isolation === undefined || toolInput.isolation === "shared";
    return [{ target: toolInput.target, brief: toolInput.task, known: onlyKeys(toolInput, DELEGATE_KEYS), here: shared, launchWs: null }];
  }
  if (tool === "create_threads") {
    if (!Array.isArray(toolInput.threads) || !toolInput.threads.every(isObject)) throw new Unread();
    const known = onlyKeys(toolInput, BATCH_KEYS);
    return toolInput.threads.map((t) => ({ target: t.target, brief: t.prompt, known: known && onlyKeys(t, THREAD_KEYS), here: true, launchWs: null }));
  }
  // modelSelection names the same things under its own keys. With any other key in it the
  // selection is passed on as it is, and plainlyClaude/plainlyAntigravity refuse it for that key.
  const selection = toolInput.modelSelection;
  const plain = isObject(selection) && Object.keys(selection).every((key) => ["provider", "instanceId", "model", "options"].includes(key));
  const target = plain ? { providerInstanceId: selection.instanceId, driverKind: selection.provider, model: selection.model } : selection;
  const launchElsewhere = given(toolInput.environmentId) || given(toolInput.projectId) || (given(toolInput.scratch) && toolInput.scratch !== false);
  const ws = !launchElsewhere && plain && plainlyAntigravity(target) ? allowedAntigravityWorkspace(toolInput.workspaceStrategy, checkout) : { ok: false };
  return [{ target, brief: toolInput.message, known: onlyKeys(toolInput, LAUNCH_KEYS), here: ws.ok, launchWs: ws.ok ? ws.kind : null }];
}

function repoOf(brief) {
  if (typeof brief !== "string") return null;
  const named = brief.split(/\r?\n/).filter((line) => line.startsWith("Repository:"));
  if (named.length !== 1) return null;
  const repo = named[0].startsWith("Repository: TOKYO-BEANS/") ? named[0].slice("Repository: TOKYO-BEANS/".length) : null;
  return plainRepoName(repo) ? repo : null;
}

function refusal(check, repo, checkout, maxMs) {
  let result;
  try {
    result = check(maxMs === undefined ? { repo, checkout } : { repo, checkout, maxMs });
  } catch {
    result = null;
  }
  if (result?.start === true && result.cookbook === "same") return { ok: true };
  if (result?.start === true && result.cookbook === "differs") return { ok: true, note: true };
  const reason = result?.start === false && Object.hasOwn(REASONS, result.reason) ? result.reason : "failed";
  return { ok: false, why: `${DENIALS.refused} ${REASONS[reason]}.` };
}

const SHARED_BUDGET_MS = 120_000; // leaves margin below hooks.json's 150 s timeout when root + worktree both check

// null: the call goes ahead. Otherwise the hook's output.
export function decide({ input, env = {}, check = checkStart, readGit = inspectGit, readOrigin = readOriginUrl, now = Date.now, maxBudgetMs = SHARED_BUDGET_MS }) {
  try {
    if (!isObject(input) || typeof input.tool_name !== "string") throw new Unread();
    const tool = STARTERS.exec(input.tool_name)?.[1];
    if (!tool) return null;
    const checkout = [env.CLAUDE_PROJECT_DIR, input.cwd].find((dir) => typeof dir === "string" && dir !== "");
    let note = false;
    const answers = new Map(); // one check per (repo, checkout) pair
    const checkDir = (repo, dir, maxMs) => {
      const k = `${repo}\0${dir}`;
      if (!answers.has(k)) answers.set(k, refusal(check, repo, dir, maxMs));
      return answers.get(k);
    };
    for (const start of startsOf(tool, input.tool_input, checkout)) {
      if (start.known && plainlyClaude(start.target)) continue;
      const elsewhere = isObject(start.target) && (given(start.target.environmentId) || given(start.target.projectId));
      if (elsewhere || !start.known || !start.here || !checkout) return deny(DENIALS.checkout);
      const repo = repoOf(start.brief);
      if (repo === null) return deny(DENIALS.brief);
      let secondMaxMs;
      if (start.launchWs === "root" || start.launchWs === "origin-worktree") {
        const gitInfo = readGit(checkout);
        if (!gitInfo || gitInfo.invalid) return deny(DENIALS.checkout);
        if (start.launchWs === "origin-worktree") {
          if (!originMatchesRepo(readOrigin(gitInfo.gitDir, gitInfo.worktreeGitDir), repo)) return deny(DENIALS.checkout);
        }
        if (start.launchWs === "root") {
          const normMain = normPath(gitInfo.mainRoot);
          const normHere = normPath(checkout);
          if (normMain === null || normHere === null) return deny(DENIALS.checkout);
          if (normMain !== normHere) {
            const startedAt = now();
            const rootAns = checkDir(repo, gitInfo.mainRoot);
            if (!rootAns.ok) return deny(rootAns.why);
            note ||= rootAns.note === true;
            const elapsed = Math.max(0, now() - startedAt);
            if (elapsed >= maxBudgetMs) return deny(`${DENIALS.refused} ${REASONS.failed}.`);
            if (elapsed > 0) secondMaxMs = maxBudgetMs - elapsed;
          }
        }
      }
      const answer = checkDir(repo, checkout, secondMaxMs);
      if (!answer.ok) return deny(answer.why);
      note ||= answer.note === true;
    }
    return note ? { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: NOTE } } : null;
  } catch {
    return deny(DENIALS.unread);
  }
}
