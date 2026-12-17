#!/usr/bin/env node
// Automatic mid-run `! Limited` failover watcher CLI for T3 Code (Cookbook, recipes/model-budget.md).
// Zero AI quota: reads T3 statev2.sqlite (read-only) and cached model-budget.mjs readings,
// runs codex-start-check.mjs before any non-Claude switch, executes in-place `t3 thread configure`
// + `t3 thread send` (preserving worktree/branch & native full_thread_summary handoff), and logs
// an audit + 1-step undo command to ~/.local/share/claude-cookbook/limited-failover/log.jsonl.
//
// Usage:
//   node limited-failover.mjs [--dry-run] [--json] [--thread <id>] [--db <path>] [--state-dir <path>] [--max-per-tick <N>]

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  BUSY_RUN_STATUSES,
  MAX_FAILOVERS_PER_TICK,
  MIN_FAILED_AGE_MS,
  NEAR_DRAIN_PCT,
  QUOTA_NOTICE_RE,
  PROVIDER_COOLDOWN_MS,
  SAFE_OPTION_KEY_RE,
  SAFE_OPTION_VAL_RE,
  SAFE_THREAD_ID_RE,
  STATE_RETENTION_MS,
  buildContinuationPrompt,
  emptyState,
  isAllowedFlagshipTarget,
  isObj,
  normalizeProvider,
  parseIsoMs,
  parseTokyoBeansRepo,
  planTick,
  poolPressure,
} from "./core.mjs";

export * from "./core.mjs";

