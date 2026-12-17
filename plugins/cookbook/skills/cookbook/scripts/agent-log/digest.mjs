// The weekly review's input (recipes/learning-loop.md): from the archived Claude Code,
// Antigravity/Gemini, and Codex sessions of the last N days, the signals a lesson is made
// of, in Markdown files small enough for one read each: tool errors that came back in more
// than one session, assistant reply-length outliers (recipes/owner-replies.md), owner
// standing directives (never-repeat-yourself check), and what the owner typed.
// A week too long for one file goes on in `<date>-2.md` and on, split between sessions; the
// script prints every file's path. Nothing is cut away (a cut first lost three days).
// It reads the archive (already masked), never ~/.claude, ~/.t3, or ~/.codex. No model takes part.
// Usage: node digest.mjs [--days 7] [--archive <folder>] [--out <file>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";
import { defaultDest } from "./archive.mjs";
import { isSettleCall, queuedMessage, settleOutcome } from "../../../../hooks/owner-questions-lib.mjs";

const DAY = 86_400_000;
/** Review spotlight threshold (chars) for Weekly lessons — NOT a hard reply limit. */
export const LONG_REPLY_CHARS = 1_500;
/** Owner phrases that signal a standing rule or preference worth promoting across all teammates. */
export const STANDING_DIRECTIVE_PATTERNS = [
  { label: "make sure", re: /\bmake\s+sure\b/i },
  { label: "always", re: /\balways\b/i },
  { label: "remember", re: /\bremember\b/i },
  { label: "never", re: /\bnever\b/i },
  { label: "from now on", re: /\bfrom\s+now\s+on\b/i },
  { label: "don't repeat", re: /\b(?:don['’]?t|do\s+not)\s+repeat\b/i },
];
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const oneLine = (s) => s.replace(/\s+/g, " ").trim();
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b?.type === "text" ? b.text : "")).join("\n") : "");
const codexTextOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && (b.type === "text" || b.type === "input_text" || b.type === "output_text") && typeof b.text === "string" ? b.text : "")).join("\n") : "");
const pct = (sorted, q) => (sorted.length ? sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1))] : 0);

/** Standing-directive cue labels matched in an owner message (deterministic, no model). */
export function matchStandingDirectives(text) {
  if (typeof text !== "string" || !text.trim()) return [];
  return STANDING_DIRECTIVE_PATTERNS.filter(({ re }) => re.test(text)).map(({ label }) => label);
}

/** An error's signature: the same failure in other words (numbers, paths, ids, quoted values) counts as one. */
export function signature(tool, text) {
  const t = oneLine(text).toLowerCase()
    .replace(/<masked:[a-z-]+>/g, "<v>")
    .replace(/(?:~|\.{0,2})?\/[\w.@~+-]+(?:\/[\w.@~+-]+)+/g, "<path>")
    .replace(/"[^"]{0,200}"|'[^']{0,200}'|`[^`]{0,200}`/g, "<q>")
    .replace(/\b[0-9a-f]{7,}\b/g, "<id>")
    .replace(/\d+/g, "#");
  return `${tool}: ${clip(t, 140)}`;
}

