#!/usr/bin/env node
// What changed lately in a repository, newest first, so a chat catches up before it reads older docs.
// See recipes/catch-up.md; recipes/model-budget.md points there for a provider back after a spent week.
//
//   node recent-state.mjs --repo <owner/name | name | path> [--days 7 | --since <ISO>] [--no-fetch]
//   node recent-state.mjs --all [--days 7 | --since <ISO>] [--no-fetch]
//
// One repo: the newest handoff entries (handoff/*.md and HANDOFF.md, by the date in the file name, else
// the last commit), the commits on origin/spine-mirror/main (else origin/main) with who made them (the
// Co-Authored-By trailer names Claude, Gemini or Codex), the chats on that project that are still
// open in T3 Code, and the live probe the repo declares (a line "Live probe: `<command>`" in its
// CLAUDE.md or AGENTS.md), printed only: this script never runs a repo's command. --all: one line per
// project with work in the window: "what happened while you were out".
// Git never runs in a project checkout: a checkout's .git/config (core.sshCommand, fsmonitor, hooks,
// includes, worktree config, extra origin URLs ...) can run commands, and guarding every key failed
// review twice (17 Dec 2026). The script reads its own bare, blobless mirror of
// https://github.com/TOKYO-BEANS/<name>.git in ~/.local/share/claude-cookbook/recent/mirrors/, which only
// it writes; the URL is built from the validated repo name alone.
// It prints at most 3,800 bytes, under context-mode's 4,096-byte cut, and writes the whole report to
// ~/.local/share/claude-cookbook/recent/; read that file with Read and offset/limit (never cut).
import { spawnSync } from "node:child_process";
import { accessSync, existsSync, constants as fsConstants, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PRINT_LIMIT = 3800;
const DAY = 86_400_000;
const HANDOFF_PATHS = ["HANDOFF.md", "handoff", "Notes/Handoff", "docs/handoff"];
const REFS = ["spine-mirror/main", "main", "HEAD"];
const PROBE_LINE = /^\s*[-*]?\s*\**Live probe:?\**:?\s*`([^`]+)`/im;

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const oneLine = (s, n = 140) => {
  const t = str(s).replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function sinceFrom({ days, since, now = Date.now() }) {
  if (since) {
    const t = Date.parse(since);
    if (!Number.isFinite(t)) throw new Error(`--since is not a date: ${since}`);
    return t;
  }
  const d = days === undefined ? 7 : Number(days);
  if (!Number.isFinite(d) || d <= 0) throw new Error(`--days must be a positive number: ${days}`);
  return now - d * DAY;
}

// The date a handoff file speaks for: a YYYY-MM-DD in its name wins over its last commit.
export function handoffDate(path, commitIso) {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(basename(str(path)));
  if (m && Number.isFinite(Date.parse(`${m[1]}T00:00:00Z`))) return m[1];
  return str(commitIso).slice(0, 10);
}

// Newest first. Every file dated in the window, and at least the `keep` newest, so an old-only
// repository still shows where its newest entry is.
export function pickHandoffs(files, sinceMs, keep = 3) {
  const sorted = [...files].filter((f) => f.date).sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path));
  const sinceDay = new Date(sinceMs).toISOString().slice(0, 10);
  return sorted.filter((f, i) => f.date >= sinceDay || i < keep).map((f) => ({ ...f, recent: f.date >= sinceDay }));
}

export function whoMade(trailers) {
  const t = str(trailers).toLowerCase();
  if (!t.trim()) return "no trailer";
  const names = [];
  if (t.includes("claude")) names.push("Claude");
  if (t.includes("gemini")) names.push("Gemini");
  if (t.includes("codex") || t.includes("gpt") || t.includes("openai")) names.push("Codex");
  return names.length ? names.join("+") : "other";
}

// git log --name-only with records split by \x1e. Spine lands commits with an empty message, so
// such a commit is named by its handoff file, else its first changed paths.
export function parseLog(out) {
  return str(out).split("\x1e").map((rec) => rec.trim()).filter(Boolean).map((rec) => {
    const [head, ...rest] = rec.split("\n");
    const [hash, date, author, subject, trailers] = head.split("\x1f");
    const paths = rest.map((l) => l.trim()).filter(Boolean);
    let what = str(subject).trim();
    if (!what) {
      const handoff = paths.find((p) => /(^|\/)(handoff|Handoff)\/.+\.md$/.test(p));
      what = handoff ? `(no message) ${handoff}` : `(no message) ${paths.slice(0, 2).join(", ")}${paths.length > 2 ? ` +${paths.length - 2} files` : ""}`;
    }
    return { hash, date, subject: what, who: str(trailers).trim() ? whoMade(trailers) : str(author) || "no trailer" };
  });
}

export function providerOf(instance) {
  const t = str(instance).toLowerCase();
  if (t.includes("claude")) return "Claude";
  if (t.includes("gemini") || t.includes("antigravity")) return "Gemini";
  if (t.includes("codex") || t.includes("openai")) return "Codex";
  return t ? "other" : "unknown";
}

export function probeFrom(texts) {
  for (const t of texts) {
    const m = PROBE_LINE.exec(str(t));
    if (m) return m[1].trim();
  }
  return null;
}

export function renderRepo(s) {
  const out = [`# Recent state: ${s.name} since ${s.since.slice(0, 10)} (ref ${s.ref}${s.fetched ? "" : ", not fetched"})`, ""];
  out.push("Read newest first: these entries and live state, then older docs.", "");
  if (s.unread?.length) out.push(`- COULD NOT READ ${s.unread.length} file(s) (offline, or fetch failed): ${s.unread.slice(0, 4).join(", ")}. Not the same as absent: run again without --no-fetch.`, "");
  out.push("## Handoff entries, newest first");
  if (!s.handoffs.length) out.push("- none found (HANDOFF.md, handoff/, Notes/Handoff/, docs/handoff/)");
  for (const h of s.handoffs) out.push(`- ${h.date} ${h.recent ? "" : "(older) "}${h.path}: ${oneLine(h.title, 110)}`);
  if (s.topEntry) out.push(`- HANDOFF.md top entry: ${oneLine(s.topEntry, 110)}${s.newestElsewhere ? ` (older than ${s.newestElsewhere}: read the newer files first)` : ""}`);
  out.push("", `## Chats on this project in T3 Code, open or active in the window (${s.chats.length})`);
  if (s.chatsError) out.push(`- not read: ${s.chatsError}`);
  else if (!s.chats.length) out.push("- none");
  for (const c of s.chats) out.push(`- ${c.updated.slice(0, 16)} [${c.provider ?? "?"}${c.open ? ", open" : ", settled"}] ${oneLine(c.title, 60)} (${c.id})`);
  out.push("", "## Live probe");
  if (s.unread?.some((f) => f === "CLAUDE.md" || f === "AGENTS.md")) out.push("- could not read CLAUDE.md/AGENTS.md (see above)");
  else if (!s.probe) out.push("- none declared (add a line \"Live probe: `<command>`\" to the repo's CLAUDE.md)");
  else out.push(`- declared, not run by this script: \`${oneLine(s.probe, 200)}\` (read it; run it yourself only if it is a read-only check such as dig or curl -sI)`);
  out.push("", `## Commits on ${s.ref} (${s.commits.length}${s.moreCommits ? "+" : ""}), newest first`);
  if (!s.commits.length) out.push("- none in the window");
  for (const c of s.commits) out.push(`- ${c.date} ${c.hash} [${c.who}] ${oneLine(c.subject, 100)}`);
  return out.join("\n");
}

