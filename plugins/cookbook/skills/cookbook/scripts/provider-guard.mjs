#!/usr/bin/env node
// Provider & harness failure guardrails (recipes/provider-guardrails.md).
// Prevents recurring HTTP 400 INVALID_ARGUMENT loops, malformed/oversized MCP
// tool_call bursts, oversized session cliffs, orphaned pendingBackgroundTasks
// blocking freshContext rollovers, and unguarded retry loops across Gemini
// (Antigravity), Claude, and Codex.
//
// Pure decision functions + thin CLI (zero runtime dependencies, Node >=24):
//   node provider-guard.mjs preflight [--provider antigravity|claudeAgent|codex] [--tool <name>] [--batch <n>] [--pending-bg <n>] [--input <json>]
//   node provider-guard.mjs session-health --provider <p> --steps <n> [--tokens <n>] [--pending-bg <n>] [--oldest-bg-min <n>] [--thread <id>]
//   node provider-guard.mjs classify [--provider <p>] [--attempts <n>] [--steps <n>] [--tokens <n>] [--pending-bg <n>] [--message <text>]
//   node provider-guard.mjs rollover-plan --thread <id> [--provider <p>] [--pending-bg <n>] [--repeat-400 <n>] [--mode in_place|fresh_thread]
//   node provider-guard.mjs audit-threads [--db <path>] [--only-flagged]
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const PROVIDERS = Object.freeze(["antigravity", "claudeAgent", "codex"]);

// Measured failure thresholds from local T3 Code / ACP / Claude / Codex logs (15 Dec 2026):
// - Antigravity HTTP 400 INVALID_ARGUMENT triggered on parallel 2-3x t3_thread_launch
//   MCP bursts (~2.2-5 KB nested JSON each) and at 589-600 steps / ~381k tokens.
// - Long-running coordinator threads reached 700-2,872 items without proactive rollover.
export const PROVIDER_LIMITS = Object.freeze({
  antigravity: Object.freeze({
    maxParallelLaunches: 1,
    warnArgBytes: 3_500,
    maxArgBytes: 6_000,
    warnLaunchMessageBytes: 3_000,
    maxLaunchMessageBytes: 5_000,
    maxNestingDepth: 12,
    stepsWarn: 250,
    stepsRotate: 400,
    stepsCritical: 520,
    tokensWarn: 180_000,
    tokensRotate: 280_000,
    tokensCritical: 340_000,
    staleBgMinutes: 15,
  }),
  claudeAgent: Object.freeze({
    maxParallelLaunches: 4,
    warnArgBytes: 16_000,
    maxArgBytes: 32_000,
    warnLaunchMessageBytes: 10_000,
    maxLaunchMessageBytes: 20_000,
    maxNestingDepth: 16,
    stepsWarn: 400,
    stepsRotate: 700,
    stepsCritical: 1_000,
    tokensWarn: 140_000,
    tokensRotate: 170_000,
    tokensCritical: 190_000,
    staleBgMinutes: 20,
  }),
  codex: Object.freeze({
    maxParallelLaunches: 3,
    warnArgBytes: 12_000,
    maxArgBytes: 24_000,
    warnLaunchMessageBytes: 8_000,
    maxLaunchMessageBytes: 16_000,
    maxNestingDepth: 14,
    stepsWarn: 300,
    stepsRotate: 500,
    stepsCritical: 750,
    tokensWarn: 150_000,
    tokensRotate: 220_000,
    tokensCritical: 260_000,
    staleBgMinutes: 20,
  }),
});

export const MAX_CONSECUTIVE_FAILURES = 3;
export const MAX_TRANSIENT_RETRIES = 2;
export const MAX_INSPECT_CHARS = 4_000;

export const FAILURE_CLASSES = Object.freeze({
  HTTP_400_INVALID_ARGUMENT: "http_400_invalid_argument",
  CLAUDE_HISTORY_CORRUPT_400: "claude_thinking_or_tool_pairing_400",
  CONTEXT_OVERFLOW: "context_overflow",
  ORPHANED_BACKGROUND_TASK: "orphaned_background_task",
  TOOL_SCHEMA_OR_ARGS: "tool_schema_or_args",
  AUTH_VERIFICATION_REQUIRED: "auth_verification_required",
  MISSING_GITHUB_MCP_CRED: "missing_github_mcp_cred",
  HTTP_503_529_CAPACITY: "http_503_529_capacity",
  HTTP_429_QUOTA_OR_RATE: "http_429_quota_or_rate",
  HTTP_5XX_INTERNAL: "http_5xx_internal",
  TRANSPORT_DISCONNECT_TIMEOUT: "transport_disconnect_timeout",
  PEER_UNREACHABLE: "peer_unreachable",
  SERVER_SHUTDOWN_INTERRUPT: "server_shutdown_interrupt",
  UNKNOWN: "unknown",
});

// Classes where retrying the exact same request payload is strictly forbidden.
export const NON_RETRYABLE_SAME_PAYLOAD = Object.freeze(
  new Set([
    FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT,
    FAILURE_CLASSES.CLAUDE_HISTORY_CORRUPT_400,
    FAILURE_CLASSES.CONTEXT_OVERFLOW,
    FAILURE_CLASSES.ORPHANED_BACKGROUND_TASK,
    FAILURE_CLASSES.TOOL_SCHEMA_OR_ARGS,
    FAILURE_CLASSES.AUTH_VERIFICATION_REQUIRED,
    FAILURE_CLASSES.MISSING_GITHUB_MCP_CRED,
  ]),
);

const SEVERITY_RANK = Object.freeze({ pass: 0, warn: 1, block: 2 });
const HEALTH_RANK = Object.freeze({ healthy: 0, warn: 1, rotate: 2, critical: 3 });

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : "");
const nonNegInt = (v, fallback = 0) => {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

export function normalizeProvider(provider) {
  const p = str(provider).trim().toLowerCase();
  if (!p) return "antigravity";
  if (p.startsWith("claude") || p === "anthropic") return "claudeAgent";
  if (p.startsWith("codex") || p === "openai") return "codex";
  if (p.startsWith("antigravity") || p.startsWith("gemini") || p === "google") return "antigravity";
  return "antigravity";
}

export function limitsFor(provider) {
  return PROVIDER_LIMITS[normalizeProvider(provider)];
}

// Normalize MCP tool names such as "mcp__t3-code__t3_thread_launch" or "t3-code.t3_thread_launch"
// to their base tool name ("t3_thread_launch"), while keeping raw name to catch typos.
// Pure linear string scanning (zero regex backtracking / ReDoS).
export function baseToolName(toolName) {
  const raw = str(toolName).trim();
  if (raw.startsWith("mcp__")) {
    const sep = raw.indexOf("__", 5);
    if (sep > 5 && sep + 2 < raw.length) return raw.slice(sep + 2);
  }
  const dot = raw.indexOf(".");
  if (dot > 0 && dot + 1 < raw.length && raw.indexOf(".", dot + 1) === -1 && /^[a-z0-9_-]+$/i.test(raw.slice(0, dot)) && /^[a-z0-9_-]+$/i.test(raw.slice(dot + 1))) {
    return raw.slice(dot + 1);
  }
  return raw;
}

// Compute serialized byte size, max nesting depth, and detect lone UTF-16 surrogates
// (which cause strict JSON/protobuf decoders to return HTTP 400 INVALID_ARGUMENT).
export function inspectJsonPayload(value, maxDepthGuard = 64) {
  let bytes = 0;
  let serializable = true;
  let hasLoneSurrogate = false;
  let maxDepth = 0;

  try {
    const serialized = JSON.stringify(value);
    bytes = serialized === undefined ? 0 : Buffer.byteLength(serialized, "utf8");
  } catch {
    serializable = false;
  }

  const seen = new Set();
  function walk(node, depth) {
    if (depth > maxDepth) maxDepth = depth;
    if (depth > maxDepthGuard) return;
    if (typeof node === "string") {
      if (!hasLoneSurrogate && hasLoneSurrogatePair(node)) hasLoneSurrogate = true;
      return;
    }
    if (node === null || typeof node !== "object") return;
    if (seen.has(node)) {
      serializable = false;
      return;
    }
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], depth + 1);
    } else {
      for (const k of Object.keys(node)) {
        if (!hasLoneSurrogate && hasLoneSurrogatePair(k)) hasLoneSurrogate = true;
        walk(node[k], depth + 1);
      }
    }
    seen.delete(node);
  }
  walk(value, 0);

  return { bytes, maxDepth, serializable, hasLoneSurrogate };
}

