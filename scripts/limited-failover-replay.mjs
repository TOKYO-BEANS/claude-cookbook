#!/usr/bin/env node
// Replay harness for the limited-failover watcher (Cookbook, recipes/model-budget.md).
// Rebuilds each sanitized 17 Dec 2026 case as a T3 statev2 fixture, runs one watcher tick in
// dry-run mode, and scores it: "auto" (the watcher moves the thread), "mid-turn" (reported, moves
// when the turn ends) or "missed" (no action and no report). Usage:
//   node scripts/limited-failover-replay.mjs [--impl <path to limited-failover.mjs>] [--json]

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = resolve(HERE, "../plugins/cookbook/skills/cookbook/scripts");
export const FIXTURE = join(HERE, "fixtures", "limited-failover-2026-12-17-replay.json");
export const DEFAULT_IMPL = join(SCRIPTS, "limited-failover", "limited-failover.mjs");

const ms = (iso) => Date.parse(iso);

function peer(state, name, target, resetMs) {
  if (state === "drained") return { available: false, drained: true, why: `${name} limit is spent`, wait: resetMs ? { until: resetMs } : null, target: null };
  if (state === "near") return { available: false, drained: false, near: true, why: `${name} limit is nearly spent`, wait: null, target: null };
  return { available: true, drained: false, why: `${name} has capacity`, wait: null, target };
}

export function budgetFor(pools = {}, models, resets = {}) {
  const claudeNear = pools.claude === "near" || pools.claude === "drained";
  const claudeOk = pools.claude !== "drained";
  return {
    held: false,
    redeem: null,
    claudeNear,
    claude: { available: claudeOk, model: claudeOk ? "opus" : "wait", why: claudeOk ? "ok" : "Claude week is spent", target: claudeOk ? models.opus : null },
    fable: { available: claudeOk, target: claudeOk ? models.fable : null },
    gemini: peer(pools.gemini, "Gemini", models.gemini, resets.gemini),
    codex: peer(pools.codex, "Codex", models.codex, resets.codex),
    models,
  };
}

function buildDb(dbPath, c) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT, deleted_at TEXT);
    CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, provider_instance_id TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY, thread_id TEXT, ordinal INTEGER, provider TEXT, provider_instance_id TEXT, status TEXT, requested_at TEXT, completed_at TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_turn_items (run_id TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_messages (thread_id TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_runtime_requests (thread_id TEXT, status TEXT);
  `);
  const threadId = `mcp:replay-${c.id}`;
  db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?, NULL)").run("proj-replay", "Sample app", "/srv/replay/sample-app");
  const options = Object.entries(c.thread.options ?? {}).map(([id, value]) => ({ id, value }));
  const payload = {
    modelSelection: { instanceId: c.thread.provider, model: c.thread.model, options },
    worktreePath: `/srv/replay/sample-app-${c.id}`,
    ...(c.thread.pinned ? { pinnedAt: "2026-12-17T10:31:00Z" } : {}),
    ...(c.thread.snoozedUntil ? { snoozedUntil: c.thread.snoozedUntil } : {}),
  };
  db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)").run(threadId, "proj-replay", `Replay ${c.id}`, c.thread.provider, JSON.stringify(payload));
  db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES (?, ?)").run(threadId, JSON.stringify({ role: "user", text: "Replay job brief." }));
  for (const r of c.runs) {
    const runId = `run:thread:${encodeURIComponent(threadId)}:ordinal:${r.ordinal}`;
    const runModel = r.provider === "claudeAgent" ? { instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "effort", value: "high" }] } : payload.modelSelection;
    db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      runId, threadId, r.ordinal, r.provider, r.provider, r.status, r.requestedAt, r.completedAt ?? null,
      JSON.stringify({ modelSelection: runModel, ...(r.startedAt ? { startedAt: r.startedAt } : {}) }),
    );
    for (const text of r.assistant ?? []) db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?)").run(runId, JSON.stringify({ type: "assistant_message", status: "completed", text }));
    if (r.error) {
      db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?)").run(runId, JSON.stringify({ type: "error", status: "failed", title: "Usage limit reached", failure: r.error }));
    }
  }
  db.close();
  return threadId;
}

export async function replay({ impl = DEFAULT_IMPL, fixture = FIXTURE } = {}) {
  const { DEFAULT_MODELS } = await import(pathToFileURL(join(SCRIPTS, "model-budget.mjs")).href);
  const mod = await import(pathToFileURL(resolve(impl)).href);
  const { cases } = JSON.parse(readFileSync(fixture, "utf8"));
  const out = [];
  for (const c of cases) {
    const dir = mkdtempSync(join(tmpdir(), `lf-replay-${c.id}-`));
    try {
      const threadId = buildDb(join(dir, "statev2.sqlite"), c);
      const resets = {};
      for (const r of c.runs) {
        const key = r.provider === "codex" ? "codex" : r.provider === "antigravity" ? "gemini" : null;
        if (key && r.error?.resetAt) resets[key] = Math.max(resets[key] ?? 0, ms(r.error.resetAt));
      }
      const lines = [];
      await mod.main(["--dry-run", "--json", "--db", join(dir, "statev2.sqlite"), "--state-dir", join(dir, "state")], {
        home: dir,
        nowMs: ms(c.at),
        scriptsDir: SCRIPTS,
        budget: budgetFor(c.pools, DEFAULT_MODELS, resets),
        resolveOrigin: () => "TOKYO-BEANS/sample-app",
        startCheck: () => ({ ok: true, code: 0, output: "ok" }),
        log: (s) => lines.push(s),
        warn: () => {},
      });
      const summary = JSON.parse(lines.join("\n"));
      const act = summary.actions.find((a) => a.threadId === threadId);
      const skip = summary.skipped.find((s) => s.threadId === threadId);
      const outcome = act && /^(would_switch|would_move)$/.test(act.status) ? "auto" : skip?.code === "busy_on_drained" ? "mid-turn" : "missed";
      out.push({ id: c.id, expect: c.expect, outcome, to: act?.to?.providerInstanceId ?? null, kind: act?.kind ?? null, skip: skip?.code ?? null, source: c.source });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return out;
}

export function score(rows) {
  const auto = rows.filter((r) => r.outcome === "auto").length;
  const midTurn = rows.filter((r) => r.outcome === "mid-turn").length;
  const missed = rows.filter((r) => r.outcome === "missed").length;
  return { cases: rows.length, auto, midTurn, missed, ownerActionsNeeded: rows.length - auto };
}

const isDirect = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const args = process.argv.slice(2);
  const impl = args.includes("--impl") ? args[args.indexOf("--impl") + 1] : DEFAULT_IMPL;
  const rows = await replay({ impl });
  if (args.includes("--json")) console.log(JSON.stringify({ score: score(rows), rows }, null, 2));
  else {
    for (const r of rows) console.log(`${r.id} expect=${r.expect} outcome=${r.outcome}${r.to ? ` -> ${r.to}` : ""}${r.kind ? ` (${r.kind})` : ""}${r.skip ? ` [${r.skip}]` : ""}`);
    console.log(JSON.stringify(score(rows)));
  }
}
