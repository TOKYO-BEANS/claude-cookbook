// The shell guard (recipes/learning-loop.md): two Bash mistakes the weekly review found again
// and again are stopped before they run, and the denial names the exact next step.
// - `pkill -f <pattern>` (or `pgrep -f` feeding `kill`) whose pattern can match its own shell:
//   Claude Code runs the whole command as one bash's argument, so the pattern is in that
//   bash's command line and the shell kills itself (exit 143 or 144: 15 of 18 such runs in a week).
//   A pattern with a bracket class (`[f]ilm.py`) cannot match its own text.
// - `rm -rf`: the machine's permission rule denies it anyway; this names what to do instead.
// - `npx` / `npm exec` without `--no` / `--no-install`: can silently download and run an unvetted
//   <24h release, bypassing the 24-hour minimum install age and vetting rules.
// Pure; the hook file (sandbox-route.mjs) calls it before the sandbox route.
import { program, read } from "./sandbox-route-lib.mjs";

// Cheap first look: most commands name none of these.
export const GUARD_HINT = /\brm\b|pkill|pgrep|\bnpx\b|\bnpm\b|\bpnpm\b|\byarn\b/;
const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;

// The simple commands of a bash text, words only. Here-document bodies are data and are
// dropped; a command substitution or backticks are read as separate commands.
export function commandsOf(text) {
  const plain = text.replace(HEREDOC, "\n").replace(/\$\(|`/g, ";").replace(/<</g, " ");
  return read(plain, "bash").commands.map((c) => c.words);
}

const FLAG_WRAPPERS = new Set(["sudo", "nohup", "exec", "command", "time", "builtin"]);
const KEYWORD_WRAPPERS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!"]);
const TIMEOUT_VAL_FLAGS = new Set(["-k", "--kill-after", "-s", "--signal"]);
const ENV_VAL_FLAGS = new Set(["-u", "--unset", "-C", "--chdir"]);
const NICE_VAL_FLAGS = new Set(["-n", "--adjustment"]);

// A command's own words, after variable assignments and the wrappers that run another command.
function head(words) {
  let cur = words;
  let i = 0;
  let splits = 0;
  for (;;) {
    while (i < cur.length && /^[A-Za-z_]\w*=/.test(cur[i])) i += 1;
    if (i >= cur.length) return [];
    const p = program(cur[i]);
    if (KEYWORD_WRAPPERS.has(p)) {
      i += 1;
    } else if (FLAG_WRAPPERS.has(p)) {
      i += 1;
      while (i < cur.length) {
        if (cur[i] === "--") {
          i += 1;
          break;
        }
        if ((p === "exec" && cur[i] === "-a") || (p === "sudo" && ["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-U"].includes(cur[i]))) {
          i += 2;
        } else if (cur[i].startsWith("-")) {
          i += 1;
        } else {
          break;
        }
      }
    } else if (p === "env") {
      i += 1;
      while (i < cur.length) {
        const a = cur[i];
        if (a === "--") {
          i += 1;
          break;
        }
        if ((a === "-S" || a === "--split-string" || a.startsWith("--split-string=")) && splits < 4) {
          const raw = a.startsWith("--split-string=") ? a.slice(15) : (cur[i + 1] ?? "");
          const next = i + (a.startsWith("--split-string=") ? 1 : 2);
          const parsed = read(raw, "bash").commands[0]?.words ?? [];
          splits += 1;
          cur = [...parsed, ...cur.slice(next)];
          i = 0;
          continue;
        }
        if (ENV_VAL_FLAGS.has(a)) i += 2;
        else if (a.startsWith("-")) i += 1;
        else break;
      }
    } else if (p === "nice") {
      i += 1;
      while (i < cur.length) {
        const a = cur[i];
        if (a === "--") {
          i += 1;
          break;
        }
        if (NICE_VAL_FLAGS.has(a)) i += 2;
        else if (/^-n-?\d+$/.test(a) || /^-\d+$/.test(a) || a.startsWith("--adjustment=")) i += 1;
        else break;
      }
    } else if (p === "timeout") {
      i += 1;
      while (i < cur.length) {
        if (cur[i] === "--") {
          i += 1;
          break;
        }
        if (TIMEOUT_VAL_FLAGS.has(cur[i])) i += 2;
        else if (cur[i].startsWith("-")) i += 1;
        else break;
      }
      if (i < cur.length) i += 1; // the duration
    } else {
      return cur.slice(i);
    }
  }
}

const optionWords = (w) => {
  const idx = w.indexOf("--", 1);
  return w.slice(1, idx < 0 ? w.length : idx);
};
const flags = (w) => optionWords(w).filter((x) => /^-[A-Za-z0-9]+$/.test(x)).join("");
const longs = (w) => new Set(optionWords(w).filter((x) => x.startsWith("--")));

export function isRmRf(words) {
  const w = head(words);
  if (program(w[0] ?? "") !== "rm") return false;
  const f = flags(w);
  const l = longs(w);
  return (/[rR]/.test(f) || l.has("--recursive")) && (/f/.test(f) || l.has("--force"));
}

// The pattern of a `pkill -f` or `pgrep -f`, or null.
export function fullPattern(words) {
  const w = head(words);
  const p = program(w[0] ?? "");
  if (p !== "pkill" && p !== "pgrep") return null;
  if (!/f/.test(flags(w)) && !longs(w).has("--full")) return null;
  const dashIdx = w.indexOf("--", 1);
  const pos = dashIdx >= 0 ? w.slice(dashIdx + 1) : w.slice(1).filter((x) => !x.startsWith("-"));
  return pos.length ? pos[pos.length - 1] : null;
}

const NPX_VAL_FLAGS = new Set(["-p", "--package", "-c", "--call", "-w", "--workspace", "--prefix", "--cache", "--registry", "--userconfig", "--loglevel", "--shell"]);
const NPM_PRE_EXEC_VAL_FLAGS = new Set(["--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "--cache", "--registry", "--userconfig", "--loglevel"]);

// Unvetted `npx`, `npm exec`/`npm x`, `pnpm dlx`, or `yarn dlx` without `--no`/`--no-install` (or forcing `-y`/`--yes`).
export function isUnvettedNpx(words) {
  const w = head(words);
  const p = program(w[0] ?? "");
  let args = null;
  let alwaysDownloads = false;
  if (p === "npx") {
    args = w.slice(1);
  } else if (p === "npm") {
    for (let i = 1; i < w.length; i += 1) {
      const a = w[i];
      if (NPM_PRE_EXEC_VAL_FLAGS.has(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith("-")) continue;
      if (a === "exec" || a === "x") args = w.slice(i + 1);
      break;
    }
  } else if (p === "pnpm" || p === "yarn") {
    for (let i = 1; i < w.length; i += 1) {
      const a = w[i];
      if (NPM_PRE_EXEC_VAL_FLAGS.has(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith("-")) continue;
      if (a === "dlx") {
        args = w.slice(i + 1);
        alwaysDownloads = true;
      }
      break;
    }
  }
  if (!args || !args.length) return false;
  let hasNoInstall = false;
  let hasYes = false;
  let hasTarget = false;
  let infoOnly = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--") {
      if (i + 1 < args.length) hasTarget = true;
      break;
    }
    if (a === "--no" || a === "--no-install" || a === "--no-yes") {
      hasNoInstall = true;
      continue;
    }
    if (a === "-y" || a === "--yes") {
      hasYes = true;
      continue;
    }
    if (a === "-v" || a === "--version" || a === "-h" || a === "--help") {
      infoOnly = true;
      continue;
    }
    if (NPX_VAL_FLAGS.has(a)) {
      if (a === "-p" || a === "--package" || a === "-c" || a === "--call") hasTarget = true;
      i += 1;
      continue;
    }
    if (a.startsWith("--package=") || a.startsWith("-p=") || a.startsWith("--call=") || a.startsWith("-c=")) {
      hasTarget = true;
      continue;
    }
    if (a.startsWith("-")) {
      if (/^-[A-Za-z]*y[A-Za-z]*$/.test(a)) hasYes = true;
      continue;
    }
    hasTarget = true;
    break;
  }
  if (!hasTarget && infoOnly) return false;
  if (!hasTarget) return false;
  return alwaysDownloads || hasYes || !hasNoInstall;
}

function stripOuterParens(pattern) {
  let s = pattern;
  while (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0;
    let inClass = false;
    let wrapsAll = true;
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (inClass) {
        if (ch === "]") inClass = false;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0 && i < s.length - 1) {
          wrapsAll = false;
          break;
        }
      }
    }
    if (!wrapsAll || depth !== 0) break;
    s = s.slice(1, -1);
  }
  return s;
}

function topLevelAlternatives(pattern) {
  const s = stripOuterParens(pattern);
  const alts = [];
  let start = 0;
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "|" && depth === 0) {
      alts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  alts.push(s.slice(start));
  return alts;
}

function hasBracketClass(alt) {
  let inClass = false;
  let count = 0;
  for (let i = 0; i < alt.length; i += 1) {
    const ch = alt[i];
    if (ch === "\\") {
      i += 1;
      if (inClass) count += 1;
      continue;
    }
    if (!inClass) {
      if (ch === "[") {
        inClass = true;
        count = 0;
      }
    } else if (ch === "]" && count > 0) {
      return true;
    } else {
      count += 1;
    }
  }
  return false;
}

function hasUnbracketedAlternative(pattern) {
  return topLevelAlternatives(pattern).some((alt) => !hasBracketClass(alt));
}

function bracketFirstUnescaped(pattern, re) {
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      continue;
    }
    if (re.test(ch)) return `${pattern.slice(0, i)}[${ch}]${pattern.slice(i + 1)}`;
  }
  return null;
}

function bracketSingle(pattern) {
  return (
    bracketFirstUnescaped(pattern, /[A-Za-z]/) ??
    bracketFirstUnescaped(pattern, /[0-9]/) ??
    bracketFirstUnescaped(pattern, /[^\[\]\\^$.*+?(){}|]/) ??
    pattern
  );
}

function bracketPattern(pattern) {
  const alts = topLevelAlternatives(pattern);
  if (alts.length > 1) {
    return alts.map((alt) => (hasBracketClass(alt) ? alt : bracketSingle(alt))).join("|");
  }
  return bracketSingle(pattern);
}

// A `pgrep -f` kills only when its output goes straight to kill: `pgrep … | xargs kill`,
// `kill $(pgrep …)` or `for p in $(pgrep …); do kill …`. A pgrep that only lists runs.
const FEEDS_KILL = /\bpgrep\b[^;&|\n]*\|\s*xargs\b[^;&|\n]*\bkill\b|\bkill\b[^;&|\n]*\$\(\s*pgrep\b|\bin\s+\$\(\s*pgrep\b[^)]*\)\s*;\s*do\b[^\n]*?\bkill\b/;

// The next step rides in additionalContext too. When two hooks deny one call, Claude Code shows
// one reason only (in two probes on 2.1.332, the hook that finished last). Context-mode's hook
// also denies `rm -rf`, from the settings rule `Bash(rm -rf*)`, and its line was the only one
// shown in 46 of 46 such denials in the week to 30 November 2026. Every hook's
// additionalContext still reaches the model, whichever reason is shown.
const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason, additionalContext: reason } });

// The hook's answer: a denial naming the next step, or null to let the call run.
export function guard(input) {
  if (input?.tool_name !== "Bash") return null;
  const command = input?.tool_input?.command;
  if (typeof command !== "string" || !GUARD_HINT.test(command)) return null;
  const cmds = commandsOf(command);
  const killing = FEEDS_KILL.test(command.replace(HEREDOC, "\n"));
  const lines = [];
  for (const words of cmds) {
    const w = head(words);
    const pattern = fullPattern(words);
    if (pattern !== null && (program(w[0] ?? "") === "pkill" || killing) && hasUnbracketedAlternative(pattern)) {
      const fixed = bracketPattern(pattern);
      lines.push(`- \`${w.join(" ")}\`: the pattern also matches this command's own shell (Claude Code runs the whole command as one bash's argument), so the shell kills itself (exit 143 or 144). Put one letter in brackets, \`'${fixed}'\`: it matches the process but not its own text. Or kill by process id.`);
    }
    if (isRmRf(words)) {
      lines.push(`- \`${words.join(" ")}\`: \`rm -rf\` is denied on this machine. A scratch folder you mean to fill again: use a fresh one, \`D=$(mktemp -d -p "$S")\`. A folder that should go: \`mv <folder> ~/.local/share/backups/$(date +%F)-<name>\`. Never get round the rule with another command or shell.`);
    }
    if (isUnvettedNpx(words)) {
      const prog = program(w[0] ?? "");
      if (prog === "pnpm" || prog === "yarn") {
        lines.push(`- \`${w.join(" ")}\`: \`${prog} dlx\` always downloads and executes a package, which can pull an unvetted <24h release. Install a vetted >24h release via \`npm install --before=<now minus 24h>\` and run it with \`${prog} exec\` or \`npx --no\`.`);
      } else {
        lines.push(`- \`${w.join(" ")}\`: \`npx\` / \`npm exec\` without \`--no\` / \`--no-install\` can download and execute an unvetted <24h npm release. Pass \`--no\` (or \`--no-install\`) to run an already-installed binary, or install a vetted >24h release via \`npm install --before=<now minus 24h>\`.`);
      }
    }
  }
  if (!lines.length) return null;
  return deny(["Not run (the Cookbook's shell guard, recipes/learning-loop.md):", ...lines, "Change the command and run it again."].join("\n"));
}
