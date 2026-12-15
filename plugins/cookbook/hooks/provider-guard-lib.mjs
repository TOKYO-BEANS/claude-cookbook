// PreToolUse & PostToolUse decision logic for the Cookbook provider-guard hook
// (recipes/provider-guardrails.md). Catches malformed/oversized T3 MCP tool calls
// before dispatch and breaks recurring 4xx/auth/missing-cred/orphaned-bg/schema
// retry loops immediately after a failed tool call.
// Pure functions; hooks/provider-guard.mjs handles stdin/stdout and atomic state I/O.
import { createHash } from "node:crypto";
import {
  classifyFailure,
  decideRecovery,
  preflightToolCall,
  unwrapToolCall,
} from "../skills/cookbook/scripts/provider-guard.mjs";

export const MATCHER_RE =
  /^mcp__.+__(create_threads|t3_thread_launch|t3_thread_send|t3_thread_interrupt|t3_background_wait|pull_request_read|pull_request_create|watch_pull_request|t3_thread_read|tool_call)$/;

const MAX_PENDING_BG_THREADS = 32;

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const threadHash = (id) => (id ? createHash("sha256").update(id).digest("hex").slice(0, 16) : "");

// Anchored prefix match for plain-string MCP error returns (avoids false positives on
// normal English prose such as "unavailable" inside read PR diffs or thread histories).
const ANCHORED_ERROR_RE =
  /^\s*(?:Error:|{"_tag":"OrchestratorMcpFailure"|OrchestratorMcpFailure:|Invalid parameters for tool |GitHub has no working credential|No GitHub credential for github\.com|INVALID_ARGUMENT|BINVALID_ARGUMENT|VALIDATION_REQUIRED|name is required\.|arguments must be a JSON object\.|unknown tool:)/i;

const ACTIVE_BG_BLOCK_RE = /still running background agents or commands|fresh session would end them/i;

function extractErrorText(response) {
  if (typeof response === "string") {
    return ANCHORED_ERROR_RE.test(response) ? response : "";
  }
  if (!isObject(response)) return "";
  if (response.isError === false || response.is_error === false) return "";

  const explicitErr = response.isError === true || response.is_error === true || response.error != null;
  const parts = [];
  if (typeof response.error === "string") parts.push(response.error);
  else if (isObject(response.error)) parts.push(str(response.error.message) || str(response.error.code) || JSON.stringify(response.error));
  if (typeof response.content === "string") parts.push(response.content);
  else if (Array.isArray(response.content)) {
    for (const c of response.content) {
      if (typeof c === "string") parts.push(c);
      else if (isObject(c) && typeof c.text === "string") parts.push(c.text);
    }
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

function pendingBgList(state) {
  return Array.isArray(state?.pendingBgThreads)
    ? state.pendingBgThreads.filter((x) => typeof x === "string" && /^[0-9a-f]{16}$/.test(x))
    : [];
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

export function decidePreTool({ input, env = {}, state = {} }) {
  const rawTool = str(input?.tool_name);
  if (!MATCHER_RE.test(rawTool)) return { output: null, state };
  const toolInput = isObject(input?.tool_input) ? input.tool_input : {};
  const { effectiveTool, effectiveArgs } = unwrapToolCall(rawTool, toolInput);
  const tKey = targetThreadKey(effectiveArgs, env);
  const bgThreads = pendingBgList(state);
  const threadHasPendingBg = tKey ? bgThreads.includes(tKey) : false;

  const check = preflightToolCall({
    provider: "claudeAgent",
    toolName: rawTool,
    args: toolInput,
    batchSize: 1,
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

  // Soft warning if a Claude coordinator sends a large brief to an Antigravity/Gemini target.
  if (effectiveTool === "t3_thread_launch" && isObject(effectiveArgs)) {
    const targetProv = str(
      effectiveArgs?.modelSelection?.instanceId || effectiveArgs?.modelSelection?.provider || effectiveArgs?.modelSelection?.model,
    ).toLowerCase();
    const msgBytes = Buffer.byteLength(str(effectiveArgs?.message), "utf8");
    if ((targetProv.includes("antigravity") || targetProv.includes("gemini")) && msgBytes > 5_000) {
      const note = `Provider-guard note (recipes/provider-guardrails.md): launch message to Gemini/Antigravity is ${msgBytes} bytes (>5 KB). Keep future briefs concise and put large specs in repo files.`;
      return {
        output: {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            additionalContext: note,
          },
        },
        state,
      };
    }
  }

  return { output: null, state };
}

export function decidePostTool({ input, env = {}, now = Date.now(), state = {} }) {
  const rawTool = str(input?.tool_name);
  if (!MATCHER_RE.test(rawTool)) return { output: null, state };
  const toolInput = isObject(input?.tool_input) ? input.tool_input : {};
  const { effectiveTool, effectiveArgs } = unwrapToolCall(rawTool, toolInput);
  const tKey = targetThreadKey(effectiveArgs, env);
  const bgThreads = pendingBgList(state);
  const errText = extractErrorText(input?.tool_response);

  if (!errText) {
    // Only clear a thread's pending-bg flag when t3_thread_interrupt(stop: true) or
    // t3_thread_send(freshContext: true) succeeds for that exact thread.
    const clearedThisThread =
      Boolean(tKey) &&
      ((effectiveTool === "t3_thread_interrupt" && effectiveArgs?.stop === true) ||
        (effectiveTool === "t3_thread_send" && effectiveArgs?.freshContext === true));
    const nextBg = clearedThisThread ? bgThreads.filter((k) => k !== tKey) : bgThreads;
    const next = {
      updatedAt: now,
      consecutiveFailures: 0,
      sameClassStreak: 0,
      lastClass: null,
      lastTool: effectiveTool,
      pendingBgThreads: nextBg,
    };
    return { output: null, state: next };
  }

  const classified = classifyFailure({ message: errText, provider: "claudeAgent" });
  const sameClass = state.lastClass === classified.failureClass;
  const sameClassStreak = sameClass ? (Number.isInteger(state.sameClassStreak) ? state.sameClassStreak : 0) + 1 : 1;
  const consecutiveFailures = (Number.isInteger(state.consecutiveFailures) ? state.consecutiveFailures : 0) + 1;

  // Record active pending-bg block ONLY when T3 actually reports running background tasks
  // blocking freshContext (never on t3_background_wait's task_not_found).
  let nextBg = bgThreads;
  const isActiveBgBlock = classified.failureClass === "orphaned_background_task" && ACTIVE_BG_BLOCK_RE.test(errText);
  if (isActiveBgBlock && tKey && !nextBg.includes(tKey)) {
    nextBg = [...nextBg, tKey].slice(-MAX_PENDING_BG_THREADS);
  }
  const threadHasPendingBg = Boolean(tKey) && nextBg.includes(tKey);

  const recovery = decideRecovery({
    latest: { ...classified, attempt: sameClassStreak },
    session: {
      provider: "claudeAgent",
      consecutiveFailures,
      pendingBackgroundTasks: threadHasPendingBg ? 1 : 0,
    },
    threadId: str(isObject(effectiveArgs) ? effectiveArgs.threadId : "").trim() || str(env.T3CODE_THREAD_ID) || "<threadId>",
  });

  // State holds ONLY counters, timestamp, fixed failure-class enum, base tool name, and
  // SHA-256 thread-id hashes (never prompts, args, raw thread IDs, or error text).
  const next = {
    updatedAt: now,
    consecutiveFailures,
    sameClassStreak,
    lastClass: classified.failureClass,
    lastTool: effectiveTool,
    pendingBgThreads: nextBg,
  };

  if (recovery.circuitOpen || !recovery.allowRetrySamePayload) {
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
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
    const state = io.readState(session);
    let res = { output: null, state };
    if (event === "PreToolUse") {
      res = decidePreTool({ input, env, state });
    } else if (event === "PostToolUse") {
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
  } catch {
    return null;
  }
}
