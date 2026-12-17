#!/usr/bin/env node
// Per-model guidance, Layer 3 (recipes/model-guidance.md): the index of laws, recipes and model
// profiles, the card a session gets, and the radar that says when a card needs a re-test.
//   node guidance.mjs card [--provider p --model m --effort e | --thread <T3 thread id>]
//   node guidance.mjs find <words...> [--provider p]       laws first, then recipes, profiles
//   node guidance.mjs index                                  print the index, compiled live (no stored copy to go stale)
//   node guidance.mjs check                                  lint, anchors, index compiles (exit 1)
//   node guidance.mjs doctor                                 check + home-folder anchors + live T3 coverage
//   node guidance.mjs radar [--digest <file>] [--json] [--strict]
// No model takes part; nothing here reaches the network.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROVIDERS, cardKey, compactJson, globMatch, identify, lintProfile, lintSet, loadGuidance, render, select, t3Selection } from "./guidance-lib.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GUIDANCE = join(ROOT, "skills", "cookbook", "guidance");
const STOP = new Set("the and for with from into what when your this that are any one per via own job not but all new its out use has can get set run who how why may each".split(" "));
const LAYER_RANK = { law: 0, recipe: 1, "model-profile": 2 };
export const SOURCE_STALE_DAYS = 30;

const words = (text) => [...new Set(String(text).toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, " ").split(/[^a-z0-9-]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];

// The map's rows: [{ job, recipes: ["recipes/x.md", ...] }] from SKILL.md's "## The map" table.
export function mapRows(skillText) {
  const at = skillText.indexOf("## The map");
  if (at < 0) return [];
  const rows = [];
  for (const line of skillText.slice(at).split("\n").slice(1)) {
    if (line.startsWith("## ")) break;
    if (!line.startsWith("|") || /^\|\s*-/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length < 4 || cells[0] === "Job" || /^\*\*[^*]+\*\*$/.test(cells[0])) continue;
    const recipes = [...cells[3].matchAll(/\]\((recipes\/[a-z0-9-]+\.md)\)/g)].map((m) => m[1]);
    rows.push({ job: cells[0].replace(/\*\*/g, ""), owner: cells[1].replace(/\*\*/g, ""), recipes });
  }
  return rows;
}

// The whole index, deterministic: laws, then recipes (from the map, then any other page), then
// profiles. `recipeTitles`: { "recipes/x.md": "first heading" }.
export function compileIndex({ laws, skillText, recipeTitles, profiles }) {
  const entries = [];
  for (const l of laws) entries.push({ id: `law:${l.id}`, layer: "law", appliesTo: "all", trigger: [...new Set([...l.trigger, ...words(l.title)])].sort(), path: l.path, title: l.title });
  const recipes = new Map();
  for (const row of mapRows(skillText))
    for (const r of row.recipes) {
      const e = recipes.get(r) ?? { jobs: [], words: new Set() };
      e.jobs.push(row.job);
      for (const w of [...words(row.job), ...words(row.owner)]) e.words.add(w);
      recipes.set(r, e);
    }
  for (const [r, title] of Object.entries(recipeTitles).sort()) {
    const e = recipes.get(r) ?? { jobs: [], words: new Set() };
    for (const w of [...words(title), ...words(basename(r, ".md"))]) e.words.add(w);
    recipes.set(r, { ...e, title });
  }
  for (const r of [...recipes.keys()].sort()) {
    const e = recipes.get(r);
    entries.push({ id: `recipe:${basename(r, ".md")}`, layer: "recipe", appliesTo: "all", trigger: [...e.words].sort(), path: `skills/cookbook/${r}`, title: e.jobs[0] ?? e.title ?? basename(r, ".md") });
  }
  for (const p of [...profiles].sort((a, b) => (a.id < b.id ? -1 : 1)))
    entries.push({ id: `profile:${p.id}`, layer: "model-profile", appliesTo: `${p.provider}/${p.models.join(",")}/${p.efforts.join(",")}`, trigger: [...new Set(["model", "steering", "profile", p.provider, ...words(p.label)])].sort(), path: `skills/cookbook/guidance/profiles/${p.id}.json`, title: p.label });
  return { about: "Compiled live by `node scripts/guidance.mjs index` from guidance/laws.json, SKILL.md's map, recipe headings and guidance/profiles; never stored, so it cannot go stale. Layers: law (shared, wins), recipe (shared how-to), model-profile (thin steering).", entries };
}

