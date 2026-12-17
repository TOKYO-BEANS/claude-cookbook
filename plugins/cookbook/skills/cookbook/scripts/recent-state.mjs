#!/usr/bin/env node
// What changed lately in a repository, newest first, so a chat catches up before it reads older docs.
// See recipes/catch-up.md; recipes/model-budget.md points there for a provider back after a spent week.
//
//   node recent-state.mjs --repo <owner/name | name | path> [--days 7 | --since <ISO>] [--no-fetch] [--probe]
//   node recent-state.mjs --all [--days 7 | --since <ISO>] [--no-fetch]
//
// One repo: the newest handoff entries (handoff/*.md and HANDOFF.md, by the date in the file name, else
// the last commit), the commits on origin/spine-mirror/main (else origin/main) with who made them (the
// Co-Authored-By trailer names Claude, Gemini or Codex), the chats on that project that are still
// open in T3 Code, and the live probe the repo declares (a line "Live probe: `<command>`" in its
// CLAUDE.md or AGENTS.md). --probe runs that command (30 s). --all: one line per project with work in
// the window: "what happened while you were out".
// It prints at most 3,800 bytes, under context-mode's 4,096-byte cut, and writes the whole report to
// ~/.local/share/claude-cookbook/recent/; read that file with Read and offset/limit (never cut).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PRINT_LIMIT = 3800;
const DAY = 86_400_000;
const HANDOFF_PATHS = ["HANDOFF.md", "handoff", "Notes/Handoff", "docs/handoff"];
const REFS = ["origin/spine-mirror/main", "origin/main", "HEAD"];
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
  out.push("## Handoff entries, newest first");
  if (!s.handoffs.length) out.push("- none found (HANDOFF.md, handoff/, Notes/Handoff/, docs/handoff/)");
  for (const h of s.handoffs) out.push(`- ${h.date} ${h.recent ? "" : "(older) "}${h.path}: ${oneLine(h.title, 110)}`);
  if (s.topEntry) out.push(`- HANDOFF.md top entry: ${oneLine(s.topEntry, 110)}${s.newestElsewhere ? ` (older than ${s.newestElsewhere}: read the newer files first)` : ""}`);
  out.push("", `## Chats on this project in T3 Code, open or active in the window (${s.chats.length})`);
  if (s.chatsError) out.push(`- not read: ${s.chatsError}`);
  else if (!s.chats.length) out.push("- none");
  for (const c of s.chats) out.push(`- ${c.updated.slice(0, 16)} [${c.provider ?? "?"}${c.open ? ", open" : ", settled"}] ${oneLine(c.title, 70)} (${c.id})`);
  out.push("", "## Live probe");
  if (!s.probe) out.push("- none declared (add a line \"Live probe: `<command>`\" to the repo's CLAUDE.md)");
  else if (s.probeResult) out.push(`- \`${s.probe}\` exit ${s.probeResult.code}:`, ...s.probeResult.lines.map((l) => `  ${oneLine(l, 160)}`));
  else out.push(`- declared: \`${s.probe}\` (run it now, or pass --probe)`);
  out.push("", `## Commits on ${s.ref} (${s.commits.length}${s.moreCommits ? "+" : ""}), newest first`);
  if (!s.commits.length) out.push("- none in the window");
  for (const c of s.commits) out.push(`- ${c.date} ${c.hash} [${c.who}] ${oneLine(c.subject, 100)}`);
  return out.join("\n");
}

export function renderAll(rows, sinceIso) {
  const out = [`# What happened since ${sinceIso.slice(0, 16)}: per project, commits, chats active in the window by provider, open chats`, ""];
  if (!rows.length) out.push("- nothing in the window");
  for (const r of rows) {
    const who = Object.entries(r.who).map(([k, v]) => `${k} ${v}`).join(", ");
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
function realGit(cwd, args, timeout = 30_000) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout, maxBuffer: 8 * 1024 * 1024 });
  return { ok: r.status === 0, out: str(r.stdout) };
}

async function realChats(repoDir, home) {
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
      .filter((c) => (!repoDir || resolve(c.root) === resolve(repoDir)) && !c.child);
  } finally {
    db.close();
  }
}

export function repoDirFor(repo, { home = homedir(), exists = existsSync } = {}) {
  const r = str(repo).trim();
  if (!r) return null;
  if (isAbsolute(r)) return r;
  const name = r.includes("/") ? r.split("/").pop() : r;
  for (const d of [join(home, "work", name), join(home, "Desktop", name)]) if (exists(join(d, ".git"))) return d;
  return null;
}

