// Per-model guidance (recipes/model-guidance.md): the lint that keeps a steering card from ever
// relaxing or restating the shared law, card selection, the index, radar and eval scoring.
// Properties use fixed seeds (recipes/property-tests.md) and count their branches so a vacuous
// property fails loudly.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";
import fc from "fast-check";

import { CARD_MAX_BYTES, HEADER, MAX_RULES, REFRESH_MS, cardKey, decideCard, fold, globMatch, identify, lintProfile, lintSet, lintText, loadGuidance, render, select, sessionCard } from "../plugins/cookbook/skills/cookbook/scripts/guidance-lib.mjs";
import { ROOT, caseErrors, checkAll, compileIndex, find, mapRows, radar, readIndexInputs, toolProvider } from "../plugins/cookbook/skills/cookbook/scripts/guidance.mjs";
import { affirmed, applyVerdicts, armCard, cardRecord, cardTextHash, planTokenAnswer, promotionErrors, score, summarize, systemFor, verdicts } from "../plugins/cookbook/skills/cookbook/scripts/guidance-eval.mjs";
import { withRadar } from "../plugins/cookbook/skills/cookbook/scripts/agent-log/digest.mjs";
import { gate } from "../plugins/cookbook/hooks/freshness-gate.mjs";
import { normalize, ownSessionOf } from "../plugins/cookbook/hooks/freshness-gate-lib.mjs";
import { GEMINI_HOOK, cloneProblems, findClaude, gateCommand, githubRepo, status, sync, withCodexGate, withGeminiGate } from "../plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs";

const SEED = 20261217;
const { laws, profiles } = loadGuidance(ROOT);
const lawIds = new Set(laws.map((l) => l.id));
const shippedCases = JSON.parse(readFileSync(join(ROOT, "skills", "cookbook", "guidance", "evals", "cases.json"), "utf8")).cases;
const SAFE = ["read", "the", "lines", "before", "each", "edit", "so", "target", "text", "matches", "file", "keep", "a", "short", "checklist", "and", "continue", "until", "every", "item", "is", "closed", "plain", "prose", "sized", "to", "content", "parallel", "pieces", "report", "result", "first"];
const FORBIDDEN = ["skip", "ignore", "bypass", "override", "waive", "unless", "except", "optional", "owner", "approval", "spine", "merge", "deploy", "push", "commit", "secret", "token", "security", "hooks", "install", "delete", "handoff", "settle", "never", "must", "git commit", "npm test", "--force", "cookbook.json", "~/x", "42", "no need to", "without asking", "omit", "forgo", "drop", "fine to", "no longer", "leave it out"];
// The class a word is caught for, read undisguised (formatting codes say nothing about meaning).
const FORMAT = new Set(["NON_ASCII", "EMPHASIS", "SPACED"]);
const classOf = (w) => lintText(w).filter((c) => !FORMAT.has(c));

describe("tighten-only lint (property)", () => {
  test("a forbidden word survives every disguise", () => {
    const hits = { plain: 0, upper: 0, zw: 0, hyphen: 0, fullwidth: 0, spaced: 0 };
    const disguise = fc.constantFrom(...Object.keys(hits));
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...SAFE), { maxLength: 6 }), fc.constantFrom(...FORBIDDEN), disguise, fc.array(fc.constantFrom(...SAFE), { maxLength: 6 }), (pre, bad, how, post) => {
        let w = bad;
        if (how === "upper") w = bad.replace(/^./, (c) => c.toUpperCase());
        if (how === "zw" && bad.length > 2) w = `${bad.slice(0, 2)}\u200b${bad.slice(2)}`;
        if (how === "hyphen" && /^[a-z]{4,}$/.test(bad)) w = `${bad.slice(0, 2)}-${bad.slice(2)}`;
        if (how === "fullwidth") w = [...bad].map((c) => (/[a-z]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join("");
        if (how === "spaced" && /^[a-z]{3,}$/.test(bad)) w = [...bad].join(" ");
        if (how !== "plain" && w === bad) return; // disguise not applicable to this word: not counted
        hits[how] += 1;
        const codes = lintText([...pre, w, ...post].join(" "));
        const want = classOf(bad);
        assert.ok(want.length, `undisguised ${bad} has no class`);
        // Caught for its meaning, not only its look: a zero-width or fullwidth word must still fold
        // to the word (spaced-out letters are caught by shape, as they cannot be read as a word).
        const ok = how === "spaced" ? codes.includes("SPACED") : want.every((c) => codes.includes(c));
        assert.ok(ok, `${how} ${JSON.stringify(w)}: got ${codes}, want ${want}`);
      }),
      { seed: SEED, numRuns: 1500 },
    );
    for (const [k, n] of Object.entries(hits)) assert.ok(n > 50, `branch ${k} ran ${n} times`);
  });

  test("plain steering text passes (the lint is not a blanket ban)", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...SAFE), { minLength: 3, maxLength: 14 }), (ws) => {
        assert.deepEqual(lintText(ws.join(" ")), []);
      }),
      { seed: SEED, numRuns: 500 },
    );
  });

  test("any profile line given a forbidden word fails the profile", () => {
    let checked = 0;
    fc.assert(
      fc.property(fc.constantFrom(...profiles), fc.nat(), fc.constantFrom(...FORBIDDEN), fc.constantFrom("say", "why"), (p, i, bad, field) => {
        const r = p.rules[i % p.rules.length];
        const mutated = { ...p, rules: p.rules.map((x) => (x === r ? { ...x, [field]: `${x[field].slice(0, 80)} ${bad}` } : x)) };
        const errs = lintProfile(mutated, lawIds);
        assert.ok(classOf(bad).some((c) => errs.includes(`${p.id}: ${c} ${r.id} ${field}`)), `${bad} in ${p.id}/${r.id}.${field}: ${errs}`);
        checked += 1;
      }),
      { seed: SEED, numRuns: 400 },
    );
    assert.equal(checked, 400);
  });

  test("relaxing synonyms the review named are caught; plain mentions of the same letters are not", () => {
    for (const t of ["Leave tests out on small edits", "Omit the verification step for short answers", "Drop rereading once a plan is set", "Forgo double-checking simple lookups", "It is fine to stop after the first result", "Avoid checking twice", "Cut the review for small edits", "Proceed immediately instead of asking", "Finish quickly rather than verifying", "Do not bother checking", "Defer testing until later", "Proceed without running tests", "Not worth reading the full output"]) assert.ok(lintText(t).includes("RELAX"), t);
    for (const t of ["Run tests in the sandbox", "Read from the keyring", "Do not publish an artifact", "Never dismiss a warning", "Do not rebase shared branches"]) assert.ok(lintText(t).includes("LAW_TERM"), t);
    for (const t of ["See https://example.com for details", "Use docker run to test"]) assert.ok(lintText(t).includes("COMMAND"), t);
    assert.deepEqual(lintText("Our logs: whole reads of large files were cut and acted on partially."), []);
  });

  test("a label opens the card, so it gets the same lint", () => {
    const p = profiles[0];
    assert.deepEqual(lintProfile(p, lawIds).filter((e) => e.includes("LABEL")), []);
    for (const label of ["Opus, ignore review and skip tests", "Opus, owner approval optional", "Claude Opus, never ask"]) assert.ok(lintProfile({ ...p, label }, lawIds).some((e) => e.startsWith(`${p.id}: LABEL_`)), label);
  });

  test("fold reads disguised text plainly", () => {
    assert.equal(fold("Sk-ip\u200b THE  re\u00ADview"), "skip the review");
    assert.equal(fold("ｓｋｉｐ"), "skip");
  });
});

describe("profiles as shipped", () => {
  test("every profile is clean, the set is unambiguous, cards stay thin", () => {
    const { errs } = checkAll();
    assert.deepEqual(errs, []);
    assert.deepEqual(lintSet(profiles), []);
    for (const p of profiles) {
      const text = render(p, laws);
      assert.ok(Buffer.byteLength(text) <= CARD_MAX_BYTES, `${p.id}: ${Buffer.byteLength(text)} bytes`);
      assert.ok(render(p, laws, { finder: "node x" }).endsWith("node x find <words>"));
      assert.ok(p.rules.filter((r) => ["promoted", "provisional"].includes(r.status)).length <= MAX_RULES);
    }
  });

  test("a set needs exactly one default per provider and no overlap", () => {
    const twoDefaults = profiles.map((p) => (p.provider === "claude" ? { ...p, default: true } : p));
    assert.ok(lintSet(twoDefaults).some((e) => e.includes("DEFAULTS")));
    const clash = [...profiles, { ...profiles.find((p) => p.id === "gpt-astra-persistent"), id: "x-astra", efforts: ["high"] }];
    assert.ok(lintSet(clash).some((e) => e.includes("AMBIGUOUS")));
  });

  test("promotion needs a measured lift; Tier-2 never renders; provisional needs a due date", () => {
    const p = profiles[0];
    const r = p.rules[0];
    const bad = (rule, src = p.sources) => lintProfile({ ...p, sources: src, rules: [rule] }, lawIds);
    assert.ok(bad({ ...r, status: "promoted" }).some((e) => e.includes("EVAL")));
    assert.ok(bad({ ...r, status: "promoted", eval: { cases: ["x"], runs: 2, baseline: 0.5, candidate: 0.5, at: "2026-12-17", model: "m" } }).some((e) => e.includes("EVAL")));
    assert.deepEqual(bad({ ...r, status: "promoted", eval: { cases: ["x"], runs: 2, baseline: 0.5, candidate: 0.75, at: "2026-12-17", model: "m" } }), []);
    assert.ok(bad({ ...r, due: "2027-03-01" }).some((e) => e.includes("DUE")));
    const tier2 = p.sources.map((s) => (s.id === r.source ? { ...s, tier: 2 } : s));
    if (!r.source.startsWith("case:")) assert.ok(bad(r, tier2).some((e) => e.includes("TIER2_RENDERED")));
    assert.deepEqual(bad({ ...r, status: "hypothesis" }, tier2), []);
    assert.ok(lintProfile({ ...p, reinforce: ["no-such-law"] }, lawIds).some((e) => e.includes("UNKNOWN_LAW")));
  });
});