const HARNESS_PREFIX = /^(<|\[Request interrupted|\[T3 Code:|Caveat:|This session is being continued|The following is a <SYSTEM_MESSAGE>|# AGENTS\.md instructions|Update on pull request #\d+|Pull request #\d+ \(|Delegated task node:|Note: the T3 server restarted,|Continue where you left off\. Your last turn was cut short,|The user linked .+ Pass environmentId |Tool loaded\.$)/;
const stripAttachmentPrefix = (s) => s.replace(/^\[User attached [^\]]*\]\s*/i, "").trim();

function stripTag(s, tag) {
  const open = `<${tag}>`, close = `</${tag}>`;
  let out = s;
  for (let i = out.indexOf(open); i >= 0; i = out.indexOf(open, i)) {
    const j = out.indexOf(close, i + open.length);
    if (j < 0) break;
    out = out.slice(0, i) + out.slice(j + close.length);
  }
  return out;
}

function extractAntigravityUserText(content) {
  const raw = textOf(content);
  if (!raw) return "";
  const cleaned = stripTag(stripTag(raw, "t3_code_instructions"), "runtime_info");
  const lowerStart = cleaned.indexOf("<user_request>");
  const lowerEnd = cleaned.lastIndexOf("</user_request>");
  if (lowerStart >= 0 && lowerEnd > lowerStart) {
    return cleaned.slice(lowerStart + "<user_request>".length, lowerEnd);
  }
  const upperStart = cleaned.indexOf("<USER_REQUEST>");
  const upperEnd = cleaned.lastIndexOf("</USER_REQUEST>");
  if (upperStart >= 0 && upperEnd > upperStart) {
    return cleaned.slice(upperStart + "<USER_REQUEST>".length, upperEnd);
  }
  return cleaned;
}

const stripAntigravityHeader = (s) => (typeof s === "string" ? s.replace(/^(?:(?:Created|Completed) At:[^\n]*\n)+/, "").trim() : "");

function extractCommandExitError(content) {
  const body = stripAntigravityHeader(content);
  if (/^Command exited with code [1-9]\d*\./.test(body)) return body;
  if (/^The tool's output was truncated/.test(body)) {
    const m = /^Command exited with code (\d+)\./m.exec(body);
    if (m && m[1] !== "0") return body.slice(m.index);
  }
  return "";
}

function extractCodexToolError(output) {
  if (output && typeof output === "object") {
    const code = output.metadata?.exit_code ?? output.exit_code;
    if (typeof code === "number" && code !== 0) {
      const text = typeof output.output === "string" ? output.output.trim() : "";
      return text || `exit code ${code}`;
    }
    return "";
  }
  if (typeof output !== "string") return "";
  const trimmed = output.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        const code = parsed.metadata?.exit_code ?? parsed.exit_code;
        if (typeof code === "number" && code !== 0) {
          const text = typeof parsed.output === "string" ? parsed.output.trim() : "";
          return text || `exit code ${code}`;
        }
        return "";
      }
    } catch { /* fall through to plain-text exit check */ }
  }
  const header = trimmed.split(/\r?\n(?:Command )?[Oo]utput:\r?\n/, 1)[0].split(/\r?\n/).slice(0, 4).join("\n");
  const m = /^(?:Exit code:\s*(\d+)|(?:Process|Command) exited with code (\d+)\.?)/m.exec(header);
  if (!m) return "";
  const code = m[1] ?? m[2];
  return code === "0" ? "" : trimmed.slice(m.index);
}

const CLOSING_TOOL_RE = /(?:^|__)(?:t3_thread_organize|ask_question|t3_thread_update|schedule_task|watch_pull_request|t3_thread_handoff)$/;

function isClosingToolCall(tc) {
  if (!tc || typeof tc !== "object") return false;
  const candidates = [tc.name, tc.args?.ToolName, tc.args?.name, tc.args?.Arguments?.name];
  return candidates.some((v) => typeof v === "string" && CLOSING_TOOL_RE.test(v.trim()));
}

const CURRENT_THREAD = /\\?"currentThreadId\\?"\s*:\s*\\?"([^"\\]+)\\?"/;
/** The session's own T3 thread id, from the first T3 tool result that reports currentThreadId. */
export function ownThreadOf(records) {
  for (const r of records) {
    if (r?.type !== "user" || r.isSidechain || !Array.isArray(r.message?.content)) continue;
    for (const b of r.message.content) {
      if (b?.type !== "tool_result") continue;
      const m = CURRENT_THREAD.exec(typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? ""));
      if (m) return m[1];
    }
  }
  return undefined;
}

