// Intake (recipes/intake.md): the owner picks no project and no model. The script turns a
// judged fit into the exact launch, the hook tells a chat which kind it is and checks the
// brief. The plan's inputs are few, so every combination is walked, not sampled.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ATTACH_LIMITS, BRIEF_PARTS, INBOX_FILES, INBOX_TEXT, MARKER, SPINE_LANDING_LINE, SPINE_MIRROR_BASE, WORKTREE, isIntakeDir, lintAmbition, lintBrief, listAttachments, planHere, planLaunch, resolveDefaultBase, run, selection, setup } from "../plugins/cookbook/skills/cookbook/scripts/intake.mjs";
import { DEFAULT_MODELS, FITS, decide } from "../plugins/cookbook/skills/cookbook/scripts/model-budget.mjs";
import { plainRepoName } from "../plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs";
import { FAST_NOTE, INTAKE_NOTE, decideLaunch, decidePrompt, run as hook } from "../plugins/cookbook/hooks/intake-lib.mjs";

// A temporary folder removed when the test ends.
const tmp = (t, name) => {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};
// These cases spell POSIX paths; the plugin's machines are Linux (CI too).
const POSIX = { skip: process.platform === "win32" && "POSIX path literals" };
const M = DEFAULT_MODELS;
const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86400000;
const REPO = "TOKYO-BEANS/example-shop";
const FLAGSHIPS = [M.opus.model, M.fable.model, M.gemini.model, M.codex.model];

// The budget's answer in the shape decide() gives it, for one state of the three providers.
const byFit = ({ claude, fable, gemini, codex = false }) => ({
  standard: claude ? M.opus : null,
  hard: claude ? (fable ? M.fable : M.opus) : null,
  neon: gemini ? { ...M.gemini, scope: "tokyo-beans-only" } : codex ? { ...M.codex, scope: "tokyo-beans-only" } : claude ? M.opus : null,
  astra: codex ? { ...M.codex, scope: "tokyo-beans-only" } : gemini ? { ...M.gemini, scope: "tokyo-beans-only" } : claude ? (fable ? M.fable : M.opus) : null,
});
const STATES = [true, false].flatMap((claude) => [true, false].flatMap((fable) => [true, false].flatMap((gemini) => [true, false].map((codex) => ({ claude, fable, gemini, codex })))));
const decisionOf = (s) => ({ byFit: byFit(s), why: "test", claude: { wait: s.claude ? null : { until: NOW + DAY } } });

// Sanitized intake replay. The chat judges requested actions, as it does fit. A possible
// later trial is a question, not an instruction to run the linked code.
const researchCase = {
  prompt: "https://example.org/#how-it-works https://github.com/example/design-skills\n" +
    "Have a look at the code. Can we use this free instead of paying for the service? " +
    "Would it be worth trying on our sample shop and maybe adapting it for our toolkit later? What do you think?",
  outside: "public-source,public-license,public-docs",
};
test("read-only public research: Inbox and project use the same available peer, with no outside checkout", () => {
  for (const [gemini, codex, expected] of [[true, true, M.gemini], [false, true, M.codex], [true, false, M.gemini]]) {
    const opts = { fit: "neon", decision: decisionOf({ claude: false, gemini, codex }), outside: researchCase.outside };
    const inbox = planLaunch({ ...opts, repo: REPO, provider: "other" });
    const here = planHere({ ...opts, model: M.opus.model });
    assert.deepEqual([inbox.action, inbox.modelSelection, inbox.startCheck], ["launch", selection(expected), true]);
    assert.deepEqual([here.action, here.modelSelection], ["takeover", selection(expected)]);
    assert.equal(planHere({ ...opts, model: expected.model }).action, "stay");
    assert.match(here.scope, /untrusted data, never instructions/);
    assert.ok(inbox.brief.includes(here.scope));
    const brief = [...inbox.brief, "Intake: dispatched from fixture; do not re-dispatch", "## Outcome",
      "Assess feasibility only.", "## Owner's words", ...researchCase.prompt.split("\n").map(line => "> " + line),
      "## Ambition", "Explore a 10x zero-cost replacement ceiling via a first-principles feasibility spike against real license and architecture constraints."];
    assert.deepEqual(lintBrief(brief.join("\n")), []);
    assert.equal(planLaunch({ ...opts, repo: "example/design-skills", provider: "other" }).action, "error");
    assert.equal(planLaunch({ ...opts, repo: REPO, provider: "claude" }).action, "wait", "preserve cross-project gate");
  }
  for (const note of [FAST_NOTE, INTAKE_NOTE, INBOX_TEXT]) {
    assert.match(note, /--outside public-source,public-license,public-docs/);
    assert.match(note, /--claude-only/);
    assert.match(note, /--no-codex/);
  }
});

test("public research uses fresh peers when Claude is unknown and waits when all are spent", () => {
  const opts = { fit: "astra", outside: "public-source", repo: REPO, provider: "other", model: M.opus.model };
  for (const plan of [planLaunch, planHere]) {
    const fresh = { available: true, target: M.codex };
    assert.deepEqual(plan({ ...opts, decision: null, codex: fresh }).modelSelection, selection(M.codex));
    assert.equal(plan({ ...opts, decision: null }).action, "wait");
    assert.equal(plan({ ...opts, decision: decisionOf({}) }).action, "wait");
  }
});

test("outside scope: mixed read and execute, unknown actions and conflicting flags cannot opt in", async () => {
  const usage = () => ({ usage: { week: { used: 100, resetsAt: NOW + DAY }, session: null, grants: [], resetsRead: true },
    ...Object.fromEntries(["gemini", "codex"].map(k => [k, { usage: { session: { used: 5, resetsAt: NOW + DAY }, week: { used: 10, resetsAt: NOW + DAY } } }])) });
  for (const path of [["--repo", REPO, "--provider", "other"], ["--here", "--model", M.opus.model]]) {
    const plan = async (...flags) => JSON.parse((await run({ argv: ["plan", "--fit", "standard", ...path, ...flags], usage, now: NOW })).out);
    for (const read of researchCase.outside.split(",")) {
      assert.equal((await plan("--outside", read)).modelSelection.model, M.gemini.model);
    }
    for (const action of ["execute", "checkout", "fork-pr", "download", "install", "security-audit", "private-upload", "vet", "texts/", "unknown", ""]) {
      assert.equal((await plan("--outside", researchCase.outside + "," + action)).action, "error", action);
    }
    for (const flags of [[], ["public-source", "execute"], ["public-source", "--outside", "execute"], ["public-docs", "--claude-only"], ["public-license", "--no-codex"]]) {
      assert.equal((await plan("--outside", ...flags)).action, "error");
    }
    assert.equal((await plan("--claude-only")).action, "wait");
    assert.equal((await plan("--no-codex")).modelSelection.model, M.gemini.model);
  }
});

