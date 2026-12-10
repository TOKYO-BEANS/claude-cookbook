# Lucid Ambition Execution Recipe & Thread-Brief Ambition Check (10 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public — generic workflow rules & recipes only; zero private project/client details).
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-10-lucid-ambition-execution.log` (to be written by post-merge `release-maintenance`).

## Owner Decision (Recorded Verbatim)

- **Date:** 10 December 2026
- **Chat:** `582a3fd7-b3c2-4172-af16-4dd208ab9242` (`"Improve Agent Ambiguity Handling"`)
- **Public sources reviewed:** `https://x.com/poteto/status/2126754224843473374` (Lauren, 28 Nov 2026) and `https://www.youtube.com/watch?v=DkNUoPbqdQ4` (Theo, 5 Dec 2026 — *"Your prompts should feel delusional"*).
- **Question asked:** `"Should we add the Lucid Ambition rule globally (so every agent flags timid prompts to you and checks forwarded briefs) plus the Cookbook recipes?"`
- **Owner's exact answer (Cookbook/global scope):** `"option 1 ship global"` (the separate non-Cookbook item in the owner's reply is recorded verbatim in its private owning repository's handoff).

## What changed

- Added `plugins/cookbook/skills/cookbook/recipes/ambitious-execution.md`:
  - **Two-way Ambition Check** before starting non-trivial work or forwarding briefs (`t3_thread_launch`, `delegate_task`, `work-queue.json`): Aim check (ship better *how* for the same outcome directly; flag bolder *outcomes*/scope shifts/stop-hitting proposals via `AskUserQuestion` / `ask_question` with `"Not now"` and 1-sentence rationale), Measure-first harness (real-data benchmark/eval of the actual pain, anonymized/sanitized in public repos), and Explore-then-Extract (scoped throwaway spike branch to prove ceiling, then small clean extraction PR).
  - **Bug-history to property tests, proofs, & evals:** compile fixed bugs and source-backed invariants (citing fixing commit/spec) into `fast-check` property tests, formal Lean invariants (where approved), and offline replay evals.
  - **Safe complexity & flake purges:** measure runtime, flake rate, and real signal before pruning bloat; never delete a failing/flaky test just to get a pass, and never weaken any real security check, merge gate, required CI job, ruleset, Stack Atlas-managed file, property invariant, or approved visual check.
  - **Lucid pushback:** push back with measured numbers and trade-offs when a moonshot hits a real wall; all 7 global ground-rule stops hold unchanged during spikes and 10x pushes.
- Cross-linked `recipes/ambitious-execution.md` from `recipes/building.md`, `recipes/work-queue.md`, `recipes/parallel-chats.md`, `recipes/learning-loop.md`, and `recipes/property-tests.md` (preserving `SKILL.md` byte budget).
- Completed independent non-author Stage 3 semantic audit (all 8 findings fixed and re-verified) and refreshed `plugins/cookbook/compression-manifest.json`.

## Verification

- **Observed before push:**
  - Independent non-author semantic audit (`8479cfc8-6fd5-43da-81d3-78d33206c1df`): 8 findings (2 HIGH, 4 MEDIUM, 2 LOW) identified and all 8 resolved before manifest update.
  - Local structural & strict density checks (`node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, `node scripts/agents.mjs`): `Cookbook check passed.`, `Dispatch profile check passed.`, `136 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`, `SKILL.md: 13928 of 14000 bytes, 72 left`.
  - Depot sandbox full suite (`0f5tgmf2prsq1th`, `13.8 s` at 4 vCPU): `npm ci --ignore-scripts && npm test` -> `tests 1004, pass 1001, fail 0, skipped 3`.
- **Pending PR & post-merge checks:**
  - GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and independent non-author PR review on final head before merge.
  - Post-merge `release-maintenance` verification writing `~/.local/share/claude-cookbook/evidence/release-2026-12-10-lucid-ambition-execution.log` and local Cookbook plugin marketplace refresh.

## Outstanding / Dead Ends

- None for this PR.

## Evidence

- Observed local check & Depot sandbox run output plus PR CI (`test`, `codeql`, `semgrep`), Graphify, and independent non-author PR review recorded on the pull request.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-10-lucid-ambition-execution.log`.
