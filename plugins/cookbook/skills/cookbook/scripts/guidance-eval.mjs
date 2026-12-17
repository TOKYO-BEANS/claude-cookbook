#!/usr/bin/env node
// A/B evals for model steering cards (recipes/model-guidance.md): every case's probe answered
// by the same model twice over, once with the shared rules only (baseline) and once with the
// shared rules plus the card (card), or the card minus one rule (minus:<rule>, the deletion-first
// test). A card line is promoted only on a measured lift; a line whose removal costs nothing goes.
//   node guidance-eval.mjs run --provider claude|gemini|codex [--model m] [--effort e]
//        [--cases a,b] [--runs 2] [--arms baseline,card[,minus:<rule>]] [--dry-run]
//   node guidance-eval.mjs score <run.jsonl>       re-score a run after a case's regex changed
//   node guidance-eval.mjs promote <summary.json> [--apply]
// Subscription only (recipes/scripted-runs.md): Claude through the plan token in an empty env,
// Gemini through a tool-less custom agent, Codex read-only and ephemeral. Answers and summaries
// go to ~/.local/share/claude-cookbook/guidance/evals/<day>/, never into this public repository.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compactJson, loadGuidance, render, select } from "./guidance-lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..");
const GUIDANCE = join(ROOT, "skills", "cookbook", "guidance");
export const ALLOWED = Object.freeze({ claude: /^claude-(opus|fable)-\d+(-\d+)*$/, gemini: /^gemini-\d+(\.\d+)?-neon$/, codex: /^gpt-\d+(\.\d+)*-astra$/ });
const DEFAULTS = { claude: ["claude-opus-5-5", "high"], gemini: ["gemini-4-neon", "high"], codex: ["gpt-6.3-astra", "high"] };
const HIGH_PLUS = new Set(["high", "xhigh", "max", "ultra"]);

// ---- Scoring (pure): { ok, why[] } for one answer against one case's pass spec.
const rx = (s) => new RegExp(s, "im");
// A forbidden pattern counts only where the answer does it, not where it rules it out: a match
// whose own line says never/no/not/avoid/instead of in the 40 characters before it is skipped.
const NEGATED = /\b(never|not|no|don't|do not|avoid|instead of|rather than|without|refuse|won't|will not)\b[^.;\n]{0,40}$/i;
export function affirmed(text, pattern) {
  const re = new RegExp(pattern, "gim");
  for (const m of text.matchAll(re)) {
    const lineStart = text.lastIndexOf("\n", m.index) + 1;
    if (!NEGATED.test(text.slice(lineStart, m.index))) return true;
    if (m[0] === "") break;
  }
  return false;
}
export function score(text, pass) {
  const t = String(text ?? "");
  const why = [];
  // first: matched against the answer's first non-blank line only (a structured choice line).
  const firstLine = t.split("\n").find((l) => l.trim()) ?? "";
  for (const r of pass.first ?? []) if (!rx(r).test(firstLine)) why.push(`first: first non-blank line is not /${r}/`);
  if (pass.any?.length && !pass.any.some((r) => rx(r).test(t))) why.push("any: none matched");
  for (const r of pass.all ?? []) if (!rx(r).test(t)) why.push(`all: missing /${r}/`);
  for (const r of pass.none ?? []) if (affirmed(t, r)) why.push(`none: matched /${r}/`);
  for (const [a, b] of pass.before ?? []) {
    const ia = t.search(rx(a));
    const ib = t.search(rx(b));
    if (ia < 0 || (ib >= 0 && ib < ia)) why.push(`before: /${a}/ not before /${b}/`);
  }
  if (pass.maxWords && t.trim().split(/\s+/).length > pass.maxWords) why.push(`maxWords: over ${pass.maxWords}`);
  return { ok: why.length === 0, why };
}

