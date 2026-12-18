#!/usr/bin/env node
// Freshness, the parts that change this PC (recipes/freshness.md):
//
//   node freshness-setup.mjs sync      fast-forward the Cookbook clone every agent reads to the
//                                      landed head, then update Claude Code's installed plugin
//   node freshness-setup.mjs install   wire the freshness gate into Codex (~/.codex/hooks.json)
//                                      and Gemini (~/.gemini/config/hooks.json, linked into the
//                                      folder T3 Code starts Antigravity with); Claude Code gets
//                                      it from the plugin's own hooks.json
//                                      and put the commit check (a prepare-commit-msg dispatcher)
//                                      into every clone of ours on this PC
//   node freshness-setup.mjs status    say per provider and per clone whether the gate is wired,
//                                      whether Codex has the owner's trust for it, and run the
//                                      checks sync ends with (clone at the landed head with the
//                                      gate, Claude Code's record and install); exit 1 if not
//
// `install` keeps every hook that is not this gate's and writes nothing when nothing changes.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, closeSync, constants as fsConstants, existsSync, fstatSync, openSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, statSync, symlinkSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "./lib/atomic-io.mjs";
import { checkoutAt, cleanEnv, gitBin, marketplace, userHome } from "./freshness.mjs";
import { gitFolders } from "./lib/git-folders.mjs";
import { gitAt } from "./recent-state.mjs";

const SELF = fileURLToPath(import.meta.url);
const GATE = "freshness-gate.mjs";
export const GEMINI_HOOK = "cookbook-freshness";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const quote = (v) => `'${String(v).replaceAll("'", "'\\''")}'`;

// The gate as each provider starts it: always the copy in the clone the sync keeps landed, by
// absolute paths (a hook gets a short PATH).
export function gateCommand(provider, { home = userHome(), node = existsSync("/usr/bin/node") ? "/usr/bin/node" : process.execPath } = {}) {
  return `${node} ${quote(join(marketplace(home), "plugins", "cookbook", "hooks", GATE))} --provider ${provider}`;
}

const ours = (group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some((h) => isObject(h) && String(h.command ?? "").includes(GATE));

// Codex's hooks file with the gate in it: before a shell command or a file edit, and at each
// message. Other hooks stay as they are.
export function withCodexGate(current, command) {
  const file = isObject(current) ? current : {};
  const hooks = isObject(file.hooks) ? file.hooks : {};
  const keep = (event) => (Array.isArray(hooks[event]) ? hooks[event].filter((g) => !ours(g)) : []);
  const handler = { type: "command", command, timeout: 60, statusMessage: "Freshness check" };
  return {
    ...file,
    hooks: {
      ...hooks,
      UserPromptSubmit: [...keep("UserPromptSubmit"), { hooks: [handler] }],
      PreToolUse: [...keep("PreToolUse"), { matcher: "^(Bash|apply_patch)$", hooks: [handler] }],
    },
  };
}

// Antigravity's hooks file with the gate in it, under one name of its own.
// PreInvocation (gated to invocationNum === 0 inside the hook) re-checks freshness and refreshes
// the per-model steering card on later turns (compaction or model switch).
export function withGeminiGate(current, command) {
  const handler = { type: "command", command, timeout: 60 };
  return {
    ...(isObject(current) ? current : {}),
    [GEMINI_HOOK]: {
      SessionStart: [handler],
      PreInvocation: [handler],
      PreToolUse: [{ matcher: "write_file|edit_file|run_command", hooks: [handler] }],
    },
  };
}

const TARGETS = {
  codex: { file: (home) => join(home, ".codex", "hooks.json"), home: (home) => join(home, ".codex"), build: withCodexGate },
  gemini: { file: (home) => join(home, ".gemini", "config", "hooks.json"), home: (home) => join(home, ".gemini", "config"), build: withGeminiGate },
};

const readJson = (file) => {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return { value: null };
    return { error: "could not be read" };
  }
  if (!text.trim()) return { value: null };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "is not JSON" };
  }
};

// T3 Code starts Antigravity with a folder of its own (`agy acp --gemini-dir
// ~/.t3/userdata/providers/antigravity/<id>`), which shares ~/.gemini/config's files by links
// (skills.json, rules, mcp_config.json). Hooks are read from that folder too, so it gets the same
// link: without it a T3 Gemini chat runs no hook at all (measured 17 December 2026).
function t3GeminiLinks({ home, write }) {
  const base = join(home, ".t3", "userdata", "providers", "antigravity");
  const target = TARGETS.gemini.file(home);
  let ids = [];
  try {
    ids = readdirSync(base).filter((id) => /^[0-9a-f]{16,64}$/.test(id) && existsSync(join(base, id, "config")));
  } catch {
    ids = [];
  }
  return ids.map((id) => {
    const file = join(base, id, "config", "hooks.json");
    const row = (state, wrote = false) => ({ provider: "gemini (T3 Code)", file, state, wrote });
    let kind = null;
    try {
      kind = lstatSync(file);
    } catch {
      kind = null;
    }
    if (kind?.isSymbolicLink()) return row(readlinkSync(file) === target ? "wired" : "unreadable");
    if (kind) return row("unreadable"); // a file of its own there is never replaced
    if (!write) return row("missing");
    try {
      symlinkSync(target, file);
    } catch {
      // T3 Code made the file meanwhile, or links are not allowed here: said, and the other folders still get theirs
      return row("unreadable");
    }
    return row("wired", true);
  });
}