function hasLoneSurrogatePair(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 >= s.length) return true;
      const next = s.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// Detect accidental double-encoded JSON strings inside MCP `arguments` fields.
function looksLikeDoubleEncodedObject(v) {
  if (typeof v !== "string") return false;
  const trimmed = v.trim();
  if (trimmed.length < 2 || trimmed[0] !== "{" || trimmed[trimmed.length - 1] !== "}") return false;
  try {
    const parsed = JSON.parse(trimmed);
    return isObject(parsed);
  } catch {
    return false;
  }
}

function worstSeverity(issues) {
  let worst = "pass";
  for (const issue of issues) {
    if ((SEVERITY_RANK[issue.severity] ?? 0) > SEVERITY_RANK[worst]) {
      worst = issue.severity;
    }
  }
  return worst;
}

const VALID_WORKSPACE_TYPES = new Set(["worktree", "existing_worktree", "root"]);
const HALLUCINATED_MCP_TOOL = /^mcp_t3-code_/i;

// 1. Preflight check for a single tool call (MCP or deferred T3 tool_call wrapper).
export function preflightToolCall({
  provider = "antigravity",
  toolName = "",
  args = {},
  batchSize = 1,
  pendingBackgroundTasks = 0,
} = {}) {
  const prov = normalizeProvider(provider);
  const limits = limitsFor(prov);
  const rawName = str(toolName).trim();
  const base = baseToolName(rawName);
  const batch = Math.max(1, nonNegInt(batchSize, 1));
  const pendingBg = nonNegInt(pendingBackgroundTasks, 0);
  const issues = [];

  const push = (code, severity, message, fix) => issues.push({ code, severity, message, fix });

  if (!rawName) {
    push("missing_tool_name", "block", "Tool call has an empty toolName.", "Provide the exact MCP/tool name from tool_search.");
  } else if (HALLUCINATED_MCP_TOOL.test(rawName)) {
    push(
      "hallucinated_tool_name",
      "block",
      `Tool name "${rawName}" uses single-underscore mcp_t3-code_ prefix instead of call_mcp_tool / declared tool name.`,
      'Call `call_mcp_tool` with `ServerName: "t3-code"`, `ToolName: "tool_call"`, or the declared MCP tool name.',
    );
  }

  // Unwrap Antigravity `call_mcp_tool` or deferred `tool_call` wrapper.
  let effectiveTool = base;
  let effectiveArgs = args;

  if (base === "call_mcp_tool") {
    if (!isObject(args)) {
      push("invalid_wrapper_args", "block", "`call_mcp_tool` arguments must be a JSON object.", "Pass `{ ServerName, ToolName, Arguments }`.");
    } else {
      const innerTool = str(args.ToolName).trim();
      const innerArgs = args.Arguments;
      if (!innerTool) {
        push("missing_inner_tool_name", "block", "`call_mcp_tool` requires a non-empty `ToolName`.", "Set `ToolName` to a declared MCP tool such as `tool_call` or `tool_search`.");
      }
      if (!isObject(innerArgs)) {
        push("invalid_inner_arguments", "block", "`call_mcp_tool.Arguments` must be a plain JSON object.", "Pass a JSON object for `Arguments`, never a JSON-encoded string or array.");
      } else if (innerTool === "tool_call") {
        effectiveTool = baseToolName(innerArgs.name);
        effectiveArgs = innerArgs.arguments;
        if (!str(innerArgs.name).trim()) {
          push("tool_call_missing_name", "block", "`t3-code` `tool_call` requires a non-empty string `name`.", "Run `tool_search` first and pass the exact tool `name`.");
        }
        if (!isObject(innerArgs.arguments)) {
          push(
            "tool_call_arguments_not_object",
            "block",
            looksLikeDoubleEncodedObject(innerArgs.arguments)
              ? "`tool_call.arguments` was double-encoded as a JSON string instead of a JSON object."
              : "`tool_call.arguments` must be a JSON object.",
            "Pass a plain JSON object for `arguments`, never a stringified JSON blob or omitted value.",
          );
        }
      } else {
        effectiveTool = baseToolName(innerTool);
        effectiveArgs = innerArgs;
      }
    }
  } else if (base === "tool_call") {
    if (!isObject(args)) {
      push("invalid_tool_call_args", "block", "`tool_call` requires a JSON object `{ name, arguments }`.", "Pass `{ name, arguments }` as an object.");
    } else {
      effectiveTool = baseToolName(args.name);
      effectiveArgs = args.arguments;
      if (!str(args.name).trim()) {
        push("tool_call_missing_name", "block", "`tool_call` requires a non-empty string `name`.", "Run `tool_search` and pass the exact deferred tool `name`.");
      }
      if (!isObject(args.arguments)) {
        push(
          "tool_call_arguments_not_object",
          "block",
          looksLikeDoubleEncodedObject(args.arguments)
            ? "`tool_call.arguments` was double-encoded as a JSON string instead of a JSON object."
            : "`tool_call.arguments` must be a JSON object.",
          "Pass a plain JSON object for `arguments`.",
        );
      }
    }
  } else if (args !== undefined && !isObject(args)) {
    push("args_not_object", "block", `Arguments for \`${base}\` must be a JSON object.`, "Pass a plain JSON object.");
  }

  const metric = inspectJsonPayload(args);
  if (!metric.serializable) {
    push("non_serializable_args", "block", "Tool arguments contain circular references or cannot serialize to JSON.", "Remove circular references and pass plain JSON values.");
  }
  if (metric.hasLoneSurrogate) {
    push("lone_utf16_surrogate", "block", "Tool arguments contain a lone UTF-16 surrogate that breaks strict JSON/protobuf APIs (HTTP 400).", "Strip broken surrogate characters before sending.");
  }
  if (metric.maxDepth > limits.maxNestingDepth) {
    push(
      "excessive_json_depth",
      "block",
      `Tool arguments nesting depth (${metric.maxDepth}) exceeds ${prov} limit (${limits.maxNestingDepth}).`,
      "Flatten nested objects or write structured data to a file path.",
    );
  }

  // Size ceilings on outer payload.
  if (metric.bytes > limits.maxArgBytes) {
    push(
      "oversized_tool_payload",
      "block",
      `Serialized tool arguments (${metric.bytes} bytes) exceed ${prov} hard ceiling (${limits.maxArgBytes} bytes).`,
      "Trim the inline message/payload or move long specs into a repository file and reference its path.",
    );
  } else if (metric.bytes > limits.warnArgBytes) {
    push(
      "large_tool_payload",
      "warn",
      `Serialized tool arguments (${metric.bytes} bytes) exceed ${prov} soft ceiling (${limits.warnArgBytes} bytes).`,
      "Keep inline briefs concise (<=3 KB on Antigravity) to avoid streamGenerateContent HTTP 400 aborts.",
    );
  }

  const effObj = isObject(effectiveArgs) ? effectiveArgs : {};
  let messageBytes = 0;

  // Tool-specific schema & failure-pattern guards (mined from real local failures).
  if (effectiveTool === "t3_thread_launch") {
    if (batch > limits.maxParallelLaunches) {
      push(
        "parallel_launch_burst",
        "block",
        `Parallel \`t3_thread_launch\` burst (${batch} calls in one turn) exceeds ${prov} ceiling (${limits.maxParallelLaunches}).`,
        "Launch one thread per turn sequentially on Antigravity/Gemini to prevent streamGenerateContent HTTP 400 INVALID_ARGUMENT.",
      );
    }
    if (effObj.projectId !== undefined && !str(effObj.projectId).trim()) {
      push("launch_invalid_project_id", "block", "`t3_thread_launch.projectId` must be a non-empty string when provided.", "Pass a valid `projectId` from `t3_project_list` or omit `projectId` for same-project / failover launches.");
    }
    if (!str(effObj.title).trim()) {
      push("launch_missing_title", "block", "`t3_thread_launch` requires a non-empty `title`.", "Provide a short, plain thread title.");
    }
    if (effObj.workspaceStrategy !== undefined) {
      if (!isObject(effObj.workspaceStrategy) || !VALID_WORKSPACE_TYPES.has(str(effObj.workspaceStrategy.type))) {
        push(
          "launch_invalid_workspace_strategy",
          "block",
          "`workspaceStrategy.type` must be `worktree`, `existing_worktree`, or `root`.",
          'Use `{ type: "worktree", baseRef: "origin/spine-mirror/main", startFromOrigin: true }` (fallback `"origin/main"`) or `{ type: "existing_worktree", worktreePath }`.',
        );
      } else if (effObj.workspaceStrategy.type === "existing_worktree" && !str(effObj.workspaceStrategy.worktreePath).trim()) {
        push("launch_missing_worktree_path", "block", "`existing_worktree` requires `worktreePath`.", "Pass the absolute path of the existing worktree.");
      }
    }
    const msg = str(effObj.message);
    messageBytes = Buffer.byteLength(msg, "utf8");
    if (messageBytes > limits.maxLaunchMessageBytes) {
      push(
        "launch_message_oversized",
        "block",
        `\`t3_thread_launch.message\` (${messageBytes} bytes) exceeds ${prov} limit (${limits.maxLaunchMessageBytes} bytes).`,
        "Trim the brief to outcome, checks, constraints, and file links (<=3 KB on Antigravity).",
      );
    } else if (messageBytes > limits.warnLaunchMessageBytes) {
      push(
        "launch_message_large",
        "warn",
        `\`t3_thread_launch.message\` (${messageBytes} bytes) exceeds ${prov} recommended ceiling (${limits.warnLaunchMessageBytes} bytes).`,
        "Shorten inline prose or link to repo files instead of pasting large blocks.",
      );
    }
    if (effObj.modelSelection !== undefined && !isObject(effObj.modelSelection)) {
      push("launch_invalid_model_selection", "block", "`modelSelection` must be an object when provided.", "Pass the object returned by `intake.mjs plan` or omit `modelSelection`.");
    }
  } else if (effectiveTool === "create_threads") {
    const threads = Array.isArray(effObj.threads) ? effObj.threads : null;
    if (!threads || threads.length === 0) {
      push("create_threads_empty", "block", "`create_threads` requires a non-empty `threads` array.", "Provide at least one thread definition or use `t3_thread_launch`.");
    } else {
      const totalBatch = Math.max(batch, threads.length);
      if (totalBatch > limits.maxParallelLaunches) {
        push(
          "parallel_launch_burst",
          "block",
          `\`create_threads\` batch size (${totalBatch}) exceeds ${prov} ceiling (${limits.maxParallelLaunches}).`,
          "Use sequential single `t3_thread_launch` calls (1 per turn) on Antigravity/Gemini.",
        );
      }
      for (let i = 0; i < threads.length; i++) {
        const prompt = isObject(threads[i]) ? str(threads[i].prompt) : "";
        const pb = Buffer.byteLength(prompt, "utf8");
        messageBytes = Math.max(messageBytes, pb);
        if (pb > limits.maxLaunchMessageBytes) {
          push(
            "launch_message_oversized",
            "block",
            `\`create_threads.threads[${i}].prompt\` (${pb} bytes) exceeds ${prov} limit (${limits.maxLaunchMessageBytes} bytes).`,
            "Keep each launched thread prompt concise and move details to repo files.",
          );
        }
      }
    }
  } else if (effectiveTool === "t3_thread_send") {
    if (!str(effObj.threadId).trim()) {
      push("send_missing_thread_id", "block", "`t3_thread_send` requires `threadId`.", "Pass the target thread's exact `threadId`.");
    }
    if (effObj.freshContext === true && pendingBg > 0) {
      push(
        "fresh_context_blocked_by_pending_bg",
        "block",
        `\`t3_thread_send(freshContext: true)\` will be rejected while ${pendingBg} pending background task(s) remain active/orphaned.`,
        "Call `t3_thread_interrupt({ threadId, stop: true })` first to clear orphaned background tasks, then send with `freshContext: true`.",
      );
    }
    messageBytes = Buffer.byteLength(str(effObj.message), "utf8");
    if (messageBytes > limits.maxLaunchMessageBytes) {
      push(
        "send_message_oversized",
        "warn",
        `\`t3_thread_send.message\` (${messageBytes} bytes) exceeds ${prov} recommended size (${limits.maxLaunchMessageBytes} bytes).`,
        "Write large context to a durable file and send a concise summary + path.",
      );
    }
  } else if (effectiveTool === "pull_request_read") {
    if ("url" in effObj) {
      push(
        "pull_request_read_unknown_url",
        "block",
        '`pull_request_read` does not accept `url` (causes recurring schema failure).',
        'Pass `{ repository: "OWNER/REPO", number: <int> }` instead of `url`.',
      );
    }
    if (!str(effObj.repository).trim() || !Number.isInteger(effObj.number) || effObj.number <= 0) {
      push(
        "pull_request_read_missing_target",
        "block",
        "`pull_request_read` requires `repository` and positive integer `number`.",
        'Pass `{ repository: "OWNER/REPO", number: <int> }`.',
      );
    }
  } else if (effectiveTool === "pull_request_create") {
    if (!str(effObj.title).trim()) {
      push("pull_request_create_missing_title", "block", "`pull_request_create` requires a non-empty `title`.", "Include `title` and `body`.");
    }
    if (!str(effObj.body).trim()) {
      push("pull_request_create_missing_body", "block", "`pull_request_create` requires a non-empty `body`.", "Include a PR `body` (strictly for explicit GitHub backup PRs; TOKYO-BEANS/* repos land via Spine `spine bridge submit --wait`).");
    }
  } else if (effectiveTool === "watch_pull_request") {
    const hasUrl = Boolean(str(effObj.url).trim());
    const hasRepoNum = Boolean(str(effObj.repository).trim()) && Number.isInteger(effObj.number) && effObj.number > 0;
    if (!hasUrl && !hasRepoNum) {
      push(
        "watch_pr_missing_target",
        "block",
        "`watch_pull_request` requires either `url` OR both `repository` and positive integer `number`.",
        'Pass `{ url: "https://github.com/OWNER/REPO/pull/N" }` or `{ repository, number }`.',
      );
    }
  } else if (effectiveTool === "t3_thread_read") {
    if (!str(effObj.threadId).trim()) {
      push("thread_read_missing_id", "block", "`t3_thread_read` requires a non-empty `threadId`.", "Pass the exact `threadId` from `t3_thread_list`.");
    }
  }

  const severity = worstSeverity(issues);
  return {
    ok: severity !== "block",
    provider: prov,
    tool: effectiveTool,
    severity,
    issues,
    stats: {
      argBytes: metric.bytes,
      maxDepth: metric.maxDepth,
      batchSize: batch,
      messageBytes,
      pendingBackgroundTasks: pendingBg,
    },
  };
}

