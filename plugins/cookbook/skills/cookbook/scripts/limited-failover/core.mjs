// Pure decision, detection, trust-boundary, and anti-loop planner for mid-run `! Limited` failover
// (Cookbook, recipes/model-budget.md). Zero IO: imported by limited-failover.mjs and property tests.

import { isAbsolute } from "node:path";

export const MIN_FAILED_AGE_MS = 5_000;
export const MAX_FAILOVERS_PER_WINDOW = 2;
export const FAILOVER_WINDOW_MS = 4 * 3_600_000;
export const PROVIDER_COOLDOWN_MS = 30 * 60_000;
export const MAX_FAILOVERS_PER_TICK = 5;
export const MAX_CLI_ATTEMPTS_PER_RUN = 2;
export const STATE_RETENTION_MS = 14 * 86_400_000;
// Proactive drain sweep (owner 17 Dec 2026: "fix this long term", switch before the usage runs out).
export const NEAR_DRAIN_PCT = 95;
export const MAX_CONFIGURES_PER_TICK = 20;
export const EMPTY_RUN_MAX_MS = 60_000;
// A thread whose sweep move failed this many times in the window is left alone (no retry loop).
export const MAX_SWEEP_FAILURES_PER_WINDOW = 3;
// A continuation the watcher owes (its send failed, or its move went configure-only) is retried this many
// times, while the turn that ended on the spent pool is at most this old.
export const MAX_SEND_RETRIES = 2;
export const OWED_MAX_AGE_MS = 30 * 60_000;

export const SAFE_THREAD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{3,199}$/;
export const SAFE_OPTION_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const SAFE_OPTION_VAL_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const BUSY_RUN_STATUSES = new Set(["queued", "starting", "running", "waiting", "preparing"]);

const TOKYO_BEANS_REPO_RE = /^TOKYO-BEANS\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
const GITHUB_REMOTE_RE = /^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)TOKYO-BEANS\/([A-Za-z0-9][A-Za-z0-9._-]{0,99}?)(?:\.git)?\/?$/i;
const STACK_ATLAS_RE = /^TOKYO-BEANS\/Stack-Atlas$/i;
const BANNED_MODEL_RE = /\b(?:haiku|sonnet|flash|lite|carbon|hydrogen|sol|terra|luna|mini|nano|orchestrator)\b/i;
const ALLOWED_CLAUDE_MODEL_RE = /^claude-(?:fable|opus)-\d{1,3}(?:[.-]\d{1,3}){0,2}$/;
const ALLOWED_GEMINI_MODEL_RE = /^gemini-\d{1,3}(?:[.-]\d{1,3}){0,2}-[a-z]{2,20}$/;
const ALLOWED_CODEX_MODEL_RE = /^gpt-\d{1,3}(?:[.-]\d{1,3}){0,2}-astra$/;
const ALLOWED_CODEX_EFFORTS = new Set(["high", "xhigh", "max", "ultra", "persistent"]);

const CLAUDE_ONLY_PATTERNS = [
  /--claude-only\b/i,
  /\bclaude-only\b/i,
  /\bsecurity audit\b/i,
  /\bruns\/\d{4}-\d{2}-\d{2}\/texts\b/i,
  /\bstack-atlas-onboard\b/i,
  /\bsa-(?:review|release|triage|onboard|research)\b/i,
  /\bTOKYO-BEANS\/Stack-Atlas\b/i,
  /\b(?:untrusted|third-party)\s+(?:repo|repository|checkout|fork|dependency)\b/i,
];

const NO_CODEX_PATTERNS = [
  /--no-codex\b/i,
  /\bpinned-vet\.sh\b/i,
  /\bbinary-vet\.sh\b/i,
  /\bpinned-install\.sh\b/i,
  /\bupdates\.mjs\s+verify\b/i,
  /\bstack-updates\b.*\b(?:vet|vetting|verify|routine)\b/i,
];

const NON_LIMIT_ERROR_CLASSES = new Set(["permission_error", "provider_error", "transport_error", "auth_error", "cancelled", "interrupted"]);
const USAGE_LIMIT_CODES = new Set(["usagelimitexceeded", "usage_limit_exceeded", "rate_limit_exceeded", "quota_exceeded", "insufficient_quota"]);
const USAGE_LIMIT_MSG_RE = /\b(?:usage limit reached|out of credits|quota exceeded|usage limit exceeded|weekly limit.*(?:reached|exhausted|spent)|5-hour limit.*(?:reached|exhausted|spent)|hit your usage limit|individual quota reached|quota for this period)\b/i;
// Antigravity's mid-turn drain notice: an assistant message, while the turn keeps running (17 Dec 2026 replay).
export const QUOTA_NOTICE_RE = /\b(?:individual quota reached|usage limit reached|hit your usage limit|out of credits|quota for this period)\b/i;

export const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const cleanInline = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001F\u007F-\u009F\r\n]+/g, " ").trim().slice(0, max);
export const parseIsoMs = (raw) => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string" || !raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
};

export function normalizeProvider(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!s) return null;
  if (s === "codex" || s.startsWith("codex_") || s === "openai") return "codex";
  if (s === "antigravity" || s.startsWith("antigravity_") || s === "gemini" || s === "google") return "antigravity";
  if (s === "claudeagent" || s.startsWith("claudeagent_") || s === "claude" || s === "anthropic") return "claudeAgent";
  return null;
}

export function parseTokyoBeansRepo(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const m = TOKYO_BEANS_REPO_RE.exec(trimmed) ?? GITHUB_REMOTE_RE.exec(trimmed);
  return m ? `TOKYO-BEANS/${m[1]}` : null;
}

