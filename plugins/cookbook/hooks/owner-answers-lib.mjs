// The owner-answers hooks (recipes/parallel-chats.md). Several chats work at once and none
// sees the others, so the owner got the same question in two of them. Four things here:
//  - when a question dialog is shown and when it is answered, a note goes into one local list:
//    which chat, which repository, when. No question, no option and no answer is ever kept,
//    not even as a hash on its own;
//  - before a question dialog, a chat is told once which other chats of its repository put
//    questions to the owner, so it can read the owner's answer there, in the chat itself;
//  - before a chat starts a new chat, it is told once to look at the chats that exist, and,
//    when this laptop nears its limits, to start a chat that fits boat there;
//  - at a chat's first message, it is told once to look at the board before investigating
//    and to claim its job there as soon as it is known; before its first question to the
//    owner (and after four hours), it is stopped once to look at the board;
//  - before a chat's first change to a file of a repository, it is told once to look at the
//    chats that exist, at the files the open pull requests change and at the board (every
//    chat's claim, scripts/board.mjs), and to post its own claim there;
//  - before a chat settles itself after the owner answered one of its dialogs in a repository,
//    it is stopped once to write each answer into that repository's handoff in full words
//    (why, 8 December 2026: a chat with no pull request kept the owner's decision in a Claude
//    artifact and Claude's memory, which Gemini and Codex chats cannot rely on).
// The list is a pointer, never a source: any chat on this PC could write the file, so what
// the owner answered is read only from the host's own record of the chat that asked. Every
// value this module puts in front of a model is a number, a date, a chat id in one of the
// host's own shapes (hexadecimal digits), or the fixed path of this plugin's board script. Pure functions; owner-answers-store.mjs does
// the reading and writing.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const WINDOW_MS = 72 * 3_600_000; // a note points other chats at a chat for three days
export const OPEN_MS = 12 * 3_600_000; // a dialog with no answer counts as open this long
export const LAUNCH_PASS_MS = 10 * 60_000;
export const EDIT_PASS_MS = 4 * 3_600_000; // a chat that runs longer looks again
export const SPINE_RETURN_MS = 60 * 60_000; // remind laptop chats to return to spine at most once an hour
export const MAX_SHOWN = 15; // chats named in one denial
const ASK = "AskUserQuestion";
const LAUNCH = /^mcp__.+__(create_threads|t3_thread_launch)$/;
const EDIT = /^(Edit|Write|NotebookEdit)$/;
const ORGANIZE = /^mcp__.+__t3_thread_organize$/;
const HANDOFF = /^mcp__.+__t3_thread_handoff$/;
const THREAD_LIST = /^mcp__.+__t3_thread_list$/;

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha = (text) => createHash("sha256").update(text).digest("hex");

// A note's id ties "shown" to "answered" for one question of one chat. It is a hash of the
// chat's session and the question's words together, so it says nothing of the question to
// anyone who does not hold that session's id.
const words = (question) => str(question).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const sessionKey = (session) => sha(str(session)).slice(0, 24);
export const entryId = (session, question) => sha(`${str(session)}\n${words(question)}`).slice(0, 16);

// The shapes a note's fields may have. Anything else in the file is not a note.
const HEX16 = /^[0-9a-f]{16}$/;
const HEX24 = /^[0-9a-f]{24}$/;
// A chat's id as T3 Code writes it: a UUID or a run of hexadecimal digits, after "mcp:",
// "mcp:launch:" or "thread:" at most. Letters a to f spell nothing a model could follow.
const CHAT_ID = /^(?:(?:mcp|launch|thread):){0,2}[0-9a-f]{8}[0-9a-f-]{0,56}$/;
const FIRST_AT = Date.parse("2026-01-01T00:00:00Z");
export const CLOCK_SLACK_MS = 5 * 60_000; // a note dated later than this past now is not one
const REPO = /^[a-z0-9_.-]{1,100}\/[a-z0-9_.-]{1,100}$/;
export const chatId = (v) => (CHAT_ID.test(str(v)) ? str(v) : "");

