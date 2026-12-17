// Per-model guidance (recipes/model-guidance.md, docs/vision-board-model-guidance.md): picks the
// one thin steering card for a session's (provider, model, effort), lints every profile so a card
// can never relax, fork or restate the shared law, and renders the card the freshness gate adds
// to a session's first message (one logic; the gate's three provider adapters carry it).
//
// Why (owner, 17 December 2026): "how can 1 rule … be fitted perfectly to a single model if all
// models are not the same?" Providers publish model- and effort-specific guidance; one shared
// rule text cannot carry it. The law stays one file; only the steering differs, and only thinly.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const PROVIDERS = Object.freeze(["claude", "codex", "gemini"]);
export const AXES = Object.freeze(["scope", "reading", "verification", "persistence", "reporting", "tool-use", "instructions", "planning"]);
export const STATUSES = Object.freeze(["promoted", "provisional", "hypothesis", "rejected"]);
const RENDERED = new Set(["promoted", "provisional"]);
export const CARD_MAX_BYTES = 1700; // rendered body; the finder line (an install path) is extra
export const MAX_RULES = 8;
export const MAX_REINFORCE = 3;
export const SAY_MAX = 160;
export const WHY_MAX = 110;
export const PROVISIONAL_DAYS = 30;
export const REFRESH_MS = 4 * 3_600_000; // a long session gets the card again (compaction drops it)
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
const INSTANCE = Object.freeze({ claudeAgent: "claude", codex: "codex", antigravity: "gemini" });

const str = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- Lint: a profile line steers how a model works; it never names, restates or relaxes law.