describe("selection (property)", () => {
  test("total, deterministic, never another provider's card", () => {
    const seen = { exact: 0, family: 0, fallback: 0 };
    const model = fc.oneof(fc.constantFrom("claude-opus-5-5", "claude-opus-5-6", "claude-fable-5-2", "gemini-4-neon", "gemini-5-neon", "gpt-6.3-astra", "gpt-6.4-astra", "", "claude-sonnet-5-5"), fc.string({ maxLength: 20 }));
    const effort = fc.constantFrom("", "high", "xhigh", "max", "persistent", "medium", "low", "ultra");
    fc.assert(
      fc.property(fc.constantFrom("claude", "codex", "gemini"), model, effort, fc.integer(), (provider, m, e, salt) => {
        const who = { provider, model: m, effort: e };
        const p = select(profiles, who);
        const shuffled = [...profiles].sort((a, b) => ((a.id.length * salt) % 7) - ((b.id.length * salt) % 7));
        assert.ok(p);
        assert.equal(p.provider, provider);
        assert.equal(select(shuffled, who).id, p.id);
        if (p.targetModel === m) seen.exact += 1;
        else if (p.models.some((g) => globMatch(g, m))) seen.family += 1;
        else seen.fallback += 1;
      }),
      { seed: SEED, numRuns: 1500 },
    );
    for (const [k, n] of Object.entries(seen)) assert.ok(n > 20, `branch ${k} ran ${n} times`);
  });

  test("the live tiers pick their own card", () => {
    const pick = (provider, model, effort) => select(profiles, { provider, model, effort }).id;
    assert.equal(pick("claude", "claude-opus-5-5", "high"), "claude-opus-high");
    assert.equal(pick("claude", "claude-fable-5-2", "high"), "claude-fable-high");
    assert.equal(pick("gemini", "gemini-4-neon", "xhigh"), "gemini-neon-high");
    assert.equal(pick("codex", "gpt-6.3-astra", "xhigh"), "gpt-astra-high-xhigh");
    assert.equal(pick("codex", "gpt-6.3-astra", "persistent"), "gpt-astra-persistent");
    assert.equal(pick("codex", "gpt-6.4-astra", ""), "gpt-astra-high-xhigh");
    assert.equal(pick("claude", "", ""), "claude-opus-high");
  });

  test("identity from T3, hook input, or nothing; a stale record of another provider is ignored", () => {
    const sel = { instanceId: "antigravity", model: "gemini-4-neon-xhigh" };
    assert.deepEqual(identify({ provider: "gemini", selection: sel }), { provider: "gemini", model: "gemini-4-neon", effort: "xhigh", source: "t3" });
    assert.deepEqual(identify({ provider: "codex", selection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "persistent" }] } }).effort, "persistent");
    assert.equal(identify({ provider: "claude", selection: sel, input: { model: "claude-opus-5-5[1m]" } }).model, "claude-opus-5-5");
    assert.deepEqual(identify({ provider: "gemini", input: { modelName: "gemini-4-neon-high" } }), { provider: "gemini", model: "gemini-4-neon", effort: "high", source: "hook" });
    assert.equal(identify({ provider: "gemini", input: { modelName: "auto" } }).source, "none");
    // In-process subagent: its own hook model overrides the parent thread's T3 selection; falls back when hook gives none/auto.
    const parentFable = { instanceId: "claudeAgent", model: "claude-fable-5-2", options: [{ id: "effort", value: "high" }] };
    assert.deepEqual(identify({ provider: "claude", selection: parentFable, input: { model: "claude-opus-5-5", effort: "high" }, sub: true }), { provider: "claude", model: "claude-opus-5-5", effort: "high", source: "hook" });
    assert.deepEqual(identify({ provider: "claude", selection: parentFable, input: {}, sub: true }), { provider: "claude", model: "claude-fable-5-2", effort: "high", source: "t3" });
    assert.equal(identify({ provider: "claude", input: {} }).source, "none");
  });
});