export function renderAll(rows, sinceIso) {
  const out = [`# What happened since ${sinceIso.slice(0, 16)}: per project, commits, chats active in the window by provider, open chats`, ""];
  if (!rows.length) out.push("- nothing in the window");
  for (const r of rows) {
    if (r.error) {
      out.push(`- ${r.name}: ${r.error}`);
      continue;
    }
    const who = Object.entries(r.who ?? {}).map(([k, v]) => `${k} ${v}`).join(", ");
    const by = Object.entries(r.chatsBy ?? {}).map(([k, v]) => `${k} ${v}`).join(", ");
    out.push(`- ${r.name}: ${r.commits} commits${who ? ` (${who})` : ""}, chats active ${r.active ?? 0}${by ? ` (${by})` : ""}, ${r.open} open${r.newest ? `, newest handoff ${r.newest}` : ""}`);
  }
  out.push("", "Per repository: node recent-state.mjs --repo <name>");
  return out.join("\n");
}

// Stays under the cut: whole lines, then a pointer to the full file.
export function clipForPrint(text, file, limit = PRINT_LIMIT) {
  const tail = `\n… cut to ${limit} B. Full report: ${file} (Read with offset and limit).`;
  if (Buffer.byteLength(text) <= limit) return `${text}\nFull report: ${file}`;
  const lines = text.split("\n");
  let kept = "";
  for (const l of lines) {
    const next = kept ? `${kept}\n${l}` : l;
    if (Buffer.byteLength(next) + Buffer.byteLength(tail) > limit) break;
    kept = next;
  }
  return kept + tail;
}