// Per provider: { provider, file, state: "wired" | "missing" | "absent" | "unreadable", wrote }.
// "absent": that provider is not set up on this PC (no folder of its own), so nothing is written.
export function install({ home = userHome(), write = true, node } = {}) {
  const rows = installFiles({ home, write, node });
  return rows.find((r) => r.provider === "gemini")?.state === "absent" ? rows : [...rows, ...t3GeminiLinks({ home, write })];
}

function installFiles({ home, write, node }) {
  return Object.entries(TARGETS).map(([provider, t]) => {
    const file = t.file(home);
    if (!existsSync(t.home(home))) return { provider, file, state: "absent", wrote: false };
    const now = readJson(file);
    if (now.error) return { provider, file, state: "unreadable", wrote: false };
    const next = t.build(now.value, gateCommand(provider, { home, ...(node ? { node } : {}) }));
    if (JSON.stringify(next) === JSON.stringify(now.value)) return { provider, file, state: "wired", wrote: false };
    if (!write) return { provider, file, state: "missing", wrote: false };
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
    return { provider, file, state: "wired", wrote: true };
  });
}

// Codex runs a hook only after a person trusted it in /hooks; it keeps that as a
// `hooks.state."<hooks file>:<event>:<group>:<hook>"` table in ~/.codex/config.toml, with the hash
// of the hook's line. Read only: the trust is the owner's to give, never written from here.

// The trust keys of the gate's own two entries, by where they stand in ~/.codex/hooks.json
// (another hook may stand before them), or null when the gate is not in that file.
export function codexGateKeys({ home = userHome() } = {}) {
  const file = TARGETS.codex.file(home);
  const now = readJson(file);
  if (now.error || !isObject(now.value?.hooks)) return null;
  const keys = [];
  for (const [event, name] of [["PreToolUse", "pre_tool_use"], ["UserPromptSubmit", "user_prompt_submit"]]) {
    const groups = Array.isArray(now.value.hooks[event]) ? now.value.hooks[event] : [];
    let key = null;
    groups.forEach((group, g) => {
      (Array.isArray(group?.hooks) ? group.hooks : []).forEach((hook, h) => {
        if (key === null && typeof hook?.command === "string" && hook.command.includes(GATE)) key = `${file}:${name}:${g}:${h}`;
      });
    });
    if (key === null) return null;
    keys.push(key);
  }
  return keys;
}

// "none": Codex does not run the gate (not wired, or no trust entry for the gate's own keys, or
// Codex itself says an entry is not trusted, e.g. its hash no longer fits the hook's line).
// "trusted": Codex itself lists both entries as trusted (`listed`: the rows of its hooks/list).
// "recorded": the entries are there, but Codex could not be asked whether they still fit.
export function codexTrust({ home = userHome(), listed = null } = {}) {
  const keys = codexGateKeys({ home });
  if (!keys) return "none";
  let text = "";
  try {
    text = readFileSync(join(home, ".codex", "config.toml"), "utf8");
  } catch {
    return "none";
  }
  if (!keys.every((key) => text.includes(`[hooks.state."${key}"]`))) return "none";
  if (!Array.isArray(listed)) return "recorded";
  return keys.every((key) => listed.some((row) => row?.key === key && row?.trustStatus === "trusted")) ? "trusted" : "none";
}

// Codex's own list of hooks with each one's trust (`codex app-server`, method hooks/list): a
// read, nothing is changed. null when Codex is not here or does not answer in time.
export function askCodexHooks({ home = userHome(), bin = "codex", timeoutMs = 20_000 } = {}) {
  return new Promise((done) => {
    let child = null;
    let settled = false;
    const finish = (rows) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // already gone
      }
      done(rows);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      child = spawn(bin, ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      finish(null);
      return;
    }
    child.on("error", () => finish(null));
    child.on("exit", () => finish(null));
    child.stdin.on("error", () => finish(null));
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > 4_000_000) return finish(null);
      let at = buffer.indexOf("\n");
      while (at >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf("\n");
        let message = null;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message?.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "hooks/list", params: { cwds: [home] } });
        } else if (message?.id === 2) {
          const data = Array.isArray(message?.result?.data) ? message.result.data : null;
          finish(data ? data.flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : [])) : null);
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "cookbook-freshness-status", title: "Cookbook freshness status", version: "1.0.0" } } });
  });
}

// The commit check inside git (recipes/freshness.md): a small prepare-commit-msg dispatcher in the
// hooks folder of each of OUR clones (origin TOKYO-BEANS/*; never a third-party clone). git runs it
// for porcelain commits, `--no-verify` included, whatever spelling made them, unless that one call
// points git's hooks elsewhere (recipes/freshness-commit.md, threat model), and hands it a file in
// the git folder the commit lands in. The home whose mirror is measured is written into it (a
// commit's HOME never chooses it). Worktrees share their clone's hooks folder. A hook
// already there is kept and run after the check, unchanged, under the name below.
export const DISPATCH_MARK = "cookbook-freshness-dispatcher";
export const PRIOR_SUFFIX = ".before-cookbook";
export const REFUSE_CODE = 10; // freshness-commit.mjs's "refused"; any other failure of it never blocks
const HOOK = "prepare-commit-msg";