// Unwrap Antigravity `call_mcp_tool` or deferred `tool_call` wrapper to { effectiveTool, effectiveArgs }.
export function unwrapToolCall(toolName, args) {
  const base = baseToolName(toolName);
  if (base === "call_mcp_tool" && isObject(args)) {
    const innerTool = str(args.ToolName).trim();
    const innerArgs = args.Arguments;
    if (innerTool === "tool_call" && isObject(innerArgs)) {
      return { effectiveTool: baseToolName(innerArgs.name), effectiveArgs: innerArgs.arguments };
    }
    return { effectiveTool: baseToolName(innerTool), effectiveArgs: innerArgs };
  }
  if (base === "tool_call" && isObject(args)) {
    return { effectiveTool: baseToolName(args.name), effectiveArgs: args.arguments };
  }
  return { effectiveTool: base, effectiveArgs: args };
}

// Preflight a batch of tool calls planned for one assistant turn.
export function preflightLaunchBatch({ provider = "antigravity", calls = [], pendingBackgroundTasks = 0 } = {}) {
  const prov = normalizeProvider(provider);
  const list = Array.isArray(calls) ? calls : [];
  let launchCount = 0;
  for (const c of list) {
    const rawTool = c?.toolName ?? c?.name ?? "";
    const rawArgs = c?.args ?? c?.arguments ?? {};
    const { effectiveTool, effectiveArgs } = unwrapToolCall(rawTool, rawArgs);
    if (effectiveTool === "t3_thread_launch") {
      launchCount += 1;
    } else if (effectiveTool === "create_threads") {
      const threads = isObject(effectiveArgs) && Array.isArray(effectiveArgs.threads) ? effectiveArgs.threads.length : 1;
      launchCount += Math.max(1, threads);
    }
  }

  const results = list.map((c) =>
    preflightToolCall({
      provider: prov,
      toolName: c?.toolName ?? c?.name ?? "",
      args: c?.args ?? c?.arguments ?? {},
      batchSize: Math.max(1, launchCount),
      pendingBackgroundTasks,
    }),
  );

  const issues = results.flatMap((r, index) => r.issues.map((i) => ({ ...i, callIndex: index, tool: r.tool })));
  const severity = worstSeverity(issues);
  return {
    ok: severity !== "block",
    provider: prov,
    severity,
    launchCount,
    totalCalls: list.length,
    issues,
    results,
  };
}

