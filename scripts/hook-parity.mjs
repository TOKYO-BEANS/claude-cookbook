#!/usr/bin/env node
// Provider parity of the plugin's hooks (recipes/provider-parity.md). The owner's rules bind
// Claude Code, Codex and Gemini alike, but a Claude Code hook runs in Claude Code only. So every
// file in plugins/cookbook/hooks belongs to one rule in plugins/cookbook/hooks/parity.json, and
// each rule says how it holds for each of the three providers:
//   hook         the provider's own hook stops or tells it
//   check        a script, test or Spine gate that runs whichever provider did the work
//   instruction  only a written rule the agent must follow: a gap, with what would close it
//   absent       nothing: a gap, with what would close it
// A gap is never a silent pass: it is listed, counted against `maxGaps`, and closed or approved
// by the owner (`ownerApproved`: the date and the owner's words). A rule's `sha256` is the hash of
// its files, so a changed hook fails `npm test` until its three entries are looked at again:
//   node scripts/hook-parity.mjs --update   restamp every rule after that look
//   node scripts/hook-parity.mjs            list the rules and the gaps
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROVIDERS = Object.freeze(["claude", "codex", "gemini"]);
export const LEVELS = Object.freeze(["hook", "check", "instruction", "absent"]);
const GAP_LEVELS = new Set(["instruction", "absent"]);
const ROOT = fileURLToPath(new URL("../plugins/cookbook/", import.meta.url));
const MANIFEST = "hooks/parity.json";
const UNLISTED = new Set(["hooks.json", "parity.json"]);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v) => (typeof v === "string" ? v.trim() : "");
const DATED = /^\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d: \S.{5}/;
// Every script a hooks.json command names under the plugin's folder: any folder, any extension,
// and each one of a compound command.
// The one shape a hook command has: a runner, one script of the plugin, then plain arguments
// (a word of letters, digits and _ = . : / -, or the plugin's own folder). Anything else (a second
// command after && ; |, another program with the script as its argument, inline code) could run
// what no rule covers, so it is an error. Each piece starts with a different character, so the
// pattern reads a command in one way only.
const COMMAND = /^(?:node|bash) "\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)"(?: (?:"\$\{CLAUDE_PLUGIN_ROOT\}"|[A-Za-z0-9_=.:/-]+))*$/;

export function hashOf(files, read) {
  const h = createHash("sha256");
  for (const f of files) h.update(`${f}\n`).update(read(f)).update("\n");
  return h.digest("hex");
}

// A provider's entry in a rule is a gap unless the owner approved it as it is.
export const isGap = (entry) => isObject(entry) && GAP_LEVELS.has(entry.level) && !text(entry.ownerApproved);