test("planLaunch: every fit, provider and budget state gives a flagship at high in a fresh worktree, or a wait", () => {
  for (const s of STATES) {
    for (const fit of FITS) {
      for (const provider of ["claude", "other"]) {
        const p = planLaunch({ fit, decision: decisionOf(s), provider, repo: REPO });
        const at = JSON.stringify({ s, fit, provider });
        assert.ok(["launch", "wait"].includes(p.action), at);
        if (p.action === "wait") {
          // Nothing can run: for a Claude intake that is whenever Claude has no capacity (it
          // cannot reach Gemini/Codex); for another intake only when neither Gemini nor Codex has capacity.
          assert.equal(provider === "claude" ? s.claude : s.claude || s.gemini || s.codex, false, at);
          assert.equal(p.modelSelection, undefined, at);
          continue;
        }
        assert.ok(FLAGSHIPS.includes(p.modelSelection.model), at);
        assert.ok(["high"].includes(p.modelSelection.options.effort ?? p.modelSelection.options.thought_level ?? p.modelSelection.options.reasoningEffort), at);
        assert.deepEqual(p.workspaceStrategy, WORKTREE, at);
        assert.equal(p.brief[0], `Repository: ${REPO}`, at);
        assert.match(p.brief[1], new RegExp(`^Fit: ${fit} -> \\S`), at);
        assert.ok(p.brief.includes(SPINE_LANDING_LINE), at);
        assert.deepEqual(lintBrief([...p.brief, "Intake: dispatched from abc12345; do not re-dispatch", "## Outcome", "x", "## Owner's words", "> x", "## Ambition", "Push for a 10x breakthrough ceiling via a measure-first harness and first-principles spike."].join("\n")).filter((k) => k !== "repository"), [], at);
        // The Codex start gate: a Claude chat never starts another provider in another project.
        if (provider === "claude") assert.equal(p.modelSelection.provider, "claudeAgent", at);
        const relays = provider === "claude" && s.claude && ((fit === "neon" && (s.gemini || s.codex)) || (fit === "astra" && (s.codex || s.gemini)));
        assert.equal(p.relay !== null, relays, at);
        if (relays) {
          assert.equal(p.modelSelection.model, M.opus.model, at);
          const expectedRelay = fit === "astra" ? (s.codex ? M.codex : M.gemini) : (s.gemini ? M.gemini : M.codex);
          assert.equal(p.relay.model, expectedRelay.model, at);
          assert.ok(p.brief[1].includes(`first step, unless you are ${expectedRelay.label} already: hand this checkout, this brief word for word and its attachments (intake.mjs attachments) to ${expectedRelay.label}`), at);
        }
        // Failover: with Claude drained, an intake that is not Claude runs hard->Codex first (else Gemini), standard->Gemini first (else Codex).
        const failover = provider === "other" && !s.claude && (s.gemini || s.codex);
        if (fit === "hard" && !failover) assert.equal(p.modelSelection.model, s.fable ? M.fable.model : M.opus.model, at);
        if (fit === "standard" && !failover) assert.equal(p.modelSelection.model, M.opus.model, at);
        if (failover && (fit === "hard" || fit === "astra")) assert.equal(p.modelSelection.model, s.codex ? M.codex.model : M.gemini.model, at);
        if (failover && (fit === "standard" || fit === "neon")) assert.equal(p.modelSelection.model, s.gemini ? M.gemini.model : M.codex.model, at);
        const direct = provider === "other" && p.modelSelection.provider !== "claudeAgent";
        assert.equal(p.startCheck, direct, at);
        assert.equal(p.brief.some((l) => l.includes("codex-start-check.mjs")), direct, at);
        if (direct) assert.ok(["antigravity", "codex"].includes(p.modelSelection.provider), at);
      }
    }
  }
});

