# Fit-first model routing with quota guardrails (10 December 2026)

## Owner decision (10 December 2026)

- **Source thread:** `791fb539-df8a-4308-9c1b-884040f10082` ("Claude Thread Model Selection")
- **Context:** After Claude's 10:00 UTC weekly reset, all 4 new Claude threads across Spine and laptop launched on `claude-fable-5-2` high because `model-budget.mjs` recommended Fable blindly whenever Fable was on pace. Owner asked whether choosing between Opus 5.5, Fable 5.2, and Gemini 4 Neon (all at High) by job fit should come before quota clock.
- **Question as asked (`ask_question`):**
  > "How should we route between Opus 5.5, Fable 5.2, and Gemini 4 Neon (all at High)?"
- **Owner's own words / selection:**
  > "Option 1 yes, and then re-orchestrate the models in active threads."
  (Option 1: "(Recommended) Switch to fit-first routing with quota guardrails (Fable for hard jobs, Opus for standard/untrusted Claude jobs, Neon proactively for fit own-repo work)".)

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`:**
  - Added fit-first routing (`FITS = ["standard", "hard", "neon"]`, CLI `--fit standard|hard|neon`, default `standard`) while keeping all quota guardrails authoritative:
    - `standard` (default): **Opus high** (`claude-opus-5-5` or newest flagship Opus) for everyday Claude coding, routine PRs, ops/provisioning, dependency/fork/untrusted checks, `sa-*` workflows, and dispatch subagents.
    - `hard`: **Fable high** (`claude-fable-5-2` or newest flagship Fable) when `decision.fable.available === true` (usable right now: `!held && !redeem`, whole week `<=10` pts ahead of pace, and either Fable `<=10` pts ahead & `<90%` share or a banked Fable reset `>=12h` from weekly reset); falls back to **Opus high** when the Fable guardrail trips.
    - `neon`: **Gemini flagship high** (`gemini-4-neon` or newest flagship Neon/default) proactively all week for fit `TOKYO-BEANS/*` work (multi-file engineering, media/visual judging, parallel fan-outs, cross-model reviews); falls back to **Opus high** when Gemini is drained or unavailable.
  - Added `decision.fable` (`available` = usable now, `afterRedeem`, `why`, `target`) and `decision.byFit` (`standard`, `hard`, `neon`) to `--json` output (including exit-1 unknown-Claude JSON) so any caller gets all 3 fit targets in one call.
  - Updated `line()` and `advice()` for fit-first guidance, guarded `d.wait?.until` against null reset timestamps, avoided Opus-wait wording on `--fit neon` when Gemini is healthy, and preserved the no-figure/no-time/no-count privacy invariant in `advice()`.
- **`plugins/cookbook/hooks/model-budget-note.mjs`:**
  - Updated change-detection `key` to include Fable guardrail state (`fable-ok`/`fable-cap`), proactive Gemini availability (`gem-ok`), and non-default slugs strictly for model families referenced in `advice(d, models)` (preventing spurious `"Model budget changed."` notices while guaranteeing active Fable threads hear immediately when the Fable guardrail trips).
- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:**
  - Updated `interpretBudget()` and `selectTeammate()` to read `decision.fable?.available` (falling back to legacy `claudeModelKey === "fable"`) so live fit-first payloads keep Claude on-pace lane allocation accurate while targeting Opus high for standard slices.
- **Cookbook recipes & manifest:** Updated `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/gemini.md`, and `recipes/gemini-teaming.md` (Spec v2, mechanically checked and independently semantically audited to PASS) and updated `plugins/cookbook/compression-manifest.json` for those 4 files.
- **Unit tests:** Updated and expanded `scripts/model-budget.test.mjs` and `scripts/work-queue.test.mjs` covering `--fit hard|standard|neon`, `byFit`, `decision.fable.available` vs `afterRedeem`, `--fit neon` + banked reset edge cases, unmentioned slug silence in the hook, invalid `--fit` rejection, and fit-first `work-queue.mjs` payloads.
- **Live Spine config & active-thread re-orchestration (applied after merge):**
  - Updated live `/home/agent/.claude/CLAUDE.md` line 37 with the 10 December 2026 fit-first routing rule (before/after backup saved at `~/.local/share/claude-cookbook/agent-changes/2026-12-10/fit-first-model-routing/`).
  - Re-orchestrated active unsettled threads across Spine and `mk-ThinkPad-T14-Gen-4` to match fit-first models.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: passed (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`; all 4 recipes under 8,500 Read bytes).
- Independent Spec v2 semantic audit + code review (`research` subagent, two rounds): round 1 found 2 HIGH, 3 MEDIUM, 3 LOW; all 8 fixed and re-audited to **PASS (0 HIGH, 0 MEDIUM, 0 LOW)**.
- Live CLI proof on Spine (`model-budget.mjs`, `--fit hard`, `--fit neon`): verified fit-first standard/hard/neon outputs against live Claude + Gemini caches.
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in Depot sandbox via `sandbox-run.mjs` (recorded on PR).
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-10-fit-first-model-routing/release-<sha>.log`.

## Outstanding

- Mirror updated global `CLAUDE.md` line 37 to `TOKYO-BEANS/machine-setup` (`claude/CLAUDE.md`) via PR and sync laptop (`mk-ThinkPad-T14-Gen-4`) `/home/mk/.claude/CLAUDE.md` (plus laptop `~/.t3/userdata/settings.json` default `claude-opus-5-5` high).

## Dead ends

- None.

## Evidence

- Depot sandbox test run, CI checks, and AI review recorded on PR.
- Live Spine `CLAUDE.md` backup: `~/.local/share/claude-cookbook/agent-changes/2026-12-10/fit-first-model-routing/`
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-10-fit-first-model-routing/release-<sha>.log`