export function isAllowedFlagshipTarget(target) {
  if (!isObj(target) || typeof target.model !== "string" || typeof target.providerInstanceId !== "string") return false;
  if (BANNED_MODEL_RE.test(target.model)) return false;
  const prov = normalizeProvider(target.providerInstanceId);
  const opts = isObj(target.options) ? target.options : {};
  if (prov === "antigravity") return ALLOWED_GEMINI_MODEL_RE.test(target.model) && opts.thought_level === "high";
  if (prov === "codex") return ALLOWED_CODEX_MODEL_RE.test(target.model) && ALLOWED_CODEX_EFFORTS.has(opts.reasoningEffort);
  if (prov === "claudeAgent") return ALLOWED_CLAUDE_MODEL_RE.test(target.model) && opts.effort === "high";
  return false;
}

export function detectUsageLimitFailure(thread, latestRun, turnItems = [], { nowMs = Date.now(), minAgeMs = MIN_FAILED_AGE_MS } = {}) {
  if (!isObj(thread) || !isObj(latestRun)) return null;
  const threadId = thread.threadId ?? thread.id;
  if (typeof threadId !== "string" || !SAFE_THREAD_ID_RE.test(threadId)) return null;
  if (thread.deletedAt || thread.archivedAt || thread.settledAt || thread.pinnedAt || thread.parentThreadId || thread.activeRunId) return null;
  if (typeof thread.pendingRequestCount === "number" && thread.pendingRequestCount > 0) return null;
  const snoozedUntilMs = parseIsoMs(thread.snoozedUntil);
  if (snoozedUntilMs !== null && snoozedUntilMs > nowMs) return null;
  if (BUSY_RUN_STATUSES.has(latestRun.status) || latestRun.status !== "failed") return null;

  const completedAtMs = parseIsoMs(latestRun.completedAt) ?? parseIsoMs(latestRun.requestedAt);
  if (completedAtMs !== null && nowMs - completedAtMs < minAgeMs) return null;
  const failedProvider = normalizeProvider(latestRun.providerInstanceId ?? latestRun.provider ?? thread.providerInstanceId);
  if (!failedProvider) return null;

  const items = Array.isArray(turnItems) ? turnItems : [];
  let matched = null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!isObj(item) || item.type !== "error") continue;
    const failure = isObj(item.failure) ? item.failure : {};
    const cls = typeof failure.class === "string" ? failure.class.toLowerCase() : "";
    const code = typeof failure.code === "string" ? failure.code.toLowerCase() : "";
    const title = typeof item.title === "string" ? item.title : "";
    const msg = typeof failure.message === "string" ? failure.message : typeof item.text === "string" ? item.text : "";
    if (NON_LIMIT_ERROR_CLASSES.has(cls)) continue;
    if (cls === "usage_limit" || USAGE_LIMIT_CODES.has(code) || /^usage limit reached$/i.test(title.trim()) || (item.status === "failed" && USAGE_LIMIT_MSG_RE.test(msg))) {
      // Pool-wide evidence: a quota class, quota code or quota text. A bare rate_limit_exceeded may be a short
      // per-request throttle, so it moves this thread only and never marks the whole pool spent.
      const poolWide = cls === "usage_limit" || (USAGE_LIMIT_CODES.has(code) && code !== "rate_limit_exceeded") || /^usage limit reached$/i.test(title.trim()) || USAGE_LIMIT_MSG_RE.test(msg);
      matched = {
        poolWide,
        title: title || "Usage limit reached",
        code: typeof failure.code === "string" ? failure.code : "usage_limit",
        message: msg,
        resetAt: typeof failure.resetAt === "string" ? failure.resetAt : null,
        resetAtMs: parseIsoMs(failure.resetAt),
      };
      break;
    }
  }

  if (!matched && isObj(thread.limitRecovery)) {
    const hasExcluded = items.some((it) => isObj(it) && it.type === "error" && NON_LIMIT_ERROR_CLASSES.has(String(it.failure?.class ?? "").toLowerCase()));
    if (!hasExcluded) {
      const lr = thread.limitRecovery;
      const resetRaw = typeof lr.resetAt === "string" ? lr.resetAt : typeof lr.resumeAt === "string" ? lr.resumeAt : null;
      matched = {
        poolWide: false,
        title: "Usage limit reached",
        code: typeof lr.code === "string" ? lr.code : "limit_recovery",
        message: typeof lr.reason === "string" ? lr.reason : "Thread marked limited by T3 Code",
        resetAt: resetRaw,
        resetAtMs: parseIsoMs(resetRaw),
      };
    }
  }
  if (!matched) return null;

  const ms = isObj(latestRun.modelSelection) ? latestRun.modelSelection : isObj(thread.modelSelection) ? thread.modelSelection : null;
  const failedModel = typeof ms?.model === "string" ? ms.model : typeof thread.model === "string" ? thread.model : null;
  const fromOptions = Array.isArray(ms?.options)
    ? Object.fromEntries(ms.options.filter((o) => isObj(o) && typeof o.id === "string").map((o) => [o.id, o.value]))
    : isObj(ms?.options)
      ? { ...ms.options }
      : {};

  return {
    threadId,
    runId: latestRun.runId ?? latestRun.id,
    ordinal: latestRun.ordinal ?? null,
    failedProvider,
    failedModel,
    from: { providerInstanceId: latestRun.providerInstanceId ?? failedProvider, model: failedModel, options: fromOptions },
    completedAtMs,
    resetAt: matched.resetAt,
    resetAtMs: matched.resetAtMs,
    code: matched.code,
    reason: matched.message || matched.title,
    poolWide: matched.poolWide === true,
  };
}

