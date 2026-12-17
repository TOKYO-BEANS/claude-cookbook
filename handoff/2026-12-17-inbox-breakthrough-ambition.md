# 17 December 2026: Breakthrough-forcing Inbox Ambition briefs and mechanical lint gate

## Owner decision
- **Date & source:** 17 December 2026, T3 Code Inbox chat `cc0c0b9d-90b6-402a-add6-230d5242c48d`.
- **Owner's words (Cookbook standing preference):** `"btw I really like this inbox thing, but perhaps the messeage you put out when you do could be a lot more ambigush and "Unrealitic" so we get some crazy resuluts that even you thiugth was possible."`
- **Decision:** Promote into Cookbook so Inbox briefs—especially `## Ambition`—deliberately push for bold, seemingly "unrealistic" 10x/100x or whole-class breakthrough ceilings paired with a first-principles feasibility spike and measure-first harness, while keeping Lucid Ambition reality-checks and all 7 global stops unchanged.

## What changed
- `plugins/cookbook/skills/cookbook/scripts/intake.mjs`:
  - Added `ambition` to `BRIEF_PARTS` and exported `lintAmbition(text)` (enforced inside `lintBrief(text)` and exposed via `intake.mjs lint --explain` without breaking the default `{ ok, missing }` JSON contract).
  - Mechanically rejects missing, placeholder (`None`, `TBD`, `same as outcome`, etc.), unfilled `<...>` template, ultra-short (`< 40` chars), copied-outcome, un-negated timid-framing, hype-only (`no-proof`), or ceiling-free (`no-ceiling`) `## Ambition` sections across Claude, Gemini, and Codex.
  - Allows narrow `Trivial:` / `Record-only:` justifications (`>= 20` chars, non-timid) ONLY on non-`hard`/non-`astra` fits so 1-step typo fixes and `"Not now"` decision-record entries are never stalled while `hard`/`astra` jobs can never dodge breakthrough framing.
  - Updated `INBOX_TEXT` template (written to Inbox `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` by `intake.mjs setup`) to require breakthrough-forcing `## Ambition` framing + `intake.mjs lint`.
- `plugins/cookbook/hooks/intake-lib.mjs` & `plugins/cookbook/hooks/parity.json`:
  - Updated `INTAKE_NOTE` step 3 to call out the breakthrough-forcing `## Ambition` rule; Claude's `PreToolUse` launch hook (`decideLaunch`) now automatically enforces `BRIEF_PARTS.ambition` via `lintBrief` with zero reflection of untrusted brief text.
  - Updated `parity.json` `intake` rule description, Codex/Gemini `how` notes, and restamped `sha256` via `node scripts/hook-parity.mjs --update`.
- `plugins/cookbook/skills/cookbook/recipes/ambitious-execution.md`, `plugins/cookbook/skills/cookbook/recipes/intake.md`, `plugins/cookbook/skills/cookbook/recipes/intake-setup.md`, & `plugins/cookbook/compression-manifest.json`:
  - Documented the 17 December 2026 breakthrough-forcing Inbox & brief framing (unconstrained 10x/100x ceiling + first-principles feasibility spike + `intake.mjs lint` enforcement), preserving all 7 stops, measure-first harness, Explore-then-Extract, and Lucid Ambition reality-checks within `intake.md`'s 8,500-byte Read limit.
  - Audited modified recipes via an independent read-only subagent before updating `compression-manifest.json` (`--update-entry`).
- `scripts/intake.test.mjs` & `scripts/property-invariants.test.mjs`:
  - Added unit tests for `lintAmbition`, `lintBrief`, `lint --explain`, `INBOX_TEXT`, and `INTAKE_NOTE`, plus seeded `fast-check` property invariants verifying timid briefs and `Trivial:`-on-`hard`/`astra` briefs are always rejected.

## Verification
- Independent semantic audit (read-only subagent, `recipes/context-compression.md` stage 3): PASS — 0 HIGH, 0 MEDIUM; all 3 LOW notes applied (`(?:first|1st)[- ]principles` in `PROOF_RE`, `On Inbox briefs,` qualification in `ambitious-execution.md`, `scripted` restored in `intake.md`).
- `node scripts/check.mjs --room` (`recipes/intake.md`: 8494/8500 bytes, `hard_errors=0`, `needs_audit=0`, `bloat_warnings=0`, `filler=0` on all 3 edited recipes), `node scripts/agents.mjs`, and `node scripts/hook-parity.mjs`: PASS.
- Full test suite in Spine rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`): PASS (`1168` tests, `1166` pass, `0` fail, `2` skipped, `exit=0`, `hardening=ok`).
- Post-land `release-maintenance` runs immediately after landing and writes to `~/.codex/release-maintenance/runtime/`.
- Live `/home/agent/work/inbox` instruction files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) refreshed via `intake.mjs setup /home/agent/work/inbox` after landing.

## Outstanding
- None.

## Dead ends
- None.

## Evidence
- `plugins/cookbook/skills/cookbook/scripts/intake.mjs`, `plugins/cookbook/hooks/intake-lib.mjs`, `plugins/cookbook/hooks/parity.json`, `plugins/cookbook/skills/cookbook/recipes/ambitious-execution.md`, `plugins/cookbook/skills/cookbook/recipes/intake.md`, `plugins/cookbook/skills/cookbook/recipes/intake-setup.md`, `scripts/intake.test.mjs`, `scripts/property-invariants.test.mjs`, and Spine proof ledger for this Change (`~/.codex/release-maintenance/runtime/`).