// ---------- the I/O around it (injectable for tests) ----------
const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=user"];
// Every git call: the script's own overrides first, no system config, no prompt.
// offline: blobs a blobless mirror lacks are not fetched on demand (--no-fetch means no network).
export function gitInvocation(args, env = process.env, { offline = false } = {}) {
  const extra = offline ? { GIT_NO_LAZY_FETCH: "1" } : {};
  return { argv: [...SAFE_GIT, ...args], env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", ...extra } };
}
// Git by an absolute path from the system's own folders, never the caller's PATH (a commit hook
// gets git's, with the checkout's environment around it); null when none is there, and then
// nothing is measured ("not known"). Linux and macOS only: on other systems nothing is found.
const GIT_PATHS = ["/usr/bin/git", "/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"];
export function gitBin(paths = GIT_PATHS) {
  for (const p of paths) {
    try {
      accessSync(p, fsConstants.X_OK);
      return p;
    } catch {
      // not here
    }
  }
  return null;
}

// The user's home folder from the password database, never the caller's HOME: the mirror's path and
// git's user config follow it, so a commit run with another HOME cannot measure against a mirror
// it filled (review rev_b40c988139db). Only where this user has no entry there (some containers)
// does the environment's absolute HOME stand in: a residual of the same class as a per-call hooks
// redirect (recipes/freshness-commit.md, threat model). Neither: an error, never a relative path.
// `info` and `env` are seams for tests.
export function userHome({ info = userInfo, env = process.env } = {}) {
  try {
    const h = info().homedir;
    if (typeof h === "string" && isAbsolute(h)) return h;
  } catch {
    // no entry for this user
  }
  const h = env.HOME;
  if (typeof h === "string" && isAbsolute(h)) return h;
  throw new Error("no home folder: no entry in the password database and no absolute HOME");
}

// The one environment git gets wherever it writes or reads the shared mirror: `home` (the user's,
// from the password database) and the caller's login, language, ssh agent and gh folder
// (credentials only: a server is still checked against known_hosts and the system's
// certificates), and a fixed PATH that starts with the folder of the git that runs (its credential
// helpers sit beside it); nothing else of the caller's. Not kept, as each can point the fetch at
// another server or certificate and so write a false landed head that other chats then read:
// HOME, git's own variables, XDG_CONFIG_HOME (a second user config), proxy and certificate
// variables (a fetch behind a proxy is then "not known").
const KEEP_ENV = ["USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SSH_AUTH_SOCK", "XDG_RUNTIME_DIR", "GH_CONFIG_DIR"];
const FIXED_PATH = ["/usr/local/bin", "/usr/bin", "/bin"];
export function cleanEnv(env = process.env, { home = userHome(), bin = "" } = {}) {
  const dirs = [...new Set([...(isAbsolute(str(bin)) ? [dirname(bin)] : []), ...FIXED_PATH])];
  const out = { PATH: dirs.join(":"), HOME: home };
  for (const k of KEEP_ENV) if (typeof env[k] === "string") out[k] = env[k];
  return out;
}

// The git runner of every writer and reader of the shared mirror: git by absolute path (gitBin)
// with cleanEnv for `home`. `objects` lends a checkout's object files (data, never settings).
// `spawn`, `find` and `env` are seams for tests. No git in the system's folders: { ok: false,
// nogit: true }, nothing started.
export function gitAt(home = userHome(), { spawn = spawnSync, find = gitBin, env = process.env, timeoutMs = 120_000, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return (cwd, args, opts = {}, timeout = timeoutMs) => {
    const bin = find();
    if (!bin) return { ok: false, out: "", nogit: true };
    const { argv, env: childEnv } = gitInvocation(args, cleanEnv(env, { home, bin }), opts);
    if (opts.objects) childEnv.GIT_ALTERNATE_OBJECT_DIRECTORIES = opts.objects;
    const r = spawn(bin, argv, { cwd, encoding: "utf8", timeout, maxBuffer, env: childEnv });
    return { ok: r.status === 0, out: str(r?.stdout) };
  };
}

async function realChats(home) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, ".t3", "userdata", "statev2.sqlite"), { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT t.thread_id AS id, t.title AS title, t.updated_at AS updated, t.payload_json AS payload, t.provider_instance_id AS instance, p.workspace_root AS root, p.title AS project
         FROM orchestration_v2_projection_threads t JOIN projection_projects p ON p.project_id = t.project_id
         WHERE t.archived_at IS NULL AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
      )
      .all();
    return rows
      .map((r) => {
        let pj = {};
        try {
          pj = JSON.parse(r.payload);
        } catch {
          // a bad row is skipped as settled
          pj = { settledAt: "?" };
        }
        const settled = pj.settledOverride !== "unsettled" && (pj.settledAt || pj.settledOverride === "settled");
        return { id: str(r.id), title: str(r.title), updated: str(r.updated), root: str(r.root), project: str(r.project), open: !settled, child: Boolean(pj.parentThreadId), provider: providerOf(pj.modelSelection?.instanceId ?? r.instance) };
      })
      .filter((c) => !c.child);
  } finally {
    db.close();
  }
}

