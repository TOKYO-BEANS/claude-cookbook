// Seeded fast-check property-based invariant suite for pure decision, gate, parser,
// redaction, and framing modules (recipes/property-tests.md).
// Every property uses a fixed seed for deterministic CI reproduction and tracks explicit
// branch-coverage counters so vacuous/dead-branch properties fail loudly.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  DEFAULT_MODELS,
  codexStatus,
  decide as decideBudget,
  geminiStatus,
  parseAntigravity,
  parseCodex,
  parseT3,
} from "../plugins/cookbook/skills/cookbook/scripts/model-budget.mjs";
import { decide as decideStartGate } from "../plugins/cookbook/hooks/codex-start-gate-lib.mjs";
import {
  WAKE_FALLBACK_MS,
  computeWake,
  interpretBudget,
  parseWakeTimestampMs,
  selectTeammate,
} from "../plugins/cookbook/skills/cookbook/scripts/work-queue.mjs";
import { lintAmbition, lintBrief, planHere, planLaunch } from "../plugins/cookbook/skills/cookbook/scripts/intake.mjs";
import {
  WINDOW_MS,
  candidates,
  parseLedger,
  repoLabel,
} from "../plugins/cookbook/hooks/owner-answers-lib.mjs";
import { compareVersions } from "../plugins/cookbook/skills/stack-updates/scripts/lib/compare.mjs";
import { REASONS as APPLY_REASONS, decide as decideApply, levelOf } from "../plugins/cookbook/skills/stack-updates/scripts/lib/apply.mjs";
import { matchGlob } from "../plugins/cookbook/skills/cookbook/scripts/build-budget.mjs";
import { quoteEnvValue, scrubEnvBuffer } from "../plugins/cookbook/skills/cookbook/scripts/secure-env.mjs";
import {
  MASK,
  NOT_STARTED,
  SPINE_VET_CONTAINER_USER,
  SPINE_VET_IMAGE,
  SPINE_VET_PROBE_SCRIPT,
  buildSanitizedSpineEnv,
  buildSpineVetArgs,
  masker,
  parseVetProbeCommand,
  validateSpineVetReport,
} from "../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs";
import { mergeRanges, pickLines, redactLine } from "../plugins/cookbook/skills/cookbook/scripts/pre-read.mjs";
import { maskText } from "../plugins/cookbook/skills/cookbook/scripts/agentshield/sanitize.mjs";
import {
  classifyThreadScope,
  detectUsageLimitFailure,
  emptyState,
  isAllowedFlagshipTarget,
  pickFailoverTarget,
  planFailovers,
  planTick,
} from "../plugins/cookbook/skills/cookbook/scripts/limited-failover/core.mjs";

const BANNED_MODEL_RE = /\b(?:haiku|sonnet|flash|lite|carbon|hydrogen|sol|terra|luna|mini|nano)\b/i;
const HOUR = 3_600_000;
const BASE_NOW = Date.parse("2026-12-14T12:00:00Z");