const safeJsonParse = (raw) => {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

function resolveCookbookScriptsDir(home = homedir()) {
  const sibling = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (existsSync(join(sibling, "model-budget.mjs")) && existsSync(join(sibling, "codex-start-check.mjs"))) return sibling;
  const pluginsRoot = join(home, ".claude", "plugins");
  const candidate = join(pluginsRoot, "marketplaces", "claude-cookbook", "plugins", "cookbook", "skills", "cookbook", "scripts");
  if (!existsSync(join(candidate, "model-budget.mjs")) || !existsSync(join(candidate, "codex-start-check.mjs"))) {
    throw new Error("cannot locate Cookbook scripts directory (model-budget.mjs / codex-start-check.mjs)");
  }
  const rel = relative(realpathSync(pluginsRoot), realpathSync(candidate));
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("refusing Cookbook scripts directory outside ~/.claude/plugins");
  return realpathSync(candidate);
}

function safeReadJson(filePath, maxBytes = 1_000_000) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let fd;
  try {
    if (noFollow === 0 && lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
    fd = openSync(filePath, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > maxBytes || st.nlink !== 1) return null;
    if (typeof process.getuid === "function" && (st.uid !== process.getuid() || (st.mode & 0o002) !== 0)) return null;
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, got);
      if (n === 0) break;
      got += n;
    }
    return safeJsonParse(buf.toString("utf8", 0, got));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function writeJsonAtomicLocal(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, filePath);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function pruneState(state, nowMs) {
  const out = emptyState();
  for (const [runId, entry] of Object.entries(state?.handledRuns ?? {})) {
    if (typeof entry?.atMs === "number" && nowMs - entry.atMs < STATE_RETENTION_MS) out.handledRuns[runId] = entry;
  }
  for (const [tid, entry] of Object.entries(state?.threads ?? {})) {
    const events = (Array.isArray(entry?.events) ? entry.events : []).filter((ev) => typeof ev?.atMs === "number" && nowMs - ev.atMs < STATE_RETENTION_MS);
    const failures = (Array.isArray(entry?.failures) ? entry.failures : []).filter((f) => typeof f?.atMs === "number" && nowMs - f.atMs < STATE_RETENTION_MS).slice(-10);
    const pendingSend = entry?.pendingSend && typeof entry.pendingSend.atMs === "number" && nowMs - entry.pendingSend.atMs < STATE_RETENTION_MS ? entry.pendingSend : null;
    if (events.length || failures.length || pendingSend) out.threads[tid] = { events, ...(failures.length ? { failures } : {}), ...(pendingSend ? { pendingSend } : {}) };
  }
  for (const [prov, info] of Object.entries(state?.providerLimits ?? {})) {
    const untilMs = parseIsoMs(info?.untilMs);
    const seenAtMs = parseIsoMs(info?.seenAtMs);
    if ((untilMs !== null && untilMs > nowMs) || (seenAtMs !== null && nowMs - seenAtMs < PROVIDER_COOLDOWN_MS)) out.providerLimits[prov] = info;
  }
  return out;
}

export async function readT3Snapshot(dbPath, { onlyThreadId = null, providersOfInterest = null, nowMs = Date.now() } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const projectsById = new Map();
    for (const p of db.prepare("SELECT project_id, title, workspace_root FROM projection_projects WHERE deleted_at IS NULL").all()) {
      projectsById.set(p.project_id, { projectId: p.project_id, title: p.title, workspaceRoot: p.workspace_root, repoSlug: null });
    }
    const threadSql = onlyThreadId
      ? "SELECT thread_id, project_id, title, provider_instance_id, archived_at, deleted_at, payload_json FROM orchestration_v2_projection_threads WHERE thread_id = ?"
      : "SELECT thread_id, project_id, title, provider_instance_id, archived_at, deleted_at, payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL AND archived_at IS NULL";
    const threadRows = onlyThreadId ? db.prepare(threadSql).all(onlyThreadId) : db.prepare(threadSql).all();

    const threads = [];
    const candidateThreadIds = [];
    for (const row of threadRows) {
      const tp = safeJsonParse(row.payload_json) ?? {};
      if (tp.settledAt) continue;
      threads.push({
        threadId: row.thread_id,
        projectId: row.project_id,
        title: row.title ?? tp.title ?? "",
        providerInstanceId: row.provider_instance_id ?? tp.providerInstanceId ?? null,
        modelSelection: tp.modelSelection ?? null,
        model: tp.modelSelection?.model ?? null,
        worktreePath: tp.worktreePath ?? null,
        branch: tp.branch ?? null,
        parentThreadId: tp.lineage?.parentThreadId ?? tp.parentThreadId ?? null,
        activeRunId: null,
        pendingRequestCount: 0,
        settledAt: tp.settledAt ?? null,
        archivedAt: row.archived_at ?? tp.archivedAt ?? null,
        deletedAt: row.deleted_at ?? tp.deletedAt ?? null,
        pinnedAt: tp.pinnedAt ?? null,
        snoozedUntil: tp.snoozedUntil ?? null,
        limitRecovery: tp.limitRecovery ?? null,
      });
      candidateThreadIds.push(row.thread_id);
    }

    const runsByThread = new Map();
    const itemsByRun = new Map();
    const firstMsgByThread = new Map();

    if (candidateThreadIds.length > 0) {
      const ph = candidateThreadIds.map(() => "?").join(",");
      try {
        const reqRows = db.prepare(`SELECT thread_id, COUNT(*) AS cnt FROM orchestration_v2_projection_runtime_requests WHERE thread_id IN (${ph}) AND status = 'pending' GROUP BY thread_id`).all(...candidateThreadIds);
        const pendingMap = new Map(reqRows.map((r) => [r.thread_id, Number(r.cnt) || 0]));
        for (const t of threads) t.pendingRequestCount = pendingMap.get(t.threadId) ?? 0;
      } catch {
        // optional in minimal fixtures
      }

      const failedRunIds = [];
      for (const r of db.prepare(`SELECT run_id, thread_id, ordinal, provider, provider_instance_id, status, requested_at, completed_at, payload_json FROM orchestration_v2_projection_runs WHERE thread_id IN (${ph}) ORDER BY thread_id ASC, ordinal ASC`).all(...candidateThreadIds)) {
        const rp = safeJsonParse(r.payload_json) ?? {};
        const run = {
          runId: r.run_id,
          threadId: r.thread_id,
          ordinal: r.ordinal,
          provider: r.provider,
          providerInstanceId: r.provider_instance_id ?? rp.providerInstanceId ?? r.provider,
          status: r.status,
          requestedAt: r.requested_at,
          startedAt: typeof rp.startedAt === "string" ? rp.startedAt : null,
          completedAt: r.completed_at,
          modelSelection: rp.modelSelection ?? null,
        };
        if (!runsByThread.has(r.thread_id)) runsByThread.set(r.thread_id, []);
        runsByThread.get(r.thread_id).push(run);
        if (r.status === "failed") failedRunIds.push(r.run_id);
      }
      // A busy run counts only when no later run has ended: T3 can leave a stale "queued" run behind
      // a newer finished one (17 Dec 2026 replay), which would hide the thread from the watcher forever.
      for (const [tid, rs] of runsByThread) {
        let laterEnded = false;
        for (let i = rs.length - 1; i >= 0; i--) {
          if (BUSY_RUN_STATUSES.has(rs[i].status)) {
            if (!laterEnded) {
              const th = threads.find((x) => x.threadId === tid);
              if (th && !th.activeRunId) th.activeRunId = rs[i].runId;
            }
          } else {
            laterEnded = true;
          }
        }
        if (rs.length && rs.some((r, i) => BUSY_RUN_STATUSES.has(r.status) && rs.slice(i + 1).some((x) => !BUSY_RUN_STATUSES.has(x.status)))) {
          runsByThread.set(tid, rs.filter((r, i) => !(BUSY_RUN_STATUSES.has(r.status) && rs.slice(i + 1).some((x) => !BUSY_RUN_STATUSES.has(x.status)))));
        }
      }

      if (failedRunIds.length > 0) {
        const rph = failedRunIds.map(() => "?").join(",");
        for (const it of db.prepare(`SELECT run_id, payload_json FROM orchestration_v2_projection_turn_items WHERE run_id IN (${rph}) AND payload_json LIKE '%"type":"error"%' ORDER BY rowid ASC`).all(...failedRunIds)) {
          const p = safeJsonParse(it.payload_json);
          if (!p) continue;
          if (!itemsByRun.has(it.run_id)) itemsByRun.set(it.run_id, []);
          itemsByRun.get(it.run_id).push(p);
        }
        for (const t of threads) {
          const rs = runsByThread.get(t.threadId) ?? [];
          if (!rs.length || rs[rs.length - 1].status !== "failed") continue;
          try {
            for (const m of db.prepare("SELECT payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ? ORDER BY rowid ASC LIMIT 5").all(t.threadId)) {
              const p = safeJsonParse(m.payload_json);
              if (p?.role === "user" && typeof p.text === "string" && p.text.trim()) {
                firstMsgByThread.set(t.threadId, p.text.slice(0, 4000));
                break;
              }
            }
          } catch {
            // optional in minimal fixtures
          }
        }
      }
    }

    // Latest-turn facts for idle threads on a drained or nearly spent pool (proactive sweep).
    const latestRunStats = new Map();
    const interest = providersOfInterest instanceof Set ? providersOfInterest : null;
    {
      for (const t of threads) {
        if (t.parentThreadId || t.activeRunId) continue;
        const rs = runsByThread.get(t.threadId) ?? [];
        const last = rs[rs.length - 1];
        // Pressured pools need every idle thread's latest turn; any other pool only recent turns (a fresh quota notice).
        const onInterest = !!interest && interest.has(normalizeProvider(t.providerInstanceId ?? t.modelSelection?.instanceId));
        const endMs = parseIsoMs(last?.completedAt);
        if (!onInterest && !(last?.status === "completed" && endMs !== null && nowMs - endMs < PROVIDER_COOLDOWN_MS)) continue;
        if (last && last.status === "completed") {
          try {
            let assistantCount = 0;
            let quotaNotice = false;
            for (const it of db.prepare(`SELECT payload_json FROM orchestration_v2_projection_turn_items WHERE run_id = ? AND payload_json LIKE '%"type":"assistant_message"%'`).all(last.runId)) {
              const p = safeJsonParse(it.payload_json);
              if (!p || p.type !== "assistant_message") continue;
              assistantCount++;
              if (typeof p.text === "string" && QUOTA_NOTICE_RE.test(p.text)) quotaNotice = true;
            }
            const startMs = parseIsoMs(last.startedAt) ?? parseIsoMs(last.requestedAt);
            const endMs = parseIsoMs(last.completedAt);
            latestRunStats.set(t.threadId, { assistantCount, quotaNotice, durationMs: startMs !== null && endMs !== null ? endMs - startMs : null });
          } catch {
            // optional in minimal fixtures
          }
        }
        if (onInterest && !firstMsgByThread.has(t.threadId)) {
          try {
            for (const m of db.prepare("SELECT payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ? ORDER BY rowid ASC LIMIT 5").all(t.threadId)) {
              const p = safeJsonParse(m.payload_json);
              if (p?.role === "user" && typeof p.text === "string" && p.text.trim()) {
                firstMsgByThread.set(t.threadId, p.text.slice(0, 4000));
                break;
              }
            }
          } catch {
            // optional in minimal fixtures
          }
        }
      }
    }

    return { threads, projectsById, runsByThread, itemsByRun, firstMsgByThread, latestRunStats };
  } finally {
    db.close();
  }
}