/** Signals of one session's records: { provider, project, session, start, errors, owner, replies, directives, unsettledAntigravity, cancelledSettles }. */
export function sessionSignals(records, { provider = "", project = "", session = "" } = {}) {
  const tools = new Map();
  let pendingTools = [];
  const assistantTurns = new Map();
  const assistantOrder = [];
  const codexEventUsers = [];
  const codexResponseUsers = [];
  const codexResponseReplies = [];
  const codexEventReplies = [];
  let inferredProvider = provider;
  let agTurnClosed = false;
  let agEndedWithReply = false;
  let agLastReplyPreview = "";
  const out = { provider, project, session, start: null, errors: [], owner: [], replies: [], directives: [] };
  // Claude turns whose settle a later message cancelled (same rule as the owner-questions Stop hook).
  const cancelledSettles = [];
  // The chat's own T3 thread id, so a settle that names it counts like one that omits it. T3 tool
  // results (t3_thread_list and others) report it as currentThreadId. Unknown: only id-less settles count.
  const ownThreadId = ownThreadOf(records);
  let seq = 0;
  let turnAt = { settleAt: 0, messageAt: 0, askAt: 0 };
  let turnMessage = "";
  const closeClaudeTurn = () => {
    if (settleOutcome(turnAt).cancelled) cancelledSettles.push({ message: clip(oneLine(turnMessage), 120) });
    turnAt = { settleAt: 0, messageAt: 0, askAt: 0 };
    turnMessage = "";
  };
  const handleCodexItem = (item) => {
    if (!item || typeof item !== "object") return;
    if (item.type === "function_call" || item.type === "custom_tool_call" || item.type === "local_shell_call") {
      if (item.call_id) tools.set(item.call_id, typeof item.name === "string" && item.name.trim() ? item.name.trim() : "shell");
      return;
    }
    if (item.type === "function_call_output" || item.type === "custom_tool_call_output" || item.type === "local_shell_call_output") {
      const errText = extractCodexToolError(item.output);
      if (errText) {
        const tool = tools.get(item.call_id) ?? "shell";
        out.errors.push({ tool, text: clip(oneLine(errText), 300), sig: signature(tool, errText) });
      }
      return;
    }
    if (item.type === "message") {
      if (item.role === "assistant" && item.phase !== "commentary") {
        const text = codexTextOf(item.content).trim();
        if (text) codexResponseReplies.push({ chars: text.length, lines: text.split("\n").length, preview: clip(oneLine(text), 120) });
      } else if (item.role === "user") {
        const cleaned = stripTag(stripTag(codexTextOf(item.content), "environment_context"), "INSTRUCTIONS");
        const typed = stripAttachmentPrefix(oneLine(cleaned));
        if (typed && !HARNESS_PREFIX.test(typed)) codexResponseUsers.push(clip(typed, 400));
      }
    }
  };
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    if (!r || typeof r !== "object") continue;
    if (!out.start && (r.timestamp || r.created_at)) out.start = r.timestamp || r.created_at;
    if (r.type === "session_meta") {
      if (!inferredProvider) inferredProvider = "codex";
      if (!out.start && r.payload?.timestamp) out.start = r.payload.timestamp;
      if (typeof r.payload?.id === "string" && r.payload.id.trim()) out.session = r.payload.id.trim();
      const src = r.payload?.source;
      if (src && typeof src === "object" && src.subagent) out.isSubagent = true;
      if (src === "exec" || src === "mcp") out.isAutomated = true;
      if ((!out.project || out.project === "codex") && typeof r.payload?.cwd === "string" && r.payload.cwd.trim()) {
        const dirName = basename(r.payload.cwd.replace(/[\\/]+$/, ""));
        if (dirName && dirName !== "." && dirName !== "..") out.project = dirName;
      }
      continue;
    }
    if (r.type === "response_item") {
      if (!inferredProvider) inferredProvider = "codex";
      handleCodexItem(r.payload);
      continue;
    }
    if (r.type === "event_msg") {
      if (!inferredProvider) inferredProvider = "codex";
      const p = r.payload;
      if (p?.type === "user_message" && typeof p.message === "string") {
        const typed = stripAttachmentPrefix(oneLine(p.message));
        if (typed && !HARNESS_PREFIX.test(typed)) codexEventUsers.push(clip(typed, 400));
      } else if (p?.type === "agent_message" && typeof p.message === "string" && p.phase !== "commentary") {
        const text = p.message.trim();
        if (text) codexEventReplies.push({ chars: text.length, lines: text.split("\n").length, preview: clip(oneLine(text), 120) });
      }
      continue;
    }
    if (r.type === "function_call" || r.type === "function_call_output" || r.type === "custom_tool_call" || r.type === "custom_tool_call_output" || r.type === "local_shell_call" || r.type === "local_shell_call_output" || r.type === "message") {
      if (!inferredProvider) inferredProvider = "codex";
      handleCodexItem(r);
      continue;
    }
    if (r.type === "PLANNER_RESPONSE") {
      if (!inferredProvider) inferredProvider = "antigravity";
      const calls = Array.isArray(r.tool_calls) ? r.tool_calls : [];
      pendingTools = calls.map((tc) => (typeof tc?.name === "string" && tc.name.trim() ? tc.name.trim() : "unknown"));
      if (r.status !== "ERROR" && r.status !== "CANCELED" && calls.some(isClosingToolCall)) agTurnClosed = true;
      if (r.status !== "ERROR" && r.status !== "CANCELED" && calls.length === 0 && typeof r.content === "string" && r.content.trim()) {
        const text = r.content.trim();
        const preview = clip(oneLine(text), 120);
        out.replies.push({ chars: text.length, lines: text.split("\n").length, preview });
        agEndedWithReply = true;
        agLastReplyPreview = preview;
      } else if (calls.length > 0) {
        agEndedWithReply = false;
      }
      continue;
    }
    if (r.type === "GENERIC") {
      if (!inferredProvider) inferredProvider = "antigravity";
      const tool = pendingTools.length ? pendingTools.shift() : "unknown";
      if (r.status === "ERROR" || (typeof r.error === "string" && r.error.trim())) {
        const text = typeof r.error === "string" && r.error.trim() ? r.error : stripAntigravityHeader(r.content);
        out.errors.push({ tool, text: clip(oneLine(text), 300), sig: signature(tool, text) });
      } else if (typeof r.content === "string") {
        const errText = extractCommandExitError(r.content);
        if (errText) {
          const cmdTool = tool === "unknown" ? "run_command" : tool;
          out.errors.push({ tool: cmdTool, text: clip(oneLine(errText), 300), sig: signature(cmdTool, errText) });
        }
      }
      continue;
    }
    if (r.type === "USER_INPUT") {
      if (!inferredProvider) inferredProvider = "antigravity";
      if (r.source === "SYSTEM") continue;
      const typed = stripAttachmentPrefix(oneLine(extractAntigravityUserText(r.content)));
      if (!typed || HARNESS_PREFIX.test(typed)) continue;
      agTurnClosed = false;
      agEndedWithReply = false;
      out.owner.push(clip(typed, 400));
      continue;
    }
    if (r.type === "attachment") {
      const msg = queuedMessage(r);
      if (msg !== null) {
        turnAt.messageAt = ++seq;
        turnMessage = msg;
        const typed = stripAttachmentPrefix(oneLine(msg));
        if (typed && !HARNESS_PREFIX.test(typed)) out.owner.push(clip(typed, 400));
      }
      continue;
    }
    const content = r.message?.content;
    if (r.type === "assistant") {
      if (!inferredProvider) inferredProvider = "claude";
      if (Array.isArray(content)) {
        for (const b of content) {
          if (b?.type !== "tool_use") continue;
          tools.set(b.id, b.name);
          if (r.isSidechain) continue;
          if (isSettleCall({ name: b.name, input: b.input ?? {} }, ownThreadId)) turnAt.settleAt = ++seq;
          if (b.name === "AskUserQuestion") turnAt.askAt = ++seq;
        }
      }
      if (!r.isSidechain && !r.isMeta && !r.isApiErrorMessage && r.message?.model !== "<synthetic>") {
        const msgId = typeof r.message?.id === "string" ? r.message.id.trim() : "";
        const key = msgId ? `id:${msgId}` : `#${i}`;
        let turn = assistantTurns.get(key);
        if (!turn) { turn = { hasTool: false, texts: [] }; assistantTurns.set(key, turn); assistantOrder.push(key); }
        if (Array.isArray(content)) {
          for (const b of content) {
            if (b?.type === "tool_use") turn.hasTool = true;
            else if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) turn.texts.push(b.text.trim());
          }
        } else if (typeof content === "string" && content.trim()) {
          turn.texts.push(content.trim());
        }
      }
      continue;
    }
    if (r.type !== "user" || r.isSidechain || r.isMeta) continue;
    if (!inferredProvider) inferredProvider = "claude";
    if (Array.isArray(content) && content.some((b) => b?.type === "tool_result")) {
      for (const b of content) {
        if (b?.type !== "tool_result" || !b.is_error) continue;
        const tool = tools.get(b.tool_use_id) ?? "unknown";
        const text = textOf(b.content);
        out.errors.push({ tool, text: clip(oneLine(text), 300), sig: signature(tool, text) });
      }
      continue;
    }
    closeClaudeTurn();
    const typed = stripAttachmentPrefix(oneLine(textOf(content)));
    // Harness text, slash-command wrappers and system notes are not the owner's words.
    if (!typed || HARNESS_PREFIX.test(typed)) continue;
    out.owner.push(clip(typed, 400));
  }
  closeClaudeTurn();
  for (const key of assistantOrder) {
    const turn = assistantTurns.get(key);
    if (turn.hasTool || !turn.texts.length) continue;
    const text = turn.texts.join("\n");
    out.replies.push({ chars: text.length, lines: text.split("\n").length, preview: clip(oneLine(text), 120) });
  }
  if (out.isAutomated) {
    out.owner = [];
    out.replies = [];
  } else {
    out.owner.push(...(codexEventUsers.length ? codexEventUsers : codexResponseUsers));
    out.replies.push(...(codexResponseReplies.length ? codexResponseReplies : codexEventReplies));
  }
  out.provider = inferredProvider;
  out.directives = out.owner
    .map((text) => ({ triggers: matchStandingDirectives(text), text }))
    .filter((d) => d.triggers.length > 0);
  if (inferredProvider === "antigravity" && !out.isSubagent && agEndedWithReply && !agTurnClosed) {
    out.unsettledAntigravity = { preview: agLastReplyPreview };
  }
  if (inferredProvider === "claude" && cancelledSettles.length) out.cancelledSettles = cancelledSettles;
  return out;
}