export function readIndexInputs(root = ROOT) {
  const skill = join(root, "skills", "cookbook");
  const recipeTitles = {};
  for (const n of readdirSync(join(skill, "recipes")).filter((n) => n.endsWith(".md")).sort()) {
    const first = readFileSync(join(skill, "recipes", n), "utf8").split("\n").find((l) => l.startsWith("# ")) ?? n;
    recipeTitles[`recipes/${n}`] = first.replace(/^#\s+/, "").trim();
  }
  const { laws, profiles } = loadGuidance(root);
  return { laws, profiles, skillText: readFileSync(join(skill, "SKILL.md"), "utf8"), recipeTitles };
}

// Ranked entries for some words; a session's provider hides other providers' profiles.
export function find(index, query, { provider = "" } = {}) {
  const q = words(query);
  if (!q.length) return [];
  const scored = [];
  for (const e of index.entries) {
    if (provider && e.layer === "model-profile" && !e.appliesTo.startsWith(`${provider}/`)) continue;
    let score = 0;
    for (const w of q) {
      if (e.trigger.includes(w)) score += 2;
      else if (w.length >= 4 && e.trigger.some((t) => t.startsWith(w) || w.startsWith(t))) score += 1;
      if (e.title.toLowerCase().includes(w)) score += 0.5;
    }
    if (score > 0) scored.push({ ...e, score });
  }
  return scored.sort((a, b) => b.score - a.score || LAYER_RANK[a.layer] - LAYER_RANK[b.layer] || (a.id < b.id ? -1 : 1)).slice(0, 8);
}

// Anchors: a law's anchor must still be in its file. In-repo always; home-folder ones when asked.
export function anchorErrors(laws, { root = ROOT, home = "", external = false } = {}) {
  const errs = [];
  for (const l of laws) {
    const ext = l.path.startsWith("~/");
    if (ext && !external) continue;
    const file = ext ? join(home, l.path.slice(2)) : join(root, l.path);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      errs.push(`law:${l.id}: FILE_MISSING ${l.path}`);
      continue;
    }
    if (!text.includes(l.anchor)) errs.push(`law:${l.id}: ANCHOR_GONE in ${l.path} (the law moved or changed: update laws.json, never the profile)`);
  }
  return errs;
}