export function resolveGitOrigin(dir, spawnFn = spawnSync) {
  if (!dir || !isAbsolute(dir) || !existsSync(dir)) return null;
  const r = spawnFn("git", ["-C", dir, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 5000 });
  return r.status === 0 ? parseTokyoBeansRepo(String(r.stdout ?? "").trim()) : null;
}

export function runCodexStartCheck({ scriptsDir, repoName, checkoutDir, spawnFn = spawnSync }) {
  const r = spawnFn(process.execPath, [join(scriptsDir, "codex-start-check.mjs"), repoName, checkoutDir], { encoding: "utf8", timeout: 25_000 });
  return { ok: r.status === 0 || r.status === 3, code: r.status, output: String(r.stdout || r.stderr || "").trim().slice(0, 300) };
}

export async function loadBudgetSnapshot({ scriptsDir, home = homedir(), nowMs = Date.now() }) {
  const mod = await import(pathToFileURL(join(scriptsDir, "model-budget.mjs")).href);
  const r = await mod.readUsage({ home, now: nowMs, cacheOnly: true });
  const models = r.models ?? mod.DEFAULT_MODELS;
  if (r.usage) {
    const d = mod.decide(r.usage, nowMs, { gemini: r.gemini?.usage ?? null, codex: r.codex?.usage ?? null, models, fit: "standard" });
    const live = (w) => isObj(w) && typeof w.used === "number" && (typeof w.resetsAt !== "number" || w.resetsAt > nowMs);
    const claudeNear = (live(r.usage.week) && r.usage.week.used >= NEAR_DRAIN_PCT) || (live(r.usage.session) && r.usage.session.used >= NEAR_DRAIN_PCT);
    return { ...d, claudeNear };
  }
  return {
    held: false,
    redeem: null,
    claudeNear: false,
    claude: { available: false, model: "wait", why: r.error ?? "Claude usage unknown", target: null },
    fable: { available: false, target: null },
    gemini: mod.geminiStatus(r.gemini?.usage ?? null, nowMs, models),
    codex: mod.codexStatus(r.codex?.usage ?? null, nowMs, models),
    models,
  };
}