// The repository's name: "TOKYO-BEANS/<name>", "<name>", or a path whose last part is the name.
export function repoName(repo) {
  const r = str(repo).trim().replace(/\/+$/, "");
  if (!r) return null;
  const parts = r.split("/");
  const name = parts.pop();
  if (!isAbsolute(r) && parts.length === 1 && parts[0].toLowerCase() !== "tokyo-beans") return null;
  if (!isAbsolute(r) && parts.length > 1) return null;
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== ".." ? name : null;
}

// A T3 project whose folder is <home>/work/<name> or <home>/Desktop/<name>, as its repository name.
export function projectName(root, home) {
  const d = resolve(str(root));
  return [join(home, "work"), join(home, "Desktop")].includes(dirname(d)) ? repoName(basename(d)) : null;
}

const SOURCE = (name, { ssh = false } = {}) => (ssh ? `git@github.com:TOKYO-BEANS/${name}.git` : `https://github.com/TOKYO-BEANS/${name}.git`);
const ORIGIN = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)TOKYO-BEANS\/([A-Za-z0-9._-]+?)(\.git)?$/i;

// The origin a checkout claims, read as text from its .git/config (git is never run there). Only a
// single github.com/TOKYO-BEANS/<name> URL counts: { name, ssh }, else null.
export function originOf(root, { readFile = (f) => readFileSync(f, "utf8") } = {}) {
  let text;
  try {
    text = readFile(join(root, ".git", "config"));
  } catch {
    return null;
  }
  const urls = [];
  let inOrigin = false;
  for (const raw of str(text).split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[remote\s+"origin"\]$/i.test(line);
    else if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/i.exec(line);
      if (m) urls.push(m[1].trim());
    }
  }
  if (urls.length !== 1) return null;
  const m = ORIGIN.exec(urls[0]);
  return m ? { name: m[2], ssh: !urls[0].startsWith("https://") } : null;
}

const NO_GIT = `no git in the system's folders (${GIT_PATHS.join(", ")}), so nothing could be read`;

// The script's own mirror: cloned once (bare, no blobs until read), fetched on each run.
export function ensureMirror({ name, home, fetch = true, ssh = false, git = gitAt(home), exists = existsSync, mkdir = mkdirSync, source = SOURCE }) {
  const root = join(home, ".local", "share", "claude-cookbook", "recent", "mirrors");
  const dir = join(root, `${name}.git`);
  if (!exists(dir)) {
    if (!fetch) return { error: "no mirror yet: run once without --no-fetch" };
    mkdir(root, { recursive: true });
    const url = source(name, { ssh });
    const c = git(root, ["clone", "-q", "--bare", "--filter=blob:none", "--no-tags", url, dir]);
    return c.ok ? { dir, fetched: true } : { error: c.nogit ? NO_GIT : `clone of ${url} failed` };
  }
  // Not fetching (--no-fetch, a fresh fetch kept): one cheap probe, so a missing git is said on
  // every path, never read as an empty history ("nothing happened"; review rev_d3789ac22099).
  const f = fetch ? git(dir, ["fetch", "-q", "--prune", "--no-tags", "origin", "+refs/heads/*:refs/heads/*"]) : git(dir, ["rev-parse", "-q", "--git-dir"], { offline: true });
  if (f.nogit) return { error: NO_GIT };
  return { dir, fetched: fetch && f.ok };
}

