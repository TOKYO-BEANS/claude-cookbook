// The agent log's archive (recipes/learning-loop.md): every Claude Code, Codex, and
// Antigravity/Gemini session transcript, copied into ~/.local/share/agent-log/ outside
// ~/.claude and ~/.t3, with every credential shape masked on the way
// (agentshield/sanitize.mjs maskText) and image data dropped, then compressed with zstd.
// A session that grew since the last run is copied again in full.
// No model takes part and nothing leaves this machine.
// Usage: node archive.mjs [--dest <folder>] [--antigravity-root <folder>]
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zstdCompressSync } from "node:zlib";
import { hasNamedSecretShape, maskText } from "../agentshield/sanitize.mjs";

const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,64}$/;
const shortHash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 12);

function safeScope(name) {
  const raw = String(name ?? "");
  if (SAFE_SEGMENT.test(raw) && !/^\.+$/.test(raw) && !raw.endsWith(".zst")) return raw;
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+$/, "_").slice(0, 48) || "item";
  return `${cleaned}-${shortHash(raw)}`;
}

export function scopeForRoot(root) {
  const resolved = resolveBrainDir(root) ?? resolve(String(root ?? ""));
  const base = basename(resolved) === "brain" ? basename(dirname(resolved)) : basename(resolved);
  const prefix = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+$/, "_").slice(0, 32) || "root";
  return `${prefix}-${shortHash(resolved)}`;
}

function resolveBrainDir(root) {
  if (typeof root !== "string" || !root) return null;
  const resolved = resolve(root);
  try {
    const rootSt = lstatSync(resolved);
    if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) return null;
  } catch { return null; }
  if (basename(resolved) === "brain") return resolved;
  const sub = join(resolved, "brain");
  try {
    const st = lstatSync(sub);
    if (st.isSymbolicLink()) return null;
    if (st.isDirectory()) return sub;
  } catch { /* fall through to resolved */ }
  return resolved;
}

/** Discovers Antigravity brain dirs under ~/.t3/userdata/providers/antigravity without reading any auth/OAuth/credential files. */
export function discoverAntigravitySources(home = homedir()) {
  const base = join(home, ".t3", "userdata", "providers", "antigravity");
  let entries;
  try {
    if (lstatSync(base).isSymbolicLink()) return [];
    entries = readdirSync(base, { withFileTypes: true });
  } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.isSymbolicLink() || !e.isDirectory()) continue;
    const acpDir = join(base, e.name, "antigravity-acp");
    const brainDir = join(acpDir, "brain");
    try {
      if (lstatSync(acpDir).isSymbolicLink()) continue;
      const st = lstatSync(brainDir);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
    } catch { continue; }
    out.push({ name: "antigravity", kind: "antigravity", scope: safeScope(e.name), root: brainDir });
  }
  return out.sort((a, b) => a.scope.localeCompare(b.scope));
}

export const defaultDest = (home = homedir()) => join(home, ".local", "share", "agent-log");
export const defaultSources = (home = homedir(), { antigravityRoots } = {}) => {
  const agSources = antigravityRoots === undefined
    ? discoverAntigravitySources(home)
    : (Array.isArray(antigravityRoots) ? antigravityRoots : [antigravityRoots])
      .filter((r) => typeof r === "string" && r.trim())
      .map((r) => {
        const brainDir = resolveBrainDir(r);
        return {
          name: "antigravity",
          kind: "antigravity",
          scope: brainDir ? scopeForRoot(brainDir) : scopeForRoot(r),
          root: brainDir,
        };
      });
  return [
    { name: "claude", root: join(home, ".claude", "projects") },
    { name: "codex", root: join(home, ".codex", "sessions") },
    ...agSources,
  ];
};
// Fields that only link records (a tool call to its result, a message to its parent): kept
// as they are when they look like an id, so the digest can follow them. Every other string
// is masked by shape.
const ID_KEYS = new Set(["id", "uuid", "parentUuid", "leafUuid", "sessionId", "session_id", "conversationId", "conversation_id", "tool_use_id", "toolUseID", "requestId", "promptId", "call_id", "turn_id"]);
const ID_VALUE = /^[A-Za-z0-9_.:-]{1,100}$/;
// Bulk with no lesson in it: pictures pasted as base64, and the encrypted signature of a thinking block.
const DROPPED_KEYS = new Set(["signature", "encrypted_content", "thought_signature", "thoughtSignature"]);
const IMAGE = /^(?:data:image\/[a-z0-9.+-]+;base64,)?[A-Za-z0-9+/=]{1000,}$/i;
// A string this long is a tool result dump: its head is kept, the rest goes.
const MAX_STRING = 100_000;

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && e.name.endsWith(".jsonl")) yield p;
  }
}

// Strictly scans <brain>/<conversation>/.system_generated/logs/transcript.jsonl only:
// never follows symlinks and never touches auth, OAuth, credential, or sibling files.
function* walkAntigravity(root) {
  const brainDir = resolveBrainDir(root);
  if (!brainDir) return;
  let entries;
  try {
    if (lstatSync(brainDir).isSymbolicLink()) return;
    entries = readdirSync(brainDir, { withFileTypes: true });
  } catch { return; }
  for (const e of entries) {
    if (e.isSymbolicLink() || !e.isDirectory()) continue;
    const convDir = join(brainDir, e.name);
    const sysDir = join(convDir, ".system_generated");
    const logsDir = join(sysDir, "logs");
    const transcript = join(logsDir, "transcript.jsonl");
    try {
      const sysSt = lstatSync(sysDir);
      if (sysSt.isSymbolicLink() || !sysSt.isDirectory()) continue;
      const logsSt = lstatSync(logsDir);
      if (logsSt.isSymbolicLink() || !logsSt.isDirectory()) continue;
      const st = lstatSync(transcript);
      if (st.isSymbolicLink() || !st.isFile()) continue;
    } catch { continue; }
    yield { convId: safeScope(e.name), file: transcript };
  }
}

