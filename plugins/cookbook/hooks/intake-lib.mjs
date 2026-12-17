// The decisions of the intake hook (intake.mjs runs them; recipes/intake.md): the owner picks
// no project and no model. At a chat's first message: in an intake folder (the Inbox project
// or T3 Code's "No project"), the chat is told to dispatch the job, not do it; in a project
// chat the owner started, it is told the fast path once (stay when project and model fit).
// Before an intake chat launches the job's chat, the brief must hold the parts that let it
// stand alone, the owner's own words among them. Every text is fixed: nothing a chat or the
// owner wrote is repeated.
import { fileURLToPath } from "node:url";
import { BRIEF_PARTS, OUTSIDE_NOTE, isIntakeDir, lintBrief } from "../skills/cookbook/scripts/intake.mjs";

export const INTAKE = fileURLToPath(new URL("../skills/cookbook/scripts/intake.mjs", import.meta.url));
export const RECIPE = fileURLToPath(new URL("../skills/cookbook/recipes/intake.md", import.meta.url));
export const RECENT = fileURLToPath(new URL("../skills/cookbook/scripts/recent-state.mjs", import.meta.url));
export const BOARD = fileURLToPath(new URL("../skills/cookbook/scripts/board.mjs", import.meta.url));

export const INTAKE_NOTE = [
  `Intake (the Cookbook, read it now: ${RECIPE}): this chat is the Inbox. The owner picked no project and no model; do not do the job here and change no file.`,
  "1. Find the repository that owns the job from the message, its screenshots and `t3_project_list`; a chat that already holds the job gets it instead (`t3_thread_list`, `t3_thread_send`). Ask one question only when two repositories fit equally.",
  `   Catch up newest first before reading any doc: \`node "${RECENT}" --repo <name>\` (newest handoff entries, chats open or active there, the declared live probe, commits; Claude back after a spent week: \`--all --since <when>\`). Then live state, then older docs.`,
  `   Three checks gate the launch and each stops it once when skipped; run them now, in order: \`node "${BOARD}" look\`; \`t3_thread_list\` with allProjects, settled false, includeSubagents false; the brief through \`node "${INTAKE}" lint\` (stdin).`,
  `2. Judge the fit (neon default for everyday TOKYO-BEANS/* work; astra for hard own-repo coding/refactors/long runs; standard for Claude/ops/security/untrusted; hard for Fable) and run \`node "${INTAKE}" plan --fit <fit> --repo TOKYO-BEANS/<name> --provider claude\` (this hook runs in Claude chats only): it prints the model, the workspace and the brief's first lines.`,
  `3. Write the brief (the recipe's shape; the owner's words quoted as written; a breakthrough-forcing \`## Ambition\` naming an unconstrained 10x/100x seemingly "unrealistic" ceiling + first-principles feasibility spike / measure-first harness per recipes/ambitious-execution.md, never timid filler — checked by \`intake.mjs lint\` and the launch hook), forward the attachments (\`node "${INTAKE}" attachments\`), launch with the printed \`modelSelection\` and \`workspaceStrategy\`.`,
  "4. Reply with the new chat's link, then settle this chat. A question no repository owns is answered here.",
  OUTSIDE_NOTE,
].join("\n");

