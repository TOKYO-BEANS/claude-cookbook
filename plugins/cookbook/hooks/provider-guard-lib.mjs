// PreToolUse, PostToolUse & PostToolUseFailure decision logic for the Cookbook
// provider-guard hook (recipes/provider-guardrails.md). Scoped strictly to T3 Code
// MCP tools (`mcp__t3[-_]code__*`), catches malformed/oversized/burst payloads
// before dispatch, and breaks recurring 4xx/auth/missing-cred/orphaned-bg/schema
// retry loops immediately after a failed call.
// Pure functions; hooks/provider-guard.mjs handles stdin/stdout and locked atomic I/O.
import { createHash } from "node:crypto";
import {
  PROVIDER_LIMITS,
  classifyFailure,
  decideRecovery,
  preflightToolCall,
  unwrapToolCall,
} from "../skills/cookbook/scripts/provider-guard.mjs";

export const MATCHER_RE =
  /^mcp__t3[-_]code__(create_threads|t3_thread_launch|t3_thread_send|t3_thread_interrupt|t3_background_wait|pull_request_read|pull_request_create|watch_pull_request|t3_thread_read|tool_call)$/;

export const BG_FLAG_TTL_MS = PROVIDER_LIMITS.claudeAgent.staleBgMinutes * 60_000;
export const LAUNCH_BURST_WINDOW_MS = 10_000;
const MAX_PENDING_BG_THREADS = 64;
const HEX16_RE = /^[0-9a-f]{16}$/;

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const threadHash = (id) => (id ? createHash("sha256").update(id).digest("hex").slice(0, 16) : "");

// Anchored prefix match for plain-string MCP error returns (avoids false positives on
// normal English prose such as "unavailable" inside read PR diffs or thread histories).
const ANCHORED_ERROR_RE =
  /^\s*(?:Error:|{"_tag":"OrchestratorMcpFailure"|OrchestratorMcpFailure:|Invalid parameters for tool |GitHub has no working credential|No GitHub credential for github\.com|INVALID_ARGUMENT|BINVALID_ARGUMENT|VALIDATION_REQUIRED|name is required\.|arguments must be a JSON object\.|unknown tool:)/i;

const ACTIVE_BG_BLOCK_RE = /still running background agents or commands|fresh session would end them/i;

function joinContentBlocks(blocks) {
  const parts = [];
  for (const c of blocks) {
    if (typeof c === "string") parts.push(c);
    else if (isObject(c) && typeof c.text === "string") parts.push(c.text);
  }
  return parts.join(" ").trim();
}

export function extractErrorText(response, { forceError = false } = {}) {
  if (typeof response === "string") {
    const trimmed = response.trim();
    if (!trimmed) return "";
    return forceError || ANCHORED_ERROR_RE.test(trimmed) ? trimmed : "";
  }
  if (Array.isArray(response)) {
    const joined = joinContentBlocks(response);
    if (!joined) return "";
    return forceError || ANCHORED_ERROR_RE.test(joined) ? joined : "";
  }
  if (!isObject(response)) return "";
  if (!forceError && (response.isError === false || response.is_error === false)) return "";

  const explicitErr = forceError || response.isError === true || response.is_error === true || response.error != null;
  const parts = [];
  if (typeof response.error === "string") parts.push(response.error);
  else if (isObject(response.error)) parts.push(str(response.error.message) || str(response.error.code) || JSON.stringify(response.error));
  if (typeof response.content === "string") parts.push(response.content);
  else if (Array.isArray(response.content)) {
    const joinedBlocks = joinContentBlocks(response.content);
    if (joinedBlocks) parts.push(joinedBlocks);
  }
  if (typeof response.message === "string") parts.push(response.message);
  const joined = parts.join(" ").trim();
  if (!joined) return "";
  return explicitErr || ANCHORED_ERROR_RE.test(joined) ? joined : "";
}

function targetThreadKey(effectiveArgs, env) {
  const tid = str(isObject(effectiveArgs) ? effectiveArgs.threadId : "").trim() || str(env?.T3CODE_THREAD_ID).trim();
  return threadHash(tid);
}

// Per-thread pending-bg map { [hash16]: timestampMs }, dropping expired entries (> BG_FLAG_TTL_MS).
function prunePendingBgMap(raw, now) {
  const out = {};
  const entries = [];
  if (isObject(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (HEX16_RE.test(k) && typeof v === "number" && Number.isFinite(v) && now - v >= 0 && now - v <= BG_FLAG_TTL_MS) {
        entries.push([k, v]);
      }
    }
  } else if (Array.isArray(raw)) {
    // Back-compat with array-shaped state files from earlier runs.
    for (const k of raw) {
      if (typeof k === "string" && HEX16_RE.test(k)) entries.push([k, now]);
    }
  }
  entries.sort((a, b) => a[1] - b[1]);
  for (const [k, v] of entries.slice(-MAX_PENDING_BG_THREADS)) {
    out[k] = v;
  }
  return out;
}

function pruneLaunchWindow(raw, now) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t) => typeof t === "number" && Number.isFinite(t) && now - t >= 0 && now - t <= LAUNCH_BURST_WINDOW_MS)
    .slice(-32);
}