function parseArchiveKey(key) {
  if (key.includes("/subagents/")) return null;
  const parts = key.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  if (key.startsWith("claude/")) {
    if (parts.length < 3 || !parts.at(-1).endsWith(".jsonl")) return null;
    return { provider: "claude", project: parts[1], session: parts.at(-1).replace(/\.jsonl$/, "") };
  }
  if (key.startsWith("codex/")) {
    if (parts.length < 2 || !parts.at(-1).endsWith(".jsonl")) return null;
    const rawName = parts.at(-1).replace(/\.jsonl$/, "");
    const stripped = rawName.replace(/^rollout-(?:\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-)?/, "");
    return { provider: "codex", project: "codex", session: stripped || rawName };
  }
  if (key.startsWith("antigravity/")) {
    if (parts.length === 3) {
      const [, scope, file] = parts;
      if (!file.endsWith(".jsonl")) return null;
      if (file === "transcript.jsonl") return { provider: "antigravity", project: "antigravity", session: scope };
      const label = scope === "default" ? "antigravity" : `antigravity/${scope.length > 16 ? scope.slice(0, 8) : scope}`;
      return { provider: "antigravity", project: label, session: file.replace(/\.jsonl$/, "") };
    }
    if (parts.length > 3 && parts.at(-1) === "transcript.jsonl") {
      const sg = parts.indexOf(".system_generated");
      return { provider: "antigravity", project: "antigravity", session: sg > 1 ? parts[sg - 1] : parts[1] };
    }
  }
  return null;
}

