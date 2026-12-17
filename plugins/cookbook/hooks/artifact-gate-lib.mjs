// The artifact gate (recipes/owner-replies.md, "No claude.ai artifacts for owner material").
// Owner, 17 Dec 2026, Spine roadmap chat: "first dont make it an artifact think it actually is in
// the rules other providers cant read it?" Gemini and Codex cannot open claude.ai artifacts or
// Claude Docs, so a plan, roadmap, audit or decision page there is a record only Claude can read.
// PreToolUse refuses a publish of such a page unless the owner, in their own words in this chat,
// asked for an artifact (or a Claude doc). Visual work (designs, previews, games) passes. Pure
// functions; artifact-gate.mjs wires in the transcript and the files. Fails open.

export const MATCHER_RE = /^mcp__.*(?:claude[-_]artifacts__(?:publish_version|publish_files|edit_version|create_from_type)|Claude_Docs__batch)$/;

// A mention of the thing itself; "claude doc" and a claude.ai artifact link count as asking.
const MENTION_RE = /\b(?:artifacts?|claude[\s-]+docs?)\b|claude\.ai\/(?:artifact|public)/gi;
// A negation shortly before a mention: "dont make it an artifact", "no artifact", "can't be an artifact".
const NEGATION_RE = /(?:\b(?:no|not|never|without|stop|avoid|instead\s+of|rather\s+than|skip)\b|\b(?:do|does|did|ca|can|could|wo|would|should|is|are|was|were)(?:n'?t|\s+not)\b|\bdont\b|\bcannot\b)[^.!?\n]{0,30}$/i;
// A request shortly before a mention: only "make it an artifact", "put it in a Claude doc", "update
// claude.ai/artifact/…" count as asking; "other providers can't read artifacts", "the CI artifacts"
// or "the artifact gate" do not.
const REQUEST_RE = /\b(?:make|create|publish|build|put|turn|write|use|want|give|send|share|show|prefer|update|fix|change|edit|do)\b[^.!?\n]{0,40}$/i;
// Owner material by its title or headings: plans, roadmaps, audits, decisions, reports.
const MATERIAL_RE = /\b(?:road\s?maps?|plans?|planning|audits?|decisions?|decide|build[\s-]+(?:vs\.?|versus|or)[\s-]+buy|proposals?|strateg(?:y|ies)|recommendations?|reports?|findings|handoffs?|lessons|next\s+steps|priorit(?:y|ies|ise|ize)|options|trade[\s-]?offs?|reviews?|retro(?:spective)?s?)\b/i;

// Visual work by its title: passes unless the title also names core owner material.
const VISUAL_RE = /\b(?:mock-?ups?|prototypes?|wireframes?|designs?|ui|ux|previews?|landing|homepage|hero|screens?|games?|logos?|icons?|illustrations?)\b/i;
const CORE_RE = /\b(?:road\s?maps?|plans?|audits?|decisions?|build[\s-]+(?:vs\.?|versus|or)[\s-]+buy|reports?|handoffs?|lessons|findings|strateg(?:y|ies)|proposals?)\b/i;

const RELAYED = "sent this message, not the user"; // T3 Code's line on a message another chat sent

const stripReminders = (s) => String(s ?? "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ");

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((x) => x?.type === "text").map((x) => String(x.text ?? "")).join("\n");
};

// "yes", "no" or null: the owner's last word in one text on making an artifact. A mention that
// neither asks nor refuses leaves the stance as it was.
export function stanceOf(text) {
  const s = stripReminders(text);
  let stance = null;
  for (const m of s.matchAll(MENTION_RE)) {
    const before = s.slice(Math.max(0, m.index - 60), m.index);
    if (NEGATION_RE.test(before)) stance = "no";
    else if (REQUEST_RE.test(before)) stance = "yes";
  }
  return stance;
}

// The owner's own texts in a JSONL transcript, oldest first: prompts the owner typed (not ones
// another chat relayed), messages typed mid-turn, and answers to question dialogs.
export function ownerTexts(jsonl) {
  const out = [];
  for (const line of String(jsonl ?? "").split("\n")) {
    if (!line || !(line.includes('"user"') || line.includes('"queued_command"'))) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.isSidechain || o.isMeta || o.isCompactSummary) continue;
    if (o.type === "attachment" && o.attachment?.type === "queued_command" && o.attachment.commandMode !== "task-notification") {
      const p = o.attachment.prompt;
      const t = typeof p === "string" ? p : textOf(p);
      if (t && !t.includes(RELAYED)) out.push(t);
      continue;
    }
    if (o.type !== "user") continue;
    const answers = o.toolUseResult?.answers;
    if (answers && typeof answers === "object") {
      out.push(Object.values(answers).map(String).join("\n"));
      const notes = o.toolUseResult?.annotations;
      if (notes && typeof notes === "object") out.push(Object.values(notes).map((n) => String(n?.notes ?? "")).join("\n"));
      continue;
    }
    const t = textOf(o.message?.content);
    if (t && !t.includes(RELAYED)) out.push(t);
  }
  return out;
}

