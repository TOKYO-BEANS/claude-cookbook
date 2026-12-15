// Unit tests, anonymized offline replay evals, SQLite thread-audit tests,
// Claude hook end-to-end tests, and seeded fast-check property invariants for
// provider-guard (plugins/cookbook/skills/cookbook/scripts/provider-guard.mjs
// and plugins/cookbook/hooks/provider-guard*.mjs).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";

import {
  FAILURE_CLASSES,
  MAX_CONSECUTIVE_FAILURES,
  NON_RETRYABLE_SAME_PAYLOAD,
  PROVIDERS,
  PROVIDER_LIMITS,
  assessSessionHealth,
  auditThreads,
  baseToolName,
  classifyFailure,
  decideRecovery,
  inspectJsonPayload,
  main as cliMain,
  planRollover,
  preflightLaunchBatch,
  preflightToolCall,
} from "../plugins/cookbook/skills/cookbook/scripts/provider-guard.mjs";
import {
  BG_FLAG_TTL_MS,
  MATCHER_RE,
  decidePostTool,
  decidePreTool,
  extractErrorText,
  run as runHook,
} from "../plugins/cookbook/hooks/provider-guard-lib.mjs";
import { decide as decideStartGate } from "../plugins/cookbook/hooks/codex-start-gate-lib.mjs";

const CORPUS_PATH = fileURLToPath(new URL("./fixtures/provider-guard/replay-corpus.json", import.meta.url));
const HOOK_PATH = fileURLToPath(new URL("../plugins/cookbook/hooks/provider-guard.mjs", import.meta.url));
const HOOKS_JSON_PATH = fileURLToPath(new URL("../plugins/cookbook/hooks/hooks.json", import.meta.url));

describe("provider-guard: offline replay eval corpus", () => {
  const corpus = JSON.parse(readFileSync(CORPUS_PATH, "utf8"));

  test("replays every mined preflight case with 100% pass/block and code accuracy", () => {
    assert.ok(corpus.preflightCases.length >= 10, "corpus should cover at least 10 preflight cases");
    for (const c of corpus.preflightCases) {
      const res =
        c.kind === "batch"
          ? preflightLaunchBatch({
              provider: c.provider,
              calls: c.calls,
              pendingBackgroundTasks: c.pendingBackgroundTasks ?? 0,
            })
          : preflightToolCall({
              provider: c.provider,
              toolName: c.toolName,
              args: c.args,
              pendingBackgroundTasks: c.pendingBackgroundTasks ?? 0,
            });
      assert.equal(res.ok, c.expectedOk, `[${c.id}] expected ok=${c.expectedOk}, got ${res.ok} (${JSON.stringify(res.issues)})`);
      const actualCodes = new Set(res.issues.map((i) => i.code));
      for (const expectedCode of c.expectedCodes) {
        assert.ok(actualCodes.has(expectedCode), `[${c.id}] missing expected code ${expectedCode}; got ${[...actualCodes].join(",")}`);
      }
      if (c.expectedOk) {
        assert.equal(res.issues.filter((i) => i.severity === "block").length, 0, `[${c.id}] healthy case must have 0 block issues`);
      }
    }
  });

  test("replays every mined failure signature across Antigravity, Claude, and Codex", () => {
    assert.ok(corpus.failureCases.length >= 15, "corpus should cover at least 15 failure cases");
    for (const c of corpus.failureCases) {
      const classified = classifyFailure({
        message: c.message,
        code: c.code,
        status: c.status,
        provider: c.provider,
      });
      assert.equal(classified.failureClass, c.expectedClass, `[${c.id}] misclassified as ${classified.failureClass}`);

      const recovery = decideRecovery({
        latest: { ...classified, attempt: c.attempt },
        session: { provider: c.provider, ...c.session },
        threadId: "mcp:replay-thread",
      });
      assert.equal(recovery.action, c.expectedAction, `[${c.id}] expected action ${c.expectedAction}, got ${recovery.action}`);
      assert.equal(
        recovery.allowRetrySamePayload,
        c.expectedAllowSamePayload,
        `[${c.id}] expected allowRetrySamePayload=${c.expectedAllowSamePayload}`,
      );
      assert.equal(recovery.circuitOpen, c.expectedCircuitOpen, `[${c.id}] expected circuitOpen=${c.expectedCircuitOpen}`);
    }
  });
});

