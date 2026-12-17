// The freshness gate's decisions (recipes/freshness.md): one gate for Claude Code, Codex and
// Gemini (Antigravity). Each provider's hook hands its own shape of input to normalize(); decide()
// answers in one shape; render() writes it back the way that provider reads a denial or a note.
//
// Why (owner, 17 December 2026): a chat arrived on a branch 6 commits behind what landed, with a
// Cookbook 2 landings old loaded, and worked until the owner asked "are you up to date?".
//
// A chat is told at its first message what its branch and its Cookbook are behind and what
// changed lately; its first change in a repository (a file edit, `git commit`, a Spine submit) is
// refused while the branch is behind. Every commit is also checked inside git itself
// (freshness-commit.mjs, a prepare-commit-msg hook in our clones). A failure of the gate itself
// never stops a call.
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

// A command's words, read the way a shell splits them: each of ; & | ( ) and a line's end is a
// word of its own, a quoted part stays inside its word (in double quotes a backslash keeps the
// next character, so \" does not end the part), and outside quotes a backslash glues the next
// character to the word (an escaped space). A backslash at a line's end joins the two lines and
// is taken out before the words are read.
// Read word by word, in one pass: a single pattern for "git, any options, commit" can be made to
// take exponential time by a crafted command. Every kind of piece starts with a different
// character, so a word can be read in one way only.
const WORDS = /(?:[^\s;&|()"'\\]|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*')+|[;&|()\n]/g;
// Only a backslash that is not itself escaped joins lines: two backslashes at a line's end are a
// backslash, and the line ends there.
const JOINED_LINES = /(?<!\\)((?:\\\\)*)\\\r?\n/g;
const DOUBLE_QUOTED = /^"(?:[^"\\]|\\[\s\S])*"$/;
const GIT_PATH = /[\\/]git(?:\.exe)?$/;
const ENV_PATH = /[\\/]env$/;
// git's own options whose value is the next word when written without "=".
const VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env", "--attr-source"]);
// What one pair of quotes around a whole word holds, else null.
const quoted = (w) => {
  if (w.length < 2) return null;
  if (w[0] === "'") return w.at(-1) === "'" && !w.slice(1, -1).includes("'") ? w.slice(1, -1) : null;
  return DOUBLE_QUOTED.test(w) ? w.slice(1, -1).replace(/\\([\s\S])/g, "$1") : null;
};
const bare = (w) =>
  str(w)
    .replace(/^(["'])([^"']*)\1$/, "$2")
    .replace(/\\([\s\S])/g, "$1")
    .replace(/["']/g, "");
// A folder as written in a word: what it stands for when the text holds that plainly (no quotes,
// one pair of quotes around the whole word, or spaces escaped one by one), else "$" for a folder
// that cannot be read. Quotes are never dropped from inside a word: "/r/Bob's repo" is not
// "/r/Bobs repo". An empty word ("") is the folder the command is in.
const folder = (w) => {
  const q = quoted(w);
  const t = q ?? (/["'`]/.test(str(w)) ? null : str(w).replace(/\\ /g, " "));
  return t === null || t.includes("\\") ? "$" : t === "" ? "." : t;
};
// The checkout a --git-dir names: the folder its ".git" is in.
const besideGit = (d) => (basename(d) === ".git" ? dirname(d) : d);

// git's environment variables that say which repository a command works in.
const GIT_ENV = /^(GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR)=(.*)$/s;
const GIT_ENV_NAME = /GIT_(?:DIR|WORK_TREE|COMMON_DIR)/;
const SEPARATOR = /^[;&|()\n]$/;
// The word before a command's first word: a separator, a keyword, a prefix command, an assignment.
const STARTS_COMMAND = /^(?:[;&|()\n{!]|if|while|until|then|do|else|elif|time|command|builtin|exec|[A-Za-z_][A-Za-z0-9_]*=.*)$/s;
// A redirection: glued to its file (2>/dev/null), or the sign alone with the file as the next word.
const REDIRECT = /^\d*[<>]/;
const REDIRECT_ALONE = /^\d*[<>]+[&|]?$/;
// 2>&1, >&2 and &>file hold an "&" that ends no command: it is taken out before the words are
// read, so the redirection stays one word (2>1, >2, >file) and a git command goes on behind it.
const REDIRECT_AMP = /(\d*[<>])&/g;
const AMP_REDIRECT = /(^|\s)&(?=>)/g;
// Is the word at i the first word of a command? Redirections written before it are stepped over
// (2>/dev/null source env.sh).
const startsCommand = (words, i) => {
  let p = i - 1;
  while (p >= 0) {
    // 2>&1 is read as three words: "2>", "&", "1".
    if (p >= 2 && /^(?:\d+|-)$/.test(words[p]) && words[p - 1] === "&" && /^\d*[<>]+$/.test(words[p - 2])) p -= 3;
    else if (p >= 1 && REDIRECT_ALONE.test(words[p - 1])) p -= 2;
    else if (REDIRECT.test(words[p])) p -= 1;
    else break;
  }
  return p < 0 || STARTS_COMMAND.test(words[p]);
};
// Past three levels of quotes a text is no longer read: one that may commit or submit counts as
// a commit in a folder that cannot be read.
const DEEP = /\b(?:commit|submit)\b/;
const UNREADABLE = /[$`]/;
// A folder that can be read from the text: letters, digits and the plain signs a path is written
// with. Anything else (a variable, a command's output, a pattern: * ? [ ] { } ~) may stand for
// another folder once the shell has had it, so the folder then counts as one that cannot be read.
const READABLE = /^[\p{L}\p{N}_.\/@+,:=% -]+$/u;
const HOME_START = /^(?:~|\$HOME|\$\{HOME\})(?=$|\/)/;
// A folder that needs nothing else to be known: readable, and written from the root. Not "~":
// what that stands for is the shell's HOME at that moment (HOME=/x; git -C ~ commit).
const exact = (d) => d.startsWith("/") && READABLE.test(d);
const SPINE_PATH = /(?:^|[\\/])spine(?:\.mjs)?$/;
const ENV_PLAIN = new Set(["-i", "--ignore-environment", "-0", "--null", "-v", "--debug", "--"]);
const MAX_FOLDERS = 48; // folders one command may name before it counts as unreadable

// One pass over a command: does it commit or submit, and which folders does it name?
//
// The text is used to ADD folders to measure. The folder the command is run from is left out in
// one case only, which needs no reading of the shell at all: every commit is written
// `git -C <folder> … commit` and every submit has `--repo-dir <folder>` in its own command, the
// folder plain and written from the root ("/…"). Anything else sets out.here: a commit in "the folder the
// shell is in", a relative -C, --git-dir, GIT_DIR=, a folder in quotes within quotes, a part that
// cannot be read. (17 December 2026: six reviews and audits in a row found another way to make a
// cleverer rule name the wrong folder: cd and popd, git's environment, env's options, quotes
// inside a word, a GIT_DIR= in front of a command in backticks.)
//
// out.dirs: { d, root } in the order written; root: later relative folders may start from it
// (cd, pushd, env -C, git -C). out.submits: the submits found word by word.
// A quoted word with a space in it is read as a command of its own (bash -c "cd /r && git
// commit"), three levels deep; deeper, a "commit" or "submit" in it counts as a commit in a
// folder that cannot be read. What such a word names counts only when it commits or submits
// itself, or stands after eval: a commit message that mentions a folder names none.
function scan(command, depth, out) {
  // A backtick is set apart as a word of its own, so a command inside backticks starts with its
  // own first word (`git commit`), and a folder given in backticks is one that cannot be read.
  const words = str(command).replace(JOINED_LINES, "$1").replace(REDIRECT_AMP, "$1").replace(AMP_REDIRECT, "$1").replace(/`/g, " ` ").match(WORDS) ?? [];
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
  const blindCommit = () => {
    out.commit = true;
    out.here = true;
    out.dirs.push({ d: "$", root: false });
    return out;
  };
  // runs: the command this word is in hands its words to the shell it runs in (eval), so what a
  // quoted text names counts even when the text does not commit itself (eval "cd /r"; git commit).
  let runs = false;
  const within = (text) => {
    const o = scan(text, depth + 1, fresh());
    if (!runs && !o.commit && !o.submits) return;
    out.commit ||= o.commit;
    out.here ||= o.here;
    out.submits += o.submits;
    out.dirs.push(...o.dirs);
  };
  for (let i = 0; i < words.length; i += 1) {
    // A quoted word with a space in it is a command of its own; one without is a plain word
    // in quotes ("/usr/bin/git" commit).
    const inner = quoted(words[i]);
    if (inner !== null && /\s/.test(inner)) {
      if (depth < 3) within(inner);
      else if (DEEP.test(inner)) blindCommit();
      continue;
    }
    // Quotes that do not simply wrap the word (an escaped quote inside, or quoted parts glued
    // together: bash -c "git -C \"/r\" commit"): what is inside is read as well, with every quote
    // and backslash taken as a space. That can only add a commit or a folder, never hide one.
    if (inner === null && /["'\\]/.test(words[i]) && /\s/.test(words[i])) {
      // $'a\nb': \n and \t stand for a line's end and a tab, so they are taken out whole.
      if (depth < 3) within(words[i].replace(/\\[nrt]/g, "\n").replace(/["'\\]/g, " "));
      else if (DEEP.test(words[i])) blindCommit();
    }
    const w = inner ?? words[i];
    if (SEPARATOR.test(w)) {
      runs = false;
      continue;
    }
    // Text the shell itself runs: eval (anywhere as a word), and a file read into the shell
    // (source, "." where a command starts). What it does to the shell's folder or to git's
    // variables cannot be read, so the command counts as one whose folder cannot be read.
    // The word is compared as the shell reads it, quotes and backslashes taken out: \eval, "ev"al,
    // sou''rce and \. are the same builtins.
    const b = bare(words[i]);
    // A first word that holds $'...' may spell any of them ($'\x65val'): unreadable as well.
    const ansi = words[i].includes("$'") && startsCommand(words, i);
    if (b === "eval" || ansi || ((b === "source" || b === ".") && startsCommand(words, i))) {
      runs = b === "eval" || ansi;
      out.here = true;
      out.dirs.push({ d: "$", root: false });
      continue;
    }
    if (w === "--repo-dir") {
      if (i + 1 < words.length && !SEPARATOR.test(words[i + 1])) out.dirs.push({ d: folder(words[i + 1]), root: false });
      continue;
    }
    // cd and pushd: the folder is the first word after their own options (cd -P /r), and any
    // word after "--" (cd -- -build). A bare cd goes home. "cd -" goes to the folder before, which
    // may be one from before this command: a folder that cannot be read.
    if (w === "cd" || w === "pushd") {
      let k = i + 1;
      while (k < words.length && !SEPARATOR.test(words[k]) && words[k].startsWith("-") && words[k] !== "-" && words[k] !== "--") k += 1;
      if (words[k] === "--") k += 1;
      const at = k < words.length && !SEPARATOR.test(words[k]) ? words[k] : null;
      if (at === "-" || (w === "pushd" && at !== null && /^[+-]\d+$/.test(at))) out.dirs.push({ d: "$", root: false });
      else if (at !== null) out.dirs.push({ d: folder(at), root: true });
      else if (w === "cd") out.dirs.push({ d: "~", root: true });
      // A bare pushd and pushd +N / -N go to a folder of the stack, like popd below.
      else out.dirs.push({ d: "$", root: false });
      continue;
    }
    // popd goes to a folder of the stack, which may be one from before this command.
    if (w === "popd") {
      out.dirs.push({ d: "$", root: false });
      continue;
    }
    // GNU env: -C / --chdir names a folder; -u takes a value; the options known to take none are
    // stepped over; any other option (-S and whatever a later env adds) could hold a folder, so
    // the command then counts as one whose folder cannot be read.
    if (w === "env" || ENV_PATH.test(w)) {
      for (let k = i + 1; k < words.length && !SEPARATOR.test(words[k]) && words[k].startsWith("-") && words[k] !== "-"; k += 1) {
        const o = words[k];
        const value = k + 1 < words.length && !SEPARATOR.test(words[k + 1]) ? words[k + 1] : null;
        if (o === "-C" || o === "--chdir") {
          out.dirs.push({ d: value === null ? "$" : folder(value), root: true });
          k += 1;
        } else if (o.startsWith("--chdir=")) out.dirs.push({ d: folder(o.slice("--chdir=".length)), root: true });
        else if (o.startsWith("-C")) out.dirs.push({ d: folder(o.slice(2)), root: true });
        else if (o === "-u" || o === "--unset") k += 1;
        else if (!ENV_PLAIN.has(o) && !o.startsWith("--unset=")) out.dirs.push({ d: "$", root: false });
      }
      continue;
    }
    if (w.startsWith("--repo-dir=")) {
      out.dirs.push({ d: folder(words[i].slice("--repo-dir=".length)), root: false });
      continue;
    }
    // git's environment: the folder is measured, and selects nothing (whether it still holds at
    // a commit cannot be told: exported earlier, or in front of a command in backticks).
    const set = GIT_ENV.exec(words[i]);
    if (set) {
      out.dirs.push({ d: set[1] === "GIT_WORK_TREE" ? folder(set[2]) : besideGit(folder(set[2])), root: false });
      continue;
    }
    // The same variables named in any other way (export GIT_DIR, unset, +=, printf -v): where git
    // then works cannot be read from the text.
    if (GIT_ENV_NAME.test(words[i])) out.dirs.push({ d: "$", root: false });
    // A submit (spine bridge submit): its checkout is the --repo-dir of that same command, written
    // as a word of its own (not inside a quoted title), else the folder the shell is in. Another
    // command's --repo-dir on the line says nothing about it.
    if (w === "bridge" && i > 0 && i + 1 < words.length && bare(words[i + 1]) === "submit" && SPINE_PATH.test(bare(words[i - 1]))) {
      out.submits += 1;
      let named = false;
      for (let k = i + 2; k < words.length && !SEPARATOR.test(words[k]) && words[k] !== "`"; k += 1) {
        const o = words[k];
        const value = o === "--repo-dir" ? (k + 1 < words.length && !SEPARATOR.test(words[k + 1]) ? folder(words[k + 1]) : "$") : o.startsWith("--repo-dir=") ? folder(o.slice("--repo-dir=".length)) : null;
        if (value !== null) named = exact(value);
      }
      if (!named) out.here = true;
      continue;
    }
    if (w !== "git" && !GIT_PATH.test(w)) continue;
    const own = [];
    let selects = false; // -C <a plain folder from the root>: where this git command works needs nothing else
    // blind: a part of this git command cannot be read (a variable, a command's output). An
    // unquoted $(...) is split into words of its own, so past it an option's value cannot be told
    // from the subcommand: the walk goes on to the command's end looking for "commit", and a
    // commit found that way has a folder that cannot be read.
    let blind = false;
    let j = i + 1;
    while (j < words.length) {
      const o = words[j];
      if ((steps -= 1) < 0) return blindCommit();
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
          const d = folder(words[j + 1]);
          own.push({ d: o === "--git-dir" ? besideGit(d) : d, root: o === "-C" });
          if (o === "-C" && exact(d)) selects = true;
          if (UNREADABLE.test(words[j + 1])) blind = true;
          j += 2;
        } else j += 1;
      } else if (o.startsWith("--git-dir=")) {
        own.push({ d: besideGit(folder(o.slice("--git-dir=".length))), root: false });
        j += 1;
      } else if (o.startsWith("--work-tree=")) {
        own.push({ d: folder(o.slice("--work-tree=".length)), root: false });
        j += 1;
      } else if (VALUE_OPTIONS.has(o)) j += j + 1 < words.length && !SEPARATOR.test(words[j + 1]) ? 2 : 1;
      else if (o.startsWith("-")) j += 1;
      // A redirection between git's options and its subcommand is no word of git's
      // (git -C /r 2>/dev/null commit): it is stepped over, with its file when that is the next word.
      else if (REDIRECT.test(o)) j += REDIRECT_ALONE.test(o) ? 2 : 1;
      else if (blind && bare(o) !== "commit") j += 1;
      else break;
    }
    if (j < words.length && bare(words[j]) === "commit") {
      out.commit = true;
      out.dirs.push(...own, ...(blind ? [{ d: "$", root: false }] : []));
      if (blind || !selects) out.here = true;
    }
  }
  return out;
}

const fresh = () => ({ commit: false, here: false, submits: 0, dirs: [] });

// The one shape of command for which the folder it is run from may be left out: a chain of
// programs, each started by a plain first word from the short list below (or a Spine call), with
// on one line, with no bracket outside quotes and no backtick, $( ${ $[ $' or $" anywhere. A program cannot change the folder or the
// variables of the shell that started it, so in such a chain `git -C /r commit` works in /r
// whatever stands around it. Any other first word (cd, eval, source, export, an assignment, a
// keyword, a redirection, a spelling with quotes or a backslash) may be the shell acting on
// itself, and then the folder the command is run from is measured as well. This is a list of what
// is known to be harmless, not of what is known to be harmful: seven reviews in a row (17 December
// 2026) found one more spelling the harmful list had missed.
const PROGRAMS = new Set(["git", "tail", "head", "grep", "cat", "wc", "echo", "true"]);
const PLAIN_PATH = /^[A-Za-z0-9_.\/@+-]+$/;
const NODE = /^(?:node|\/[A-Za-z0-9_.\/@+-]*\/node)$/;
const BOTH_STREAMS = /(?<=\s)2>&1(?=[\s;&|]|$)/g;
// A text read from a file, the one $( that stays plain: "$(cat <plain path>)" holds no quote and
// no sign of its own, so bash and WORDS read its quotes alike wherever it stands (a submit's
// --intent "$(cat /tmp/intent.md)").
const CAT_FILE = /"\$\(cat [A-Za-z0-9_.\/@+-]+\)"/g;
export function plainChain(command) {
  // The text as written: a command over more than one line is never plain, joined lines too
  // (inside single quotes and comments bash does not join them).
  const c = str(command).replace(CAT_FILE, '"_"');
  // Across lines (comments, here-documents) and inside $'..', $"..", $(..) and ${..} bash reads
  // quotes in another way than WORDS does, so what looks like one quoted word may hold a function
  // that takes git's place (audit of 17 December 2026). Such a command is never plain; neither
  // is one with a backtick anywhere.
  // Nor is one with any white space but a space or a tab, or a control character: the word
  // reader splits on all of them, bash on those two only, so `-c a.b=x<VT>-C<VT>/r` would be read
  // as a -C that git never gets (second audit, 17 December 2026). $[..] can set a variable.
  if (/[`\x00-\x08\x0e-\x1f\x7f]|[^\S \t]|\$[({['"]/.test(c)) return false;
  const words = c.replace(BOTH_STREAMS, " ").match(WORDS) ?? [];
  let first = true;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (w === "(" || w === ")") return false;
    if (SEPARATOR.test(w)) {
      first = true;
      continue;
    }
    if (!first) continue;
    first = false;
    if (PROGRAMS.has(w)) continue;
    if (PLAIN_PATH.test(w) && SPINE_PATH.test(w)) continue;
    if (NODE.test(w) && i + 1 < words.length && PLAIN_PATH.test(words[i + 1]) && SPINE_PATH.test(words[i + 1])) continue;
    return false;
  }
  return true;
}
export const commits = (command) => scan(command, 0, fresh()).commit;
const SUBMIT = /spine(?:\.mjs)?["']?\s+bridge\s+submit(?:\s|$)/;

// A shell command that commits or submits: { submit, dirs, guessed, base, tooMany }. null for
// any other. dirs: every folder the command names, and `base` (the folder it is run from)
// unless every commit has a plain `-C <folder written from the root>` and every submit has such
// a --repo-dir in its own command (whatever else they name is measured as well). A relative folder is read from the folder the command is run from and from every
// folder a cd, pushd or -C named before it: which of them holds cannot be told, so all are
// measured. "~" and $HOME at a folder's start are the hook's user's home. A folder that cannot
// be read from the text (anything but letters, digits and plain path signs: another variable, a
// command's output, a pattern) sets `guessed`: `base` is measured,
// and decide() refuses the call when `base` is not one of our repositories, because nothing
// could then be measured. More folders than MAX_FOLDERS sets `tooMany`: decide() refuses the
// call, because measuring only some of them would let the rest through.
export function shellTargets(command, cwd, home = homedir()) {
  const c = str(command);
  const found = scan(c, 0, fresh());
  // A submit either pass finds: the pattern over the whole text, or the words one by one.
  const submit = SUBMIT.test(c) || found.submits > 0;
  if (!found.commit && !submit) return null;
  const base = str(cwd);
  const tooMany = { submit, dirs: base ? [base] : [], guessed: true, base, tooMany: true, also: false };
  const roots = [base || "/"];
  const read = new Set();
  let guessed = false;
  const named = [];
  for (const { d, root } of found.dirs) {
    if (!d) continue;
    const n = d.replace(HOME_START, () => home);
    if (READABLE.test(n)) named.push({ n, root });
    else guessed = true;
  }
  // The folders a relative one may start from: the folder the command is run from, and every
  // folder a cd, pushd, env -C or git -C names, a relative one read from EVERY folder before it.
  // Which of them the shell is in when it gets there cannot be told from text (a cd in brackets,
  // one that failed, popd, cd -), so the set holds them all; it doubles with each relative one,
  // and past MAX_FOLDERS the command is refused whole.
  for (const { n, root } of named) {
    if (!root) continue;
    for (const a of isAbsolute(n) ? [n] : roots.map((r) => resolve(r, n))) {
      read.add(a);
      if (!roots.includes(a)) roots.push(a);
    }
    if (roots.length > MAX_FOLDERS) return tooMany;
  }
  // Every other folder named, a relative one from each of those: a folder written before the cd
  // or -C it depends on (GIT_DIR=sub/.git git -C /b commit) is read from it as well.
  for (const { n, root } of named) {
    if (root) continue;
    for (const a of isAbsolute(n) ? [n] : roots.map((r) => resolve(r, n))) read.add(a);
    if (read.size > MAX_FOLDERS) return tooMany;
  }
  // A submit the word-by-word pass did not find (odd spacing or quoting) is taken as one run in
  // the shell's folder.
  const needsBase = guessed || found.here || !plainChain(c) || (submit && found.submits === 0) || read.size === 0;
  const dirs = [...read];
  // also: the folder the command is run from was added beside folders the command names itself.
  const also = Boolean(needsBase && base && dirs.length > 0 && !dirs.includes(base));
  if (also) dirs.push(base);
  else if (needsBase && base && !dirs.includes(base)) dirs.push(base);
  return { submit, dirs, guessed, base, tooMany: false, also };
}

// Own conversation id for per-conversation state (e.g. steering cards), distinct for subagents
// and delegates so a parent's injected card never suppresses a child's. Returns "" when a
// SubagentStart event has no agent/subagent id (stateless delivery: avoids a shared key).
export function ownSessionOf(input, provider) {
  if (!isObject(input)) return "";
  if (provider === "gemini") return str(input.conversationId) || str(input.rootConversationId);
  const sid = str(input.session_id);
  if (!sid) return "";
  const aid = str(input.agent_id) || str(input.subagent_id);
  if (str(input.hook_event_name) === "SubagentStart" && !aid) return "";
  return aid ? `${sid}:${aid}` : sid;
}

// One hook call in one shape: { kind: "start" | "tool" | "", session, cwd, sub, paths, submit, guessed, base, tooMany }.
// `paths`: the files or folders the call would change; `sub`: a subagent of the chat; `guessed`:
// the command named no folder that could be read, so `paths` is the chat's own folder.
export function normalize(input, provider) {
  const none = { kind: "", session: "", cwd: "", sub: false, paths: [], submit: false, guessed: false, base: "", tooMany: false };
  if (!isObject(input)) return none;
  if (provider === "gemini") {
    const root = str(input.rootConversationId);
    const own = str(input.conversationId);
    const cwd = str(input.cwd) || str(Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : "");
    const base = { ...none, session: root || own, cwd, sub: Boolean(root) && root !== own };
    const event = str(input.hookEventName);
    // PreInvocation fires before every model call in a turn; strictly invocation 0 (turn start) acts.
    if (event === "SessionStart" || (event === "PreInvocation" && input.invocationNum === 0)) return { ...base, kind: "start" };
    if (event !== "PreToolUse" || !isObject(input.toolCall)) return base;
    const name = str(input.toolCall.name);
    const args = isObject(input.toolCall.args) ? input.toolCall.args : {};
    if (name === "write_file" || name === "edit_file") return { ...base, kind: "tool", paths: [str(args.Path)].filter(Boolean).map((p) => (isAbsolute(p) ? p : resolve(cwd || "/", p))) };
    if (name === "run_command") {
      const t = shellTargets(str(args.CommandLine), str(args.Cwd) || cwd);
      return t ? { ...base, kind: "tool", paths: t.dirs, submit: t.submit, guessed: t.guessed, base: t.base, tooMany: t.tooMany, also: t.also } : base;
    }
    return base;
  }
  const cwd = str(input.cwd);
  const event = str(input.hook_event_name);
  const base = { ...none, session: str(input.session_id), cwd, sub: Boolean(input.agent_id) || event === "SubagentStart" };
  if (event === "UserPromptSubmit" || event === "SessionStart" || event === "SubagentStart") return { ...base, kind: "start" };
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
    return t ? { ...base, kind: "tool", paths: t.dirs, submit: t.submit, guessed: t.guessed, base: t.base, tooMany: t.tooMany, also: t.also } : base;
  }
  return base;
}

const AGAIN_BEHIND = "Then repeat the call: it passes once the branch holds what landed.";
const GUESSED = "The command names its folder in a way that cannot be read from its text (a variable, a command's output), so the chat's own folder was measured. If the commit is for another checkout, name it plainly: `git -C <absolute folder> commit ...`.";
const ALSO = "This is the folder the command is run from. It is measured as well, because the command is more than a plain chain of programs on one line (a cd, eval, source, an assignment, a bracket, a name in quotes, a second line or a `$(` may act on the shell itself or hide what does). If the commit is only for another checkout, run it as a one-line command of its own: `git -C <absolute folder> commit -F <message file>` (a submit: `--repo-dir <absolute folder>`, its texts as `\"$(cat <file>)\"`).";
const BLIND = "Freshness check (the Cookbook, recipes/freshness.md): this command commits or submits in a folder that cannot be read from its text (a variable, a command's output), and the folder it is run from is not one of our repositories, so nothing could be measured. Name the folder plainly and repeat the call: `git -C <absolute folder> commit ...`, or `--repo-dir <absolute folder>` for a submit.";
const TOO_MANY = `Freshness check (the Cookbook, recipes/freshness.md): this command commits or submits and names more folders than can be measured in one call (${MAX_FOLDERS}), so it is not run: measuring only some of them would let the rest through. Split it into smaller commands, each naming its checkout plainly: \`git -C <absolute folder> commit ...\`.`;
const AGAIN_ONCE = "This stops once so that you read it: repeat the call and it passes for four hours in this repository.";

// One call: { deny, context, state }. `locate(path)` names the checkout a path is in from files
// alone: { name, top } (the repository's name and the checkout's top folder; freshness.mjs's
// checkoutAt), or null. state.repos[name] = { toldAt, tops: { [top]: { checkedAt, okAt, head,
// unknownAt } } }: a chat is told once per repository, and what was measured is kept per
// checkout, so a worktree beside the main checkout is measured on its own and each keeps its
// own pass. Where locate() gives no top, the three fields sit beside toldAt. `check(path, { catchUp, kind })` is
// freshness.mjs's whole check. At most one of deny and context is text; both "" lets the call go
// ahead in silence.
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
  // What was measured in one checkout of a repository; {} when nothing was.
  const topsOf = (seen) => (isObject(seen.tops) ? seen.tops : {});
  const measured = (seen, top) => (!top ? seen : Object.hasOwn(topsOf(seen), top) && isObject(topsOf(seen)[top]) ? topsOf(seen)[top] : {});
  const mark = (st, name, r, first, hold, top = "", head = "") => {
    const seen = seenOf(st, name);
    const told = typeof (first ? now : seen.toldAt) === "number" ? { toldAt: first ? now : seen.toldAt } : {};
    const fields = { checkedAt: now, ...(r.verdict === "current" ? { okAt: now, head } : {}), ...(hold && r.verdict === "unknown" ? { unknownAt: now } : {}) };
    // The other checkouts' notes are kept, newest first, MAX_FOLDERS at most.
    const others = Object.entries(topsOf(seen))
      .filter(([k, v]) => k !== top && isObject(v))
      .sort((a, b) => (Number(b[1].checkedAt) || 0) - (Number(a[1].checkedAt) || 0))
      .slice(0, MAX_FOLDERS - 1);
    const note = top ? { ...told, tops: Object.fromEntries([[top, fields], ...others]) } : { ...told, ...fields };
    // A child is shown no note, so its check does not count as the chat having been told how old
    // its Cookbook is.
    return { ...st, ...(child ? {} : { cookbookAt: now }), repos: { ...reposOf(st), [name]: note } };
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
    if (!first && within(measured(seen, str(at.top)).checkedAt, now, PROMPT_MS)) return quiet;
    const r = await check(norm.cwd, { catchUp: first, kind: "start" });
    return { deny: "", context: first || dirty(r) ? r.text : "", state: mark(state, at.name, r, first, false, str(at.top), str(at.head)) };
  }

  // A commit or submit whose folder cannot be read, run from outside our repositories: nothing
  // can be measured, and letting it through unmeasured would be a way around the gate.
  if (norm.tooMany) return { deny: TOO_MANY, context: "", state };
  if (norm.guessed && !locate(norm.base)) return { deny: BLIND, context: "", state };
  let next = state;
  let note = "";
  const done = new Set();
  const hint = (path) => (norm.guessed ? `${GUESSED}\n` : norm.also && path === norm.base ? `${ALSO}\n` : "");
  for (const path of norm.paths) {
    const at = locate(path);
    // Two checkouts of one repository (a worktree beside the main one) are two folders: each is
    // measured, and "up to date" noted for one is not a pass for the other.
    const top = str(at?.top);
    const key = top || at?.name;
    if (!at || done.has(key)) continue;
    done.add(key);
    const seen = seenOf(next, at.name);
    // A submit is always checked: it is the last moment a stale branch can be caught here.
    const was = measured(seen, top);
    // A pass holds only while the checkout's HEAD is the commit it was measured at: a branch
    // switch, a reset or a commit in that folder measures again.
    const head = str(at.head);
    if (!norm.submit && ((within(was.okAt, now, PASS_MS) && str(was.head) === head) || within(was.unknownAt, now, RETRY_MS))) continue;
    const first = !child && typeof seen.toldAt !== "number";
    const cookbookTold = child || within(next.cookbookAt, now, PASS_MS);
    const r = await check(path, { catchUp: first, kind: "tool" });
    next = mark(next, at.name, r, first, true, top, head);
    if (r.verdict === "behind") return { deny: `${r.text}\n${hint(path)}${AGAIN_BEHIND}`, context: "", state: next };
    // A merge of what landed, stopped on a conflict: the edits that resolve it and the commit that
    // ends it go ahead (refusing them would leave no way to do what the gate asks). Nothing is
    // noted as up to date, so every call measures again until the merge commit is made, and a
    // submit is refused like any other from a branch that is behind.
    if (r.verdict === "merging") {
      if (norm.submit) return { deny: `${r.text}\n${hint(path)}${AGAIN_BEHIND}`, context: "", state: next };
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
  if (context && ["UserPromptSubmit", "SessionStart", "SubagentStart", "PreToolUse"].includes(event)) return { hookSpecificOutput: { hookEventName: event, additionalContext: context } };
  return null;
}