function formatBlockReason(tool, issues) {
  const lines = [
    `Provider-guard preflight (Cookbook, recipes/provider-guardrails.md): blocked \`${tool}\` before sending an invalid or hazardous payload:`,
    ...issues.filter((i) => i.severity === "block").map((i) => `- [${i.code}] ${i.message} Fix: ${i.fix}`),
  ];
  return lines.join("\n");
}

function formatRecoveryNote(tool, recovery) {
  const lines = [
    `Provider-guard recovery (Cookbook, recipes/provider-guardrails.md): \`${tool}\` hit \`${recovery.failureClass}\` (attempt ${recovery.attempt}, action: \`${recovery.action}\`, circuitOpen=${recovery.circuitOpen}).`,
    ...recovery.steps.map((s) => `- ${s}`),
  ];
  return lines.join("\n");
}

export function decidePreTool({ input, env = {}, now = Date.now(), state = {} }) {
  const rawTool = str(input?.tool_name);
  if (!MATCHER_RE.test(rawTool)) return { output: null, state };
  const toolInput = isObject(input?.tool_input) ? input.tool_input : {};
  const { effectiveTool, effectiveArgs } = unwrapToolCall(rawTool, toolInput);
  const tKey = targetThreadKey(effectiveArgs, env);
  const bgMap = prunePendingBgMap(state.pendingBgThreads, now);
  const threadHasPendingBg = Boolean(tKey) && Object.hasOwn(bgMap, tKey);

  // Track sliding launch burst window across separate t3_thread_launch / create_threads calls.
  const recentLaunches = pruneLaunchWindow(state.recentLaunchMs, now);
  const isLaunch = effectiveTool === "t3_thread_launch" || effectiveTool === "create_threads";
  const callWeight =
    effectiveTool === "create_threads" && isObject(effectiveArgs) && Array.isArray(effectiveArgs.threads)
      ? Math.max(1, effectiveArgs.threads.length)
      : 1;
  const effectiveBatchSize = isLaunch ? recentLaunches.length + callWeight : 1;

  const check = preflightToolCall({
    provider: "claudeAgent",
    toolName: rawTool,
    args: toolInput,
    batchSize: effectiveBatchSize,
    pendingBackgroundTasks: threadHasPendingBg ? 1 : 0,
  });

  if (!check.ok) {
    const reason = formatBlockReason(check.tool, check.issues);
    // Per recipes/learning-loop.md (30 Nov 2026): put next step in BOTH permissionDecisionReason
    // and additionalContext so another hook denying the same call never hides the fix.
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
          additionalContext: reason,
        },
      },
      state,
    };
  }

  let nextState = state;
  if (isLaunch) {
    const added = Array.from({ length: callWeight }, () => now);
    nextState = {
      ...state,
      updatedAt: now,
      pendingBgThreads: bgMap,
      recentLaunchMs: [...recentLaunches, ...added].slice(-32),
    };
  }

  // Soft warning if a Claude coordinator sends a large brief to an Antigravity/Gemini target.
  if (effectiveTool === "t3_thread_launch" && isObject(effectiveArgs)) {
    const ms = isObject(effectiveArgs.modelSelection) ? effectiveArgs.modelSelection : {};
    const targetParts = [ms.instanceId, ms.provider, ms.model].map(str).join(" ").toLowerCase();
    const msgBytes = Buffer.byteLength(str(effectiveArgs?.message), "utf8");
    if ((targetParts.includes("antigravity") || targetParts.includes("gemini")) && msgBytes > 5_000) {
      const note = `Provider-guard note (recipes/provider-guardrails.md): launch message to Gemini/Antigravity is ${msgBytes} bytes (>5 KB). Keep future briefs concise and put large specs in repo files.`;
      return {
        output: {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            additionalContext: note,
          },
        },
        state: nextState,
      };
    }
  }

  return { output: null, state: nextState };
}

