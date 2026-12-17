# CI and releases

**Spine (`spine.nofix.dev`)** is the sole CI, Change, SAST, AI review, and release platform for all `TOKYO-BEANS/*` repos (owner Stop #1 cutover, 17 Dec 2026: Depot CI/Sandboxes, GHAS, Graphify Pro, Semgrep, Dependabot, Safe Chain, and Stack Atlas retired).

## Active shipping flow (`TOKYO-BEANS/*`)

- **Pre-push verification (USD 0/run):** `node /home/agent/work/spine/bin/spine-sandbox.mjs --push <repo-dir>` (omit `-- <command>` so Spine's allowlisted suite runs at USD 0/run; [sandboxes](sandboxes.md)).
- **Submit & mirror:** `node /home/agent/work/spine/bin/spine.mjs bridge submit --repo TOKYO-BEANS/<repo> --repo-dir <dir> --base origin/spine-mirror/main --wait --sync-mirror --mirror-remote origin --mirror-branch spine-mirror/main` -> `bridge deploy` / repo deploy (`bin/spine.mjs` & `scripts/spine-live-bridge.mjs`; enforces `status === 'landed'`, `latestProof.verdict === 'pass'`, `git fsck --full --strict`, cryptographic tree equality, & Stop #3 visual-check gates before deploy).
- **NEVER run `gh pr create` or push to GitHub `main`** on `TOKYO-BEANS/*` repos (why: Spine is the canonical landing path; GitHub Free USD 0 glue stays strictly for `origin/spine-mirror/main` mirrors, `board.mjs` `chat-board`, `codex-start-check.mjs`, & public `TOKYO-BEANS/claude-cookbook` marketplace distribution).
- **Smart Change Runner:** rootless Docker + immutable `:ro` `spine-ro-<name>` volumes, content-hash `step_cache` (uncacheable `atlas-guard`/`dep-watch`/`external-proof`), TAP/JUnit/SARIF parsing, USD 0/run.
- **Integrated gates:** **Atlas Guard** Change-Gate & Push-Gate ([atlas-guard](atlas-guard.md), [security](security.md)), **Spine AI Change Reviewer** (Claude Opus `high` + locked-down Gemini 4 Neon `high` failover, [ai-review](ai-review.md)), **Dep Watch** (direct Aikido public malware feed + OSV + `>24h` npm age), & **Site Inspector** (Playwright desktop/phone visual & speed gates, [visual-check](visual-check.md)).
- **Onboarding a new `TOKYO-BEANS/*` repo (USD 0):** import initial Git bundle via `packages/cockpit/src/repo-import.ts`, choose a live steps profile (`builtin:node-unit`, `builtin:syntax-check`, or custom `/data/steps/steps-<repo>.json` w/ immutable image/`:ro` `spine-ro-<name>` volume + `/etc/spine/command-runner-policy.json`; NEVER use template `builtin:python-pytest` live), register in `/opt/spine/.env` (`SPINE_REPOS`/`SPINE_REPO_STEPS`), `STAGED_BRIDGE_TARGETS`, & `LOCAL_SANDBOX_REPO_DEFAULTS`, & land via Spine (`bridge submit --wait`).

## Landing & verification rules

- **Checks decide (auto-lands w/o asking owner when ALL hold):**
  - Every required Spine proof step on head commit passed.
  - Spine AI Change Reviewer ran on head commit w/ every high/medium finding fixed or answered (non-security only).
  - Zero open security findings (Atlas Guard, Dep Watch, or AI review).
- **Disputed high finding:** still disputed after 2 replies -> owner.
- **Checks inviolable:** NEVER skip, weaken, or reword a check to get through.
- **Security findings:** FIXED in Change, NEVER answered away ("answered" is ONLY for non-security findings). Any security finding Claude/Gemini/Codex would dispute, dismiss, or accept -> owner before landing. Model judgement NEVER clears a security finding (Stop #6).
- **CI/workflow edits (Stop #7; CI-tightening exempted, owner 4, 9 & 17 Dec 2026):** Change editing `.spine/**`, `.depot/**`, or `.github/workflows/**` stops for owner EXCEPT strictly CI-tightening Changes (add checks/scans, raise flaky timeouts, 0 weakening, 0 secret-scope change, 0 managed-file edits).
- **Branch hygiene & review budget:** sync Change branches from `origin/spine-mirror/main` (fallback `origin/main`; merge, never rebase shared branches). Keep Changes small enough for AI review to read whole; give large changes 1 non-author reviewer (`sa-review` or `cookbook:review`). Set review round budget before 1st submit (3 rounds): budget NEVER overrides landing condition — after last round only low non-security findings move to follow-up Change; open high/medium or any security finding still blocks landing & goes to owner.
- **Post-land / post-deploy (same task):** run Release Maintenance (`~/.codex/release-maintenance/claude/after-merge.sh <repo> <profile> <landed-sha>`: the installed copy, NEVER a repo checkout's script (why: its `profiles.json` can be stale -> `VERIFIER_CHANGED`, separate runtime state, 17 Dec 2026); Spine-proof native: checks Spine proofs, `spine-mirror/main`, deployed version, health, & release verifier ledger) before calling done. Failed release check -> roll back to last good version first, then fix via new Spine Change.
- **Public `claude-cookbook` marketplace sync (GitHub Free USD 0 glue):** `spine bridge sync --push-mirror --mirror-remote origin --mirror-branch spine-mirror/main` updates `origin/spine-mirror/main`; refresh local marketplace checkout from `origin/spine-mirror/main` & update plugin ([plugin-version](plugin-version.md)).
- **Thin GitHub Free USD 0 glue:** `gh` CLI stays for read-only public research/upstream feeds, `board.mjs` (`Stack-Atlas` `chat-board` branch), `codex-start-check.mjs` (`gh api` on `spine-mirror/main`), and `spine-mirror/main` mirrors (`TOKYO-BEANS/Stack-Atlas` repo stays untouched).
- **Speed & handoff tips:** [fast-merges](fast-merges.md).
