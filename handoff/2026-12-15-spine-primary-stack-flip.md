# 15 December 2026: Flip Cookbook tool stack to Spine-primary (2-day warm backup until 17 December 2026)

## Owner decision (15 December 2026)

- **Date:** 15 December 2026
- **Source chat:** `7dce67df-b5f6-45d4-8f1b-942048d94628` ("Progress Against Promises and Direction")
- **Initial message (verbatim):**
  > So I’m a bit worried here. All you can talked and improve is everything not going in the direction of off GitHub off depot and building our own stuff? I think I have been patient so far but have a look at what’s actually been done compared to what have been done”promised” and steered away from.
- **Question as asked (`ask_question`; private consumer app repository name redacted for this public repository — unredacted copy lives in private `TOKYO-BEANS/machine-setup` and `TOKYO-BEANS/spine` handoffs):**
  > How do you want to steer the off-GitHub / off-Depot direction from here? Why Option 1 wins: it stops double-billing and agent drift right away by turning on the Spine tools you already built and tested, and starts real daily shipping on 1-2 small repos (release-verifier, [private app repo]) instead of waiting on an endless shadow-scorecard loop. Option 2 trade-off: still cuts Depot Sandbox and Graphify spend immediately with zero change to your GitHub PR workflow yet, but delays moving any repo off GitHub or Depot CI.
- **Owner's verbatim answer:**
  > So what about a big bold move, move everything as if we were gonna switch, but still for a day or two keep the paid ones alive as a backup? I think this is the only move to not get confused or misunderstand things again?
- **Standing constraints honored:** GitHub, Depot, and Graphify Pro remain alive strictly as **warm backup until owner Stop #1 decision (review 17 December 2026)** (zero new GitHub/Depot tooling, features, or optimization work; GitHub PR merge/security rules remain inviolable whenever a repo merges via GitHub PR).

## What changed