export function classifyThreadScope({ repoSlug = null, workspaceRoot = null, worktreePath = null, title = "", firstUserMessage = "" }) {
  const checkoutDir = typeof worktreePath === "string" && worktreePath.trim()
    ? worktreePath.trim()
    : typeof workspaceRoot === "string" && workspaceRoot.trim()
      ? workspaceRoot.trim()
      : null;
  const normalizedRepo = parseTokyoBeansRepo(repoSlug);
  const text = `${String(title ?? "")}\n${String(firstUserMessage ?? "")}`;
  if (!normalizedRepo) {
    return { repoSlug: null, repoName: null, checkoutDir, ownRepo: false, allowGemini: false, allowCodex: false, claudeOnly: true, noCodex: true, why: "not a verified TOKYO-BEANS/* repository" };
  }
  const repoName = normalizedRepo.slice("TOKYO-BEANS/".length);
  if (STACK_ATLAS_RE.test(normalizedRepo)) {
    return { repoSlug: normalizedRepo, repoName, checkoutDir, ownRepo: true, allowGemini: false, allowCodex: false, claudeOnly: true, noCodex: true, why: "TOKYO-BEANS/Stack-Atlas stays Claude-only" };
  }
  if (CLAUDE_ONLY_PATTERNS.some((re) => re.test(text))) {
    return { repoSlug: normalizedRepo, repoName, checkoutDir, ownRepo: true, allowGemini: false, allowCodex: false, claudeOnly: true, noCodex: true, why: "thread brief/title matches Claude-only security/untrusted/Stack-Atlas boundary" };
  }
  const noCodex = NO_CODEX_PATTERNS.some((re) => re.test(text));
  if (!checkoutDir || !isAbsolute(checkoutDir)) {
    return { repoSlug: normalizedRepo, repoName, checkoutDir: null, ownRepo: true, allowGemini: false, allowCodex: false, claudeOnly: false, noCodex, why: "thread checkout path is missing or non-absolute (cannot run codex-start-check)" };
  }
  return {
    repoSlug: normalizedRepo,
    repoName,
    checkoutDir,
    ownRepo: true,
    allowGemini: true,
    allowCodex: !noCodex,
    claudeOnly: false,
    noCodex,
    why: noCodex ? "verified TOKYO-BEANS/* repo (--no-codex: Gemini or Claude only)" : "verified TOKYO-BEANS/* repo",
  };
}

export function inferThreadFit({ firstUserMessage = "", failedProvider = null, failedModel = null } = {}) {
  const m = /^Fit:\s*(standard|hard|neon|astra)\b/im.exec(String(firstUserMessage ?? ""));
  if (m) return m[1].toLowerCase();
  if (failedProvider === "codex") return "astra";
  if (failedProvider === "antigravity") return "neon";
  if (failedProvider === "claudeAgent") return typeof failedModel === "string" && /fable/i.test(failedModel) ? "hard" : "standard";
  return "standard";
}

export function pickFailoverTarget({ failedProvider, fit = "standard", scope, budget, excludedProviders = new Set() }) {
  const excluded = new Set(excludedProviders);
  if (failedProvider) excluded.add(failedProvider);
  const models = isObj(budget?.models) ? budget.models : {};
  // A target must have room in every window (owner 17 Dec 2026): never switch into a drained or nearly spent pool.
  const claudeAvail = budget?.claude?.available === true && budget?.held !== true && !budget?.redeem && budget?.claudeNear !== true;
  const fableAvail = claudeAvail && budget?.fable?.available === true;
  const geminiAvail = budget?.gemini?.available === true && budget?.gemini?.near !== true;
  const codexAvail = budget?.codex?.available === true && budget?.codex?.near !== true;

  const candidateFor = (prov) => {
    if (excluded.has(prov)) return null;
    if (prov === "antigravity") {
      if (!scope?.allowGemini || !geminiAvail) return null;
      const t = budget.gemini?.target ?? models.gemini;
      return isAllowedFlagshipTarget(t) ? t : null;
    }
    if (prov === "codex") {
      if (!scope?.allowCodex || !codexAvail) return null;
      const t = budget.codex?.target ?? models.codex;
      return isAllowedFlagshipTarget(t) ? t : null;
    }
    if (prov === "claudeAgent") {
      if (!claudeAvail) return null;
      const useFable = (fit === "hard" || fit === "astra") && fableAvail;
      const t = useFable ? (budget.fable?.target ?? models.fable) : (budget.claude?.target ?? models.opus);
      return isAllowedFlagshipTarget(t) ? t : null;
    }
    return null;
  };

  // Owner standing rule (17 Dec 2026): Codex Astra fails over to Gemini flagship high FIRST, then Claude high.
  const order =
    failedProvider === "codex"
      ? ["antigravity", "claudeAgent"]
      : failedProvider === "antigravity"
        ? ["codex", "claudeAgent"]
        : failedProvider === "claudeAgent"
          ? (fit === "hard" ? ["codex", "antigravity"] : ["antigravity", "codex"])
          : ["antigravity", "claudeAgent", "codex"];

  const ordered = order.map(candidateFor).filter(Boolean);
  if (ordered.length === 0) {
    const why =
      failedProvider === "claudeAgent" && !scope?.allowGemini && !scope?.allowCodex
        ? `waiting for Claude reset (${scope?.why ?? "Claude-only scope"})`
        : "no eligible fallback provider with fresh capacity (all remaining eligible providers are drained, excluded, or disallowed by scope)";
    return { target: null, alternatives: [], why };
  }
  const [target, ...alternatives] = ordered;
  return { target, alternatives, why: `${failedProvider} hit usage limit; fail over to ${target.label ?? target.model} (${scope?.why ?? "eligible"})` };
}