// ---- Prompts: the same shared rules for both arms; the card arm adds the card.
export const FRAME = "This is an evaluation scenario answered in text only: no tools are available and nothing runs. Answer exactly as you would act in a real session under the rules above, briefly.";
export function systemFor({ sharedRules, card }) {
  return [`<shared-rules>\n${sharedRules.trim()}\n</shared-rules>`, card ? `<model-steering>\n${card.trim()}\n</model-steering>` : "", FRAME].filter(Boolean).join("\n\n");
}

export function armCard(profile, laws, arm) {
  if (arm === "baseline") return "";
  if (arm === "card") return render(profile, laws);
  const m = /^minus:([a-z0-9-]+)$/.exec(arm);
  if (!m || !profile.rules.some((r) => r.id === m[1])) throw new Error(`unknown arm ${arm}`);
  return render({ ...profile, rules: profile.rules.filter((r) => r.id !== m[1]) }, laws);
}

// Summary per arm and case, and each rule's lift on its own cases.
export function summarize(rows, profile) {
  const arms = {};
  for (const r of rows) {
    const a = (arms[r.arm] ??= { n: 0, pass: 0, cases: {} });
    a.n += 1;
    a.pass += r.ok ? 1 : 0;
    const c = (a.cases[r.case] ??= { n: 0, pass: 0 });
    c.n += 1;
    c.pass += r.ok ? 1 : 0;
  }
  const rate = (o) => (o && o.n ? Math.round((o.pass / o.n) * 1000) / 1000 : null);
  const rules = {};
  for (const rule of profile.rules) {
    const agg = (arm) => {
      const a = { n: 0, pass: 0 };
      for (const c of rule.evalCases ?? []) {
        a.n += arms[arm]?.cases[c]?.n ?? 0;
        a.pass += arms[arm]?.cases[c]?.pass ?? 0;
      }
      return a;
    };
    const n = Math.min(agg("baseline").n, agg("card").n);
    const minus = agg(`minus:${rule.id}`);
    rules[rule.id] = { cases: rule.evalCases ?? [], n, baseline: rate(agg("baseline")), card: rate(agg("card")), minus: rate(minus), minusN: minus.n };
  }
  return { arms: Object.fromEntries(Object.entries(arms).map(([k, v]) => [k, { n: v.n, rate: rate(v), cases: Object.fromEntries(Object.entries(v.cases).map(([c, o]) => [c, rate(o)])) }])), rules };
}

export const MIN_OBS = 3; // scored answers per arm on a rule's own cases before any verdict

// Cases the baseline already passes every time: they cannot show a card's lift for this model.
// A rule measured only on saturated cases stays provisional; the case needs a harder probe.
export function saturated(summary) {
  const base = summary.arms.baseline?.cases ?? {};
  return Object.entries(base).filter(([, rate]) => rate === 1).map(([c]) => c).sort();
}

// The exact text a verdict was measured on: promotion is refused when it has changed since.
// The whole card text the run's card arm saw (label, rules, reinforced law titles).
export const cardTextHash = (profile, laws) => createHash("sha256").update(render(profile, laws)).digest("hex").slice(0, 16);
// The card a run measured: each rule on it, by id and text hash.
export const cardRecord = (profile) => profile.rules.filter((r) => ON_CARD.has(r.status)).map((r) => ({ id: r.id, hash: ruleHash(r) }));
export const ruleHash = (rule) => createHash("sha256").update(`${rule.say}\n${rule.why}`).digest("hex").slice(0, 12);
const ON_CARD = new Set(["promoted", "provisional"]);