// 2. Proactive session-hygiene & rollover assessment.
export function assessSessionHealth({
  provider = "antigravity",
  steps = 0,
  tokens = 0,
  pendingBackgroundTasks = 0,
  oldestPendingBgMinutes = 0,
  consecutiveFailures = 0,
  threadId = "",
} = {}) {
  const prov = normalizeProvider(provider);
  const limits = limitsFor(prov);
  const s = nonNegInt(steps, 0);
  const tok = nonNegInt(tokens, 0);
  const bg = nonNegInt(pendingBackgroundTasks, 0);
  const bgAge = nonNegInt(oldestPendingBgMinutes, 0);
  const failStreak = nonNegInt(consecutiveFailures, 0);

  const reasons = [];
  let status = "healthy";
  const elevate = (next) => {
    if (HEALTH_RANK[next] > HEALTH_RANK[status]) status = next;
  };

  if (s >= limits.stepsCritical) {
    elevate("critical");
    reasons.push(`steps/items (${s}) reached ${prov} critical ceiling (${limits.stepsCritical})`);
  } else if (s >= limits.stepsRotate) {
    elevate("rotate");
    reasons.push(`steps/items (${s}) reached ${prov} rollover ceiling (${limits.stepsRotate})`);
  } else if (s >= limits.stepsWarn) {
    elevate("warn");
    reasons.push(`steps/items (${s}) passed ${prov} warning threshold (${limits.stepsWarn})`);
  }

  if (tok >= limits.tokensCritical) {
    elevate("critical");
    reasons.push(`context tokens (${tok}) reached ${prov} critical ceiling (${limits.tokensCritical})`);
  } else if (tok >= limits.tokensRotate) {
    elevate("rotate");
    reasons.push(`context tokens (${tok}) reached ${prov} rollover ceiling (${limits.tokensRotate})`);
  } else if (tok >= limits.tokensWarn) {
    elevate("warn");
    reasons.push(`context tokens (${tok}) passed ${prov} warning threshold (${limits.tokensWarn})`);
  }

  const orphanedBg = bg > 0 && (bgAge >= limits.staleBgMinutes || failStreak > 0 || HEALTH_RANK[status] >= HEALTH_RANK.rotate);
  if (orphanedBg) {
    elevate("rotate");
    reasons.push(`${bg} pending background task(s) (oldest ${bgAge}m) risk blocking freshContext rollover`);
  } else if (bg > 0) {
    elevate("warn");
    reasons.push(`${bg} active background task(s) present; clear before freshContext rollover`);
  }

  if (failStreak >= MAX_CONSECUTIVE_FAILURES) {
    elevate("critical");
    reasons.push(`${failStreak} consecutive failures reached circuit-breaker limit (${MAX_CONSECUTIVE_FAILURES})`);
  } else if (failStreak >= 2) {
    elevate("rotate");
    reasons.push(`${failStreak} consecutive failures detected; break retry loop before continuing`);
  }

  const shouldRollover = HEALTH_RANK[status] >= HEALTH_RANK.rotate;
  const rollover = shouldRollover
    ? planRollover({
        threadId,
        provider: prov,
        pendingBackgroundTasks: bg,
        repeat400Count: failStreak,
        mode: "in_place",
      })
    : null;

  return {
    provider: prov,
    status,
    shouldRollover,
    mustClearBackgroundTasks: bg > 0 && shouldRollover,
    reasons,
    metrics: {
      steps: s,
      tokens: tok,
      pendingBackgroundTasks: bg,
      oldestPendingBgMinutes: bgAge,
      consecutiveFailures: failStreak,
    },
    thresholds: {
      stepsWarn: limits.stepsWarn,
      stepsRotate: limits.stepsRotate,
      stepsCritical: limits.stepsCritical,
      tokensWarn: limits.tokensWarn,
      tokensRotate: limits.tokensRotate,
      tokensCritical: limits.tokensCritical,
      staleBgMinutes: limits.staleBgMinutes,
    },
    rollover,
  };
}