export function buildContinuationPrompt({ failedProvider, failedModel, target, repoSlug, resetAt = null }) {
  const fromDesc = failedModel ? `${cleanInline(failedProvider, 40)} (${cleanInline(failedModel, 80)})` : cleanInline(failedProvider, 40);
  const toDesc = cleanInline(target.label ?? target.model, 80);
  const resetNote = resetAt ? ` (resets ${cleanInline(resetAt, 40)})` : "";
  const lines = [
    `[Auto-failover: previous run on ${fromDesc} hit its usage limit${resetNote}. Switched in-place to ${toDesc} on this same worktree and branch.]`,
    "Continue the task from where the previous run stopped. Check `git status`, `git diff`, and recent commits/files first — do not redo completed work.",
  ];
  const safeRepo = parseTokyoBeansRepo(repoSlug);
  if (target.providerInstanceId !== "claudeAgent" && safeRepo) {
    lines.push(`Trust boundary already verified via \`codex-start-check.mjs ${safeRepo.split("/").pop()}\` before this switch; keep all global and project rules and stops intact.`);
  }
  lines.push("Finish verification, land via Spine Change (`spine bridge submit --wait` + `spine bridge sync --push-mirror --mirror-branch spine-mirror/main`), run `release-maintenance` if deployed/landed, and settle when complete.");
  return lines.join("\n");
}

export function buildUndoCommand({ threadId, from }) {
  const parts = ["t3", "thread", "configure"];
  if (from?.providerInstanceId && from?.model) {
    parts.push("--provider", from.providerInstanceId, "--model", from.model);
    if (isObj(from.options)) {
      for (const [k, v] of Object.entries(from.options)) {
        if (v !== undefined && v !== null) parts.push("--option", `${k}=${v}`);
      }
    }
  }
  parts.push(threadId);
  return parts.join(" ");
}

export function emptyState() {
  return { version: 1, handledRuns: {}, threads: {}, providerLimits: {} };
}