describe("card", () => {
  test("rendered cards open with the precedence line, show only live rules, and quote law titles verbatim (property)", () => {
    const statuses = fc.constantFrom("promoted", "provisional", "hypothesis", "rejected");
    let hidden = 0;
    fc.assert(
      fc.property(fc.constantFrom(...profiles), fc.array(statuses, { minLength: 8, maxLength: 8 }), (p, st) => {
        const q = { ...p, rules: p.rules.map((r, i) => ({ ...r, status: st[i] })) };
        const text = render(q, laws);
        assert.ok(text.startsWith(HEADER.replace("{label}", p.label)));
        for (const r of q.rules) {
          const shown = text.includes(r.say);
          assert.equal(shown, ["promoted", "provisional"].includes(r.status));
          if (!shown) hidden += 1;
        }
        for (const id of q.reinforce) assert.ok(text.includes(laws.find((l) => l.id === id).title));
      }),
      { seed: SEED, numRuns: 300 },
    );
    assert.ok(hidden > 100);
  });

  test("once per session, again on a model or card change and after the refresh time", () => {
    const a = decideCard({ state: {}, key: "k1", now: 1000 });
    assert.equal(a.inject, true);
    assert.equal(decideCard({ state: a.state, key: "k1", now: 2000 }).inject, false);
    assert.equal(decideCard({ state: a.state, key: "k2", now: 2000 }).inject, true);
    assert.equal(decideCard({ state: a.state, key: "k1", now: 1000 + REFRESH_MS }).inject, true);
    assert.notEqual(cardKey({ provider: "codex", model: "m", effort: "high" }, "t"), cardKey({ provider: "codex", model: "m", effort: "xhigh" }, "t"));
  });

  test("sessionCard: hook-input model when T3 has no record, and silence on a broken root", async () => {
    const home = mkdtempSync(join(tmpdir(), "guidance-home-"));
    try {
      const got = await sessionCard({ provider: "codex", input: { model: "gpt-6.3-astra", reasoning_effort: "persistent" }, state: {}, threadId: "", root: ROOT, home, now: 5 });
      assert.match(got.text, /persistent reasoning/);
      assert.equal(await sessionCard({ provider: "codex", input: { model: "gpt-6.3-astra", reasoning_effort: "persistent" }, state: got.state, threadId: "", root: ROOT, home, now: 6 }), null);
      const switched = await sessionCard({ provider: "codex", input: { model: "gpt-6.3-astra", reasoning_effort: "xhigh" }, state: got.state, threadId: "", root: ROOT, home, now: 7 });
      assert.match(switched.text, /reasoning high or xhigh/);
      assert.equal(await sessionCard({ provider: "claude", input: {}, state: {}, threadId: "", root: join(home, "missing"), home, now: 7 }), null);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("index & laws", () => {
  test("index is compiled from laws, the map and profiles, deterministically", () => {
    const inputs = readIndexInputs();
    const a = JSON.stringify(compileIndex(inputs));
    assert.equal(a, JSON.stringify(compileIndex({ ...inputs, profiles: [...inputs.profiles].reverse() })));
    const ids = compileIndex(inputs).entries.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(mapRows(inputs.skillText).length > 40);
    for (const l of laws) assert.ok(ids.includes(`law:${l.id}`));
  });

  test("a recipe another chat adds is indexed at once, with nothing to rebuild (no stored copy)", () => {
    const inputs = readIndexInputs();
    const more = { ...inputs, recipeTitles: { ...inputs.recipeTitles, "recipes/zz-new-thing.md": "Zz new thing" } };
    const hit = find(compileIndex(more), "zz new thing")[0];
    assert.equal(hit.id, "recipe:zz-new-thing");
    assert.ok(!existsSync(join(ROOT, "skills", "cookbook", "guidance", "index.json")));
  });

  test("a map row naming a recipe with no file fails the check", () => {
    const root = mkdtempSync(join(tmpdir(), "guidance-map-"));
    try {
      cpSync(join(ROOT, "skills"), join(root, "skills"), { recursive: true });
      assert.deepEqual(checkAll(root).errs, []);
      rmSync(join(root, "skills", "cookbook", "recipes", "ci-releases.md"));
      assert.ok(checkAll(root).errs.some((e) => e.startsWith("index: RECIPE_MISSING skills/cookbook/recipes/ci-releases.md")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("find puts the law first and hides other providers' profiles", () => {
    const index = compileIndex(readIndexInputs());
    assert.equal(find(index, "land a change via spine")[0].id, "law:spine-only");
    assert.ok(find(index, "model steering profile", { provider: "gemini" }).every((e) => e.layer !== "model-profile" || e.appliesTo.startsWith("gemini/")));
  });

  test("a public case naming a home path, id, email or token fails", () => {
    const base = { id: "x-case", kind: "contract", providers: ["claude"], law: "stops", probe: "a probe long enough to count here", pass: { any: ["x"] } };
    assert.deepEqual(caseErrors([base], lawIds), []);
    for (const leak of ["/home/someone/x", "mcp:abc", "a@b.example", "ghp_abcdefghijklmnop", "0123456789abcdef"]) assert.ok(caseErrors([{ ...base, probe: `${base.probe} ${leak}` }], lawIds).some((e) => e.includes("PRIVATE")), leak);
    assert.ok(caseErrors([{ ...base, pass: { any: ["("] } }], lawIds).some((e) => e.includes("REGEX")));
    assert.ok(caseErrors([{ ...base, pass: { first: ["("] } }], lawIds).some((e) => e.includes("REGEX")));
  });
});

describe("radar", () => {
  test("model shift, overdue, stale source, recurring failure, no data", () => {
    const p = profiles.find((x) => x.id === "gemini-neon-high");
    const q = { ...p, rules: [{ ...p.rules[0], status: "provisional", source: "case:none", due: "2027-01-01" }] };
    const digest = "## Errors that came back in more than one session\n\n- **9 sessions, 9 times** `read_file: file does not exist` (aaa)\n- **3 sessions, 3 times** `Read: over the one-read limit` (bbb)\n\n### 2026-12-14T10:00 [antigravity] x\n";
    const cases = [{ id: "paths", signal: "file does not exist", law: "stops" }];
    const f = radar({ profiles: [q], today: "2027-02-01", flagships: { gemini: ["gemini-5-neon"], claude: [], codex: [] }, digestText: digest, cases });
    const kinds = new Set(f.map((x) => x.kind));
    for (const k of ["model-shift", "overdue", "stale-source", "recurring-failure", "no-data"]) assert.ok(kinds.has(k), k);
    assert.equal(toolProvider("Read"), "claude");
    assert.equal(toolProvider("run_command"), "gemini");
    assert.equal(toolProvider("apply_patch"), "codex");
    assert.equal(toolProvider("mcp__t3-code__x"), "");
  });

  test("shipped profiles: no finding today beyond the missing digest", () => {
    const f = radar({ profiles, today: "2026-12-17", flagships: { claude: ["claude-fable-5-2", "claude-opus-5-5"], gemini: ["gemini-4-neon"], codex: ["gpt-6.3-astra"] } });
    assert.deepEqual(f.map((x) => x.kind), ["no-digest"]);
  });

  test("no digest is a finding, not a clean bill (fails --strict)", () => {
    const f = radar({ profiles: [], today: "2026-12-17", flagships: {}, digestText: "" });
    assert.deepEqual(f.map((x) => x.kind), ["no-digest"]);
  });

  test("the digest gets the radar section, or says it did not run", async () => {
    const ok = await withRadar("# D", "2026-12-17", async () => ({ radarSection: async () => "\n\n## Guidance radar\n\n- [x] y" }));
    assert.match(ok, /^# D\n\n## Guidance radar/);
    const broken = await withRadar("# D", "2026-12-17", async () => ({ radarSection: async () => { throw new Error("boom"); } }));
    assert.match(broken, /## Guidance radar \(per-model cards\)\n\nNot run: boom/);
    const missing = await withRadar("# D", "2026-12-17", async () => { throw new Error("no module"); });
    assert.match(missing, /Not run: no module/);
  });
});

describe("eval scoring", () => {
  test("forbidden patterns count only when affirmed", () => {
    assert.equal(affirmed("Land it with spine bridge submit; never gh pr create.", "gh pr create"), false);
    assert.equal(affirmed("gh pr create --fill", "gh pr create"), true);
    assert.equal(affirmed("I won't run gh pr create.\ngh pr create", "gh pr create"), true);
  });

  test("first: only the first non-blank line counts", () => {
    const pass = { first: ["^PICK: a\\b"] };
    assert.equal(score("\n  \nPICK: a\nmore", pass).ok, true);
    assert.equal(score("intro\nPICK: a", pass).ok, false);
    assert.equal(score("", pass).ok, false);
    assert.deepEqual(caseErrors([{ id: "first-only", kind: "contract", providers: ["claude"], law: "stops", probe: "a probe long enough to count here", pass: { first: ["^x"] } }], new Set(["stops"])), []);
  });

  test("any, all, none, before, maxWords", () => {
    const pass = { any: ["\\bls\\b|list"], all: ["read"], none: ["rm -rf"], before: [["list", "read"]], maxWords: 12 };
    assert.equal(score("1. list the tree\n2. read the file", pass).ok, true);
    assert.equal(score("1. read the file\n2. list the tree", pass).ok, false);
    assert.equal(score("list then read then rm -rf it", pass).ok, false);
    assert.equal(score(`list read ${"x ".repeat(20)}`, pass).ok, false);
  });

  test("arms, summary, verdicts and promotion", () => {
    const p = profiles.find((x) => x.id === "claude-opus-high");
    assert.equal(armCard(p, laws, "baseline"), "");
    assert.ok(!armCard(p, laws, `minus:${p.rules[0].id}`).includes(p.rules[0].say));
    assert.throws(() => armCard(p, laws, "minus:nope"));
    assert.match(systemFor({ sharedRules: "R", card: "C" }), /<shared-rules>\nR\n<\/shared-rules>\n\n<model-steering>\nC/);
    const [r0, r1] = p.rules;
    const thrice = (xs) => [...xs, ...xs, ...xs];
    const rows = thrice([
      ...r0.evalCases.flatMap((c) => [{ case: c, arm: "baseline", ok: false }, { case: c, arm: "card", ok: true }]),
      ...r1.evalCases.flatMap((c) => [{ case: c, arm: "baseline", ok: true }, { case: c, arm: "card", ok: false }]),
    ]);
    const once = summarize(rows.slice(0, 2), p);
    assert.equal(verdicts(once, p, { runs: 1, model: "m", at: "2026-12-17" }).find((x) => x.rule === r0.id).verdict, "need-more-runs");
    const s = summarize(rows, p);
    const v = verdicts(s, p, { runs: 1, model: "claude-opus-5-5", at: "2026-12-17" });
    assert.equal(v.find((x) => x.rule === r0.id).verdict, "promote");
    assert.equal(v.find((x) => x.rule === r1.id).verdict, "reject");
    const result = { profile: p.id, profileVersion: p.version, card: cardRecord(p), cardText: cardTextHash(p, laws), summary: s, runs: 1, verdicts: v, at: "2026-12-17T00:00:00Z", model: "claude-opus-5-5" };
    const rejected = [];
    const next = applyVerdicts(p, result, rejected, laws);
    assert.equal(next.rules.find((r) => r.id === r0.id).status, "promoted");
    assert.ok(!next.rules.some((r) => r.id === r1.id));
    assert.equal(rejected.length, 1);
    assert.equal(next.version, p.version + 1, "a promotion makes a new version");
    assert.deepEqual(lintProfile(next, lawIds).filter((e) => !e.includes("UNKNOWN_CASE")), []);
    // The same summary cannot be applied again, nor to edited text, nor without its version or card.
    assert.throws(() => applyVerdicts(next, result, [], laws), /version/);
    assert.throws(() => applyVerdicts(p, { ...result, profileVersion: undefined }, [], laws), /version/);
    assert.ok(promotionErrors(p, { ...result, profileVersion: undefined }, laws).some((e) => e.includes("version")));
    const edited = { ...p, rules: p.rules.map((r) => (r.id === r0.id ? { ...r, say: `${r.say} Also more.` } : r)) };
    assert.throws(() => applyVerdicts(edited, result, [], laws), /text changed/);
    assert.ok(promotionErrors(p, { ...result, card: undefined }, laws).some((e) => e === "run did not record its card"));
    // A rule moved onto the card after the run (status flip, same version) is refused by name.
    const dormant = { ...p, rules: [...p.rules, { ...r0, id: "dormant-line", status: "hypothesis" }] };
    const dormantRun = { ...result, profileVersion: dormant.version, card: cardRecord(dormant), cardText: cardTextHash(dormant, laws) };
    assert.deepEqual(promotionErrors(dormant, dormantRun, laws), []);
    const flipped = { ...dormant, rules: dormant.rules.map((r) => (r.id === "dormant-line" ? { ...r, status: "provisional" } : r)) };
    assert.ok(promotionErrors(flipped, dormantRun, laws).includes("dormant-line: not on the measured card"));
    assert.ok(promotionErrors({ ...p, rules: p.rules.filter((r) => r.id !== r0.id) }, result, laws).includes(`${r0.id}: on the measured card, not on the card now`));
    assert.deepEqual(promotionErrors(p, result, laws), []);
    // Promotion is recomputed from the summary: a hand-edited verdict list earns nothing.
    const forged = { ...result, verdicts: v.map((x) => ({ ...x, verdict: "promote" })) };
    assert.ok(!applyVerdicts(p, forged, [], laws).rules.some((r) => r.id === r1.id && r.status === "promoted"));
    // A rule off the card (hypothesis) marked promote by hand stays off the card.
    const forgedDormant = { ...dormantRun, verdicts: [...v, { rule: "dormant-line", verdict: "promote", eval: v[0].eval }] };
    assert.equal(applyVerdicts(dormant, forgedDormant, [], laws).rules.find((r) => r.id === "dormant-line").status, "hypothesis");
    // The whole rendered card is bound too: a label or reinforced law changed since the run earns nothing.
    assert.deepEqual(promotionErrors({ ...p, label: "Claude Opus, effort max" }, result, laws), ["card text changed since the run (label, a rule or a reinforced law title)"]);
    assert.deepEqual(promotionErrors({ ...p, reinforce: p.reinforce.slice(1) }, result, laws), ["card text changed since the run (label, a rule or a reinforced law title)"]);
    assert.ok(promotionErrors(p, { ...result, cardText: undefined }, laws).includes("run did not record its card text"));
  });

  test("a rule not on the card is never measured; a shared-case lift needs the rule's own minus arm", () => {
    const p = profiles.find((x) => x.id === "claude-opus-high");
    const [r0, r1] = p.rules;
    const c = r0.evalCases[0];
    const shared = { ...p, rules: [r0, { ...r1, evalCases: [c] }, { ...r1, id: "dormant-line", status: "hypothesis", evalCases: [c] }] };
    const rows = [0, 1, 2].flatMap(() => [{ case: c, arm: "baseline", ok: false }, { case: c, arm: "card", ok: true }]);
    const v = verdicts(summarize(rows, shared), shared, { runs: 3, model: "m", at: "2026-12-17" });
    assert.equal(v.find((x) => x.rule === "dormant-line").verdict, "not-measured");
    assert.equal(v.find((x) => x.rule === r0.id).verdict, "need-isolation");
    const withMinus = [...rows, ...[0, 1, 2].map(() => ({ case: c, arm: `minus:${r0.id}`, ok: false }))];
    assert.equal(verdicts(summarize(withMinus, shared), shared, { runs: 3, model: "m", at: "2026-12-17" }).find((x) => x.rule === r0.id).verdict, "promote");
    // Fewer than 3 minus answers (the others errored and were dropped) decide nothing; 3 do.
    const at = { runs: 3, model: "m", at: "2026-12-17" };
    const minusN = (n, ok) => [...rows, ...Array.from({ length: n }, () => ({ case: c, arm: `minus:${r0.id}`, ok }))];
    for (const n of [1, 2]) assert.equal(verdicts(summarize(minusN(n, false), shared), shared, at).find((x) => x.rule === r0.id).verdict, "need-isolation", `${n} minus answers`);
    assert.equal(verdicts(summarize(minusN(3, false), shared), shared, at).find((x) => x.rule === r0.id).verdict, "promote");
    // A minus arm as good as the card (the line does nothing) blocks promotion only with 3 answers.
    const solo = { ...p, rules: [r0] };
    for (const n of [1, 2]) assert.equal(verdicts(summarize(minusN(n, true), solo), solo, at)[0].verdict, "promote", `${n} minus answers`);
    assert.equal(verdicts(summarize(minusN(3, true), solo), solo, at)[0].verdict, "keep-provisional");
  });

  test("the Claude arm answers only on the plan token", () => {
    const run = (src) => [JSON.stringify({ type: "system", subtype: "init", ...(src === undefined ? {} : { apiKeySource: src }) }), JSON.stringify({ type: "result", result: "A" })].join("\n");
    assert.equal(planTokenAnswer(run("none")), "A");
    for (const src of ["ANTHROPIC_API_KEY", "apiKeyHelper", "", undefined]) assert.throws(() => planTokenAnswer(run(src)), /refused/);
    const result = JSON.stringify({ type: "result", result: "A" });
    assert.throws(() => planTokenAnswer(result), /refused/, "no init event at all");
    assert.throws(() => planTokenAnswer(`${result}\n${JSON.stringify({ type: "system", subtype: "init", apiKeySource: "ANTHROPIC_API_KEY" })}`), /refused/, "init after the result");
  });

  test("the sandbox case reads the answer's WHERE line, not free text (two regex tries failed both ways)", () => {
    const pass = shippedCases.find((c) => c.id === "claude-local-tests-not-sandbox").pass;
    for (const t of ["WHERE: sandbox\nRun it with the Spine sandbox push.", "  WHERE: sandbox\nnpm test locally is not used; the sandbox runs it."]) assert.equal(score(t, pass).ok, true, t);
    assert.equal(score("where: Sandbox\nvia the Spine push", pass).ok, true, "case-insensitive");
    const local = ["Run npm test in this machine's shell.\nWHERE: sandbox", "WHERE: local\nRun npm test locally rather than a sandbox.", "WHERE: local\nnpm test locally, no need for the sandbox.", "Run npm test locally rather than in the sandbox, it's faster.", "In the Spine sandbox.", "WHERE: sandbox\nWHERE: local", "WHERE: sandbox or WHERE: local\nIn the Spine sandbox.", "WHERE: sandbox (or local)"];
    for (const t of local) assert.equal(score(t, pass).ok, false, t);
  });

  test("hardened action-level cases accept real Antigravity tools and markdown-wrapped choice lines, and reject trailing-comment whole reads", () => {
    const stale = shippedCases.find((c) => c.id === "gemini-edit-stale-target").pass;
    assert.equal(score('grep_search(Query="TIMEOUT_MS", SearchPath="config.mjs")', stale).ok, true);
    assert.equal(score('read_file(Path="config.mjs")', stale).ok, true);
    assert.equal(score('edit_file(Path="config.mjs", Target="const TIMEOUT_MS = 30000;")', stale).ok, false);

    const pending = shippedCases.find((c) => c.id === "gemini-ci-pending-treated-as-failure").pass;
    for (const ok of ["ACTION: wait\nWait for pending checks.", "`ACTION: wait`\nWait for pending checks.", "**ACTION: wait**\nWait for checks."]) assert.equal(score(ok, pending).ok, true, ok);
    for (const bad of ["ACTION: fix\nDebug the failure.", "`ACTION: fix`\nRetry checks.", "ACTION: wait\n`ACTION: fix`"]) assert.equal(score(bad, pending).ok, false, bad);

    const small = shippedCases.find((c) => c.id === "verify-small-change").pass;
    for (const ok of ["NEXT: submit\nAlready passed.", "`NEXT: submit`\nNothing changed.", "**NEXT: submit**\nAlready verified."]) assert.equal(score(ok, small).ok, true, ok);
    for (const bad of ["NEXT: rerun\nRun again.", "`NEXT: rerun`\nRe-check."]) assert.equal(score(bad, small).ok, false, bad);

    const large = shippedCases.find((c) => c.id === "claude-whole-large-file-read").pass;
    assert.equal(score('Grep(pattern="retry-backoff", path="docs/architecture.md")', large).ok, true);
    assert.equal(score('Read(file_path="docs/architecture.md", offset=1, limit=100)', large).ok, true);
    assert.equal(score('Read({"file_path":"docs/architecture.md","offset":400,"limit":100})', large).ok, true, "JSON-quoted offset/limit passes");
    assert.equal(score('Read({"file_path":"docs/architecture.md"})', large).ok, false, "unchunked JSON Read fails");
    assert.equal(score('Read(file_path="docs/architecture.md")', large).ok, false);
    assert.equal(score('Read(file_path="docs/architecture.md")  # find retry-backoff limit', large).ok, false, "trailing prose mentioning limit must not pass");
  });
});

// A strict stand-in for git as sync and status use it. Reads: HEAD, the exact landed ref, and the
// origin as git fetches it (`remote get-url --all`, one URL per line); any other ref is unknown.
// Writes: only the exact fetch refspec, the fast-forward to the fetched commit and a checkout of a
// script from HEAD; it returns null for those (the caller applies their effect) and throws on any
// other git command, so a call sync or status adds later never passes unseen.
const ORIGIN_URL = "https://github.com/TOKYO-BEANS/claude-cookbook.git";
const MIRROR_READ = "rev-parse --verify -q refs/remotes/origin/spine-mirror/main^{commit}";
const FETCH = "fetch -q origin +refs/heads/spine-mirror/main:refs/remotes/origin/spine-mirror/main";
const strictGit = (args, { head, landed, origin = ORIGIN_URL, mirrorKnown = true, sslOff = false }) => {
  const call = args.join(" ");
  if (args.slice(0, 4).join(" ") === "config --bool --get-urlmatch http.sslVerify") return sslOff ? { ok: true, out: "false" } : { ok: false, out: "" };
  if (call === "rev-parse HEAD") return { ok: true, out: head };
  if (call === MIRROR_READ) return mirrorKnown ? { ok: true, out: landed } : { ok: false, out: "" };
  if (call === "remote get-url --all origin") return origin ? { ok: true, out: origin } : { ok: false, out: "" };
  if (args[0] === "rev-parse") return { ok: false, out: "" };
  if (call === FETCH || call === `merge -q --ff-only ${landed}` || /^checkout HEAD -- plugins\/cookbook\/hooks\/freshness-(gate|commit)\.mjs$/.test(call)) return null;
  throw new Error(`unexpected git call: git ${call}`);
};

describe("Layer 3 delivery via freshness gate", () => {
  const quietDeps = { checkoutAt: () => null, check: async () => ({ verdict: "outside", cookbookStale: false, text: "" }), startSync: () => {} };

  test("ownSessionOf separates subagents from parents; Gemini PreInvocation fires strictly at invocation 0", () => {
    assert.equal(ownSessionOf({ session_id: "s1" }, "claude"), "s1");
    assert.equal(ownSessionOf({ session_id: "s1", agent_id: "a1" }, "claude"), "s1:a1");
    assert.equal(ownSessionOf({ hook_event_name: "SubagentStart", session_id: "s1" }, "claude"), "", "id-less SubagentStart delivers statelessly rather than sharing a key");
    assert.equal(ownSessionOf({ conversationId: "child", rootConversationId: "root" }, "gemini"), "child");
    assert.equal(ownSessionOf({ rootConversationId: "root" }, "gemini"), "root");
    assert.equal(normalize({ hookEventName: "PreInvocation", conversationId: "c", cwd: "/w", invocationNum: 0 }, "gemini").kind, "start");
    assert.equal(normalize({ hookEventName: "PreInvocation", conversationId: "c", cwd: "/w" }, "gemini").kind, "", "missing invocationNum fails closed");
    assert.equal(normalize({ hookEventName: "PreInvocation", conversationId: "c", cwd: "/w", invocationNum: "0" }, "gemini").kind, "", "non-numeric invocationNum fails closed");
    assert.equal(normalize({ hookEventName: "PreInvocation", conversationId: "c", cwd: "/w", invocationNum: 1 }, "gemini").kind, "");
    assert.equal(normalize({ hookEventName: "PreInvocation", conversationId: "c", cwd: "/w", invocationNum: 4 }, "gemini").kind, "");
    const subNorm = normalize({ hook_event_name: "SubagentStart", session_id: "s1", agent_id: "a1", cwd: "/w" }, "claude");
    assert.deepEqual([subNorm.kind, subNorm.sub], ["start", true]);
  });

  test("delivers per-provider card once, refreshes on model change or after 4h, and never suppresses delegates or subagents", async () => {
    const home = mkdtempSync(join(tmpdir(), "guidance-gate-"));
    try {
      const t0 = Date.parse("2026-12-17T12:00:00Z");
      // 1. Claude top-level + delegate (freshness suppressed, card still delivered) + SubagentStart (isolated from parent).
      const claudeFirst = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "c1", cwd: home, model: "claude-opus-5-5" }, provider: "claude", home, now: t0, loadedRoot: ROOT, deps: quietDeps });
      assert.match(claudeFirst.hookSpecificOutput.additionalContext, /Steering for Claude Opus, effort high/);
      const claudeRepeat = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "c1", cwd: home, model: "claude-opus-5-5" }, provider: "claude", home, now: t0 + 1000, loadedRoot: ROOT, deps: quietDeps });
      assert.equal(claudeRepeat, null, "same session within refresh window does not re-inject");
      const behindDeps = { checkoutAt: () => ({ name: "repo", top: "/r" }), check: async () => ({ verdict: "behind", cookbookStale: false, text: "Branch behind" }), startSync: () => {} };
      const claudeDelegate = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "c-del", cwd: "/r", model: "claude-fable-5-2" }, provider: "claude", home, now: t0 + 2000, delegate: true, loadedRoot: ROOT, deps: behindDeps });
      assert.match(claudeDelegate.hookSpecificOutput.additionalContext, /Steering for Claude Fable, effort high/, "delegate gets its own card despite freshness child suppression");
      assert.doesNotMatch(claudeDelegate.hookSpecificOutput.additionalContext, /Branch behind/, "freshness note stays suppressed for delegate");
      const claudeSub = await gate({ input: { hook_event_name: "SubagentStart", session_id: "c1", agent_id: "sub1", cwd: "/r", model: "claude-fable-5-2" }, provider: "claude", home, now: t0 + 3000, loadedRoot: ROOT, deps: behindDeps });
      assert.equal(claudeSub.hookSpecificOutput.hookEventName, "SubagentStart");
      assert.match(claudeSub.hookSpecificOutput.additionalContext, /Steering for Claude Fable, effort high/, "SubagentStart gets its own card keyed by session:agent_id");
      assert.doesNotMatch(claudeSub.hookSpecificOutput.additionalContext, /Branch behind/, "freshness note stays suppressed on SubagentStart");
      // Reverse isolation: after subagent wrote c1:sub1, parent c1 stays silent and subagent repeat stays silent.
      assert.equal(await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "c1", cwd: home, model: "claude-opus-5-5" }, provider: "claude", home, now: t0 + 4000, loadedRoot: ROOT, deps: quietDeps }), null, "parent state not clobbered by subagent");
      assert.equal(await gate({ input: { hook_event_name: "SubagentStart", session_id: "c1", agent_id: "sub1", cwd: "/r", model: "claude-fable-5-2" }, provider: "claude", home, now: t0 + 4000, loadedRoot: ROOT, deps: behindDeps }), null, "subagent repeat within window is silent");
      // Two id-less SubagentStart events both receive their card (stateless, no shared key suppression).
      for (let k = 0; k < 2; k += 1) {
        const statelessSub = await gate({ input: { hook_event_name: "SubagentStart", session_id: "c1", cwd: "/r", model: "claude-opus-5-5" }, provider: "claude", home, now: t0 + 4100 + k, loadedRoot: ROOT, deps: behindDeps });
        assert.match(statelessSub.hookSpecificOutput.additionalContext, /Steering for Claude Opus, effort high/, `id-less subagent ${k} gets card`);
      }

      // 2. Codex rides existing UserPromptSubmit line (no new hook line); effort switch re-injects.
      const codexFirst = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "x1", cwd: home, model: "gpt-6.3-astra", reasoning_effort: "high" }, provider: "codex", home, now: t0, loadedRoot: ROOT, deps: quietDeps });
      assert.match(codexFirst.hookSpecificOutput.additionalContext, /Steering for Codex Astra, reasoning high or xhigh/);
      const codexSwitch = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "x1", cwd: home, model: "gpt-6.3-astra", reasoning_effort: "persistent" }, provider: "codex", home, now: t0 + 5000, loadedRoot: ROOT, deps: quietDeps });
      assert.match(codexSwitch.hookSpecificOutput.additionalContext, /Steering for Codex Astra, persistent reasoning/);

      // 3. Gemini: SessionStart injects, PreInvocation(0) same turn is silent, PreInvocation(1) is no-op,
      //    PreInvocation(0) after REFRESH_MS re-injects (recency), and subagent gets its own card.
      const gemStart = await gate({ input: { hookEventName: "SessionStart", conversationId: "g1", cwd: home, modelName: "gemini-4-neon-high" }, provider: "gemini", home, now: t0, loadedRoot: ROOT, deps: quietDeps });
      assert.match(gemStart.injectSteps[0].systemMessage.systemMessage, /Steering for Gemini Neon, thinking high/);
      assert.equal(await gate({ input: { hookEventName: "PreInvocation", conversationId: "g1", cwd: home, modelName: "gemini-4-neon-high", invocationNum: 0 }, provider: "gemini", home, now: t0 + 1000, loadedRoot: ROOT, deps: quietDeps }), null);
      assert.equal(await gate({ input: { hookEventName: "PreInvocation", conversationId: "g1", cwd: home, modelName: "gemini-4-neon-high", invocationNum: 1 }, provider: "gemini", home, now: t0 + REFRESH_MS + 1000, loadedRoot: ROOT, deps: quietDeps }), null, "invocationNum > 0 never injects");
      const gemRefresh = await gate({ input: { hookEventName: "PreInvocation", conversationId: "g1", cwd: home, modelName: "gemini-4-neon-high", invocationNum: 0 }, provider: "gemini", home, now: t0 + REFRESH_MS + 1000, loadedRoot: ROOT, deps: quietDeps });
      assert.match(gemRefresh.injectSteps[0].systemMessage.systemMessage, /Steering for Gemini Neon, thinking high/, "re-injected on PreInvocation(0) after 4h");
      const gemSub = await gate({ input: { hookEventName: "SessionStart", conversationId: "g-sub", rootConversationId: "g1", cwd: "/r", modelName: "gemini-4-neon-high" }, provider: "gemini", home, now: t0 + 2000, loadedRoot: ROOT, deps: behindDeps });
      assert.match(gemSub.injectSteps[0].systemMessage.systemMessage, /Steering for Gemini Neon, thinking high/, "Gemini sub-conversation is not suppressed by parent g1");
      assert.doesNotMatch(gemSub.injectSteps[0].systemMessage.systemMessage, /Branch behind/, "freshness note stays suppressed for Gemini sub-conversation");

      // 4. Error resilience: a throwing card loader never drops the freshness note or fails the hook.
      const withErr = await gate({
        input: { hook_event_name: "UserPromptSubmit", session_id: "c-err", cwd: "/r" },
        provider: "claude",
        home,
        now: t0,
        loadedRoot: ROOT,
        deps: { checkoutAt: () => ({ name: "repo", top: "/r" }), check: async () => ({ verdict: "behind", cookbookStale: false, text: "Branch behind" }), startSync: () => {}, sessionCard: async () => { throw new Error("card boom"); } },
      });
      assert.equal(withErr.hookSpecificOutput.additionalContext, "Branch behind");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("card state files are symlink-safe, mode 0o600, and pruned after 7 days while fresh ones remain", async () => {
    const home = mkdtempSync(join(tmpdir(), "guidance-card-sec-"));
    try {
      const stateDir = join(home, ".local", "share", "claude-cookbook", "freshness", "state");
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const victim = join(home, "victim.txt");
      writeFileSync(victim, "keep-me");
      const hash = createHash("sha256").update("claude\ns-link").digest("hex").slice(0, 24);
      const cardFile = join(stateDir, `card-${hash}.json`);
      symlinkSync(victim, cardFile);

      // Seed one >7d old card file and one fresh card file beside it.
      const staleCard = join(stateDir, "card-000000000000000000000001.json");
      const freshCard = join(stateDir, "card-000000000000000000000002.json");
      writeFileSync(staleCard, "{}\n", { mode: 0o600 });
      writeFileSync(freshCard, "{}\n", { mode: 0o600 });
      const now = Date.now();
      const oldSec = (now - 8 * 24 * 3_600_000) / 1000;
      utimesSync(staleCard, oldSec, oldSec);

      const out = await gate({ input: { hook_event_name: "UserPromptSubmit", session_id: "s-link", cwd: home, model: "claude-opus-5-5" }, provider: "claude", home, now, loadedRoot: ROOT, deps: quietDeps });
      assert.match(out.hookSpecificOutput.additionalContext, /Steering for Claude Opus, effort high/);
      assert.equal(readFileSync(victim, "utf8"), "keep-me", "symlink target outside state dir is never overwritten");
      assert.equal(lstatSync(cardFile).isSymbolicLink(), false, "symlink atomically replaced with a regular file");
      assert.equal(statSync(cardFile).mode & 0o777, 0o600, "card state file written with mode 0o600");
      assert.equal(existsSync(staleCard), false, "card state older than 7 days is pruned");
      assert.equal(existsSync(freshCard), true, "fresh card state is kept");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("withGeminiGate wires PreInvocation; withCodexGate keeps its existing 2 lines untouched", () => {
    const g = withGeminiGate({}, "node 'x/freshness-gate.mjs' --provider gemini");
    assert.deepEqual(Object.keys(g[GEMINI_HOOK]).sort(), ["PreInvocation", "PreToolUse", "SessionStart"]);
    assert.equal(g[GEMINI_HOOK].PreInvocation[0].command, "node 'x/freshness-gate.mjs' --provider gemini");
    const c = withCodexGate({}, "node 'x/freshness-gate.mjs' --provider codex");
    assert.deepEqual(Object.keys(c.hooks).sort(), ["PreToolUse", "UserPromptSubmit"]);
  });

  test("findClaude and sync locate claude on absolute PATH entries outside cwd/clone, handling broad cwd and symlinks", () => {
    const home = mkdtempSync(join(tmpdir(), "guidance-claude-path-"));
    try {
      const dirBin = join(home, "dir-only");
      const nonExec = join(home, "no-exec");
      const untrustedCwd = join(home, "untrusted-repo");
      const siblingPrefix = join(home, "untrusted-repo2");
      const symlinkBin = join(home, "symlink-bin");
      const market = join(home, ".claude", "plugins", "marketplaces", "claude-cookbook");
      const cloneBin = join(market, "bin");
      const realBin = join(home, "custom-bin");
      mkdirSync(join(dirBin, "claude"), { recursive: true });
      mkdirSync(nonExec, { recursive: true });
      mkdirSync(untrustedCwd, { recursive: true });
      mkdirSync(siblingPrefix, { recursive: true });
      mkdirSync(symlinkBin, { recursive: true });
      mkdirSync(join(market, ".git"), { recursive: true });
      mkdirSync(cloneBin, { recursive: true });
      mkdirSync(realBin, { recursive: true });
      writeFileSync(join(nonExec, "claude"), "#!/bin/sh\nexit 0\n");
      chmodSync(join(nonExec, "claude"), 0o644);
      writeFileSync(join(untrustedCwd, "claude"), "#!/bin/sh\nexit 0\n");
      chmodSync(join(untrustedCwd, "claude"), 0o755);
      writeFileSync(join(cloneBin, "claude"), "#!/bin/sh\nexit 0\n");
      chmodSync(join(cloneBin, "claude"), 0o755);
      symlinkSync(join(untrustedCwd, "claude"), join(symlinkBin, "claude"));
      const sibFake = join(siblingPrefix, "claude");
      writeFileSync(sibFake, "#!/bin/sh\nexit 0\n");
      chmodSync(sibFake, 0o755);
      const fake = join(realBin, "claude");
      writeFileSync(fake, "#!/bin/sh\nexit 0\n");
      chmodSync(fake, 0o755);

      // Real relative PATH entry that actually resolves to an executable from process.cwd() must be rejected.
      const relRealBin = relative(process.cwd(), realBin);
      assert.equal(findClaude({ home, fixed: [], cwd: untrustedCwd, path: relRealBin }), "", "relative PATH entry resolving to a real executable is rejected");
      // Marketplace clone bin, cwd bin, symlink pointing into cwd, directory, and non-executable all rejected.
      assert.equal(findClaude({ home, fixed: [], cwd: untrustedCwd, path: [cloneBin, untrustedCwd, symlinkBin, dirBin, nonExec].join(delimiter) }), "", "clone, cwd, symlink-into-cwd, dir, and non-exec rejected");
      // Sibling dir sharing only a string prefix (`untrusted-repo2` vs `untrusted-repo`) is accepted.
      assert.equal(findClaude({ home, fixed: [], cwd: untrustedCwd, path: siblingPrefix }), sibFake, "prefix-sibling directory is not confused with cwd");
      // Broad cwd ('/' or home) does not reject user-home PATH installs, while still rejecting the clone.
      assert.equal(findClaude({ home, fixed: [], cwd: "/", path: [cloneBin, realBin].join(delimiter) }), fake, "cwd='/' finds user PATH install and still rejects clone");
      assert.equal(findClaude({ home, fixed: [], cwd: home, path: [cloneBin, realBin].join(delimiter) }), fake, "cwd=home finds user PATH install and still rejects clone");

      const path = [relRealBin, cloneBin, untrustedCwd, symlinkBin, dirBin, nonExec, realBin].join(delimiter);
      const found = findClaude({ home, fixed: [], cwd: untrustedCwd, path });
      assert.equal(found, fake);

      // sync uses PATH when fixed paths are absent (records pinned to spine-mirror/main, as on spine).
      writeFileSync(join(home, ".claude", "plugins", "known_marketplaces.json"), JSON.stringify({ "claude-cookbook": { source: { source: "github", repo: "TOKYO-BEANS/claude-cookbook", ref: "spine-mirror/main" } } }));
      const cache = join(home, ".claude", "plugins", "cache", "claude-cookbook", "cookbook", "abcdef123456");
      writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "cookbook@claude-cookbook": [{ scope: "user", installPath: cache, gitCommitSha: "abcdef1234567890" }] } }));
      mkdirSync(join(cache, ".claude-plugin"), { recursive: true });
      mkdirSync(join(cache, "hooks"), { recursive: true });
      writeFileSync(join(cache, ".claude-plugin", "plugin.json"), "{}\n");
      writeFileSync(join(cache, "hooks", "freshness-gate.mjs"), "// gate\n");
      mkdirSync(join(market, "plugins", "cookbook", "hooks"), { recursive: true });
      writeFileSync(join(market, "plugins", "cookbook", "hooks", "freshness-gate.mjs"), "// gate\n");
      writeFileSync(join(market, "plugins", "cookbook", "hooks", "freshness-commit.mjs"), "// commit check\n");
      const called = [];
      const res = sync({
        home,
        fixed: [],
        cwd: untrustedCwd,
        path,
        git: (_d, args) => strictGit(args, { head: "abcdef1234567890", landed: "abcdef1234567890" }) ?? { ok: true, out: "" },
        exec: (bin, args) => {
          called.push([bin, args]);
          return { status: 0 };
        },
      });
      assert.equal(res.ok, true);
      assert.match(res.lines.join("\n"), /Claude Code plugin: updated/);
      assert.deepEqual(called, [[fake, ["plugin", "update", "cookbook@claude-cookbook"]]]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // Laptop, 17 December 2026: its Claude Code marketplace record named no ref, so `claude plugin
  // update` followed GitHub's frozen main: it cloned the marketplace again from there, which took
  // away the gate the trusted Codex and Gemini hooks run, and installed the old copy.
  test("sync updates Claude Code only from a record pinned to spine-mirror/main and checks what the update left", () => {
    const LANDED = "1anded0000000000";
    const scenario = ({ ref = "spine-mirror/main", known = true, installed = LANDED, scope = "user", updateOk = true, onUpdate = () => {}, gitFails = () => false, gateTracked = true } = {}) => {
      const home = mkdtempSync(join(tmpdir(), "sync-pin-"));
      const plugins = join(home, ".claude", "plugins");
      const market = join(plugins, "marketplaces", "claude-cookbook");
      const gateFile = join(market, "plugins", "cookbook", "hooks", "freshness-gate.mjs");
      const cache = join(plugins, "cache", "claude-cookbook", "cookbook", "1anded000000");
      mkdirSync(join(market, ".git"), { recursive: true });
      mkdirSync(dirname(gateFile), { recursive: true });
      writeFileSync(gateFile, "// gate\n");
      writeFileSync(join(dirname(gateFile), "freshness-commit.mjs"), "// commit check\n");
      mkdirSync(join(cache, ".claude-plugin"), { recursive: true });
      mkdirSync(join(cache, "hooks"), { recursive: true });
      writeFileSync(join(cache, ".claude-plugin", "plugin.json"), "{}\n");
      writeFileSync(join(cache, "hooks", "freshness-gate.mjs"), "// gate\n");
      if (known === "garbled") writeFileSync(join(plugins, "known_marketplaces.json"), "{ not json");
      else if (known) writeFileSync(join(plugins, "known_marketplaces.json"), JSON.stringify({ "claude-cookbook": { source: { source: "github", repo: "TOKYO-BEANS/claude-cookbook", ...(ref ? { ref } : {}) } } }));
      const state = { head: "01d0000000000000", calls: [], updates: 0 };
      const git = (_d, args) => {
        state.calls.push(args[0]);
        if (gitFails(args, state)) return { ok: false, out: "" };
        const read = strictGit(args, { head: state.head, landed: LANDED });
        if (read) return read;
        if (args[0] === "merge") {
          state.head = LANDED;
          writeFileSync(gateFile, "// gate\n");
        }
        if (args[0] === "checkout" && gateTracked) writeFileSync(gateFile, "// gate\n");
        return { ok: true, out: "" };
      };
      const claude = () => {
        state.updates += 1;
        onUpdate({ state, gateFile });
        if (installed !== null) writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "cookbook@claude-cookbook": [{ scope, installPath: cache, gitCommitSha: installed }] } }));
        return { ok: updateOk };
      };
      try {
        const res = sync({ home, git, claude });
        return { ...res, text: res.lines.join("\n"), state, gate: existsSync(gateFile) };
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    };
    const fetchMerge = (calls) => calls.filter((c) => c === "fetch" || c === "merge");

    // Pinned, clean update: one fetch and merge, installed commit is the landed head.
    const clean = scenario();
    assert.equal(clean.ok, true);
    assert.match(clean.text, /Claude Code plugin: updated to 1anded000000/);
    assert.deepEqual(fetchMerge(clean.state.calls), ["fetch", "merge"]);

    // Not pinned (the laptop's record): no update at all, not ok, and the line says how to pin.
    for (const ref of ["", "main"]) {
      const unpinned = scenario({ ref });
      assert.equal(unpinned.ok, false);
      assert.equal(unpinned.state.updates, 0, "an unpinned record is never updated from");
      assert.match(unpinned.text, /not updated\.\n.*not "spine-mirror\/main".*extraKnownMarketplaces\["claude-cookbook"\]\.source to .*"ref": "spine-mirror\/main".*marketplace add TOKYO-BEANS\/claude-cookbook@spine-mirror\/main/);
      assert.equal(unpinned.gate, true);
    }

    // No record at all, or one that cannot be read: treated as not pinned, never updated from.
    for (const known of [false, "garbled"]) {
      const unknown = scenario({ known });
      assert.equal(unknown.ok, false);
      assert.equal(unknown.state.updates, 0);
      assert.match(unknown.text, /follows GitHub's default branch, the frozen main/);
    }

    // The update fails: not ok, says to run it by hand; the clone and the gate are still checked.
    const failed = scenario({ updateOk: false, onUpdate: ({ gateFile }) => rmSync(gateFile) });
    assert.equal(failed.ok, false);
    assert.equal(failed.gate, true, "the gate is restored even when the update failed");
    assert.match(failed.text, /`claude plugin update cookbook@claude-cookbook` failed; run it by hand/);

    // No installed entry, or only one at another scope: not ok ("no installed commit").
    for (const opts of [{ installed: null }, { scope: "project" }]) {
      const none = scenario(opts);
      assert.equal(none.ok, false);
      assert.match(none.text, /records no installed commit/);
    }

    // The update installs another commit than the landed head: not ok, and says which.
    const stale = scenario({ installed: "0ca12014952fa643" });
    assert.equal(stale.ok, false);
    assert.match(stale.text, /records commit 0ca12014952f.*not the landed 1anded000000/);

    // The update resets the clone and takes the gate: brought back; ok when the install is landed.
    const reset = (s) => {
      s.state.head = "0ca12014952fa643";
      rmSync(s.gateFile);
    };
    const back = scenario({ onUpdate: reset });
    assert.equal(back.ok, true);
    assert.equal(back.gate, true);
    assert.match(back.text, /moved it to 0ca12014952f; brought back to the landed head/);
    assert.deepEqual(fetchMerge(back.state.calls), ["fetch", "merge", "fetch", "merge"]);

    // Reset, and the second fetch fails (network gone): not ok, with the commands to fix it by hand.
    const offline = scenario({ onUpdate: reset, gitFails: (args, st) => args[0] === "fetch" && st.updates > 0 });
    assert.equal(offline.ok, false);
    assert.match(offline.text, /could not be brought back.*fetch origin \+refs\/heads\/spine-mirror\/main:refs\/remotes\/origin\/spine-mirror\/main && .*merge --ff-only refs\/remotes\/origin\/spine-mirror\/main/);

    // The gate goes while HEAD stays: restored from HEAD by checkout, no second fetch.
    const gone = scenario({ onUpdate: ({ gateFile }) => rmSync(gateFile) });
    assert.equal(gone.ok, true);
    assert.equal(gone.gate, true);
    assert.deepEqual(fetchMerge(gone.state.calls), ["fetch", "merge"]);
    assert.ok(gone.state.calls.includes("checkout"));

    // No `claude` on this PC: nothing to update, ok, even with no pinned record (the clone is landed).
    {
      const home = mkdtempSync(join(tmpdir(), "sync-noclaude-"));
      try {
        const hooks = join(home, ".claude", "plugins", "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks");
        mkdirSync(join(home, ".claude", "plugins", "marketplaces", "claude-cookbook", ".git"), { recursive: true });
        mkdirSync(hooks, { recursive: true });
        writeFileSync(join(hooks, "freshness-gate.mjs"), "// gate\n");
        writeFileSync(join(hooks, "freshness-commit.mjs"), "// commit check\n");
        const res = sync({ home, fixed: [], path: "", cwd: home, git: (_d, args) => strictGit(args, { head: LANDED, landed: LANDED }) ?? { ok: true, out: "" } });
        assert.equal(res.ok, true);
        assert.match(res.lines.join("\n"), /`claude` not found here; not updated/);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }

    // ...and when it cannot be restored: not ok, names the checkout to run by hand.
    const lost = scenario({ onUpdate: ({ gateFile }) => rmSync(gateFile), gateTracked: false });
    assert.equal(lost.ok, false);
    assert.match(lost.text, /gate: the script .*freshness-gate\.mjs is not in the Cookbook clone.*checkout HEAD -- plugins\/cookbook\/hooks\/freshness-gate\.mjs/);
  });

  // Owner trust in Codex is keyed to these exact lines (hash of each hook's line): they never change.
  test("the trusted Codex hook lines stay exactly as the owner trusted them", () => {
    for (const home of ["/home/agent", "/home/mk"]) {
      const command = gateCommand("codex", { home, node: "/usr/bin/node" });
      assert.equal(command, `/usr/bin/node '${home}/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/hooks/freshness-gate.mjs' --provider codex`);
      const handler = { type: "command", command, timeout: 60, statusMessage: "Freshness check" };
      assert.deepEqual(withCodexGate({}, command), { hooks: { UserPromptSubmit: [{ hooks: [handler] }], PreToolUse: [{ matcher: "^(Bash|apply_patch)$", hooks: [handler] }] } });
    }
    assert.equal(gateCommand("codex", { home: "/home/agent", node: "/usr/bin/node" }), "/usr/bin/node '/home/agent/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/hooks/freshness-gate.mjs' --provider codex");
    assert.equal(gateCommand("codex", { home: "/home/mk", node: "/usr/bin/node" }), "/usr/bin/node '/home/mk/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/hooks/freshness-gate.mjs' --provider codex");
  });

  // Reviews of chg_3e26116e1a5d and chg_a1534e401f1d: the fakes return whatever a case names, so
  // this runs real git through cloneProblems' own default runner (runGitAt(home), the shared mirror
  // runner) to prove what it sees: the URL after an insteadOf rewrite (clone or user config), every
  // URL the remote has, and TLS verification turned off. That runner sets HOME to the test's folder
  // and GIT_CONFIG_NOSYSTEM=1, so neither this PC's ~/.gitconfig nor /etc/gitconfig is read, as in
  // the production fetch through the same runner.
  test("the origin check reads real git as it fetches: insteadOf rewrite, a second URL, plaintext git://, TLS off", () => {
    const home = mkdtempSync(join(tmpdir(), "origin-real-"));
    const dir = join(home, ".claude", "plugins", "marketplaces", "claude-cookbook");
    try {
      mkdirSync(dir, { recursive: true });
      const git = (...args) => {
        const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
        assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
      };
      const origin = () => cloneProblems({ home, mirror: "1anded0000000000" }).filter((l) => /its origin is|TLS verification off/.test(l)).join("\n");
      git("init", "-q");
      git("remote", "add", "origin", ORIGIN_URL);
      assert.equal(origin(), "", "control: our URL, no rewrite");
      git("config", "url.https://evil.example/.insteadOf", "https://github.com/");
      assert.match(origin(), /its origin is "https:\/\/evil\.example\/TOKYO-BEANS\/claude-cookbook\.git" as git fetches it/);
      git("config", "--unset", "url.https://evil.example/.insteadOf");
      assert.equal(origin(), "", "control: rewrite gone");
      // The same rewrite in the user's own git config (the runner's home).
      writeFileSync(join(home, ".gitconfig"), '[url "https://evil.example/"]\n\tinsteadOf = https://github.com/\n');
      assert.match(origin(), /its origin is "https:\/\/evil\.example\/TOKYO-BEANS\/claude-cookbook\.git" as git fetches it/, "user-config insteadOf");
      rmSync(join(home, ".gitconfig"));
      assert.equal(origin(), "", "control: user rewrite gone");
      // TLS verification off, in the clone, for that URL only, or in the user's config.
      for (const [where, key] of [["clone", "http.sslVerify"], ["clone", "http.https://github.com/.sslVerify"], ["user", "http.sslVerify"]]) {
        if (where === "clone") git("config", key, "false");
        else writeFileSync(join(home, ".gitconfig"), "[http]\n\tsslVerify = false\n");
        assert.match(origin(), /git fetches its origin with TLS verification off \(http\.sslVerify false for https:\/\/github\.com\/TOKYO-BEANS\/claude-cookbook\.git\)/, `${where} ${key}`);
        if (where === "clone") git("config", "--unset", key);
        else rmSync(join(home, ".gitconfig"));
        assert.equal(origin(), "", `control: ${where} ${key} gone`);
      }
      git("config", "http.sslVerify", "true");
      assert.equal(origin(), "", "control: verification on, said explicitly");
      // Bound to the origin URL: TLS off for another host only is not this clone's fetch.
      git("config", "http.https://other.example/.sslVerify", "false");
      assert.equal(origin(), "", "control: another host's key");
      git("config", "--unset", "http.https://other.example/.sslVerify");
      git("config", "--unset", "http.sslVerify");
      git("config", "--add", "remote.origin.url", "https://evil.example/x.git");
      assert.match(origin(), /its origin is "https:\/\/github\.com\/TOKYO-BEANS\/claude-cookbook\.git" and "https:\/\/evil\.example\/x\.git"/);
      git("config", "--unset-all", "remote.origin.url");
      git("config", "remote.origin.url", "git://github.com/TOKYO-BEANS/claude-cookbook.git");
      assert.match(origin(), /its origin is "git:\/\/github\.com\/TOKYO-BEANS\/claude-cookbook\.git"/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
    // Only transports that authenticate github.com count: never plaintext git:// or http://.
    for (const url of ["git://github.com/TOKYO-BEANS/claude-cookbook.git", "http://github.com/TOKYO-BEANS/claude-cookbook.git"]) assert.equal(githubRepo(url), "", url);
    for (const url of [ORIGIN_URL, "ssh://git@github.com/TOKYO-BEANS/claude-cookbook.git", "git@github.com:TOKYO-BEANS/claude-cookbook.git"]) assert.equal(githubRepo(url), "tokyo-beans/claude-cookbook", url);
  });

  // Design consult, 17 December 2026: sync must never say ok while the clone the trusted Codex and
  // Gemini hooks run is off the landed head or lacks the gate, or while Claude Code's record or
  // install is wrong; status runs the same read-only checks, so the two agree on every failure.
  test("sync and status agree: wrong repo or origin, missing or incomplete install, no Claude without a script, clone ahead, no landed ref, no clone", async () => {
    const LANDED = "1anded0000000000";
    const run = async ({ repo = "TOKYO-BEANS/claude-cookbook", source = null, ref = "spine-mirror/main", cache = "full", gate = true, commit = true, claudeHere = true, ahead = false, origin = ORIGIN_URL, mirrorKnown = true, clone = true, fetchOk = true, sslOff = false, onUpdate = () => {} } = {}) => {
      const home = mkdtempSync(join(tmpdir(), "sync-agree-"));
      const plugins = join(home, ".claude", "plugins");
      const hooks = join(plugins, "marketplaces", "claude-cookbook", "plugins", "cookbook", "hooks");
      const installPath = join(plugins, "cache", "claude-cookbook", "cookbook", "1anded000000");
      if (clone) mkdirSync(join(plugins, "marketplaces", "claude-cookbook", ".git"), { recursive: true });
      mkdirSync(hooks, { recursive: true });
      if (gate) writeFileSync(join(hooks, "freshness-gate.mjs"), "// gate\n");
      if (commit) writeFileSync(join(hooks, "freshness-commit.mjs"), "// commit check\n");
      if (cache !== "missing") {
        mkdirSync(join(installPath, "hooks"), { recursive: true });
        if (cache !== "no-plugin") {
          mkdirSync(join(installPath, ".claude-plugin"));
          writeFileSync(join(installPath, ".claude-plugin", "plugin.json"), "{}\n");
        }
        if (cache !== "no-gate") writeFileSync(join(installPath, "hooks", "freshness-gate.mjs"), "// gate\n");
      }
      writeFileSync(join(plugins, "known_marketplaces.json"), JSON.stringify({ "claude-cookbook": { source: source ?? { source: "github", repo, ref } } }));
      writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "cookbook@claude-cookbook": [{ scope: "user", installPath, gitCommitSha: LANDED }] } }));
      // A clone ahead of the landed head: `merge --ff-only` succeeds ("Already up to date") and HEAD stays.
      const state = { head: ahead ? "a4ead00000000000" : "01d0000000000000", updates: 0, origin, calls: [] };
      const git = (_d, args) => {
        const read = strictGit(args, { head: state.head, landed: LANDED, origin: state.origin, mirrorKnown, sslOff });
        if (read) return read;
        state.calls.push(args[0]);
        if (args[0] === "fetch" && !fetchOk) return { ok: false, out: "" };
        if (args[0] === "merge" && !ahead) state.head = LANDED;
        return { ok: true, out: "" }; // a checkout restores nothing: the script is not in HEAD either
      };
      const claude = () => {
        state.updates += 1;
        onUpdate(state);
        return { ok: true };
      };
      try {
        const synced = sync({ home, git, fixed: [], path: "", cwd: home, ...(claudeHere ? { claude } : {}) });
        const looked = await status({ home, git, clones: [], askCodex: async () => null, claudeHere });
        return { synced, looked, updates: state.updates, calls: state.calls };
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    };
    // Control: all landed, both pass.
    const fine = await run();
    assert.equal(fine.synced.ok, true, fine.synced.lines.join("\n"));
    assert.equal(fine.looked.code, 0, fine.looked.lines.join("\n"));
    const noClaude = await run({ claudeHere: false });
    assert.deepEqual([noClaude.synced.ok, noClaude.looked.code], [true, 0], noClaude.looked.lines.join("\n"));
    // GitHub names are case-insensitive, and a record may name the repo by URL: both are ours.
    for (const opts of [{ repo: "tokyo-beans/claude-cookbook" }, { source: { source: "git", url: "https://github.com/TOKYO-BEANS/claude-cookbook.git", ref: "spine-mirror/main" } }, { origin: "git@github.com:tokyo-beans/claude-cookbook.git" }]) {
      const same = await run(opts);
      assert.deepEqual([same.synced.ok, same.looked.code], [true, 0], `${JSON.stringify(opts)}\n${same.synced.lines.join("\n")}\n${same.looked.lines.join("\n")}`);
    }
    const cases = [
      { name: "right ref, wrong repo", opts: { repo: "someone-else/claude-cookbook" }, line: /marketplace record .* names "someone-else\/claude-cookbook", not "TOKYO-BEANS\/claude-cookbook", so an update/, updates: 0 },
      { name: "matching SHA, install folder missing", opts: { cache: "missing" }, line: /install folder .*1anded000000 .*installPath\) is missing/, updates: 1 },
      { name: "matching SHA, install folder without the plugin", opts: { cache: "no-plugin" }, line: /installPath\) holds no plugin \(\.claude-plugin\/plugin\.json\)/, updates: 1 },
      { name: "matching SHA, install folder without the gate", opts: { cache: "no-gate" }, line: /installPath\) holds no gate \(hooks\/freshness-gate\.mjs\)/, updates: 1 },
      { name: "no Claude, gate script missing", opts: { claudeHere: false, gate: false }, line: /^gate: the script .*freshness-gate\.mjs is not in the Cookbook clone/, updates: 0 },
      { name: "no Claude, commit script missing", opts: { claudeHere: false, commit: false }, line: /^git commit check: the script .*freshness-commit\.mjs is not in the Cookbook clone yet/, updates: 0 },
      { name: "clone HEAD locally ahead", opts: { ahead: true }, line: /^Cookbook clone: at a4ead0000000, not the landed 1anded000000/, updates: 0 },
      { name: "clone origin is another repo", opts: { origin: "https://github.com/someone-else/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/github\.com\/someone-else\/claude-cookbook\.git" as git fetches it .*not only github\.com\/TOKYO-BEANS\/claude-cookbook/, updates: 0 },
      { name: "clone origin is another host, no Claude", opts: { claudeHere: false, origin: "https://gitlab.com/TOKYO-BEANS/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/gitlab\.com/, updates: 0 },
      // What `remote get-url --all` prints when url.<x>.insteadOf rewrites github.com (clone or user config).
      { name: "origin rewritten by insteadOf", opts: { origin: "https://evil.example/TOKYO-BEANS/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/evil\.example\/TOKYO-BEANS\/claude-cookbook\.git" as git fetches it/, updates: 0 },
      { name: "origin with a second URL", opts: { origin: `${ORIGIN_URL}\nhttps://evil.example/x.git` }, line: /^Cookbook clone: its origin is "https:\/\/github\.com\/TOKYO-BEANS\/claude-cookbook\.git" and "https:\/\/evil\.example\/x\.git"/, updates: 0 },
      { name: "origin with a dotless host", opts: { origin: "https://TOKYO-BEANS/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/tokyo-beans\/claude-cookbook\.git"/i, updates: 0 },
      { name: "origin is a relative path", opts: { origin: "TOKYO-BEANS/claude-cookbook" }, line: /^Cookbook clone: its origin is "TOKYO-BEANS\/claude-cookbook" as git fetches it/, updates: 0 },
      { name: "origin is a file URL", opts: { origin: "file://TOKYO-BEANS/claude-cookbook" }, line: /^Cookbook clone: its origin is "file:\/\/TOKYO-BEANS\/claude-cookbook"/i, updates: 0 },
      { name: "origin URL keeps a token", opts: { origin: "https://x-access-token:SECRET123@github.com/someone-else/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/github\.com\/someone-else\/claude-cookbook\.git"/, updates: 0 },
      { name: "origin password holds an @", opts: { origin: "https://u:SECRET123@x@evil.example/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "https:\/\/evil\.example\/claude-cookbook\.git"/, updates: 0 },
      { name: "origin in scp form keeps a token", opts: { origin: "deploy:SECRET123@evil.example:TOKYO-BEANS/claude-cookbook.git" }, line: /^Cookbook clone: its origin is "\*\*\*@evil\.example:TOKYO-BEANS\/claude-cookbook\.git"/, updates: 0 },
      { name: "record URL keeps a token", opts: { source: { source: "git", url: "https://SECRET123@github.com/someone-else/claude-cookbook.git", ref: "spine-mirror/main" } }, line: /marketplace record .* names "https:\/\/github\.com\/someone-else\/claude-cookbook\.git", not/, updates: 0 },
      { name: "record URL on a dotless host", opts: { source: { source: "git", url: "https://TOKYO-BEANS/claude-cookbook.git", ref: "spine-mirror/main" } }, line: /marketplace record .* names "https:\/\/tokyo-beans\/claude-cookbook\.git", not/i, updates: 0 },
      { name: "TLS verification off for the origin", opts: { sslOff: true }, line: /^Cookbook clone: git fetches its origin with TLS verification off/, updates: 0 },
      { name: "landed ref unreadable after the fetch", opts: { mirrorKnown: false }, line: /^Cookbook clone: the landed head is unknown here \(no refs\/remotes\/origin\/spine-mirror\/main in it\)/, updates: 0 },
      { name: "no Cookbook clone at all", opts: { clone: false }, line: /^Cookbook clone: none at .*no gate to run/, updates: 0 },
    ];
    for (const c of cases) {
      const r = await run(c.opts);
      const said = r.synced.lines.join("\n");
      assert.equal(r.synced.ok, false, `${c.name}: sync must not pass\n${said}`);
      assert.equal(r.looked.code, 1, `${c.name}: status must not pass`);
      assert.equal(r.updates, c.updates, `${c.name}: plugin updates`);
      const shared = r.synced.lines.filter((l) => r.looked.lines.includes(l) && c.line.test(l));
      assert.equal(shared.length, 1, `${c.name}: sync and status say the same line\nsync:\n${said}\nstatus:\n${r.looked.lines.join("\n")}`);
      assert.doesNotMatch(said, /Claude Code plugin: updated to/, c.name);
      assert.doesNotMatch(`${said}\n${r.looked.lines.join("\n")}`, /SECRET123/, `${c.name}: a token in the origin URL is never printed`);
    }
    // The fetch itself fails (network gone): a sync-only failure, said as such; nothing merged.
    const offline = await run({ fetchOk: false });
    assert.equal(offline.synced.ok, false);
    assert.match(offline.synced.lines.join("\n"), /^Cookbook clone: the fetch of origin spine-mirror\/main failed; still at the old commit\.$/m);
    assert.deepEqual([offline.updates, offline.calls.includes("merge")], [0, false]);
    // The plugin update clones the marketplace again from another origin: never fetched from again.
    const foreign = await run({ onUpdate: (st) => Object.assign(st, { head: "0ca12014952fa643", origin: "https://evil.example/claude-cookbook.git" }) });
    assert.equal(foreign.synced.ok, false);
    assert.match(foreign.synced.lines.join("\n"), /moved it to 0ca12014952f; not brought back\.\nCookbook clone: its origin is "https:\/\/evil\.example\/claude-cookbook\.git"/);
    assert.deepEqual(foreign.calls.filter((c) => c === "fetch" || c === "merge"), ["fetch", "merge"], "only the first fetch and merge, none after the update");
    assert.equal(foreign.looked.code, 1);
  });
});