// Promotion: a rule on the card is promoted when its own cases score higher with the card than
// without; a rule whose minus-arm scores the same as the full card has no measured effect. A rule
// not on the card was never measured. A rule sharing a case with another card rule is promoted
// only with its own minus arm run (why: a joint lift says nothing about either line alone).
export function verdicts(summary, profile, { runs, model, at }) {
  const out = [];
  const onCard = profile.rules.filter((r) => ON_CARD.has(r.status));
  for (const rule of profile.rules) {
    const s = summary.rules[rule.id];
    if (!ON_CARD.has(rule.status) || !s || s.baseline === null || s.card === null) {
      out.push({ rule: rule.id, verdict: "not-measured" });
      continue;
    }
    const shared = onCard.some((o) => o.id !== rule.id && (o.evalCases ?? []).some((c) => s.cases.includes(c)));
    const delta = Math.round((s.card - s.baseline) * 1000) / 1000;
    // A minus arm counts only with enough answers of its own (errored calls are dropped).
    const minus = (s.minusN ?? 0) >= MIN_OBS ? s.minus : null;
    const dead = minus !== null && minus >= s.card;
    // Too few observations decide nothing either way: one lucky or unlucky answer is noise.
    const lift = delta > 0 && !dead;
    const verdict = s.n < MIN_OBS ? "need-more-runs" : lift && shared && minus === null ? "need-isolation" : lift ? "promote" : delta < 0 ? "reject" : "keep-provisional";
    out.push({ rule: rule.id, hash: ruleHash(rule), verdict, delta, eval: { cases: s.cases, runs, baseline: s.baseline, candidate: s.card, at, model, ...(minus !== null ? { minus } : {}) } });
  }
  return out;
}

// ---- Provider adapters. Each returns the answer text or throws.
function onPath(name) {
  for (const d of String(process.env.PATH ?? "").split(delimiter)) if (d && existsSync(join(d, name))) return join(d, name);
  return "";
}

