// The freshness gate's decisions (recipes/freshness.md): one gate for Claude Code, Codex and
// Gemini (Antigravity). Each provider's hook hands its own shape of input to normalize(); decide()
// answers in one shape; render() writes it back the way that provider reads a denial or a note.
//
// Why (owner, 17 December 2026): a chat arrived on a branch 6 commits behind what landed, with a
// Cookbook 2 landings old loaded, and worked until the owner asked "are you up to date?".
//
// A chat is told at its first message what its branch and its Cookbook are behind and what
// changed lately; its first change in a repository (a file edit, `git commit`, a Spine submit) is
// refused while the branch is behind. A failure of the gate itself never stops a call.
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";

export const PASS_MS = 4 * 3_600_000; // a repository found up to date is not checked again this long
export const PROMPT_MS = 30 * 60_000; // at the owner's messages a chat looks again this often
export const RETRY_MS = 10 * 60_000; // a check that could not be taken is not repeated before this
export const START_BUDGET_MS = 7_000; // a message's check: its hook has ten seconds in all
export const TOOL_BUDGET_MS = 45_000; // a change's check: its hook has sixty
export const PROVIDERS = Object.freeze(["claude", "codex", "gemini"]);

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (at, now, ms) => typeof at === "number" && now - at >= 0 && now - at < ms;

// The files a Codex apply_patch call changes: its patch names each one on a line of its own.
export function patchFiles(patch) {
  const out = [];
  for (const line of str(patch).split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line) ?? /^\*\*\* Move to: (.+)$/.exec(line);
    if (m) out.push(m[1].trim());
  }
  return out;
}