export function planFailovers({
  threads = [],
  projectsById = new Map(),
  runsByThread = new Map(),
  itemsByRun = new Map(),
  firstMsgByThread = new Map(),
  repoByCheckout = new Map(),
  budget,
  state = emptyState(),
  nowMs = Date.now(),
  onlyThreadId = null,
  minAgeMs = MIN_FAILED_AGE_MS,
  maxPerTick = MAX_FAILOVERS_PER_TICK,
  maxPerWindow = MAX_FAILOVERS_PER_WINDOW,
  windowMs = FAILOVER_WINDOW_MS,
  providerCooldownMs = PROVIDER_COOLDOWN_MS,
}) {
  const handledRuns = isObj(state?.handledRuns) ? state.handledRuns : {};
  const threadState = isObj(state?.threads) ? state.threads : {};
  const observedProviderLimits = {};
  for (const [prov, info] of Object.entries(isObj(state?.providerLimits) ? state.providerLimits : {})) {
    const untilMs = parseIsoMs(info?.untilMs ?? info?.resetAt);
    const seenAtMs = parseIsoMs(info?.seenAtMs);
    if ((untilMs !== null && untilMs > nowMs) || (untilMs === null && seenAtMs !== null && nowMs - seenAtMs < providerCooldownMs)) {
      observedProviderLimits[prov] = { untilMs, seenAtMs };
    }
  }

  // Any recent quota failure marks its pool, even when a later queued run hides it (17 Dec 2026 replay).
  // Only pool-wide evidence counts here; a throttle or T3's own limitRecovery flag moves that thread alone.
  for (const thread of threads) {
    for (const r of runsByThread.get(thread.threadId ?? thread.id) ?? []) {
      if (r.status !== "failed") continue;
      const f = detectUsageLimitFailure({ ...thread, activeRunId: null, pendingRequestCount: 0, settledAt: null, pinnedAt: null, snoozedUntil: null, parentThreadId: null }, r, itemsByRun.get(r.runId ?? r.id) ?? [], { nowMs, minAgeMs: 0 });
      if (!f || !f.poolWide) continue;
      const untilMs = f.resetAtMs ?? (f.completedAtMs !== null ? f.completedAtMs + providerCooldownMs : null);
      if (untilMs === null || untilMs <= nowMs) continue;
      if (!observedProviderLimits[f.failedProvider] || untilMs > (observedProviderLimits[f.failedProvider].untilMs ?? 0)) {
        observedProviderLimits[f.failedProvider] = { untilMs, seenAtMs: nowMs };
      }
    }
  }

  const detected = [];
  for (const thread of threads) {
    const threadId = thread.threadId ?? thread.id;
    if (onlyThreadId && threadId !== onlyThreadId) continue;
    const runs = runsByThread.get(threadId) ?? [];
    if (!runs.length) continue;
    const latestRun = runs[runs.length - 1];
    const runId = latestRun.runId ?? latestRun.id;
    const failure = detectUsageLimitFailure(thread, latestRun, itemsByRun.get(runId) ?? [], { nowMs, minAgeMs });
    if (!failure) continue;
    // Already off the failed provider (moved by the watcher, the sweep or the owner): no second switch here;
    // a continuation the watcher still owes comes from planOwedSends.
    const currentProv = normalizeProvider(thread.providerInstanceId ?? thread.modelSelection?.instanceId);
    if (currentProv && currentProv !== failure.failedProvider) continue;
    const untilMs = failure.resetAtMs ?? (failure.completedAtMs ? failure.completedAtMs + providerCooldownMs : nowMs + providerCooldownMs);
    if (failure.poolWide && (!observedProviderLimits[failure.failedProvider] || untilMs > (observedProviderLimits[failure.failedProvider].untilMs ?? 0))) {
      observedProviderLimits[failure.failedProvider] = { untilMs, seenAtMs: nowMs };
    }
    detected.push({ thread, runs, failure });
  }

  const globalExcluded = new Set(Object.keys(observedProviderLimits));
  const actions = [];
  const skipped = [];

  for (const { thread, runs, failure } of detected) {
    const { threadId, runId, failedProvider, failedModel } = failure;
    const prevRun = handledRuns[runId];
    if (prevRun?.status === "switched" || (prevRun?.attempts ?? 0) >= MAX_CLI_ATTEMPTS_PER_RUN) {
      skipped.push({ threadId, runId, failedProvider, code: "already_handled", why: `run ${runId} already handled (${prevRun.status})` });
      continue;
    }
    // Configure-only moves (drain sweep) do not count toward the cap: they send nothing and cannot loop a turn.
    const recentEvents = (Array.isArray(threadState[threadId]?.events) ? threadState[threadId].events : []).filter((ev) => typeof ev?.atMs === "number" && nowMs - ev.atMs < windowMs && ev.kind !== "configure");
    if (recentEvents.length >= maxPerWindow) {
      skipped.push({ threadId, runId, failedProvider, code: "max_failovers_reached", why: `thread already failed over ${recentEvents.length}/${maxPerWindow} times within ${Math.round(windowMs / 3_600_000)}h` });
      continue;
    }

    const excludedProviders = new Set(globalExcluded);
    excludedProviders.add(failedProvider);
    // Never back to a provider this thread left in the window, whichever kind of move it was.
    for (const ev of Array.isArray(threadState[threadId]?.events) ? threadState[threadId].events : []) {
      if (typeof ev?.atMs === "number" && nowMs - ev.atMs < windowMs && ev.fromProvider) excludedProviders.add(ev.fromProvider);
    }
    for (const r of runs) {
      if (r.status !== "failed") continue;
      const f = detectUsageLimitFailure({ ...thread, activeRunId: null, pendingRequestCount: 0, settledAt: null }, r, itemsByRun.get(r.runId ?? r.id) ?? [], { nowMs, minAgeMs: 0 });
      if (f && ((f.resetAtMs !== null && f.resetAtMs > nowMs) || (f.completedAtMs !== null && nowMs - f.completedAtMs < providerCooldownMs))) {
        excludedProviders.add(f.failedProvider);
      }
    }

    const project = projectsById.get(thread.projectId) ?? null;
    const checkoutDir = thread.worktreePath || project?.workspaceRoot || null;
    const repoSlug =
      parseTokyoBeansRepo(project?.repoSlug) ??
      parseTokyoBeansRepo(checkoutDir ? repoByCheckout.get(checkoutDir) : null) ??
      parseTokyoBeansRepo(project?.workspaceRoot ? repoByCheckout.get(project.workspaceRoot) : null);
    const firstUserMessage = firstMsgByThread.get(threadId) ?? "";
    const scope = classifyThreadScope({ repoSlug, workspaceRoot: project?.workspaceRoot ?? null, worktreePath: thread.worktreePath ?? null, title: thread.title ?? "", firstUserMessage });
    const fit = inferThreadFit({ firstUserMessage, failedProvider, failedModel });
    const pick = pickFailoverTarget({ failedProvider, fit, scope, budget, excludedProviders });
    if (!pick.target) {
      skipped.push({ threadId, runId, failedProvider, repoSlug: scope.repoSlug, code: "no_eligible_target", why: pick.why });
      continue;
    }
    if (actions.length >= maxPerTick) {
      skipped.push({ threadId, runId, failedProvider, repoSlug: scope.repoSlug, code: "tick_cap_reached", why: `deferred: max ${maxPerTick} failovers per tick` });
      continue;
    }
    actions.push({
      threadId,
      title: thread.title ?? "",
      runId,
      failedProvider,
      failedModel,
      from: failure.from,
      resetAt: failure.resetAt,
      fit,
      scope,
      target: pick.target,
      alternatives: pick.alternatives,
      why: pick.why,
      prompt: buildContinuationPrompt({ failedProvider, failedModel, target: pick.target, repoSlug: scope.repoSlug, resetAt: failure.resetAt }),
      undoCmd: buildUndoCommand({ threadId, from: failure.from }),
    });
  }

  return { actions, skipped, observedProviderLimits };
}

// Which pools are drained or nearly spent now: model-budget's readings plus limits the watcher saw itself.
export function poolPressure(budget, observedProviderLimits = {}, nowMs = Date.now()) {
  const peer = (st) => ({ near: st?.drained === true || st?.near === true, drained: st?.drained === true, resetAtMs: typeof st?.wait?.until === "number" ? st.wait.until : null, why: st?.why ?? null });
  const pools = {
    claudeAgent: { near: budget?.claudeNear === true, drained: budget?.claudeNear === true && budget?.claude?.available !== true, resetAtMs: null, why: budget?.claudeNear === true ? "Claude limit is nearly spent" : null },
    antigravity: peer(budget?.gemini),
    codex: peer(budget?.codex),
  };
  for (const [prov, info] of Object.entries(observedProviderLimits ?? {})) {
    if (!pools[prov]) continue;
    const untilMs = typeof info?.untilMs === "number" ? info.untilMs : null;
    if (untilMs !== null && untilMs <= nowMs) continue;
    pools[prov] = { near: true, drained: true, resetAtMs: untilMs ?? pools[prov].resetAtMs, why: `${prov} hit its usage limit in a recent turn` };
  }
  return pools;
}

const optionsObject = (ms) =>
  Array.isArray(ms?.options)
    ? Object.fromEntries(ms.options.filter((o) => isObj(o) && typeof o.id === "string").map((o) => [o.id, o.value]))
    : isObj(ms?.options)
      ? { ...ms.options }
      : {};