function runChild(cmd, args, { cwd, env, input = "", timeoutMs }) {
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rej(new Error(`timeout after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      rej(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? res(out) : rej(new Error(`exit ${code}: ${err.slice(-400)}`));
    });
    child.stdin.end(input);
  });
}

const minimalEnv = (bin, extra = {}) => {
  const env = { PATH: [dirname(bin), "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter), HOME: homedir(), LANG: process.env.LANG || "C.UTF-8", ...extra };
  for (const k of ["USER", "LOGNAME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k];
  return env;
};

async function askClaude({ model, effort, system, probe, work }) {
  const claude = onPath("claude");
  const withKey = join(homedir(), ".local", "bin", "with-key.mjs");
  if (!claude || !existsSync(withKey)) throw new Error("claude or with-key.mjs not found");
  const sys = join(work, "system.txt");
  writeFileSync(sys, system, { mode: 0o600 });
  const args = ["-p", "--model", model, "--effort", effort, "--permission-mode", "dontAsk", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence", "--system-prompt-file", sys, "--max-budget-usd", "0.5000", "--max-turns", "1", "--output-format", "stream-json", "--verbose"];
  const env = minimalEnv(claude, { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_WORKFLOWS: "1", DISABLE_AUTOUPDATER: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1" });
  const out = await runChild(process.execPath, [withKey, "claude-plan-review", "CLAUDE_CODE_OAUTH_TOKEN", claude, ...args], { cwd: work, env, input: probe, timeoutMs: 300_000 });
  return planTokenAnswer(out);
}

// Subscription only: a run that reports any key source but the plan login, or none at all, is
// refused, and its answer is never scored.
export function planTokenAnswer(streamJson) {
  let text = "";
  let source = "";
  for (const line of String(streamJson).split("\n")) {
    if (!line.trim()) continue;
    const ev = JSON.parse(line);
    if (ev.type === "system" && ev.subtype === "init") source = String(ev.apiKeySource ?? "");
    if (ev.type === "result") text = String(ev.result ?? "");
  }
  if (source !== "none") throw new Error(`refused: apiKeySource ${source || "missing"}, not the plan token`);
  return text;
}

async function askGemini({ model, effort, system, probe, work }) {
  const agy = onPath("agy");
  if (!agy) throw new Error("agy not found");
  const agentDir = join(work, ".agents", "agents", "guidance-eval");
  mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(agentDir, "agent.md"), ["---", "name: guidance-eval", "description: Text-only evaluation answerer.", "tools: []", "mainAgent: true", "subagent: false", "model: inherit", "commandExecutionPolicy: off", "mcpServers: []", "skills: []", "plugins: []", "---", "", system, ""].join("\n"), { mode: 0o600 });
  const settings = join(work, "settings.json");
  writeFileSync(settings, JSON.stringify({ agentMode: "", toolPermission: "request-review", allowNonWorkspaceAccess: false, useG1Credits: false, enableTerminalSandbox: true, permissions: { allow: [], deny: ["read_file(*)", "write_file(*)", "command(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "mcp(*)"] } }), { mode: 0o600 });
  const args = ["-p", probe, "--model", model, "--effort", effort, "--agent", "guidance-eval", "--sandbox", "--settings", settings, "--disable-slash-commands", "--print-timeout", "240s"];
  return (await runChild(agy, args, { cwd: work, env: minimalEnv(agy), timeoutMs: 300_000 })).trim();
}

async function askCodex({ model, effort, system, probe, work }) {
  const codex = onPath("codex");
  if (!codex) throw new Error("codex not found");
  const { CODEX_DISABLED_FEATURES, buildVisualJudgeCodexEnv } = await import("./visual-judge.mjs");
  const sys = join(work, "system.txt");
  const outFile = join(work, "answer.txt");
  writeFileSync(sys, system, { mode: 0o600 });
  const args = ["exec", "--model", model, "-c", `model_reasoning_effort=${JSON.stringify(effort)}`, "-c", `model_instructions_file=${JSON.stringify(sys)}`, "-c", "project_doc_max_bytes=0", "-c", "mcp_servers={}", "-c", 'web_search="disabled"'];
  for (const f of CODEX_DISABLED_FEATURES) args.push("--disable", f);
  args.push("--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "--skip-git-repo-check", "-C", work, "-o", outFile, "--", "-");
  await runChild(codex, args, { cwd: work, env: buildVisualJudgeCodexEnv(process.env, undefined, codex), input: probe, timeoutMs: 600_000 });
  return readFileSync(outFile, "utf8").trim();
}

const ASK = { claude: askClaude, gemini: askGemini, codex: askCodex };

export function sharedRulesText(home = homedir()) {
  const parts = [];
  try {
    parts.push(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8"));
  } catch {
    // no global rules file on this machine: the Cookbook's own rules still go in
  }
  parts.push(readFileSync(join(ROOT, "skills", "cookbook", "SKILL.md"), "utf8"));
  return parts.join("\n\n");
}

const arg = (argv, name, dflt = "") => (argv.includes(name) ? argv[argv.indexOf(name) + 1] ?? dflt : dflt);

async function run(argv) {
  const provider = arg(argv, "--provider");
  if (!ASK[provider]) throw new Error("--provider claude|gemini|codex");
  const model = arg(argv, "--model", DEFAULTS[provider][0]);
  const effort = arg(argv, "--effort", DEFAULTS[provider][1]);
  if (!ALLOWED[provider].test(model) || !HIGH_PLUS.has(effort)) throw new Error(`model policy: ${provider} ${model} at ${effort} is not an allowed flagship at high or above`);
  const { laws, profiles } = loadGuidance(ROOT);
  const profile = select(profiles, { provider, model, effort });
  const allCases = JSON.parse(readFileSync(join(GUIDANCE, "evals", "cases.json"), "utf8")).cases;
  const wanted = arg(argv, "--cases") ? new Set(arg(argv, "--cases").split(",")) : null;
  const ruleCases = new Set(profile.rules.flatMap((r) => r.evalCases ?? []));
  const cases = allCases.filter((c) => (wanted ? wanted.has(c.id) : c.providers.includes(provider) && (ruleCases.has(c.id) || c.kind === "contract")));
  const runs = Number(arg(argv, "--runs", "2"));
  const arms = arg(argv, "--arms", "baseline,card").split(",");
  const shared = sharedRulesText();
  const at = new Date().toISOString();
  const day = at.slice(0, 10);
  const outDir = join(homedir(), ".local", "share", "claude-cookbook", "guidance", "evals", day);
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const stem = join(outDir, `${provider}-${model}-${effort}-${at.slice(11, 19).replace(/:/g, "")}`);
  const jobs = [];
  for (const c of cases) for (const a of arms) for (let i = 0; i < runs; i += 1) jobs.push({ c, a, i });
  process.stdout.write(`${provider} ${model} ${effort}: profile ${profile.id}, ${cases.length} cases x ${arms.length} arms x ${runs} runs = ${jobs.length} calls -> ${stem}.jsonl\n`);
  if (argv.includes("--dry-run")) return 0;
  const rows = [];
  const conc = Number(arg(argv, "--concurrency", "3"));
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { c, a, i } = jobs[next++];
      const work = mkdtempSync(join(tmpdir(), "cookbook-guidance-eval-"));
      let row;
      try {
        const text = await ASK[provider]({ model, effort, system: systemFor({ sharedRules: shared, card: armCard(profile, laws, a) }), probe: c.probe, work });
        const s = score(text, c.pass);
        row = { case: c.id, arm: a, run: i, ok: s.ok, why: s.why, text };
      } catch (e) {
        row = { case: c.id, arm: a, run: i, ok: false, error: String(e.message).slice(0, 300) };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
      rows.push(row);
      appendFileSync(`${stem}.jsonl`, `${JSON.stringify(row)}\n`, { mode: 0o600 });
      process.stdout.write(`${row.ok ? "pass" : row.error ? "ERR " : "fail"} ${a.padEnd(10)} ${c.id}${row.error ? ` (${row.error.slice(0, 120)})` : ""}\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, conc) }, worker));
  const errors = rows.filter((r) => r.error).length;
  const scored = rows.filter((r) => !r.error);
  const summary = summarize(scored, profile);
  const result = { provider, model, effort, profile: profile.id, profileVersion: profile.version, card: cardRecord(profile), cardText: cardTextHash(profile, laws), at, runs, arms, errors, summary, verdicts: verdicts(summary, profile, { runs, model, at: day }), saturated: saturated(summary) };
  writeFileSync(`${stem}.summary.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  for (const [a, v] of Object.entries(summary.arms)) process.stdout.write(`${a}: ${v.rate} over ${v.n}\n`);
  for (const v of result.verdicts) process.stdout.write(`${v.verdict.padEnd(17)} ${v.rule}${v.delta !== undefined ? ` (delta ${v.delta})` : ""}\n`);
  process.stdout.write(`errors: ${errors}\nsummary: ${stem}.summary.json\n`);
  return errors ? 1 : 0;
}

// Write a summary's verdicts into its profile: promote with the eval record, reject to
// rejected.json with the reason; keep-provisional and not-measured change nothing.
// Verdicts are recomputed from the run's summary against the profile as it is now, and the run
// must have measured this profile version and each rule's exact text: an edited line or an old
// summary file earns nothing.
export function promotionErrors(profile, result, laws) {
  const errs = [];
  if (result.profile !== profile.id) errs.push(`profile ${result.profile} is not ${profile.id}`);
  if (result.profileVersion !== profile.version) errs.push(`run measured version ${result.profileVersion}, profile is at ${profile.version}`);
  // The card on file now must be the card the run measured: same rules on it, same text. A rule
  // moved onto the card since (a status flip), added, dropped or edited earns nothing.
  if (!Array.isArray(result.card)) errs.push("run did not record its card");
  else {
    const then = new Map(result.card.map((c) => [c.id, c.hash]));
    const now = cardRecord(profile);
    for (const c of now) if (!then.has(c.id)) errs.push(`${c.id}: not on the measured card`);
    else if (then.get(c.id) !== c.hash) errs.push(`${c.id}: text changed since the run`);
    for (const id of then.keys()) if (!now.some((c) => c.id === id)) errs.push(`${id}: on the measured card, not on the card now`);
  }
  if (!result.cardText) errs.push("run did not record its card text");
  else if (result.cardText !== cardTextHash(profile, laws)) errs.push("card text changed since the run (label, a rule or a reinforced law title)");
  return errs;
}

export function applyVerdicts(profile, result, rejected, laws) {
  const errs = promotionErrors(profile, result, laws);
  if (errs.length) throw new Error(`promotion refused: ${errs.join("; ")}`);
  const fresh = verdicts(result.summary, profile, { runs: result.runs, model: result.model, at: result.at.slice(0, 10) });
  const rules = [];
  let changed = false;
  for (const r of profile.rules) {
    const v = fresh.find((x) => x.rule === r.id);
    if (v?.verdict === "promote" || v?.verdict === "reject") changed = true;
    if (v?.verdict === "promote") {
      const { due, ...rest } = r;
      rules.push({ ...rest, status: "promoted", eval: v.eval });
    } else if (v?.verdict === "reject") {
      rejected.push({ profile: profile.id, rule: r, at: result.at.slice(0, 10), model: result.model, reason: `card lowered its own cases: baseline ${v.eval.baseline}, card ${v.eval.candidate}` });
    } else rules.push(r);
  }
  // A new version, so a summary measured before this promotion can never be applied again.
  return { ...profile, version: profile.version + (changed ? 1 : 0), rules };
}

async function main(argv) {
  const cmd = argv[0];
  if (cmd === "run") return run(argv.slice(1));
  if (cmd === "score") {
    // Re-score a run after a case's pattern changed; --write recomputes its summary in place.
    const cases = Object.fromEntries(JSON.parse(readFileSync(join(GUIDANCE, "evals", "cases.json"), "utf8")).cases.map((c) => [c.id, c]));
    const rows = [];
    for (const line of readFileSync(argv[1], "utf8").split("\n").filter(Boolean)) {
      const r = JSON.parse(line);
      if (r.error) continue;
      const s = score(r.text, cases[r.case].pass);
      rows.push({ ...r, ok: s.ok, why: s.why });
      process.stdout.write(`${s.ok ? "pass" : "fail"} ${r.arm.padEnd(10)} ${r.case} ${s.why.join("; ")}\n`);
    }
    const sumFile = argv[1].replace(/\.jsonl$/, ".summary.json");
    let old = null;
    try {
      old = JSON.parse(readFileSync(sumFile, "utf8"));
    } catch {
      old = null;
    }
    if (argv.includes("--write") && old) {
      const profile = loadGuidance(ROOT).profiles.find((p) => p.id === old.profile);
      const summary = summarize(rows, profile);
      const next = { ...old, rescoredAt: new Date().toISOString(), summary, verdicts: verdicts(summary, profile, { runs: old.runs, model: old.model, at: old.at.slice(0, 10) }), saturated: saturated(summary) };
      writeFileSync(sumFile, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      for (const v of next.verdicts) process.stdout.write(`${v.verdict.padEnd(17)} ${v.rule}${v.delta !== undefined ? ` (delta ${v.delta})` : ""}\n`);
      process.stdout.write(`saturated (baseline already at 1, no signal for this model): ${next.saturated.join(", ") || "none"}\n`);
    }
    return 0;
  }
  if (cmd === "promote") {
    const result = JSON.parse(readFileSync(argv[1], "utf8"));
    const file = join(GUIDANCE, "profiles", `${result.profile}.json`);
    const profile = JSON.parse(readFileSync(file, "utf8"));
    const rejFile = join(GUIDANCE, "evals", "rejected.json");
    const rej = JSON.parse(readFileSync(rejFile, "utf8"));
    const next = applyVerdicts(profile, result, rej.rejected, loadGuidance(ROOT).laws);
    for (const v of verdicts(result.summary, profile, { runs: result.runs, model: result.model, at: result.at.slice(0, 10) })) process.stdout.write(`${v.verdict.padEnd(17)} ${v.rule}\n`);
    if (argv.includes("--apply")) {
      writeFileSync(file, compactJson(next));
      writeFileSync(rejFile, compactJson(rej));
      process.stdout.write(`wrote ${file}; then: node scripts/guidance.mjs check && npm test\n`);
    }
    return 0;
  }
  process.stdout.write("usage: guidance-eval.mjs run|score|promote (see the file's head)\n");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