// The owner's standing word in the chat: the last text that mentions artifacts decides.
export function ownerStance(texts) {
  let stance = null;
  for (const t of texts) stance = stanceOf(t) ?? stance;
  return stance;
}

// Title and headings of an HTML or Markdown page.
export function headings(doc) {
  const s = String(doc ?? "");
  const parts = [];
  for (const m of s.matchAll(/<(title|h1|h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/gi)) parts.push(m[2].replace(/<[^>]+>/g, " "));
  for (const m of s.matchAll(/^#{1,3}\s+(.+)$/gm)) parts.push(m[1]);
  return parts.join("\n");
}

// What the call would put on the page: its title and the headings of its document; null for an
// edit to an existing Claude doc. `readFile(path)` returns a local file's text, or "".
export function pageText(tool, input = {}, { readFile = () => "" } = {}) {
  const parts = [input.title, input.artifact_title];
  if (/Claude_Docs__batch$/.test(tool)) {
    const create = input.container?.create;
    if (!create) return null;
    parts.push(create.name, headings(create.doc?.markdown));
  } else if (/publish_files$/.test(tool)) {
    for (const f of Array.isArray(input.files) ? input.files : []) {
      if (/\.(?:html?|md)$/i.test(String(f?.as ?? "")) && f?.path) parts.push(headings(readFile(f.path)));
    }
  } else if (/edit_version$/.test(tool)) {
    for (const e of Array.isArray(input.edits) ? input.edits : []) parts.push(headings(e?.new_text));
  } else {
    parts.push(headings(input.content), input.name, input.description);
  }
  return parts.filter(Boolean).map(String).join("\n");
}

export const REASON = [
  "Artifact gate (the Cookbook, recipes/owner-replies.md): no claude.ai artifact or Claude doc for a plan, roadmap, audit, report or decision.",
  'Owner, 17 Dec 2026: "first dont make it an artifact think it actually is in the rules other providers cant read it?" Gemini and Codex cannot open artifacts.',
  "Instead: write it as a doc or handoff entry in the owning repo, land it in a Spine Change, and give the owner the Change page link on spine.nofix.dev. Put each open decision in a question dialog that stands on its own.",
  "Visual work (a design, preview or game) passes; an artifact passes when the owner asks for one in their own words in this chat.",
].join("\n");

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

// null (let it run) or a PreToolUse refusal.
export function decide({ tool, input, stance, readFile }) {
  if (!MATCHER_RE.test(String(tool ?? ""))) return null;
  if (stance === "yes") return null;
  const text = pageText(tool, input ?? {}, { readFile });
  if (text === null) return null;
  const title = String(input?.title ?? input?.container?.create?.name ?? "");
  if (VISUAL_RE.test(title) && !CORE_RE.test(title)) return null;
  if (stance === "no") return deny(`${REASON}\nThis chat's owner said no artifact.`);
  return MATERIAL_RE.test(text) ? deny(REASON) : null;
}