// A command's words, each of ; & | ( ) a word of its own and a quoted part kept inside its word.
// Read word by word, in one pass: a single pattern for "git, any options, commit" can be made to
// take exponential time by a crafted command. The three kinds of piece start with different
// characters, so a word can be read in one way only.
const WORDS = /(?:[^\s;&|()"']|"[^"]*"|'[^']*')+|[;&|()]/g;
const GIT_PATH = /[\\/]git(?:\.exe)?$/;
// git's own options whose value is the next word when written without "=".
const VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env"]);
const quoted = (w) => (w.length >= 2 && (w[0] === '"' || w[0] === "'") && w.at(-1) === w[0] && !w.slice(1, -1).includes(w[0]) ? w.slice(1, -1) : null);
const bare = (w) => str(w).replace(/^(["'])([^"']*)\1$/, "$2").replace(/["']/g, "");
// The checkout a --git-dir names: the folder its ".git" is in.
const besideGit = (d) => (basename(d) === ".git" ? dirname(d) : d);

// git's environment variables that say which repository a command works in.
const GIT_ENV = /^(GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR)=(.*)$/s;
const SEPARATOR = /^[;&|()]$/;
const UNREADABLE = /[$`]/;

// One pass over a command: does it commit, and where? out.dirs: the folder of each commit, read
// from that commit's own git options (-C, --git-dir, --work-tree), from git's environment
// (GIT_DIR=..., GIT_WORK_TREE=...) and from every cd and --repo-dir. out.here: a commit names no
// folder of its own and no cd or git environment stands before it, so it lands in the folder
// the command is run from. Another git command's folder (git -C /a status) says nothing about
// where a later commit goes and is not taken. A quoted word is read as a command of its own
// (bash -c "cd /r && git commit"), three levels deep at most; a cd inside it, or inside ( ),
// ends with it.
function scan(command, depth, out, moved = false) {
  const words = str(command).match(WORDS) ?? [];
  let here = moved; // a cd or an exported git variable stands before this word
  let env = false; // a git variable is written in front of the command this word is in
  const outer = [];
  // Where each "(" closes, found once, and a ceiling on the walks below: a crafted command must
  // cost no more than its length. Past the ceiling the command is taken as a commit in a folder
  // that cannot be read, which is the careful side.
  const closes = new Map();
  const opened = [];
  for (let k = 0; k < words.length; k += 1) {
    if (words[k] === "(") opened.push(k);
    else if (words[k] === ")" && opened.length) closes.set(opened.pop(), k);
  }
  let steps = words.length * 4 + 64;
  for (let i = 0; i < words.length; i += 1) {
    // A quoted word with a space in it is a command of its own; one without is a plain word
    // in quotes ("/usr/bin/git" commit).
    const inner = quoted(words[i]);
    if (inner !== null && /\s/.test(inner)) {
      if (depth < 3) scan(inner, depth + 1, out, here || env);
      continue;
    }
    const w = inner ?? words[i];
    if (SEPARATOR.test(w)) {
      env = false;
      if (w === "(") outer.push(here);
      else if (w === ")" && outer.length) here = outer.pop();
      continue;
    }
    if (w === "cd" || w === "pushd" || w === "--repo-dir") {
      if (i + 1 < words.length) out.dirs.push(bare(words[i + 1]));
      if (w !== "--repo-dir") here = true;
      continue;
    }
    if (w.startsWith("--repo-dir=")) {
      out.dirs.push(bare(w.slice("--repo-dir=".length)));
      continue;
    }
    const set = GIT_ENV.exec(w);
    if (set) {
      out.dirs.push(set[1] === "GIT_WORK_TREE" ? bare(set[2]) : besideGit(bare(set[2])));
      if (i > 0 && words[i - 1] === "export") here = true;
      else env = true;
      continue;
    }
    if (w !== "git" && !GIT_PATH.test(w)) continue;
    const own = [];
    // blind: a part of this git command cannot be read (a variable, a command's output). An
    // unquoted $(...) is split into words of its own, so past it an option's value cannot be told
    // from the subcommand: the walk goes on to the command's end looking for "commit", and a
    // commit found that way has a folder that cannot be read.
    let blind = false;
    let j = i + 1;
    while (j < words.length) {
      const o = words[j];
      if ((steps -= 1) < 0) {
        out.commit = true;
        out.dirs.push("$");
        return out;
      }
      if (o === "(") {
        blind = true;
        // A bracket that never closes is stepped over alone: what follows is still looked at.
        j = closes.has(j) ? closes.get(j) + 1 : j + 1;
        continue;
      }
      if (SEPARATOR.test(o)) break;
      if (UNREADABLE.test(o)) blind = true;
      if (o === "-C" || o === "--work-tree" || o === "--git-dir") {
        if (j + 1 < words.length && !SEPARATOR.test(words[j + 1])) {
          own.push(o === "--git-dir" ? besideGit(bare(words[j + 1])) : bare(words[j + 1]));
          if (UNREADABLE.test(words[j + 1])) blind = true;
          j += 2;
        } else j += 1;
      } else if (o.startsWith("--git-dir=")) {
        own.push(besideGit(bare(o.slice("--git-dir=".length))));
        j += 1;
      } else if (o.startsWith("--work-tree=")) {
        own.push(bare(o.slice("--work-tree=".length)));
        j += 1;
      } else if (VALUE_OPTIONS.has(o)) j += j + 1 < words.length && !SEPARATOR.test(words[j + 1]) ? 2 : 1;
      else if (o.startsWith("-")) j += 1;
      else if (blind && bare(o) !== "commit") j += 1;
      else break;
    }
    if (j < words.length && bare(words[j]) === "commit") {
      out.commit = true;
      out.dirs.push(...own, ...(blind ? ["$"] : []));
      if (!own.length && !blind && !here && !env) out.here = true;
    }
  }
  return out;
}

export const commits = (command) => scan(command, 0, { commit: false, here: false, dirs: [] }).commit;
const SUBMIT = /spine(?:\.mjs)?["']?\s+bridge\s+submit(?:\s|$)/;
const HOME_START = /^(?:~|\$HOME|\$\{HOME\})(?=$|\/)/;

// A shell command that commits or submits: { submit, dirs, guessed, base } with the folders it
// names, and the folder it is run from (`base`) whenever a commit or the submit lands there or
// names none. null for any other command. "~" and $HOME at a folder's start are the hook's
// user's home. A folder that cannot be read from the text (another variable, a command's output)
// sets `guessed`: `base` is measured in its place, and decide() refuses the call when `base` is
// not one of our repositories, because nothing could then be measured.
export function shellTargets(command, cwd, home = homedir()) {
  const c = str(command);
  const found = scan(c, 0, { commit: false, here: false, dirs: [] });
  const submit = SUBMIT.test(c);
  if (!found.commit && !submit) return null;
  const named = found.dirs.filter(Boolean).map((d) => d.replace(HOME_START, () => home));
  const plain = named.filter((d) => !/[$`~*?]/.test(d));
  const base = str(cwd);
  const guessed = plain.length < named.length;
  const read = plain.map((d) => (isAbsolute(d) ? d : resolve(base || "/", d)));
  const dirs = read.length && !guessed && !found.here ? read : [...read, base];
  return { submit, dirs: dirs.filter(Boolean), guessed, base };
}

// One hook call in one shape: { kind: "start" | "tool" | "", session, cwd, sub, paths, submit, guessed, base }.
// `paths`: the files or folders the call would change; `sub`: a subagent of the chat; `guessed`:
// the command named no folder that could be read, so `paths` is the chat's own folder.
export function normalize(input, provider) {
  const none = { kind: "", session: "", cwd: "", sub: false, paths: [], submit: false, guessed: false, base: "" };
  if (!isObject(input)) return none;
  if (provider === "gemini") {
    const root = str(input.rootConversationId);
    const own = str(input.conversationId);
    const cwd = str(input.cwd) || str(Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : "");
    const base = { ...none, session: root || own, cwd, sub: Boolean(root) && root !== own };
    const event = str(input.hookEventName);
    if (event === "SessionStart" || event === "PreInvocation") return { ...base, kind: "start" };
    if (event !== "PreToolUse" || !isObject(input.toolCall)) return base;
    const name = str(input.toolCall.name);
    const args = isObject(input.toolCall.args) ? input.toolCall.args : {};
    if (name === "write_file" || name === "edit_file") return { ...base, kind: "tool", paths: [str(args.Path)].filter(Boolean).map((p) => (isAbsolute(p) ? p : resolve(cwd || "/", p))) };
    if (name === "run_command") {
      const t = shellTargets(str(args.CommandLine), str(args.Cwd) || cwd);
      return t ? { ...base, kind: "tool", paths: t.dirs, submit: t.submit, guessed: t.guessed, base: t.base } : base;
    }
    return base;
  }
  const cwd = str(input.cwd);
  const base = { ...none, session: str(input.session_id), cwd, sub: Boolean(input.agent_id) };
  const event = str(input.hook_event_name);
  if (event === "UserPromptSubmit" || event === "SessionStart") return { ...base, kind: "start" };
  if (event !== "PreToolUse") return base;
  const tool = str(input.tool_name);
  const ti = isObject(input.tool_input) ? input.tool_input : {};
  const abs = (p) => (isAbsolute(p) ? p : resolve(cwd || "/", p));
  if (/^(Edit|Write|NotebookEdit)$/.test(tool) && (str(ti.file_path) || str(ti.notebook_path))) return { ...base, kind: "tool", paths: [abs(str(ti.file_path) || str(ti.notebook_path))] };
  if (tool === "apply_patch" || (/^(Edit|Write)$/.test(tool) && str(ti.command))) {
    const files = patchFiles(str(ti.command)).map(abs);
    return files.length ? { ...base, kind: "tool", paths: files } : base;
  }
  if (/^(Bash|PowerShell|exec_command|shell)$/.test(tool)) {
    const t = shellTargets(str(ti.command), cwd);
    return t ? { ...base, kind: "tool", paths: t.dirs, submit: t.submit, guessed: t.guessed, base: t.base } : base;
  }
  return base;
}

const AGAIN_BEHIND = "Then repeat the call: it passes once the branch holds what landed.";
const GUESSED = "The command names its folder in a way that cannot be read from its text (a variable, a command's output), so the chat's own folder was measured. If the commit is for another checkout, name it plainly: `git -C <absolute folder> commit ...`.";
const BLIND = "Freshness check (the Cookbook, recipes/freshness.md): this command commits or submits in a folder that cannot be read from its text (a variable, a command's output), and the folder it is run from is not one of our repositories, so nothing could be measured. Name the folder plainly and repeat the call: `git -C <absolute folder> commit ...`, or `--repo-dir <absolute folder>` for a submit.";
const AGAIN_ONCE = "This stops once so that you read it: repeat the call and it passes for four hours in this repository.";

// One call: { deny, context, state }. `locate(path)` names the repository a path is in ({ name }
// or null) from files alone; `check(path, { catchUp, kind })` is freshness.mjs's whole check. At most
// one of deny and context is text; both "" lets the call go ahead in silence.
export async function decide({ norm, now, state = {}, locate, check, delegate = false }) {
  const quiet = { deny: "", context: "", state };
  if (!norm.kind || !norm.session) return quiet;
  // A subagent or a delegate child works for a chat that was told: it gets no note and no stop
  // to read. A branch behind what landed is refused all the same, whoever makes the change.
  const child = norm.sub || delegate;
  const reposOf = (st) => (isObject(st.repos) ? st.repos : {});
  const seenOf = (st, name) => (Object.hasOwn(reposOf(st), name) && isObject(reposOf(st)[name]) ? reposOf(st)[name] : {});
  const dirty = (r) => r.verdict === "behind" || r.verdict === "merging" || r.verdict === "unknown" || r.cookbookStale === true;
  // A repository's note after a check: told (once), checked, and found up to date or not known.
  // `hold`: a check that could not be taken is not retried for RETRY_MS. Only a change holds: a
  // message has ten seconds for its check, a change has longer and may succeed where it did not.
  const mark = (st, name, r, first, hold, top = "") => {
    const seen = seenOf(st, name);
    const told = first ? now : seen.toldAt;
    const note = { ...(typeof told === "number" ? { toldAt: told } : {}), ...(top ? { top } : {}), checkedAt: now, ...(r.verdict === "current" ? { okAt: now } : {}), ...(hold && r.verdict === "unknown" ? { unknownAt: now } : {}) };
    return { ...st, cookbookAt: now, repos: { ...reposOf(st), [name]: note } };
  };

  if (norm.kind === "start") {
    if (child) return quiet;
    const at = locate(norm.cwd);
    if (!at) {
      // Outside our repositories only the Cookbook's own age is told, once.
      if (typeof state.cookbookAt === "number") return quiet;
      const r = await check(norm.cwd, { catchUp: false, kind: "start" });
      return { deny: "", context: r.cookbookStale === true ? r.text : "", state: { ...state, cookbookAt: now } };
    }
    const seen = seenOf(state, at.name);
    const first = typeof seen.toldAt !== "number";
    if (!first && within(seen.checkedAt, now, PROMPT_MS)) return quiet;
    const r = await check(norm.cwd, { catchUp: first, kind: "start" });
    return { deny: "", context: first || dirty(r) ? r.text : "", state: mark(state, at.name, r, first, false) };
  }

  // A commit or submit whose folder cannot be read, run from outside our repositories: nothing
  // can be measured, and letting it through unmeasured would be a way around the gate.
  if (norm.guessed && !locate(norm.base)) return { deny: BLIND, context: "", state };
  let next = state;
  let note = "";
  const done = new Set();
  for (const path of norm.paths) {
    const at = locate(path);
    // Two checkouts of one repository (a worktree beside the main one) are two folders: each is
    // measured, and "up to date" noted for one is not a pass for the other.
    const top = str(at?.top);
    const key = top || at?.name;
    if (!at || done.has(key)) continue;
    done.add(key);
    const seen = seenOf(next, at.name);
    const sameFolder = !top || !str(seen.top) || seen.top === top;
    // A submit is always checked: it is the last moment a stale branch can be caught here.
    if (!norm.submit && sameFolder && (within(seen.okAt, now, PASS_MS) || within(seen.unknownAt, now, RETRY_MS))) continue;
    const first = !child && typeof seen.toldAt !== "number";
    const cookbookTold = child || within(next.cookbookAt, now, PASS_MS);
    const r = await check(path, { catchUp: first, kind: "tool" });
    next = mark(next, at.name, r, first, true, top);
    if (r.verdict === "behind") return { deny: `${r.text}\n${norm.guessed ? `${GUESSED}\n` : ""}${AGAIN_BEHIND}`, context: "", state: next };
    // A merge of what landed, stopped on a conflict: the edits that resolve it and the commit that
    // ends it go ahead (refusing them would leave no way to do what the gate asks). Nothing is
    // noted as up to date, so every call measures again until the merge commit is made, and a
    // submit is refused like any other from a branch that is behind.
    if (r.verdict === "merging") {
      if (norm.submit) return { deny: `${r.text}\n${norm.guessed ? `${GUESSED}\n` : ""}${AGAIN_BEHIND}`, context: "", state: next };
      if (first && !note) note = r.text;
      continue;
    }
    if (r.verdict === "current" && first) return { deny: `${r.text}\n${AGAIN_ONCE}`, context: "", state: next };
    // A note never ends the loop: a later folder of the same call may be behind and refuse it.
    if (!child && !note && (r.verdict === "unknown" || (r.cookbookStale === true && !cookbookTold))) note = r.text;
  }
  return { deny: "", context: note, state: next };
}

// What a provider's hook prints for a decision, or null for nothing.
export function render(provider, event, { deny, context }) {
  if (provider === "gemini") {
    if (deny) return { decision: "deny", reason: deny };
    // Antigravity takes added text at a session's start only; a tool call that goes ahead says nothing.
    if (context && (event === "SessionStart" || event === "PreInvocation")) return { injectSteps: [{ systemMessage: { systemMessage: context } }] };
    return null;
  }
  if (deny) {
    const out = { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: deny };
    // Claude Code shows one hook's reason when two deny one call, but passes every hook's added
    // context on (recipes/learning-loop.md). Codex takes a denial without it.
    return { hookSpecificOutput: provider === "claude" ? { ...out, additionalContext: deny } : out };
  }
  if (context && ["UserPromptSubmit", "SessionStart", "PreToolUse"].includes(event)) return { hookSpecificOutput: { hookEventName: event, additionalContext: context } };
  return null;
}