export function applyInPlaceFailover({ threadId, target, prompt, t3Bin = "t3", spawnFn = spawnSync, skipConfigure = false }) {
  if (typeof threadId !== "string" || !SAFE_THREAD_ID_RE.test(threadId)) return { ok: false, step: "validate", error: "invalid threadId" };
  if (skipConfigure) {
    if (typeof prompt !== "string" || !prompt) return { ok: false, step: "validate", error: "send-only needs a prompt" };
    return sendPrompt({ threadId, prompt, t3Bin, spawnFn });
  }
  if (!isAllowedFlagshipTarget(target)) return { ok: false, step: "validate", error: "target failed flagship High+ validation" };
  const cfgArgs = ["thread", "configure", "--provider", target.providerInstanceId, "--model", target.model];
  if (isObj(target.options)) {
    for (const [k, v] of Object.entries(target.options)) {
      const sv = String(v ?? "");
      if (SAFE_OPTION_KEY_RE.test(k) && SAFE_OPTION_VAL_RE.test(sv)) cfgArgs.push("--option", `${k}=${sv}`);
    }
  }
  cfgArgs.push(threadId);
  const cfg = spawnFn(t3Bin, cfgArgs, { encoding: "utf8", timeout: 20_000 });
  if (cfg.status !== 0) return { ok: false, step: "configure", error: `t3 thread configure failed (exit ${cfg.status}): ${String(cfg.stderr || cfg.stdout || "").trim().slice(0, 240)}` };
  // The CLI prints a refusal yet exits 0 when the thread has an active turn: verify the switch took.
  if (/has an active turn/i.test(String(cfg.stdout ?? "") + String(cfg.stderr ?? ""))) return { ok: false, step: "configure", error: "thread has an active turn" };
  if (prompt === null || prompt === undefined) return { ok: true, step: "configured" };
  return sendPrompt({ threadId, prompt, t3Bin, spawnFn });
}