// Exact ordered recovery plan for rotating a bloated or stuck session cleanly.
export function planRollover({
  threadId = "<threadId>",
  provider = "antigravity",
  pendingBackgroundTasks = 0,
  repeat400Count = 0,
  mode = "in_place",
} = {}) {
  const prov = normalizeProvider(provider);
  const tid = str(threadId).trim() || "<threadId>";
  const bg = nonNegInt(pendingBackgroundTasks, 0);
  const repeats = nonNegInt(repeat400Count, 0);
  const resolvedMode = mode === "fresh_thread" || repeats >= 4 ? "fresh_thread" : "in_place";

  const steps = [];
  if (bg > 0) {
    steps.push({
      step: "clear_orphaned_background_tasks",
      tool: "t3_thread_interrupt",
      arguments: { threadId: tid, stop: true },
      why: "T3 Code rejects freshContext rollover while pendingBackgroundTasks are recorded on the thread.",
    });
  }

  if (resolvedMode === "in_place") {
    steps.push({
      step: "rotate_in_place_fresh_context",
      tool: "t3_thread_send",
      arguments: {
        threadId: tid,
        freshContext: true,
        message: "<concise handoff brief <= 2500 bytes: repo, branch, completed state, next single step>",
      },
      why: "Preserves the owner's sidebar thread (owner decision 15 Dec 2026) while clearing oversized session history.",
    });
  } else {
    steps.push({
      step: "launch_fresh_thread_single",
      tool: "t3_thread_launch",
      arguments: {
        projectId: "<projectId>",
        title: "<continuation title>",
        workspaceStrategy: { type: "existing_worktree", worktreePath: "<checkout>" },
        message: "<concise handoff brief <= 2500 bytes>",
      },
      why: "Starts a clean thread on the same checkout after persistent session corruption or provider failover.",
    });
    steps.push({
      step: "settle_retired_thread",
      tool: "t3_thread_organize",
      arguments: { threadId: tid, action: "settle" },
      why: "Keeps the owner's sidebar clean once continuation thread is running.",
    });
  }

  return {
    provider: prov,
    mode: resolvedMode,
    mustClearBackgroundTasks: bg > 0,
    maxBriefBytes: prov === "antigravity" ? 2_500 : 6_000,
    steps,
  };
}