export function repoState({ dir, sinceMs, fetch = true, git = realGit }) {
  const fetched = fetch ? git(dir, ["fetch", "-q", "origin"]).ok : false;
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
    const body = git(dir, ["show", `${ref}:${f.path}`]).out;
    const title = body.split("\n").find((l) => l.trim()) ?? "";
    return { ...f, title: title.replace(/^#+\s*/, "") };
  });
  let topEntry = null;
  let newestElsewhere = null;
  if (listed.includes("HANDOFF.md")) {
    const body = git(dir, ["show", `${ref}:HANDOFF.md`]).out;
    topEntry = (body.split("\n").find((l) => /^##\s/.test(l)) ?? "").replace(/^#+\s*/, "") || null;
    const topDate = /(\d{1,2} \w+ \d{4}|\d{4}-\d{2}-\d{2})/.exec(topEntry ?? "")?.[1];
    const topMs = topDate ? Date.parse(topDate) : NaN;
    if (picked[0] && Number.isFinite(topMs) && Date.parse(picked[0].date) > topMs) newestElsewhere = picked[0].date;
  }
  const docs = ["CLAUDE.md", "AGENTS.md"].map((p) => git(dir, ["show", `${ref}:${p}`]).out);
  return { name: basename(dir), since: sinceIso, ref, fetched, commits: all.slice(0, 30), moreCommits: all.length > 30, handoffs: picked, topEntry, newestElsewhere, probe: probeFrom(docs) };
}

function runProbe(dir, cmd) {
  const r = spawnSync("bash", ["-c", cmd], { cwd: dir, encoding: "utf8", timeout: 30_000 });
  const lines = `${str(r.stdout)}${str(r.stderr)}`.split("\n").filter(Boolean).slice(-15);
  return { code: r.status ?? "timeout", lines };
}

const flag = (argv, name) => {
  const at = argv.indexOf(name);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1] : undefined;
};

export async function run({ argv, now = Date.now(), home = homedir(), git = realGit, chats = realChats, write = writeFileSync, mkdir = mkdirSync, exists = existsSync, probe = runProbe }) {
  const sinceMs = sinceFrom({ days: flag(argv, "--days"), since: flag(argv, "--since"), now });
  const fetch = !argv.includes("--no-fetch");
  const outDir = join(home, ".local", "share", "claude-cookbook", "recent");
  const stamp = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  let text;
  let name;
  if (argv.includes("--all")) {
    name = "all";
    let threads = [];
    try {
      threads = await chats(null, home);
    } catch {
      threads = [];
    }
    const roots = [...new Map(threads.map((t) => [resolve(t.root), t.project])).entries()];
    const rows = [];
    for (const [root, project] of roots) {
      if (!exists(join(root, ".git"))) continue;
      const s = repoState({ dir: root, sinceMs, fetch, git });
      const open = threads.filter((t) => resolve(t.root) === root && t.open).length;
      const active = threads.filter((t) => resolve(t.root) === root && Date.parse(t.updated) >= sinceMs);
      if (!s.commits.length && !open && !active.length) continue;
      const chatsBy = {};
      for (const t of active) chatsBy[t.provider] = (chatsBy[t.provider] ?? 0) + 1;
      const who = {};
      for (const c of s.commits) who[c.who] = (who[c.who] ?? 0) + 1;
      rows.push({ name: project || s.name, commits: s.commits.length + (s.moreCommits ? 1 : 0), who, open, active: active.length, chatsBy, newest: s.handoffs[0]?.date ?? null });
    }
    rows.sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
    text = renderAll(rows, new Date(sinceMs).toISOString());
  } else {
    const dir = repoDirFor(flag(argv, "--repo"), { home, exists });
    if (!dir) return { code: 2, out: "Usage: recent-state.mjs --repo <owner/name | name | path> | --all [--days N | --since ISO] [--no-fetch] [--probe]\n(no local checkout found under ~/work or ~/Desktop)" };
    const s = repoState({ dir, sinceMs, fetch, git });
    try {
      s.chats = (await chats(dir, home)).filter((c) => c.open || Date.parse(c.updated) >= sinceMs).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 10);
    } catch (e) {
      s.chats = [];
      s.chatsError = oneLine(e?.message ?? e, 80);
    }
    if (s.probe && argv.includes("--probe")) s.probeResult = probe(dir, s.probe);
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