export function decidePostTool({ input, env = {}, now = Date.now(), state = {} }) {
  const rawTool = str(input?.tool_name);
  if (!MATCHER_RE.test(rawTool)) return { output: null, state };
  const eventName = input?.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse";
  const isFailureEvent = eventName === "PostToolUseFailure";
  const toolInput = isObject(input?.tool_input) ? input.tool_input : {};
  const { effectiveTool, effectiveArgs } = unwrapToolCall(rawTool, toolInput);
  const tKey = targetThreadKey(effectiveArgs, env);
  const bgMap = prunePendingBgMap(state.pendingBgThreads, now);

  const errText = isFailureEvent
    ? extractErrorText(input?.error ?? input?.tool_response ?? "", { forceError: true }) || "tool execution failed"
    : extractErrorText(input?.tool_response);

  if (!errText) {
    // Only clear a thread's pending-bg flag when t3_thread_interrupt(stop: true) or
    // t3_thread_send(freshContext: true) succeeds for that exact thread.
    const clearedThisThread =
      Boolean(tKey) &&
      ((effectiveTool === "t3_thread_interrupt" && effectiveArgs?.stop === true) ||
        (effectiveTool === "t3_thread_send" && effectiveArgs?.freshContext === true));
    const nextBg = { ...bgMap };
    if (clearedThisThread) delete nextBg[tKey];
    const next = {
      ...state,
      updatedAt: now,
      consecutiveFailures: 0,
      sameClassStreak: 0,
      lastClass: null,
      lastTool: effectiveTool,
      pendingBgThreads: nextBg,
      recentLaunchMs: pruneLaunchWindow(state.recentLaunchMs, now),
    };
    return { output: null, state: next };
  }

  const classified = classifyFailure({ message: errText, provider: "claudeAgent" });
  const sameClass = state.lastClass === classified.failureClass;
  const sameClassStreak = sameClass ? (Number.isInteger(state.sameClassStreak) ? state.sameClassStreak : 0) + 1 : 1;
  const consecutiveFailures = (Number.isInteger(state.consecutiveFailures) ? state.consecutiveFailures : 0) + 1;

  // Record active pending-bg block ONLY when T3 actually reports running background tasks
  // blocking freshContext (never on t3_background_wait's task_not_found).
  const nextBg = { ...bgMap };
  const isActiveBgBlock = classified.failureClass === "orphaned_background_task" && ACTIVE_BG_BLOCK_RE.test(errText);
  if (isActiveBgBlock && tKey) {
    nextBg[tKey] = now;
  }
  const trimmedBg = prunePendingBgMap(nextBg, now);
  const threadHasPendingBg = Boolean(tKey) && Object.hasOwn(trimmedBg, tKey);

  const recovery = decideRecovery({
    latest: { ...classified, attempt: sameClassStreak },
    session: {
      provider: "claudeAgent",
      consecutiveFailures,
      pendingBackgroundTasks: threadHasPendingBg ? 1 : 0,
    },
    threadId: str(isObject(effectiveArgs) ? effectiveArgs.threadId : "").trim() || str(env.T3CODE_THREAD_ID) || "<threadId>",
  });

  // State holds ONLY counters, timestamps, fixed failure-class enum, base tool name, and
  // SHA-256 thread-id hashes (never prompts, args, raw thread IDs, or error text).
  const next = {
    updatedAt: now,
    consecutiveFailures,
    sameClassStreak,
    lastClass: classified.failureClass,
    lastTool: effectiveTool,
    pendingBgThreads: trimmedBg,
    recentLaunchMs: pruneLaunchWindow(state.recentLaunchMs, now),
  };

  if (recovery.circuitOpen || !recovery.allowRetrySamePayload) {
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: eventName,
          additionalContext: formatRecoveryNote(effectiveTool, recovery),
        },
      },
      state: next,
    };
  }

  return { output: null, state: next };
}

export function run({ input, env = {}, now = Date.now(), io }) {
  try {
    const event = str(input?.hook_event_name);
    const session = str(input?.session_id);
    if (!session || session.length > 500) return null;
    const withLock = (fn) => (typeof io.locked === "function" ? io.locked(session, fn) : fn());
    return withLock(() => {
      const state = io.readState(session);
      let res = { output: null, state };
      if (event === "PreToolUse") {
        res = decidePreTool({ input, env, now, state });
      } else if (event === "PostToolUse" || event === "PostToolUseFailure") {
        res = decidePostTool({ input, env, now, state });
      } else {
        return null;
      }
      if (res.state !== state) {
        try {
          io.writeState(session, res.state);
        } catch {
          // state write failure must never stop a tool call
        }
      }
      return res.output;
    });
  } catch {
    return null;
  }
}