export const gateScript = (home = userHome()) => join(marketplace(home), "plugins", "cookbook", "hooks", GATE);
export const commitScript = (home = userHome()) => join(marketplace(home), "plugins", "cookbook", "hooks", "freshness-commit.mjs");
const nodeBin = () => (existsSync("/usr/bin/node") ? "/usr/bin/node" : process.execPath);

export function dispatcherText({ node = nodeBin(), script = commitScript(), home = userHome() } = {}) {
  return [
    "#!/bin/sh",
    `# ${DISPATCH_MARK}: written by the Cookbook's freshness-setup.mjs install (recipes/freshness.md).`,
    "# Porcelain commits in this clone (--no-verify too) are refused while its branch is behind what landed",
    "# (what is not caught: recipes/freshness-commit.md);",
    `# then the hook that stood here before runs, unchanged, as ${HOOK}${PRIOR_SUFFIX}.`,
    `node=${quote(node)}`,
    `check=${quote(script)}`,
    `home=${quote(home)}`,
    'if [ -x "$node" ] && [ -f "$check" ]; then',
    "  # The commit's own NODE_OPTIONS and NODE_PATH never reach the check; the earlier hook keeps them.",
    "  # env and the folder of this file by absolute path and shell text: nothing found on the commit's PATH.",
    '  /usr/bin/env -u NODE_OPTIONS -u NODE_PATH "$node" "$check" --home "$home" "$@"',
    "  rc=$?",
    `  if [ "$rc" -eq ${REFUSE_CODE} ]; then exit 1; fi`,
    '  if [ "$rc" -ne 0 ]; then echo "Freshness check (the Cookbook, recipes/freshness.md): NOT KNOWN for this commit (the check failed, exit $rc). That is not \\"up to date\\": run git fetch origin && git rev-list --count HEAD..origin/spine-mirror/main and merge when it is not 0." >&2; fi',
    "else",
    '  echo "Freshness check (the Cookbook, recipes/freshness.md): NOT RUN for this commit: $check or $node is missing. Run freshness-setup.mjs install." >&2',
    "fi",
    `prior="\${0%/*}/${HOOK}${PRIOR_SUFFIX}"`,
    'if [ -x "$prior" ]; then exec "$prior" "$@"; fi',
    "exit 0",
    "",
  ].join("\n");
}

// The hooks folder git uses for a clone, asked of git itself the way a commit there reads its
// settings (the clone's, the user's and the system's, `includeIf` judged for this repository),
// from "/" with a clean environment and this home: reading settings runs nothing. { dir } for the
// default folder; { custom } when core.hooksPath names another (resolved against the checkout's
// top, as git does), which is never written here (a tool that owns that folder, husky, rewrites
// it); { error } when git cannot read the settings or no git is in the system's folders.
export function hooksFolder(git, { home = userHome(), bin = gitBin() } = {}) {
  if (!bin) return { error: "no git in the system's folders" };
  // The user's second config folder too (it may set core.hooksPath): reading settings runs nothing.
  const env = { ...cleanEnv(), HOME: home, XDG_CONFIG_HOME: home === userHome() && process.env.XDG_CONFIG_HOME ? process.env.XDG_CONFIG_HOME : join(home, ".config") };
  const r = spawnSync(bin, ["--git-dir", git.own, "config", "--get", "core.hooksPath"], { cwd: "/", encoding: "utf8", timeout: 10_000, env });
  const v = String(r.stdout ?? "").trim();
  if (r.status === 1 && !v) return { dir: join(git.shared, "hooks") };
  if (r.status !== 0 || !v) return { error: String(r.stderr || r.error?.message || `git config exit ${r.status}`).trim() };
  return { custom: v.startsWith("~/") ? join(home, v.slice(2)) : isAbsolute(v) ? v : resolve(git.top, v) };
}

// The hook file now there, from one handle that never follows a link and never waits on a pipe:
// null when there is none, { text, exec } for a regular file, { other: true } for anything else
// (a link, a folder, a huge file), which is someone else's hook and is moved aside, never read.
const hookFile = (file) => {
  let fd;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
  } catch (e) {
    return e?.code === "ENOENT" ? null : { other: true };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 1_000_000) return { other: true };
    return { text: readFileSync(fd, "utf8"), exec: (st.mode & 0o111) !== 0 };
  } catch {
    return { other: true };
  } finally {
    closeSync(fd);
  }
};

const lstatOrNull = (p) => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};

