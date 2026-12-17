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
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve, sep } from "node:path";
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
// `hooks.state."<hooks file>:<event>:<group>:<hook>"` table in ~/.codex/config.toml, with the hash
// of the hook's line. Read only: the trust is the owner's to give, never written from here.

// The trust keys of the gate's own two entries, by where they stand in ~/.codex/hooks.json
// (another hook may stand before them), or null when the gate is not in that file.
export function codexGateKeys({ home = homedir() } = {}) {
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
export function codexTrust({ home = homedir(), listed = null } = {}) {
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
export function askCodexHooks({ home = homedir(), bin = "codex", timeoutMs = 20_000 } = {}) {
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

function runGit(cwd, args, timeout = 60_000) {
  const { argv, env } = gitInvocation(args);
  const r = spawnSync("git", argv, { cwd, encoding: "utf8", timeout, env });
  return { ok: r.status === 0, out: String(r.stdout ?? "").trim() };
}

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
export function findClaude({ home = homedir(), path = process.env.PATH ?? "", fixed = null, cwd = process.cwd() } = {}) {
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
// GitHub's frozen main. { ok, lines }.
export function sync({ home = homedir(), path = process.env.PATH ?? "", fixed = null, cwd = process.cwd(), git = runGit, claude, exec = spawnSync } = {}) {
  const dir = marketplace(home);
  if (!existsSync(join(dir, ".git"))) return { ok: false, lines: [`Cookbook clone: none at ${dir}; nothing to sync.`] };
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  if (!git(dir, ["fetch", "-q", "origin", "spine-mirror/main"]).ok) return { ok: false, lines: ["Cookbook clone: the fetch of origin spine-mirror/main failed; still at the old commit."] };
  if (!git(dir, ["merge", "-q", "--ff-only", "FETCH_HEAD"]).ok) return { ok: false, lines: ["Cookbook clone: could not fast-forward to origin/spine-mirror/main (local commits or changes there); fix the clone by hand."] };
  const after = git(dir, ["rev-parse", "HEAD"]).out;
  const lines = [before === after ? `Cookbook clone: already at the landed head ${after.slice(0, 12)}.` : `Cookbook clone: ${before.slice(0, 12)} -> ${after.slice(0, 12)} (Codex and Gemini read it from now on).`];
  const run = claude ?? ((args) => {
    const bin = findClaude({ home, path, fixed, cwd });
    if (!bin) return { ok: false, missing: true };
    const r = exec(bin, args, { encoding: "utf8", timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] });
    return { ok: r.status === 0 };
  });
  const gateFile = join(dir, "plugins", "cookbook", "hooks", GATE);
  const hadGate = existsSync(gateFile);
  const updated = run(["plugin", "update", "cookbook@claude-cookbook"]);
  lines.push(updated.ok ? "Claude Code plugin: updated; new sessions load the landed copy (a running session keeps its own until it restarts)." : updated.missing ? "Claude Code plugin: `claude` not found here; not updated." : "Claude Code plugin: `claude plugin update cookbook@claude-cookbook` failed; run it by hand.");
  // Claude Code's plugin update can clone the marketplace again from GitHub's frozen main (laptop,
  // Claude Code 2.1.351, 17 December 2026): that takes away the gate the Codex and Gemini hooks run.
  // So the clone is looked at again after it and brought back to the landed head.
  const reset = git(dir, ["rev-parse", "HEAD"]).out;
  if (reset === after && (!hadGate || existsSync(gateFile))) return { ok: updated.ok || updated.missing === true, lines };
  const back = git(dir, ["fetch", "-q", "origin", "spine-mirror/main"]).ok && git(dir, ["merge", "-q", "--ff-only", "FETCH_HEAD"]).ok;
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  if (!back || (hadGate && !existsSync(gateFile))) {
    lines.push(`Cookbook clone: the plugin update reset it to ${String(reset).slice(0, 12)} and it could not be brought back, so the Codex and Gemini hooks have no gate to run. Fix it by hand: \`git -C ${quote(dir)} fetch origin spine-mirror/main && git -C ${quote(dir)} merge --ff-only FETCH_HEAD\`, then \`freshness-setup.mjs status\`.`);
    return { ok: false, lines };
  }
  const cached = existsSync(join(home, ".claude", "plugins", "cache", "claude-cookbook", "cookbook", String(head).slice(0, 12)));
  lines.push(`Cookbook clone: the plugin update reset it to ${String(reset).slice(0, 12)}; brought back to ${String(head).slice(0, 12)}.${cached ? "" : " Claude Code's own plugin copy may be the older one: look in ~/.claude/plugins/cache/claude-cookbook/cookbook/."}`);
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
    const wired = rows.some((r) => r.provider === "codex" && r.state === "wired");
    const trust = wired ? codexTrust({ listed: await askCodexHooks() }) : "trusted";
    const untrusted = trust !== "trusted";
    if (trust === "none") process.stdout.write("codex: NOT trusted, so Codex does not run the gate. Never an agent's own call: the owner opens `codex`, types /hooks and trusts the Cookbook freshness hook, or says yes to the exact hook line shown in a question (recipes/freshness-providers.md); again after the line changes.\n");
    if (trust === "recorded") process.stdout.write("codex: a trust entry is there for the gate's own hooks, but Codex could not be asked whether it still fits them (is `codex` installed here?). Not proven: open `codex`, type /hooks and look.\n");
    if (wired && trust === "trusted") process.stdout.write("codex: trusted (Codex lists both of the gate's hooks as trusted).\n");
    process.exitCode = rows.some((r) => r.state === "missing" || r.state === "unreadable") || (cmd === "status" && untrusted) ? 1 : 0;
  } else {
    process.stdout.write("Usage: freshness-setup.mjs sync | install | status\n");
    process.exitCode = 2;
  }
}