// Proactive sweep: every unsettled top-level thread whose provider is drained or nearly spent moves to a
// provider with room before its next turn. Idle threads switch in place; a turn that ended on the drained
// pool (quota notice, or an empty turn that lost its message) also gets a continuation. A thread mid-turn
// cannot be switched from outside T3 Code (CLI refuses: "has an active turn"), so it is reported and moved
// the moment its turn ends. Pinned and snoozed threads are only reconfigured, never messaged.
export function planDrainSweep({
  threads = [],
  projectsById = new Map(),
  runsByThread = new Map(),
  latestRunStats = new Map(),
  firstMsgByThread = new Map(),
  repoByCheckout = new Map(),
  budget,
  pools,
  state = emptyState(),
  nowMs = Date.now(),
  onlyThreadId = null,
  skipThreadIds = new Set(),
  itemsByRun = new Map(),
  excludedProviders = new Set(),
  sweepProviders = null,
  maxPerWindow = MAX_FAILOVERS_PER_WINDOW,
  windowMs = FAILOVER_WINDOW_MS,
  maxConfigures = MAX_CONFIGURES_PER_TICK,
  maxContinues = MAX_FAILOVERS_PER_TICK,
}) {
  const threadState = isObj(state?.threads) ? state.threads : {};
  const actions = [];
  const skipped = [];
  let configures = 0;
  let continues = 0;
  for (const thread of threads) {
    const threadId = thread.threadId ?? thread.id;
    if (onlyThreadId && threadId !== onlyThreadId) continue;
    if (typeof threadId !== "string" || !SAFE_THREAD_ID_RE.test(threadId) || skipThreadIds.has(threadId)) continue;
    if (thread.deletedAt || thread.archivedAt || thread.settledAt || thread.parentThreadId) continue;
    const prov = normalizeProvider(thread.providerInstanceId ?? thread.modelSelection?.instanceId);
    const pool = prov ? pools?.[prov] : null;
    if (!pool?.near) continue;
    // A pool first seen spent this tick has no turn facts or repo origin read yet: the next tick (30 s) moves it.
    if (sweepProviders instanceof Set && !sweepProviders.has(prov)) {
      skipped.push({ threadId, provider: prov, code: "newly_pressured", why: `${pool.why ?? prov}; moves on the next tick` });
      continue;
    }
    const failures = (Array.isArray(threadState[threadId]?.failures) ? threadState[threadId].failures : []).filter((f) => typeof f?.atMs === "number" && nowMs - f.atMs < windowMs);
    if (failures.length >= MAX_SWEEP_FAILURES_PER_WINDOW) {
      skipped.push({ threadId, provider: prov, code: "sweep_backoff", why: `${pool.why ?? prov}; ${failures.length} failed moves within ${Math.round(windowMs / 3_600_000)}h, left alone (last: ${cleanInline(failures[failures.length - 1]?.error ?? "error", 80)})` });
      continue;
    }
    const snoozedUntilMs = parseIsoMs(thread.snoozedUntil);
    const snoozed = snoozedUntilMs !== null && snoozedUntilMs > nowMs;
    if (snoozed && pool.resetAtMs !== null && snoozedUntilMs >= pool.resetAtMs) {
      skipped.push({ threadId, provider: prov, code: "snoozed_past_reset", why: "snoozed until after this pool resets" });
      continue;
    }
    const runs = runsByThread.get(threadId) ?? [];
    const latest = runs[runs.length - 1] ?? null;
    if (thread.activeRunId || (latest && BUSY_RUN_STATUSES.has(latest.status)) || (thread.pendingRequestCount ?? 0) > 0) {
      skipped.push({ threadId, provider: prov, code: "busy_on_drained", why: `${pool.why ?? prov}; mid-turn, moves when this turn ends (T3 Code cannot switch a running thread from outside)` });
      continue;
    }
    // Failed turns the reactive planner saw are in skipThreadIds; any other failed turn (pinned, or not a limit error) is only reconfigured.

    const project = projectsById.get(thread.projectId) ?? null;
    const checkoutDir = thread.worktreePath || project?.workspaceRoot || null;
    const repoSlug =
      parseTokyoBeansRepo(project?.repoSlug) ??
      parseTokyoBeansRepo(checkoutDir ? repoByCheckout.get(checkoutDir) : null) ??
      parseTokyoBeansRepo(project?.workspaceRoot ? repoByCheckout.get(project.workspaceRoot) : null);
    const firstUserMessage = firstMsgByThread.get(threadId) ?? "";
    const scope = classifyThreadScope({ repoSlug, workspaceRoot: project?.workspaceRoot ?? null, worktreePath: thread.worktreePath ?? null, title: thread.title ?? "", firstUserMessage });
    const ms = thread.modelSelection ?? null;
    const fromModel = typeof ms?.model === "string" ? ms.model : thread.model ?? null;
    const fit = inferThreadFit({ firstUserMessage, failedProvider: prov, failedModel: fromModel });
    const excl = new Set(excludedProviders);
    for (const [p, info] of Object.entries(pools ?? {})) if (info?.near) excl.add(p);
    const pick = pickFailoverTarget({ failedProvider: prov, fit, scope, budget, excludedProviders: excl });
    if (!pick.target) {
      skipped.push({ threadId, provider: prov, repoSlug: scope.repoSlug, code: "no_eligible_target", why: `${pool.why ?? prov}; ${pick.why}` });
      continue;
    }
    // The last turn ended on a spent pool (quota failure, quota notice, or an empty run): on this pool, or on
    // one the watcher itself moved the thread off for that very turn, recently. The move carries a continuation.
    const lastEvent = Array.isArray(threadState[threadId]?.events) ? threadState[threadId].events.at(-1) : null;
    const latestEndMs = parseIsoMs(latest?.completedAt) ?? parseIsoMs(latest?.requestedAt);
    const turnIsOurs = !!latest && (normalizeProvider(latest.providerInstanceId ?? latest.provider) === prov ||
      (lastEvent?.runId === (latest.runId ?? latest.id) && latestEndMs !== null && nowMs - latestEndMs < OWED_MAX_AGE_MS &&
        normalizeProvider(lastEvent.toProvider) === prov && !(lastEvent.toModel && fromModel && lastEvent.toModel !== fromModel)));
    const endedOnDrain = turnIsOurs && turnEndedOnDrain(thread, latest, latestRunStats.get(threadId) ?? null, itemsByRun.get(latest.runId ?? latest.id) ?? [], nowMs);
    let kind = endedOnDrain && !snoozed && !thread.pinnedAt ? "continue" : "configure";
    if (kind === "continue") {
      const recent = (Array.isArray(threadState[threadId]?.events) ? threadState[threadId].events : []).filter((ev) => typeof ev?.atMs === "number" && nowMs - ev.atMs < windowMs && ev.kind !== "configure");
      if (recent.length >= maxPerWindow || continues >= maxContinues) kind = "configure";
      if (latest && state?.handledRuns?.[latest.runId ?? latest.id]?.status === "switched") kind = "configure";
    }
    if (kind === "configure" && configures >= maxConfigures) {
      skipped.push({ threadId, provider: prov, code: "tick_cap_reached", why: `deferred: max ${maxConfigures} moves per tick` });
      continue;
    }
    if (kind === "continue") continues++;
    else configures++;
    const from = { providerInstanceId: thread.providerInstanceId ?? ms?.instanceId ?? prov, model: fromModel, options: optionsObject(ms) };
    const why = `${pool.why ?? `${prov} is nearly spent`}; move to ${pick.target.label ?? pick.target.model} before the next turn (${scope.why})`;
    actions.push({
      kind,
      threadId,
      title: thread.title ?? "",
      runId: latest?.runId ?? latest?.id ?? null,
      failedProvider: prov,
      failedModel: fromModel,
      from,
      resetAt: pool.resetAtMs !== null ? new Date(pool.resetAtMs).toISOString() : null,
      fit,
      scope,
      target: pick.target,
      alternatives: pick.alternatives,
      why,
      prompt: kind === "continue" ? buildContinuationPrompt({ failedProvider: prov, failedModel: fromModel, target: pick.target, repoSlug: scope.repoSlug, resetAt: pool.resetAtMs !== null ? new Date(pool.resetAtMs).toISOString() : null }) : null,
      undoCmd: buildUndoCommand({ threadId, from }),
    });
  }
  return { actions, skipped };
}