// 3. Failure classifier (grounded in mined T3 Code, Antigravity ACP, Claude, and Codex logs).
export function classifyFailure({ message = "", code = "", status = null, provider = "antigravity" } = {}) {
  const prov = normalizeProvider(provider);
  const combined = `${str(code)} ${status ?? ""} ${str(message)}`.slice(0, MAX_INSPECT_CHARS);
  const httpStatus = Number.isInteger(status) ? status : Number.isInteger(Number(status)) && status !== null && status !== "" ? Number(status) : null;

  // Order matters: most specific actionable classes first.
  if (
    /VALIDATION_REQUIRED|Verify your Google account|UNAUTHENTICATED|PERMISSION_DENIED|invalid_api_key|authentication_error|token expired|You are not logged into/i.test(combined) ||
    httpStatus === 401 ||
    httpStatus === 403
  ) {
    return {
      failureClass: FAILURE_CLASSES.AUTH_VERIFICATION_REQUIRED,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: true,
      summary: "Provider authentication or account verification required (Stop #4).",
    };
  }

  if (/GitHub has no working credential|No GitHub credential for github\.com/i.test(combined)) {
    return {
      failureClass: FAILURE_CLASSES.MISSING_GITHUB_MCP_CRED,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "T3 GitHub MCP lacks credentials on this host; land TOKYO-BEANS/* work via Spine (`spine bridge submit --wait`), or use `gh` CLI + `schedule_task` strictly for explicit backup PRs.",
    };
  }

  if (
    /still running background agents or commands|fresh session would end them|pendingBackground|None of these IDs is running background work|task_not_found/i.test(combined)
  ) {
    return {
      failureClass: FAILURE_CLASSES.ORPHANED_BACKGROUND_TASK,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Orphaned or mismatched background task state blocking rollover or wait.",
    };
  }

  if (
    /prompt is too long|context[_\s-]?length|exceeds? (?:the )?(?:maximum )?(?:context|token)|too many tokens|request too large|Payload Too Large|no summary returned from GenerateContent/i.test(combined) ||
    httpStatus === 413
  ) {
    return {
      failureClass: FAILURE_CLASSES.CONTEXT_OVERFLOW,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Context or payload limit exceeded; rotate to a fresh session.",
    };
  }

  if (
    (/INVALID_ARGUMENT|BINVALID_ARGUMENT|invalid_request_error|HTTP 400|code 400/i.test(combined) || httpStatus === 400) &&
    /thinking|redacted_thinking|tool_use_id|tool_result|unexpected[^\n]{0,120}tool_use/i.test(combined)
  ) {
    return {
      failureClass: FAILURE_CLASSES.CLAUDE_HISTORY_CORRUPT_400,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Corrupted thinking/tool_use block pairing in session transcript (HTTP 400).",
    };
  }

  if (
    /name is required|arguments must be a JSON object|Invalid parameters for tool|Unknown argument|unknown tool:|Missing key at \[|invalid arguments:/i.test(combined)
  ) {
    return {
      failureClass: FAILURE_CLASSES.TOOL_SCHEMA_OR_ARGS,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Malformed tool call name or JSON arguments rejected by MCP/tool schema.",
    };
  }

  if (
    /BINVALID_ARGUMENT|INVALID_ARGUMENT|Request contains an invalid argument|invalid_request_error|HTTP 400|code 400/i.test(combined) ||
    httpStatus === 400
  ) {
    return {
      failureClass: FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Provider rejected request with HTTP 400 INVALID_ARGUMENT (never retry identical payload/burst).",
    };
  }

  if (
    /RESOURCE_EXHAUSTED|rate[_\s-]?limit|too many requests|hit your limit|quota exceeded|HTTP 429|code 429/i.test(combined) ||
    httpStatus === 429
  ) {
    return {
      failureClass: FAILURE_CLASSES.HTTP_429_QUOTA_OR_RATE,
      provider: prov,
      retryableSamePayload: true,
      requiresOwner: false,
      summary: "Provider rate limit or quota exhausted; check model-budget.mjs for failover or timed wake.",
    };
  }

  if (
    /overloaded_error|Claude API overloaded|No capacity available|Service Unavailable|api_error_529|HTTP 503|code 503|HTTP 529|code 529/i.test(combined) ||
    /\bUNAVAILABLE\b/.test(combined) ||
    httpStatus === 503 ||
    httpStatus === 529
  ) {
    return {
      failureClass: FAILURE_CLASSES.HTTP_503_529_CAPACITY,
      provider: prov,
      retryableSamePayload: true,
      requiresOwner: false,
      summary: "Provider temporarily overloaded / no capacity (503/529).",
    };
  }

  if (
    /Internal Server Error|Bad Gateway|Gateway Timeout|api_error|HTTP 500|code 500|HTTP 502|code 502|HTTP 504|code 504/i.test(combined) ||
    /\bINTERNAL\b/.test(combined) ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 504
  ) {
    return {
      failureClass: FAILURE_CLASSES.HTTP_5XX_INTERNAL,
      provider: prov,
      retryableSamePayload: true,
      requiresOwner: false,
      summary: "Transient provider 5xx internal error.",
    };
  }

  if (/did not answer at https?:|ECONNREFUSED|host unreachable|peer[^\n]{0,80}offline/i.test(combined)) {
    return {
      failureClass: FAILURE_CLASSES.PEER_UNREACHABLE,
      provider: prov,
      retryableSamePayload: false,
      requiresOwner: false,
      summary: "Linked T3 peer environment did not answer; inspect `t3_environment_links` before retrying.",
    };
  }

  if (
    /Cancelled because the server shut down|errorTag[^\n]{0,40}Interrupt|manager is shutting down|SIGKILL|SIGTERM/i.test(combined)
  ) {
    return {
      failureClass: FAILURE_CLASSES.SERVER_SHUTDOWN_INTERRUPT,
      provider: prov,
      retryableSamePayload: true,
      requiresOwner: false,
      summary: "ACP/T3 server restart or interrupt cancelled in-flight run; verify pendingBackgroundTasks.",
    };
  }

  if (
    /connection reset by peer|ECONNRESET|EPIPE|ETIMEDOUT|DEADLINE_EXCEEDED|Timed out after|socket hang up|stream reading error|unexpected EOF|transport_error|Claude API unknown/i.test(combined)
  ) {
    return {
      failureClass: FAILURE_CLASSES.TRANSPORT_DISCONNECT_TIMEOUT,
      provider: prov,
      retryableSamePayload: true,
      requiresOwner: false,
      summary: "Transient TCP/stream disconnect or RPC timeout.",
    };
  }

  return {
    failureClass: FAILURE_CLASSES.UNKNOWN,
    provider: prov,
    retryableSamePayload: false,
    requiresOwner: false,
    summary: "Unclassified failure; inspect exact error before retrying.",
  };
}

// 4. Deterministic circuit-breaker & self-healing recovery router.
export function decideRecovery({
  latest = {},
  history = [],
  session = {},
  threadId = "<threadId>",
} = {}) {
  const prov = normalizeProvider(latest.provider ?? session.provider ?? "antigravity");
  const classified = latest.failureClass
    ? {
        failureClass: latest.failureClass,
        provider: prov,
        retryableSamePayload: !NON_RETRYABLE_SAME_PAYLOAD.has(latest.failureClass),
        requiresOwner: latest.failureClass === FAILURE_CLASSES.AUTH_VERIFICATION_REQUIRED,
        summary: str(latest.summary) || latest.failureClass,
      }
    : classifyFailure({
        message: latest.message,
        code: latest.code,
        status: latest.status,
        provider: prov,
      });

  const hist = Array.isArray(history) ? history : [];
  const sameClassPrior = hist.filter((h) => (h?.failureClass ?? classifyFailure({ ...h, provider: prov }).failureClass) === classified.failureClass).length;
  const attempt = Math.max(1, nonNegInt(latest.attempt, sameClassPrior + 1));
  const consecutiveFailures = Math.max(attempt, nonNegInt(session.consecutiveFailures, hist.length + 1));
  const pendingBg = nonNegInt(session.pendingBackgroundTasks, 0);
  const steps = nonNegInt(session.steps, 0);
  const tokens = nonNegInt(session.tokens, 0);
  const health = assessSessionHealth({
    provider: prov,
    steps,
    tokens,
    pendingBackgroundTasks: pendingBg,
    oldestPendingBgMinutes: session.oldestPendingBgMinutes,
    consecutiveFailures,
    threadId,
  });

  const cls = classified.failureClass;
  const rolloverAction = pendingBg > 0 ? "clear_bg_and_rollover" : "rollover_fresh_context";
  const rollover = planRollover({
    threadId,
    provider: prov,
    pendingBackgroundTasks: pendingBg,
    repeat400Count: cls === FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT ? attempt : 0,
    mode: attempt >= 4 ? "fresh_thread" : "in_place",
  });

  // Invariant 1: Auth/account verification ALWAYS stops for owner (Stop #4), never loops.
  if (cls === FAILURE_CLASSES.AUTH_VERIFICATION_REQUIRED) {
    return {
      failureClass: cls,
      provider: prov,
      action: "stop_for_owner",
      allowRetrySamePayload: false,
      circuitOpen: true,
      backoffMs: null,
      attempt,
      steps: [
        "Stop retrying immediately (non-retryable auth/verification gate).",
        "Report the verification/auth requirement to the owner and pin the thread if waiting on owner action.",
      ],
    };
  }

  // Invariant 2: Missing T3 GitHub MCP credential -> deterministic CLI fallback on attempt 1.
  if (cls === FAILURE_CLASSES.MISSING_GITHUB_MCP_CRED) {
    return {
      failureClass: cls,
      provider: prov,
      action: "fallback_cli",
      allowRetrySamePayload: false,
      circuitOpen: true,
      backoffMs: null,
      attempt,
      steps: [
        "Do not retry T3 GitHub MCP tools (`watch_pull_request`, `pull_request_create`).",
        "For TOKYO-BEANS/* repos, land via Spine (`spine bridge submit --wait` + `spine-mirror/main`); only for explicit GitHub backup PRs use `gh` CLI and `schedule_task` (`type: once`, `bindToCurrentThread: true`).",
      ],
    };
  }

  // Invariant 3: Orphaned pendingBackgroundTasks -> deterministic clear + rollover.
  if (cls === FAILURE_CLASSES.ORPHANED_BACKGROUND_TASK) {
    const clearPlan = planRollover({ threadId, provider: prov, pendingBackgroundTasks: Math.max(1, pendingBg), mode: "in_place" });
    return {
      failureClass: cls,
      provider: prov,
      action: "clear_bg_and_rollover",
      allowRetrySamePayload: false,
      circuitOpen: attempt >= 2 || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES,
      backoffMs: null,
      attempt,
      rollover: clearPlan,
      steps: [
        `Call \`t3_thread_interrupt({ threadId: "${str(threadId) || "<threadId>"}", stop: true })\` to clear orphaned background tasks.`,
        "Then send the concise continuation prompt with `freshContext: true` (or inspect live task list before calling `t3_background_wait`).",
      ],
    };
  }

  // Invariant 4: Context overflow or corrupt Claude history -> immediate rollover, never retry in place.
  if (cls === FAILURE_CLASSES.CONTEXT_OVERFLOW || cls === FAILURE_CLASSES.CLAUDE_HISTORY_CORRUPT_400) {
    return {
      failureClass: cls,
      provider: prov,
      action: rolloverAction,
      allowRetrySamePayload: false,
      circuitOpen: true,
      backoffMs: null,
      attempt,
      rollover,
      steps: rollover.steps.map((s) => `${s.tool}: ${s.why}`),
    };
  }

  // Invariant 5: HTTP 400 INVALID_ARGUMENT -> NEVER retry identical payload.
  // First hit in healthy session -> shrink/serialize payload (`mutate_and_retry`);
  // Repeat hit OR bloated session -> open circuit and rotate cleanly (`clear_bg_and_rollover` / `rollover_fresh_context`).
  if (cls === FAILURE_CLASSES.HTTP_400_INVALID_ARGUMENT) {
    if (attempt >= 2 || health.shouldRollover) {
      return {
        failureClass: cls,
        provider: prov,
        action: rolloverAction,
        allowRetrySamePayload: false,
        circuitOpen: true,
        backoffMs: null,
        attempt,
        rollover,
        steps: [
          "Circuit breaker tripped on repeated or high-context HTTP 400 INVALID_ARGUMENT.",
          ...rollover.steps.map((s) => `${s.tool}: ${s.why}`),
          "After rollover, emit at most 1 `t3_thread_launch` per turn with brief <= 3 KB and run `provider-guard.mjs preflight` first.",
        ],
      };
    }
    return {
      failureClass: cls,
      provider: prov,
      action: "mutate_and_retry",
      allowRetrySamePayload: false,
      circuitOpen: false,
      backoffMs: null,
      attempt,
      steps: [
        "Do NOT resend the identical tool call or parallel burst.",
        "Split parallel `t3_thread_launch` calls to 1 per turn, shrink inline payload below 3 KB, and validate via `provider-guard.mjs preflight`.",
      ],
    };
  }

  // Invariant 6: Tool schema/argument error -> NEVER retry identical args; trip circuit on repeat.
  if (cls === FAILURE_CLASSES.TOOL_SCHEMA_OR_ARGS) {
    const circuitOpen = attempt >= 2 || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    return {
      failureClass: cls,
      provider: prov,
      action: circuitOpen ? "fallback_cli" : "mutate_and_retry",
      allowRetrySamePayload: false,
      circuitOpen,
      backoffMs: null,
      attempt,
      steps: circuitOpen
        ? [
            "Repeated schema error: stop retrying this MCP tool call shape.",
            "Re-read tool schema via `tool_search` and validate JSON arguments with `provider-guard.mjs preflight`, or fall back to CLI.",
          ]
        : [
            "Re-check the exact schema via `tool_search` (ensure `name` is set, `arguments` is a plain JSON object, and unknown keys like `url` on `pull_request_read` are removed).",
            "Validate with `provider-guard.mjs preflight` before retrying.",
          ],
    };
  }

  // Peer unreachable -> inspect environment links before retrying.
  if (cls === FAILURE_CLASSES.PEER_UNREACHABLE) {
    return {
      failureClass: cls,
      provider: prov,
      action: "fallback_cli",
      allowRetrySamePayload: false,
      circuitOpen: attempt >= 2 || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES,
      backoffMs: null,
      attempt,
      steps: [
        "Call `t3_environment_links` to verify whether the linked machine is `reachable`.",
        "If unreachable, run locally if safe or schedule a one-time wake / report offline peer instead of retrying in a loop.",
      ],
    };
  }

  // Quota / rate limit -> check model-budget.mjs for bidirectional failover.
  if (cls === FAILURE_CLASSES.HTTP_429_QUOTA_OR_RATE) {
    const circuitOpen = attempt >= 2 || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    return {
      failureClass: cls,
      provider: prov,
      action: circuitOpen ? "failover_provider" : "retry_with_backoff",
      allowRetrySamePayload: !circuitOpen,
      circuitOpen,
      backoffMs: circuitOpen ? null : 5_000,
      attempt,
      steps: circuitOpen
        ? [
            "Run `model-budget.mjs --json` to check if quota is drained.",
            "If the other flagship family has capacity (and repo is `TOKYO-BEANS/*`), fail over via `t3_thread_launch` + `settle`; otherwise snooze + `schedule_task` until reset.",
          ]
        : [
            "Wait 5s, check `model-budget.mjs --json`, and retry once only if quota is not drained.",
          ],
    };
  }

  // Server shutdown / interrupt -> clear orphaned background tasks if present, else resume once.
  if (cls === FAILURE_CLASSES.SERVER_SHUTDOWN_INTERRUPT) {
    if (pendingBg > 0) {
      return {
        failureClass: cls,
        provider: prov,
        action: "clear_bg_and_rollover",
        allowRetrySamePayload: false,
        circuitOpen: consecutiveFailures >= MAX_CONSECUTIVE_FAILURES,
        backoffMs: null,
        attempt,
        rollover,
        steps: [
          `Call \`t3_thread_interrupt({ threadId: "${str(threadId) || "<threadId>"}", stop: true })\` to clear stale background tasks left by the restart.`,
          "Resume with `freshContext: true` or verify working tree state before continuing.",
        ],
      };
    }
    const circuitOpen = consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    return {
      failureClass: cls,
      provider: prov,
      action: circuitOpen ? rolloverAction : "retry_with_backoff",
      allowRetrySamePayload: !circuitOpen,
      circuitOpen,
      backoffMs: circuitOpen ? null : 2_000,
      attempt,
      ...(circuitOpen ? { rollover } : {}),
      steps: circuitOpen
        ? ["Repeated server interrupts hit circuit-breaker limit; rotate cleanly and verify host health."]
        : ["Verify working tree/git state and resume the interrupted step once."],
    };
  }

  // Transient capacity (503/529), 5xx internal, or TCP disconnect/timeout -> bounded backoff, then failover/rollover.
  if (
    cls === FAILURE_CLASSES.HTTP_503_529_CAPACITY ||
    cls === FAILURE_CLASSES.HTTP_5XX_INTERNAL ||
    cls === FAILURE_CLASSES.TRANSPORT_DISCONNECT_TIMEOUT
  ) {
    const circuitOpen = attempt > MAX_TRANSIENT_RETRIES || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    if (circuitOpen) {
      const nextAction = cls === FAILURE_CLASSES.HTTP_503_529_CAPACITY ? "failover_provider" : rolloverAction;
      return {
        failureClass: cls,
        provider: prov,
        action: nextAction,
        allowRetrySamePayload: false,
        circuitOpen: true,
        backoffMs: null,
        attempt,
        ...(nextAction === rolloverAction ? { rollover } : {}),
        steps:
          nextAction === "failover_provider"
            ? [
                "Transient capacity errors exceeded retry budget (circuit open).",
                "Check `model-budget.mjs --json` and fail over to the alternate flagship provider (for `TOKYO-BEANS/*`) or snooze + wake.",
              ]
            : [
                "Repeated transport/5xx errors exceeded retry budget (circuit open).",
                ...rollover.steps.map((s) => `${s.tool}: ${s.why}`),
              ],
      };
    }
    const backoffMs = Math.min(30_000, 1_500 * 2 ** (attempt - 1));
    return {
      failureClass: cls,
      provider: prov,
      action: "retry_with_backoff",
      allowRetrySamePayload: true,
      circuitOpen: false,
      backoffMs,
      attempt,
      steps: [
        `Transient ${cls} (attempt ${attempt}/${MAX_TRANSIENT_RETRIES}): wait ${backoffMs}ms before retrying idempotent step.`,
      ],
    };
  }

  // Unknown failure: never loop blindly past circuit breaker.
  const circuitOpen = attempt >= 2 || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
  return {
    failureClass: cls,
    provider: prov,
    action: circuitOpen ? rolloverAction : "mutate_and_retry",
    allowRetrySamePayload: false,
    circuitOpen,
    backoffMs: null,
    attempt,
    ...(circuitOpen ? { rollover } : {}),
    steps: circuitOpen
      ? ["Circuit breaker tripped on repeated unknown errors; rotate context or stop and inspect exact failure."]
      : ["Inspect the exact error message, adjust the call, and avoid repeating the same request unchanged."],
  };
}

// 5. Read-only audit of active T3 Code threads in statev2.sqlite.
// Strictly read-only; reads ONLY projection metadata (never auth tables, prompts, or secrets).
export async function auditThreads({
  dbPath = join(homedir(), ".t3", "userdata", "statev2.sqlite"),
  onlyFlagged = false,
  nowMs = Date.now(),
} = {}) {
  if (!existsSync(dbPath)) {
    return { ok: false, error: "state_db_not_found", dbPath, threads: [], summary: { total: 0, flagged: 0, critical: 0, rotate: 0, warn: 0 } };
  }
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const itemCounts = new Map();
    for (const r of db.prepare("SELECT thread_id, item_count FROM orchestration_v2_projection_thread_item_counts").all()) {
      itemCounts.set(r.thread_id, nonNegInt(r.item_count, 0));
    }

    const failedRunsByThread = new Map();
    for (const r of db
      .prepare(
        `SELECT thread_id, ordinal, status
         FROM orchestration_v2_projection_runs
         ORDER BY thread_id, ordinal DESC`,
      )
      .all()) {
      const cur = failedRunsByThread.get(r.thread_id) ?? { trailingFailed: 0, totalFailed: 0, countingTrail: true };
      if (r.status === "failed") {
        cur.totalFailed++;
        if (cur.countingTrail) cur.trailingFailed++;
      } else if (r.status === "completed") {
        cur.countingTrail = false;
      }
      failedRunsByThread.set(r.thread_id, cur);
    }

    const runningBgByThread = new Map();
    const hasTurnItems = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'orchestration_v2_projection_turn_items'").get(),
    );
    if (hasTurnItems) {
      for (const r of db
        .prepare(
          `SELECT thread_id, updated_at
           FROM orchestration_v2_projection_turn_items
           WHERE type IN ('command_execution', 'subagent') AND status IN ('running', 'starting', 'queued')`,
        )
        .all()) {
        const cur = runningBgByThread.get(r.thread_id) ?? { count: 0, oldestMin: 0 };
        cur.count++;
        const ts = Date.parse(r.updated_at ?? "");
        if (Number.isFinite(ts) && nowMs > ts) {
          cur.oldestMin = Math.max(cur.oldestMin, Math.floor((nowMs - ts) / 60_000));
        }
        runningBgByThread.set(r.thread_id, cur);
      }
    }

    const rows = db
      .prepare(
        `SELECT thread_id, COALESCE(provider_instance_id, default_provider, 'antigravity') AS provider,
                updated_at, payload_json
         FROM orchestration_v2_projection_threads
         WHERE deleted_at IS NULL AND archived_at IS NULL`,
      )
      .all();

    const audited = [];
    for (const r of rows) {
      let pj = {};
      try {
        const rawPj = JSON.parse(r.payload_json || "{}");
        pj = isObject(rawPj) ? rawPj : {};
      } catch {
        pj = {};
      }
      const settledMs = Date.parse(pj.settledAt ?? "");
      const unsettledMs = Date.parse(pj.unsettledAt ?? "");
      const isSettled =
        pj.settled === true ||
        (Number.isFinite(settledMs) && (!Number.isFinite(unsettledMs) || settledMs >= unsettledMs));
      if (isSettled || pj.parentThreadId || pj.lineage?.parentThreadId) continue;

      const bgList = Array.isArray(pj.pendingBackgroundTasks) ? pj.pendingBackgroundTasks : [];
      let oldestBgMin = 0;
      for (const task of bgList) {
        const started = Date.parse(task?.startedAt ?? task?.createdAt ?? "");
        if (Number.isFinite(started) && nowMs > started) {
          oldestBgMin = Math.max(oldestBgMin, Math.floor((nowMs - started) / 60_000));
        }
      }
      const liveBg = runningBgByThread.get(r.thread_id);
      const pendingBgCount = Math.max(bgList.length, liveBg?.count ?? 0);
      oldestBgMin = Math.max(oldestBgMin, liveBg?.oldestMin ?? 0);

      const failInfo = failedRunsByThread.get(r.thread_id) ?? { trailingFailed: 0, totalFailed: 0 };
      const health = assessSessionHealth({
        provider: r.provider,
        steps: itemCounts.get(r.thread_id) ?? 0,
        tokens: 0,
        pendingBackgroundTasks: pendingBgCount,
        oldestPendingBgMinutes: oldestBgMin,
        consecutiveFailures: failInfo.trailingFailed,
        threadId: r.thread_id,
      });

      const entry = {
        threadId: r.thread_id,
        provider: health.provider,
        status: health.status,
        shouldRollover: health.shouldRollover,
        mustClearBackgroundTasks: health.mustClearBackgroundTasks,
        items: health.metrics.steps,
        pendingBackgroundTasks: pendingBgCount,
        trailingFailedRuns: failInfo.trailingFailed,
        totalFailedRuns: failInfo.totalFailed,
        reasons: health.reasons,
      };
      if (!onlyFlagged || entry.status !== "healthy") audited.push(entry);
    }

    audited.sort(
      (a, b) =>
        (HEALTH_RANK[b.status] ?? 0) - (HEALTH_RANK[a.status] ?? 0) ||
        b.trailingFailedRuns - a.trailingFailedRuns ||
        b.items - a.items,
    );

    const summary = {
      total: audited.length,
      flagged: audited.filter((t) => t.status !== "healthy").length,
      critical: audited.filter((t) => t.status === "critical").length,
      rotate: audited.filter((t) => t.status === "rotate").length,
      warn: audited.filter((t) => t.status === "warn").length,
    };
    return { ok: true, threads: audited, summary };
  } finally {
    db.close();
  }
}