export const FAST_NOTE = [
  "Intake fast path (the Cookbook, recipes/intake-fast-path.md): the owner picks no project and no model.",
  "This project owns the job and this chat's model fits it: work here, with no extra chat. Another repository owns it: launch it there and settle this chat.",
  `The model clearly misfits (a hard job on Opus/Neon, a routine one on Fable, everyday TOKYO-BEANS/* work on Claude, or a Claude-only/security job on Neon/Astra): \`node "${INTAKE}" plan --fit <standard|hard|neon|astra> --here --model <this chat's model id>\` names the one step.`,
  OUTSIDE_NOTE,
].join("\n");

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isDelegate = (env) => str(env.T3CODE_THREAD_ID).startsWith("thread:delegated-task:");
// T3 Code heads a message another chat sent with this line: such a chat was dispatched already.
// A chat a tool call created (t3_thread_launch, create_threads) has an id T3 Code starts with
// "mcp:"; one the owner started in the app has a bare id. Seen on every chat id so far
// (10 December 2026); if that ever changes, the note is only missed or said, never a block.
const LAUNCHED = /^mcp:/;
const AGENT_SENT = /^\s*\[T3 Code: the agent in T3 thread /;
const LAUNCH = /^mcp__.+__(create_threads|t3_thread_launch)$/;

// A chat's message: { output, state }. Said once per session, at its first message; never to
// a subagent or a delegate child. `intakeDir` is whether the chat's folder is an intake folder.
export function decidePrompt({ input, env = {}, now, state = {}, intakeDir = false }) {
  if (input?.agent_id || isDelegate(env) || typeof state.at === "number") return { output: null, state };
  const next = { at: now };
  const said = (text) => ({ output: { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } }, state: next });
  if (intakeDir) return said(INTAKE_NOTE);
  // Dispatched: the T3 header another chat's message carries, or the brief's own intake line.
  const dispatched = AGENT_SENT.test(str(input?.prompt)) || /^Intake: dispatched from \S+/m.test(str(input?.prompt));
  if (str(env.T3CODE_THREAD_ID) && !LAUNCHED.test(str(env.T3CODE_THREAD_ID)) && !dispatched) return said(FAST_NOTE);
  return { output: null, state: next };
}

export const launchReason = (missing) =>
  ["Intake brief check (the Cookbook, recipes/intake.md): the job's chat starts from this brief alone, so it holds:", ...missing.map((k) => `- ${BRIEF_PARTS[k]}`), "Add what is missing and launch again."].join("\n");

// Before an intake chat starts the job's chat: null (the call goes ahead) or a denial that
// names the brief's missing parts. A launch with no message starts an idle chat: left alone.
export function decideLaunch({ input, env = {}, intakeDir = false }) {
  // Every launch from an intake folder, a subagent's or a delegate's too: the brief is all the new chat gets.
  const matched = LAUNCH.exec(str(input?.tool_name));
  if (!intakeDir || !matched) return null;
  const tool = matched[1];
  const ti = isObject(input.tool_input) ? input.tool_input : {};
  let briefs;
  if (tool === "create_threads") {
    if (!Array.isArray(ti.threads) || ti.threads.length === 0) {
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: launchReason(Object.keys(BRIEF_PARTS)) } };
    }
    briefs = ti.threads.map((t) => (isObject(t) ? t.prompt : ""));
  } else {
    briefs = [ti.message];
  }
  const missing = new Set();
  for (const brief of briefs) {
    if (brief === undefined || brief === null) continue;
    for (const k of lintBrief(str(brief))) missing.add(k);
  }
  if (!missing.size) return null;
  const order = Object.keys(BRIEF_PARTS).filter((k) => missing.has(k));
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: launchReason(order) } };
}

// One hook call. An error of its own never stops a session: the call goes ahead in silence.
export function run({ input, env = {}, now = Date.now(), io }) {
  try {
    const event = str(input?.hook_event_name);
    const cwd = str(env.CLAUDE_PROJECT_DIR) || str(input?.cwd);
    // The brief check keeps no state, so no session id can switch it off.
    if (event === "PreToolUse") return decideLaunch({ input, env, intakeDir: io.isIntakeDir(cwd) });
    const session = str(input?.session_id);
    // The record's file name is a hash of the id (hooks/intake.mjs), so any id up to 500 characters works.
    if (session === "" || session.length > 500) return null;
    if (event === "UserPromptSubmit") {
      const state = io.readState(session);
      if (typeof state.at === "number") return null;
      const r = decidePrompt({ input, env, now, state, intakeDir: io.isIntakeDir(cwd) });
      // The note is said even when its record cannot be kept: said twice beats never said.
      if (r.state !== state) {
        try {
          io.writeState(session, r.state);
        } catch {
          // no record: a later message may hear the note again
        }
      }
      return r.output;
    }
    return null;
  } catch {
    return null;
  }
}

export { isIntakeDir };