// One clone's dispatcher: { provider: "git", file, top, state, wrote } with state "wired",
// "missing" (not there yet; `write` false), "custom" (core.hooksPath names another folder: the
// check is not there and is never claimed there, since no reading of someone else's hook can show
// that it runs the check; `file` then names the folder), "conflict" (a hook of someone else is there and an earlier one is
// already kept aside: never moved over it, the owner merges the two) or "unreadable". Idempotent; a
// hook of anyone else is moved aside to run after the check, never deleted.
export function installCommitHook(git, { home = userHome(), write = true, node, script } = {}) {
  const where = hooksFolder(git, { home });
  const check = { node: node ?? nodeBin(), script: script ?? commitScript(home), home };
  if (where.error) return { provider: "git", file: git.shared, top: git.top, state: "unreadable", wrote: false };
  if (where.custom) return { provider: "git", file: where.custom, top: git.top, state: "custom", wrote: false };
  const file = join(where.dir, HOOK);
  const prior = `${file}${PRIOR_SUFFIX}`;
  const want = dispatcherText(check);
  const row = (state, wrote = false) => ({ provider: "git", file, top: git.top, state, wrote });
  const now0 = hookFile(file);
  if (now0?.text === want && now0.exec) return row("wired");
  const foreign = now0 && !(typeof now0.text === "string" && now0.text.includes(DISPATCH_MARK));
  if (foreign && lstatOrNull(prior)) return row("conflict");
  if (!write) return row("missing");
  try {
    mkdirSync(where.dir, { recursive: true });
    if (foreign) renameSync(file, prior);
    writeFileAtomic(file, want, 0o755);
    chmodSync(file, 0o755);
  } catch {
    return row("unreadable");
  }
  return row("wired", true);
}

// The clone a folder is in, when its origin is one of ours: its git folders, else null.
export function ourClone(path) {
  const git = gitFolders(String(path ?? ""));
  return git && checkoutAt(path) ? git : null;
}

// Our clones on this PC, one per shared git folder: the folders under ~/work, ~/Desktop, the
// marketplace clones and T3 Code's worktrees (whose clone is found through them).
export function ourClones({ home = userHome(), roots = null } = {}) {
  const tops = [];
  const under = (dir, depth) => {
    let names = [];
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of names) {
      if (!e.isDirectory() || e.name === "node_modules") continue;
      const p = join(dir, e.name);
      if (existsSync(join(p, ".git"))) tops.push(p);
      else if (depth > 1) under(p, depth - 1);
    }
  };
  for (const [dir, depth] of roots ?? [[join(home, "work"), 1], [join(home, "Desktop"), 1], [join(home, ".claude", "plugins", "marketplaces"), 1], [join(home, ".t3", "worktrees"), 2]]) under(dir, depth);
  const seen = new Map();
  for (const top of tops) {
    const git = ourClone(top);
    if (git && !seen.has(git.shared)) seen.set(git.shared, git.own === git.shared ? git : { ...git, own: git.shared, top: dirname(git.shared) });
  }
  return [...seen.values()];
}


// The Cookbook clone's git (sync, status): the shared mirror runner (recent-state.mjs gitAt:
// absolute git, fixed environment, the password database's home; review rev_8967d8e56714),
// output trimmed. Bound to the home whose Cookbook clone is checked: sync, status and their checks
// default to it with their own `home` (itself the password database's home unless a caller names
// one), so git reads that home's user config.
export const runGitAt = (home) => {
  const run = gitAt(home);
  return (cwd, args, timeout = 60_000) => {
    const r = run(cwd, args, {}, timeout);
    return { ...r, out: r.out.trim() };
  };
};

const realOrResolve = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const insideDir = (child, parent) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);