// --- CLI ---
function parseFlags(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function readStdinIfPiped() {
  try {
    if (process.stdin.isTTY) return "";
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

export async function main(argv, { out = console.log, err = console.error, readStdin = readStdinIfPiped } = {}) {
  const [cmd, ...rest] = argv;
  const { flags } = parseFlags(rest);

  if (cmd === "preflight") {
    const raw = typeof flags.input === "string" ? flags.input : readStdin().trim();
    let parsed = {};
    if (raw) {
      try {
        const decoded = JSON.parse(raw);
        if (!isObject(decoded)) {
          err(JSON.stringify({ ok: false, severity: "block", error: "input_must_be_json_object" }));
          return 1;
        }
        parsed = decoded;
      } catch {
        err(JSON.stringify({ ok: false, severity: "block", error: "invalid_json_input" }));
        return 1;
      }
    }
    const provider = flags.provider ?? parsed.provider ?? "antigravity";
    const pendingBg = nonNegInt(flags["pending-bg"] ?? parsed.pendingBackgroundTasks, 0);
    const toolNameArg = flags.tool ?? parsed.toolName ?? parsed.name ?? "";
    const toolArgs =
      flags.tool !== undefined
        ? (parsed.args !== undefined ? parsed.args : parsed)
        : (parsed.args ?? parsed.arguments ?? parsed);
    const result = Array.isArray(parsed.calls)
      ? preflightLaunchBatch({ provider, calls: parsed.calls, pendingBackgroundTasks: pendingBg })
      : preflightToolCall({
          provider,
          toolName: toolNameArg,
          args: toolArgs,
          batchSize: nonNegInt(flags.batch ?? parsed.batchSize, 1),
          pendingBackgroundTasks: pendingBg,
        });
    out(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  if (cmd === "session-health") {
    const result = assessSessionHealth({
      provider: flags.provider ?? "antigravity",
      steps: nonNegInt(flags.steps, 0),
      tokens: nonNegInt(flags.tokens, 0),
      pendingBackgroundTasks: nonNegInt(flags["pending-bg"], 0),
      oldestPendingBgMinutes: nonNegInt(flags["oldest-bg-min"], 0),
      consecutiveFailures: nonNegInt(flags.failures, 0),
      threadId: str(flags.thread),
    });
    out(JSON.stringify(result, null, 2));
    return result.shouldRollover ? 1 : 0;
  }

  if (cmd === "classify") {
    const message = typeof flags.message === "string" ? flags.message : readStdin().trim();
    const provider = flags.provider ?? "antigravity";
    const classified = classifyFailure({
      message,
      code: str(flags.code),
      status: flags.status !== undefined ? Number(flags.status) : null,
      provider,
    });
    const recovery = decideRecovery({
      latest: {
        ...classified,
        attempt: nonNegInt(flags.attempts, 1),
      },
      session: {
        provider,
        steps: nonNegInt(flags.steps, 0),
        tokens: nonNegInt(flags.tokens, 0),
        pendingBackgroundTasks: nonNegInt(flags["pending-bg"], 0),
        consecutiveFailures: nonNegInt(flags.attempts, 1),
      },
      threadId: str(flags.thread) || "<threadId>",
    });
    out(JSON.stringify({ classified, recovery }, null, 2));
    return 0;
  }

  if (cmd === "rollover-plan") {
    const result = planRollover({
      threadId: str(flags.thread) || "<threadId>",
      provider: flags.provider ?? "antigravity",
      pendingBackgroundTasks: nonNegInt(flags["pending-bg"], 0),
      repeat400Count: nonNegInt(flags["repeat-400"], 0),
      mode: flags.mode === "fresh_thread" ? "fresh_thread" : "in_place",
    });
    out(JSON.stringify(result, null, 2));
    return 0;
  }

  if (cmd === "audit-threads") {
    const result = await auditThreads({
      dbPath: typeof flags.db === "string" ? flags.db : undefined,
      onlyFlagged: flags["only-flagged"] === true,
    });
    out(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  err(
    "usage: provider-guard.mjs <preflight|session-health|classify|rollover-plan|audit-threads> [options]",
  );
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
