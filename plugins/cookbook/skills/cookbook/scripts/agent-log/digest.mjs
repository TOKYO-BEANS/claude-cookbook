// The weekly review's input (recipes/learning-loop.md): from the archived Claude Code sessions
// of the last N days, the signals a lesson is made of, in Markdown files small enough for one
// read each: tool errors that came back in more than one session, assistant reply-length
// outliers (recipes/owner-replies.md), and what the owner typed.
// A week too long for one file goes on in `<date>-2.md` and on, split between sessions; the
// script prints every file's path. Nothing is cut away (a cut first lost three days).
// It reads the archive (already masked), never ~/.claude. No model takes part.
// Usage: node digest.mjs [--days 7] [--archive <folder>] [--out <file>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";
import { defaultDest } from "./archive.mjs";

const DAY = 86_400_000;
/** Review spotlight threshold (chars) for Weekly lessons — NOT a hard reply limit. */
export const LONG_REPLY_CHARS = 1_500;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const oneLine = (s) => s.replace(/\s+/g, " ").trim();
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b?.type === "text" ? b.text : "")).join("\n") : "");
const pct = (sorted, q) => (sorted.length ? sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1))] : 0);

/** An error's signature: the same failure in other words (numbers, paths, ids, quoted values) counts as one. */
export function signature(tool, text) {
  const t = oneLine(text).toLowerCase()
    .replace(/<masked:[a-z-]+>/g, "<v>")
    .replace(/(?:~|\.{0,2})?\/[\w.@~+-]+(?:\/[\w.@~+-]+)+/g, "<path>")
    .replace(/"[^"]{0,200}"|'[^']{0,200}'|`[^`]{0,200}`/g, "<q>")
    .replace(/\b[0-9a-f]{7,}\b/g, "<id>")
    .replace(/\d+/g, "#");
  return `${tool}: ${clip(t, 140)}`;
}

/** Signals of one session's records: { project, session, start, errors: [{tool, text, sig}], owner: [text], replies: [{chars, lines, preview}] }. */
export function sessionSignals(records, { project = "", session = "" } = {}) {
  const tools = new Map();
  const assistantTurns = new Map();
  const assistantOrder = [];
  const out = { project, session, start: null, errors: [], owner: [], replies: [] };
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    if (!r || typeof r !== "object") continue;
    if (!out.start && r.timestamp) out.start = r.timestamp;
    const content = r.message?.content;
    if (r.type === "assistant") {
      if (Array.isArray(content)) {
        for (const b of content) if (b?.type === "tool_use") tools.set(b.id, b.name);
      }
      if (!r.isSidechain && !r.isMeta && !r.isApiErrorMessage && r.message?.model !== "<synthetic>") {
        const msgId = typeof r.message?.id === "string" ? r.message.id.trim() : "";
        const key = msgId ? `id:${msgId}` : `#${i}`;
        let turn = assistantTurns.get(key);
        if (!turn) { turn = { hasTool: false, texts: [] }; assistantTurns.set(key, turn); assistantOrder.push(key); }
        if (Array.isArray(content)) {
          for (const b of content) {
            if (b?.type === "tool_use") turn.hasTool = true;
            else if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) turn.texts.push(b.text.trim());
          }
        } else if (typeof content === "string" && content.trim()) {
          turn.texts.push(content.trim());
        }
      }
      continue;
    }
    if (r.type !== "user" || r.isSidechain || r.isMeta) continue;
    if (Array.isArray(content) && content.some((b) => b?.type === "tool_result")) {
      for (const b of content) {
        if (b?.type !== "tool_result" || !b.is_error) continue;
        const tool = tools.get(b.tool_use_id) ?? "unknown";
        const text = textOf(b.content);
        out.errors.push({ tool, text: clip(oneLine(text), 300), sig: signature(tool, text) });
      }
      continue;
    }
    const typed = oneLine(textOf(content));
    // Harness text, slash-command wrappers and system notes are not the owner's words.
    if (!typed || /^(<|\[Request interrupted|Caveat:|This session is being continued)/.test(typed)) continue;
    out.owner.push(clip(typed, 400));
  }
  for (const key of assistantOrder) {
    const turn = assistantTurns.get(key);
    if (turn.hasTool || !turn.texts.length) continue;
    const text = turn.texts.join("\n");
    out.replies.push({ chars: text.length, lines: text.split("\n").length, preview: clip(oneLine(text), 120) });
  }
  return out;
}

function* archivedSessions(archive, since) {
  const index = JSON.parse(readFileSync(join(archive, "index.json"), "utf8"));
  for (const [key, meta] of Object.entries(index)) {
    if (!key.startsWith("claude/") || meta.mtimeMs < since || key.includes("/subagents/")) continue;
    const [, project, file] = key.split("/");
    const text = zstdDecompressSync(readFileSync(join(archive, `${key}.zst`))).toString("utf8");
    const records = [];
    for (const line of text.split("\n")) { try { if (line) records.push(JSON.parse(line)); } catch { /* a cut line */ } }
    yield sessionSignals(records, { project, session: file.replace(/\.jsonl$/, "") });
  }
}