describe("provider-guard: unit checks for payload, health, rollover, audit, and CLI", () => {
  test("baseToolName normalizes Claude MCP (incl. underscores), dotted Antigravity, plain names, and avoids ReDoS", () => {
    assert.equal(baseToolName("mcp__t3-code__t3_thread_launch"), "t3_thread_launch");
    assert.equal(baseToolName("mcp__t3_code__t3_thread_launch"), "t3_thread_launch");
    assert.equal(baseToolName("t3-code.pull_request_read"), "pull_request_read");
    assert.equal(baseToolName("t3_thread_send"), "t3_thread_send");
    const evil = `mcp__a${"-a".repeat(40)}_`;
    const t0 = performance.now();
    assert.equal(baseToolName(evil), evil);
    assert.ok(performance.now() - t0 < 50, "baseToolName must be linear-time (no ReDoS)");
  });

  test("preflightLaunchBatch sums create_threads lengths, handles arguments alias, and CLI rejects null JSON cleanly", async () => {
    const batch = preflightLaunchBatch({
      provider: "claudeAgent",
      calls: [
        { name: "create_threads", arguments: { threads: [{ prompt: "a" }, { prompt: "b" }, { prompt: "c" }] } },
        { name: "create_threads", arguments: { threads: [{ prompt: "d" }, { prompt: "e" }] } },
      ],
    });
    assert.equal(batch.launchCount, 5);
    assert.equal(batch.ok, false);
    assert.ok(batch.issues.some((i) => i.code === "parallel_launch_burst"));

    const nullAttemptRec = decideRecovery({
      latest: { failureClass: FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT, attempt: null, provider: "antigravity" },
      history: [{ failureClass: FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT }, { failureClass: FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT }],
    });
    assert.equal(nullAttemptRec.attempt, 3);
    assert.equal(nullAttemptRec.circuitOpen, true);

    const stderr = [];
    const code = await cliMain(["preflight", "--input", "null"], {
      out: () => {},
      err: (s) => stderr.push(s),
      readStdin: () => "",
    });
    assert.equal(code, 1);
    assert.ok(stderr.join("").includes("input_must_be_json_object"));
  });

  test("inspectJsonPayload detects lone UTF-16 surrogates, circular refs, and deep nesting", () => {
    const lone = inspectJsonPayload({ text: "bad\uD800char" });
    assert.equal(lone.hasLoneSurrogate, true);
    const cleanEmoji = inspectJsonPayload({ text: "ok😀char" });
    assert.equal(cleanEmoji.hasLoneSurrogate, false);

    const cyclic = {};
    cyclic.self = cyclic;
    assert.equal(inspectJsonPayload(cyclic).serializable, false);

    let deep = { v: 1 };
    for (let i = 0; i < 15; i++) deep = { child: deep };
    const check = preflightToolCall({ provider: "antigravity", toolName: "t3_thread_list", args: deep });
    assert.equal(check.ok, false);
    assert.ok(check.issues.some((i) => i.code === "excessive_json_depth"));
  });

  test("preflightToolCall blocks oversized Antigravity launch brief and invalid workspaceStrategy", () => {
    const bigBrief = "x".repeat(5_500);
    const res = preflightToolCall({
      provider: "antigravity",
      toolName: "t3_thread_launch",
      args: {
        projectId: "mcp:p1",
        title: "Too big",
        workspaceStrategy: { type: "existing_worktree" },
        message: bigBrief,
      },
    });
    assert.equal(res.ok, false);
    const codes = new Set(res.issues.map((i) => i.code));
    assert.ok(codes.has("launch_message_oversized"));
    assert.ok(codes.has("launch_missing_worktree_path"));
  });

  test("assessSessionHealth & planRollover enforce interrupt-before-freshContext when pendingBackgroundTasks > 0", () => {
    const h = assessSessionHealth({
      provider: "antigravity",
      steps: 450,
      tokens: 300_000,
      pendingBackgroundTasks: 2,
      oldestPendingBgMinutes: 45,
      threadId: "mcp:test-thread",
    });
    assert.equal(h.status, "rotate");
    assert.equal(h.shouldRollover, true);
    assert.equal(h.mustClearBackgroundTasks, true);
    assert.equal(h.rollover.steps[0].tool, "t3_thread_interrupt");
    assert.equal(h.rollover.steps[0].arguments.stop, true);
    assert.equal(h.rollover.steps[1].tool, "t3_thread_send");
    assert.equal(h.rollover.steps[1].arguments.freshContext, true);

    const freshThreadPlan = planRollover({
      threadId: "mcp:test-thread",
      provider: "antigravity",
      pendingBackgroundTasks: 1,
      repeat400Count: 4,
    });
    assert.equal(freshThreadPlan.mode, "fresh_thread");
    assert.equal(freshThreadPlan.steps[0].tool, "t3_thread_interrupt");
    assert.equal(freshThreadPlan.steps[1].tool, "t3_thread_launch");
    assert.equal(freshThreadPlan.steps[2].tool, "t3_thread_organize");
  });

  test("auditThreads reads a statev2.sqlite fixture read-only, skips settled & subagents, and flags unhealthy active threads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pg-audit-"));
    try {
      const dbPath = join(dir, "statev2.sqlite");
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE orchestration_v2_projection_threads (
          thread_id TEXT PRIMARY KEY,
          provider_instance_id TEXT,
          default_provider TEXT,
          updated_at TEXT,
          archived_at TEXT,
          deleted_at TEXT,
          payload_json TEXT
        );
        CREATE TABLE orchestration_v2_projection_thread_item_counts (
          thread_id TEXT PRIMARY KEY,
          item_count INTEGER
        );
        CREATE TABLE orchestration_v2_projection_runs (
          run_id TEXT PRIMARY KEY,
          thread_id TEXT,
          ordinal INTEGER,
          status TEXT
        );
        CREATE TABLE orchestration_v2_projection_turn_items (
          turn_item_id TEXT PRIMARY KEY,
          thread_id TEXT,
          type TEXT,
          status TEXT,
          updated_at TEXT
        );
      `);

      const nowIso = "2026-12-15T11:00:00.000Z";
      const oldBgIso = "2026-12-15T10:00:00.000Z";
      // 1. Active bloated Antigravity thread with orphaned running command + 2 trailing failed runs -> critical
      db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)").run(
        "mcp:active-bloated",
        "antigravity",
        "antigravity",
        nowIso,
        JSON.stringify({ settledAt: null, lineage: { parentThreadId: null } }),
      );
      db.prepare("INSERT INTO orchestration_v2_projection_thread_item_counts VALUES (?, ?)").run("mcp:active-bloated", 580);
      db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)").run("r1", "mcp:active-bloated", 1, "completed");
      db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)").run("r2", "mcp:active-bloated", 2, "failed");
      db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)").run("r3", "mcp:active-bloated", 3, "failed");
      db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)").run(
        "ti1",
        "mcp:active-bloated",
        "command_execution",
        "running",
        oldBgIso,
      );

      // 2. Settled huge thread -> MUST be ignored
      db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)").run(
        "mcp:settled-huge",
        "claudeAgent",
        "claudeAgent",
        nowIso,
        JSON.stringify({ settledAt: nowIso, unsettledAt: null }),
      );
      db.prepare("INSERT INTO orchestration_v2_projection_thread_item_counts VALUES (?, ?)").run("mcp:settled-huge", 2500);

      // 3. Re-opened thread (unsettledAt > settledAt) with healthy item count -> included as healthy when onlyFlagged=false
      db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)").run(
        "mcp:reopened-healthy",
        "claudeAgent",
        "claudeAgent",
        nowIso,
        JSON.stringify({ settledAt: "2026-12-15T09:00:00.000Z", unsettledAt: "2026-12-15T10:30:00.000Z" }),
      );
      db.prepare("INSERT INTO orchestration_v2_projection_thread_item_counts VALUES (?, ?)").run("mcp:reopened-healthy", 40);

      // 4. Child subagent thread -> MUST be ignored
      db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, NULL, NULL, ?)").run(
        "mcp:child-subagent",
        "antigravity",
        "antigravity",
        nowIso,
        JSON.stringify({ lineage: { parentThreadId: "mcp:active-bloated" } }),
      );
      db.prepare("INSERT INTO orchestration_v2_projection_thread_item_counts VALUES (?, ?)").run("mcp:child-subagent", 900);
      db.close();

      const res = await auditThreads({ dbPath, onlyFlagged: true, nowMs: Date.parse(nowIso) });
      assert.equal(res.ok, true);
      assert.equal(res.threads.length, 1);
      assert.equal(res.threads[0].threadId, "mcp:active-bloated");
      assert.equal(res.threads[0].status, "critical");
      assert.equal(res.threads[0].pendingBackgroundTasks, 1);
      assert.equal(res.threads[0].trailingFailedRuns, 2);
      assert.equal(res.threads[0].mustClearBackgroundTasks, true);

      const allRes = await auditThreads({ dbPath, onlyFlagged: false, nowMs: Date.parse(nowIso) });
      assert.equal(allRes.threads.length, 2);
      assert.ok(allRes.threads.some((t) => t.threadId === "mcp:reopened-healthy" && t.status === "healthy"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CLI subcommands (preflight, session-health, classify, rollover-plan) return expected exit codes & JSON", async () => {
    const runCli = async (args, stdin = "") => {
      const stdout = [];
      const stderr = [];
      const code = await cliMain(args, {
        out: (s) => stdout.push(s),
        err: (s) => stderr.push(s),
        readStdin: () => stdin,
      });
      return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
    };

    const okPreflight = await runCli([
      "preflight",
      "--provider",
      "antigravity",
      "--tool",
      "pull_request_read",
      "--input",
      JSON.stringify({ repository: "ORG/repo", number: 5 }),
    ]);
    assert.equal(okPreflight.code, 0);
    assert.equal(JSON.parse(okPreflight.stdout).ok, true);

    const badPreflight = await runCli([
      "preflight",
      "--provider",
      "antigravity",
      "--tool",
      "pull_request_read",
      "--input",
      JSON.stringify({ url: "https://github.com/ORG/repo/pull/5" }),
    ]);
    assert.equal(badPreflight.code, 1);
    assert.equal(JSON.parse(badPreflight.stdout).ok, false);

    const healthRot = await runCli([
      "session-health",
      "--provider",
      "antigravity",
      "--steps",
      "450",
      "--pending-bg",
      "1",
    ]);
    assert.equal(healthRot.code, 1);
    assert.equal(JSON.parse(healthRot.stdout).mustClearBackgroundTasks, true);

    const cls = await runCli([
      "classify",
      "--provider",
      "antigravity",
      "--attempts",
      "2",
      "--message",
      "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
    ]);
    assert.equal(cls.code, 0);
    assert.equal(JSON.parse(cls.stdout).recovery.circuitOpen, true);

    const plan = await runCli(["rollover-plan", "--thread", "mcp:t1", "--provider", "antigravity", "--pending-bg", "1"]);
    assert.equal(plan.code, 0);
    assert.equal(JSON.parse(plan.stdout).steps[0].tool, "t3_thread_interrupt");
  });
});

describe("provider-guard: Claude Code plugin hook & hooks.json wiring", () => {
  test("classifyFailure treats uppercase INTERNAL as 5xx but ignores lowercase 'internal' prose, and preflight requires tool_call.arguments object", () => {
    const prose = classifyFailure({ message: "internal configuration missing", provider: "antigravity" });
    assert.equal(prose.failureClass, FAILURE_CLASSES.UNKNOWN);
    assert.equal(prose.retryableSamePayload, false);

    const grpc = classifyFailure({ message: "INTERNAL (code 500): backend failure", provider: "antigravity" });
    assert.equal(grpc.failureClass, FAILURE_CLASSES.HTTP_5XX_INTERNAL);

    const omittedArgs = preflightToolCall({
      provider: "claudeAgent",
      toolName: "mcp__t3-code__tool_call",
      args: { name: "custom_deferred_tool" },
    });
    assert.equal(omittedArgs.ok, false);
    assert.ok(omittedArgs.issues.some((i) => i.code === "tool_call_arguments_not_object"));

    // Lowercase "unavailable" prose must NOT classify as 503 capacity; uppercase gRPC UNAVAILABLE must
    assert.equal(classifyFailure({ message: "feature unavailable in this environment", provider: "antigravity" }).failureClass, FAILURE_CLASSES.UNKNOWN);
    assert.equal(classifyFailure({ message: "UNAVAILABLE (code 503): backend busy", provider: "antigravity" }).failureClass, FAILURE_CLASSES.HTTP_503_529_CAPACITY);

    // Generic 400 mentioning "signature" without thinking/tool_use context stays http_400_invalid_argument
    assert.equal(
      classifyFailure({ message: "INVALID_ARGUMENT (code 400): webhook signature malformed", status: 400, provider: "antigravity" }).failureClass,
      FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT,
    );
  });

  test("Claude-to-Gemini failover t3_thread_launch omitting projectId passes BOTH codex-start-gate and provider-guard without deadlock, and CLI --tool tool_call preserves wrapper", async () => {
    const failoverInput = {
      hook_event_name: "PreToolUse",
      session_id: "sess-failover",
      cwd: "/repo/claude-cookbook",
      tool_name: "mcp__t3-code__t3_thread_launch",
      tool_input: {
        title: "Gemini takeover",
        message: "Repository: TOKYO-BEANS/claude-cookbook\nContinue PR work on checked worktree.",
        modelSelection: { provider: "antigravity", instanceId: "antigravity", model: "gemini-4-neon", options: { thought_level: "high" } },
        workspaceStrategy: { type: "existing_worktree", worktreePath: "/repo/claude-cookbook" },
      },
    };
    const gateDecision = decideStartGate({
      input: failoverInput,
      env: { CLAUDE_PROJECT_DIR: "/repo/claude-cookbook" },
      check: () => ({ start: true, cookbook: "same" }),
    });
    assert.equal(gateDecision, null, "codex-start-gate must allow failover without projectId");
    const guardDecision = decidePreTool({ input: failoverInput, now: 1_000, state: {} });
    assert.equal(guardDecision.output, null, "provider-guard must NOT block same-project/failover launch omitting projectId");

    // Empty string projectId when explicitly supplied is still blocked
    const emptyProj = preflightToolCall({
      provider: "antigravity",
      toolName: "t3_thread_launch",
      args: { projectId: "  ", title: "Bad", message: "hi" },
    });
    assert.equal(emptyProj.ok, false);
    assert.ok(emptyProj.issues.some((i) => i.code === "launch_invalid_project_id"));

    // CLI --tool tool_call must NOT strip { name, arguments } before preflightToolCall
    const stdout = [];
    const code = await cliMain(
      [
        "preflight",
        "--provider",
        "antigravity",
        "--tool",
        "tool_call",
        "--input",
        JSON.stringify({ name: "t3_thread_read", arguments: { threadId: "mcp:t1" } }),
      ],
      { out: (s) => stdout.push(s), err: () => {}, readStdin: () => "" },
    );
    assert.equal(code, 0);
    assert.equal(JSON.parse(stdout.join("\n")).ok, true);
  });

  test("hooks.json registers provider-guard.mjs on PreToolUse, PostToolUse, and PostToolUseFailure scoped strictly to t3-code", () => {
    const cfg = JSON.parse(readFileSync(HOOKS_JSON_PATH, "utf8"));
    const pre = cfg.hooks.PreToolUse.find((e) => e.hooks.some((h) => h.command.includes("hooks/provider-guard.mjs")));
    const post = cfg.hooks.PostToolUse.find((e) => e.hooks.some((h) => h.command.includes("hooks/provider-guard.mjs")));
    const fail = cfg.hooks.PostToolUseFailure.find((e) => e.hooks.some((h) => h.command.includes("hooks/provider-guard.mjs")));
    assert.ok(pre, "PreToolUse must register hooks/provider-guard.mjs");
    assert.ok(post, "PostToolUse must register hooks/provider-guard.mjs");
    assert.ok(fail, "PostToolUseFailure must register hooks/provider-guard.mjs");
    assert.match("mcp__t3-code__t3_thread_launch", new RegExp(pre.matcher));
    assert.match("mcp__t3_code__t3_thread_interrupt", new RegExp(post.matcher));
    assert.match("mcp__t3-code__t3_thread_send", new RegExp(fail.matcher));
    assert.doesNotMatch("mcp__github__pull_request_read", new RegExp(pre.matcher));
    assert.doesNotMatch("mcp__github__pull_request_read", MATCHER_RE);
  });

  test("decidePreTool ignores non-T3 servers like mcp__github__pull_request_read, warns on Gemini model even with non-matching instanceId, and blocks >4 rapid launches", () => {
    // Non-T3 GitHub MCP tool must never be blocked
    const ghRead = decidePreTool({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-gh",
        tool_name: "mcp__github__pull_request_read",
        tool_input: { method: "get", owner: "ORG", repo: "repo", pullNumber: 12 },
      },
      now: 1_000,
      state: {},
    });
    assert.equal(ghRead.output, null);

    // Custom instanceId with gemini model must still emit the 5 KB soft note
    const gemWarn = decidePreTool({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-gem",
        tool_name: "mcp__t3-code__t3_thread_launch",
        tool_input: {
          projectId: "mcp:p1",
          title: "Big Gemini brief",
          message: "x".repeat(5_200),
          modelSelection: { instanceId: "custom-slot-1", model: "gemini-4-neon" },
        },
      },
      now: 2_000,
      state: {},
    });
    assert.ok(gemWarn.output?.hookSpecificOutput?.additionalContext?.includes(">5 KB"));

    // Sliding 10s launch burst: 4 launches pass on Claude, 5th within window is denied
    let st = {};
    for (let i = 1; i <= 4; i++) {
      const r = decidePreTool({
        input: {
          hook_event_name: "PreToolUse",
          session_id: "sess-burst",
          tool_name: "mcp__t3-code__t3_thread_launch",
          tool_input: { projectId: "mcp:p1", title: `W${i}`, message: "brief" },
        },
        now: 10_000 + i * 500,
        state: st,
      });
      assert.equal(r.output, null, `launch ${i} should pass`);
      st = r.state;
    }
    const fifth = decidePreTool({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-burst",
        tool_name: "mcp__t3-code__t3_thread_launch",
        tool_input: { projectId: "mcp:p1", title: "W5", message: "brief" },
      },
      now: 13_000,
      state: st,
    });
    assert.equal(fifth.output?.hookSpecificOutput?.permissionDecision, "deny");
    assert.ok(fifth.output.hookSpecificOutput.permissionDecisionReason.includes("parallel_launch_burst"));
  });

  test("extractErrorText handles top-level content-block arrays, PostToolUseFailure payloads, and TTL expiry of pendingBgThreads", () => {
    // Top-level MCP content block array error
    const arrErr = extractErrorText([
      { type: "text", text: "Error: GitHub has no working credential for this host." },
    ]);
    assert.ok(arrErr.includes("GitHub has no working credential"));

    // PostToolUseFailure with Claude Code error payload shape
    let state = {};
    const io = {
      readState: () => state,
      writeState: (_s, next) => {
        state = next;
      },
    };
    const env = { T3CODE_THREAD_ID: "mcp:t-ttl" };
    const failOut = runHook({
      input: {
        hook_event_name: "PostToolUseFailure",
        session_id: "sess-fail-event",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-ttl", freshContext: true, message: "rotate" },
        error: "The current session is still running background agents or commands, and a fresh session would end them.",
      },
      env,
      now: 1_000,
      io,
    });
    assert.equal(failOut?.hookSpecificOutput?.hookEventName, "PostToolUseFailure");
    assert.ok(failOut.hookSpecificOutput.additionalContext.includes("t3_thread_interrupt"));
    assert.equal(Object.keys(state.pendingBgThreads).length, 1);

    // Blocked immediately after failure
    const blockedNow = runHook({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-fail-event",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-ttl", freshContext: true, message: "retry" },
      },
      env,
      now: 5_000,
      io,
    });
    assert.equal(blockedNow?.hookSpecificOutput?.permissionDecision, "deny");

    // Once past BG_FLAG_TTL_MS, stale flag expires and no longer blocks forever
    const allowedAfterTtl = runHook({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-fail-event",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-ttl", freshContext: true, message: "after bg finished" },
      },
      env,
      now: 1_000 + BG_FLAG_TTL_MS + 1_000,
      io,
    });
    assert.equal(allowedAfterTtl, null);
  });

  test("decidePreTool denies invalid pull_request_read with dual permissionDecisionReason + additionalContext", () => {
    const r = decidePreTool({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-1",
        tool_name: "mcp__t3-code__pull_request_read",
        tool_input: { url: "https://github.com/ORG/repo/pull/1" },
      },
      state: {},
    });
    assert.equal(r.output?.hookSpecificOutput?.permissionDecision, "deny");
    assert.ok(r.output.hookSpecificOutput.permissionDecisionReason.includes("pull_request_read_unknown_url"));
    assert.equal(r.output.hookSpecificOutput.additionalContext, r.output.hookSpecificOutput.permissionDecisionReason);
  });

  test("decidePostTool tracks per-thread orphaned bg without cross-thread bleed, ignores task_not_found bg flag, and ignores prose in read tools", () => {
    let state = {};
    const io = {
      readState: () => state,
      writeState: (_s, next) => {
        state = next;
      },
    };
    const env = { T3CODE_THREAD_ID: "mcp:t-bg-a" };

    // 0. Reading a thread/PR whose prose mentions errors must NOT false-positive as a tool error
    const benignRead = runHook({
      input: {
        hook_event_name: "PostToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_read",
        tool_input: { threadId: "mcp:t-bg-a" },
        tool_response: {
          isError: false,
          content: "Summary: fixed UNAVAILABLE, INVALID_ARGUMENT, VALIDATION_REQUIRED, and still running background agents.",
        },
      },
      env,
      now: 500,
      io,
    });
    assert.equal(benignRead, null);
    assert.equal(state.consecutiveFailures, 0);
    assert.deepEqual(state.pendingBgThreads, {});

    // 0b. t3_background_wait task_not_found must NOT block freshContext:true
    runHook({
      input: {
        hook_event_name: "PostToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_background_wait",
        tool_input: { ids: ["gone-1"] },
        tool_response: {
          isError: true,
          content: 'Error: {"_tag":"OrchestratorMcpFailure","code":"task_not_found","message":"None of these IDs is running background work on this thread"}',
        },
      },
      env,
      now: 750,
      io,
    });
    assert.deepEqual(state.pendingBgThreads, {});

    // 1. PostToolUse sees active orphaned background task error on thread A
    const postErr = runHook({
      input: {
        hook_event_name: "PostToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-bg-a", freshContext: true, message: "rotate" },
        tool_response: {
          isError: true,
          content: "The current session is still running background agents or commands, and a fresh session would end them.",
        },
      },
      env,
      now: 1000,
      io,
    });
    assert.ok(postErr?.hookSpecificOutput?.additionalContext?.includes("t3_thread_interrupt"));
    assert.equal(Object.keys(state.pendingBgThreads).length, 1);
    // State must contain zero error message text and zero raw thread IDs
    assert.equal(JSON.stringify(state).includes("still running"), false);
    assert.equal(JSON.stringify(state).includes("mcp:t-bg-a"), false);

    // 2a. Retrying freshContext:true on thread A is blocked by PreToolUse
    const blockedA = runHook({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-bg-a", freshContext: true, message: "retry" },
      },
      env,
      now: 2000,
      io,
    });
    assert.equal(blockedA?.hookSpecificOutput?.permissionDecision, "deny");
    assert.ok(blockedA.hookSpecificOutput.permissionDecisionReason.includes("fresh_context_blocked_by_pending_bg"));

    // 2b. Unrelated thread B is NOT blocked (no cross-thread bleed), and normal send on B does not clear A
    const allowedB = runHook({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-bg-b", freshContext: true, message: "other thread" },
      },
      env,
      now: 2100,
      io,
    });
    assert.equal(allowedB, null);
    runHook({
      input: {
        hook_event_name: "PostToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-bg-b", message: "normal send" },
        tool_response: { ok: true },
      },
      env,
      now: 2200,
      io,
    });
    assert.equal(Object.keys(state.pendingBgThreads).length, 1);

    // 3. t3_thread_interrupt(stop: true) via tool_call wrapper succeeds on thread A -> clears thread A
    runHook({
      input: {
        hook_event_name: "PostToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__tool_call",
        tool_input: { name: "t3_thread_interrupt", arguments: { threadId: "mcp:t-bg-a", stop: true } },
        tool_response: { ok: true },
      },
      env,
      now: 3000,
      io,
    });
    assert.deepEqual(state.pendingBgThreads, {});

    // 4. freshContext:true on thread A now passes PreToolUse
    const allowedA = runHook({
      input: {
        hook_event_name: "PreToolUse",
        session_id: "sess-bg",
        tool_name: "mcp__t3-code__t3_thread_send",
        tool_input: { threadId: "mcp:t-bg-a", freshContext: true, message: "clean rollover" },
      },
      env,
      now: 4000,
      io,
    });
    assert.equal(allowedA, null);
  });

  test("hook subprocess persists state across calls (PostToolUse -> PreToolUse -> interrupt -> PreToolUse) and fails open on malformed stdin", () => {
    const homeDir = mkdtempSync(join(tmpdir(), "pg-hook-home-"));
    try {
      const env = { ...process.env, HOME: homeDir, T3CODE_THREAD_ID: "mcp:e2e-thread" };
      const callSub = (payload) =>
        execFileSync(process.execPath, [HOOK_PATH], {
          input: typeof payload === "string" ? payload : JSON.stringify(payload),
          env,
          encoding: "utf8",
        });

      // Malformed JSON -> silent exit 0
      assert.equal(callSub("{not json").trim(), "");

      // Invalid watch_pull_request -> denial JSON on stdout
      const denyOut = JSON.parse(
        callSub({
          hook_event_name: "PreToolUse",
          session_id: "e2e-session-1",
          tool_name: "mcp__t3-code__watch_pull_request",
          tool_input: {},
        }),
      );
      assert.equal(denyOut.hookSpecificOutput.permissionDecision, "deny");

      // Cross-process state test: PostToolUse orphaned bg -> persisted on disk -> read back in next PreToolUse process!
      const postOut = JSON.parse(
        callSub({
          hook_event_name: "PostToolUse",
          session_id: "e2e-persist",
          tool_name: "mcp__t3-code__t3_thread_send",
          tool_input: { threadId: "mcp:e2e-thread", freshContext: true, message: "rotate" },
          tool_response: {
            isError: true,
            content: "The current session is still running background agents or commands, and a fresh session would end them.",
          },
        }),
      );
      assert.ok(postOut.hookSpecificOutput.additionalContext.includes("t3_thread_interrupt"));

      const blockedNext = JSON.parse(
        callSub({
          hook_event_name: "PreToolUse",
          session_id: "e2e-persist",
          tool_name: "mcp__t3-code__t3_thread_send",
          tool_input: { threadId: "mcp:e2e-thread", freshContext: true, message: "retry" },
        }),
      );
      assert.equal(blockedNext.hookSpecificOutput.permissionDecision, "deny");
      assert.ok(blockedNext.hookSpecificOutput.permissionDecisionReason.includes("fresh_context_blocked_by_pending_bg"));

      // Clear via t3_thread_interrupt(stop: true) -> next PreToolUse passes
      assert.equal(
        callSub({
          hook_event_name: "PostToolUse",
          session_id: "e2e-persist",
          tool_name: "mcp__t3-code__t3_thread_interrupt",
          tool_input: { threadId: "mcp:e2e-thread", stop: true },
          tool_response: { ok: true },
        }).trim(),
        "",
      );
      assert.equal(
        callSub({
          hook_event_name: "PreToolUse",
          session_id: "e2e-persist",
          tool_name: "mcp__t3-code__t3_thread_send",
          tool_input: { threadId: "mcp:e2e-thread", freshContext: true, message: "now clean" },
        }).trim(),
        "",
      );
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("concurrent hook subprocesses serialize session counter increments without lost updates", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "pg-hook-race-"));
    try {
      const env = { ...process.env, HOME: homeDir, T3CODE_THREAD_ID: "mcp:race-thread" };
      const payload = JSON.stringify({
        hook_event_name: "PostToolUseFailure",
        session_id: "race-session",
        tool_name: "mcp__t3-code__t3_thread_launch",
        tool_input: { projectId: "mcp:p1", title: "W" },
        error: "INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
      });
      const runOne = () =>
        new Promise((resolve, reject) => {
          const child = spawn(process.execPath, [HOOK_PATH], { env });
          child.on("error", reject);
          child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
          child.stdin.end(payload);
        });
      await Promise.all([runOne(), runOne(), runOne(), runOne()]);
      const dir = join(homeDir, ".local", "share", "claude-cookbook", "provider-guard", "sessions");
      const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
      assert.equal(files.length, 1);
      const saved = JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
      assert.equal(saved.consecutiveFailures, 4);
      assert.equal(saved.sameClassStreak, 4);
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });
});

describe("provider-guard: seeded fast-check property invariants", () => {
  const HEALTH_ORDER = { healthy: 0, warn: 1, rotate: 2, critical: 3 };
  const SEV_ORDER = { pass: 0, warn: 1, block: 2 };

  test("1. totality: preflight, batch, health, rollover, classify, and recovery never throw on arbitrary JSON/strings", () => {
    let hits = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDERS),
        fc.oneof(fc.string(), fc.jsonValue()),
        fc.string(),
        fc.string(),
        fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 600 })),
        (provider, rawArgs, toolName, message, status) => {
          hits++;
          const pre = preflightToolCall({ provider, toolName, args: rawArgs });
          assert.equal(typeof pre.ok, "boolean");
          const batch = preflightLaunchBatch({ provider, calls: [{ toolName, args: rawArgs }] });
          assert.equal(typeof batch.ok, "boolean");
          const health = assessSessionHealth({ provider, steps: rawArgs, tokens: status, pendingBackgroundTasks: status });
          assert.ok(health.status in HEALTH_ORDER);
          const plan = planRollover({ threadId: toolName, provider, pendingBackgroundTasks: status, repeat400Count: status });
          assert.ok(Array.isArray(plan.steps) && plan.steps.length >= 1);
          const cls = classifyFailure({ message, code: toolName, status, provider });
          assert.ok(Object.values(FAILURE_CLASSES).includes(cls.failureClass));
          const rec = decideRecovery({ latest: cls, session: { provider, steps: 10, tokens: 1000 } });
          assert.equal(typeof rec.allowRetrySamePayload, "boolean");
          assert.equal(typeof rec.circuitOpen, "boolean");
        },
      ),
      { seed: 2026121501, numRuns: 500 },
    );
    assert.ok(hits >= 500);
  });

  test("2. non-retryable 4xx / Stop #4 / mixed-class circuit-breaker / interrupt-before-rollover invariants", () => {
    const cov = {
      nonRetryableChecked: 0,
      authStopOwner: 0,
      circuitTripped: 0,
      mixedStreakTripped: 0,
      bgClearedFirst: 0,
      transientRetry: 0,
    };
    const allClasses = Object.values(FAILURE_CLASSES);

    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDERS),
        fc.constantFrom(...allClasses),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 900 }),
        fc.integer({ min: 0, max: 420_000 }),
        fc.integer({ min: 0, max: 4 }),
        (provider, failureClass, attempt, extraFailures, steps, tokens, pendingBackgroundTasks) => {
          const consecutiveFailures = attempt + extraFailures;
          const rec = decideRecovery({
            latest: { failureClass, attempt, provider },
            session: {
              provider,
              steps,
              tokens,
              pendingBackgroundTasks,
              consecutiveFailures,
            },
            threadId: "mcp:prop-thread",
          });

          // Source: recipes/provider-guardrails.md — non-retryable classes NEVER allow retrying same payload.
          if (NON_RETRYABLE_SAME_PAYLOAD.has(failureClass)) {
            cov.nonRetryableChecked++;
            assert.equal(rec.allowRetrySamePayload, false, `${failureClass} must never allow same-payload retry`);
          }

          // Source: CLAUDE.md Stop #4 — auth/verification errors ALWAYS stop for owner.
          if (failureClass === FAILURE_CLASSES.AUTH_VERIFICATION_REQUIRED) {
            cov.authStopOwner++;
            assert.equal(rec.action, "stop_for_owner");
            assert.equal(rec.circuitOpen, true);
          }

          // Source: global circuit-breaker cap — >= MAX_CONSECUTIVE_FAILURES (even mixed-class attempt=1)
          // ALWAYS opens circuit & forbids same-payload retry.
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            cov.circuitTripped++;
            if (attempt === 1) cov.mixedStreakTripped++;
            assert.equal(rec.circuitOpen, true, `consecutiveFailures=${consecutiveFailures} must open circuit for ${failureClass}`);
            assert.equal(rec.allowRetrySamePayload, false);
          } else if (rec.action === "retry_with_backoff") {
            cov.transientRetry++;
            assert.ok(typeof rec.backoffMs === "number" && rec.backoffMs > 0);
          }

          // Source: observed T3 freshContext rejection — any rollover with pendingBackgroundTasks > 0
          // MUST schedule t3_thread_interrupt(stop: true) as Step 1.
          if (pendingBackgroundTasks > 0 && (rec.action === "clear_bg_and_rollover" || rec.action === "rollover_fresh_context")) {
            cov.bgClearedFirst++;
            assert.equal(rec.action, "clear_bg_and_rollover");
            assert.equal(rec.rollover?.steps?.[0]?.tool, "t3_thread_interrupt");
            assert.equal(rec.rollover?.steps?.[0]?.arguments?.stop, true);
          }
        },
      ),
      { seed: 2026121502, numRuns: 1000 },
    );

    for (const [k, count] of Object.entries(cov)) {
      assert.ok(count > 0, `property branch "${k}" had 0 hits`);
    }
  });

  test("3. session health monotonicity: worse metrics (incl. bgAge) never produce a healthier status", () => {
    const cov = { healthy: 0, warn: 0, rotate: 0, critical: 0, nonStaleBgWarn: 0 };
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDERS),
        fc.integer({ min: 0, max: 1_200 }),
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 400_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 2 }),
        (provider, steps, dSteps, tokens, dTokens, bg, dBg, bgAge, dBgAge, fails, dFails) => {
          const base = assessSessionHealth({
            provider,
            steps,
            tokens,
            pendingBackgroundTasks: bg,
            oldestPendingBgMinutes: bg > 0 ? bgAge : 0,
            consecutiveFailures: fails,
          });
          const worse = assessSessionHealth({
            provider,
            steps: steps + dSteps,
            tokens: tokens + dTokens,
            pendingBackgroundTasks: bg + dBg,
            oldestPendingBgMinutes: bg + dBg > 0 ? bgAge + dBgAge : 0,
            consecutiveFailures: fails + dFails,
          });
          cov[base.status]++;
          if (bg > 0 && bgAge < PROVIDER_LIMITS[provider].staleBgMinutes && base.status === "warn") {
            cov.nonStaleBgWarn++;
          }
          assert.ok(
            HEALTH_ORDER[worse.status] >= HEALTH_ORDER[base.status],
            `monotonicity violated: ${base.status} -> ${worse.status}`,
          );
          if (base.shouldRollover) {
            assert.equal(worse.shouldRollover, true);
          }
        },
      ),
      { seed: 2026121503, numRuns: 1000 },
    );
    for (const [k, count] of Object.entries(cov)) {
      assert.ok(count > 0, `health status "${k}" had 0 hits`);
    }
  });

  test("4. Antigravity launch preflight monotonicity: larger batch or larger brief never becomes safer", () => {
    const cov = { pass: 0, warn: 0, block: 0 };
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 50, max: 6_500 }),
        fc.integer({ min: 0, max: 3_000 }),
        (batch, dBatch, len, dLen) => {
          const make = (b, n) =>
            preflightToolCall({
              provider: "antigravity",
              toolName: "t3_thread_launch",
              batchSize: b,
              args: {
                projectId: "mcp:p1",
                title: "Worker",
                workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true },
                message: "a".repeat(n),
              },
            });
          const small = make(batch, len);
          const big = make(batch + dBatch, len + dLen);
          cov[small.severity]++;
          assert.ok(
            SEV_ORDER[big.severity] >= SEV_ORDER[small.severity],
            `preflight monotonicity violated: (${batch},${len})=${small.severity} -> (${batch + dBatch},${len + dLen})=${big.severity}`,
          );
          if (batch + dBatch > PROVIDER_LIMITS.antigravity.maxParallelLaunches) {
            assert.equal(big.ok, false);
          }
        },
      ),
      { seed: 2026121504, numRuns: 600 },
    );
    for (const [k, count] of Object.entries(cov)) {
      assert.ok(count > 0, `preflight severity "${k}" had 0 hits`);
    }
  });
});