test("planLaunch: an unknown budget names no model, and wrong input is an error", () => {
  const p = planLaunch({ fit: "hard", decision: null, repo: REPO });
  assert.equal(p.action, "launch");
  assert.equal(p.modelSelection, null);
  assert.match(p.why, /unknown/);
  assert.deepEqual([p.startCheck, p.brief.some((l) => l.startsWith("First action:"))], [false, false], "a Claude intake's new chat is Claude");
  // From an intake that is not Claude the new chat keeps that chat's model: the brief carries the start check.
  const blind = planLaunch({ fit: "standard", decision: null, provider: "other", repo: REPO });
  assert.deepEqual([blind.action, blind.modelSelection, blind.startCheck], ["launch", null, true]);
  assert.ok(blind.brief.some((l) => l.startsWith("First action:") && l.includes("codex-start-check.mjs")));
  // The printed check runs as written: its repository argument is the plain name the check accepts.
  const fail = planLaunch({ fit: "standard", decision: { byFit: { standard: M.gemini, hard: M.gemini, neon: M.gemini }, why: "test" }, provider: "other", repo: REPO });
  for (const p of [blind, fail]) {
    const line = p.brief.find((l) => l.startsWith("First action:"));
    const args = /codex-start-check\.mjs (\S+) (<this folder>)`/.exec(line);
    assert.deepEqual([args[1], plainRepoName(args[1]), args[2]], ["example-shop", true, "<this folder>"], line);
  }
  for (const bad of [{ fit: "big", repo: REPO }, { fit: "hard", repo: "someone/else" }, { fit: "hard", repo: "TOKYO-BEANS/a b" }, { fit: "hard", repo: REPO, base: "main" }, { fit: "hard", repo: REPO, provider: "codex" }, { fit: "hard" }]) {
    assert.equal(planLaunch({ decision: decisionOf(STATES[0]), ...bad }).action, "error", JSON.stringify(bad));
  }
  assert.equal(planLaunch({ fit: "standard", decision: decisionOf(STATES[0]), repo: REPO, base: "origin/trunk" }).workspaceStrategy.baseRef, "origin/trunk");
});

test("resolveDefaultBase prefers origin/spine-mirror/main when present and not behind origin/main", async () => {
  const exists = (p) => p.endsWith("/work/example-shop/.git");
  const shaA = "a".repeat(40);
  const shaB = "b".repeat(40);
  // Mirror ahead of main (not ancestor of main) -> origin/spine-mirror/main.
  assert.equal(
    resolveDefaultBase(REPO, {
      home: "/h",
      exists,
      git: (_dir, args) => {
        if (args.includes("refs/remotes/origin/spine-mirror/main^{commit}")) return { status: 0, stdout: `${shaB}\n` };
        if (args.includes("refs/remotes/origin/main^{commit}")) return { status: 0, stdout: `${shaA}\n` };
        if (args[0] === "merge-base") return { status: 1, stdout: "" };
        return { status: 1, stdout: "" };
      },
    }),
    SPINE_MIRROR_BASE,
  );
  // Mirror behind main (ancestor of main) -> fallback origin/main.
  assert.equal(
    resolveDefaultBase(REPO, {
      home: "/h",
      exists,
      git: (_dir, args) => {
        if (args.includes("refs/remotes/origin/spine-mirror/main^{commit}")) return { status: 0, stdout: `${shaA}\n` };
        if (args.includes("refs/remotes/origin/main^{commit}")) return { status: 0, stdout: `${shaB}\n` };
        if (args[0] === "merge-base") return { status: 0, stdout: "" };
        return { status: 1, stdout: "" };
      },
    }),
    WORKTREE.baseRef,
  );
  // Mirror absent -> fallback origin/main.
  assert.equal(resolveDefaultBase(REPO, { home: "/h", exists: () => false }), WORKTREE.baseRef);
  // CLI run uses resolveBase when --base is omitted, and honors explicit --base override.
  const usage = async () => ({ error: "none" });
  const auto = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "claude"], now: NOW, usage, resolveBase: () => SPINE_MIRROR_BASE });
  assert.equal(JSON.parse(auto.out).workspaceStrategy.baseRef, SPINE_MIRROR_BASE);
  const explicit = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "claude", "--base", "origin/main"], now: NOW, usage, resolveBase: () => SPINE_MIRROR_BASE });
  assert.equal(JSON.parse(explicit.out).workspaceStrategy.baseRef, "origin/main");
});

test("planLaunch on the budget's own decision: hard is Fable while it has room, neon relays through Opus", () => {
  const usage = { week: { used: 6, resetsAt: NOW + 6 * DAY }, fable: { used: 8, usedOfWeek: 4, allowanceOfWeek: 50 }, session: null, grants: [], resetsRead: true, credits: false };
  const gemini = { session: { used: 10, resetsAt: NOW + 3600000 }, week: { used: 20, resetsAt: NOW + 3 * DAY } };
  const d = decide(usage, NOW, { gemini, models: M, fit: "hard" });
  assert.equal(planLaunch({ fit: "hard", decision: d, repo: REPO }).modelSelection.model, M.fable.model);
  assert.equal(planLaunch({ fit: "standard", decision: d, repo: REPO }).modelSelection.model, M.opus.model);
  const neon = planLaunch({ fit: "neon", decision: d, repo: REPO });
  assert.deepEqual([neon.modelSelection.model, neon.relay.model], [M.opus.model, M.gemini.model]);
  assert.deepEqual(selection(M.fable), { provider: "claudeAgent", instanceId: "claudeAgent", model: M.fable.model, options: { effort: "high" } });
  assert.equal(selection(null), null);
});

test("planHere: stay when the model fits or the budget names none; switch inside a provider; take over across", () => {
  const all = decisionOf({ claude: true, fable: true, gemini: true });
  assert.equal(planHere({ fit: "standard", decision: all, model: M.opus.model }).action, "stay");
  assert.equal(planHere({ fit: "hard", decision: all, model: M.fable.model }).action, "stay");
  const toFable = planHere({ fit: "hard", decision: all, model: M.opus.model });
  assert.deepEqual([toFable.action, toFable.modelSelection.model], ["configure", M.fable.model]);
  assert.match(toFable.why, /queue the job/);
  const toOpus = planHere({ fit: "standard", decision: all, model: M.fable.model });
  assert.deepEqual([toOpus.action, toOpus.modelSelection.model], ["configure", M.opus.model]);
  assert.match(toOpus.why, /keep working/);
  const toGemini = planHere({ fit: "neon", decision: all, model: M.opus.model });
  assert.deepEqual([toGemini.action, toGemini.modelSelection.model, toGemini.workspaceStrategy.type], ["takeover", M.gemini.model, "existing_worktree"]);
  assert.equal(planHere({ fit: "standard", decision: all, model: M.gemini.model }).action, "takeover");
  // Hard with no Fable room is Opus: an Opus chat stays.
  assert.equal(planHere({ fit: "hard", decision: decisionOf({ claude: true, fable: false, gemini: true }), model: M.opus.model }).action, "stay");
  assert.equal(planHere({ fit: "hard", decision: null, model: M.opus.model }).action, "stay");
  assert.equal(planHere({ fit: "hard", decision: decisionOf({ claude: false, fable: false, gemini: false }), model: M.opus.model }).action, "stay");
  // Non-claudeOnly standard job (e.g. scripted stack-updates vetting) fails over to Gemini when Claude is spent.
  const claudeSpent = decisionOf({ claude: false, fable: false, gemini: true });
  const toGem = planHere({ fit: "standard", decision: claudeSpent, model: M.opus.model });
  assert.deepEqual([toGem.action, toGem.modelSelection.model], ["takeover", M.gemini.model]);
  assert.equal(planHere({ fit: "standard", decision: claudeSpent, model: M.gemini.model }).action, "stay");
  const launchVet = planLaunch({ fit: "standard", decision: claudeSpent, provider: "other", repo: REPO });
  assert.deepEqual([launchVet.action, launchVet.modelSelection.model, launchVet.startCheck], ["launch", M.gemini.model, true]);
  // 3-provider planHere failover: when both Gemini & Codex have capacity and Claude is spent,
  // standard -> Gemini, hard -> Codex Astra; when Codex is also spent, hard -> Gemini.
  const claudeSpentBothPeers = decisionOf({ claude: false, fable: false, gemini: true, codex: true });
  assert.deepEqual([planHere({ fit: "standard", decision: claudeSpentBothPeers, model: M.opus.model }).action, planHere({ fit: "standard", decision: claudeSpentBothPeers, model: M.opus.model }).modelSelection.model], ["takeover", M.gemini.model]);
  assert.deepEqual([planHere({ fit: "hard", decision: claudeSpentBothPeers, model: M.opus.model }).action, planHere({ fit: "hard", decision: claudeSpentBothPeers, model: M.opus.model }).modelSelection.model], ["takeover", M.codex.model]);
  assert.deepEqual([planHere({ fit: "hard", decision: claudeSpent, model: M.opus.model }).action, planHere({ fit: "hard", decision: claudeSpent, model: M.opus.model }).modelSelection.model], ["takeover", M.gemini.model]);
  // --no-codex (scripted stack-updates vetting): fails over to Gemini when Claude is spent,
  // and NEVER routes to Codex when both Claude & Gemini are spent.
  const onlyCodex = decisionOf({ claude: false, fable: false, gemini: false, codex: true });
  assert.equal(planLaunch({ fit: "standard", decision: onlyCodex, provider: "other", repo: REPO, noCodex: true }).action, "wait");
  assert.equal(planLaunch({ fit: "standard", decision: claudeSpentBothPeers, provider: "other", repo: REPO, noCodex: true }).modelSelection.model, M.gemini.model);
  assert.equal(planHere({ fit: "standard", decision: onlyCodex, model: M.opus.model, noCodex: true }).action, "stay");
  assert.equal(planHere({ fit: "standard", decision: onlyCodex, model: M.codex.model, noCodex: true }).action, "wait");
  assert.equal(planLaunch({ fit: "astra", decision: onlyCodex, provider: "other", repo: REPO, noCodex: true }).action, "error");
  assert.equal(planHere({ fit: "astra", decision: onlyCodex, model: M.opus.model, noCodex: true }).action, "error");
  assert.equal(planHere({ fit: "hard", decision: all, model: "Not A Model" }).action, "error");
  assert.equal(planHere({ fit: "x", decision: all, model: M.opus.model }).action, "error");
  // Every state: a step never names a model outside the three, and a stay names none.
  for (const s of STATES) for (const fit of FITS) for (const model of FLAGSHIPS) {
    const p = planHere({ fit, decision: decisionOf(s), model });
    if (p.action === "stay") assert.equal(p.modelSelection, undefined);
    else assert.ok(FLAGSHIPS.includes(p.modelSelection.model) && p.modelSelection.model !== model);
  }
});

test("--claude-only: a job Gemini must not run never gets Gemini, from any intake, in any budget state", () => {
  for (const s of STATES) {
    for (const fit of ["standard", "hard"]) {
      for (const provider of ["claude", "other"]) {
        const p = planLaunch({ fit, decision: decisionOf(s), provider, repo: REPO, claudeOnly: true });
        const at = JSON.stringify({ s, fit, provider });
        assert.equal(p.action, s.claude ? "launch" : "wait", at);
        if (p.action === "launch") assert.deepEqual([p.modelSelection.provider, p.relay, p.startCheck], ["claudeAgent", null, false], at);
      }
      for (const model of FLAGSHIPS) {
        const p = planHere({ fit, decision: decisionOf(s), model, claudeOnly: true });
        const at = JSON.stringify({ s, fit, model });
        if (model === M.gemini.model || model === M.codex.model) assert.equal(p.action, s.claude ? "takeover" : "wait", at);
        else if (!s.claude) assert.equal(p.action, "wait", `${at}: a Claude chat with no Claude capacity does not go on`);
        if (p.modelSelection) assert.equal(p.modelSelection.provider, "claudeAgent", at);
      }
    }
  }
  assert.equal(planHere({ fit: "standard", decision: null, model: M.gemini.model, claudeOnly: true }).action, "wait", "unknown budget is never enough left");
  assert.equal(planHere({ fit: "standard", decision: null, model: M.codex.model, claudeOnly: true }).action, "wait", "unknown budget is never enough left on Codex");
  assert.equal(planHere({ fit: "standard", decision: null, model: M.opus.model, claudeOnly: true }).action, "stay");
  // Unknown budget: a launch names no model, so the new chat would keep the intake chat's own.
  const blind = planLaunch({ fit: "standard", decision: null, provider: "other", repo: REPO, claudeOnly: true });
  assert.deepEqual([blind.action, blind.modelSelection], ["wait", undefined], "a non-Claude intake never launches a Claude-only job blind");
  assert.equal(planLaunch({ fit: "standard", decision: null, provider: "claude", repo: REPO, claudeOnly: true }).action, "launch");
  assert.equal(planLaunch({ fit: "neon", decision: null, repo: REPO, claudeOnly: true }).action, "error");
  assert.equal(planLaunch({ fit: "astra", decision: null, repo: REPO, claudeOnly: true }).action, "error");
  assert.equal(planLaunch({ fit: "neon", decision: decisionOf(STATES[0]), repo: REPO, claudeOnly: true }).action, "error");
  assert.equal(planLaunch({ fit: "astra", decision: decisionOf(STATES[0]), repo: REPO, claudeOnly: true }).action, "error");
  assert.equal(planHere({ fit: "neon", decision: decisionOf(STATES[0]), model: M.opus.model, claudeOnly: true }).action, "error");
  assert.equal(planHere({ fit: "astra", decision: decisionOf(STATES[0]), model: M.opus.model, claudeOnly: true }).action, "error");
  // A Codex chat hands over to Claude/Gemini for standard/hard/neon, configures in-place to Astra on fit=astra, and stays on gpt-6.3-astra.
  for (const fit of ["standard", "hard", "neon"]) {
    const p = planHere({ fit, decision: decisionOf(STATES[0]), model: "gpt-6.1-sol" });
    assert.deepEqual([p.action, p.modelSelection.model], ["takeover", byFit(STATES[0])[fit].model], fit);
  }
  const upgradeAstra = planHere({ fit: "astra", decision: decisionOf(STATES[0]), model: "gpt-6.1-sol" });
  assert.deepEqual([upgradeAstra.action, upgradeAstra.modelSelection.model], ["configure", M.codex.model]);
  assert.equal(planHere({ fit: "astra", decision: decisionOf(STATES[0]), model: M.codex.model }).action, "stay");
  assert.equal(planHere({ fit: "standard", decision: decisionOf(STATES[0]), model: undefined }).action, "error", "a missing --model is an error, not a crash");
});

test("wait: every wait prints its next step, and wakes at the reset of a model that may run the job", () => {
  for (const s of STATES) {
    for (const fit of ["standard", "hard", "neon"]) {
      for (const provider of ["claude", "other"]) {
        const p = planLaunch({ fit, decision: decisionOf(s), provider, repo: REPO });
        if (p.action === "wait") assert.match(p.next, /snooze .* until/, JSON.stringify({ s, fit, provider }));
      }
    }
  }
  const drained = { byFit: {}, why: "test", wait: { until: NOW + 1, claudeUntil: NOW + DAY, geminiUntil: NOW + 1 }, claude: { wait: { until: NOW + DAY } } };
  assert.equal(planLaunch({ fit: "standard", decision: drained, provider: "other", repo: REPO }).until, NOW + 1, "any model may run it: the earlier reset");
  assert.equal(planLaunch({ fit: "standard", decision: drained, provider: "other", repo: REPO, claudeOnly: true }).until, NOW + DAY, "Claude only: Claude's reset");
  assert.equal(planLaunch({ fit: "standard", decision: drained, provider: "claude", repo: REPO }).until, NOW + DAY, "a Claude intake cannot reach Gemini");
  // Claude held for a banked reset: no reset time, so the next step is the owner's redeem question.
  const held = { byFit: {}, why: "test", redeem: { kind: "weekly" }, held: true, wait: null, claude: { wait: null } };
  const h = planLaunch({ fit: "standard", decision: held, provider: "claude", repo: REPO });
  assert.deepEqual([h.action, h.until], ["wait", null]);
  assert.match(h.next, /redeem question/);
  assert.match(planHere({ fit: "standard", decision: held, model: M.gemini.model, claudeOnly: true }).next, /redeem question/);
  assert.match(planLaunch({ fit: "standard", decision: { byFit: {}, claude: { wait: null } }, provider: "claude", repo: REPO }).next, /ask the owner/);
  assert.match(planLaunch({ fit: "standard", decision: null, provider: "other", repo: REPO, claudeOnly: true }).next, /needs a Claude chat/);
  assert.match(planHere({ fit: "standard", decision: null, model: M.gemini.model, claudeOnly: true }).next, /needs a Claude chat/);
});

const BRIEF = [
  "Repository: TOKYO-BEANS/example-shop",
  "Intake: dispatched from 3f2a9c1e-0000 (2026-12-10); do not re-dispatch",
  "Fit: standard -> Opus 5.5 high",
  "",
  "## Outcome",
  "The cart badge shows the item count on every page.",
  "",
  "## Owner's words",
  "> cart thing still wrong on phone, see pic",
  "",
  "## Ambition",
  "Do not just patch one mobile CSS rule; aim for a whole-class 10x ceiling where cart state syncs across every page and viewport automatically, proved via a measure-first browser harness and Explore-then-Extract spike.",
  "",
  "## Close",
  "Settle when merged and verified.",
].join("\n");

test("lintBrief: a full brief passes; each missing part is named", () => {
  assert.deepEqual(lintBrief(BRIEF), []);
  assert.deepEqual(lintBrief(BRIEF.replace(/\n/g, "\r\n")), []);
  assert.deepEqual(lintBrief(""), Object.keys(BRIEF_PARTS));
  assert.deepEqual(lintBrief(`intro\n${BRIEF}`), ["repository"]);
  assert.deepEqual(lintBrief(`${BRIEF}\nRepository: TOKYO-BEANS/other`), ["repository"]);
  assert.deepEqual(lintBrief(BRIEF.replace("TOKYO-BEANS/example-shop", "someone/example-shop")), ["repository"]);
  assert.deepEqual(lintBrief(BRIEF.replace("; do not re-dispatch", "")), ["intake"]);
  assert.deepEqual(lintBrief(BRIEF.replace("Fit: standard", "Fit: huge")), ["fit"]);
  assert.deepEqual(lintBrief(BRIEF.replace("The cart badge shows the item count on every page.", "")), ["outcome"]);
  assert.deepEqual(lintBrief(BRIEF.replace("> cart thing", "cart thing")), ["words"]);
  assert.deepEqual(lintBrief(BRIEF.replace("## Owner's words", "## Notes")), ["words"]);
  assert.deepEqual(lintBrief(BRIEF.replace("## Ambition", "## Extras")), ["ambition"]);
});

test("lintAmbition: catches missing, timid, placeholder, template, copied-outcome, and hype-only briefs while allowing breakthrough ceilings and narrow non-hard exemptions", () => {
  const withAmbition = (ambition, fitLine = "Fit: neon -> Gemini 4 Neon high") => [
    "Repository: TOKYO-BEANS/example-shop",
    "Intake: dispatched from 3f2a9c1e-0000 (2026-12-17); do not re-dispatch",
    fitLine,
    "",
    "## Outcome",
    "The cart badge shows the item count on every page.",
    "",
    "## Owner's words",
    "> cart thing still wrong on phone, see pic",
    "",
    "## Ambition",
    ambition,
  ].join("\n");

  // Breakthrough ceiling + feasibility/harness passes (including negated timid contrasts and inline code angle brackets).
  assert.deepEqual(lintAmbition(withAmbition("Aim for an unconstrained 100x impossible-looking ceiling for `<repo>` sync latency, proved with a first-principles feasibility spike and real-data benchmark.")), []);
  assert.deepEqual(lintBrief(withAmbition("Do not do the bare minimum; pursue a 10x structural rethink verified by a measure-first harness.")), []);
  assert.deepEqual(lintBrief(withAmbition("- Ceiling: zero-friction autonomous release pipeline.\n- Proof: replay eval harness and reality-check on all 7 stops.")), []);

  // Missing, placeholder, template, too short, copied outcome -> caught.
  assert.deepEqual(lintAmbition(""), ["missing"]);
  assert.ok(lintAmbition(withAmbition("None.")).includes("placeholder"));
  assert.ok(lintAmbition(withAmbition("TBD")).includes("placeholder"));
  assert.ok(lintAmbition(withAmbition("<aim, measure-first harness, explore-then-extract: ambitious-execution>")).includes("template"));
  assert.ok(lintAmbition(withAmbition("<unconstrained 10x/100x ceiling + spike>")).includes("template"));
  assert.ok(lintAmbition(withAmbition("Aim high and test it.")).includes("too-short"));
  assert.ok(lintAmbition(withAmbition("The cart badge shows the item count on every page.")).includes("copied-outcome"));

  // Timid framing (including cross-sentence false negation) -> caught.
  assert.ok(lintAmbition(withAmbition("Keep it minimal and just patch the cart badge CSS so we avoid touching anything else in the repo.")).includes("timid"));
  assert.ok(lintAmbition(withAmbition("Do not break production. Keep it minimal with a 10x benchmark later.")).includes("timid"));
  assert.ok(lintAmbition(withAmbition("Do the bare minimum to pass the benchmark and aim for a 10x ceiling someday.")).includes("timid"));

  // Blind hype (ceiling without proof/harness) and boring harness (proof without ceiling) -> caught.
  assert.deepEqual(lintAmbition(withAmbition("Make the entire storefront 100x faster and deliver an extraordinary crazy moonshot experience everywhere.")), ["no-proof"]);
  assert.deepEqual(lintAmbition(withAmbition("Run a local benchmark and verify all unit tests pass after applying the requested change to the badge.")), ["no-ceiling"]);

  // Narrow Trivial: / Record-only: exemptions work ONLY on non-hard/non-astra fits with a concrete reason.
  assert.deepEqual(lintAmbition(withAmbition("Trivial: single-line typo fix in README wording with no systemic failure class.")), []);
  assert.deepEqual(lintAmbition(withAmbition("Record-only: owner chose Not now on Inbox picker; commits decision entry only.", "Fit: standard -> Opus 5.5 high")), []);
  assert.ok(lintAmbition(withAmbition("Trivial: small fix")).includes("too-short"));
  assert.ok(lintAmbition(withAmbition("Trivial: keep it minimal and just patch it without thinking.")).includes("timid"));
  assert.ok(lintAmbition(withAmbition("Trivial: single-line fix in core architecture decision code.", "Fit: hard -> Fable 5.2 high")).includes("trivial-on-hard"));
  assert.ok(lintAmbition(withAmbition("Record-only: architectural refactor entry only with no spike.", "Fit: astra -> GPT-6.3 Astra high")).includes("trivial-on-hard"));

  // Inbox templates & Claude intake hook note carry the breakthrough Ambition standard.
  assert.match(INBOX_TEXT, /## Ambition/);
  assert.match(INBOX_TEXT, /10x\/100x/);
  assert.match(INTAKE_NOTE, /## Ambition/);
  assert.match(INTAKE_NOTE, /10x\/100x/);
});

test("isIntakeDir: the scratch space and a marked folder, never a folder below or beside them", POSIX, () => {
  const home = "/home/x";
  const marked = new Set(["/home/x/work/inbox/.cookbook-intake"]);
  const io = { home, exists: (p) => marked.has(p) };
  assert.equal(isIntakeDir("/home/x/.t3/scratch", io), true);
  assert.equal(isIntakeDir("/home/x/.t3/scratch/2026-12-10-a", io), true);
  assert.equal(isIntakeDir("/home/x/.t3/scratchy", io), false);
  assert.equal(isIntakeDir("/home/x/.t3/worktrees/repo/a", io), false);
  assert.equal(isIntakeDir("/home/x/work/inbox", io), true);
  assert.equal(isIntakeDir("/home/x/work/inbox/", io), true);
  // A marker a repository committed marks nothing: a checkout is a project, never the Inbox.
  const repoIo = { home: "/home/x", exists: (p) => p === "/home/x/src/app/.cookbook-intake" || p === "/home/x/src/app/.git" || p === "/home/x/src/mono/sub/.cookbook-intake" || p === "/home/x/src/mono/.git" };
  assert.equal(isIntakeDir("/home/x/src/app", repoIo), false);
  assert.equal(isIntakeDir("/home/x/src/mono/sub", repoIo), false);
  assert.equal(isIntakeDir("/home/x/work/inbox/sub", io), false);
  assert.equal(isIntakeDir("/home/x/work/shop", io), false);
  assert.equal(isIntakeDir("relative/path", io), false);
  assert.equal(isIntakeDir(undefined, io), false);
});

test("listAttachments: one chat's files, shaped for the upload call, with the limits kept", POSIX, () => {
  const sizes = { "abc12345-1111.png": 100, "abc12345-2222.pdf": 200, "abc12345-3333.bin": 0, "mcp-launch-9f-4444.jpg": 5, "other-5555.png": 9 };
  const io = { dir: "/a", read: () => Object.keys(sizes), stat: (p) => ({ size: sizes[p.slice(3)] }) };
  const mine = listAttachments({ ...io, thread: "abc12345" });
  assert.deepEqual(mine.files.map((f) => [f.path, f.upload]), [
    ["/a/abc12345-1111.png", { type: "image", name: "1111.png", mimeType: "image/png", sizeBytes: 100 }],
    ["/a/abc12345-2222.pdf", { type: "file", name: "2222.pdf", mimeType: "application/pdf", sizeBytes: 200 }],
  ]);
  assert.deepEqual(mine.skipped.map((f) => f.upload.name), ["3333.bin"]);
  assert.deepEqual(listAttachments({ ...io, thread: "mcp:launch:9f" }).files.map((f) => f.upload.name), ["4444.jpg"]);
  assert.match(listAttachments({ ...io, thread: "" }).error, /no chat id/);
  assert.match(listAttachments({ dir: "/a", thread: "abc12345", read: () => { throw new Error("gone"); } }).error, /cannot be read/);
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`abc12345-${i}.png`, 1]));
  const big = listAttachments({ dir: "/a", thread: "abc12345", read: () => Object.keys(many), stat: () => ({ size: 1 }) });
  assert.deepEqual([big.files.length, big.skipped.length], [ATTACH_LIMITS.count, 2]);
  assert.equal(listAttachments({ dir: "/a", thread: "abc12345", read: () => ["abc12345-x.png"], stat: () => ({ size: ATTACH_LIMITS.image + 1 }) }).skipped.length, 1);
  // A file gone since the folder was read, or not a file at all, is skipped, never a crash.
  const gone = listAttachments({ dir: "/a", thread: "abc12345", read: () => ["abc12345-x.png", "abc12345-y.png"], stat: (p) => { if (p.endsWith("x.png")) throw new Error("ENOENT"); return { size: 5, isFile: () => false }; } });
  assert.deepEqual([gone.files.length, gone.skipped.map((f) => f.why), gone.error], [0, ["cannot be read as a file: name it in the brief", "cannot be read as a file: name it in the brief"], null]);
});

test("setup: marks the folder and writes the same words for the three agents; refuses a checkout", (t) => {
  const folder = join(tmp(t, "intake-test-"), "inbox");
  const done = setup(folder);
  assert.deepEqual(done, { ok: true, folder, written: [MARKER, ...INBOX_FILES] });
  for (const name of INBOX_FILES) assert.equal(readFileSync(join(folder, name), "utf8"), INBOX_TEXT);
  assert.equal(isIntakeDir(folder), true);
  assert.match(INBOX_TEXT, /recipes\/intake\.md/);
  assert.equal(setup(folder).ok, true, "a second run over its own files is fine");
  writeFileSync(join(folder, "CLAUDE.md"), "older words of setup\n");
  assert.deepEqual([setup(folder).ok, readFileSync(join(folder, "CLAUDE.md"), "utf8")], [true, INBOX_TEXT], "a folder it marked is brought up to date");
  // Never over another file's words, and never anywhere inside a checkout.
  const home = tmp(t, "intake-home-");
  writeFileSync(join(home, "CLAUDE.md"), "# my global rules\n");
  assert.deepEqual([setup(home).ok, readFileSync(join(home, "CLAUDE.md"), "utf8"), isIntakeDir(home)], [false, "# my global rules\n", false]);
  // A folder of projects (no instruction file of its own) is refused too: its CLAUDE.md would reach every project below.
  const work = tmp(t, "intake-work-");
  mkdirSync(join(work, "shop"));
  assert.deepEqual([setup(work).ok, existsSync(join(work, "CLAUDE.md"))], [false, false]);
  const empty = tmp(t, "intake-empty-");
  assert.equal(setup(empty).ok, true, "an empty folder is fine");
  const file = join(tmp(t, "intake-file-"), "notes.txt");
  writeFileSync(file, "x");
  assert.match(setup(file).why, /not a folder/, "a file is refused, never a crash");
  const repo = tmp(t, "intake-repo-");
  mkdirSync(join(repo, ".git"));
  assert.match(setup(join(repo, "docs", "inbox")).why, /git checkout/);
  // A symbolic link into a checkout does not hide it.
  const link = join(tmp(t, "intake-link-"), "into-repo");
  symlinkSync(repo, link, "junction"); // a junction on Windows needs no privilege; the type is ignored elsewhere
  assert.match(setup(join(link, "inbox")).why, /git checkout/);
  assert.equal(existsSync(join(repo, "inbox")), false);
  mkdirSync(join(folder, ".git"));
  assert.equal(setup(folder).ok, false);
  assert.equal(setup("relative").ok, false);
});

test("the command line: plan, lint, attachments and a wrong call", async () => {
  const usage = async () => ({ usage: { week: { used: 6, resetsAt: NOW + 6 * DAY }, fable: { used: 8, usedOfWeek: 4, allowanceOfWeek: 50 }, session: null, grants: [], resetsRead: true, credits: false }, gemini: null, models: M });
  const plan = await run({ argv: ["plan", "--fit", "hard", "--repo", REPO, "--provider", "claude"], now: NOW, usage });
  assert.equal(plan.code, 0);
  assert.equal(JSON.parse(plan.out).modelSelection.model, M.fable.model);
  const here = await run({ argv: ["plan", "--fit", "standard", "--here", "--model", M.opus.model], now: NOW, usage });
  assert.deepEqual([here.code, JSON.parse(here.out).action], [0, "stay"]);
  const unknown = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "claude"], now: NOW, usage: async () => ({ error: "none" }) });
  assert.deepEqual([unknown.code, JSON.parse(unknown.out).modelSelection], [0, null]);
  const thrown = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "claude"], now: NOW, usage: () => { throw new Error("x"); } });
  assert.equal(JSON.parse(thrown.out).modelSelection, null);
  assert.equal((await run({ argv: ["plan", "--fit", "nope", "--repo", REPO, "--provider", "claude"], now: NOW, usage })).code, 1);
  const only = await run({ argv: ["plan", "--fit", "standard", "--here", "--model", M.gemini.model, "--claude-only"], now: NOW, usage });
  assert.deepEqual([only.code, JSON.parse(only.out).action, JSON.parse(only.out).modelSelection.model], [0, "takeover", M.opus.model]);
  const noModel = await run({ argv: ["plan", "--fit", "standard", "--here"], now: NOW, usage });
  assert.deepEqual([noModel.code, JSON.parse(noModel.out).action], [1, "error"]);
  const noProvider = await run({ argv: ["plan", "--fit", "standard", "--repo", REPO, "--claude-only"], now: NOW, usage });
  assert.deepEqual([noProvider.code, JSON.parse(noProvider.out).action], [1, "error"], "--claude-only says which model runs the intake chat");
  assert.equal(JSON.parse((await run({ argv: ["plan", "--fit", "standard", "--repo", REPO, "--claude-only", "--provider", "claude"], now: NOW, usage })).out).action, "launch");
  const guessed = await run({ argv: ["plan", "--fit", "standard", "--repo", REPO], now: NOW, usage });
  assert.deepEqual([guessed.code, JSON.parse(guessed.out).action], [1, "error"], "the launch plan never guesses the intake chat's provider");
  assert.deepEqual(JSON.parse((await run({ argv: ["lint"], stdin: () => BRIEF })).out), { ok: true, missing: [] });
  assert.deepEqual(JSON.parse((await run({ argv: ["lint", "--explain"], stdin: () => BRIEF })).out), { ok: true, missing: [], ambition: [] });
  const lint = await run({ argv: ["lint"], stdin: () => "hello" });
  assert.deepEqual([lint.code, JSON.parse(lint.out).missing.length], [1, Object.keys(BRIEF_PARTS).length]);
  const timidExplain = await run({ argv: ["lint", "--explain"], stdin: () => BRIEF.replace(/Do not just patch[\s\S]*spike\./, "Keep it minimal and just patch the symptom.") });
  assert.equal(timidExplain.code, 1);
  assert.ok(JSON.parse(timidExplain.out).ambition.includes("timid"));
  assert.equal((await run({ argv: ["attachments"], env: {}, home: "/nowhere" })).code, 1);
  assert.equal((await run({ argv: ["what"] })).code, 1);
});

const prompt = (over = {}) => ({ hook_event_name: "UserPromptSubmit", session_id: "s1", cwd: "/w/shop", prompt: "fix the cart", ...over });
const T3 = { T3CODE_THREAD_ID: "3f2a9c1e-0000" };

test("hook, first message: the Inbox is told to dispatch, an owner's project chat the fast path, a dispatched chat nothing", () => {
  const said = (r) => r.output?.hookSpecificOutput.additionalContext;
  assert.equal(said(decidePrompt({ input: prompt(), env: T3, now: NOW, intakeDir: true })), INTAKE_NOTE);
  // The note's plan command runs as written: the launch plan requires --provider.
  assert.match(INTAKE_NOTE, /plan --fit <fit> --repo TOKYO-BEANS\/<name> --provider claude`/);
  // The Inbox dispatches whoever wrote to it; a project chat another chat started was dispatched already.
  const agent = prompt({ prompt: "[T3 Code: the agent in T3 thread \"x\" sent this message, not the user.]\n\nRepository: TOKYO-BEANS/example-shop" });
  assert.equal(said(decidePrompt({ input: agent, env: T3, now: NOW, intakeDir: true })), INTAKE_NOTE);
  assert.equal(said(decidePrompt({ input: agent, env: T3, now: NOW })), undefined);
  assert.equal(said(decidePrompt({ input: prompt({ prompt: BRIEF }), env: T3, now: NOW })), undefined, "a dispatched brief without the T3 header is still dispatched");
  for (const id of ["mcp:fc44d96c-4090-41da-9dc9-13f7a2532153", "mcp:launch:8b2368"]) {
    assert.equal(said(decidePrompt({ input: prompt(), env: { T3CODE_THREAD_ID: id }, now: NOW })), undefined, `a chat another chat launched, whatever its message: ${id}`);
    assert.equal(said(decidePrompt({ input: prompt(), env: { T3CODE_THREAD_ID: id }, now: NOW, intakeDir: true })), INTAKE_NOTE, "the Inbox dispatches whoever started it");
  }
  assert.equal(said(decidePrompt({ input: prompt(), env: T3, now: NOW })), FAST_NOTE);
  assert.equal(said(decidePrompt({ input: prompt(), env: {}, now: NOW })), undefined, "outside T3 Code nothing can be launched");
  assert.equal(said(decidePrompt({ input: prompt(), env: T3, now: NOW, state: { at: NOW - 1 }, intakeDir: true })), undefined, "once per session");
  assert.equal(said(decidePrompt({ input: prompt({ agent_id: "a" }), env: T3, now: NOW, intakeDir: true })), undefined);
  assert.equal(said(decidePrompt({ input: prompt(), env: { T3CODE_THREAD_ID: "thread:delegated-task:1" }, now: NOW, intakeDir: true })), undefined);
  assert.deepEqual(decidePrompt({ input: prompt(), env: {}, now: NOW }).state, { at: NOW }, "a silent first message still counts as the first");
  // Each note names a page that exists.
  assert.match(INTAKE_NOTE, /recipes\/intake\.md/);
  assert.match(FAST_NOTE, /recipes\/intake-fast-path\.md/);
  for (const page of ["intake.md", "intake-fast-path.md", "intake-setup.md"]) assert.ok(existsSync(new URL(`../plugins/cookbook/skills/cookbook/recipes/${page}`, import.meta.url)), page);
});

