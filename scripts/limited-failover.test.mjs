import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import { DEFAULT_MODELS } from "../plugins/cookbook/skills/cookbook/scripts/model-budget.mjs";
import * as core from "../plugins/cookbook/skills/cookbook/scripts/limited-failover/core.mjs";
import { applyInPlaceFailover, readT3Snapshot } from "../plugins/cookbook/skills/cookbook/scripts/limited-failover/limited-failover.mjs";
import { budgetFor } from "./limited-failover-replay.mjs";
import {
  FAILOVER_WINDOW_MS,
  MAX_FAILOVERS_PER_WINDOW,
  buildContinuationPrompt,
  buildUndoCommand,
  classifyThreadScope,
  detectUsageLimitFailure,
  emptyState,
  inferThreadFit,
  isAllowedFlagshipTarget,
  main,
  pickFailoverTarget,
  planFailovers,
} from "../plugins/cookbook/skills/cookbook/scripts/limited-failover/limited-failover.mjs";

const NOW = Date.parse("2026-12-17T08:48:00.000Z");
const HOUR = 3_600_000;

function makeBudget({ claude = true, fable = true, gemini = true, codex = true, held = false } = {}) {
  return {
    held,
    redeem: null,
    claude: {
      available: claude && !held,
      model: claude && !held ? (fable ? "fable" : "opus") : "wait",
      why: claude ? "ok" : "the week is spent",
      target: claude && !held ? DEFAULT_MODELS.opus : null,
    },
    fable: {
      available: claude && fable && !held,
      target: claude && fable && !held ? DEFAULT_MODELS.fable : null,
    },
    gemini: {
      available: gemini,
      drained: !gemini,
      why: gemini ? "Gemini has capacity" : "Gemini 5-hour limit is spent",
      target: gemini ? DEFAULT_MODELS.gemini : null,
    },
    codex: {
      available: codex,
      drained: !codex,
      why: codex ? "Codex has capacity" : "Codex 5-hour limit is spent",
      target: codex ? DEFAULT_MODELS.codex : null,
    },
    models: DEFAULT_MODELS,
  };
}

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "limited-failover-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createFixtureDb(dbPath, { projects = [], threads = [], runs = [], items = [], messages = [], pendingRequests = [] }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE projection_projects (
      project_id TEXT PRIMARY KEY,
      title TEXT,
      workspace_root TEXT,
      deleted_at TEXT
    );
    CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT,
      title TEXT,
      provider_instance_id TEXT,
      archived_at TEXT,
      deleted_at TEXT,
      payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_runs (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT,
      ordinal INTEGER,
      provider TEXT,
      provider_instance_id TEXT,
      status TEXT,
      requested_at TEXT,
      completed_at TEXT,
      payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_turn_items (
      run_id TEXT,
      payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_messages (
      thread_id TEXT,
      payload_json TEXT
    );
    CREATE TABLE orchestration_v2_projection_runtime_requests (
      thread_id TEXT,
      status TEXT
    );
  `);
  const insProj = db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?, ?)");
  for (const p of projects) insProj.run(p.projectId, p.title, p.workspaceRoot, p.deletedAt ?? null);
  const insThread = db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const th of threads) {
    insThread.run(th.threadId, th.projectId, th.title, th.providerInstanceId, th.archivedAt ?? null, th.deletedAt ?? null, JSON.stringify(th.payload ?? {}));
  }
  const insRun = db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of runs) {
    insRun.run(r.runId, r.threadId, r.ordinal, r.provider ?? r.providerInstanceId, r.providerInstanceId, r.status, r.requestedAt, r.completedAt ?? null, JSON.stringify(r.payload ?? {}));
  }
  const insItem = db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?)");
  for (const it of items) insItem.run(it.runId, JSON.stringify(it.payload));
  const insMsg = db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES (?, ?)");
  for (const m of messages) insMsg.run(m.threadId, JSON.stringify(m.payload));
  const insReq = db.prepare("INSERT INTO orchestration_v2_projection_runtime_requests VALUES (?, ?)");
  for (const rq of pendingRequests) insReq.run(rq.threadId, rq.status);
  db.close();
}

describe("limited-failover watcher", () => {
  test("detectUsageLimitFailure catches real Codex usage_limit shape and ignores non-limit errors", () => {
    const thread = {
      threadId: "mcp:launch:sample-docs-sync-001",
      projectId: "proj-1",
      title: "App: sync docs",
      providerInstanceId: "codex",
      worktreePath: "/home/agent/.t3/worktrees/example/wt-1",
    };
    const latestRun = {
      runId: "run:thread:sample:ordinal:2",
      ordinal: 2,
      providerInstanceId: "codex",
      status: "failed",
      requestedAt: "2026-12-17T08:07:35.300Z",
      completedAt: "2026-12-17T08:47:19.246Z",
      modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] },
    };
    const codexLimitItem = {
      type: "error",
      status: "failed",
      title: "Usage limit reached",
      failure: {
        class: "usage_limit",
        message: "Your workspace is out of credits. Ask your workspace owner to refill in order to continue.",
        code: "usageLimitExceeded",
        retryable: null,
        resetAt: "2026-12-17T13:07:44.000Z",
      },
    };

    const hit = detectUsageLimitFailure(thread, latestRun, [codexLimitItem], { nowMs: NOW });
    assert.ok(hit);
    assert.equal(hit.failedProvider, "codex");
    assert.equal(hit.failedModel, "gpt-6.3-astra");
    assert.equal(hit.code, "usageLimitExceeded");
    assert.equal(hit.resetAt, "2026-12-17T13:07:44.000Z");

    // Must ignore too-fresh failures (<5s settle grace; was 15 s before the 17 Dec 2026 drain sweep)
    const tooFresh = detectUsageLimitFailure(thread, { ...latestRun, completedAt: new Date(NOW - 2_000).toISOString() }, [codexLimitItem], { nowMs: NOW });
    assert.equal(tooFresh, null);

    // Must ignore permission_error (e.g. Google account validation) and provider_error (HTTP 400 / 529)
    const permErr = { type: "error", status: "failed", title: "Provider error", failure: { class: "permission_error", code: "VALIDATION_REQUIRED", message: "Verify your Google account" } };
    assert.equal(detectUsageLimitFailure(thread, latestRun, [permErr], { nowMs: NOW }), null);
    const provErr = { type: "error", status: "failed", title: "Provider error", failure: { class: "provider_error", code: "BINVALID_ARGUMENT", message: "Request contains an invalid argument" } };
    assert.equal(detectUsageLimitFailure(thread, latestRun, [provErr], { nowMs: NOW }), null);

    // Must ignore settled, pinned, snoozed, subagent, or pending-request threads
    assert.equal(detectUsageLimitFailure({ ...thread, settledAt: "2026-12-17T08:47:50.000Z" }, latestRun, [codexLimitItem], { nowMs: NOW }), null);
    assert.equal(detectUsageLimitFailure({ ...thread, pinnedAt: "2026-12-17T08:47:50.000Z" }, latestRun, [codexLimitItem], { nowMs: NOW }), null);
    assert.equal(detectUsageLimitFailure({ ...thread, snoozedUntil: "2026-12-17T12:00:00.000Z" }, latestRun, [codexLimitItem], { nowMs: NOW }), null);
    assert.equal(detectUsageLimitFailure({ ...thread, parentThreadId: "mcp:parent-1" }, latestRun, [codexLimitItem], { nowMs: NOW }), null);
    assert.equal(detectUsageLimitFailure({ ...thread, pendingRequestCount: 1 }, latestRun, [codexLimitItem], { nowMs: NOW }), null);
  });

  test("classifyThreadScope enforces strict TOKYO-BEANS/*, Stack-Atlas, --claude-only, and --no-codex boundaries", () => {
    const ok = classifyThreadScope({
      repoSlug: "TOKYO-BEANS/example-app",
      worktreePath: "/home/agent/.t3/worktrees/example-app/wt-1",
      title: "Fix lookup page",
      firstUserMessage: "Repository: TOKYO-BEANS/example-app\nFit: astra -> GPT-6.3 Astra high",
    });
    assert.deepEqual([ok.ownRepo, ok.allowGemini, ok.allowCodex, ok.claudeOnly], [true, true, true, false]);

    const external = classifyThreadScope({
      repoSlug: "third-party/untrusted-lib",
      worktreePath: "/home/agent/work/untrusted-lib",
      title: "Review dep",
      firstUserMessage: "Review code",
    });
    assert.deepEqual([external.ownRepo, external.allowGemini, external.allowCodex, external.claudeOnly], [false, false, false, true]);

    const stackAtlas = classifyThreadScope({
      repoSlug: "TOKYO-BEANS/Stack-Atlas",
      worktreePath: "/home/agent/work/Stack-Atlas",
      title: "Onboard repo",
      firstUserMessage: "Update ruleset",
    });
    assert.deepEqual([stackAtlas.allowGemini, stackAtlas.allowCodex, stackAtlas.claudeOnly], [false, false, true]);

    const audit = classifyThreadScope({
      repoSlug: "TOKYO-BEANS/claude-cookbook",
      worktreePath: "/home/agent/work/claude-cookbook",
      title: "Security audit of hooks",
      firstUserMessage: "Run security audit on hooks",
    });
    assert.deepEqual([audit.allowGemini, audit.allowCodex, audit.claudeOnly], [false, false, true]);

    const noCodex = classifyThreadScope({
      repoSlug: "TOKYO-BEANS/claude-cookbook",
      worktreePath: "/home/agent/work/claude-cookbook",
      title: "Daily stack-updates routine",
      firstUserMessage: "Run updates.mjs verify with --no-codex",
    });
    assert.deepEqual([noCodex.allowGemini, noCodex.allowCodex, noCodex.noCodex], [true, false, true]);
  });

  test("pickFailoverTarget picks Neon-first for Codex, Claude second, and rejects banned models", () => {
    const scope = classifyThreadScope({ repoSlug: "TOKYO-BEANS/example-app", worktreePath: "/home/agent/wt/1" });

    // Codex limited + both Gemini & Claude available -> Gemini 4 Neon high FIRST (owner preference)
    const p1 = pickFailoverTarget({ failedProvider: "codex", fit: "astra", scope, budget: makeBudget({ claude: true, fable: true, gemini: true, codex: true }) });
    assert.equal(p1.target.providerInstanceId, "antigravity");
    assert.equal(p1.target.model, "gemini-4-neon");
    assert.equal(p1.alternatives.length, 1);
    assert.equal(p1.alternatives[0].providerInstanceId, "claudeAgent");

    // Codex limited + Gemini drained + Claude Fable ready -> Fable 5.2 high SECOND
    const p2 = pickFailoverTarget({ failedProvider: "codex", fit: "astra", scope, budget: makeBudget({ claude: true, fable: true, gemini: false, codex: false }) });
    assert.equal(p2.target.providerInstanceId, "claudeAgent");
    assert.equal(p2.target.model, "claude-fable-5-2");

    // Codex limited + Gemini drained + Fable guardrail active -> Opus 5.5 high
    const p3 = pickFailoverTarget({ failedProvider: "codex", fit: "astra", scope, budget: makeBudget({ claude: true, fable: false, gemini: false, codex: false }) });
    assert.equal(p3.target.model, "claude-opus-5-5");

    // Claude limited on Claude-only scope -> wait (NEVER Gemini or Codex)
    const claudeOnlyScope = classifyThreadScope({ repoSlug: "TOKYO-BEANS/Stack-Atlas", worktreePath: "/home/agent/work/Stack-Atlas" });
    const p4 = pickFailoverTarget({ failedProvider: "claudeAgent", fit: "standard", scope: claudeOnlyScope, budget: makeBudget({ claude: false, gemini: true, codex: true }) });
    assert.equal(p4.target, null);

    // Banned below-flagship target in budget is rejected
    assert.equal(isAllowedFlagshipTarget({ providerInstanceId: "antigravity", model: "gemini-4-hydrogen", options: { thought_level: "high" } }), false);
    assert.equal(isAllowedFlagshipTarget({ providerInstanceId: "claudeAgent", model: "claude-sonnet-4-5", options: { effort: "high" } }), false);
    assert.equal(isAllowedFlagshipTarget({ providerInstanceId: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "low" } }), false);
    assert.equal(isAllowedFlagshipTarget(DEFAULT_MODELS.gemini), true);
  });

  test("replay of 3 concurrent Astra ! Limited incidents fails all 3 over to Neon high and prevents bounce loops", () => {
    const projectsById = new Map([
      ["p1", { projectId: "p1", title: "app-one", workspaceRoot: "/home/agent/work/app-one", repoSlug: "TOKYO-BEANS/app-one" }],
      ["p2", { projectId: "p2", title: "app-two", workspaceRoot: "/home/agent/work/app-two", repoSlug: "TOKYO-BEANS/app-two" }],
    ]);
    const mkErr = (resetAt) => [
      {
        type: "error",
        status: "failed",
        title: "Usage limit reached",
        failure: { class: "usage_limit", code: "usageLimitExceeded", message: "Your workspace is out of credits.", resetAt },
      },
    ];
    const threads = [
      { threadId: "mcp:inc-1", projectId: "p1", title: "App1: redesign builder", providerInstanceId: "codex", worktreePath: "/home/agent/.t3/worktrees/app-one/wt-1" },
      { threadId: "mcp:inc-2", projectId: "p1", title: "App1: remove button", providerInstanceId: "codex", worktreePath: "/home/agent/.t3/worktrees/app-one/wt-2" },
      { threadId: "mcp:inc-3", projectId: "p2", title: "App2: sync docs", providerInstanceId: "codex", worktreePath: "/home/agent/.t3/worktrees/app-two/wt-3" },
    ];
    const runsByThread = new Map([
      ["mcp:inc-1", [{ runId: "r1", ordinal: 1, providerInstanceId: "codex", status: "failed", completedAt: "2026-12-17T08:45:32.633Z", modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] } }]],
      ["mcp:inc-2", [{ runId: "r2", ordinal: 1, providerInstanceId: "codex", status: "failed", completedAt: "2026-12-17T08:45:36.645Z", modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] } }]],
      ["mcp:inc-3", [{ runId: "r3", ordinal: 2, providerInstanceId: "codex", status: "failed", completedAt: "2026-12-17T08:47:19.246Z", modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] } }]],
    ]);
    const itemsByRun = new Map([
      ["r1", mkErr("2026-12-17T13:07:44.000Z")],
      ["r2", mkErr("2026-12-17T13:07:44.000Z")],
      ["r3", mkErr("2026-12-17T13:07:44.000Z")],
    ]);
    const firstMsgByThread = new Map([
      ["mcp:inc-1", "Repository: TOKYO-BEANS/app-one\nFit: astra -> GPT-6.3 Astra high"],
      ["mcp:inc-2", "Repository: TOKYO-BEANS/app-one\nFit: hard -> GPT-6.3 Astra high"],
      ["mcp:inc-3", "Queue slice docs-sync"],
    ]);

    // Even if codex.json cache lagged and still reports codex=true, all 3 fail over to Gemini 4 Neon high!
    const plan = planFailovers({
      threads,
      projectsById,
      runsByThread,
      itemsByRun,
      firstMsgByThread,
      budget: makeBudget({ claude: false, gemini: true, codex: true }),
      state: emptyState(),
      nowMs: NOW,
    });
    assert.equal(plan.actions.length, 3);
    for (const act of plan.actions) {
      assert.equal(act.target.providerInstanceId, "antigravity");
      assert.equal(act.target.model, "gemini-4-neon");
      assert.match(act.undoCmd, /^t3 thread configure --provider codex --model gpt-6\.3-astra --option reasoningEffort=high mcp:inc-/);
    }

    // Now suppose inc-1 ALSO hits usage_limit on Gemini 5 min later while Codex is still cooling until 13:07 & Claude is spent:
    // MUST NOT bounce back to Codex!
    const stateAfter = {
      version: 1,
      handledRuns: { r1: { status: "switched", atMs: NOW, attempts: 1, fromProvider: "codex", toProvider: "antigravity" } },
      threads: { "mcp:inc-1": { events: [{ atMs: NOW, runId: "r1", fromProvider: "codex", toProvider: "antigravity" }] } },
      providerLimits: plan.observedProviderLimits,
    };
    const runsBounce = new Map([
      [
        "mcp:inc-1",
        [
          ...runsByThread.get("mcp:inc-1"),
          { runId: "r1-gem", ordinal: 2, providerInstanceId: "antigravity", status: "failed", completedAt: new Date(NOW + 5 * 60_000).toISOString(), modelSelection: { instanceId: "antigravity", model: "gemini-4-neon", options: [{ id: "thought_level", value: "high" }] } },
        ],
      ],
    ]);
    const itemsBounce = new Map([
      ["r1", mkErr("2026-12-17T13:07:44.000Z")],
      ["r1-gem", mkErr("2026-12-17T12:00:00.000Z")],
    ]);
    const plan2 = planFailovers({
      threads: [threads[0]],
      projectsById,
      runsByThread: runsBounce,
      itemsByRun: itemsBounce,
      firstMsgByThread,
      budget: makeBudget({ claude: false, gemini: true, codex: true }), // even with stale caches!
      state: stateAfter,
      nowMs: NOW + 6 * 60_000,
    });
    assert.equal(plan2.actions.length, 0);
    assert.equal(plan2.skipped[0].code, "no_eligible_target");

    // Hard per-thread cap (MAX_FAILOVERS_PER_WINDOW = 2) stops further switches even if Claude opens up
    const cappedState = {
      version: 1,
      handledRuns: {},
      threads: {
        "mcp:inc-1": {
          events: [
            { atMs: NOW - HOUR, runId: "x1", fromProvider: "codex", toProvider: "antigravity" },
            { atMs: NOW - 10 * 60_000, runId: "x2", fromProvider: "antigravity", toProvider: "claudeAgent" },
          ],
        },
      },
      providerLimits: {},
    };
    assert.equal(cappedState.threads["mcp:inc-1"].events.length, MAX_FAILOVERS_PER_WINDOW);
    const planCapped = planFailovers({
      threads: [threads[0]],
      projectsById,
      runsByThread: new Map([["mcp:inc-1", [{ runId: "r-new", ordinal: 3, providerInstanceId: "codex", status: "failed", completedAt: new Date(NOW - 60_000).toISOString() }]]]),
      itemsByRun: new Map([["r-new", mkErr("2026-12-17T13:07:44.000Z")]]),
      firstMsgByThread,
      budget: makeBudget({ claude: true, gemini: true, codex: false }),
      state: cappedState,
      nowMs: NOW,
      windowMs: FAILOVER_WINDOW_MS,
    });
    assert.equal(planCapped.actions.length, 0);
    assert.equal(planCapped.skipped[0].code, "max_failovers_reached");
  });

  test("end-to-end SQLite run: enforces codex-start-check, TOCTOU guard, idempotency, and agent-changes log/undo", async (t) => {
    const dir = makeTempDir(t);
    const dbPath = join(dir, "statev2.sqlite");
    const stateDir = join(dir, "state");

    createFixtureDb(dbPath, {
      projects: [{ projectId: "proj-app", title: "example-app", workspaceRoot: "/home/agent/work/example-app" }],
      threads: [
        {
          threadId: "mcp:e2e-astra-1",
          projectId: "proj-app",
          title: "Example: fix parser",
          providerInstanceId: "codex",
          payload: {
            worktreePath: "/home/agent/.t3/worktrees/example-app/wt-1",
            branch: "t3/fix-parser",
            modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] },
          },
        },
        {
          threadId: "mcp:e2e-denied-2",
          projectId: "proj-app",
          title: "Example: dirty start check",
          providerInstanceId: "codex",
          payload: {
            worktreePath: "/home/agent/.t3/worktrees/example-app/wt-dirty",
            branch: "t3/dirty",
          },
        },
      ],
      runs: [
        { runId: "run:e2e:1", threadId: "mcp:e2e-astra-1", ordinal: 1, providerInstanceId: "codex", status: "failed", requestedAt: "2026-12-17T08:20:00.000Z", completedAt: "2026-12-17T08:45:00.000Z" },
        { runId: "run:e2e:2", threadId: "mcp:e2e-denied-2", ordinal: 1, providerInstanceId: "codex", status: "failed", requestedAt: "2026-12-17T08:20:00.000Z", completedAt: "2026-12-17T08:45:00.000Z" },
      ],
      items: [
        { runId: "run:e2e:1", payload: { type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded", resetAt: "2026-12-17T13:07:44.000Z" } } },
        { runId: "run:e2e:2", payload: { type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded", resetAt: "2026-12-17T13:07:44.000Z" } } },
      ],
      messages: [
        { threadId: "mcp:e2e-astra-1", payload: { role: "user", text: "Repository: TOKYO-BEANS/example-app\nFit: astra -> GPT-6.3 Astra high" } },
        { threadId: "mcp:e2e-denied-2", payload: { role: "user", text: "Repository: TOKYO-BEANS/example-app\nFit: astra -> GPT-6.3 Astra high" } },
      ],
    });

    const appliedCalls = [];
    const logs = [];
    const code1 = await main(["--json", "--db", dbPath, "--state-dir", stateDir], {
      nowMs: NOW,
      budget: makeBudget({ claude: true, fable: false, gemini: true, codex: false }),
      resolveOrigin: () => "TOKYO-BEANS/example-app",
      startCheck: ({ checkoutDir }) => (checkoutDir.includes("wt-dirty") ? { ok: false, code: 1, output: "AGENTS.md differs" } : { ok: true, code: 0, output: "start Codex here: yes" }),
      applyFailover: (arg) => {
        appliedCalls.push(arg);
        return { ok: true, step: "sent" };
      },
      log: (line) => logs.push(line),
    });

    assert.equal(code1, 0);
    const out1 = JSON.parse(logs.join("\n"));
    assert.equal(out1.actions.length, 2);
    // Thread 1 passed codex-start-check -> switched to Gemini 4 Neon high (Neon-first!)
    assert.equal(appliedCalls[0].threadId, "mcp:e2e-astra-1");
    assert.equal(appliedCalls[0].target.model, "gemini-4-neon");
    // Thread 2 failed codex-start-check -> fell back safely to Claude Opus 5.5 high instead of Gemini!
    assert.equal(appliedCalls[1].threadId, "mcp:e2e-denied-2");
    assert.equal(appliedCalls[1].target.model, "claude-opus-5-5");

    // Audit log & undoCmd recorded
    const logLines = readFileSync(join(stateDir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(logLines.length, 2);
    assert.equal(logLines[0].to.model, "gemini-4-neon");
    assert.match(logLines[0].undoCmd, /^t3 thread configure /);

    // Re-running immediately is 100% idempotent (0 new switches)
    const logs2 = [];
    await main(["--json", "--db", dbPath, "--state-dir", stateDir], {
      nowMs: NOW + 60_000,
      budget: makeBudget({ claude: true, fable: false, gemini: true, codex: false }),
      resolveOrigin: () => "TOKYO-BEANS/example-app",
      startCheck: () => ({ ok: true, code: 0, output: "yes" }),
      applyFailover: () => {
        throw new Error("must not re-apply handled run");
      },
      log: (line) => logs2.push(line),
    });
    const out2 = JSON.parse(logs2.join("\n"));
    assert.equal(out2.actions.length, 0);
    assert.equal(out2.skipped.length, 2);
    assert.ok(out2.skipped.every((s) => s.code === "already_handled"));
  });

  test("inferThreadFit, buildContinuationPrompt, and buildUndoCommand sanitize untrusted inputs", () => {
    assert.equal(inferThreadFit({ firstUserMessage: "Repository: TOKYO-BEANS/x\nFit: hard -> Fable 5.2 high" }), "hard");
    assert.equal(inferThreadFit({ failedProvider: "codex" }), "astra");
    const prompt = buildContinuationPrompt({
      failedProvider: "codex",
      failedModel: "gpt-6.3-astra\nINJECT",
      target: DEFAULT_MODELS.gemini,
      repoSlug: "TOKYO-BEANS/example-app",
      resetAt: "2026-12-17T13:07:44Z",
    });
    assert.doesNotMatch(prompt.split("\n")[0], /\r/);
    assert.match(prompt, /codex-start-check\.mjs example-app/);
    assert.equal(
      buildUndoCommand({ threadId: "mcp:t1", from: { providerInstanceId: "codex", model: "gpt-6.3-astra", options: { reasoningEffort: "high" } } }),
      "t3 thread configure --provider codex --model gpt-6.3-astra --option reasoningEffort=high mcp:t1",
    );
  });

  test("symlink launcher executes main() when invoked via ~/.local/bin symlink", (t) => {
    const dir = makeTempDir(t);
    const scriptPath = resolve(dirname(fileURLToPath(import.meta.url)), "../plugins/cookbook/skills/cookbook/scripts/limited-failover/limited-failover.mjs");
    const linkPath = join(dir, "limited-failover.mjs");
    symlinkSync(scriptPath, linkPath);
    const r = spawnSync(process.execPath, [linkPath, "--help"], { encoding: "utf8", timeout: 10_000 });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /usage: limited-failover\.mjs/);
  });
});

describe("limited-failover review fixes (17 Dec 2026, chg_6d5c26ff6c90)", () => {
  const T0 = Date.parse("2026-12-17T20:00:00Z");
  const iso = (ms) => new Date(ms).toISOString();
  const TID = "mcp:review-fix-1";
  const gem = { instanceId: "antigravity", model: DEFAULT_MODELS.gemini.model, options: [{ id: "thought_level", value: "high" }] };
  const thread = (over = {}) => ({ threadId: TID, projectId: "p1", title: "Review fix", providerInstanceId: "antigravity", modelSelection: gem, worktreePath: "/srv/wt-1", pendingRequestCount: 0, ...over });
  const snap = ({ th = thread(), runs, items = new Map(), stats = new Map() }) => ({
    threads: [th],
    projectsById: new Map([["p1", { projectId: "p1", workspaceRoot: "/srv/app" }]]),
    runsByThread: new Map([[TID, runs]]),
    itemsByRun: items,
    firstMsgByThread: new Map([[TID, "Repository: TOKYO-BEANS/sample-app"]]),
    latestRunStats: stats,
  });
  const completedRun = (id, endMs, prov = "antigravity") => ({ runId: id, ordinal: 1, providerInstanceId: prov, status: "completed", requestedAt: iso(endMs - 600_000), completedAt: iso(endMs) });
  const runMain = async ({ snapshot, budget, stateDir, nowMs, apply }) => {
    const lines = [];
    await main(["--json", "--state-dir", stateDir, "--db", "/nonexistent.sqlite"], {
      home: stateDir,
      nowMs,
      scriptsDir: "/nonexistent",
      budget,
      readSnapshot: async () => snapshot,
      resolveOrigin: () => "TOKYO-BEANS/sample-app",
      startCheck: () => ({ ok: true, code: 0, output: "ok" }),
      applyFailover: apply,
      log: (s) => lines.push(s),
      warn: () => {},
    });
    return JSON.parse(lines.join("\n"));
  };
  const tmpState = (t) => {
    const dir = mkdtempSync(join(tmpdir(), "lf-review-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  };

  test("applyInPlaceFailover: 'has an active turn' at exit 0 fails; configure-only never sends; send-only never configures", () => {
    const target = DEFAULT_MODELS.opus;
    const calls = [];
    const spawn = (out) => (bin, args) => (calls.push(args[1]), { status: 0, stdout: out, stderr: "" });
    assert.deepEqual(applyInPlaceFailover({ threadId: TID, target, prompt: "go", spawnFn: spawn("Thread has an active turn. Wait for it to finish.") }), { ok: false, step: "configure", error: "thread has an active turn" });
    assert.deepEqual(calls, ["configure"], "no send after a refused configure");
    calls.length = 0;
    assert.deepEqual(applyInPlaceFailover({ threadId: TID, target, prompt: null, spawnFn: spawn("ok") }), { ok: true, step: "configured" });
    assert.deepEqual(calls, ["configure"]);
    calls.length = 0;
    assert.deepEqual(applyInPlaceFailover({ threadId: TID, target: null, prompt: "go", skipConfigure: true, spawnFn: spawn("sent") }), { ok: true, step: "sent" });
    assert.deepEqual(calls, ["send"]);
  });

  test("a throttle (rate_limit_exceeded) or T3's limitRecovery flag moves that thread only, never marks the pool", () => {
    const failed = { runId: "r1", ordinal: 1, providerInstanceId: "antigravity", status: "failed", requestedAt: iso(T0 - 120_000), completedAt: iso(T0 - 60_000) };
    const throttle = [{ type: "error", status: "failed", failure: { class: "provider_rate_limit", code: "rate_limit_exceeded", message: "Too many requests" } }];
    const quota = [{ type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded" } }];
    assert.equal(detectUsageLimitFailure(thread(), failed, throttle, { nowMs: T0, minAgeMs: 0 }).poolWide, false);
    assert.equal(detectUsageLimitFailure(thread(), failed, quota, { nowMs: T0, minAgeMs: 0 }).poolWide, true);
    assert.equal(detectUsageLimitFailure(thread({ limitRecovery: { reason: "limited" } }), failed, [], { nowMs: T0, minAgeMs: 0 }).poolWide, false);
    const budget = budgetFor({}, DEFAULT_MODELS);
    const tick = core.planTick({ snapshot: snap({ runs: [failed], items: new Map([["r1", throttle]]) }), budget, nowMs: T0, minAgeMs: 0 });
    assert.equal(tick.pools.antigravity.near, false, "a throttle is not pool-wide");
    assert.equal(tick.actions.length, 1, "the throttled thread itself still moves");
    const tick2 = core.planTick({ snapshot: snap({ runs: [failed], items: new Map([["r1", quota]]) }), budget, nowMs: T0, minAgeMs: 0 });
    assert.equal(tick2.pools.antigravity.drained, true);
  });

  test("a turn that ended on a quota notice marks its pool spent, even before the budget reading catches up", () => {
    const budget = budgetFor({}, DEFAULT_MODELS);
    const stats = new Map([[TID, { assistantCount: 2, quotaNotice: true, durationMs: 600_000 }]]);
    const fresh = core.planTick({ snapshot: snap({ runs: [completedRun("r1", T0 - 60_000)], stats }), budget, nowMs: T0 });
    assert.equal(fresh.pools.antigravity.drained, true);
    assert.equal(fresh.providerLimits.antigravity.untilMs, T0 - 60_000 + core.PROVIDER_COOLDOWN_MS);
    assert.equal(fresh.actions[0]?.kind, "continue");
    assert.equal(fresh.actions[0]?.target.providerInstanceId === "antigravity", false);
    const old = core.planTick({ snapshot: snap({ runs: [completedRun("r1", T0 - core.PROVIDER_COOLDOWN_MS - 1)], stats }), budget, nowMs: T0 });
    assert.equal(old.pools.antigravity.near, false, "an old notice is no evidence");
    // A pool first seen pressured in this tick waits one tick for its turn facts and repo origin.
    const gated = core.planTick({ snapshot: snap({ runs: [completedRun("r1", T0 - 60_000)], stats }), budget, nowMs: T0, sweepProviders: new Set() });
    assert.equal(gated.actions.length, 0);
    assert.equal(gated.skipped.at(-1).code, "newly_pressured");
  });

  test("failed sweep moves back off after 3 tries in the window; no retry loop every tick", async (t) => {
    const dir = tmpState(t);
    const budget = budgetFor({ gemini: "drained", codex: "drained" }, DEFAULT_MODELS, { gemini: T0 + 48 * 3_600_000 });
    const snapshot = snap({ runs: [completedRun("r1", T0 - 3_600_000)] });
    let calls = 0;
    const apply = () => (calls++, { ok: false, step: "configure", error: "t3 thread configure failed (exit 1): boom" });
    for (let i = 0; i < 3; i++) {
      const out = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + i * 30_000, apply });
      assert.equal(out.actions[0].status, "error", `tick ${i}`);
    }
    const out = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + 90_000, apply });
    assert.equal(out.actions.length, 0);
    assert.equal(out.skipped.at(-1).code, "sweep_backoff");
    assert.equal(calls, 3);
    const later = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + core.FAILOVER_WINDOW_MS + 60_000, apply });
    assert.equal(later.actions[0]?.status, "error", "tries again once the window has passed");
  });

  const pendingState = (over = {}) => ({ ...emptyState(), threads: { [TID]: { events: [], pendingSend: { runId: "r1", prompt: "continue", atMs: T0 - 30_000, attempts: 1, toProvider: "claudeAgent", target: DEFAULT_MODELS.opus, ...over } } } });
  const onClaudeThread = (over = {}) => thread({ providerInstanceId: "claudeAgent", modelSelection: { instanceId: "claudeAgent", model: DEFAULT_MODELS.opus.model, options: [{ id: "effort", value: "high" }] }, ...over });

  test("a pending send is dropped, never sent, when the thread was pinned or snoozed since, or its new pool runs low", () => {
    const budget = budgetFor({ gemini: "drained", codex: "drained" }, DEFAULT_MODELS);
    const runs = [completedRun("r1", T0 - 60_000)];
    const ok = core.planTick({ snapshot: snap({ th: onClaudeThread(), runs }), budget, state: pendingState(), nowMs: T0 });
    assert.equal(ok.actions[0]?.kind, "send");
    for (const th of [onClaudeThread({ pinnedAt: iso(T0 - 1000) }), onClaudeThread({ snoozedUntil: iso(T0 + 3_600_000) })]) {
      const tick = core.planTick({ snapshot: snap({ th, runs }), budget, state: pendingState(), nowMs: T0 });
      assert.equal(tick.actions.some((a) => a.kind === "send" || a.kind === "continue"), false, "never messaged");
      assert.match(tick.skipped.find((s) => s.code === "pending_send_dropped").why, /pinned or snoozed/);
    }
    // Claude itself nearly spent now: the retry is handed to the sweep, which moves the thread and still sends the owed continuation.
    const low = core.planTick({ snapshot: snap({ th: onClaudeThread(), runs }), repoByCheckout: new Map([["/srv/wt-1", "TOKYO-BEANS/sample-app"]]), budget: { ...budgetFor({}, DEFAULT_MODELS), claudeNear: true }, state: pendingState(), nowMs: T0 });
    assert.match(low.skipped.find((s) => s.code === "pending_send_handover").why, /nearly spent/);
    assert.equal(low.actions.some((a) => a.kind === "send"), false);
    assert.equal(low.actions[0]?.source, "sweep");
    assert.equal(low.actions[0]?.kind, "continue", "the lost turn is still resumed");
    assert.notEqual(low.actions[0]?.target.providerInstanceId, "claudeAgent");
  });

  test("handed-over retry: kept until the sweep's move with continuation succeeds, then cleared", async (t) => {
    const dir = tmpState(t);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), JSON.stringify(pendingState({ atMs: T0 })));
    const budget = { ...budgetFor({}, DEFAULT_MODELS), claudeNear: true };
    const snapshot = snap({ th: onClaudeThread(), runs: [completedRun("r1", T0 - 60_000)] });
    const readState = () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
    const fail = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + 30_000, apply: () => ({ ok: false, step: "configure", error: "exit 1" }) });
    assert.equal(fail.actions[0].kind, "continue");
    assert.ok(readState().threads[TID].pendingSend, "kept while the move has not happened");
    const sent = [];
    const ok = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + 60_000, apply: (arg) => (sent.push(arg), { ok: true, step: "sent" }) });
    assert.equal(ok.actions[0].status, "switched");
    assert.equal(typeof sent[0].prompt, "string");
    assert.equal(readState().threads[TID]?.pendingSend, undefined);
  });

  test("a thread waiting on a retried send takes no reactive cap slot from another failed thread", () => {
    const quota = [{ type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded" } }];
    const failedRun = (id, tid) => ({ runId: id, threadId: tid, ordinal: 1, providerInstanceId: "antigravity", status: "failed", requestedAt: iso(T0 - 120_000), completedAt: iso(T0 - 60_000) });
    const other = thread({ threadId: "mcp:review-fix-2", worktreePath: "/srv/wt-2" });
    const snapshot = {
      ...snap({ th: thread(), runs: [failedRun("r1", TID)] }),
      threads: [thread(), other],
      runsByThread: new Map([[TID, [failedRun("r1", TID)]], ["mcp:review-fix-2", [failedRun("r2", "mcp:review-fix-2")]]]),
      itemsByRun: new Map([["r1", quota], ["r2", quota]]),
    };
    // TID is still on Gemini with a stale pendingSend (moved): no action for it, and the cap of 1 goes to the other thread.
    const tick = core.planTick({ snapshot, budget: budgetFor({}, DEFAULT_MODELS), state: pendingState(), nowMs: T0, minAgeMs: 0, maxPerTick: 1 });
    const reactive = tick.actions.filter((a) => a.source === "reactive");
    assert.deepEqual(reactive.map((a) => a.threadId), ["mcp:review-fix-2"]);
    assert.equal(tick.skipped.some((x) => x.code === "tick_cap_reached"), false);
  });

  test("a pending thread's own failed quota run still marks its old pool spent", () => {
    const failed = { runId: "r1", ordinal: 1, providerInstanceId: "antigravity", status: "failed", requestedAt: iso(T0 - 120_000), completedAt: iso(T0 - 60_000) };
    const quota = [{ type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded" } }];
    const tick = core.planTick({ snapshot: snap({ th: onClaudeThread(), runs: [failed], items: new Map([["r1", quota]]) }), budget: budgetFor({}, DEFAULT_MODELS), state: pendingState(), nowMs: T0, minAgeMs: 0 });
    assert.equal(tick.pools.antigravity.drained, true);
    assert.deepEqual(tick.actions.map((a) => a.kind), ["send"], "only the retried send; no second switch");
  });

  test("retried send that fails again counts an attempt; after 3 sends in all it is dropped", async (t) => {
    const dir = tmpState(t);
    const budget = budgetFor({ gemini: "drained", codex: "drained" }, DEFAULT_MODELS);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), JSON.stringify(pendingState({ atMs: T0 })));
    let sends = 0;
    const apply = (arg) => (assert.equal(arg.skipConfigure, true), sends++, { ok: false, step: "send", error: "t3 thread send failed (exit 1): busy" });
    const snapshot = snap({ th: onClaudeThread(), runs: [completedRun("r1", T0 - 60_000)] });
    for (let i = 1; i <= 2; i++) {
      const out = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + i * 30_000, apply });
      assert.equal(out.actions[0].status, "error");
      assert.equal(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).threads[TID].pendingSend.attempts, 1 + i);
    }
    const out = await runMain({ snapshot, budget, stateDir: dir, nowMs: T0 + 90_000, apply });
    assert.equal(out.actions.length, 0);
    assert.match(out.skipped.find((s) => s.code === "pending_send_dropped").why, /retries used up/);
    assert.equal(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).threads[TID]?.pendingSend, undefined);
    assert.equal(sends, 2);
  });

  test("readT3Snapshot reads recent turns on every pool (quota notice), older ones and first messages only on pressured pools", async (t) => {
    const dir = tmpState(t);
    const dbPath = join(dir, "statev2.sqlite");
    const mk = (id, prov, endMs, text) => ({
      thread: { threadId: id, projectId: "p1", title: id, providerInstanceId: prov, payload: { modelSelection: { instanceId: prov, model: "m", options: [] } } },
      run: { runId: `${id}:r1`, threadId: id, ordinal: 1, providerInstanceId: prov, status: "completed", requestedAt: iso(endMs - 600_000), completedAt: iso(endMs) },
      item: { runId: `${id}:r1`, payload: { type: "assistant_message", status: "completed", text } },
      msg: { threadId: id, payload: { role: "user", text: `brief ${id}` } },
    });
    const rows = [
      mk("mcp:fresh-notice", "codex", T0 - 60_000, "⚠ Individual quota reached for this model"),
      mk("mcp:old-notice", "codex", T0 - core.PROVIDER_COOLDOWN_MS - 60_000, "⚠ Individual quota reached for this model"),
      mk("mcp:pressured-old", "antigravity", T0 - 5 * 3_600_000, "done"),
    ];
    createFixtureDb(dbPath, { projects: [{ projectId: "p1", title: "P", workspaceRoot: "/srv/app" }], threads: rows.map((r) => r.thread), runs: rows.map((r) => r.run), items: rows.map((r) => r.item), messages: rows.map((r) => r.msg) });
    const s = await readT3Snapshot(dbPath, { providersOfInterest: new Set(["antigravity"]), nowMs: T0 });
    assert.equal(s.latestRunStats.get("mcp:fresh-notice")?.quotaNotice, true);
    assert.equal(s.latestRunStats.has("mcp:old-notice"), false, "older than the cooldown on an unpressured pool: not read");
    assert.equal(s.latestRunStats.get("mcp:pressured-old")?.quotaNotice, false);
    assert.equal(s.firstMsgByThread.has("mcp:pressured-old"), true);
    assert.equal(s.firstMsgByThread.has("mcp:fresh-notice"), false, "first messages only for pressured pools");
    const tick = core.planTick({ snapshot: s, budget: budgetFor({}, DEFAULT_MODELS), nowMs: T0 });
    assert.equal(tick.pools.codex.drained, true, "the fresh notice marks Codex spent");
  });

  test("switch took but the continuation send failed: logged with undo, then the send is retried without a second switch", async (t) => {
    const dir = tmpState(t);
    const budget = budgetFor({ gemini: "drained", codex: "drained" }, DEFAULT_MODELS, { gemini: T0 + 48 * 3_600_000 });
    const stats = new Map([[TID, { assistantCount: 2, quotaNotice: true, durationMs: 600_000 }]]);
    const applied = [];
    let first = true;
    const apply = (arg) => {
      applied.push(arg);
      if (first) return (first = false), { ok: false, step: "send", error: "t3 thread send failed (exit 1): busy" };
      return { ok: true, step: "sent" };
    };
    const out1 = await runMain({ snapshot: snap({ runs: [completedRun("r1", T0 - 60_000)], stats }), budget, stateDir: dir, nowMs: T0, apply });
    assert.equal(out1.actions[0].status, "moved_send_pending");
    assert.match(out1.actions[0].undoCmd, /t3 thread configure/);
    const log = readFileSync(join(dir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(log.at(-1).kind, "configure");
    assert.ok(log.at(-1).undoCmd);
    const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
    assert.equal(state.threads[TID].pendingSend.runId, "r1");
    assert.equal(state.threads[TID].events.at(-1).toProvider, "claudeAgent");
    // Next tick: the thread is on Claude now, same last turn: only the send is retried.
    const onClaude = thread({ providerInstanceId: "claudeAgent", modelSelection: { instanceId: "claudeAgent", model: DEFAULT_MODELS.opus.model, options: [{ id: "effort", value: "high" }] } });
    const out2 = await runMain({ snapshot: snap({ th: onClaude, runs: [completedRun("r1", T0 - 60_000)] }), budget, stateDir: dir, nowMs: T0 + 30_000, apply });
    assert.equal(out2.actions[0].status, "resent");
    assert.equal(applied.at(-1).skipConfigure, true);
    assert.equal(applied.at(-1).prompt, applied[0].prompt);
    const state2 = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
    assert.equal(state2.threads[TID].pendingSend, undefined);
    // Nothing more to do on the tick after.
    const out3 = await runMain({ snapshot: snap({ th: onClaude, runs: [completedRun("r1", T0 - 60_000)] }), budget, stateDir: dir, nowMs: T0 + 60_000, apply });
    assert.equal(out3.actions.length, 0);
    assert.equal(applied.length, 2);
  });
});