export function repoState({ dir, name, sinceMs, fetched = false, offline = false, git: rawGit = gitAt() }) {
  const git = (cwd, args) => rawGit(cwd, args, { offline });
  const unread = [];
  const show = (ref, path) => {
    const r = git(dir, ["show", `${ref}:${path}`]);
    if (!r.ok) unread.push(path);
    return r.ok ? r.out : "";
  };
  const ref = REFS.find((r) => git(dir, ["rev-parse", "-q", "--verify", `${r}^{commit}`]).ok) ?? "HEAD";
  const sinceIso = new Date(sinceMs).toISOString();
  const log = git(dir, ["log", `--since=${sinceIso}`, "-n", "31", "--name-only", "--format=\x1e%h%x1f%cs%x1f%an%x1f%s%x1f%(trailers:key=Co-Authored-By,valueonly,separator=%x2C)", ref]).out;
  const all = parseLog(log);
  const listed = git(dir, ["ls-tree", "-r", "--name-only", ref, "--", ...HANDOFF_PATHS]).out.split("\n").filter((p) => p.endsWith(".md"));
  const files = listed.filter((p) => p !== "HANDOFF.md").map((path) => {
    const named = handoffDate(path, "");
    const date = named || handoffDate(path, git(dir, ["log", "-1", "--format=%cI", ref, "--", path]).out.trim());
    return { path, date };
  });
  const picked = pickHandoffs(files, sinceMs).slice(0, 12).map((f) => {
    const body = show(ref, f.path);
    const title = body.split("\n").find((l) => l.trim()) ?? "";
    return { ...f, title: title.replace(/^#+\s*/, "") };
  });
  let topEntry = null;
  let newestElsewhere = null;
  if (listed.includes("HANDOFF.md")) {
    const body = show(ref, "HANDOFF.md");
    topEntry = (body.split("\n").find((l) => /^##\s/.test(l)) ?? "").replace(/^#+\s*/, "") || null;
    const topDate = /(\d{1,2} \w+ \d{4}|\d{4}-\d{2}-\d{2})/.exec(topEntry ?? "")?.[1];
    const topMs = topDate ? Date.parse(topDate) : NaN;
    if (picked[0] && Number.isFinite(topMs) && Date.parse(picked[0].date) > topMs) newestElsewhere = picked[0].date;
  }
  const present = git(dir, ["ls-tree", "--name-only", ref, "--", "CLAUDE.md", "AGENTS.md"]).out.split("\n").filter(Boolean);
  const docs = present.map((p) => show(ref, p));
  return { name, since: sinceIso, ref, fetched, unread, commits: all.slice(0, 30), moreCommits: all.length > 30, handoffs: picked, topEntry, newestElsewhere, probe: probeFrom(docs) };
}

const flag = (argv, name) => {
  const at = argv.indexOf(name);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1] : undefined;
};

// `refsFresh` (in-process only, from freshness.mjs): the caller fetched this repository's
// mirror itself a moment ago, so the branch tips are not fetched a second time; files are still
// read online (a blobless mirror fetches each new file on first read), unlike --no-fetch (why,
// 17 December 2026, duplicate-work audit #7: one catch-up fetched the same mirror twice).
export async function run({ argv, now = Date.now(), home = userHome(), git = gitAt(home), chats = realChats, write = writeFileSync, mkdir = mkdirSync, exists = existsSync, source = SOURCE, readFile = (f) => readFileSync(f, "utf8"), refsFresh = false }) {
  const sinceMs = sinceFrom({ days: flag(argv, "--days"), since: flag(argv, "--since"), now });
  const fetch = !argv.includes("--no-fetch");
  const outDir = join(home, ".local", "share", "claude-cookbook", "recent");
  const stamp = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  let text;
  let name;
  if (argv.includes("--all")) {
    name = "all";
    let threads;
    try {
      threads = await chats(home);
    } catch (e) {
      const why = oneLine(e?.message ?? e, 120);
      const msg = `# What happened: NOT KNOWN\n\n- T3 Code's chat database could not be read (${why}), so the project list is unknown. This is not "nothing happened". Check each repo with --repo <name>.`;
      return { code: 1, out: msg };
    }
    const byName = new Map();
    for (const t of threads) {
      const n = projectName(t.root, home);
      if (n) byName.set(n, [...(byName.get(n) ?? []), t]);
    }
    const rows = [];
    for (const [n, list] of byName) {
      const project = list[0].project || n;
      const origin = originOf(list[0].root, { readFile });
      if (!origin || origin.name.toLowerCase() !== n.toLowerCase()) {
        // Named, never dropped: a project that vanished would read as "nothing happened".
        const why = exists(join(list[0].root, ".git")) ? `its .git/config names no single github.com/TOKYO-BEANS/${n} origin` : "no git checkout there";
        rows.push({ name: project, error: `not read: ${why}` });
        continue;
      }
      const m = ensureMirror({ name: n, home, fetch, ssh: origin.ssh, git, exists, mkdir, source });
      if (m.error) {
        rows.push({ name: project, error: `not read: ${m.error}` });
        continue;
      }
      const s = repoState({ dir: m.dir, name: n, sinceMs, fetched: m.fetched, offline: !fetch, git });
      const open = list.filter((t) => t.open).length;
      const active = list.filter((t) => Date.parse(t.updated) >= sinceMs);
      if (!s.commits.length && !open && !active.length) continue;
      const chatsBy = {};
      for (const t of active) chatsBy[t.provider] = (chatsBy[t.provider] ?? 0) + 1;
      const who = {};
      for (const c of s.commits) who[c.who] = (who[c.who] ?? 0) + 1;
      rows.push({ name: project, commits: s.commits.length + (s.moreCommits ? 1 : 0), who, open, active: active.length, chatsBy, newest: s.handoffs[0]?.date ?? null });
    }
    rows.sort((a, b) => (b.commits ?? -1) - (a.commits ?? -1) || a.name.localeCompare(b.name));
    text = renderAll(rows, new Date(sinceMs).toISOString());
  } else {
    const n = repoName(flag(argv, "--repo"));
    if (!n) return { code: 2, out: "Usage: recent-state.mjs --repo <TOKYO-BEANS/name | name> | --all [--days N | --since ISO] [--no-fetch]" };
    const checkout = [join(home, "work", n), join(home, "Desktop", n)].find((d) => exists(join(d, ".git")));
    const origin = checkout ? originOf(checkout, { readFile }) : null;
    if (checkout && (!origin || origin.name.toLowerCase() !== n.toLowerCase())) return { code: 1, out: `${n}: not read, the checkout ${checkout} has no single github.com/TOKYO-BEANS/${n} origin.` };
    const skipTips = fetch && refsFresh === true && exists(join(home, ".local", "share", "claude-cookbook", "recent", "mirrors", `${n}.git`));
    const m = ensureMirror({ name: n, home, fetch: fetch && !skipTips, ssh: Boolean(origin?.ssh), git, exists, mkdir, source });
    if (m.error) return { code: 1, out: `${n}: not read, ${m.error}.` };
    const s = repoState({ dir: m.dir, name: n, sinceMs, fetched: m.fetched || skipTips, offline: !fetch, git });
    try {
      s.chats = (await chats(home))
        .filter((c) => projectName(c.root, home) === n && (c.open || Date.parse(c.updated) >= sinceMs))
        .sort((a, b) => b.updated.localeCompare(a.updated))
        .slice(0, 6);
    } catch (e) {
      s.chats = [];
      s.chatsError = oneLine(e?.message ?? e, 80);
    }
    name = s.name;
    text = renderRepo(s);
  }
  const file = join(outDir, `${name}-${stamp}.md`);
  mkdir(outDir, { recursive: true });
  write(file, `${text}\n`);
  return { code: 0, out: clipForPrint(text, file) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { code, out } = await run({ argv: process.argv.slice(2) });
    process.stdout.write(`${out}\n`);
    process.exitCode = code;
  } catch (e) {
    process.stderr.write(`recent-state: ${e?.message ?? e}\n`);
    process.exitCode = 2;
  }
}