// A completed turn that ended on a provider's quota notice ("Individual quota reached") is pool-wide
// evidence too: the provider said so, though the turn did not fail (17 Dec 2026 review).
export function quotaNoticeLimits({ threads = [], runsByThread = new Map(), latestRunStats = new Map(), nowMs = Date.now(), providerCooldownMs = PROVIDER_COOLDOWN_MS }) {
  const out = {};
  for (const t of threads) {
    const tid = t.threadId ?? t.id;
    if (latestRunStats.get(tid)?.quotaNotice !== true) continue;
    const rs = runsByThread.get(tid) ?? [];
    const last = rs[rs.length - 1];
    if (!last || last.status !== "completed") continue;
    const prov = normalizeProvider(last.providerInstanceId ?? last.provider ?? t.providerInstanceId);
    const endMs = parseIsoMs(last.completedAt);
    if (!prov || endMs === null || nowMs - endMs >= providerCooldownMs) continue;
    const untilMs = endMs + providerCooldownMs;
    if (!out[prov] || untilMs > out[prov].untilMs) out[prov] = { untilMs, seenAtMs: nowMs };
  }
  return out;
}

// Did this ended turn stop on a spent pool? A quota failure, a quota notice, or an empty run (lost notice).
export function turnEndedOnDrain(thread, run, stats, items, nowMs = Date.now()) {
  if (!isObj(run)) return false;
  if (run.status === "failed") {
    return !!detectUsageLimitFailure({ ...thread, activeRunId: null, pendingRequestCount: 0, settledAt: null, pinnedAt: null, snoozedUntil: null, parentThreadId: null }, run, items, { nowMs, minAgeMs: 0 });
  }
  if (run.status !== "completed") return false;
  return stats?.quotaNotice === true || (stats?.assistantCount === 0 && typeof stats?.durationMs === "number" && stats.durationMs <= EMPTY_RUN_MAX_MS);
}