// { errors, gaps: [{ id, provider, level, gap }] }. `hookFiles`: the names in plugins/cookbook/hooks;
// `read(path)`: a file's bytes by its path from plugins/cookbook; `commands`: hooks.json's commands.
export function audit(manifest, { hookFiles, read, commands = [] }) {
  const errors = [];
  const gaps = [];
  const rules = Array.isArray(manifest?.rules) ? manifest.rules : [];
  if (!rules.length) errors.push("parity.json: no rules");
  const owner = new Map();
  const ids = new Set();
  for (const rule of rules) {
    const id = text(rule?.id) || "(no id)";
    if (ids.has(id)) errors.push(`${id}: listed twice`);
    ids.add(id);
    if (!text(rule?.rule)) errors.push(`${id}: no "rule" (what it enforces, in words)`);
    const files = Array.isArray(rule?.files) ? rule.files.filter((f) => typeof f === "string") : [];
    if (!files.length) errors.push(`${id}: no files`);
    for (const f of files) {
      if (owner.has(f)) errors.push(`${f}: in two rules (${owner.get(f)}, ${id})`);
      owner.set(f, id);
    }
    let hash = "";
    try {
      hash = hashOf(files, read);
    } catch {
      errors.push(`${id}: a listed file is not there`);
    }
    if (hash && rule.sha256 !== hash) errors.push(`${id}: its files changed since its three provider entries were last looked at. Look at claude, codex and gemini again (does the change reach all three?), then run \`node scripts/hook-parity.mjs --update\``);
    for (const p of PROVIDERS) {
      const e = rule?.[p];
      if (!isObject(e)) {
        errors.push(`${id}: no "${p}" entry. An owner's rule binds Claude Code, Codex and Gemini: say how it holds for each (level + how), or what would close the gap`);
        continue;
      }
      if (!LEVELS.includes(e.level)) errors.push(`${id}.${p}: level is one of ${LEVELS.join(", ")}`);
      if (!text(e.how)) errors.push(`${id}.${p}: no "how" (where it is enforced, or what the agent has in its place)`);
      if (GAP_LEVELS.has(e.level) && !text(e.ownerApproved) && text(e.gap).length < 20) errors.push(`${id}.${p}: level "${e.level}" is a gap: say in "gap" what would close it, or give "ownerApproved" (date and the owner's words)`);
      if (text(e.ownerApproved) && !DATED.test(e.ownerApproved)) errors.push(`${id}.${p}: "ownerApproved" starts with the day the owner said it, then the words (like "2 December 2026: ...")`);
      if (isGap(e)) gaps.push({ id, provider: p, level: e.level, gap: text(e.gap) });
    }
  }
  for (const f of hookFiles) if (!UNLISTED.has(f) && !owner.has(`hooks/${f}`)) errors.push(`hooks/${f}: in no rule of parity.json. A new hook declares how it holds for claude, codex and gemini`);
  for (const c of commands) {
    // Fail closed: a command the check cannot tie to a rule is an error, never a pass.
    const m = COMMAND.exec(String(c));
    if (!m || m[1].split("/").includes("..")) errors.push(`hooks.json runs \`${String(c).slice(0, 120)}\`, which is not one script of the plugin and nothing else: a hook command is \`node|bash "\${CLAUDE_PLUGIN_ROOT}/<script listed in a rule of parity.json>"\` with plain arguments only (no &&, ;, |, no other program, no inline code)`);
    else if (!owner.has(m[1])) errors.push(`hooks.json runs ${m[1]}, which is in no rule of parity.json`);
  }
  const max = manifest?.maxGaps;
  if (!Number.isInteger(max) || max < 0) errors.push("parity.json: maxGaps is a whole number");
  else if (gaps.length > max) errors.push(`${gaps.length} gaps, but maxGaps is ${max}: a new gap is closed, or approved by the owner, or maxGaps is raised in the same Change where a reviewer sees it`);
  else if (gaps.length < max) errors.push(`${gaps.length} gaps, but maxGaps is ${max}: lower maxGaps to ${gaps.length} so a closed gap stays closed`);
  return { errors, gaps };
}

export function load(root = ROOT) {
  const read = (f) => readFileSync(join(root, f));
  const manifest = JSON.parse(read(MANIFEST).toString("utf8"));
  const hookFiles = readdirSync(join(root, "hooks")).sort();
  const hooks = JSON.parse(read("hooks/hooks.json").toString("utf8")).hooks ?? {};
  const commands = Object.values(hooks).flatMap((groups) => groups.flatMap((g) => (g.hooks ?? []).map((h) => String(h.command ?? ""))));
  return { manifest, hookFiles, read, commands };
}

const invoked = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
};

if (invoked()) {
  const { manifest, hookFiles, read, commands } = load();
  if (process.argv.includes("--update")) {
    for (const rule of manifest.rules) rule.sha256 = hashOf(rule.files, read);
    manifest.maxGaps = manifest.rules.reduce((n, r) => n + PROVIDERS.filter((p) => isGap(r[p])).length, 0);
    writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const { errors, gaps } = audit(manifest, { hookFiles, read, commands });
  for (const rule of manifest.rules) process.stdout.write(`${rule.id}: ${PROVIDERS.map((p) => `${p}=${rule[p]?.level ?? "MISSING"}`).join(" ")}\n`);
  process.stdout.write(`\n${gaps.length} gap(s) of ${manifest.rules.length * PROVIDERS.length} entries:\n${gaps.map((g) => `- ${g.id}.${g.provider} (${g.level}): ${g.gap}`).join("\n")}\n`);
  for (const e of errors) process.stdout.write(`ERROR ${e}\n`);
  process.exitCode = errors.length ? 1 : 0;
}
