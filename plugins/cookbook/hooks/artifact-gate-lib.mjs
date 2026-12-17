// The artifact gate (recipes/owner-replies.md, "No claude.ai artifacts for owner material").
// Owner, 17 Dec 2026, Spine roadmap chat: "first dont make it an artifact think it actually is in
// the rules other providers cant read it?" Gemini and Codex cannot open claude.ai artifacts or
// Claude Docs, so a plan, roadmap, audit or decision page there is a record only Claude can read.
// PreToolUse refuses every new page unless the owner picked the dialog option "Publish as artifact"
// in this chat; without that pick only visual work (a design, preview or game by its title) passes,
// and only when neither its title nor its headings name core owner material. No guessing from free text: two review rounds
// showed every word-based reading of "the owner asked" misfires (curly apostrophes, "Spine
// Change", "build artifacts"). Pure functions; artifact-gate.mjs wires in the transcript and the
// files. Fails open.

export const MATCHER_RE = /^mcp__.*(?:claude[-_]artifacts__(?:publish_version|publish_files|edit_version|create_from_type)|Claude_Docs__batch)$/;

// Visual work by its title: passes unless the title also names core owner material.
const VISUAL_RE = /\b(?:mock-?ups?|prototypes?|wireframes?|designs?|ui|ux|previews?|landing|homepage|hero|screens?|games?|logos?|icons?|illustrations?)\b/i;
const CORE_RE = /\b(?:road\s?maps?|plans?|audits?|decisions?|build[\s-]+(?:vs\.?|versus|or)[\s-]+buy|reports?|handoffs?|lessons|findings|strateg(?:y|ies)|proposals?)\b/i;

// The one owner signal that lets owner material through: this exact dialog option, picked.
export const OPTION = "Publish as artifact";

const picked = (answer, want) => String(answer ?? "").split(/\s*,\s*/).some((x) => x.trim().toLowerCase() === want);

// True when the owner's latest answer to a dialog that offered OPTION picked it (main chat only, not
// a subagent's). A later answer to such a dialog that leaves OPTION out takes the approval back.
// An answer record without its questions (older Claude Code) counts only when it picked OPTION.
export function ownerApproved(jsonl) {
  const want = OPTION.toLowerCase();
  let approved = false;
  for (const line of String(jsonl ?? "").split("\n")) {
    if (!line || !line.includes('"answers"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== "user" || o.isSidechain) continue;
    const answers = o.toolUseResult?.answers;
    if (!answers || typeof answers !== "object") continue;
    const questions = Array.isArray(o.toolUseResult?.questions) ? o.toolUseResult.questions : [];
    const offered = questions.filter((q) => (q?.options ?? []).some((opt) => String(opt?.label ?? "").trim().toLowerCase() === want));
    if (offered.length) approved = offered.some((q) => picked(answers[q.question], want));
    else if (Object.values(answers).some((a) => picked(a, want))) approved = true;
  }
  return approved;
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
  // Title fields only: `description` is free prose ("pricing plans page") and would refuse visual work.
  const parts = [input.title, input.artifact_title, input.name];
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
    parts.push(headings(input.content));
  }
  return parts.filter(Boolean).map(String).join("\n");
}

export const REASON = [
  "Artifact gate (the Cookbook, recipes/owner-replies.md): no claude.ai artifact or Claude doc for a plan, roadmap, audit, report, decision or any other page that is not visual work.",
  'Owner, 17 Dec 2026: "first dont make it an artifact think it actually is in the rules other providers cant read it?" Gemini and Codex cannot open artifacts.',
  "Instead: write it as a doc or handoff entry in the owning repo, land it in a Spine Change, and give the owner the Change page link on spine.nofix.dev. Put each open decision in a question dialog that stands on its own.",
  `Visual work (a design, preview or game, by its title) passes when neither its title nor its headings name owner material. If the owner wants this page as an artifact anyway, ask them in a question dialog with the option "${OPTION}"; their pick lets pages through in this chat until a later answer to such a dialog leaves the option out. If the owner later says no more artifacts, ask that dialog again so the gate closes.`,
].join("\n");

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

// null (let it run) or a PreToolUse refusal.
export function decide({ tool, input, approved, readFile }) {
  if (!MATCHER_RE.test(String(tool ?? ""))) return null;
  if (approved) return null;
  const text = pageText(tool, input ?? {}, { readFile });
  if (text === null) return null;
  // An edit to an artifact that already exists passes unless it brings in core owner material.
  if (/edit_version$/.test(String(tool)) && !input?.title) return CORE_RE.test(text) ? deny(REASON) : null;
  const title = String(input?.title ?? input?.artifact_title ?? input?.name ?? input?.container?.create?.name ?? "");
  if (VISUAL_RE.test(title) && !CORE_RE.test(title) && !CORE_RE.test(text)) return null;
  return deny(REASON);
}
