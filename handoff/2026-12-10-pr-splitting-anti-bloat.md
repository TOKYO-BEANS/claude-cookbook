# Vertical PR Splitting & Anti-Over-Engineering Review Guardrails (10 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public — generic workflow & review recipes only; zero private project/client details).
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-10-pr-splitting-anti-bloat.log` (to be written by post-merge `release-maintenance`).

## Owner Decision (Recorded Verbatim)

- **Date:** 10 December 2026
- **Chat:** `582a3fd7-b3c2-4172-af16-4dd208ab9242` (`"Improve Agent Ambiguity Handling"`)
- **Public sources reviewed:** `https://www.youtube.com/watch?v=fpjDwg-1ATA` (Theo, 9 Dec 2026 — *"I think I'm addicted to Neon"*) and `https://www.youtube.com/watch?v=z2m8RI1upl4` (Theo, 8 Dec 2026 — *"Stop Trusting Gpt 6.2"*).
- **Question asked (Cookbook scope, private component name masked):** `"Should we wire vertical PR splitting and the anti-over-engineering / review-bloat guardrails into Cookbook and <private-repo reviewer>?"`
- **Owner's exact answer (private component name masked):** `"Add vertical PR splitting and the anti-over-engineering guardrails to Cookbook and <private-repo reviewer> (Recommended)"` (the unredacted verbatim record for the private-repo reviewer change lives strictly in its private owning repo's handoff).

## What changed

- `plugins/cookbook/skills/cookbook/recipes/ambitious-execution.md`:
  - Expanded **Explore-then-Extract** with explicit **vertical PR splitting** (~500–800 meaningful-line split threshold for multi-win spikes) and keeping long optimization threads free of unrelated interjections.
  - Added **§2 Anti-over-engineering & review-bloat circuit breaker**: non-security real-reachability severity bar (NEVER used to dismiss, accept, suppress, omit, or downgrade any security finding per Stop #6), 3-round / 2x-diff bloat circuit breaker aligned with `ci-releases.md` and `fast-merges.md` without overriding the merge condition, and explicit ban on low-level trivia stalls and unreadable summaries.
- `plugins/cookbook/skills/cookbook/recipes/ai-review-fallback.md`:
  - Added a separate **Reachability bar (non-security only)** bullet below `Untrusted input` so fallback reviewers flag realistic contract/correctness/data-loss defects as blocking while keeping contrived spec-lawyer edge cases on trusted/internal inputs at `low`, with zero weakening of any security or prompt-injection finding.
- `plugins/cookbook/skills/cookbook/recipes/codex-consult.md`:
  - Added an explicit filter against Codex Sol/Astra-style theoretical edge-case sprawl on non-security points so consults never bloat simple designs into multi-fold adapter/test sprawl while preserving Stop #6 for all security findings.
- Completed independent non-author Stage 3 semantic audit and refreshed `plugins/cookbook/compression-manifest.json`.

## Verification

- **Observed before push:**
  - Independent non-author Stage 3 semantic audit (`0044ca8a-5bf7-4da2-a293-f7667cd3f67e`): 5 findings (1 HIGH, 2 MEDIUM, 2 LOW) identified and all 5 resolved (`0 findings — semantically lossless and safe for manifest update`) before manifest refresh.
  - Local structural & strict density checks (`node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, `node scripts/agents.mjs`): `Cookbook check passed.`, `Dispatch profile check passed.`, `136 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`, `SKILL.md: 13928 of 14000 bytes, 72 left`.
  - Depot sandbox full suite (`7dsb8v38q0wknzz`, `14.9 s` at 4 vCPU): `npm ci --ignore-scripts && npm test` -> `tests 1004, pass 1001, fail 0, skipped 3`.
- **Pending PR & post-merge checks:**
  - GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and independent non-author PR review on final head before merge.
  - Post-merge `release-maintenance` verification writing `~/.local/share/claude-cookbook/evidence/release-2026-12-10-pr-splitting-anti-bloat.log` and local Cookbook plugin refresh.

## Outstanding / Dead Ends

- None for this PR.

## Evidence

- Observed local check & Depot sandbox output plus PR CI (`test`, `codeql`, `semgrep`), Graphify, and independent non-author PR review recorded on the pull request.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-10-pr-splitting-anti-bloat.log`.