export function* archivedSessions(archive, since) {
  const index = JSON.parse(readFileSync(join(archive, "index.json"), "utf8"));
  for (const [key, meta] of Object.entries(index)) {
    if (meta.mtimeMs < since) continue;
    const parsed = parseArchiveKey(key);
    if (!parsed) continue;
    const text = zstdDecompressSync(readFileSync(join(archive, `${key}.zst`))).toString("utf8");
    const records = [];
    for (const line of text.split("\n")) { try { if (line) records.push(JSON.parse(line)); } catch { /* a cut line */ } }
    const sig = sessionSignals(records, parsed);
    if (sig.isSubagent) continue;
    yield sig;
  }
}

/** Distribution and longest-outlier spotlight for owner-facing assistant replies. */
export function replyLengthStats(sessions, { longReplyChars = LONG_REPLY_CHARS } = {}) {
  const all = [];
  for (const s of sessions) {
    for (const rep of s.replies ?? []) {
      all.push({
        provider: String(s.provider ?? ""),
        project: String(s.project ?? ""),
        session: String(s.session ?? "").slice(0, 8),
        chars: rep.chars,
        lines: rep.lines,
        preview: rep.preview ?? "",
      });
    }
  }
  const lengths = all.map((r) => r.chars).sort((a, b) => a - b);
  const longest = all.filter((r) => r.chars >= longReplyChars).sort((a, b) => b.chars - a.chars);
  return {
    count: lengths.length,
    median: pct(lengths, 0.5),
    p90: pct(lengths, 0.9),
    max: lengths.length ? lengths[lengths.length - 1] : 0,
    longCount: longest.length,
    threshold: longReplyChars,
    outliers: longest.slice(0, 10),
  };
}