function sendPrompt({ threadId, prompt, t3Bin, spawnFn }) {
  const send = spawnFn(t3Bin, ["thread", "send", threadId, prompt], { encoding: "utf8", timeout: 25_000 });
  if (send.status !== 0) return { ok: false, step: "send", error: `t3 thread send failed (exit ${send.status}): ${String(send.stderr || send.stdout || "").trim().slice(0, 240)}` };
  if (/has an active turn/i.test(String(send.stdout ?? "") + String(send.stderr ?? ""))) return { ok: false, step: "send", error: "thread has an active turn" };
  return { ok: true, step: "sent" };
}

function parseArgs(argv) {
  const out = { dryRun: false, json: false, thread: null, db: null, stateDir: null, maxPerTick: MAX_FAILOVERS_PER_TICK, t3Bin: "t3", help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--json") out.json = true;
    else if (a === "-h" || a === "--help") out.help = true;
    else if (a === "--thread") out.thread = argv[++i] ?? null;
    else if (a === "--db") out.db = argv[++i] ?? null;
    else if (a === "--state-dir") out.stateDir = argv[++i] ?? null;
    else if (a === "--t3-bin") out.t3Bin = argv[++i] ?? "t3";
    else if (a === "--max-per-tick") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error("--max-per-tick must be an integer 1..20");
      out.maxPerTick = n;
    } else throw new Error(`unknown flag: ${a}`);
  }
  return out;
}

