# Codex CLI 0.177.4 update, `stack-updates` GitHub notes fix, & Gemini scripted-vetting failover (15 Dec 2026)

## Owner decision (verbatim)

- **Date:** 15 December 2026
- **Source thread:** `8f804b93-b146-4ef3-bae4-bb209a9f8932` (`Codex Provider Update Unclickable`)
- **Owner's initial words:**
  > i cant click update on this [Image: image.png; ref=image_680d3c16-bf5a-4f96-9d5b-e1501c9cbd22] have been a promblem for a while?
  > Do it now?
- **Question as asked:** "How should we handle the ThinkPad Codex investigation and 0.177.4 update right now?"
- **Owner's answer:** "Do Option 2 now and update the standing rule so Gemini can run scripted vetting when Claude is spent"
- **Standing rule promoted:** When Claude is spent, Gemini flagship High (`gemini-4-neon`, `thought_level: "high"`) may run scripted `stack-updates` vetting & install (`pinned-vet.sh`, `binary-vet.sh`, `pinned-install.sh`, `updates.mjs verify`), keeping every scanner, sandbox, 24h age, and stop gate intact and NEVER opening `runs/<date>/texts/`. General untrusted third-party repos, forks, downloads, dep/lockfile PRs, and security audits stay off Gemini.

## Diagnosis: why `/home/mk/.local/bin/codex` stayed at `0.173.0` since 2 Dec 2026

Inspected `/home/mk/.local/bin/codex`, `~/.local/share/codex-cli`, `stack-updates-daily.timer` (healthy, ran 07:00 daily, exit 0), and `~/.local/share/stack-updates/{daily.json,daily.log,applied.json,seen.json,state.json,runs/2026-12-02..15/result.json}` (never opened `texts/`):

1. **2–9 Dec 2026:** `codex/cli` (`0.173.0 -> 0.174.0 -> 0.175.0`) was classified as `apply.ask` (`reason: "major version"`) before Cookbook PR #354 (9 Dec 2026) updated `0.y.z -> 0.(y+k).*` to minor.
2. **10–15 Dec 2026 (systemic payload overflow across 8 of 32 catalog repos):** `plugins/cookbook/skills/stack-updates/scripts/lib/feeds.mjs` (`releasesText`) called `gh api repos/<repo>/releases?per_page=30` without field projection. GitHub returned full `assets` arrays (194 assets × 30 releases on `openai/codex` = **9,951,715 bytes**), exceeding `RESPONSE_LIMIT` (1,500,000 bytes). `defaultRun` killed `gh` (`truncated: true, code: null`), `ghJson` reported opaque `gh api failed: exit null`, `verdictOf` returned `null`, and `apply.mjs` silently postponed `codex/cli` in `apply.waiting` (`reason: "its notes could not be checked yet"`) by +1 day every morning while hiding `Still behind` until Mondays.
   - Measured across all 32 GitHub repos in `catalog.json`, **8 repos** exceeded 1.5 MB raw:
     - `openai/codex`: 9,951,715 B raw -> 24,677 B slim (403x smaller)
     - `jupyterlab/jupyterlab`: 6,507,412 B raw -> 507,079 B slim
     - `jdx/mise`: 2,932,679 B raw -> 323,951 B slim (also failed 10 Dec w/ `exit null`)
     - `storytold/photocraft`: 2,723,434 B raw -> 682,577 B slim
     - `astral-sh/uv`: 2,488,591 B raw -> 259,572 B slim
     - `storytold/craft-launcher`: 2,288,286 B raw -> 66,993 B slim
     - `storytold/lightcraft`: 2,280,058 B raw -> 440,805 B slim
     - `aquasecurity/trivy`: 1,705,205 B raw -> 23,648 B slim
3. **Tag-prefix mismatch on `openai/codex`:** `openai/codex` publishes stable releases tagged `rust-v0.177.4` (`rust-v0.177.3`, `rust-v0.177.1`, `rust-v0.176.1`, `rust-v0.177.0`, `rust-v0.175.0`). `semverTag` previously stripped only leading `v`, returning `null` for every `rust-v*` tag so zero notes matched even when the payload fit.
4. **Claude-spent stall on interactive vetting & `intake.mjs planHere`:** Blanket ban on Gemini vetting blocked routine/owner-approved `stack-updates` vetting whenever Claude quota was spent, and `intake.mjs` `planHere` stayed on a drained Claude model for non-`--claude-only` `standard` jobs instead of handing over to Gemini.

## `@openai/codex@0.177.4` vetting & install evidence (ThinkPad, 15 Dec 2026)