/** Candidate owner standing directives across sessions, sorted chronologically. */
export function standingDirectives(sessions) {
  const out = [];
  for (const s of sessions) {
    const provider = String(s.provider ?? "");
    const project = String(s.project ?? "");
    const fullSession = String(s.session ?? "");
    const session = fullSession.slice(0, 8);
    const start = String(s.start ?? "").slice(0, 10);
    const list = Array.isArray(s.directives)
      ? s.directives
      : (s.owner ?? []).map((text) => ({ triggers: matchStandingDirectives(text), text })).filter((d) => d.triggers.length > 0);
    for (const d of list) out.push({ start, provider, project, session, fullSession, triggers: d.triggers, text: d.text });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.provider.localeCompare(b.provider) || a.fullSession.localeCompare(b.fullSession));
}

/** The digest as Markdown, whole. */
export function buildDigest(sessions, { days, now = Date.now(), longReplyChars = LONG_REPLY_CHARS } = {}) {
  const repeats = new Map();
  for (const s of sessions) for (const e of s.errors) {
    const r = repeats.get(e.sig) ?? { sig: e.sig, count: 0, sessions: new Map(), example: e.text };
    r.count += 1;
    const fullKey = `${s.provider ?? ""}:${s.session}`;
    if (!r.sessions.has(fullKey)) r.sessions.set(fullKey, String(s.session).slice(0, 8));
    repeats.set(e.sig, r);
  }
  const repeated = [...repeats.values()].filter((r) => r.sessions.size > 1).sort((a, b) => b.sessions.size - a.sessions.size || b.count - a.count);
  const byProvider = new Map();
  for (const s of sessions) if (s.provider) byProvider.set(s.provider, (byProvider.get(s.provider) ?? 0) + 1);
  const providerOrder = ["claude", "antigravity", "codex"];
  const providerSummary = [...byProvider.entries()]
    .sort((a, b) => {
      const ia = providerOrder.indexOf(a[0]);
      const ib = providerOrder.indexOf(b[0]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a[0].localeCompare(b[0]);
    })
    .map(([p, n]) => `${p}: ${n}`)
    .join(", ");
  const sessionSummary = providerSummary ? `${sessions.length} sessions (${providerSummary})` : `${sessions.length} sessions`;
  const replyStats = replyLengthStats(sessions, { longReplyChars });
  const shownNote = replyStats.longCount > replyStats.outliers.length ? `, top ${replyStats.outliers.length} shown` : "";
  const replySection = replyStats.count
    ? [
      `${replyStats.count} owner-facing replies: median ${replyStats.median} chars, p90 ${replyStats.p90} chars, max ${replyStats.max} chars (${replyStats.longCount} >= ${replyStats.threshold} chars${shownNote}; review signal, not a hard cap).`,
      ...(replyStats.outliers.length
        ? replyStats.outliers.map((r) => `- **${r.chars} chars (${r.lines} lines)** \`${r.project} ${r.session}\`${r.provider ? ` [${r.provider}]` : ""} — ${r.preview}`)
        : [`No replies >= ${replyStats.threshold} chars.`]),
    ]
    : ["No owner-facing assistant replies recorded."];
  const directives = standingDirectives(sessions);
  const directiveSessions = new Set(directives.map((d) => `${d.provider}:${d.project}:${d.fullSession}`)).size;
  const directiveSection = directives.length
    ? [
      `${directives.length} candidate standing directives across ${directiveSessions} sessions (promote unpromoted standing rules to a shared check, rule, or recipe — never leave as a one-time chat note):`,
      ...directives.map((d) => `- **${d.start || "unknown-date"}**${d.provider ? ` [${d.provider}]` : ""} \`${d.project} ${d.session}\` (${d.triggers.join(", ")}): ${d.text}`),
    ]
    : ["No candidate standing directives recorded."];
  const unsettledAg = sessions
    .filter((s) => s.provider === "antigravity" && !s.isSubagent && s.unsettledAntigravity)
    .sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? "")) || String(a.session ?? "").localeCompare(String(b.session ?? "")));
  const unsettledAgSection = unsettledAg.length
    ? [
      `${unsettledAg.length} Antigravity session${unsettledAg.length === 1 ? "" : "s"} ended without a closing or waiting tool call (\`t3_thread_organize\`, \`ask_question\`, \`t3_thread_update\`, \`schedule_task\`, \`watch_pull_request\`, \`t3_thread_handoff\`):`,
      ...unsettledAg.map((s) => `- **${String(s.start ?? "").slice(0, 10) || "unknown-date"}** \`${s.project} ${String(s.session ?? "").slice(0, 8)}\` — ${s.unsettledAntigravity.preview}`),
    ]
    : ["No unsettled Antigravity sessions recorded."];
  const cancelled = sessions
    .filter((s) => s.provider === "claude" && s.cancelledSettles?.length)
    .sort((a, b) => String(a.start ?? "").localeCompare(String(b.start ?? "")) || String(a.session ?? "").localeCompare(String(b.session ?? "")));
  const cancelledSection = cancelled.length
    ? [
      `${cancelled.length} Claude session${cancelled.length === 1 ? "" : "s"} settled, then got a message in the same turn and did not settle again, so the chat stayed unsettled (the owner-questions Stop hook stops this from 17 Dec 2026; a hit here means it slipped through):`,
      ...cancelled.map((s) => `- **${String(s.start ?? "").slice(0, 10) || "unknown-date"}** \`${s.project} ${String(s.session ?? "").slice(0, 8)}\` — ${s.cancelledSettles.length}x, last message: ${s.cancelledSettles.at(-1).message}`),
    ]
    : ["No cancelled settles recorded."];
  const lines = [
    `# Agent log digest: ${days} days to ${new Date(now).toISOString().slice(0, 10)}`, "",
    `${sessionSummary}, ${sessions.reduce((n, s) => n + s.errors.length, 0)} tool errors, ${sessions.reduce((n, s) => n + s.owner.length, 0)} owner messages.`, "",
    "## Errors that came back in more than one session", "",
    ...repeated.slice(0, 40).map((r) => `- **${r.sessions.size} sessions, ${r.count} times** \`${r.sig}\` (${[...r.sessions.values()].slice(0, 6).join(", ")})\n  - e.g. ${r.example}`),
    "", "## Assistant reply lengths (owner-replies check)", "",
    ...replySection,
    "", "## Owner standing directives (never-repeat-yourself check)", "",
    ...directiveSection,
    "", "## Unsettled Antigravity sessions", "",
    ...unsettledAgSection,
    "", "## Settles cancelled by a later message (Claude)", "",
    ...cancelledSection,
    "", "## What the owner typed, by session", "",
  ];
  for (const s of [...sessions].filter((x) => x.owner.length).sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
    const ptag = s.provider ? `[${s.provider}] ` : "";
    lines.push(`### ${String(s.start).slice(0, 16)} ${ptag}${s.project} ${s.session.slice(0, 8)} (${s.errors.length} errors)`, ...s.owner.map((m) => `- ${m}`), "");
  }
  return lines.join("\n");
}