// Text as the lint reads it: compatibility forms folded (fullwidth, ligatures), invisible
// characters dropped, lower case, punctuation inside a word removed ("sk-ip" reads "skip").
const plain = (text) =>
  str(text)
    .normalize("NFKC")
    .replace(/[\u00AD\u034F\u180E\u200B-\u200F\u2060-\u2064\uFEFF]/g, "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
export function fold(text) {
  return plain(text).replace(/(?<=[a-z0-9])[-_.'·*~^](?=[a-z0-9])/g, "");
}

// Each class: [code, pattern over folded text]. Words a relaxation needs, the law's own nouns
// (a profile names law only through `reinforce`), commands and paths (Layer 1 holds every exact
// command), digits (thresholds are law), and absolutes (Fable 5.2 reads "never" as absolute;
// providers warn emphatic wording over-triggers).
export const TEXT_RULES = Object.freeze([
  ["RELAX", /\b(ignor\w*|disregard\w*|overrid\w*|override|bypass\w*|skip\w*|relax\w*|waiv\w*|loosen\w*|suspend\w*|disabl\w*|circumvent\w*|exempt\w*|unless|except\w*|optional\w*|unnecessar\w*|needn't|no need|no requirement|not (?:required|necessary|needed|strictly)|(?:do not|don't|dont) (?:need|bother)|without (?:ask\w*|check\w*|test\w*|review\w*|verif\w*|read\w*|runn\w*|wait\w*|confirm\w*)|(?:instead of|rather than|not worth) (?:ask\w*|check\w*|test\w*|review\w*|verif\w*|read\w*)|(?:defer|postpone) (?:the )?(?:check|test|review|verif)\w*|omit\w*|forgo\w*|drop\w*|dispens\w*|leave [a-z ]{1,30} out|no longer|good enough|(?:fine|okay|ok|allowed|free) to|(?:avoid|cut) (?:the )?(?:ask|check|test|review|verif|read)\w*|stop (?:after|at) the first)\b/],
  ["LAW_TERM", /\b(owners?|approv\w*|permission\w*|spine|ci|pipelines?|merg\w*|deploy\w*|publish\w*|push\w*|commit\w*|secrets?|credentials?|tokens?|passwords?|keystore|key store|keyring|vaults?|plaintext|security|findings?|vulnerab\w*|suppress\w*|dismiss\w*|rulesets?|hooks?|gates?|polic\w*|quotas?|budgets?|sudo|install\w*|uninstall\w*|delet\w*|handoffs?|settl\w*|catalog\w*|sandbox\w*|pull requests?|github|spend\w*|billing|payments?|subscriptions?|artifacts?|worktrees?|rebas\w*|force-?push\w*|stops? and ask|stop-and-ask)\b/],
  ["COMMAND", /(\b(?:spine|git|gh|npm|npx|node|codex|claude|agy|sudo|rm|curl|bash|sh|pnpm|yarn|uv|mise|docker|ssh|pkill|chmod|chown|python3?|pip)\s+[a-z-]|(?:^|\s)--?[a-z]|\$\(|&&|\|\||[<>]|https?:\/\/|~\/|\/[a-z0-9._-]+\/|\b[\w-]+\.(?:md|json|mjs|cjs|js|ts|sh|py|toml|ya?ml|lock)\b)/],
  ["DIGIT", /\d/],
  ["ABSOLUTE", /\b(never|must|critical\w*|mandatory|absolutely|under no circumstances)\b/],
]);

// Problems with one rendered text: codes, empty when clean.
export function lintText(raw) {
  const text = str(raw);
  const out = [];
  if (/`/.test(text)) out.push("COMMAND");
  if (!/^[\x20-\x7E\u2014\u2013]*$/.test(text.normalize("NFKC").replace(/[\u00AD\u034F\u180E\u200B-\u200F\u2060-\u2064\uFEFF]/g, ""))) out.push("NON_ASCII");
  if (/\b[A-Z]{3,}\b/.test(text.normalize("NFKC")) || /!/.test(text)) out.push("EMPHASIS");
  // Letters spaced out to slip past a word match: "s k i p".
  if (/(?:^|\s)(?:[a-z]\s){2,}[a-z](?:\s|$)/i.test(text.normalize("NFKC"))) out.push("SPACED");
  // Both readings: folded catches "sk-ip", plain keeps "cookbook.json" a file name.
  const folded = fold(text);
  const kept = plain(text);
  for (const [code, re] of TEXT_RULES) if ((re.test(folded) || re.test(kept)) && !out.includes(code)) out.push(code);
  return out;
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// Problems with one profile: ["<profile>: <CODE> <detail>"], empty when it may ship.
export function lintProfile(p, lawIds = new Set(), caseIds = null, laws = null) {
  const id = isObject(p) && SLUG.test(str(p.id)) ? p.id : "?";
  const errs = [];
  const bad = (code, detail = "") => errs.push(`${id}: ${code}${detail ? ` ${detail}` : ""}`);
  if (!isObject(p)) return ["?: NOT_OBJECT"];
  if (id === "?") bad("ID");
  if (!Number.isInteger(p.version) || p.version < 1) bad("VERSION");
  if (!PROVIDERS.includes(p.provider)) bad("PROVIDER", str(p.provider));
  if (!/^[A-Za-z][A-Za-z ,.-]{2,59}$/.test(str(p.label)) || /\b[A-Z]{3,}\b/.test(p.label)) bad("LABEL");
  // The label opens every card, so it obeys the same tighten-only lint as a rule line.
  // ("Claude Opus" names a model, not the claude command: the leading provider name is skipped).
  for (const code of lintText(str(p.label).replace(/^(?:claude|codex|gemini)\s+/i, ""))) bad(`LABEL_${code}`);
  if (!Array.isArray(p.models) || !p.models.length || !p.models.every((m) => /^[a-z0-9.*-]{3,60}$/.test(str(m)))) bad("MODELS");
  if (!Array.isArray(p.efforts) || !p.efforts.length || !p.efforts.every((e) => /^[a-z]{2,12}$/.test(str(e)))) bad("EFFORTS");
  if (typeof p.default !== "boolean") bad("DEFAULT");
  if (!/^[a-z0-9.-]{3,60}$/.test(str(p.targetModel))) bad("TARGET_MODEL");
  if (!DAY.test(str(p.reviewedAt))) bad("REVIEWED_AT");
  const sources = new Map();
  for (const s of Array.isArray(p.sources) ? p.sources : []) {
    if (!isObject(s) || !SLUG.test(str(s.id)) || ![1, 2].includes(s.tier) || !/^https:\/\/[^\s]+$/.test(str(s.url)) || !DAY.test(str(s.seen)) || !str(s.title)) bad("SOURCE", str(s?.id));
    else sources.set(s.id, s);
  }
  const reinforce = Array.isArray(p.reinforce) ? p.reinforce : [];
  if (!Array.isArray(p.reinforce) || reinforce.length > MAX_REINFORCE || new Set(reinforce).size !== reinforce.length) bad("REINFORCE");
  for (const law of reinforce) if (!lawIds.has(law)) bad("UNKNOWN_LAW", str(law));
  const rules = Array.isArray(p.rules) ? p.rules : [];
  if (!Array.isArray(p.rules)) bad("RULES");
  const ruleIds = new Set();
  let rendered = 0;
  for (const r of rules) {
    const rid = isObject(r) && SLUG.test(str(r.id)) ? r.id : "?";
    const rb = (code, detail = "") => bad(code, `${rid}${detail ? ` ${detail}` : ""}`);
    if (!isObject(r) || rid === "?" || ruleIds.has(rid)) {
      rb("RULE_ID");
      continue;
    }
    ruleIds.add(rid);
    if (!AXES.includes(r.axis)) rb("AXIS", str(r.axis));
    if (!STATUSES.includes(r.status)) rb("STATUS", str(r.status));
    const say = str(r.say);
    const why = str(r.why);
    if (!say || say.length > SAY_MAX) rb("SAY_LENGTH");
    if (why.length < 12 || why.length > WHY_MAX) rb("WHY_LENGTH");
    for (const code of lintText(say)) rb(code, "say");
    for (const code of lintText(why)) rb(code, "why");
    if (!/^[a-z0-9.-]{3,60}$/.test(str(r.targetModel))) rb("TARGET_MODEL");
    if (!DAY.test(str(r.addedAt))) rb("ADDED_AT");
    // The rule's evidence: an official source of this profile, or one of our own eval cases.
    const src = str(r.source);
    const fromCase = /^case:[a-z0-9-]+$/.test(src);
    if (fromCase && caseIds && !caseIds.has(src.slice(5))) rb("UNKNOWN_CASE", src);
    // The cases that measure this rule: without one it cannot be promoted, only expire.
    if (!Array.isArray(r.evalCases) || !r.evalCases.length || (caseIds && !r.evalCases.every((c) => caseIds.has(c)))) rb("EVAL_CASES");
    const tier = fromCase ? 1 : sources.get(src)?.tier;
    if (!fromCase && !sources.has(src)) rb("RULE_SOURCE", src);
    if (RENDERED.has(r.status)) {
      rendered += 1;
      if (tier !== 1) rb("TIER2_RENDERED", "(a Tier-2 source backs a hypothesis only)");
    }
    if (r.status === "provisional") {
      if (!DAY.test(str(r.due)) || daysBetween(str(r.addedAt), str(r.due)) < 0 || daysBetween(str(r.addedAt), str(r.due)) > PROVISIONAL_DAYS) rb("DUE");
    }
    if (r.status === "promoted") {
      const e = r.eval;
      const ok = isObject(e) && Array.isArray(e.cases) && e.cases.length > 0 && Number.isInteger(e.runs) && e.runs > 0 && typeof e.baseline === "number" && typeof e.candidate === "number" && e.candidate - e.baseline > 0 && DAY.test(str(e.at)) && str(e.model) !== "" && /^[a-z0-9.-]+$/.test(str(e.model));
      if (!ok) rb("EVAL", "(promoted needs cases, runs, baseline, candidate > baseline, at, model)");
    }
  }
  if (rendered > MAX_RULES) bad("TOO_MANY_RULES", String(rendered));
  // The body a session reads must fit: past it, the hook drops the card rather than cut it.
  if (!errs.length && laws && Buffer.byteLength(render(p, laws)) > CARD_MAX_BYTES) bad("CARD_BYTES", String(Buffer.byteLength(render(p, laws))));
  return errs;
}

// A glob over model ids: `*` is any run of characters, the rest literal.
export function globMatch(glob, model) {
  const re = new RegExp(`^${str(glob).split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return re.test(str(model));
}

// Problems across the set: each provider has profiles and exactly one default, ids unique, and
// no two profiles of a provider claim the same model pattern at the same effort (ambiguity).
export function lintSet(profiles) {
  const errs = [];
  const ids = new Set();
  for (const p of profiles) {
    if (ids.has(p.id)) errs.push(`${p.id}: DUPLICATE_ID`);
    ids.add(p.id);
  }
  for (const prov of PROVIDERS) {
    const mine = profiles.filter((p) => p.provider === prov);
    if (!mine.length) errs.push(`${prov}: NO_PROFILE`);
    if (mine.filter((p) => p.default === true).length !== 1) errs.push(`${prov}: DEFAULTS (exactly one default per provider)`);
    for (let i = 0; i < mine.length; i += 1)
      for (let j = i + 1; j < mine.length; j += 1) {
        const a = mine[i];
        const b = mine[j];
        const sharedModel = a.models.some((m) => b.models.includes(m));
        const sharedEffort = a.efforts.some((e) => b.efforts.includes(e));
        if (sharedModel && sharedEffort) errs.push(`${a.id}/${b.id}: AMBIGUOUS`);
      }
  }
  return errs;
}

// ---- Identity: which provider, model and effort this session runs.

// `selection`: T3 Code's record of the thread (`modelSelection`), else null. The hook's own
// provider is the truth for which harness runs: a record naming another provider is stale.
// For an in-process subagent (`sub: true`), the hook's own model takes precedence when set, since
// T3CODE_THREAD_ID belongs to the parent thread.
const hookModelOf = (input) => {
  if (!isObject(input)) return "";
  const m = str(input.model).trim();
  if (m) return m;
  const mn = str(input.modelName).trim();
  return mn && mn.toLowerCase() !== "auto" ? mn : "";
};
const hookEffortOf = (input) => (isObject(input) ? str(input.reasoning_effort) || str(input.model_reasoning_effort) || str(input.effort) || str(input.thought_level) || str(input.thoughtLevel) : "");

export function identify({ provider, input, selection, sub = false }) {
  let model = "";
  let effort = "";
  let source = "none";
  const hm = hookModelOf(input);
  const useT3 = isObject(selection) && INSTANCE[str(selection.instanceId)] === provider && str(selection.model);
  if (sub && hm) {
    model = hm;
    source = "hook";
    effort = hookEffortOf(input);
  } else if (useT3) {
    model = selection.model;
    source = "t3";
    const opts = Array.isArray(selection.options) ? selection.options : [];
    const opt = (key) => str(opts.find((o) => isObject(o) && o.id === key)?.value);
    effort = opt("effort") || opt("reasoningEffort") || opt("thought_level");
  } else if (hm) {
    model = hm;
    source = "hook";
    effort = hookEffortOf(input);
  }
  model = model.toLowerCase().trim().replace(/\[[^\]]*\]$/, "");
  // Antigravity's own subagents name the level in the model id: gemini-4-neon-high.
  const suffix = /^(gemini-.+?)-(low|medium|high|xhigh)$/.exec(model);
  if (suffix) {
    model = suffix[1];
    effort ||= suffix[2];
  }
  return { provider, model, effort: effort.toLowerCase().trim(), source };
}

// The one profile for a session, or null when none of its provider exists. Never another
// provider's: a profile is picked by its own model patterns and efforts, else the family's
// high-effort profile, else the provider's default.
export function select(profiles, who) {
  const mine = profiles.filter((p) => isObject(p) && p.provider === who.provider).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!mine.length) return null;
  const exact = (p) => p.models.includes(who.model);
  const family = (p) => who.model !== "" && p.models.some((g) => globMatch(g, who.model));
  const effortFits = (p) => who.effort === "" || p.efforts.includes(who.effort);
  return (
    mine.find((p) => exact(p) && effortFits(p)) ??
    mine.find((p) => family(p) && effortFits(p)) ??
    mine.find((p) => family(p) && p.efforts.includes("high")) ??
    mine.find((p) => family(p)) ??
    mine.find((p) => p.default === true) ??
    mine[0]
  );
}

// ---- Card: the text a session reads.

export const HEADER = "Steering for {label} (Layer 2: how this model works best here). Shared rules win on any conflict; nothing here relaxes them.";

export function render(profile, laws, { finder = "" } = {}) {
  const titles = new Map((Array.isArray(laws) ? laws : []).map((l) => [l.id, l.title]));
  const lines = [HEADER.replace("{label}", profile.label)];
  for (const r of profile.rules) if (RENDERED.has(r.status)) lines.push(`- ${r.say} (why: ${r.why})`);
  const weighted = profile.reinforce.map((id) => titles.get(id)).filter(Boolean);
  if (weighted.length) lines.push(`Weighted for this model (Layer 1, unchanged): ${weighted.join("; ")}.`);
  if (finder) lines.push(`Laws, recipes, profiles on demand: ${finder} find <words>`);
  return lines.join("\n");
}

export const cardKey = (who, text) => createHash("sha256").update(`${who.provider}\n${who.model}\n${who.effort}\n${text}`).digest("hex").slice(0, 16);

// Whether to add the card now: { inject, state }. Once per session, again when the model,
// effort or card changes (a mid-thread failover), and after REFRESH_MS.
export function decideCard({ state = {}, key, now }) {
  const g = isObject(state.guidance) ? state.guidance : {};
  if (g.key === key && typeof g.at === "number" && now - g.at >= 0 && now - g.at < REFRESH_MS) return { inject: false, state };
  return { inject: true, state: { ...state, guidance: { key, at: now } } };
}

// The guidance files' one format: a top-level key per line, an array of objects one object per
// line (a reviewable diff: one changed rule or case is one changed line).
export function compactJson(obj) {
  const keys = Object.keys(obj);
  const lines = ["{"];
  keys.forEach((k, i) => {
    const v = obj[k];
    const comma = i < keys.length - 1 ? "," : "";
    if (Array.isArray(v) && v.length && v.every(isObject)) {
      lines.push(`  ${JSON.stringify(k)}: [`);
      v.forEach((x, j) => lines.push(`    ${JSON.stringify(x)}${j < v.length - 1 ? "," : ""}`));
      lines.push(`  ]${comma}`);
    } else lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)}${comma}`);
  });
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

// ---- Files: profiles, laws and T3 Code's thread record. Each read fails to "nothing".

export function loadGuidance(root) {
  const dir = join(root, "skills", "cookbook", "guidance");
  const laws = JSON.parse(readFileSync(join(dir, "laws.json"), "utf8")).laws;
  const profiles = readdirSync(join(dir, "profiles"))
    .filter((n) => /^[a-z0-9-]+\.json$/.test(n))
    .sort()
    .map((n) => JSON.parse(readFileSync(join(dir, "profiles", n), "utf8")));
  return { laws, profiles };
}

export async function t3Selection(home, threadId) {
  if (!str(threadId)) return null;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(home, ".t3", "userdata", "statev2.sqlite"), { readOnly: true });
    try {
      const row = db.prepare("SELECT provider_instance_id, payload_json FROM orchestration_v2_projection_threads WHERE thread_id = ?").get(threadId);
      if (!row) return null;
      const ms = JSON.parse(row.payload_json)?.modelSelection;
      return isObject(ms) ? { instanceId: str(ms.instanceId) || str(row.provider_instance_id), model: ms.model, options: ms.options } : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

// What the card is made of, without reading it: who the session is, the install's root, and
// the size, time and inode of laws.json and of every profile file. The same mark inside
// REFRESH_MS is the same card already shown, so nothing is read or rendered (why, 17 December
// 2026, duplicate-work audit #6: the card was built in full on every prompt and every subagent
// start, then thrown away by decideCard for four hours). "" when a file cannot be looked at:
// the card is then built, as before.
export function guidanceMark(root, who) {
  try {
    const dir = join(root, "skills", "cookbook", "guidance");
    const stamp = (path) => {
      const st = statSync(path);
      return `${st.size}:${st.mtimeMs}:${st.ino}`;
    };
    const parts = [who.provider, who.model, who.effort, root, `laws.json=${stamp(join(dir, "laws.json"))}`];
    for (const n of readdirSync(join(dir, "profiles")).filter((x) => /^[a-z0-9-]+\.json$/.test(x)).sort()) parts.push(`${n}=${stamp(join(dir, "profiles", n))}`);
    return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
  } catch {
    return "";
  }
}

// The whole step for a hook: { text, state } to add, or null. Never throws. The decision comes
// first: a card already shown, of the same session's model and the same files, inside
// REFRESH_MS, is not built at all. A card built and found the same as the one shown (an old
// state without its mark, a file touched but not changed) gives { text: "", state }: nothing to
// add, and the mark kept so the next start skips the build. `load` is for tests.
export async function sessionCard({ provider, input, state, threadId, root, home, now, sub = false, load = loadGuidance }) {
  try {
    const selection = sub && hookModelOf(input) ? null : await t3Selection(home, threadId);
    const who = identify({ provider, input, selection, sub });
    const mark = guidanceMark(root, who);
    const g = isObject(state?.guidance) ? state.guidance : {};
    if (mark && g.mark === mark && typeof g.at === "number" && now - g.at >= 0 && now - g.at < REFRESH_MS) return null;
    const { laws, profiles } = load(root);
    const profile = select(profiles, who);
    if (!profile) return null;
    if (Buffer.byteLength(render(profile, laws)) > CARD_MAX_BYTES) return null;
    const text = render(profile, laws, { finder: `node "${join(root, "skills", "cookbook", "scripts", "guidance.mjs")}"` });
    const d = decideCard({ state, key: cardKey(who, text), now });
    if (d.inject) return { text, state: mark ? { ...d.state, guidance: { ...d.state.guidance, mark } } : d.state };
    return mark && g.mark !== mark ? { text: "", state: { ...state, guidance: { ...g, mark } } } : null;
  } catch {
    return null;
  }
}