// "owner/name" from a GitHub remote URL, whole and in one of its known forms (https, the
// short SSH form, ssh:// with a port, the ssh.github.com host); "" for anything else, another
// host with "github.com" in its name or path included. An SSH alias of the owner's own
// (git@work:owner/name) names no host: the list is then off for that checkout.
export function repoLabel(url) {
  const m = /^(?:https?:\/\/(?:[A-Za-z0-9._~%:-]{1,100}@)?github\.com(?::\d{1,5})?\/|(?:ssh:\/\/)?[A-Za-z0-9_-]{1,60}@(?:ssh\.)?github\.com(?::\d{1,5}\/|[:/]))([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/i.exec(str(url).trim().slice(0, 300));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : "";
}

// One note per id, rebuilt field by field: a later line replaces an earlier one, so "asked"
// becomes "answered", and asking the same question again does not hide that it was answered.
// A line with a field of another shape is skipped, and no field beyond these is carried.
export function parseLedger(text) {
  const byId = new Map();
  for (const raw of str(text).split("\n")) {
    if (!raw.trim()) continue;
    let e;
    try {
      e = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isObject(e) || !HEX16.test(str(e.id)) || !Number.isSafeInteger(e.at) || e.at < FIRST_AT) continue;
    if (e.state !== "asked" && e.state !== "answered") continue;
    if (!HEX24.test(str(e.session)) || !REPO.test(str(e.repo))) continue;
    if (e.state === "asked" && byId.get(e.id)?.state === "answered") continue;
    byId.set(e.id, { id: e.id, at: e.at, state: e.state, session: e.session, thread: chatId(e.thread), repo: e.repo });
  }
  return [...byId.values()];
}

// What a chat has not been told yet about the other chats of its repository, newest first.
// A dialog told as open is told again once it is answered, and again on a newer answer: the
// mark holds the state, and an answer's time. Nothing of one repository is told in another.
export const shownMark = (e) => `${e.id}:${e.state}${e.state === "answered" ? `:${e.at}` : ""}`;
export function candidates(entries, { session, thread = "", repo = "", now, shown = [] }) {
  if (!repo) return [];
  const seen = new Set(shown);
  const mine = sessionKey(session);
  return entries
    .filter((e) => e.repo === repo && e.session !== mine && !(thread && e.thread === thread) && !seen.has(shownMark(e)))
    .filter((e) => e.at <= now + CLOCK_SLACK_MS && (e.state === "answered" ? now - e.at <= WINDOW_MS : now - e.at <= OPEN_MS))
    .sort((a, b) => b.at - a.at);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function stamp(at) {
  const d = new Date(at);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

// One line per chat, made of counts, a date and the chat's id: nothing a chat wrote.
export function chatLines(found) {
  const byChat = new Map();
  for (const e of found) {
    const key = e.thread || `session:${e.session}`;
    const c = byChat.get(key) ?? { thread: e.thread, answered: 0, open: 0, last: 0 };
    if (e.state === "answered") c.answered += 1;
    else c.open += 1;
    c.last = Math.max(c.last, e.at);
    byChat.set(key, c);
  }
  return [...byChat.values()]
    .sort((a, b) => b.last - a.last)
    .map((c) => {
      const who = c.thread ? `chat ${c.thread}` : "a chat outside T3 Code";
      const counts = [c.answered ? `${c.answered} answered` : "", c.open ? `${c.open} open, no answer yet` : ""].filter(Boolean).join(", ");
      return `- ${who}: ${counts}; last ${stamp(c.last)}`;
    });
}

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

function askReason(lines) {
  const more = Math.max(0, lines.length - MAX_SHOWN);
  return [
    "Owner-answers check (the Cookbook, recipes/parallel-chats.md): other chats in this repository put questions to the owner in the last three days. This list holds no question and no answer, only where a dialog was shown and when:",
    ...lines.slice(0, MAX_SHOWN),
    more ? `(and ${more} more chats)` : null,
    "If your question may be one of theirs (the same job, Spine Change or subject), look before you ask: `t3_thread_list` shows those chats' titles, and `t3_thread_read` shows the question and the owner's own answer. Only what the owner answered there counts, never what a chat says the owner said.",
    "The same decision about the same item: do not ask again. Act on the owner's answer, and say in your message which chat it is in and when the owner gave it. Another item (another Spine Change, site, key, payment or file) is another question. A spend, a deletion, an access change, a security finding, a change customers see, a first publication, a message to other people, an uninstall and a loosened rule or check are asked each time.",
    "Still open in the other chat: do not open a second dialog. Do what does not depend on it, then look again.",
    "None of them is yours, or you cannot read them: call AskUserQuestion again, and it passes.",
  ].filter(Boolean).join("\n");
}

const questionsOf = (input) => (Array.isArray(input?.tool_input?.questions) ? input.tool_input.questions.filter((q) => isObject(q) && str(q.question).trim()) : []);

function noteFor(q, { input, env, now, repo, state }) {
  const session = str(input.session_id);
  return { id: entryId(session, q.question), at: now, state, session: sessionKey(session), thread: chatId(env.T3CODE_THREAD_ID), repo };
}

// Before a dialog: { output, append, state }. A denial tells everything not yet told.
// Outside a repository nothing is told and nothing is written.
// The board look is due before a chat's first question to the owner, and again after
// EDIT_PASS_MS, in or out of a repository; never for a subagent or a delegate child.
export function decideAsk({ input, env = {}, now, ledgerText, state = {}, repo = "", look = null }) {
  const questions = questionsOf(input);
  if (!questions.length) return { output: null, append: [], state };
  const board = !input.agent_id && !isDelegate(env) && !passed(state.askBoardAt, now, EDIT_PASS_MS) && !passed(lookedAt(look), now, EDIT_PASS_MS);
  const boardState = board ? { askBoardAt: now } : {};
  const inRepo = REPO.test(repo);
  const shown = Array.isArray(state.shown) ? state.shown : [];
  const found = inRepo ? candidates(parseLedger(ledgerText), { session: str(input.session_id), thread: chatId(env.T3CODE_THREAD_ID), repo, now, shown }) : [];
  if (found.length || board) {
    const reason = [found.length ? askReason(chatLines(found)) : null, board ? ASK_BOARD_REASON : null].filter(Boolean).join("\n\n");
    return {
      output: deny(reason),
      append: [],
      state: { ...state, ...boardState, ...(found.length ? { shown: [...shown, ...found.map(shownMark)].slice(-2000) } : {}) },
    };
  }
  if (!inRepo) return { output: null, append: [], state };
  return { output: null, append: questions.map((q) => noteFor(q, { input, env, now, repo, state: "asked" })), state };
}

// Whether a question of a dialog got an answer, as Claude Code hands the result to a
// PostToolUse hook: an object { questions, answers } keyed by the question's text, or the
// result as text. The answer itself is looked at for nothing else and is not kept.
function wasAnswered(response, text) {
  if (isObject(response) && isObject(response.answers)) {
    const a = response.answers[text];
    return Array.isArray(a) ? a.length > 0 : str(a).trim() !== "";
  }
  return typeof response === "string" && response.includes(`"${text}"="`);
}

export function recordAnswers({ input, env = {}, now, repo = "" }) {
  if (!REPO.test(repo)) return [];
  return questionsOf(input)
    .filter((q) => wasAnswered(input.tool_response, str(q.question)))
    .map((q) => noteFor(q, { input, env, now, repo, state: "answered" }));
}

// The board (recipes/parallel-chats.md): every chat's claim, on the laptop and the Spine
// server alike. Its path is this plugin's own file, so nothing a chat wrote is in the texts.
export const BOARD = fileURLToPath(new URL("../skills/cookbook/scripts/board.mjs", import.meta.url));
export const WORKTREE_ROUNDTRIP = fileURLToPath(new URL("../skills/cookbook/scripts/worktree-roundtrip.mjs", import.meta.url));
const boardLook = `3. \`node "${BOARD}" look\`: the board, where each chat on either machine claims its repository, areas and files with what, why, ETA and what it waits on; OVERLAP marks a claim that shares an area or files with yours.`;

const ASK_BOARD_REASON = [
  "Board check (the Cookbook, recipes/board.md): before this chat's first question to the owner (and again after four hours), see whether another chat already claimed this subject.",
  `\`node "${BOARD}" look\`: a chat whose claim shares this question's area (OVERLAP, or the same subject under another tag) may hold the job, a fix or the owner's answer. Read it (\`t3_thread_read\`) and act on what the owner answered there, or send it what you know (\`t3_thread_send\`), instead of asking. Post or update this chat's claim if it has none.`,
  "Then call AskUserQuestion again: it passes.",
].join("\n");

// At a chat's first message: look before investigating, claim as soon as the job is known
// (why, 5 December 2026: a chat investigated for 30 minutes and asked the owner twice about
// a fix another chat's pull request already held; the edit and launch stops came too late).
const START_NOTE = [
  `Board (the Cookbook, recipes/board.md): before investigating, run \`node "${BOARD}" look\` to see what the chats on the laptop and the Spine server claimed (repository, areas, files, what, why, ETA, waiting-on).`,
  "A chat that holds this job or area: read it and send it what you know instead of redoing its work.",
  `As soon as this chat's job and areas are known, before investigating further, post its claim: \`node "${BOARD}" claim --repo <owner/name> --area <a,b> --what <job> --why <reason> --eta <when>\` (\`--files\` once known); update it on any change, \`node "${BOARD}" done\` at close.`,
].join("\n");

const SPINE_RETURN_NOTE = [
  "Spine return (the Cookbook, recipes/spine-roundtrip.md): this T3 chat is on the laptop. Once laptop-only steps (pass-cli, agent-browser, ~/.wix, google, Proton Mail Bridge, T3 built-in browser, desktop apps) finish and remaining work can run on spine, hand the thread back to spine automatically via `t3_thread_handoff` (check `t3_environment_links` for spine `reachable`).",
  `In a worktree returning to spine, run \`node "${WORKTREE_ROUNDTRIP}" prepare-return\` first to avoid Git branch-in-use collisions, and include its \`reclaim\` command in \`continuationPrompt\`. Skip returning if spine is unreachable, the very next turn still needs laptop tools, or the job is already ready to settle here.`,
].join("\n");

// A chat's message: { output, state }. Board look once at first message; on the laptop, a
// spine-return reminder at most once per hour. Never for subagents or delegate children.
export function decidePrompt({ input, env = {}, now, state = {}, onLaptop = false, look = null }) {
  if (input?.agent_id || isDelegate(env)) return { output: null, state };
  const needBoard = typeof state.startNoteAt !== "number" && !passed(lookedAt(look), now, EDIT_PASS_MS);
  const needSpine = onLaptop === true && Boolean(str(env.T3CODE_THREAD_ID)) && !passed(state.spineReturnAt, now, SPINE_RETURN_MS);
  if (!needBoard && !needSpine) return { output: null, state };
  const note = [needBoard ? START_NOTE : null, needSpine ? SPINE_RETURN_NOTE : null].filter(Boolean).join("\n\n");
  const next = { ...state, ...(needBoard ? { startNoteAt: now } : {}), ...(needSpine ? { spineReturnAt: now } : {}) };
  return { output: { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: note } }, state: next };
}

const HANDOFF_REASON = [
  "Round-trip handoff check (the Cookbook, recipes/spine-roundtrip.md): before moving this thread with `t3_thread_handoff`:",
  "- Leaving spine for a bounded laptop step that needs no live session context: prefer `t3_thread_launch` on the laptop with an explicit handback instruction (`recipes/parallel-chats.md`) to avoid worktree round-trips.",
  "- Moving this thread spine -> laptop: commit WIP if safe so spine's worktree stays clean, and include spine's `environmentId`, current branch, worktree path (`t3_worktree_status`), and an explicit return-to-spine instruction in `continuationPrompt`.",
  `- Returning laptop -> spine in a worktree (or any repeat handoff to a machine that may still hold this branch): run \`node "${WORKTREE_ROUNDTRIP}" prepare-return\` first so Git does not reject \`branch already used by worktree\`, and include its printed \`reclaim\` command in \`continuationPrompt\`.`,
  "Then call `t3_thread_handoff` again: it passes for ten minutes.",
].join("\n");

// Before t3_thread_handoff: { output, state }. Stopped once per LAUNCH_PASS_MS so round-trips
// prepare a collision-free branch and carry return/reclaim instructions.
export function decideHandoff({ input, env = {}, now, state = {} }) {
  if (input?.agent_id || isDelegate(env) || passed(state.handoffCheckedAt, now, LAUNCH_PASS_MS)) return { output: null, state };
  return { output: deny(HANDOFF_REASON), state: { ...state, handoffCheckedAt: now } };
}

const LAUNCH_REASON = [
  "Parallel-chats check (the Cookbook, recipes/parallel-chats.md): before a new chat starts, see whether a chat or Spine Change already has this job.",
  "1. `t3_thread_list` with `allProjects: true`, `settled: false` and `includeSubagents: false`: read the titles and links. A list narrowed by `titleContains` or cut by `limit` helps you search, but only the whole list counts as this step.",
  "2. Check active Spine Changes (`spine.nofix.dev` / board claims) in the job's repository.",
  boardLook,
  "If one has the job, start no second chat: send that chat what you know with `t3_thread_send`. If one only edits the same files or areas, name it in the new chat's brief and say which stay out.",
  "Then call this tool again: it passes for ten minutes.",
].join("\n");

// The shared board stamp (skills/cookbook/scripts/lib/look-stamp.mjs): `board.mjs look` and
// `claim` write when this session last read the board, and per repository when it claimed
// there. A gate takes it in place of asking for that same look again, inside the gate's own
// window; no stamp, or an old or future-dated one, and the gate asks as before.
const lookedAt = (look) => (isObject(look) && typeof look.at === "number" ? look.at : null);
const claimedAt = (look, repo) => (isObject(look) && isObject(look.repos) && Object.hasOwn(look.repos, repo) && typeof look.repos[repo] === "number" ? look.repos[repo] : null);
// The launch and edit stops also ask for step 1, the thread list across every project and only
// open chats: a PostToolUse note of such a `t3_thread_list` call (state.threadListAt) is that
// step taken. A list narrowed by title or cut by a limit is not the whole list, and a subagent's
// list is not the chat's own look. Step 2 (Spine Changes) is read on the board. Without both,
// the stop asks as before.
export const listedAll = (toolInput) =>
  isObject(toolInput) && toolInput.allProjects === true && toolInput.settled === false && !str(toolInput.titleContains).trim() && toolInput.limit === undefined;

// A delegate child works for the chat that started it, which took the look.
const isDelegate = (env) => str(env.T3CODE_THREAD_ID).startsWith("thread:delegated-task:");

// Two fixed texts: nothing of the call, the file or the branch's name is in either.
const editReason = (onDefault) => [
  "Parallel-chats check (the Cookbook, recipes/parallel-chats.md): before this chat's first change in this repository, see whether a chat or Spine Change already has the job or the files.",
  "1. `t3_thread_list` with `allProjects: true`, `settled: false` and `includeSubagents: false`: read the titles and links.",
  "2. Check active Spine Changes (`spine.nofix.dev` / board claims) in this repository.",
  boardLook,
  "One has the job: change nothing here. Send that chat what you know with `t3_thread_send`, and say in your message which chat has it. One only changes the same files or areas: build on its branch, wait for its landing or keep to other files, and say which.",
  `4. None has it: post this chat's claim before the change, \`node "${BOARD}" claim --repo <owner/name> --area <a,b> --files <paths> --what <job> --why <reason> --eta <when> [--waiting <on whom>]\`; run it again when any of that changes, and \`node "${BOARD}" done\` when the job closes.`,
  onDefault ? "This checkout is on the default branch, which every chat without a worktree shares: move to a worktree or a branch of your own before the change." : null,
  "Then repeat the call: it passes for four hours in this repository.",
].filter(Boolean).join("\n");

// Before a chat changes a file of a repository: { output, state }. One look per repository,
// taken again after EDIT_PASS_MS. A subagent and a delegate child are left alone.
// A claim in this repository through `board.mjs claim` is this look and its step 4 taken.
export function decideEdit({ input, env = {}, now, state = {}, repo = "", onDefault = false, look = null }) {
  if (input?.agent_id || isDelegate(env) || !REPO.test(repo)) return { output: null, state };
  const looks = isObject(state.editLooks) ? state.editLooks : {};
  const last = Object.hasOwn(looks, repo) && typeof looks[repo] === "number" ? looks[repo] : null;
  if (last !== null && now - last >= 0 && now - last < EDIT_PASS_MS) return { output: null, state };
  if (onDefault !== true && passed(claimedAt(look, repo), now, EDIT_PASS_MS) && passed(state.threadListAt, now, EDIT_PASS_MS)) return { output: null, state };
  return { output: deny(editReason(onDefault === true)), state: { ...state, editLooks: { ...looks, [repo]: now } } };
}

// A launch that names no environment starts its chat on this laptop. create_threads starts
// every thread here unless each names one.
export function launchesHere(input) {
  const ti = isObject(input?.tool_input) ? input.tool_input : {};
  if (Array.isArray(ti.threads)) return ti.threads.some((t) => !str(t?.target?.environmentId));
  return !str(ti.environmentId);
}

// The laptop-load note (recipes/sandboxes-boat-chat.md). `reasons` come from
// laptop-load-lib.mjs: fixed phrases holding numbers only.
export const boatReason = (reasons) => [
  `Laptop load (the Cookbook, recipes/sandboxes-boat-chat.md): ${reasons.join("; ")}.`,
  "A new chat that fits boat starts there now, before this laptop throttles: long, self-contained work in one of our own repositories that needs nothing of this laptop (no key store, display, desktop apps, local-only MCP servers or the owner's sign-ins).",
  "Bring it up with `node <the cookbook skill's folder>/scripts/boat-chat.mjs up <repository path>` and launch with the `environmentId` it prints. A chat that does not fit starts here.",
].join("\n");

const passed = (at, now, ms) => typeof at === "number" && now - at >= 0 && now - at < ms;

// Before a chat starts a new chat: { output, state }. `load` is a laptop-load-lib reading,
// taken only for a launch that starts here.
export function decideLaunch({ input, env = {}, now, state = {}, load = null, look = null }) {
  if (isDelegate(env)) return { output: null, state };
  const due = !passed(state.launchCheckedAt, now, LAUNCH_PASS_MS) && !(passed(lookedAt(look), now, LAUNCH_PASS_MS) && passed(state.threadListAt, now, LAUNCH_PASS_MS));
  const boat = load?.near === true && Array.isArray(load.reasons) && launchesHere(input) && !passed(state.boatToldAt, now, LAUNCH_PASS_MS);
  if (!due && !boat) return { output: null, state };
  const reason = [due ? LAUNCH_REASON : null, boat ? boatReason(load.reasons) : null].filter(Boolean).join("\n\n");
  const next = { ...state, ...(due ? { launchCheckedAt: now } : {}), ...(boat ? { boatToldAt: now } : {}) };
  return { output: deny(reason), state: next };
}

// Before a chat settles itself: the owner's answers to this chat's dialogs must stand in the
// owning repository, in words, before the chat closes. One fixed text with a count and a date;
// told once per answer, so the second settle passes (the chat may have handed the text to
// another chat's pull request, which this hook cannot see).
const settleReason = (count, last) => [
  `Decision-record check (the Cookbook, recipes/decision-records.md): the owner answered ${count} of this chat's question dialogs in a repository (last ${stamp(last)}). Before this chat settles, each answer stands in that repository's handoff in full words: the question as asked, the owner's own answer, the date, and this chat's id and title. An artifact, a chat or Claude's memory is never the only record: Gemini and Codex chats never open artifacts and cannot rely on Claude's memory.`,
  "- This chat has a Spine Change: the entry is in it (a `handoff/YYYY-MM-DD-*.md` file, or the repository's `HANDOFF.md`).",
  "- No Spine Change of its own (a sandbox-only trial, research, an investigation): send the full entry text to the chat of an active Spine Change on the same subject (`t3_thread_send`) and see it land in that branch, or put it in the brief of the follow-up job for its first Spine Change; neither exists: land a Spine Change (`spine bridge submit --wait` + `spine-mirror/main`) that holds the entry.",
  "Then call t3_thread_organize again: it passes.",
].join("\n");

const ownSettle = (input, env) => {
  const ti = isObject(input?.tool_input) ? input.tool_input : {};
  if (ti.action !== "settle") return false;
  const target = str(ti.threadId);
  return !target || target === str(env.T3CODE_THREAD_ID);
};

// Before t3_thread_organize: { output, state }. Only a chat settling itself is looked at; a
// subagent and a delegate child are left alone (their chat records).
export function decideSettle({ input, env = {}, now, ledgerText, state = {} }) {
  if (input?.agent_id || isDelegate(env) || !ownSettle(input, env)) return { output: null, state };
  const mine = sessionKey(str(input.session_id));
  const thread = chatId(env.T3CODE_THREAD_ID);
  const told = Array.isArray(state.settleTold) ? state.settleTold : [];
  const fresh = parseLedger(ledgerText)
    .filter((e) => e.state === "answered" && (e.session === mine || (thread && e.thread === thread)))
    .filter((e) => e.at <= now + CLOCK_SLACK_MS && now - e.at <= WINDOW_MS && !told.includes(shownMark(e)));
  if (!fresh.length) return { output: null, state };
  const last = Math.max(...fresh.map((e) => e.at));
  return { output: deny(settleReason(fresh.length, last)), state: { ...state, settleTold: [...told, ...fresh.map(shownMark)].slice(-500) } };
}

// One hook call. It never stops a tool for a failure of its own: an error is logged as a
// fixed code and the call goes ahead. It prints a denial or nothing, never an allowance.
export function run({ input, env = {}, now = Date.now(), io }) {
  try {
    const event = str(input?.hook_event_name), tool = str(input?.tool_name), session = str(input?.session_id);
    if (!session) return null;
    // Reading the list, deciding and writing are one turn at the list: two chats that ask in
    // the same moment then see each other's dialog.
    const turn = (fn) => (typeof io.locked === "function" ? io.locked(fn) : fn());
    const look = () => (typeof io.readLook === "function" ? io.readLook(session) : null);
    if (event === "UserPromptSubmit") {
      const onLaptop = typeof io.onLaptop === "function" ? io.onLaptop() === true : false;
      const r = decidePrompt({ input, env, now, state: io.readState(session), onLaptop, look: look() });
      if (r.output) io.writeState(session, r.state);
      return r.output;
    }
    if (tool === ASK && event === "PreToolUse") {
      const repo = io.repo(str(input.cwd));
      return turn(() => {
        const r = decideAsk({ input, env, now, ledgerText: io.readLedger(), state: io.readState(session), repo, look: look() });
        if (r.append.length) io.append(r.append);
        if (r.output) io.writeState(session, r.state);
        return r.output;
      });
    }
    if (tool === ASK && event === "PostToolUse") {
      const notes = recordAnswers({ input, env, now, repo: io.repo(str(input.cwd)) });
      if (notes.length) turn(() => io.append(notes));
      return null;
    }
    if (THREAD_LIST.test(tool) && event === "PostToolUse") {
      if (!input.agent_id && !isDelegate(env) && listedAll(input.tool_input)) io.writeState(session, { ...io.readState(session), threadListAt: now });
      return null;
    }
    if (LAUNCH.test(tool) && event === "PreToolUse") {
      const load = launchesHere(input) && typeof io.laptopLoad === "function" ? io.laptopLoad() : null;
      const r = decideLaunch({ input, env, now, state: io.readState(session), load, look: look() });
      if (r.output) io.writeState(session, r.state);
      return r.output;
    }
    if (ORGANIZE.test(tool) && event === "PreToolUse") {
      const r = decideSettle({ input, env, now, ledgerText: io.readLedger(), state: io.readState(session) });
      if (r.output) io.writeState(session, r.state);
      return r.output;
    }
    if (HANDOFF.test(tool) && event === "PreToolUse") {
      const r = decideHandoff({ input, env, now, state: io.readState(session) });
      if (r.output) io.writeState(session, r.state);
      return r.output;
    }
    if (EDIT.test(tool) && event === "PreToolUse") {
      const file = str(input.tool_input?.file_path) || str(input.tool_input?.notebook_path);
      if (!file || input.agent_id || isDelegate(env)) return null;
      // The repository is the edited file's own, wherever the chat's folder is.
      const where = io.checkout(str(input.cwd), file);
      const r = decideEdit({ input, env, now, state: io.readState(session), repo: str(where?.repo), onDefault: where?.onDefault === true, look: look() });
      if (r.output) io.writeState(session, r.state);
      return r.output;
    }
    return null;
  } catch (e) {
    try {
      io.log({ at: new Date(now).toISOString(), error: /^[A-Z_]{1,40}$/.test(str(e?.code)) ? e.code : "failed" });
    } catch {
      // nowhere to write: still let the call go ahead
    }
    return null;
  }
}