export async function main(args, opts = {}) {
  let cli;
  try {
    cli = parseArgs(args);
  } catch (err) {
    (opts.warn ?? console.error)(`limited-failover: ${err.message}`);
    return 2;
  }
  if (cli.help) {
    (opts.log ?? console.log)("usage: limited-failover.mjs [--dry-run] [--json] [--thread <id>] [--db <path>] [--state-dir <path>] [--max-per-tick <N>]");
    return 0;
  }

  const home = opts.home ?? homedir();
  const nowMs = opts.nowMs ?? Date.now();
  const dbPath = cli.db ?? opts.db ?? join(home, ".t3", "userdata", "statev2.sqlite");
  const stateDir = cli.stateDir ?? opts.stateDir ?? join(home, ".local", "share", "claude-cookbook", "limited-failover");
  const log = opts.log ?? console.log;
  const warn = opts.warn ?? console.error;
  const spawnFn = opts.spawnFn ?? spawnSync;
  const scriptsDir = opts.scriptsDir ?? resolveCookbookScriptsDir(home);

  const budget = opts.budget ?? (await loadBudgetSnapshot({ scriptsDir, home, nowMs }));
  const statePath = join(stateDir, "state.json");
  const state = pruneState(safeReadJson(statePath) ?? emptyState(), nowMs);
  const pools0 = poolPressure(budget, state.providerLimits, nowMs);
  const providersOfInterest = new Set(Object.entries(pools0).filter(([, p]) => p.near).map(([k]) => k));

  let snapshot;
  try {
    snapshot = await (opts.readSnapshot ?? readT3Snapshot)(dbPath, { onlyThreadId: cli.thread, providersOfInterest, nowMs });
  } catch (err) {
    const msg = `limited-failover: T3 state unreadable (${err?.code ?? err?.message ?? "error"})`;
    if (cli.json) log(JSON.stringify({ ok: false, error: msg, actions: [], skipped: [] }));
    else warn(msg);
    return 0;
  }

  const repoByCheckout = new Map();
  const resolveOriginFn = opts.resolveOrigin ?? ((dir) => resolveGitOrigin(dir, spawnFn));
  for (const t of snapshot.threads) {
    const rs = snapshot.runsByThread.get(t.threadId) ?? [];
    const failedLatest = rs.length > 0 && rs[rs.length - 1].status === "failed";
    const onPressuredPool = !t.parentThreadId && providersOfInterest.has(normalizeProvider(t.providerInstanceId ?? t.modelSelection?.instanceId));
    if (!failedLatest && !onPressuredPool) continue;
    const proj = snapshot.projectsById.get(t.projectId);
    for (const dir of [t.worktreePath, proj?.workspaceRoot]) {
      if (dir && !repoByCheckout.has(dir)) repoByCheckout.set(dir, resolveOriginFn(dir));
    }
  }

  const tick = planTick({ snapshot, repoByCheckout, budget, state, nowMs, onlyThreadId: cli.thread, minAgeMs: opts.minAgeMs ?? MIN_FAILED_AGE_MS, maxPerTick: cli.maxPerTick, sweepProviders: providersOfInterest });
  state.providerLimits = tick.providerLimits;
  const threadEntry = (tid) => (state.threads[tid] = { events: [], ...(state.threads[tid] ?? {}) });
  const noteFailure = (act, step, error) => {
    if (act.kind === "send" || act.source === "reactive") return;
    const e = threadEntry(act.threadId);
    e.failures = [...(Array.isArray(e.failures) ? e.failures : []), { atMs: nowMs, kind: act.kind, step, error: String(error ?? "").slice(0, 240) }].slice(-10);
  };
  if (!cli.dryRun) {
    for (const s of tick.skipped) if (s.drop && state.threads[s.threadId]) delete state.threads[s.threadId].pendingSend;
  }
  const { pools } = tick;
  const allActions = tick.actions;
  const allSkipped = tick.skipped;

  const results = [];
  const startCheckFn = opts.startCheck ?? ((arg) => runCodexStartCheck({ scriptsDir, ...arg, spawnFn }));
  const applyFn = opts.applyFailover ?? ((arg) => applyInPlaceFailover({ ...arg, t3Bin: cli.t3Bin, spawnFn }));

  for (const act of allActions) {
    let chosen = act.kind === "send" ? act.target : null;
    let deniedReason = null;
    for (const cand of act.kind === "send" ? [] : [act.target, ...act.alternatives]) {
      if (cand.providerInstanceId === "claudeAgent") {
        chosen = cand;
        break;
      }
      if (!act.scope.repoName || !act.scope.checkoutDir) {
        deniedReason = "missing verified TOKYO-BEANS repo or checkoutDir for start check";
        continue;
      }
      const check = startCheckFn({ repoName: act.scope.repoName, checkoutDir: act.scope.checkoutDir });
      if (check.ok) {
        chosen = cand;
        break;
      }
      deniedReason = `codex-start-check denied ${cand.providerInstanceId} (exit ${check.code}): ${check.output}`;
    }
    if (!chosen) {
      results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, status: "blocked", why: deniedReason ?? "start check denied" });
      if (!cli.dryRun) noteFailure(act, "start_check", deniedReason ?? "start check denied");
      continue;
    }

    const prompt =
      act.kind === "configure"
        ? null
        : act.kind === "send" || chosen === act.target
          ? act.prompt
          : buildContinuationPrompt({ failedProvider: act.failedProvider, failedModel: act.failedModel, target: chosen, repoSlug: act.scope.repoSlug, resetAt: act.resetAt });
    if (cli.dryRun) {
      results.push({ threadId: act.threadId, title: act.title, runId: act.runId, kind: act.kind, repo: act.scope.repoSlug, from: act.from, to: chosen, status: act.kind === "configure" ? "would_move" : act.kind === "send" ? "would_resend" : "would_switch", why: act.why, undoCmd: act.undoCmd });
      continue;
    }

    try {
      const recheck = await (opts.readSnapshot ?? readT3Snapshot)(dbPath, { onlyThreadId: act.threadId });
      const stillThread = recheck.threads.find((t) => t.threadId === act.threadId);
      const stillRuns = recheck.runsByThread.get(act.threadId) ?? [];
      const stillLatest = stillRuns[stillRuns.length - 1] ?? null;
      const changed =
        act.source === "reactive"
          ? !stillThread || stillThread.activeRunId || !stillLatest || stillLatest.runId !== act.runId || stillLatest.status !== "failed"
          : !stillThread ||
            stillThread.activeRunId ||
            (stillLatest?.runId ?? null) !== (act.runId ?? null) ||
            (stillLatest && BUSY_RUN_STATUSES.has(stillLatest.status)) ||
            normalizeProvider(stillThread.providerInstanceId ?? stillThread.modelSelection?.instanceId) !== act.failedProvider;
      if (changed) {
        results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, status: "skipped_changed", why: "thread state changed before failover" });
        continue;
      }
    } catch (err) {
      results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, status: "skipped_changed", why: `TOCTOU re-read failed (${err?.code ?? "error"})` });
      continue;
    }

    const applied = applyFn({ threadId: act.threadId, target: chosen, prompt, ...(act.kind === "send" ? { skipConfigure: true } : {}) });
    const prevAttempts = act.runId ? (state.handledRuns[act.runId]?.attempts ?? 0) : 0;
    const writeLog = (kind) => {
      mkdirSync(stateDir, { recursive: true });
      appendFileSync(join(stateDir, "log.jsonl"), `${JSON.stringify({ at: new Date(nowMs).toISOString(), kind, source: act.source, threadId: act.threadId, title: act.title, runId: act.runId, repo: act.scope?.repoSlug ?? null, from: act.from ?? null, to: { providerInstanceId: chosen.providerInstanceId, model: chosen.model, options: chosen.options }, reason: act.why, undoCmd: act.undoCmd ?? null })}\n`, { mode: 0o600 });
    };
    const addEvent = (kind) => {
      const e = threadEntry(act.threadId);
      e.events = [...(Array.isArray(e.events) ? e.events : []), { atMs: nowMs, runId: act.runId, kind, fromProvider: act.failedProvider, toProvider: chosen.providerInstanceId, toModel: chosen.model }];
    };
    if (applied.ok && act.kind === "send") {
      delete threadEntry(act.threadId).pendingSend;
      if (act.runId) state.handledRuns[act.runId] = { ...(state.handledRuns[act.runId] ?? {}), status: "switched", atMs: nowMs, attempts: prevAttempts + 1 };
      writeLog("send");
      results.push({ threadId: act.threadId, title: act.title, runId: act.runId, kind: act.kind, to: chosen, status: "resent", why: act.why });
    } else if (applied.ok) {
      // A sweep continuation that took over a handed-over retry settles it.
      if (act.kind === "continue" && state.threads[act.threadId]?.pendingSend) delete state.threads[act.threadId].pendingSend;
      if (act.runId && act.kind === "continue") {
        state.handledRuns[act.runId] = { status: "switched", atMs: nowMs, attempts: prevAttempts + 1, fromProvider: act.failedProvider, toProvider: chosen.providerInstanceId, toModel: chosen.model };
      }
      addEvent(act.kind);
      writeLog(act.kind);
      results.push({ threadId: act.threadId, title: act.title, runId: act.runId, kind: act.kind, repo: act.scope.repoSlug, from: act.from, to: chosen, status: act.kind === "configure" ? "moved" : "switched", why: act.why, undoCmd: act.undoCmd });
    } else if (act.kind === "send") {
      const e = threadEntry(act.threadId);
      if (e.pendingSend) e.pendingSend = { ...e.pendingSend, attempts: (e.pendingSend.attempts ?? 0) + 1, lastError: String(applied.error ?? "").slice(0, 240) };
      results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, status: "error", step: applied.step, error: applied.error });
    } else if (applied.step === "send") {
      // The switch took but the continuation did not: record the move (with undo) and retry the send next tick.
      if (act.runId) state.handledRuns[act.runId] = { status: "error", atMs: nowMs, attempts: prevAttempts + 1, step: "send", error: applied.error };
      addEvent("configure");
      writeLog("configure");
      threadEntry(act.threadId).pendingSend = { runId: act.runId, prompt, atMs: nowMs, attempts: 1, toProvider: normalizeProvider(chosen.providerInstanceId), target: chosen, lastError: String(applied.error ?? "").slice(0, 240) };
      results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, from: act.from, to: chosen, status: "moved_send_pending", step: applied.step, error: applied.error, undoCmd: act.undoCmd });
    } else {
      if (act.runId && act.kind === "continue") state.handledRuns[act.runId] = { status: "error", atMs: nowMs, attempts: prevAttempts + 1, error: applied.error };
      noteFailure(act, applied.step, applied.error);
      results.push({ threadId: act.threadId, runId: act.runId, kind: act.kind, status: "error", step: applied.step, error: applied.error });
    }
  }

  if (!cli.dryRun) {
    try {
      writeJsonAtomicLocal(statePath, pruneState(state, nowMs));
    } catch (err) {
      warn(`limited-failover: could not save state (${err?.code ?? err?.message ?? "error"})`);
    }
  }

  const summary = { ok: true, dryRun: cli.dryRun, at: new Date(nowMs).toISOString(), pools, actions: results, skipped: allSkipped };
  if (cli.json) {
    log(JSON.stringify(summary, null, 2));
  } else if (results.length === 0 && allSkipped.length === 0) {
    log("limited-failover: no limited threads");
  } else {
    for (const r of results) log(`limited-failover: ${r.status} ${r.threadId} (${r.from?.providerInstanceId ?? "?"} -> ${r.to?.label ?? r.to?.model ?? "?"}): ${r.why ?? r.error ?? ""}`);
    for (const s of allSkipped) log(`limited-failover: skip ${s.threadId} [${s.code}]: ${s.why}`);
  }
  return 0;
}

const isDirectRun = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
};

if (isDirectRun()) {
  process.exitCode = await main(process.argv.slice(2));
}