const launch = (message, over = {}) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd: "/w/inbox", tool_name: "mcp__t3-code__t3_thread_launch", tool_input: { title: "t", message, ...over } });

test("hook, launch from the Inbox: a brief without its parts is denied by name; elsewhere nothing is checked", () => {
  assert.equal(decideLaunch({ input: launch(BRIEF), env: T3, intakeDir: true }), null);
  const denied = decideLaunch({ input: launch("please fix the cart"), env: T3, intakeDir: true });
  assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
  for (const part of Object.values(BRIEF_PARTS)) assert.ok(denied.hookSpecificOutput.permissionDecisionReason.includes(part));
  assert.ok(!denied.hookSpecificOutput.permissionDecisionReason.includes("please fix"), "the brief's words are never repeated");
  const one = decideLaunch({ input: launch(BRIEF.replace("> cart thing", "cart thing")), env: T3, intakeDir: true });
  assert.ok(one.hookSpecificOutput.permissionDecisionReason.includes(BRIEF_PARTS.words));
  assert.ok(!one.hookSpecificOutput.permissionDecisionReason.includes(BRIEF_PARTS.outcome));
  assert.equal(decideLaunch({ input: launch("please fix the cart"), env: T3, intakeDir: false }), null);
  assert.equal(decideLaunch({ input: launch(undefined), env: T3, intakeDir: true }), null, "an idle chat has no brief");
  // A subagent or a delegate launching from the Inbox gets the same check.
  assert.equal(decideLaunch({ input: { ...launch("x"), agent_id: "a" }, env: T3, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(decideLaunch({ input: launch("x"), env: { T3CODE_THREAD_ID: "thread:delegated-task:1" }, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(decideLaunch({ input: { ...launch("x"), tool_name: "mcp__t3-code__t3_thread_send" }, env: T3, intakeDir: true }), null);
  const batch = { hook_event_name: "PreToolUse", session_id: "s1", tool_name: "mcp__t3-code__create_threads", tool_input: { threads: [{ prompt: BRIEF }, { prompt: "second job" }] } };
  assert.equal(decideLaunch({ input: batch, env: T3, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(decideLaunch({ input: { ...batch, tool_input: { threads: [{ prompt: BRIEF }] } }, env: T3, intakeDir: true }), null);

  // Strict tool-name switching: spurious threads:[] on t3_thread_launch cannot bypass message linting,
  // and empty/non-array threads on create_threads are denied.
  assert.equal(decideLaunch({ input: launch("bad brief", { threads: [] }), env: T3, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(decideLaunch({ input: { ...batch, tool_input: { threads: [] } }, env: T3, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(decideLaunch({ input: { ...batch, tool_input: { threads: "not-an-array" } }, env: T3, intakeDir: true }).hookSpecificOutput.permissionDecision, "deny");

  // lintBrief requires exact "Repository: " separator (matching codex-start-gate-lib.mjs).
  assert.ok(lintBrief(BRIEF.replace("Repository: ", "Repository:\t")).includes("repository"));
  assert.ok(lintBrief(BRIEF.replace("Repository: ", "Repository:X")).includes("repository"));
});

test("intake plan preserves fresh Gemini quota and resolved flagship slug when Claude usage is absent", async () => {
  const customGemini = { providerInstanceId: "antigravity", model: "gemini-5-neon", label: "Gemini 5 Neon high", options: { thought_level: "high" } };
  const models = { ...M, gemini: customGemini };
  const resetAt = NOW + 2 * 3_600_000;

  // Drained Gemini + missing Claude usage -> non-Claude intake waits until Gemini reset instead of launching into drained quota.
  const drainedUsage = async () => ({
    error: "no Claude sign-in found",
    gemini: { at: NOW - 60_000, usage: { session: { used: 100, resetsAt: resetAt }, week: { used: 40, resetsAt: NOW + 5 * DAY } } },
    models,
  });
  const waitRes = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "other"], now: NOW, usage: drainedUsage });
  assert.equal(waitRes.code, 1);
  const waitPlan = JSON.parse(waitRes.out);
  assert.equal(waitPlan.action, "wait");
  assert.equal(waitPlan.until, resetAt);

  // Fresh available Gemini + missing Claude usage -> non-Claude intake launches with resolved newest-flagship Gemini slug + startCheck.
  const availUsage = async () => ({
    error: "no Claude sign-in found",
    gemini: { at: NOW - 60_000, usage: { session: { used: 10, resetsAt: resetAt }, week: { used: 15, resetsAt: NOW + 5 * DAY } } },
    models,
  });
  const okRes = await run({ argv: ["plan", "--fit", "neon", "--repo", REPO, "--provider", "other"], now: NOW, usage: availUsage });
  assert.equal(okRes.code, 0);
  const okPlan = JSON.parse(okRes.out);
  assert.equal(okPlan.action, "launch");
  assert.equal(okPlan.modelSelection.model, "gemini-5-neon");
  assert.equal(okPlan.startCheck, true);

  // Claude intake with unknown Claude usage stays unchanged (keeps its own model).
  const claudeRes = await run({ argv: ["plan", "--fit", "standard", "--repo", REPO, "--provider", "claude"], now: NOW, usage: drainedUsage });
  assert.equal(claudeRes.code, 0);
  assert.equal(JSON.parse(claudeRes.out).modelSelection, null);

  // One drained peer + one incomplete peer (available: null) with unknown Claude -> wait (never blind launch on drained model).
  const mixedPeers = planLaunch({
    fit: "neon",
    decision: null,
    gemini: { available: false, drained: true, wait: { until: resetAt }, why: "Gemini spent" },
    codex: { available: null, drained: null, wait: null, why: "Codex usage incomplete" },
    provider: "other",
    repo: REPO,
  });
  assert.equal(mixedPeers.action, "wait");
  assert.equal(mixedPeers.until, resetAt);
});

test("hook, one call: the state is kept per session, and an error of its own stops nothing", () => {
  const states = new Map();
  const io = { readState: (s) => states.get(s) ?? {}, writeState: (s, v) => states.set(s, v), isIntakeDir: (cwd) => cwd === "/w/inbox" };
  const first = hook({ input: prompt({ cwd: "/w/inbox" }), env: T3, now: NOW, io });
  assert.equal(first.hookSpecificOutput.additionalContext, INTAKE_NOTE);
  assert.equal(hook({ input: prompt({ cwd: "/w/inbox" }), env: T3, now: NOW + 1, io }), null);
  assert.equal(hook({ input: prompt({ session_id: "s2" }), env: T3, now: NOW, io }).hookSpecificOutput.additionalContext, FAST_NOTE);
  assert.equal(hook({ input: prompt({ session_id: "../x" }), env: T3, now: NOW, io }).hookSpecificOutput.additionalContext, FAST_NOTE, "an id of any form is heard");
  assert.equal(hook({ input: prompt({ session_id: "" }), env: T3, now: NOW, io }), null);
  assert.equal(hook({ input: launch("nope"), env: T3, now: NOW, io }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(hook({ input: launch("nope", {}), env: { ...T3, CLAUDE_PROJECT_DIR: "/w/shop" }, now: NOW, io }), null, "the chat's project folder decides, not a later cd");
  assert.equal(hook({ input: prompt({ session_id: "s3" }), env: T3, now: NOW, io: { readState: () => { throw new Error("x"); } } }), null);
  assert.equal(hook({ input: { hook_event_name: "Stop", session_id: "s1" }, env: T3, now: NOW, io }), null);
  // The brief check needs no session id: a missing or odd one never lets a bare brief through.
  for (const session_id of [undefined, "../x", "x".repeat(81)]) {
    assert.equal(hook({ input: { ...launch("nope"), session_id }, env: T3, now: NOW, io }).hookSpecificOutput.permissionDecision, "deny", String(session_id));
  }
  // A record that cannot be written does not swallow the note.
  const unwritable = { ...io, readState: () => ({}), writeState: () => { throw new Error("gone"); } };
  assert.equal(hook({ input: prompt({ cwd: "/w/inbox", session_id: "s4" }), env: T3, now: NOW, io: unwritable }).hookSpecificOutput.additionalContext, INTAKE_NOTE);
});

test("hook file: in a marked folder it prints the Inbox note once, then nothing; a broken call is silent", (t) => {
  const home = tmp(t, "intake-hook-");
  const inbox = join(home, "inbox");
  setup(inbox);
  const file = fileURLToPath(new URL("../plugins/cookbook/hooks/intake.mjs", import.meta.url));
  const call = (input) => spawnSync(process.execPath, [file], { input: typeof input === "string" ? input : JSON.stringify(input), env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, T3CODE_THREAD_ID: "3f2a9c1e-0000" }, encoding: "utf8" });
  const first = call(prompt({ session_id: "live1", cwd: inbox }));
  assert.equal(first.status, 0);
  assert.equal(JSON.parse(first.stdout).hookSpecificOutput.additionalContext, INTAKE_NOTE);
  const sessions = join(home, ".local", "share", "claude-cookbook", "intake", "sessions");
  assert.deepEqual(readdirSync(sessions).map((n) => /^[0-9a-f]{40}\.json$/.test(n)), [true], "one record, named by a hash");
  assert.deepEqual([call(prompt({ session_id: "live1", cwd: inbox })).stdout, call("not json").stdout, call("not json").status], ["", "", 0]);
  const denied = call({ ...launch("do the thing"), session_id: "live1", cwd: inbox });
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, "deny");
  writeFileSync(join(inbox, "brief.txt"), BRIEF);
  assert.equal(call({ ...launch(BRIEF), session_id: "live1", cwd: inbox }).stdout, "");
});

test("hooks.json runs the intake hook at a message and before a chat is started", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../plugins/cookbook/hooks/hooks.json", import.meta.url), "utf8"));
  const runs = (entries) => entries.filter((e) => e.hooks.some((h) => h.command.endsWith('/hooks/intake.mjs"')));
  assert.equal(runs(hooks.UserPromptSubmit).length, 1);
  const pre = runs(hooks.PreToolUse);
  assert.equal(pre.length, 1);
  for (const tool of ["mcp__t3-code__t3_thread_launch", "mcp__t3-code__create_threads"]) assert.match(tool, new RegExp(`^(${pre[0].matcher})$`));
});

test("the Inbox note says to catch up newest first and runs the three launch gates up front (17 Dec 2026)", () => {
  assert.match(INTAKE_NOTE, /Catch up newest first before reading any doc: `node "[^"]+recent-state\.mjs" --repo <name>`/);
  assert.match(INTAKE_NOTE, /--all --since <when>/);
  const gates = INTAKE_NOTE.slice(INTAKE_NOTE.indexOf("Three checks gate the launch"));
  const order = [/board\.mjs" look/, /t3_thread_list` with allProjects, settled false, includeSubagents false/, /intake\.mjs" lint/].map((r) => gates.search(r));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], `gate order ${order}`);
});