/** The digest in parts of at most maxBytes, split before a session's heading; a part says how many there are. */
export function digestParts(md, maxBytes = 80_000) {
  const room = maxBytes - 200; // the part line
  const parts = [];
  let cur = "";
  for (const chunk of md.split(/(?=\n### )/)) {
    let piece = chunk;
    // One session longer than a part: its own parts, split at a line.
    while (Buffer.byteLength(piece) > room) {
      if (cur) { parts.push(cur); cur = ""; }
      let cutAt = Buffer.from(piece).subarray(0, room).toString("utf8").lastIndexOf("\n");
      if (cutAt <= 0) cutAt = Buffer.from(piece).subarray(0, room).toString("utf8").length;
      parts.push(piece.slice(0, cutAt));
      piece = piece.slice(cutAt);
    }
    if (Buffer.byteLength(cur + piece) > room) { parts.push(cur); cur = ""; }
    cur += piece;
  }
  if (cur) parts.push(cur);
  return parts.length < 2 ? parts : parts.map((p, i) => `${i ? `(Part ${i + 1} of ${parts.length}.)\n` : ""}${p}${i < parts.length - 1 ? `\n\n(Part ${i + 1} of ${parts.length}: read part ${i + 2} next.)\n` : ""}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const days = Number(arg("--days", "7"));
  const archive = arg("--archive", defaultDest());
  const now = Date.now();
  const sessions = [...archivedSessions(archive, now - days * DAY)];
  const out = arg("--out", join(archive, "digests", `${new Date(now).toISOString().slice(0, 10)}.md`));
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  let md = buildDigest(sessions, { days, now });
  md = await withRadar(md, new Date(now).toISOString().slice(0, 10));
  const parts = digestParts(md);
  const files = parts.map((_, i) => (i ? out.replace(/(\.md)?$/, `-${i + 1}.md`) : out));
  parts.forEach((p, i) => writeFileSync(files[i], p, { mode: 0o600 }));
  console.log(`digest: ${sessions.length} sessions -> ${files.join(", ")}`);
}

// The per-model guidance radar reads this week's errors (recipes/model-guidance.md). An error
// in it never costs the digest: the section then says it did not run, and why.
export async function withRadar(md, today, load = () => import("../guidance.mjs")) {
  try {
    const { radarSection } = await load();
    return md + (await radarSection(md, today));
  } catch (e) {
    return `${md}\n\n## Guidance radar (per-model cards)\n\nNot run: ${e.message}\n`;
  }
}
