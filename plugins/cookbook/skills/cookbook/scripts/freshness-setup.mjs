#!/usr/bin/env node
// Freshness, the parts that change this PC (recipes/freshness.md):
//
//   node freshness-setup.mjs sync      fast-forward the Cookbook clone every agent reads to the
//                                      landed head, then update Claude Code's installed plugin
//   node freshness-setup.mjs install   wire the freshness gate into Codex (~/.codex/hooks.json)
//                                      and Gemini (~/.gemini/config/hooks.json, linked into the
//                                      folder T3 Code starts Antigravity with); Claude Code gets
//                                      it from the plugin's own hooks.json
//   node freshness-setup.mjs status    say per provider whether the gate is wired, and whether
//                                      Codex has the owner's trust for it; exit 1 if not
//
// `install` keeps every hook that is not this gate's and writes nothing when nothing changes.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "./lib/atomic-io.mjs";
import { marketplace } from "./freshness.mjs";
import { gitInvocation } from "./recent-state.mjs";

const SELF = fileURLToPath(import.meta.url);
const GATE = "freshness-gate.mjs";
export const GEMINI_HOOK = "cookbook-freshness";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const quote = (v) => `'${String(v).replaceAll("'", "'\\''")}'`;

// The gate as each provider starts it: always the copy in the clone the sync keeps landed, by
// absolute paths (a hook gets a short PATH).
export function gateCommand(provider, { home = homedir(), node = existsSync("/usr/bin/node") ? "/usr/bin/node" : process.execPath } = {}) {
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
export function withGeminiGate(current, command) {
  const handler = { type: "command", command, timeout: 60 };
  return {
    ...(isObject(current) ? current : {}),
    [GEMINI_HOOK]: {
      SessionStart: [handler],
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
    symlinkSync(target, file);
    return row("wired", true);
  });
}

// Per provider: { provider, file, state: "wired" | "missing" | "absent" | "unreadable", wrote }.
// "absent": that provider is not set up on this PC (no folder of its own), so nothing is written.
export function install({ home = homedir(), write = true, node } = {}) {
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
// `hooks.state."<hooks file>:<event>:..."` table in ~/.codex/config.toml. Read only: the trust is
// the owner's to give, never written from here. "recorded" does not prove the hash still fits
// (Codex asks again when the hook's line changes); "none" proves the gate does not run in Codex.
export function codexTrust({ home = homedir() } = {}) {
  let text = "";
  try {
    text = readFileSync(join(home, ".codex", "config.toml"), "utf8");
  } catch {
    return "none";
  }
  const file = TARGETS.codex.file(home);
  return ["pre_tool_use", "user_prompt_submit"].every((event) => text.includes(`[hooks.state."${file}:${event}:`)) ? "recorded" : "none";
}

function runGit(cwd, args, timeout = 60_000) {
  const { argv, env } = gitInvocation(args);
  const r = spawnSync("git", argv, { cwd, encoding: "utf8", timeout, env });
  return { ok: r.status === 0, out: String(r.stdout ?? "").trim() };
}

// Fast-forward the marketplace clone to the landed head and update Claude Code's plugin
// (recipes/plugin-version.md). Never `claude plugin marketplace update`: it resets the clone to
// GitHub's frozen main. { ok, lines }.
export function sync({ home = homedir(), git = runGit, claude } = {}) {
  const dir = marketplace(home);
  if (!existsSync(join(dir, ".git"))) return { ok: false, lines: [`Cookbook clone: none at ${dir}; nothing to sync.`] };
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  if (!git(dir, ["fetch", "-q", "origin", "spine-mirror/main"]).ok) return { ok: false, lines: ["Cookbook clone: the fetch of origin spine-mirror/main failed; still at the old commit."] };
  if (!git(dir, ["merge", "-q", "--ff-only", "FETCH_HEAD"]).ok) return { ok: false, lines: ["Cookbook clone: could not fast-forward to origin/spine-mirror/main (local commits or changes there); fix the clone by hand."] };
  const after = git(dir, ["rev-parse", "HEAD"]).out;
  const lines = [before === after ? `Cookbook clone: already at the landed head ${after.slice(0, 12)}.` : `Cookbook clone: ${before.slice(0, 12)} -> ${after.slice(0, 12)} (Codex and Gemini read it from now on).`];
  const run = claude ?? ((args) => {
    const bin = [join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/usr/bin/claude"].find((p) => existsSync(p));
    if (!bin) return { ok: false, missing: true };
    const r = spawnSync(bin, args, { encoding: "utf8", timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] });
    return { ok: r.status === 0 };
  });
  const updated = run(["plugin", "update", "cookbook@claude-cookbook"]);
  lines.push(updated.ok ? "Claude Code plugin: updated; new sessions load the landed copy (a running session keeps its own until it restarts)." : updated.missing ? "Claude Code plugin: `claude` not found here; not updated." : "Claude Code plugin: `claude plugin update cookbook@claude-cookbook` failed; run it by hand.");
  return { ok: updated.ok || updated.missing === true, lines };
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
    const rows = install({ write: cmd === "install" });
    for (const r of rows) process.stdout.write(`${r.provider}: ${r.state}${r.wrote ? " (written)" : ""} ${r.file}\n`);
    const untrusted = rows.some((r) => r.provider === "codex" && r.state === "wired") && codexTrust() === "none";
    if (untrusted) process.stdout.write("codex: NOT trusted yet, so Codex does not run the gate. The owner's step, never an agent's: open `codex`, type /hooks, trust the Cookbook freshness hook (again after its line changes).\n");
    process.exitCode = rows.some((r) => r.state === "missing" || r.state === "unreadable") || (cmd === "status" && untrusted) ? 1 : 0;
  } else {
    process.stdout.write("Usage: freshness-setup.mjs sync | install | status\n");
    process.exitCode = 2;
  }
}