/** Distribution and longest-outlier spotlight for owner-facing assistant replies. */
export function replyLengthStats(sessions, { longReplyChars = LONG_REPLY_CHARS } = {}) {
  const all = [];
  for (const s of sessions) {
    for (const rep of s.replies ?? []) {
      all.push({ project: String(s.project ?? ""), session: String(s.session ?? "").slice(0, 8), chars: rep.chars, lines: rep.lines, preview: rep.preview ?? "" });
    }
  }
  const lengths = all.map((r) => r.chars).sort((a, b) => a - b);
  const longest = all.filter((r) => r.chars >= longReplyChars).sort((a, b) => b.chars - a.chars);
  return {
    count: lengths.length,
    median: pct(lengths, 0.5),
    p90: pct(lengths, 0.9),
    max: lengths.length ? lengths[lengths.length - 1] : 0,
    longCount: longest.length,
    threshold: longReplyChars,
    outliers: longest.slice(0, 10),
  };
}

/** The digest as Markdown, whole. */
export function buildDigest(sessions, { days, now = Date.now(), longReplyChars = LONG_REPLY_CHARS } = {}) {
  const repeats = new Map();
  for (const s of sessions) for (const e of s.errors) {
    const r = repeats.get(e.sig) ?? { sig: e.sig, count: 0, sessions: new Set(), example: e.text };
    r.count += 1; r.sessions.add(s.session.slice(0, 8)); repeats.set(e.sig, r);
  }
  const repeated = [...repeats.values()].filter((r) => r.sessions.size > 1).sort((a, b) => b.sessions.size - a.sessions.size || b.count - a.count);
  const replyStats = replyLengthStats(sessions, { longReplyChars });
  const shownNote = replyStats.longCount > replyStats.outliers.length ? `, top ${replyStats.outliers.length} shown` : "";
  const replySection = replyStats.count
    ? [
      `${replyStats.count} owner-facing replies: median ${replyStats.median} chars, p90 ${replyStats.p90} chars, max ${replyStats.max} chars (${replyStats.longCount} >= ${replyStats.threshold} chars${shownNote}; review signal, not a hard cap).`,
      ...(replyStats.outliers.length
        ? replyStats.outliers.map((r) => `- **${r.chars} chars (${r.lines} lines)** \`${r.project} ${r.session}\` — ${r.preview}`)
        : [`No replies >= ${replyStats.threshold} chars.`]),
    ]
    : ["No owner-facing assistant replies recorded."];
  const lines = [
    `# Agent log digest: ${days} days to ${new Date(now).toISOString().slice(0, 10)}`, "",
    `${sessions.length} sessions, ${sessions.reduce((n, s) => n + s.errors.length, 0)} tool errors, ${sessions.reduce((n, s) => n + s.owner.length, 0)} owner messages.`, "",
    "## Errors that came back in more than one session", "",
    ...repeated.slice(0, 40).map((r) => `- **${r.sessions.size} sessions, ${r.count} times** \`${r.sig}\` (${[...r.sessions].slice(0, 6).join(", ")})\n  - e.g. ${r.example}`),
    "", "## Assistant reply lengths (owner-replies check)", "",
    ...replySection,
    "", "## What the owner typed, by session", "",
  ];
  for (const s of [...sessions].filter((x) => x.owner.length).sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
    lines.push(`### ${String(s.start).slice(0, 16)} ${s.project} ${s.session.slice(0, 8)} (${s.errors.length} errors)`, ...s.owner.map((m) => `- ${m}`), "");
  }
  return lines.join("\n");
}

/** The digest in parts of at most maxBytes, split before a session's heading; a part says how many there are. */
export function digestParts(md, maxBytes = 80_000) {
  const room = maxBytes - 200; // the part line
  const parts = [];
  let cur = "";
  for (const chunk of md.split(/(?=\n### )/)) {
    let piece = chunk;
    // One session longer than a part: its own parts, split at a line.
    while (Buffer.byteLength(piece) > room) {
      if (cur) { parts.push(cur); cur = ""; }
      let cutAt = Buffer.from(piece).subarray(0, room).toString("utf8").lastIndexOf("\n");
      if (cutAt <= 0) cutAt = Buffer.from(piece).subarray(0, room).toString("utf8").length;
      parts.push(piece.slice(0, cutAt));
      piece = piece.slice(cutAt);
    }
    if (Buffer.byteLength(cur + piece) > room) { parts.push(cur); cur = ""; }
    cur += piece;
  }
  if (cur) parts.push(cur);
  return parts.length < 2 ? parts : parts.map((p, i) => `${i ? `(Part ${i + 1} of ${parts.length}.)\n` : ""}${p}${i < parts.length - 1 ? `\n\n(Part ${i + 1} of ${parts.length}: read part ${i + 2} next.)\n` : ""}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const days = Number(arg("--days", "7"));
  const archive = arg("--archive", defaultDest());
  const now = Date.now();
  const sessions = [...archivedSessions(archive, now - days * DAY)];
  const out = arg("--out", join(archive, "digests", `${new Date(now).toISOString().slice(0, 10)}.md`));
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const parts = digestParts(buildDigest(sessions, { days, now }));
  const files = parts.map((_, i) => (i ? out.replace(/(\.md)?$/, `-${i + 1}.md`) : out));
  parts.forEach((p, i) => writeFileSync(files[i], p, { mode: 0o600 }));
  console.log(`digest: ${sessions.length} sessions -> ${files.join(", ")}`);
}