describe("fast-check property invariants", () => {
  test("1. model-budget: totality, expired-session handling, Fable guardrail, and safe parsers", () => {
    const cov = { opus: 0, fable: 0, gemini: 0, codex: 0, wait: 0, expiredSession: 0, fableBlocked: 0 };

    const usageArb = fc.record({
      weekUsed: fc.integer({ min: 0, max: 105 }),
      weekHoursLeft: fc.integer({ min: 1, max: 168 }),
      fableUsed: fc.integer({ min: 0, max: 105 }),
      fableOfWeek: fc.integer({ min: 0, max: 80 }),
      sessionUsed: fc.option(fc.integer({ min: 0, max: 105 }), { nil: null }),
      sessionDeltaMinutes: fc.integer({ min: -120, max: 300 }),
      gemWeekUsed: fc.option(fc.integer({ min: 0, max: 105 }), { nil: null }),
      gemSessUsed: fc.option(fc.integer({ min: 0, max: 105 }), { nil: null }),
      cdxWeekUsed: fc.option(fc.integer({ min: 0, max: 105 }), { nil: null }),
      cdxSessUsed: fc.option(fc.integer({ min: 0, max: 105 }), { nil: null }),
      fit: fc.constantFrom("standard", "hard", "neon", "astra"),
    });

    fc.assert(
      fc.property(usageArb, (x) => {
        const u = {
          week: { used: x.weekUsed, resetsAt: BASE_NOW + x.weekHoursLeft * HOUR },
          fable: { used: x.fableUsed, usedOfWeek: x.fableOfWeek, allowanceOfWeek: 50 },
          session: x.sessionUsed === null
            ? null
            : { used: x.sessionUsed, resetsAt: BASE_NOW + x.sessionDeltaMinutes * 60_000 },
          grants: [],
          resetsRead: true,
          credits: false,
        };
        const gem = x.gemWeekUsed === null && x.gemSessUsed === null
          ? null
          : {
              week: x.gemWeekUsed === null ? null : { used: x.gemWeekUsed, resetsAt: BASE_NOW + 48 * HOUR },
              session: x.gemSessUsed === null ? null : { used: x.gemSessUsed, resetsAt: BASE_NOW + 4 * HOUR },
            };
        const cdx = x.cdxWeekUsed === null && x.cdxSessUsed === null
          ? null
          : {
              week: x.cdxWeekUsed === null ? null : { used: x.cdxWeekUsed, resetsAt: BASE_NOW + 36 * HOUR },
              session: x.cdxSessUsed === null ? null : { used: x.cdxSessUsed, resetsAt: BASE_NOW + 3 * HOUR },
            };

        const d = decideBudget(u, BASE_NOW, { gemini: gem, codex: cdx, models: DEFAULT_MODELS, fit: x.fit });
        assert.ok(["opus", "fable", "gemini", "codex", "wait"].includes(d.model), `unexpected model: ${d.model}`);
        cov[d.model] += 1;

        // Never recommend a banned non-flagship model slug.
        for (const t of [d.target, d.claude?.target, d.fable?.target, d.gemini?.target, d.codex?.target]) {
          if (t?.model) assert.doesNotMatch(t.model, BANNED_MODEL_RE);
        }

        // Expired 5h session (resetsAt <= now) must never cause session-spent hold when week has room.
        if (x.sessionUsed !== null && x.sessionUsed >= 100 && x.sessionDeltaMinutes <= 0 && x.weekUsed < 95) {
          cov.expiredSession += 1;
          assert.equal(d.claude.available, true, "expired 5h session must not block Claude");
        }

        // When Fable guardrail marks fable unavailable, decide() must never select fable.
        if (d.fable && d.fable.available === false) {
          cov.fableBlocked += 1;
          assert.notEqual(d.model, "fable");
        }

        // Neon-first Codex/Astra failover invariant (owner 17 Dec 2026):
        // when fit=astra and Codex is unavailable while Gemini has fresh capacity, decide() MUST pick Gemini first.
        if (x.fit === "astra" && d.codex.available !== true && d.gemini.available === true) {
          assert.equal(d.model, "gemini", "astra failover must prefer Gemini flagship high before Claude");
          assert.equal(d.byFit.astra?.providerInstanceId, "antigravity");
        }

        // geminiStatus & codexStatus totality.
        const gs = geminiStatus(gem, BASE_NOW, DEFAULT_MODELS);
        assert.ok(gs.available === null || typeof gs.available === "boolean");
        assert.ok(gs.drained === null || typeof gs.drained === "boolean");
        const cs = codexStatus(cdx, BASE_NOW, DEFAULT_MODELS);
        assert.ok(cs.available === null || typeof cs.available === "boolean");
        assert.ok(cs.drained === null || typeof cs.drained === "boolean");
      }),
      { seed: 2026121401, numRuns: 500 },
    );

    // parseT3, parseAntigravity, and parseCodex never throw on arbitrary JSON or strings.
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.jsonValue()), (raw) => {
        const t3 = parseT3(raw, BASE_NOW);
        const ag = parseAntigravity(raw, BASE_NOW);
        const cx = parseCodex(raw, BASE_NOW);
        assert.ok(t3 === null || typeof t3 === "object");
        assert.ok(ag === null || typeof ag === "object");
        assert.ok(cx === null || typeof cx === "object");
      }),
      { seed: 2026121402, numRuns: 300 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `model-budget property branch "${branch}" had 0 hits`);
    }
  });

  test("2. codex-start-gate-lib: fail-closed non-Claude launches and zero input reflection", () => {
    const cov = { claudePass: 0, nonClaudeDenied: 0, nonClaudeAllowed: 0 };

    const launchArb = fc.record({
      provider: fc.constantFrom("claudeAgent", "antigravity", "codex", "cursor", "opencode"),
      repo: fc.constantFrom("TOKYO-BEANS/claude-cookbook", "TOKYO-BEANS/other-repo", "third-party/untrusted", ""),
      sentinel: fc.string({ minLength: 8, maxLength: 24 }).filter((s) => /^[a-z0-9_]+$/.test(s)),
      checkOk: fc.boolean(),
      hasWorktree: fc.boolean(),
    });

    fc.assert(
      fc.property(launchArb, (x) => {
        const brief = x.repo
          ? `Repository: ${x.repo}\nSentinel: ${x.sentinel}\nTask: inspect`
          : `Sentinel: ${x.sentinel}\nTask: inspect`;
        const input = {
          tool_name: "mcp__t3-code__t3_thread_launch",
          tool_input: {
            title: `t-${x.sentinel}`,
            message: brief,
            modelSelection: { provider: x.provider, model: x.provider === "claudeAgent" ? "claude-opus-5-5" : "gemini-4-neon" },
            ...(x.hasWorktree ? { workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true } } : {}),
          },
        };
        let checked = false;
        const res = decideStartGate({
          input,
          env: { CLAUDE_PROJECT_DIR: "/home/agent/work/repo" },
          isRoot: () => true,
          check: () => {
            checked = true;
            return x.checkOk ? { start: true, cookbook: "same" } : { start: false, why: "differs" };
          },
        });

        if (x.provider === "claudeAgent") {
          cov.claudePass += 1;
          assert.equal(res, null);
        } else if (res === null) {
          cov.nonClaudeAllowed += 1;
          // Non-Claude launch may pass ONLY when it's a TOKYO-BEANS repo AND either worktree-isolated or checkStart passed.
          assert.ok(x.repo.startsWith("TOKYO-BEANS/"), "non-TOKYO-BEANS non-Claude launch must never pass");
          assert.ok(x.hasWorktree || (checked && x.checkOk), "non-Claude launch without worktree must pass checkStart");
        } else {
          cov.nonClaudeDenied += 1;
          const reason = res.hookSpecificOutput?.permissionDecisionReason ?? "";
          assert.equal(res.hookSpecificOutput?.permissionDecision, "deny");
          // Untrusted sentinel text from brief/title must never be reflected in denial reasons.
          assert.ok(!reason.includes(x.sentinel), `denial leaked untrusted sentinel "${x.sentinel}"`);
        }
      }),
      { seed: 2026121403, numRuns: 400 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `codex-start-gate property branch "${branch}" had 0 hits`);
    }
  });

  test("3. work-queue: teammate routing invariants, bounded wakes, and strict timestamp round-trip", () => {
    const cov = { neon: 0, codex: 0, claude: 0, wait: 0, heldFallback: 0, wakeOk: 0, wakeInvalid: 0 };

    const routeArb = fc.record({
      repo: fc.constantFrom("TOKYO-BEANS/claude-cookbook", "TOKYO-BEANS/app-demo", "external/repo"),
      pref: fc.constantFrom("auto", "claude", "gemini", "codex"),
      claudeAvail: fc.boolean(),
      gemAvail: fc.boolean(),
      gemDrained: fc.boolean(),
      cdxAvail: fc.boolean(),
      cdxDrained: fc.boolean(),
      held: fc.boolean(),
    });

    fc.assert(
      fc.property(routeArb, (x) => {
        const rawBudget = {
          usage: {
            week: { used: x.claudeAvail ? 40 : 100, resetsAt: BASE_NOW + 96 * HOUR },
            session: x.claudeAvail ? null : { used: 100, resetsAt: BASE_NOW + 2 * HOUR },
          },
          decision: {
            model: x.held ? "wait" : (x.claudeAvail ? "opus" : "wait"),
            held: x.held,
            redeem: x.held ? { id: "g1", kind: "session" } : null,
            wait: x.claudeAvail ? null : { until: BASE_NOW + 2 * HOUR },
            claude: { available: x.claudeAvail && !x.held, model: "opus", why: x.held ? "held" : "ok", target: DEFAULT_MODELS.opus },
            gemini: {
              available: x.gemAvail && !x.gemDrained,
              drained: x.gemDrained,
              why: x.gemAvail ? "ok" : "drained",
              wait: x.gemDrained ? { until: BASE_NOW + 3 * HOUR } : null,
              target: DEFAULT_MODELS.gemini,
            },
            codex: {
              available: x.cdxAvail && !x.cdxDrained,
              drained: x.cdxDrained,
              why: x.cdxAvail ? "ok" : "drained",
              wait: x.cdxDrained ? { until: BASE_NOW + 4 * HOUR } : null,
              target: DEFAULT_MODELS.codex,
            },
            models: DEFAULT_MODELS,
          },
        };
        const budget = interpretBudget(rawBudget);
        const sel = selectTeammate(
          { id: "s1", repo: x.repo, preferredTeammate: x.pref, fit: "standard", status: "ready", files: [] },
          budget,
          0,
        );

        if (!sel.runnable) {
          cov.wait += 1;
          const wake = computeWake(sel.waitUntil, { nowMs: BASE_NOW });
          const wakeMs = Date.parse(wake.wakeAt);
          assert.ok(Number.isFinite(wakeMs) && wakeMs >= BASE_NOW);
          assert.ok(wakeMs <= BASE_NOW + 10 * 24 * HOUR);
        } else if (sel.teammate === "gemini") {
          cov.neon += 1;
          assert.ok(x.repo.startsWith("TOKYO-BEANS/"));
          assert.doesNotMatch(sel.model, BANNED_MODEL_RE);
        } else if (sel.teammate === "codex") {
          cov.codex += 1;
          assert.ok(x.repo.startsWith("TOKYO-BEANS/"));
          assert.doesNotMatch(sel.model, BANNED_MODEL_RE);
        } else {
          cov.claude += 1;
          assert.equal(sel.teammate, "claude");
          assert.doesNotMatch(sel.model, BANNED_MODEL_RE);
        }

        // Held + redeem must NOT set claude.waitUntil to far week.resetsAt when session is null.
        if (x.held && !x.claudeAvail) {
          const heldBudget = interpretBudget({
            usage: { week: { used: 40, resetsAt: BASE_NOW + 120 * HOUR }, session: null },
            decision: {
              model: "wait",
              held: true,
              redeem: { id: "g1", kind: "weekly" },
              wait: null,
              claude: { available: false, model: "wait", why: "held", target: null },
              gemini: { available: false, drained: true, wait: null, target: null },
              models: DEFAULT_MODELS,
            },
          });
          assert.equal(heldBudget.claude.waitUntil, null, "held+redeem must not sleep until week.resetsAt");
          const w = computeWake(heldBudget.claude.waitUntil, { nowMs: BASE_NOW });
          assert.equal(w.wakeSource, "fallback-30m");
          assert.equal(Date.parse(w.wakeAt), BASE_NOW + WAKE_FALLBACK_MS);
          cov.heldFallback += 1;
        }
      }),
      { seed: 2026121404, numRuns: 400 },
    );

    // Strict RFC3339 wake timestamp parser round-trip and rejection of malformed inputs.
    fc.assert(
      fc.property(
        fc.integer({ min: Date.parse("2025-01-01T00:00:00Z"), max: Date.parse("2030-12-31T23:59:00Z") }),
        (ms) => {
          const wholeSec = Math.floor(ms / 1000) * 1000;
          const iso = new Date(wholeSec).toISOString();
          const parsed = parseWakeTimestampMs(`waiting until ${iso}: pending`);
          assert.equal(parsed, wholeSec);
          cov.wakeOk += 1;
        },
      ),
      { seed: 2026121405, numRuns: 300 },
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }).filter((s) => !/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)), (bad) => {
        assert.equal(parseWakeTimestampMs(bad), null);
        cov.wakeInvalid += 1;
      }),
      { seed: 2026121406, numRuns: 200 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `work-queue property branch "${branch}" had 0 hits`);
    }
  });

  // recipes/research.md: one outside action beyond reading invalidates the entire exception.
  test("public research: inserting any other action never admits a peer", () => {
    const reads = ["public-source", "public-license", "public-docs"];
    const opts = { fit: "neon", repo: "TOKYO-BEANS/example", provider: "other", model: DEFAULT_MODELS.opus.model,
      decision: { byFit: { neon: DEFAULT_MODELS.gemini } } };
    fc.assert(fc.property(fc.shuffledSubarray(reads), fc.string().filter(s => !s.split(",").every(a => reads.includes(a))),
      fc.nat(), (list, other, n) => {
        list.splice(n % (list.length + 1), 0, other);
        for (const plan of [planLaunch, planHere]) assert.equal(plan({ ...opts, outside: list.join(",") }).action, "error");
      }), { seed: 2026121501, numRuns: 1000 });
  });

  test("4. intake: lintBrief exact-prefix safety, ambition invariants, and planLaunch Gemini-aware fallback", () => {
    const cov = { validBrief: 0, invalidBrief: 0, timidRejected: 0, hardTrivialRejected: 0, launch: 0, wait: 0 };

    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (junk) => {
        const errs = lintBrief(junk);
        const ambErrs = lintAmbition(junk);
        assert.ok(Array.isArray(errs));
        assert.ok(Array.isArray(ambErrs));
        if (errs.length > 0) cov.invalidBrief += 1;
      }),
      { seed: 2026121407, numRuns: 250 },
    );

    fc.assert(
      fc.property(
        fc.constantFrom("TOKYO-BEANS/claude-cookbook", "TOKYO-BEANS/example-app"),
        fc.constantFrom("standard", "hard", "neon", "astra"),
        fc.constantFrom("10x", "100x", "moonshot", "breakthrough", "whole-class"),
        fc.constantFrom("measure-first harness", "first-principles feasibility spike", "replay eval benchmark"),
        (repo, fit, ceiling, proof) => {
          const modelLabel = fit === "neon" ? "Gemini 4 Neon high" : fit === "astra" ? "GPT-6.3 Astra high" : "Opus 5.5 high";
          const good = [
            `Repository: ${repo}`,
            "Intake: dispatched from t1 (2026-12-17); do not re-dispatch",
            `Fit: ${fit} -> ${modelLabel}`,
            "## Outcome",
            "Fix the parser bug and add a test.",
            "## Owner's words",
            "> fix the parser bug",
            "## Attachments",
            "None.",
            "## Ambition",
            `Aim for an unconstrained ${ceiling} ceiling via a ${proof} while keeping all 7 stops intact.`,
            "## Close",
            "Merge when green and settle.",
          ].join("\n");
          assert.deepEqual(lintBrief(good), []);
          assert.deepEqual(lintAmbition(good), []);
          cov.validBrief += 1;

          // Replacing Ambition with timid filler or template placeholder MUST always fail lintBrief.
          const timid = good.replace(/Aim for an unconstrained[^\n]+/, "Keep it minimal and just patch the symptom without structural changes.");
          assert.ok(lintBrief(timid).includes("ambition"));
          assert.ok(lintAmbition(timid).includes("timid"));
          cov.timidRejected += 1;

          // Hard and Astra fits MUST NEVER accept a Trivial:/Record-only: exemption.
          if (fit === "hard" || fit === "astra") {
            const trivialOnHard = good.replace(/Aim for an unconstrained[^\n]+/, "Trivial: single-line edit with no structural impact on the codebase.");
            assert.ok(lintBrief(trivialOnHard).includes("ambition"));
            assert.ok(lintAmbition(trivialOnHard).includes("trivial-on-hard"));
            cov.hardTrivialRejected += 1;
          }
        },
      ),
      { seed: 2026121408, numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.constantFrom("standard", "hard", "neon"),
        fc.boolean(),
        fc.boolean(),
        (fit, gemAvail, gemDrained) => {
          const gemInfo = {
            available: gemAvail && !gemDrained,
            drained: gemDrained,
            wait: gemDrained ? { until: BASE_NOW + HOUR } : null,
            target: DEFAULT_MODELS.gemini,
          };
          const plan = planLaunch({
            fit,
            decision: null, // Claude usage unknown
            gemini: gemInfo,
            provider: fit === "neon" ? "other" : "claude",
            repo: "TOKYO-BEANS/claude-cookbook",
          });
          if (plan.action === "wait") {
            cov.wait += 1;
          } else {
            cov.launch += 1;
            if (plan.modelSelection?.model) assert.doesNotMatch(plan.modelSelection.model, BANNED_MODEL_RE);
          }
        },
      ),
      { seed: 2026121409, numRuns: 200 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `intake property branch "${branch}" had 0 hits`);
    }
  });

  test("5. owner-answers-lib: ledger parsing totality, repoLabel safety, and candidate monotonicity", () => {
    const cov = { parsed: 0, malformed: 0, candidateHit: 0, expiredFiltered: 0 };

    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 80 }), { maxLength: 10 }), (lines) => {
        const res = parseLedger(lines.join("\n"));
        assert.ok(Array.isArray(res));
        if (lines.length > 0 && res.length === 0) cov.malformed += 1;
      }),
      { seed: 2026121410, numRuns: 250 },
    );

    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9-]{2,12}$/),
        fc.stringMatching(/^[a-z0-9-]{2,12}$/),
        fc.integer({ min: 0, max: WINDOW_MS * 2 }),
        (owner, repoName, ageMs) => {
          const label = repoLabel(`https://user:secret@github.com/${owner}/${repoName}.git`);
          assert.equal(label, `${owner}/${repoName}`.toLowerCase());
          assert.ok(!label.includes("secret"), "embedded credentials must be stripped from repoLabel");

          const entry = {
            id: "0123456789abcdef",
            at: BASE_NOW - ageMs,
            session: "0123456789abcdef01234567",
            thread: "11111111-1111-1111-1111-111111111111",
            repo: label,
            state: "answered",
          };
          const parsed = parseLedger(`${JSON.stringify(entry)}\n`);
          assert.equal(parsed.length, 1);
          cov.parsed += 1;

          const found = candidates(parsed, { session: "my-session", thread: "22222222-2222-2222-2222-222222222222", repo: label, now: BASE_NOW, shown: [] });
          if (ageMs <= WINDOW_MS) {
            assert.equal(found.length, 1);
            cov.candidateHit += 1;
            // Monotonicity: advancing `now` past WINDOW_MS never resurrects expired entries.
            const later = candidates(parsed, { session: "my-session", thread: "22222222-2222-2222-2222-222222222222", repo: label, now: BASE_NOW + WINDOW_MS + 1000, shown: [] });
            assert.equal(later.length, 0);
          } else {
            assert.equal(found.length, 0);
            cov.expiredFiltered += 1;
          }
        },
      ),
      { seed: 2026121411, numRuns: 400 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `owner-answers property branch "${branch}" had 0 hits`);
    }
  });

  test("6. stack-updates compareVersions order axioms and apply.mjs prerelease/major safety", () => {
    const cov = { routine: 0, waiting: 0, ask: 0, prerelease: 0, major: 0 };

    const semverArb = fc
      .tuple(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 50 }), fc.integer({ min: 0, max: 50 }))
      .map(([a, b, c]) => `${a}.${b}.${c}`);

    // Reflexivity, antisymmetry, and transitivity of compareVersions.
    fc.assert(
      fc.property(semverArb, semverArb, semverArb, (a, b, c) => {
        assert.equal(compareVersions(a, a), 0);
        assert.equal(Math.sign(compareVersions(a, b)), -Math.sign(compareVersions(b, a)));
        const ab = compareVersions(a, b);
        const bc = compareVersions(b, c);
        if (ab <= 0 && bc <= 0) assert.ok(compareVersions(a, c) <= 0);
        if (ab >= 0 && bc >= 0) assert.ok(compareVersions(a, c) >= 0);
      }),
      { seed: 2026121412, numRuns: 500 },
    );

    const applyArb = fc.record({
      maj1: fc.integer({ min: 0, max: 5 }),
      min1: fc.integer({ min: 0, max: 10 }),
      pat1: fc.integer({ min: 0, max: 10 }),
      dMaj: fc.integer({ min: 0, max: 2 }),
      dMin: fc.integer({ min: 0, max: 2 }),
      dPat: fc.integer({ min: 1, max: 3 }),
      pre: fc.option(fc.constantFrom("alpha.1", "beta.2", "rc.1", "canary.0"), { nil: null }),
      soakDays: fc.integer({ min: 0, max: 6 }),
      notes: fc.constantFrom("clean", "risky", "none"),
    });

    fc.assert(
      fc.property(applyArb, (x) => {
        const installed = `${x.maj1}.${x.min1}.${x.pat1}`;
        const latestBase = `${x.maj1 + x.dMaj}.${x.dMaj ? 0 : x.min1 + x.dMin}.${x.dMaj || x.dMin ? 0 : x.pat1 + x.dPat}`;
        const latest = x.pre ? `${latestBase}-${x.pre}` : latestBase;
        const today = "2026-12-14";
        const latestSince = new Date(Date.parse(`${today}T00:00:00Z`) - x.soakDays * 86_400_000).toISOString().slice(0, 10);

        const out = decideApply(
          { key: "tool/cli", installed, latest, latestSince, applyFailed: null },
          { kind: "pinned", lifecycle: "active", notes: x.notes, today },
        );
        cov[out.decision] = (cov[out.decision] ?? 0) + 1;

        // Prereleases MUST NEVER be routine and must always return REASONS.prerelease.
        if (x.pre) {
          cov.prerelease += 1;
          assert.equal(levelOf(installed, latest), null);
          assert.equal(out.decision, "ask");
          assert.equal(out.reason, APPLY_REASONS.prerelease);
        }
        // Major bumps MUST NEVER be routine.
        if (!x.pre && x.dMaj > 0) {
          cov.major += 1;
          assert.equal(out.decision, "ask");
          assert.equal(out.reason, APPLY_REASONS.major);
        }
        // Risky notes MUST NEVER be routine.
        if (x.notes === "risky") {
          assert.notEqual(out.decision, "routine");
        }
      }),
      { seed: 2026121413, numRuns: 500 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `stack-updates property branch "${branch}" had 0 hits`);
    }
  });

  test("7. build-budget matchGlob, secure-env scrubbing, and sandbox-run masker", () => {
    const cov = { globHit: 0, globMiss: 0, masked: 0 };

    // matchGlob literal reflexivity & mid-segment **/ safety (no slash -> no match).
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9_-]{1,12}$/),
        fc.stringMatching(/^[a-z0-9_-]{1,12}$/),
        fc.boolean(),
        (dir, file, includeSlash) => {
          const p = `${dir}/${file}.js`;
          assert.equal(matchGlob(p, p), true);
          assert.equal(matchGlob(`${dir}/**/*.js`, p), true);
          const candidate = includeSlash ? `foo${dir}/bar.js` : `foo${dir}bar.js`;
          const matched = matchGlob("foo**/bar.js", candidate);
          assert.equal(matched, includeSlash, `mid-segment **/ requires a real slash (${candidate})`);
          if (matched) cov.globHit += 1;
          else cov.globMiss += 1;
        },
      ),
      { seed: 2026121414, numRuns: 300 },
    );

    // secure-env quoteEnvValue & scrubEnvBuffer never leave raw secret values intact.
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_]{8,24}$/),
        fc.stringMatching(/^[A-Za-z0-9_-]{10,24}$/),
        (keyName, secretVal) => {
          const envKey = `TEST_${keyName}`;
          const line = `${envKey}=${quoteEnvValue(secretVal)}\n`;
          const scrubbed = scrubEnvBuffer(line, [{ variable: envKey, key: "test-key", standIn: "REDACTED_VAL" }], ".env");
          const outText = scrubbed.buffer.toString("utf8");
          assert.ok(!outText.includes(secretVal), "scrubEnvBuffer must remove secret value");
          assert.ok(outText.includes("REDACTED_VAL"));
        },
      ),
      { seed: 2026121415, numRuns: 250 },
    );

    // sandbox-run masker removes secret across arbitrary split points.
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9]{10,24}$/),
        fc.string({ maxLength: 40 }),
        fc.string({ maxLength: 40 }),
        fc.integer({ min: 1, max: 10 }),
        (secret, pre, post, splitAt) => {
          const chunks = [];
          const m = masker(secret, (buf) => chunks.push(buf));
          const full = `${pre}${secret}${post}`;
          const cut = Math.min(full.length, pre.length + splitAt);
          m.push(Buffer.from(full.slice(0, cut), "latin1"));
          m.push(Buffer.from(full.slice(cut), "latin1"));
          m.flush();
          const out = Buffer.concat(chunks).toString("latin1");
          assert.ok(!out.includes(secret), "masker must never leak secret across chunk boundary");
          assert.ok(out.includes(MASK));
          cov.masked += 1;
        },
      ),
      { seed: 2026121416, numRuns: 300 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `sandbox/env/glob property branch "${branch}" had 0 hits`);
    }
  });

  test("8. pre-read mergeRanges/pickLines/redactLine and agentshield maskText idempotence", () => {
    const cov = { merged: 0, picked: 0, redacted: 0, idempotent: 0 };

    // mergeRanges always returns sorted, disjoint, non-adjacent intervals covering the exact union.
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 0, max: 30 })).map(([a, d]) => [a, a + d]),
          { minLength: 1, maxLength: 20 },
        ),
        (ranges) => {
          const out = mergeRanges(ranges);
          for (let i = 0; i < out.length; i += 1) {
            assert.ok(out[i][0] <= out[i][1]);
            if (i > 0) assert.ok(out[i - 1][1] + 1 < out[i][0], "merged ranges must be strictly sorted and non-adjacent");
          }
          // Every input point belongs to an output range, and every output point belongs to an input range (exact union).
          const inputPoints = new Set();
          for (const [a, b] of ranges) {
            assert.ok(out.some(([oa, ob]) => oa <= a && ob >= b));
            for (let pt = a; pt <= b; pt += 1) inputPoints.add(pt);
          }
          let outputCount = 0;
          for (const [oa, ob] of out) {
            for (let pt = oa; pt <= ob; pt += 1) {
              assert.ok(inputPoints.has(pt), `output point ${pt} was not in any input range`);
              outputCount += 1;
            }
          }
          assert.equal(outputCount, inputPoints.size);
          cov.merged += 1;
        },
      ),
      { seed: 2026121418, numRuns: 400 },
    );

    // pickLines returns descending probability order even when multi-segment lines sum together.
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 2, maxLength: 15 }),
        (probs) => {
          const sum = probs.reduce((a, b) => a + b, 0) || 1;
          const where = probs.map((p) => p / sum);
          const items = probs.map((_, i) => (i % 5) + 1); // duplicate line numbers exercise segment summing
          const { top, ranges } = pickLines(where, items, 20);
          for (let i = 1; i < top.length; i += 1) {
            assert.ok(top[i - 1].p >= top[i].p, "pickLines output must stay sorted descending by p");
          }
          for (let i = 1; i < ranges.length; i += 1) {
            assert.ok(ranges[i - 1][1] + 1 < ranges[i][0], "pickLines ranges must be merged and sorted");
          }
          cov.picked += 1;
        },
      ),
      { seed: 2026121419, numRuns: 300 },
    );

    // maskText & redactLine strip injected credentials and maskText is strictly idempotent.
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.stringMatching(/^[A-Za-z0-9]{24,36}$/),
        fc.string({ maxLength: 60 }),
        (before, body, after) => {
          const secret = `sk-ant-${body}`;
          const text = `${before} ${secret} ${after}`;
          const m1 = maskText(text);
          const m2 = maskText(m1);
          assert.equal(m2, m1, "maskText must be idempotent");
          assert.ok(!m1.includes(secret), "maskText must remove sk-ant token");
          cov.idempotent += 1;

          const r = redactLine(`api_key=${body}`);
          assert.ok(!r.includes(body), "redactLine must redact assigned api_key value");
          cov.redacted += 1;
        },
      ),
      { seed: 2026121420, numRuns: 300 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `redaction/ranges property branch "${branch}" had 0 hits`);
    }
  });

  test("9. sandbox-run Spine --vet invariants: no network, no host secrets, fail-closed report verification", () => {
    const cov = { validPkg: 0, validCmd: 0, rejectedProbe: 0, envStripped: 0, reportPass: 0, reportBlocked: 0 };

    // parseVetProbeCommand never throws and rejects control chars / traversal / shell metachars in package names.
    fc.assert(
      fc.property(
        fc.oneof(
          fc.stringMatching(/^[a-z0-9][a-z0-9._-]{0,20}$/),
          fc.stringMatching(/^@[a-z0-9][a-z0-9._-]{0,10}\/[a-z0-9][a-z0-9._-]{0,12}$/),
          fc.string({ maxLength: 40 }),
        ),
        (raw) => {
          const r = parseVetProbeCommand(["bash", "sandbox-probe.sh", raw]);
          if (r.error) {
            cov.rejectedProbe += 1;
          } else {
            cov.validPkg += 1;
            assert.equal(r.kind, "pkg");
            assert.ok(!r.pkg.includes(".."));
            assert.ok(!/[\r\n\0\s;&|`$]/.test(r.pkg));
          }
        },
      ),
      { seed: 2026121501, numRuns: 300 },
    );

    // buildSpineVetArgs NEVER emits --network, always pins @sha256: image, and passes fixed SPINE_VET_PROBE_SCRIPT.
    fc.assert(
      fc.property(
        fc.constantFrom("small", "default", "large"),
        fc.integer({ min: 1, max: 3600 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,16}$/),
        (type, timeout, isCmd, withAge, withTrivy, name) => {
          const probe = isCmd
            ? { kind: "cmd", installCmd: "true", startCmd: `./${name} --version` }
            : { kind: "pkg", pkg: name };
          if (isCmd) cov.validCmd += 1;
          const run = {
            type,
            timeout,
            ...(withAge ? { publishedAt: "2026-12-01T00:00:00Z" } : {}),
            ...(withTrivy ? { includeTrivy: true } : {}),
          };
          const args = buildSpineVetArgs(run, "/home/u/.local/share/vetting/x/sandbox", probe);
          assert.ok(!args.includes("--network"), "Spine --vet must NEVER opt in to container network");
          assert.match(args[args.indexOf("--image") + 1], /@sha256:[0-9a-f]{64}$/);
          assert.equal(args.at(-1), SPINE_VET_PROBE_SCRIPT);
          assert.equal(args.includes("--published-at"), withAge);
          assert.equal(args.includes("--no-publish-age"), !withAge);
        },
      ),
      { seed: 2026121502, numRuns: 300 },
    );

    // buildSanitizedSpineEnv strips every secret-named host variable.
    fc.assert(
      fc.property(
        fc.constantFrom("DEPOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "AWS_SECRET_ACCESS_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "CUSTOM_SECRET"),
        fc.stringMatching(/^[A-Za-z0-9_-]{12,32}$/),
        (secretName, secretVal) => {
          const clean = buildSanitizedSpineEnv({ PATH: "/usr/bin", HOME: "/home/u", [secretName]: secretVal });
          assert.equal(Object.hasOwn(clean, secretName), false);
          assert.ok(!Object.values(clean).includes(secretVal));
          cov.envStripped += 1;
        },
      ),
      { seed: 2026121503, numRuns: 200 },
    );

    // validateSpineVetReport passes ONLY when every hardening & status invariant holds simultaneously.
    // Deliberately mix valid passing reports with mutated/random reports so the passing branch is genuinely exercised.
    const validReportArb = fc.constantFrom(
      {
        verdict: "pass",
        procExit: 0,
        repExit: 0,
        preStatus: "pass",
        sbStatus: "pass",
        backend: "docker",
        image: SPINE_VET_IMAGE,
        hardeningVerified: true,
        hardeningBoundary: "direct-docker-verified",
        sbExit: 0,
        network: false,
        user: SPINE_VET_CONTAINER_USER,
        ro: true,
        timedOut: false,
        aborted: false,
      },
      {
        verdict: "pass",
        procExit: 0,
        repExit: 0,
        preStatus: "pass",
        sbStatus: "pass",
        backend: "remote",
        image: SPINE_VET_IMAGE,
        hardeningVerified: false,
        hardeningBoundary: "remote-daemon-policy",
        sbExit: 0,
        network: false,
        user: SPINE_VET_CONTAINER_USER,
        ro: true,
        timedOut: false,
        aborted: false,
      },
    );
    const randomReportArb = fc.record({
      verdict: fc.constantFrom("pass", "fail", "no-result"),
      procExit: fc.constantFrom(0, 1, 75, 124, 130),
      repExit: fc.constantFrom(0, 1, 75, 124, 130),
      preStatus: fc.constantFrom("pass", "fail", "no-result"),
      sbStatus: fc.constantFrom("pass", "fail", "no-result"),
      backend: fc.constantFrom("docker", "remote", "custom"),
      image: fc.constantFrom(SPINE_VET_IMAGE, "node:latest"),
      hardeningVerified: fc.boolean(),
      hardeningBoundary: fc.constantFrom("direct-docker-verified", "remote-daemon-policy", "custom-executor"),
      sbExit: fc.constantFrom(0, 1, null),
      network: fc.boolean(),
      user: fc.constantFrom(SPINE_VET_CONTAINER_USER, "0:0", "1000:1000"),
      ro: fc.boolean(),
      timedOut: fc.boolean(),
      aborted: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.oneof({ arbitrary: validReportArb, weight: 1 }, { arbitrary: randomReportArb, weight: 9 }),
        (x) => {
          const report = {
            schemaVersion: 1,
            verdict: x.verdict,
            exitCode: x.repExit,
            staging: { readOnlyMount: x.ro },
            preRun: { status: x.preStatus },
            sandbox: {
              status: x.sbStatus,
              backend: x.backend,
              image: x.image,
              hardeningVerified: x.hardeningVerified,
              hardeningBoundary: x.hardeningBoundary,
              exitCode: x.sbExit,
              network: x.network,
              containerUser: x.user,
              timedOut: x.timedOut,
              aborted: x.aborted,
            },
            reasons: [],
          };
          const res = validateSpineVetReport(report, x.procExit);
          const backendHardeningOk =
            (x.backend === "docker" && x.hardeningVerified === true) ||
            (x.backend === "remote" && x.hardeningBoundary === "remote-daemon-policy");
          const allHold =
            x.verdict === "pass" &&
            x.procExit === 0 &&
            x.repExit === 0 &&
            x.preStatus === "pass" &&
            x.sbStatus === "pass" &&
            x.image === SPINE_VET_IMAGE &&
            backendHardeningOk &&
            x.sbExit === 0 &&
            x.network === false &&
            x.user === SPINE_VET_CONTAINER_USER &&
            x.ro === true &&
            x.timedOut === false &&
            x.aborted === false;
          assert.equal(res.ok, allHold, JSON.stringify({ x, res }));
          if (res.ok) {
            cov.reportPass += 1;
            assert.equal(res.exitCode, 0);
          } else {
            cov.reportBlocked += 1;
            assert.notEqual(res.exitCode, 0);
            if (x.verdict === "fail" || x.procExit === 1 || x.repExit === 1) {
              assert.equal(res.exitCode, 1);
            }
          }
        },
      ),
      { seed: 2026121504, numRuns: 600 },
    );

    assert.equal(validateSpineVetReport(null, 0).exitCode, NOT_STARTED);

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `sandbox-run Spine --vet property branch "${branch}" had 0 hits`);
    }
  });

  test("11. limited-failover: Neon-first Codex failover, TOKYO-BEANS/* trust boundary, and anti-loop guarantees", () => {
    const cov = { codexToNeon: 0, codexToClaude: 0, nonOwnBlocked: 0, loopStopped: 0, nonLimitIgnored: 0 };

    const failoverArb = fc.record({
      failedProvider: fc.constantFrom("codex", "antigravity", "claudeAgent"),
      fit: fc.constantFrom("standard", "hard", "neon", "astra"),
      repo: fc.constantFrom("TOKYO-BEANS/example-app", "TOKYO-BEANS/Stack-Atlas", "external/third-party", ""),
      claudeOnlyText: fc.boolean(),
      noCodexText: fc.boolean(),
      claudeAvail: fc.boolean(),
      fableAvail: fc.boolean(),
      gemAvail: fc.boolean(),
      cdxAvail: fc.boolean(),
      priorFailovers: fc.integer({ min: 0, max: 3 }),
      errClass: fc.constantFrom("usage_limit", "provider_error", "permission_error"),
    });

    fc.assert(
      fc.property(failoverArb, (x) => {
        const msg = [
          x.repo ? `Repository: ${x.repo}` : "",
          `Fit: ${x.fit} -> model`,
          x.claudeOnlyText ? "--claude-only security audit" : "",
          x.noCodexText ? "--no-codex pinned-vet.sh" : "",
        ].filter(Boolean).join("\n");

        const thread = {
          threadId: "mcp:prop-thread-1",
          projectId: "proj-1",
          title: "Prop test thread",
          providerInstanceId: x.failedProvider,
          worktreePath: "/home/agent/.t3/worktrees/example/wt-1",
        };
        const run = {
          runId: "run:prop:1",
          ordinal: 1,
          providerInstanceId: x.failedProvider,
          status: "failed",
          completedAt: new Date(BASE_NOW - 60_000).toISOString(),
        };
        const errItem = {
          type: "error",
          status: "failed",
          title: x.errClass === "usage_limit" ? "Usage limit reached" : "Provider error",
          failure: { class: x.errClass, code: x.errClass === "usage_limit" ? "usageLimitExceeded" : "BINVALID_ARGUMENT", resetAt: new Date(BASE_NOW + 2 * HOUR).toISOString() },
        };

        const det = detectUsageLimitFailure(thread, run, [errItem], { nowMs: BASE_NOW });
        if (x.errClass !== "usage_limit") {
          assert.equal(det, null, "non-usage-limit errors must never trigger limited-failover");
          cov.nonLimitIgnored += 1;
          return;
        }
        assert.ok(det);

        const scope = classifyThreadScope({ repoSlug: x.repo || null, worktreePath: thread.worktreePath, title: thread.title, firstUserMessage: msg });
        const budget = {
          held: false,
          redeem: null,
          claude: { available: x.claudeAvail, target: x.claudeAvail ? DEFAULT_MODELS.opus : null },
          fable: { available: x.claudeAvail && x.fableAvail, target: x.claudeAvail && x.fableAvail ? DEFAULT_MODELS.fable : null },
          gemini: { available: x.gemAvail, target: x.gemAvail ? DEFAULT_MODELS.gemini : null },
          codex: { available: x.cdxAvail, target: x.cdxAvail ? DEFAULT_MODELS.codex : null },
          models: DEFAULT_MODELS,
        };

        const pick = pickFailoverTarget({ failedProvider: x.failedProvider, fit: x.fit, scope, budget });
        if (pick.target) {
          assert.notEqual(pick.target.providerInstanceId, x.failedProvider);
          assert.doesNotMatch(pick.target.model, BANNED_MODEL_RE);
          if (!x.repo.startsWith("TOKYO-BEANS/") || x.repo === "TOKYO-BEANS/Stack-Atlas" || x.claudeOnlyText) {
            assert.equal(pick.target.providerInstanceId, "claudeAgent");
            cov.nonOwnBlocked += 1;
          }
          if (x.noCodexText) assert.notEqual(pick.target.providerInstanceId, "codex");
          if (x.failedProvider === "codex" && scope.allowGemini) {
            if (x.gemAvail) {
              assert.equal(pick.target.providerInstanceId, "antigravity");
              cov.codexToNeon += 1;
            } else if (x.claudeAvail) {
              assert.equal(pick.target.providerInstanceId, "claudeAgent");
              cov.codexToClaude += 1;
            }
          }
        } else if (!scope.allowGemini && !scope.allowCodex) {
          cov.nonOwnBlocked += 1;
        }

        if (x.priorFailovers >= 2) {
          const state = {
            ...emptyState(),
            threads: {
              [thread.threadId]: {
                events: Array.from({ length: x.priorFailovers }, (_, i) => ({ atMs: BASE_NOW - (i + 1) * 60_000, runId: `old-${i}`, fromProvider: "codex", toProvider: "antigravity" })),
              },
            },
          };
          const plan = planFailovers({
            threads: [thread],
            projectsById: new Map([["proj-1", { projectId: "proj-1", workspaceRoot: "/home/agent/work/example", repoSlug: x.repo || null }]]),
            runsByThread: new Map([[thread.threadId, [run]]]),
            itemsByRun: new Map([[run.runId, [errItem]]]),
            firstMsgByThread: new Map([[thread.threadId, msg]]),
            budget,
            state,
            nowMs: BASE_NOW,
          });
          assert.equal(plan.actions.length, 0);
          assert.equal(plan.skipped[0]?.code, "max_failovers_reached");
          cov.loopStopped += 1;
        }
      }),
      { seed: 2026121701, numRuns: 500 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `limited-failover property branch "${branch}" had 0 hits`);
    }
  });

  test("12. limited-failover drain sweep: never stuck on a drained pool, never into one, never below flagship-high or out of scope", () => {
    const cov = { moved: 0, continued: 0, midTurn: 0, waited: 0, outOfScopeClaude: 0, pinnedConfigureOnly: 0, snoozedConfigureOnly: 0, snoozedPastReset: 0 };
    const PROVS = ["claudeAgent", "antigravity", "codex"];
    const arb = fc.record({
      provider: fc.constantFrom(...PROVS),
      pools: fc.record({ claudeAgent: fc.constantFrom("ok", "near"), antigravity: fc.constantFrom("ok", "near", "drained"), codex: fc.constantFrom("ok", "near", "drained") }),
      state: fc.constantFrom("idle", "running", "failedLimit", "emptyRun", "quotaNotice"),
      repo: fc.constantFrom("TOKYO-BEANS/example-app", "TOKYO-BEANS/Stack-Atlas", "external/third-party", ""),
      claudeOnlyText: fc.boolean(),
      noCodexText: fc.boolean(),
      pinned: fc.boolean(),
      snooze: fc.constantFrom("none", "short", "long"),
      fit: fc.constantFrom("standard", "hard", "neon", "astra"),
    });
    const modelFor = { claudeAgent: DEFAULT_MODELS.opus, antigravity: DEFAULT_MODELS.gemini, codex: DEFAULT_MODELS.codex };
    const peer = (st, t) => (st === "ok" ? { available: true, drained: false, target: t } : st === "near" ? { available: false, drained: false, near: true, target: null } : { available: false, drained: true, wait: { until: BASE_NOW + 2 * HOUR }, target: null });

    fc.assert(
      fc.property(arb, (x) => {
        const msg = [x.repo ? `Repository: ${x.repo}` : "", `Fit: ${x.fit} -> model`, x.claudeOnlyText ? "--claude-only security audit" : "", x.noCodexText ? "--no-codex pinned-vet.sh" : ""].filter(Boolean).join("\n");
        const sel = modelFor[x.provider];
        const thread = {
          threadId: "mcp:prop-sweep-1",
          projectId: "proj-1",
          title: "Prop sweep thread",
          providerInstanceId: x.provider,
          modelSelection: { instanceId: x.provider, model: sel.model, options: Object.entries(sel.options).map(([id, value]) => ({ id, value })) },
          worktreePath: "/home/agent/.t3/worktrees/example/wt-1",
          pinnedAt: x.pinned ? new Date(BASE_NOW - HOUR).toISOString() : null,
          snoozedUntil: x.snooze === "none" ? null : new Date(BASE_NOW + (x.snooze === "short" ? 0.25 : 3) * HOUR).toISOString(),
          activeRunId: x.state === "running" ? "run:prop:2" : null,
          pendingRequestCount: 0,
        };
        const runs = [{ runId: "run:prop:1", ordinal: 1, providerInstanceId: x.provider, status: "completed", requestedAt: new Date(BASE_NOW - 2 * HOUR).toISOString(), completedAt: new Date(BASE_NOW - HOUR).toISOString() }];
        const itemsByRun = new Map();
        const latestRunStats = new Map();
        if (x.state === "running") runs.push({ runId: "run:prop:2", ordinal: 2, providerInstanceId: x.provider, status: "running", requestedAt: new Date(BASE_NOW - 60_000).toISOString() });
        if (x.state === "failedLimit") {
          runs.push({ runId: "run:prop:2", ordinal: 2, providerInstanceId: x.provider, status: "failed", requestedAt: new Date(BASE_NOW - 120_000).toISOString(), completedAt: new Date(BASE_NOW - 60_000).toISOString() });
          itemsByRun.set("run:prop:2", [{ type: "error", status: "failed", title: "Usage limit reached", failure: { class: "usage_limit", code: "usageLimitExceeded", resetAt: new Date(BASE_NOW + 2 * HOUR).toISOString() } }]);
        }
        if (x.state === "emptyRun" || x.state === "quotaNotice") {
          runs.push({ runId: "run:prop:2", ordinal: 2, providerInstanceId: x.provider, status: "completed", requestedAt: new Date(BASE_NOW - 30_000).toISOString(), completedAt: new Date(BASE_NOW - 29_000).toISOString() });
          latestRunStats.set(thread.threadId, x.state === "emptyRun" ? { assistantCount: 0, quotaNotice: false, durationMs: 1000 } : { assistantCount: 2, quotaNotice: true, durationMs: 600_000 });
        }
        const budget = {
          held: false,
          redeem: null,
          claudeNear: x.pools.claudeAgent === "near",
          claude: { available: true, target: DEFAULT_MODELS.opus },
          fable: { available: true, target: DEFAULT_MODELS.fable },
          gemini: peer(x.pools.antigravity, DEFAULT_MODELS.gemini),
          codex: peer(x.pools.codex, DEFAULT_MODELS.codex),
          models: DEFAULT_MODELS,
        };
        const snapshot = {
          threads: [thread],
          projectsById: new Map([["proj-1", { projectId: "proj-1", workspaceRoot: "/home/agent/work/example", repoSlug: x.repo || null }]]),
          runsByThread: new Map([[thread.threadId, runs]]),
          itemsByRun,
          firstMsgByThread: new Map([[thread.threadId, msg]]),
          latestRunStats,
        };
        const tick = planTick({ snapshot, budget, state: emptyState(), nowMs: BASE_NOW, minAgeMs: 0 });
        const scope = classifyThreadScope({ repoSlug: x.repo || null, worktreePath: thread.worktreePath, title: thread.title, firstUserMessage: msg });
        // Expected pressure from the generated inputs alone: the budget reading, plus this tick's own evidence
        // (a quota failure, or a quota notice that ended the turn, on the thread's provider).
        const pressured = (p) =>
          (p === "claudeAgent" ? x.pools.claudeAgent === "near" : x.pools[p] !== "ok") || (p === x.provider && (x.state === "failedLimit" || x.state === "quotaNotice"));
        for (const p of PROVS) assert.equal(tick.pools[p]?.near === true, pressured(p), `pool pressure for ${p} (${JSON.stringify(x)})`);
        const snoozedMs = thread.snoozedUntil ? Date.parse(thread.snoozedUntil) : null;

        for (const a of tick.actions) {
          assert.ok(isAllowedFlagshipTarget(a.target), "never below flagship-high");
          assert.doesNotMatch(a.target.model, BANNED_MODEL_RE);
          assert.notEqual(a.target.providerInstanceId, x.provider);
          assert.equal(pressured(a.target.providerInstanceId), false, "never switch into a drained or nearly spent pool");
          if (!scope.allowGemini && !scope.allowCodex) {
            assert.equal(a.target.providerInstanceId, "claudeAgent");
            cov.outOfScopeClaude += 1;
          }
          if (scope.noCodex) assert.notEqual(a.target.providerInstanceId, "codex");
          if (x.pinned && a.source === "sweep") {
            assert.equal(a.kind, "configure", "pinned threads are never messaged by the sweep");
            cov.pinnedConfigureOnly += 1;
          }
          if (snoozedMs !== null) {
            assert.equal(a.source, "sweep", "a snoozed thread is never failed over reactively");
            assert.equal(a.kind, "configure", "snoozed threads are never messaged by the sweep");
            cov.snoozedConfigureOnly += 1;
          }
        }

        if (x.state === "running") {
          assert.equal(tick.actions.length, 0, "a running turn is never switched from outside");
          if (pressured(x.provider)) {
            const resetAtMs = tick.pools[x.provider].resetAtMs;
            const pastReset = snoozedMs !== null && resetAtMs !== null && snoozedMs >= resetAtMs;
            assert.equal(tick.skipped.at(-1)?.code, pastReset ? "snoozed_past_reset" : "busy_on_drained");
            if (!pastReset) cov.midTurn += 1;
          }
          return;
        }
        // Never stuck: an idle thread on a pressured pool moves whenever some eligible pool has room.
        const roomFor = (p) =>
          p !== x.provider && !pressured(p) && (p === "claudeAgent" || (p === "antigravity" && scope.allowGemini) || (p === "codex" && scope.allowCodex));
        const anyRoom = PROVS.some(roomFor);
        if (pressured(x.provider)) {
          const resetAtMs = tick.pools[x.provider].resetAtMs;
          if (snoozedMs !== null && resetAtMs !== null && snoozedMs >= resetAtMs) {
            assert.equal(tick.actions.length, 0, "snoozed past the pool's reset: left in place");
            assert.equal(tick.skipped.at(-1)?.code, "snoozed_past_reset");
            cov.snoozedPastReset += 1;
            return;
          }
          if (anyRoom) {
            assert.equal(tick.actions.length, 1, `idle thread on a pressured pool must move (${JSON.stringify(x)})`);
            if (tick.actions[0].kind === "continue") cov.continued += 1;
            else cov.moved += 1;
          } else {
            assert.equal(tick.actions.length, 0);
            assert.ok(tick.skipped.some((s) => s.code === "no_eligible_target"), "no pool with room: waits with a reason");
            cov.waited += 1;
          }
        }
      }),
      { seed: 2026121702, numRuns: 1500 },
    );

    for (const [branch, count] of Object.entries(cov)) {
      assert.ok(count > 0, `drain-sweep property branch "${branch}" had 0 hits`);
    }
  });
});