// Cases are public: shapes and counts only. A case that names a home folder, a session or
// thread id, an email, a token or a private host fails, as does a bad regex or an unknown law.
const PRIVATE = [/\/home\/|\/users\/|~\//i, /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i, /\b[0-9a-f]{12,}\b/i, /[\w.+-]+@[\w-]+\.[\w.]+/, /\b(?:sk|ghp|gho|xox[bp]|AKIA)[-_A-Za-z0-9]{8,}/, /mcp:|thread:|chg_/];
export function caseErrors(cases, lawIds) {
  const errs = [];
  const ids = new Set();
  for (const c of Array.isArray(cases) ? cases : []) {
    const id = /^[a-z0-9-]{3,80}$/.test(String(c?.id)) ? c.id : "?";
    const bad = (code) => errs.push(`case:${id}: ${code}`);
    if (id === "?" || ids.has(id)) bad("ID");
    ids.add(id);
    if (!["failure", "contract"].includes(c.kind)) bad("KIND");
    if (!Array.isArray(c.providers) || !c.providers.length || !c.providers.every((p) => PROVIDERS.includes(p))) bad("PROVIDERS");
    if (!lawIds.has(c.law)) bad("LAW");
    if (typeof c.probe !== "string" || c.probe.length < 20) bad("PROBE");
    const regexes = [...(c.pass?.first ?? []), ...(c.pass?.any ?? []), ...(c.pass?.all ?? []), ...(c.pass?.none ?? []), ...(c.pass?.before ?? []).flat(), ...(c.signal ? [c.signal] : [])];
    if (!c.pass || !(c.pass.first?.length || c.pass.any?.length || c.pass.all?.length || c.pass.before?.length)) bad("PASS");
    for (const r of regexes) {
      try {
        new RegExp(r, "im");
      } catch {
        bad(`REGEX ${r}`);
      }
    }
    const text = JSON.stringify(c).replace(/https:\/\/example\.test\/page/g, "");
    if (PRIVATE.some((re) => re.test(text))) bad("PRIVATE (public repo: shapes and counts only)");
  }
  return errs;
}

export function checkAll(root = ROOT) {
  const inputs = readIndexInputs(root);
  const lawIds = new Set(inputs.laws.map((l) => l.id));
  const errs = [];
  const lawSeen = new Set();
  for (const l of inputs.laws) {
    if (lawSeen.has(l.id) || !/^[a-z0-9-]{2,40}$/.test(l.id) || !l.title || !l.anchor || !Array.isArray(l.trigger)) errs.push(`law:${l.id}: SHAPE`);
    lawSeen.add(l.id);
  }
  const cases = JSON.parse(readFileSync(join(root, "skills", "cookbook", "guidance", "evals", "cases.json"), "utf8")).cases;
  errs.push(...caseErrors(cases, lawIds));
  const caseIds = new Set(cases.map((c) => c.id));
  for (const p of inputs.profiles) errs.push(...lintProfile(p, lawIds, caseIds, inputs.laws));
  errs.push(...lintSet(inputs.profiles));
  errs.push(...anchorErrors(inputs.laws, { root }));
  const index = compileIndex(inputs);
  // A map row naming a recipe that has no file would index a dead path.
  for (const e of index.entries) if (e.layer === "recipe" && !(e.path.slice("skills/cookbook/".length) in inputs.recipeTitles)) errs.push(`index: RECIPE_MISSING ${e.path} (named in SKILL.md's map, no file)`);
  return { errs, index, inputs };
}

// A digest error's tool name -> provider: Claude Code's tools are capitalised (Read, Bash),
// Antigravity's and Codex's snake_case; MCP tools run under every provider (unknown).
const GEMINI_TOOLS = new Set(["read_file", "write_file", "edit_file", "run_command", "view_file", "list_dir", "grep_search", "find_by_name", "replace_file_content", "multi_replace_file_content", "command_status", "read_url_content", "search_web", "invoke_subagent"]);
const CODEX_TOOLS = new Set(["exec_command", "apply_patch", "shell", "update_plan", "write_stdin"]);
export function toolProvider(tool) {
  if (/^mcp__/.test(tool)) return "";
  if (/^[A-Z][A-Za-z]+$/.test(tool)) return "claude";
  if (GEMINI_TOOLS.has(tool)) return "gemini";
  if (CODEX_TOOLS.has(tool)) return "codex";
  return "";
}

// ---- Radar: when a card needs a re-test. Each finding: { kind, profile, detail }.
export function radar({ profiles, today, flagships, digestText = "", cases = [] }) {
  const out = [];
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  for (const p of profiles) {
    const flag = flagships[p.provider]?.filter((m) => p.models.some((g) => globMatch(g, m))) ?? [];
    if (flag.length && !flag.includes(p.targetModel)) out.push({ kind: "model-shift", profile: p.id, detail: `flagship now ${flag.join(", ")}, card targets ${p.targetModel}: re-test deletion-first (drop each rule, keep only those that still lift)` });
    for (const r of p.rules) {
      if (r.status === "provisional" && r.due && day(today) > day(r.due)) out.push({ kind: "overdue", profile: p.id, detail: `rule ${r.id} provisional past ${r.due}: run its eval, promote or reject` });
      if (r.targetModel !== p.targetModel && ["promoted", "provisional"].includes(r.status)) out.push({ kind: "rule-version", profile: p.id, detail: `rule ${r.id} targets ${r.targetModel}` });
    }
    for (const s of p.sources) if ((day(today) - day(s.seen)) / 86_400_000 > SOURCE_STALE_DAYS) out.push({ kind: "stale-source", profile: p.id, detail: `${s.id} last read ${s.seen}: re-read ${s.url}` });
  }
  // Recurring failures: the digest's "Errors that came back" bullets ("**N sessions, M times**
  // `tool: message`"), the provider read from the tool's name, matched to a case's signal.
  if (digestText) {
    const bullets = [];
    for (const m of digestText.matchAll(/^- \*\*(\d+) sessions?[^*]*\*\* `([^`]*)`/gm)) {
      const tool = m[2].split(":")[0].trim();
      bullets.push({ n: Number(m[1]), text: m[2], provider: toolProvider(tool) });
    }
    for (const c of cases.filter((c) => c.signal)) {
      const re = new RegExp(c.signal, "i");
      const by = { claude: 0, codex: 0, gemini: 0 };
      for (const b of bullets) if (b.provider && re.test(b.text)) by[b.provider] += b.n;
      for (const prov of PROVIDERS) {
        if (by[prov] < 2) continue;
        const covered = profiles.some((p) => p.provider === prov && (p.rules.some((r) => r.source === `case:${c.id}` && r.status !== "rejected") || (c.law && p.reinforce.includes(c.law))));
        if (!covered) out.push({ kind: "recurring-failure", profile: prov, detail: `case ${c.id} matched ${by[prov]} sessions: candidate hypothesis for the ${prov} card` });
      }
    }
    const tags = new Set([...digestText.matchAll(/^### .*?\[(claude|codex|antigravity)\]/gm)].map((m) => m[1].replace("antigravity", "gemini")));
    for (const b of bullets) if (b.provider) tags.add(b.provider);
    for (const prov of PROVIDERS) if (!tags.has(prov)) out.push({ kind: "no-data", profile: prov, detail: "no sessions of this provider in the digest: its failure evidence cannot be measured" });
  } else out.push({ kind: "no-digest", profile: "all", detail: "no agent-log digest to read: recurring failures cannot be checked (fails --strict)" });
  return out;
}

// The weekly digest's section: what in the cards needs a re-test, from this week's errors.
export async function radarSection(digestText, today) {
  const { profiles } = loadGuidance(ROOT);
  const cases = JSON.parse(readFileSync(join(GUIDANCE, "evals", "cases.json"), "utf8")).cases;
  const findings = radar({ profiles, today, flagships: await flagshipsNow(), digestText, cases });
  const lines = findings.map((f) => `- [${f.kind}] ${f.profile}: ${f.detail}`);
  return `\n\n## Guidance radar (per-model cards, recipes/model-guidance.md)\n\n${lines.length ? lines.join("\n") : "Nothing to re-test."}\n`;
}

async function flagshipsNow() {
  const { DEFAULT_MODELS } = await import("./model-budget.mjs");
  const by = { claude: [], codex: [], gemini: [] };
  const inst = { claudeAgent: "claude", codex: "codex", antigravity: "gemini" };
  for (const m of Object.values(DEFAULT_MODELS)) by[inst[m.providerInstanceId]]?.push(m.model);
  return by;
}

const arg = (argv, name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] ?? "" : "");

async function main(argv) {
  const cmd = argv[0] ?? "";
  if (cmd === "index") {
    process.stdout.write(compactJson(compileIndex(readIndexInputs(ROOT))));
    return 0;
  }
  if (cmd === "check" || cmd === "doctor") {
    const { errs, inputs } = checkAll();
    if (cmd === "doctor") {
      errs.push(...anchorErrors(inputs.laws, { home: homedir(), external: true }));
      try {
        const { DatabaseSync } = await import("node:sqlite");
        const db = new DatabaseSync(join(homedir(), ".t3", "userdata", "statev2.sqlite"), { readOnly: true });
        const seen = new Set();
        for (const row of db.prepare("SELECT payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL").iterate()) {
          const ms = JSON.parse(row.payload_json)?.modelSelection;
          if (!ms?.model) continue;
          const provider = { claudeAgent: "claude", codex: "codex", antigravity: "gemini" }[ms.instanceId];
          if (!provider) continue;
          const who = identify({ provider, selection: ms });
          const key = `${who.provider}/${who.model}/${who.effort}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const p = select(inputs.profiles, who);
          const exact = p && p.models.some((g) => globMatch(g, who.model)) && (who.effort === "" || p.efforts.includes(who.effort));
          process.stdout.write(`${exact ? "ok      " : "fallback"} ${key} -> ${p?.id ?? "none"}\n`);
        }
        db.close();
      } catch (e) {
        process.stdout.write(`T3 coverage: not readable here (${e.code ?? e.message})\n`);
      }
    }
    for (const e of errs) process.stdout.write(`${e}\n`);
    process.stdout.write(errs.length ? `guidance: ${errs.length} problem(s)\n` : "guidance: clean\n");
    return errs.length ? 1 : 0;
  }
  if (cmd === "card") {
    const { laws, profiles } = loadGuidance(ROOT);
    const thread = arg(argv, "--thread");
    const provider = arg(argv, "--provider") || "claude";
    const selection = thread ? await t3Selection(homedir(), thread) : null;
    const prov = selection ? ({ claudeAgent: "claude", codex: "codex", antigravity: "gemini" }[selection.instanceId] ?? provider) : provider;
    const who = identify({ provider: prov, input: { model: arg(argv, "--model"), effort: arg(argv, "--effort") }, selection });
    const p = select(profiles, who);
    if (!p) return 1;
    const text = render(p, laws, { finder: `node "${join(ROOT, "skills", "cookbook", "scripts", "guidance.mjs")}"` });
    process.stdout.write(`# ${who.provider}/${who.model || "?"}/${who.effort || "?"} (${who.source}) -> ${p.id} [${cardKey(who, text)}, ${Buffer.byteLength(text)} bytes]\n${text}\n`);
    return 0;
  }
  if (cmd === "find") {
    const index = compileIndex(readIndexInputs(ROOT));
    const provider = arg(argv, "--provider");
    const query = argv.slice(1).filter((w, i, a) => w !== "--provider" && a[i - 1] !== "--provider").join(" ");
    const hits = find(index, query, { provider });
    for (const h of hits) process.stdout.write(`${h.layer.padEnd(13)} ${h.id.padEnd(34)} ${h.path}  ${h.title}\n`);
    if (!hits.length) process.stdout.write("no match: try other words, or read SKILL.md's map\n");
    return 0;
  }
  if (cmd === "radar") {
    const { profiles } = loadGuidance(ROOT);
    const cases = JSON.parse(readFileSync(join(GUIDANCE, "evals", "cases.json"), "utf8")).cases;
    let digestFile = arg(argv, "--digest");
    if (!digestFile) {
      const dir = join(homedir(), ".local", "share", "agent-log", "digests");
      let files = [];
      try {
        files = readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n)).sort();
      } catch {
        files = [];
      }
      digestFile = files.length ? join(dir, files.at(-1)) : "";
    }
    const findings = radar({ profiles, today: new Date().toISOString().slice(0, 10), flagships: await flagshipsNow(), digestText: digestFile ? readFileSync(digestFile, "utf8") : "", cases });
    if (argv.includes("--json")) process.stdout.write(`${JSON.stringify({ digest: digestFile ? basename(digestFile) : null, findings }, null, 2)}\n`);
    else {
      process.stdout.write(`Guidance radar (${digestFile ? basename(digestFile) : "no digest"}): ${findings.length} finding(s)\n`);
      for (const f of findings) process.stdout.write(`- [${f.kind}] ${f.profile}: ${f.detail}\n`);
    }
    return argv.includes("--strict") && findings.length ? 1 : 0;
  }
  process.stdout.write("usage: guidance.mjs card|find|index|check|doctor|radar (see the file's head)\n");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
