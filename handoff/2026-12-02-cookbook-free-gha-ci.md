# Move claude-cookbook CI from Depot CI to free public GitHub Actions

**What changed.**
- Ported `.depot/workflows/ci.yml` (`test`, `codeql`, `semgrep`) to `.github/workflows/ci.yml` on free public GitHub-hosted `ubuntu-latest` runners and removed `.depot/workflows/ci.yml` (owner-approved Depot cost cut from the 2 December 2026 Depot & System Cost Audit, saving about USD 25/mo inc-VAT).
- Preserved all Stack Atlas security controls in `.github/workflows/ci.yml`: full-SHA pinned `actions/checkout` (`v4.4.0`), `actions/setup-node` (`v4.4.0`), and `actions/setup-python` (`v7.1.0`, Python `3.12`); Aikido Safe Chain (`1.5.27`, SHA-256 verified, `SAFE_CHAIN_MINIMUM_PACKAGE_AGE_HOURS=24`) before installs; hash-locked Semgrep Supply Chain (`.depot/semgrep-requirements.txt`, `--require-hashes --no-deps --only-binary :all:`) gated to dependency manifest/lockfile changes plus a daily `main` schedule (`17 6 * * *`) and skipped on fork PRs; fast Markdown/handoff-only path in `test` that still runs `node scripts/check.mjs --room` and `node scripts/agents.mjs`; and pinned CodeQL SARIF upload (`.depot/codeql/scan.sh`, `security-events: write`) on every same-repo PR and push to `main`.
- Documented `TOKYO-BEANS/claude-cookbook` as an explicit owner-approved public-repo GitHub Actions exception in `plugins/cookbook/skills/cookbook/recipes/ci-releases.md`, `recipes/security-costs.md`, `recipes/codeql.md`, and `recipes/security.md`.

**Verification.**
- Validated `.github/workflows/ci.yml` YAML structure and shell diff/manifest-matching logic locally.
- Ran `node scripts/check.mjs --room` and `node scripts/agents.mjs` locally; all pages stay under 8,500 bytes and `SKILL.md` stays at 13,993 of 14,000 bytes.
- Ran the full test suite (`npm ci --ignore-scripts && npm test`) in a Depot sandbox via `sandbox-run.mjs`.
- Opened the pull request and verified `test`, `codeql`, `semgrep` (GitHub Actions, integration ID `15368`) and `CodeQL` code scanning run green on the PR head commit.
- Release check log after owner-approved merge: `~/.local/share/claude-cookbook/evidence/2026-12-02-cookbook-free-gha-ci/release-<sha>.log`.

**Outstanding.**
- Owner approval required before merge (PR changes `.depot/**` and `.github/workflows/**`).
- Before merging: set `SEMGREP_APP_TOKEN` in `TOKYO-BEANS/claude-cookbook` GitHub Actions secrets (piped from OS keyring via `with-key.mjs`, never printed) so lockfile-change PRs and the daily `main` schedule can authenticate to Semgrep.
- Coordinate ruleset updates on `TOKYO-BEANS/claude-cookbook` before merge: switch `Stack Atlas checks` (ruleset `26753037`) required checks from Depot CI (`219785`: `Depot CI / codeql`, `Depot CI / semgrep`, `Depot CI / test`) to GitHub Actions (`15368`: `codeql`, `semgrep`, `test`, keeping the `code_scanning` CodeQL rule), and update or retire the older `main: pull request with passing checks` ruleset (`26129578`, which also requires `Depot CI / semgrep` and `Depot CI / test` under `219785`).
- Update Stack Atlas standard (`TOKYO-BEANS/Stack-Atlas`) to recognize the public-repo GitHub Actions exception so daily `audit` does not flag `claude-cookbook` as drift.

**Dead ends.**
- Skipping CodeQL SARIF upload on docs/Markdown-only PRs deadlocks GitHub's `code_scanning` merge-protection rule in `Stack Atlas checks` ("Code scanning is waiting for results from CodeQL", documented in `github/codeql-action#4330` and `vig-os/devkit#247`). Because public `ubuntu-latest` minutes are free (USD 0), `codeql` runs on every same-repo PR and push to `main` instead of path-filtering docs-only changes.
- Depot CI's step-level `retry:` key is a Depot-only YAML extension rejected by GitHub Actions; replaced with 3-attempt shell retry loops around Safe Chain install and Semgrep wheel install.

**Evidence.**
- Workflow diff: `.github/workflows/ci.yml` (replaces `.depot/workflows/ci.yml`).
- Pull request GitHub Actions check runs and CodeQL upload summary on the PR URL.
- Release log (post-merge): `~/.local/share/claude-cookbook/evidence/2026-12-02-cookbook-free-gha-ci/release-<sha>.log`