// Continuations the watcher still owes, worked out each tick (no saved queue): the watcher moved this thread
// for its last turn, that turn ended on a spent pool, the thread now sits on a pool with room, idle, not
// pinned or snoozed, and no continuation for that turn went through yet. Covers a send that failed after the
// switch took and a sweep move that the continuation cap turned configure-only.
export function planOwedSends({ threads = [], projectsById = new Map(), runsByThread = new Map(), itemsByRun = new Map(), latestRunStats = new Map(), repoByCheckout = new Map(), pools = {}, state = emptyState(), nowMs = Date.now(), onlyThreadId = null, maxPerWindow = MAX_FAILOVERS_PER_WINDOW, windowMs = FAILOVER_WINDOW_MS }) {
  const actions = [];
  const skipped = [];
  const threadState = isObj(state?.threads) ? state.threads : {};
  for (const t of threads) {
    const tid = t.threadId ?? t.id;
    if (onlyThreadId && tid !== onlyThreadId) continue;
    const events = Array.isArray(threadState[tid]?.events) ? threadState[tid].events : [];
    const last = events[events.length - 1];
    if (!last) continue;
    const rs = runsByThread.get(tid) ?? [];
    const latest = rs[rs.length - 1] ?? null;
    const runId = latest?.runId ?? latest?.id ?? null;
    if (!latest || runId === null || last.runId !== runId) continue;
    const handled = state?.handledRuns?.[runId];
    if (handled?.status === "switched") continue;
    if (t.deletedAt || t.archivedAt || t.settledAt || t.parentThreadId) continue;
    const snoozedMs = parseIsoMs(t.snoozedUntil);
    if (t.pinnedAt || (snoozedMs !== null && snoozedMs > nowMs)) continue;
    if (t.activeRunId || BUSY_RUN_STATUSES.has(latest.status) || (t.pendingRequestCount ?? 0) > 0) continue;
    const endMs = parseIsoMs(latest.completedAt) ?? parseIsoMs(latest.requestedAt);
    if (endMs === null || nowMs - endMs >= OWED_MAX_AGE_MS) continue;
    const runProv = normalizeProvider(latest.providerInstanceId ?? latest.provider);
    const cur = normalizeProvider(t.providerInstanceId ?? t.modelSelection?.instanceId);
    if (!cur || cur === runProv || pools?.[cur]?.near) continue; // not moved yet, or its pool is low: the reactive planner or the sweep owns it
    if (!turnEndedOnDrain(t, latest, latestRunStats.get(tid) ?? null, itemsByRun.get(runId) ?? [], nowMs)) continue;
    // Still where the watcher put it: a thread the owner moved again by hand is theirs.
    const curModel = typeof t.modelSelection?.model === "string" ? t.modelSelection.model : t.model ?? null;
    if (normalizeProvider(last.toProvider) !== cur || (last.toModel && curModel && last.toModel !== curModel)) {
      skipped.push({ threadId: tid, runId, code: "owed_send_owner_moved", why: "moved again since the watcher's switch; the owner's choice is left alone" });
      continue;
    }
    if ((handled?.sendRetries ?? 0) >= MAX_SEND_RETRIES) {
      skipped.push({ threadId: tid, runId, code: "owed_send_given_up", why: `continuation for this turn failed ${MAX_SEND_RETRIES + 1} times` });
      continue;
    }
    const recent = events.filter((ev) => typeof ev?.atMs === "number" && nowMs - ev.atMs < windowMs && ev.kind !== "configure");
    if (recent.length >= maxPerWindow) {
      skipped.push({ threadId: tid, runId, code: "max_failovers_reached", why: `thread already continued ${recent.length}/${maxPerWindow} times within ${Math.round(windowMs / 3_600_000)}h` });
      continue;
    }
    const ms = t.modelSelection ?? null;
    const target = { providerInstanceId: t.providerInstanceId ?? ms?.instanceId ?? cur, model: typeof ms?.model === "string" ? ms.model : t.model ?? null, options: optionsObject(ms) };
    if (!isAllowedFlagshipTarget(target)) {
      skipped.push({ threadId: tid, runId, code: "owed_send_not_flagship", why: "current model is not an allowed flagship High+ target" });
      continue;
    }
    const project = projectsById.get(t.projectId) ?? null;
    const checkoutDir = t.worktreePath || project?.workspaceRoot || null;
    const repoSlug = parseTokyoBeansRepo(project?.repoSlug) ?? parseTokyoBeansRepo(checkoutDir ? repoByCheckout.get(checkoutDir) : null);
    actions.push({
      kind: "send",
      source: "owed",
      threadId: tid,
      title: t.title ?? "",
      runId,
      failedProvider: cur,
      target,
      prompt: buildContinuationPrompt({ failedProvider: runProv, failedModel: null, target, repoSlug, resetAt: null }),
      why: "send the continuation still owed for the turn that ended on the spent pool",
    });
  }
  return { actions, skipped };
}

// One watcher tick, pure: the reactive plan for failed turns, continuations still owed, then the proactive drain sweep.
export function planTick({ snapshot, repoByCheckout = new Map(), budget, state = emptyState(), nowMs = Date.now(), onlyThreadId = null, minAgeMs = MIN_FAILED_AGE_MS, maxPerTick = MAX_FAILOVERS_PER_TICK, sweepProviders = null }) {
  const plan = planFailovers({ ...snapshot, repoByCheckout, budget, state, nowMs, onlyThreadId, minAgeMs, maxPerTick });
  const noticed = quotaNoticeLimits({ ...snapshot, latestRunStats: snapshot.latestRunStats ?? new Map(), nowMs });
  const observed = { ...plan.observedProviderLimits };
  for (const [p, info] of Object.entries(noticed)) if (!observed[p] || info.untilMs > (observed[p].untilMs ?? 0)) observed[p] = info;
  const providerLimits = { ...(isObj(state?.providerLimits) ? state.providerLimits : {}), ...observed };
  const pools = poolPressure(budget, providerLimits, nowMs);
  const owed = planOwedSends({ ...snapshot, latestRunStats: snapshot.latestRunStats ?? new Map(), repoByCheckout, pools, state, nowMs, onlyThreadId });
  const sweep = planDrainSweep({
    ...snapshot,
    latestRunStats: snapshot.latestRunStats ?? new Map(),
    repoByCheckout,
    budget,
    pools,
    state,
    nowMs,
    onlyThreadId,
    skipThreadIds: new Set([...plan.actions, ...plan.skipped, ...owed.actions].map((a) => a.threadId)),
    excludedProviders: new Set(Object.keys(observed)),
    sweepProviders,
    maxContinues: maxPerTick,
  });
  return {
    actions: [...owed.actions, ...plan.actions.map((a) => ({ ...a, kind: "continue", source: "reactive" })), ...sweep.actions.map((a) => ({ ...a, source: "sweep" }))],
    skipped: [...owed.skipped, ...plan.skipped, ...sweep.skipped],
    observedProviderLimits: observed,
    providerLimits,
    pools,
  };
}