// Locate the `claude` CLI: check trusted fixed install paths first (hooks run with a short PATH),
// then absolute PATH entries outside the current working directory and marketplace clone so an
// untrusted checkout on PATH can never hijack `sync`.
export function findClaude({ home = userHome(), path = process.env.PATH ?? "", fixed = null, cwd = process.cwd() } = {}) {
  const seen = new Set();
  const trusted = Array.isArray(fixed) ? fixed : [join(home, ".local", "bin", "claude"), join(home, ".local", "lib", "t3cli", "node_modules", ".bin", "claude"), "/usr/local/bin/claude", "/usr/bin/claude"];
  const fromPath = String(path)
    .split(delimiter)
    .filter((d) => d && isAbsolute(d))
    .map((d) => join(d, "claude"));
  const cwdReal = cwd ? realOrResolve(cwd) : "";
  const homeReal = realOrResolve(home);
  const marketReal = realOrResolve(marketplace(home));
  // Skip cwd containment when cwd is '/' or home (e.g. cron / home-dir chats), so user-home
  // PATH installs (~/.nvm, ~/.npm-global, ~/.local/lib) still resolve; always reject the clone.
  const checkCwd = Boolean(cwdReal) && cwdReal !== sep && cwdReal !== homeReal;
  const check = (p, verifyOutside) => {
    if (!p || !isAbsolute(p) || seen.has(p)) return false;
    seen.add(p);
    try {
      const st = statSync(p);
      if (!st.isFile() || (st.mode & 0o111) === 0) return false;
      if (verifyOutside) {
        const real = realOrResolve(p);
        if ((checkCwd && insideDir(real, cwdReal)) || insideDir(real, marketReal)) return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  for (const p of trusted) if (check(p, false)) return p;
  for (const p of fromPath) if (check(p, true)) return p;
  return "";
}

// Fast-forward the marketplace clone to the landed head and update Claude Code's plugin
// (recipes/plugin-version.md). Never `claude plugin marketplace update`: it resets the clone to
// GitHub's frozen main. ok only when landedProblems finds nothing, so sync and status agree on
// every failure. { ok, lines }.
export function sync({ home = userHome(), path = process.env.PATH ?? "", fixed = null, cwd = process.cwd(), git = runGitAt(home), claude, exec = spawnSync } = {}) {
  const dir = marketplace(home);
  if (!existsSync(join(dir, ".git"))) return { ok: false, lines: [noClone(dir)] };
  const fail = (lines) => ({ ok: false, lines });
  const origin = originProblems(git, dir);
  if (origin.length) return fail(origin);
  const before = headOf(git, dir);
  const first = fetchLanded(git, dir);
  if (!first.fetched) return fail([`Cookbook clone: the fetch of origin ${LANDED_REF} failed; still at the old commit.`]);
  if (!first.sha) return fail([unknownLanded]);
  let landed = first.sha;
  if (!git(dir, ["merge", "-q", "--ff-only", landed]).ok) return fail([`Cookbook clone: could not fast-forward to origin/${LANDED_REF} (local commits or changes there); fix the clone by hand.`]);
  const after = headOf(git, dir);
  const lines = [before === after ? `Cookbook clone: already at the landed head ${after.slice(0, 12)}.` : `Cookbook clone: ${before.slice(0, 12)} -> ${after.slice(0, 12)} (Codex and Gemini read it from now on).`];
  restoreScripts(git, dir);
  // A clone that is not exactly at the landed head (a fast-forward can "succeed" with local commits
  // on top) or lacks the gate fails here, before any update: Codex and Gemini read this clone.
  const clone = cloneProblems({ home, git, mirror: landed });
  if (clone.length) return fail([...lines, ...clone]);
  // A PC without Claude Code has no plugin to update: the clone the Codex and Gemini hooks read is
  // landed and has both scripts, and that is all sync owes it.
  const bin = claude ? "" : findClaude({ home, path, fixed, cwd });
  if (!claude && !bin) {
    lines.push("Claude Code plugin: `claude` not found here; not updated.");
    return { ok: true, lines };
  }
  const run = claude ?? ((args) => {
    const r = exec(bin, args, { encoding: "utf8", timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] });
    return { ok: r.status === 0 };
  });
  // Claude Code installs the plugin from the repo and ref its marketplace record names. With no ref
  // it follows GitHub's frozen main: the update then clones the marketplace again from there, taking
  // away the gate the Codex and Gemini hooks run, and installs the old copy (laptop, Claude Code
  // 2.1.351, 17 December 2026). So the update runs only from a record naming our repo at
  // spine-mirror/main, and what it left is checked by landedProblems.
  const record = recordProblems(home);
  if (record.length) return fail([...lines, "Claude Code plugin: not updated.", ...record]);
  const updated = run(["plugin", "update", "cookbook@claude-cookbook"]);
  const now = headOf(git, dir);
  if (now !== landed) {
    // The update may have cloned the marketplace again, from another origin: never fetch from that.
    const moved = originProblems(git, dir);
    if (moved.length) return fail([...lines, `Cookbook clone: the plugin update moved it to ${String(now).slice(0, 12)}; not brought back.`, ...moved]);
    const again = fetchLanded(git, dir).sha;
    if (!again || !git(dir, ["merge", "-q", "--ff-only", again]).ok) {
      lines.push(`Cookbook clone: the plugin update moved it to ${String(now).slice(0, 12)} and it could not be brought back, so the Codex and Gemini hooks may have no gate to run. Fix it by hand: ${HAND_FIX(dir)}, then \`freshness-setup.mjs status\`.`);
      return fail(lines);
    }
    landed = again;
    lines.push(`Cookbook clone: the plugin update moved it to ${String(now).slice(0, 12)}; brought back to the landed head.`);
  }
  restoreScripts(git, dir);
  if (!updated.ok) {
    lines.push("Claude Code plugin: `claude plugin update cookbook@claude-cookbook` failed; run it by hand.");
    return fail([...lines, ...cloneProblems({ home, git, mirror: landed })]);
  }
  const left = landedProblems({ home, git, mirror: landed, claudeHere: true });
  if (left.length) return fail([...lines, ...left]);
  lines.push(`Claude Code plugin: updated to ${landed.slice(0, 12)}; new sessions load the landed copy (a running session keeps its own until it restarts).`);
  return { ok: true, lines };
}

const LANDED_REF = "spine-mirror/main";
export const MIRROR_REF = `refs/remotes/origin/${LANDED_REF}`;
export const EXPECTED_REPO = "TOKYO-BEANS/claude-cookbook";
const KNOWN = "~/.claude/plugins/known_marketplaces.json";
const INSTALLED = "~/.claude/plugins/installed_plugins.json";
const PIN_HOW = `Pin it once, then sync again: in ~/.claude/settings.json set extraKnownMarketplaces["claude-cookbook"].source to {"source": "github", "repo": "${EXPECTED_REPO}", "ref": "${LANDED_REF}"}, then run \`claude plugin marketplace add ${EXPECTED_REPO}@${LANDED_REF}\`; never \`claude plugin marketplace remove\` (it uninstalls the plugin) or \`marketplace update\`.`;
const SCRIPTS = [`plugins/cookbook/hooks/${GATE}`, "plugins/cookbook/hooks/freshness-commit.mjs"];

const headOf = (git, dir) => {
  const r = git(dir, ["rev-parse", "HEAD"]);
  return r.ok ? r.out : "";
};
// The landed head as the clone last fetched it ("" when unknown). Read only.
const mirrorOf = (git, dir) => {
  const r = git(dir, ["rev-parse", "--verify", "-q", `${MIRROR_REF}^{commit}`]);
  return r.ok ? r.out : "";
};
// Fetch the landed head into MIRROR_REF (an explicit refspec, so status reads what sync fetched).
// { fetched, sha }: sha "" when the fetch failed or left no readable MIRROR_REF.
const fetchLanded = (git, dir) => {
  const fetched = git(dir, ["fetch", "-q", "origin", `+refs/heads/${LANDED_REF}:${MIRROR_REF}`]).ok;
  return { fetched, sha: fetched ? mirrorOf(git, dir) : "" };
};
// Put back from HEAD a gate or commit script a plugin update took away (a tracked file only).
const restoreScripts = (git, dir) => {
  for (const rel of SCRIPTS) if (!existsSync(join(dir, rel))) git(dir, ["checkout", "HEAD", "--", rel]);
};

// The fix by hand that also updates MIRROR_REF, whatever fetch refspec the clone has.
const HAND_FIX = (dir) => `\`git -C ${quote(dir)} fetch origin +refs/heads/${LANDED_REF}:${MIRROR_REF} && git -C ${quote(dir)} merge --ff-only ${MIRROR_REF}\``;

// "owner/repo" of a GitHub repo, lowercased (GitHub names are case-insensitive); "" otherwise.
// A URL must name github.com itself over a transport that authenticates the server (https, ssh,
// or the scp form git@github.com:; never plaintext git:// or http://);
// a bare "owner/repo" counts only where `bare` says the field is one (a github record's repo).
const NAME = "([A-Za-z0-9_.-]+)\\/([A-Za-z0-9_.-]+?)(?:\\.git)?\\/?";
const GITHUB_URL = new RegExp(`^(?:(?:https|ssh)://(?:[^@/:]+(?::[^@/]*)?@)?github\\.com(?::\\d+)?/|(?:[^@/:]+@)?github\\.com:)${NAME}$`, "i");
const BARE = new RegExp(`^${NAME}$`);
export function githubRepo(value, { bare = false } = {}) {
  const v = String(value ?? "").trim();
  const m = GITHUB_URL.exec(v) ?? (bare ? BARE.exec(v) : null);
  return m && m[1] !== "." && m[1] !== ".." ? `${m[1]}/${m[2]}`.toLowerCase() : "";
}

// A URL as it may be printed: never a user name or token kept in it.
export function shownUrl(url) {
  const v = String(url ?? "");
  try {
    const u = new URL(v);
    if (u.host) return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    // not a URL with a scheme: the scp form user@host:path
  }
  return v.includes("@") ? `***@${v.slice(v.lastIndexOf("@") + 1)}` : v;
}

// The clone's origin must be our repo: Codex and Gemini run the gate from it as a trusted hook.
// Read as git fetches from it: `remote get-url --all` applies url.*.insteadOf rewrites (clone or
// user config) and lists every URL the remote has; exactly one, on github.com, is a pass.
function originProblems(git, dir) {
  const r = git(dir, ["remote", "get-url", "--all", "origin"]);
  const urls = r.ok ? r.out.split("\n").map((u) => u.trim()).filter(Boolean) : [];
  if (urls.length === 1 && githubRepo(urls[0]) === EXPECTED_REPO.toLowerCase()) {
    // An https fetch with TLS verification off (http.sslVerify, or http.<url>.sslVerify, in any
    // git config this clone reads) takes any server's word for the landed head: an honest
    // misconfiguration (a corporate network) that this check exists to catch.
    if (!/^https:/i.test(urls[0])) return [];
    const tls = git(dir, ["config", "--type=bool", "--get-urlmatch", "http.sslVerify", urls[0]]);
    if (!(tls.ok && tls.out === "false")) return [];
    return [`Cookbook clone: git fetches its origin with TLS verification off (http.sslVerify false for ${shownUrl(urls[0])}), so any server could hand it a gate. Turn it back on: \`git -C ${quote(dir)} config --show-origin --get-regexp 'http\\..*sslverify'\` shows where it is set; remove it there, then run \`freshness-setup.mjs sync\`.`];
  }
  const said = urls.length ? urls.map((u) => `"${shownUrl(u)}"`).join(" and ") : "not set";
  return [`Cookbook clone: its origin is ${said} as git fetches it (url.*.insteadOf applied), not only github.com/${EXPECTED_REPO}, so nothing is fetched from it and its gate is not ours. Point it back: \`git -C ${quote(dir)} remote set-url origin https://github.com/${EXPECTED_REPO}.git\`, remove any url.*.insteadOf that rewrites github.com and any second origin URL, then run \`freshness-setup.mjs sync\`.`];
}

const unknownLanded = `Cookbook clone: the landed head is unknown here (no ${MIRROR_REF} in it): run \`freshness-setup.mjs sync\`.`;

const noClone = (dir) => `Cookbook clone: none at ${dir}, so the Codex and Gemini hooks have no gate to run: add the marketplace (\`claude plugin marketplace add ${EXPECTED_REPO}@${LANDED_REF}\`), then run \`freshness-setup.mjs sync\`.`;
const gateGone = (home) => `gate: the script ${gateScript(home)} is not in the Cookbook clone, so the Codex and Gemini hooks start nothing: \`git -C ${quote(marketplace(home))} checkout HEAD -- ${SCRIPTS[0]}\` or run \`freshness-setup.mjs sync\`.`;
const commitGone = (home) => `git commit check: the script ${commitScript(home)} is not in the Cookbook clone yet: run \`freshness-setup.mjs sync\`.`;

// The clone every agent reads: there, exactly at the landed head (`mirror`), holding the gate and
// the commit check. One line per finding; [] is a pass. Read only.
export function cloneProblems({ home = userHome(), git = runGitAt(home), mirror = "" } = {}) {
  const dir = marketplace(home);
  if (!existsSync(join(dir, ".git"))) return [noClone(dir)];
  const out = originProblems(git, dir);
  const head = headOf(git, dir);
  if (!mirror) out.push(unknownLanded);
  else if (head !== mirror) out.push(`Cookbook clone: at ${head ? head.slice(0, 12) : "no commit"}, not the landed ${mirror.slice(0, 12)} (origin/${LANDED_REF}); local commits there, or a fast-forward that did not finish. Codex and Gemini read this clone, so it must sit exactly at the landed head: look at \`git -C ${quote(dir)} log --oneline ${MIRROR_REF}...HEAD\`, move any work elsewhere, then run \`freshness-setup.mjs sync\`.`);
  if (!existsSync(gateScript(home))) out.push(gateGone(home));
  if (!existsSync(commitScript(home))) out.push(commitGone(home));
  return out;
}

// Claude Code's marketplace record for the Cookbook must name our repo at spine-mirror/main.
export function recordProblems(home = userHome()) {
  const { repo, url, ref } = marketplaceRecord(home);
  const named = repo ? githubRepo(repo, { bare: true }) : githubRepo(url);
  const shown = repo || shownUrl(url);
  const wrong = [];
  if (named !== EXPECTED_REPO.toLowerCase()) wrong.push(`names ${shown ? `"${shown}"` : "no repo"}, not "${EXPECTED_REPO}"`);
  if (ref !== LANDED_REF) wrong.push(`follows ${ref ? `"${ref}"` : "GitHub's default branch, the frozen main"}, not "${LANDED_REF}"`);
  if (!wrong.length) return [];
  return [`Claude Code plugin: its marketplace record (${KNOWN}, "claude-cookbook") ${wrong.join(" and ")}, so an update would install another copy and reset this clone. ${PIN_HOW}`];
}

// Claude Code's user-scope install: the landed commit, in a folder that holds the plugin and the gate.
export function installProblems(home = userHome(), landed = "") {
  const { sha, path } = installedEntry(home);
  const again = `Run \`freshness-setup.mjs sync\` (or \`claude plugin update cookbook@claude-cookbook\`) again and look at ${INSTALLED}.`;
  if (!sha || sha !== landed) {
    const scoped = sha ? "" : " A project-scoped install is not what `claude plugin update` updates: install it at user scope (`claude plugin install cookbook@claude-cookbook --scope user`).";
    return [`Claude Code plugin: Claude Code records ${sha ? `commit ${sha.slice(0, 12)}` : "no installed commit"} at user scope (${INSTALLED}), not the landed ${String(landed).slice(0, 12)}; new Claude Code sessions would load that copy. ${again}${scoped}`];
  }
  const lacks = [];
  if (!path || !isAbsolute(path) || !existsSync(path)) lacks.push("is missing");
  else {
    if (!existsSync(join(path, ".claude-plugin", "plugin.json"))) lacks.push("holds no plugin (.claude-plugin/plugin.json)");
    if (!existsSync(join(path, "hooks", GATE))) lacks.push(`holds no gate (hooks/${GATE})`);
  }
  if (!lacks.length) return [];
  return [`Claude Code plugin: its install folder ${path || "(none named)"} (${INSTALLED}, installPath) ${lacks.join(" and ")}, so new Claude Code sessions would load no landed Cookbook. ${again}`];
}

// Everything sync must leave and status must find: the clone, and with Claude Code here its record
// and install. One line per finding; [] is a pass. Read only.
export function landedProblems({ home = userHome(), git = runGitAt(home), mirror = "", claudeHere = false } = {}) {
  const clone = cloneProblems({ home, git, mirror });
  if (!claudeHere) return clone;
  const head = headOf(git, marketplace(home));
  return [...clone, ...recordProblems(home), ...installProblems(home, mirror || head)];
}

// Repo, URL and ref of Claude Code's marketplace record for the Cookbook ("" each when none or unreadable).
export function marketplaceRecord(home = userHome()) {
  const r = readJson(join(home, ".claude", "plugins", "known_marketplaces.json"));
  const source = r.value?.["claude-cookbook"]?.source;
  // A github source names owner/repo; a git or url source names a URL (read for its github.com repo).
  const text = (v) => (typeof v === "string" ? v : "");
  return { repo: text(source?.repo), url: text(source?.url), ref: text(source?.ref) };
}

// The ref Claude Code's marketplace record for the Cookbook follows ("" when none or unreadable).
export const marketplaceRef = (home = userHome()) => marketplaceRecord(home).ref;

// What Claude Code says it installed for the Cookbook plugin at user scope, the install
// `claude plugin update` updates ("" each when there is none: another scope's entry never stands in).
export function installedEntry(home = userHome()) {
  const r = readJson(join(home, ".claude", "plugins", "installed_plugins.json"));
  const list = r.value?.plugins?.["cookbook@claude-cookbook"];
  const entry = Array.isArray(list) ? list.find((e) => e?.scope === "user") : null;
  return { sha: typeof entry?.gitCommitSha === "string" ? entry.gitCommitSha : "", path: typeof entry?.installPath === "string" ? entry.installPath : "" };
}

export const installedSha = (home = userHome()) => installedEntry(home).sha;

// What `install` (write) or `status` (look only) finds on this PC: the provider hooks, the commit
// check in every clone of ours, the scripts they start and Codex's trust. { lines, code }: code 1
// when anything is not in place (a gap is never a pass), else 0.
export async function report({ cmd = "status", home = userHome(), clones = null, askCodex = () => askCodexHooks({ home }) } = {}) {
  const write = cmd === "install";
  const lines = [];
  const rows = install({ home, write });
  for (const r of rows) lines.push(`${r.provider}: ${r.state}${r.wrote ? " (written)" : ""} ${r.file}`);
  // The commit check in every clone of ours on this PC.
  const commits = (clones ?? ourClones({ home })).map((git) => installCommitHook(git, { home, write }));
  for (const r of commits) {
    lines.push(`git commit check: ${r.state}${r.wrote ? " (written)" : ""} ${r.top} (${r.file})`);
    if (r.state === "custom") lines.push("  core.hooksPath (husky or the like) names that folder, so the commit check is not installed there and commits there are not measured; Spine's submit check still refuses a stale branch. A gap until the clone uses git's own hooks folder (recipes/freshness-commit.md).");
    if (r.state === "conflict") lines.push(`  a hook of someone else is there and an earlier one is already kept as ${r.file}${PRIOR_SUFFIX}: merge the two into ${r.file}${PRIOR_SUFFIX} by hand, remove ${r.file}, then run install again.`);
    if (r.state === "unreadable") lines.push("  its hooks folder or its settings could not be read or written: look at it by hand, then run status again.");
  }
  const scriptMissing = !existsSync(commitScript(home));
  if (scriptMissing) lines.push(commitGone(home));
  // The gate Codex and Gemini start: a hook that points at no file is a gate that is off.
  const gateMissing = rows.some((r) => ["codex", "gemini"].includes(r.provider) && r.state === "wired") && !existsSync(gateScript(home));
  if (gateMissing) lines.push(gateGone(home));
  const wired = rows.some((r) => r.provider === "codex" && r.state === "wired");
  const trust = wired ? codexTrust({ home, listed: await askCodex() }) : "trusted";
  if (trust === "none") lines.push("codex: NOT trusted, so Codex does not run the gate. Never an agent's own call: the owner opens `codex`, types /hooks and trusts the Cookbook freshness hook, or says yes to the exact hook line shown in a question (recipes/freshness-providers.md); again after the line changes.");
  if (trust === "recorded") lines.push("codex: a trust entry is there for the gate's own hooks, but Codex could not be asked whether it still fits them (is `codex` installed here?). Not proven: open `codex`, type /hooks and look.");
  if (wired && trust === "trusted") lines.push("codex: trusted (Codex lists both of the gate's hooks as trusted).");
  const gap = [...rows, ...commits].some((r) => ["missing", "unreadable", "custom", "conflict"].includes(r.state));
  return { lines, code: gap || scriptMissing || gateMissing || (cmd === "status" && trust !== "trusted") ? 1 : 0 };
}

// `status`: report's look plus the same read-only checks sync ends with (landedProblems, against
// the landed head the clone last fetched), so the two agree on every failure. { lines, code }.
export async function status({ home = userHome(), clones = null, askCodex, git = runGitAt(home), claudeHere = null, path = process.env.PATH ?? "", fixed = null, cwd = process.cwd() } = {}) {
  const r = await report({ cmd: "status", home, clones, ...(askCodex ? { askCodex } : {}) });
  const dir = marketplace(home);
  const mirror = existsSync(join(dir, ".git")) ? mirrorOf(git, dir) : "";
  const here = claudeHere ?? Boolean(findClaude({ home, path, fixed, cwd }));
  const problems = landedProblems({ home, git, mirror, claudeHere: here });
  return { lines: [...r.lines, ...problems.filter((l) => !r.lines.includes(l))], code: r.code || problems.length ? 1 : 0 };
}

const invoked = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(SELF) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
};

if (invoked()) {
  const cmd = process.argv[2];
  if (cmd === "sync") {
    const r = sync();
    process.stdout.write(`${r.lines.join("\n")}\n`);
    process.exitCode = r.ok ? 0 : 1;
  } else if (cmd === "install" || cmd === "status") {
    const r = cmd === "status" ? await status() : await report({ cmd });
    process.stdout.write(`${r.lines.join("\n")}\n`);
    process.exitCode = r.code;
  } else {
    process.stdout.write("Usage: freshness-setup.mjs sync | install | status\n");
    process.exitCode = 2;
  }
}