- **Age & tarball check:** Published `2026-12-12T22:05:14Z` (all 6 platform optionalDependencies `22:06–22:11Z`, >60h old; `npm_config_before=2026-12-14T12:46:44Z`). All 7 lockfile entries matched exact `https://registry.npmjs.org/@openai/codex/-/codex-<version>.tgz`, `integrity: true`, `hasInstallScript: false`.
- **Scanners (`pinned-vet.sh codex-cli @openai/codex 0.177.4`, exit 0):**
  - OSV-Scanner 2.7.1: `read 7 packages; {}` (0 advisories)
  - Gitleaks 8.30.1 (`--config`, `--gitleaks-ignore-path`, env unset): `0 findings`
  - Trivy 0.76.2 (`vuln,secret`): `targets 1 {} secrets 0` (0 vulns, 0 secrets)
- **Depot sandbox (`cwsd3nwm13pdqjz`, 24.6 s @ 2 vCPU, USD 0.0025):** `install exit 0`, `start exit 0 (codex --version)` -> `codex-cli 0.177.4`; 0 lifecycle scripts; DNS `registry.npmjs.org` only on install, none on start; 0 non-443 addresses; 0 leftover processes; only expected `/home/vet/.codex/tmp/arg0-linux/.../.lock` written outside project.
- **Install & verify:** `pinned-install.sh codex-cli 0.177.4` (`npm ci exit 0`), `/home/mk/.local/bin/codex --version` -> `codex-cli 0.177.4`, `updates.mjs verify codex/cli --owner-yes 0.177.4` -> `Installed: Codex 0.173.0 -> 0.177.4; recorded for the next report.`

## What changed

- `plugins/cookbook/skills/stack-updates/scripts/lib/feeds.mjs`: exported `RELEASES_JQ` (`if type == "array" then [.[] | {tag_name, draft, prerelease, published_at, body}] else . end`) for `releases?per_page=30`; handled `truncated`/`timedOut` explicitly in `ghJson`; added `semverTagInfo` + fail-closed `pickPrefix` for `releaseNotes` to parse component-prefixed stable tags (`rust-v0.177.4`) while keeping `semverTag` (`githubLatest`) strictly plain (`stable(tag)`) so unrelated component tags never leak into latest checks, mix into notes, or falsely satisfy `reachesBack` (`whole: true`).
- `plugins/cookbook/skills/cookbook/scripts/intake.mjs`: mirrored `planLaunch` Claude-spent failover in `planHere` for non-`--claude-only` jobs; updated comments & `INBOX_TEXT` to distinguish scripted `stack-updates` vetting (omits `--claude-only`) from general security audits/untrusted repos/forks/`texts/` (keep `--claude-only`).
- Updated Cookbook docs (zero overlap with parallel PR #391): `recipes/{gemini,gemini-teaming,model-budget,intake,intake-fast-path,update-check,pinned-copies}.md`, `skills/stack-updates/SKILL.md`, and refreshed only those 8 entries in `plugins/cookbook/compression-manifest.json` after independent semantic audit.
- Tests added in `scripts/stack-updates-feeds.test.mjs` and `scripts/intake.test.mjs`.

## Verification

- Codex CLI `0.177.4` vetted via `pinned-vet.sh` (OSV-Scanner 2.7.1, Gitleaks 8.30.1, Trivy 0.76.2, Depot sandbox `cwsd3nwm13pdqjz`), installed via `pinned-install.sh`, verified via `updates.mjs verify codex/cli --owner-yes 0.177.4` and `/home/mk/.local/bin/codex --version` (`codex-cli 0.177.4`).
- Cookbook checks: `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, independent non-author semantic audit across all 8 modified docs, and full `npm test` in Depot sandbox (`sandbox-run.mjs`).
- Release log written post-merge: `~/.local/share/claude-cookbook/release-logs/` (verified via inline `release-maintenance`).

## Outstanding

- Post-merge on laptop: update `/home/mk/.claude/CLAUDE.md` (with `agent-changes` backup) to reflect the 15 Dec 2026 scripted `stack-updates` vetting exception, update installed `cookbook@claude-cookbook` plugin so daily `stack-updates` timer runs the fixed `feeds.mjs`, and launch follow-up thread on `spine` (`TOKYO-BEANS/machine-setup`, worktree `origin/main`, `startFromOrigin: true`) to sync `claude/CLAUDE.md` and spine `~/.claude/CLAUDE.md`.

## Dead ends

- None. All 32 catalog GitHub repos fit under `RESPONSE_LIMIT` (max 682,577 B vs 1,500,000 B) once `RELEASES_JQ` drops `assets` metadata, with zero gate weakening.