- **`plugins/cookbook/catalog.json`:**
  - Added active `spine` (`Spine`, `https://spine.nofix.dev/`, `TOKYO-BEANS/spine`) entry covering Change Engine & `scripts/spine-live-bridge.mjs`, Smart Change Runner, local zero-cost rootless sandbox `bin/spine-sandbox.mjs`, Atlas Guard Change-Gate & Push-Gate, Spine AI Change Reviewer (Claude Opus + locked-down Gemini 4 Neon failover), Dep Watch (OSV + direct Aikido malware feed), and Site Inspector.
  - Promoted `graphifyy` from `trial` to `active` as primary code navigation / offline AST graph (`--code-only`) for all `TOKYO-BEANS/*` repositories.
  - Kept `github`, `depot`, `graphify`, `semgrep`, and `aikido` entries active in catalog (not deleted prior to post-burn-in Stop #1 cancellation approval), explicitly documenting GitHub, Depot CI, CodeQL, Dependabot, Semgrep Supply Chain CI, and Graphify Pro as 2-day warm backup only until 17 December 2026, and restricting Depot Sandboxes strictly to untrusted third-party pre-install vetting (`--vet`) plus 2-day warm backup where a Spine host profile is still rolling out. Aligned `gitleaks`, `osv-scanner`, `boat`, and `lean` descriptions so zero internal catalog contradictions remain.
- **`plugins/cookbook/skills/cookbook/SKILL.md`:**
  - Added explicit Spine-primary + 2-day warm backup policy note and flipped map ownership rows for code navigation (`graphifyy --code-only`), CI (`Spine` Smart Change Runner), PR/change review (`Spine` AI Change Reviewer), SAST (`Spine` Atlas Guard Change-Gate), vulnerable dependencies & updates & malware (`Spine` Dep Watch + direct `Aikido` feed), push secret gate (`Spine` Atlas Guard Push-Gate), live site visual check (`Spine` Site Inspector / site check script), source control/sync/deploy bridge (`Spine` Change Engine + `Git`), and own-repo pre-push sandboxes (`Spine` local rootless `bin/spine-sandbox.mjs`), restricting Depot Sandboxes to `--vet` untrusted pre-install vetting and warm fallback. Tightened wording per Spec v2 to stay within the 14,000-byte limit (`13,994 / 14,000`).
- **Recipes updated (8 files):**
  - `recipes/sandboxes.md` (retitled `# Sandboxes (Spine primary, Depot vetting)`), `recipes/vetting-sandbox.md`, `recipes/code-navigation.md` (explicitly forbidding asking owner for Graphify Pro access on new repos), `recipes/ci-releases.md`, `recipes/ai-review.md`, `recipes/codeql.md`, `recipes/security.md`, and `recipes/visual-check.md` (explicit Stop #3 guard: Spine Site Inspector decides only where recorded & approved in project `CLAUDE.md`).
- **Options & connector register updated (7 files):**
  - `options/check.md`, `options/ship.md`, `options/plan-and-build.md`, `options/sandboxes.md`, `options/tests-in-a-sandbox.md`, `options/reach-outside.md`, and `connector-register.md`.
- **Tests & compression manifest:**
  - Updated `scripts/stack-updates-run.test.mjs` line 1248 to match the retitled `# Sandboxes (Spine primary, Depot vetting)` recipe heading.
  - Updated `scripts/check.test.mjs` line 257 (`**Graphify**` -> `**graphifyy**`) to match the flipped primary code-navigation owner in `SKILL.md`.
  - Updated `plugins/cookbook/compression-manifest.json` via `--update-entry` for all 15 modified Markdown files after independent semantic audit.

## Verification

- **Independent Spec v2 semantic audit:** Conducted by fresh read-only subagent (`Semantic Compression Auditor`) across all 17 modified files (`git diff`). Found 0 HIGH, 4 MEDIUM, 4 LOW findings — all 4 MEDIUM findings (inverted `No-cost calls:` phrasing in `SKILL.md` L109 -> `Unreported-cost calls:`; restored `no bypass on either ruleset`, `PR req, no force-push/deletion`, and `CodeQL errors & >= high block` in `recipes/security.md` L7; aligned stale `gitleaks`, `osv-scanner`, `boat`, and `lean` descriptions in `catalog.json`; restored causal rejection rationales for Greptile, Macroscope, Renovate, and built-in browser in `options/check.md`) plus LOW scope alignment on `--claude` were repaired prior to manifest update.
- **Mechanical Cookbook & compression checks:** `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` (`139 files, hard_errors=0, drift_or_new=0, needs_audit=0, bloat_warnings=0`) and `node scripts/check.mjs --room` (`SKILL.md: 13994 of 14000 bytes, 6 left; Cookbook check passed`) both exit 0.
- **Full test suite (observed outcomes only):**
  - Spine local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --mode remote --socket /run/spine-shadow-runner/runner.sock --snapshot-dir /var/lib/spine-shadow-runner/snapshots --push . --timeout 120`, profile `claude-cookbook-check`, `766 ms` overhead, `USD 0/run`, run prior to the `scripts/check.test.mjs` line 257 update): `1,103 pass`, `2 fail`, `4 skipped` (`1,109` total). The 2 failures were `scripts/check.test.mjs:256` (stale `**Graphify**` lookup, fixed in `a3a1079`) and `scripts/property-invariants.test.mjs` (`ERR_MODULE_NOT_FOUND` for devDependency `fast-check`, not yet mounted in Spine's `claude-cookbook-check` `:ro` volume).
  - Full GitHub Actions CI (`npm ci --ignore-scripts && npm test`, `CI/codeql`, `CI/semgrep`) observed passing on PR #390 commit `a3a1079` (run `49504011977`, conclusion `success`) and commit `893c27b` (run `49505025540`, conclusion `success`).
  - Final head-commit CI run and post-merge `release-maintenance` verification (recording to `TOKYO-BEANS/release-verifier`): `pending` as of this commit.

## Dead ends

- Initial `SKILL.md` draft reached 14,533 bytes (533 over the 14,000-byte limit) due to repeating `(2-day warm backup to 17 Dec)` across 9 rows; resolved by defining the 2-day warm backup window once in the header note and tightening wording under Spec v2 (ending at 13,994 / 14,000 bytes).
- First `edit_file` on `recipes/sandboxes.md` missed indentation on line 10; replaced cleanly via `write_file` overwrite.

## Evidence

- Compression manifest & Cookbook structural checks: `plugins/cookbook/compression-manifest.json`, `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`.
- Pull request CI run and release-maintenance verification log recorded in `TOKYO-BEANS/release-verifier` for this PR's merge commit.
- Sibling Spine-primary switch threads coordinated: `TOKYO-BEANS/machine-setup` (`mcp:3f104463-12b4-4a4a-b3db-c5881c402930`) and `TOKYO-BEANS/Stack-Atlas` (`mcp:9a01f68d-a232-4d3f-843c-365a27cd1174`, PR #353).

## Outstanding

- After the 2-day burn-in ends on **17 December 2026**, owner Stop #1 decision governs any cancellations of GitHub Team/GHAS, Depot, or Graphify Pro and subsequent removal of their warm-backup entries from `plugins/cookbook/catalog.json`, `SKILL.md`, recipes, and options.
- Follow-up in `TOKYO-BEANS/spine`: add an immutable `:ro` `node_modules` volume (`fast-check`) to the `claude-cookbook-check` runner profile so `scripts/property-invariants.test.mjs` also passes offline inside `bin/spine-sandbox.mjs` (meanwhile `recipes/sandboxes.md` routes repos without complete Spine `:ro` dependency volumes to `sandbox-run.mjs`).
- Follow-up in `TOKYO-BEANS/Stack-Atlas`: update `sa-debug`, `sa-onboard`, and `sa-review` workflow definitions to route to offline `graphifyy` (`--code-only`) first with hosted Graphify Pro as warm backup only (`catalog.json` updated here).