const bump = (counts, name) => { counts[name] = (counts[name] ?? 0) + 1; };

function cleanValue(value, counts, key = "") {
  if (typeof value === "string") {
    if (DROPPED_KEYS.has(key)) { bump(counts, `${key}-dropped`); return "<dropped>"; }
    // An id is kept only when no named credential shape is in it: "random-looking" alone is what ids are.
    if (ID_KEYS.has(key) && ID_VALUE.test(value) && !hasNamedSecretShape(value)) return value;
    if (IMAGE.test(value)) { bump(counts, "image-dropped"); return "<image-dropped>"; }
    const cut = value.length > MAX_STRING ? (bump(counts, "string-cut"), `${value.slice(0, MAX_STRING)}<cut ${value.length - MAX_STRING} chars>`) : value;
    return maskText(cut, counts);
  }
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, counts, key));
  if (value && typeof value === "object") {
    // Object.fromEntries defines each key as a plain own key, in order: a "__proto__" key in
    // the transcript stays a key of the copy (masked like any other) and never becomes its
    // prototype, as out[k] = v would make it.
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanValue(v, counts, k)]));
  }
  return value;
}

/** One transcript (JSONL) with credential shapes masked and bulk dropped; a line that is not JSON is masked as text. */
export function cleanTranscript(text, counts = {}) {
  return text.split("\n").map((line) => {
    if (!line.trim()) return line;
    try { return JSON.stringify(cleanValue(JSON.parse(line), counts)); } catch { return maskText(line, counts); }
  }).join("\n");
}

function* sourceFiles(source) {
  if (source.kind === "antigravity" || source.name === "antigravity") {
    const scope = source.scope !== undefined ? safeScope(source.scope) : scopeForRoot(source.root);
    for (const { convId, file } of walkAntigravity(source.root)) {
      yield { key: `${source.name}/${scope}/${convId}.jsonl`, file };
    }
    return;
  }
  for (const file of walk(source.root)) {
    yield { key: `${source.name}/${relative(source.root, file).replace(/\\/g, "/")}`, file };
  }
}

function ensurePrivateDir(dir, stopAt) {
  const stop = resolve(stopAt);
  const target = resolve(dir);
  const rel = relative(stop, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`archive path escapes destination: ${dir}`);
  }
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (let cur = target; ; cur = dirname(cur)) {
    chmodSync(cur, 0o700);
    if (cur === stop || cur === dirname(cur)) break;
  }
}

/** Copies each new or grown transcript. Returns { copied, skipped, bytesIn, bytesOut, counts }. */
export function archiveAll({ sources = defaultSources(), dest = defaultDest() } = {}) {
  ensurePrivateDir(dest, dest);
  const securedDirs = new Set([resolve(dest)]);
  const indexPath = join(dest, "index.json");
  const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : {};
  const result = { copied: 0, skipped: 0, bytesIn: 0, bytesOut: 0, counts: {} };
  for (const source of sources) {
    for (const { key, file } of sourceFiles(source)) {
      // Size, time and text all come from one open handle: the file that is compared with the
      // index is the file that is read.
      const fd = openSync(file, "r");
      let size;
      let mtimeMs;
      let text;
      try {
        ({ size, mtimeMs } = fstatSync(fd));
        if (index[key]?.size === size && index[key]?.mtimeMs === mtimeMs) { result.skipped += 1; continue; }
        text = readFileSync(fd, "utf8");
      } finally {
        closeSync(fd);
      }
      const packed = zstdCompressSync(Buffer.from(cleanTranscript(text, result.counts)));
      const out = join(dest, `${key}.zst`);
      const outDir = resolve(dirname(out));
      if (!securedDirs.has(outDir)) {
        ensurePrivateDir(outDir, dest);
        securedDirs.add(outDir);
      }
      writeFileSync(`${out}.tmp`, packed, { mode: 0o600 });
      renameSync(`${out}.tmp`, out);
      index[key] = { size, mtimeMs, archivedAt: new Date().toISOString() };
      result.copied += 1; result.bytesIn += size; result.bytesOut += packed.length;
    }
  }
  writeFileSync(`${indexPath}.tmp`, JSON.stringify(index), { mode: 0o600 });
  renameSync(`${indexPath}.tmp`, indexPath);
  return result;
}

export function parseArgs(argv = process.argv.slice(2)) {
  let dest;
  const antigravityRoots = [];
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === "--dest" && next && !next.startsWith("--")) {
      dest = next;
      i += 1;
    } else if (flag === "--antigravity-root" && next && !next.startsWith("--")) {
      antigravityRoots.push(next);
      i += 1;
    }
  }
  return { dest, antigravityRoots };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { dest, antigravityRoots } = parseArgs(process.argv.slice(2));
  const opts = {};
  if (dest) opts.dest = dest;
  if (antigravityRoots.length) opts.sources = defaultSources(undefined, { antigravityRoots });
  const r = archiveAll(opts);
  const masked = Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
  console.log(`agent-log: ${r.copied} copied, ${r.skipped} unchanged; ${(r.bytesIn / 1e6).toFixed(1)} MB in, ${(r.bytesOut / 1e6).toFixed(1)} MB stored; masked: ${masked}`);
}
