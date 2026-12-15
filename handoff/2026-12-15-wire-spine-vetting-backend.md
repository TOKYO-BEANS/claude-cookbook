# 15 December 2026: Wire Cookbook `--vet` to Spine vetting sandbox (Bucket 4, item #15)

## Owner decision (15 December 2026)

- **Date:** 15 December 2026
- **Summary (public repository record; full unredacted transcript and chat/thread IDs are kept in the private `TOKYO-BEANS/spine` handoffs):**
  - Following the 15 December 2026 Spine end-to-end live audit and gap inventory (`gap-audit.md`), the owner approved Option 1 to close all remaining burn-in gaps in one coordinated batch ahead of the 17 December 2026 Stop #1 review — including Bucket 4 item #15: wiring Cookbook `sandbox-run.mjs --vet` to Spine's already-built and tested `packages/runner/src/vetting-sandbox.ts` (`scripts/spine-vet-sandbox.mjs`) so Depot can be cancelled 100% at Stop #1.
- **Standing constraints honored:** Depot Sandboxes remain alive strictly as explicit warm backup (`--backend depot`) until owner Stop #1 cancellation sign-off (review 17 December 2026; zero cancellations now). Fail-closed security invariants for untrusted code vetting are preserved (`--network none`, `:ro /workspace`, `65534:65534`, `--read-only`, `--cap-drop ALL`, `no-new-privileges`, zero host mounts/secrets, exit non-zero stops install, never silently falls back to Depot or host).

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`:**
  - Wired `--vet` to default to `--backend spine`, invoking Spine's hardened vetting sandbox CLI (`scripts/spine-vet-sandbox.mjs` -> `packages/runner/src/vetting-sandbox.ts`) resolved deterministically from fixed owner repo paths (`~/work/spine`, `~/Desktop/spine`; symlinks refused) with zero Depot key/API/slot/ledger calls on the Spine path.
  - Kept Depot Sandboxes strictly as explicit warm backup via `--backend depot` until Stop #1 sign-off; rejected `--backend spine` without `--vet` and rejected Spine-only vetting flags (`--published-at`, `--pkg-name`, `--pkg-version`, `--include-trivy`, `--allow-install-scripts`) when `--vet` is absent or `--backend depot` is selected.
  - Added pure fail-closed helpers: `parseVetProbeCommand`, `buildSanitizedSpineEnv` (strict allowlist stripping all host secrets), `buildSpineVetArgs` (digest-pinned `SPINE_VET_IMAGE`, resource ceilings capped at `timeout <= 3600`, never passes `--network`, passes fixed non-interpolated `SPINE_VET_PROBE_SCRIPT` with validated `VET_*` env vars), `validateSpineVetReport` (cross-checks `verdict === 'pass'`, `exitCode === 0`, `preRun.status === 'pass'`, `sandbox.status === 'pass'`, `network === false`, `containerUser === '65534:65534'`, `readOnlyMount === true`, `!timedOut && !aborted`), `resolveSpineVetScript`, and `detectSpineShadowVettingConfig`.
  - Emits sanitized `SANDBOX` probe lines, `SANDBOX spine pre-run (...)`, and `SANDBOX-RUN: spinevet<8hex> stopped; ... USD 0.0000` (matching `pinned-sandbox.sh`'s fail-closed parser).
- **`plugins/cookbook/skills/stack-updates/scripts/vetting/pinned-sandbox.sh` (+ header comments in `pinned-vet.sh` and `binary-vet.sh`):**
  - Stages pre-unpacked `$V/lock/node_modules` into `$SB/node_modules` when present so Spine's offline `--network none` container can execute npm package binaries offline (while preserving exact 3-file staging when `node_modules` is absent).
- **Cookbook map, catalog, recipes, options, and compression manifest:**
  - Updated `plugins/cookbook/skills/cookbook/SKILL.md` (`Vet outside code before install` row -> `**Spine** --vet sandbox (Depot backup)`), `plugins/cookbook/catalog.json` (`spine`, `depot`, `boat`, plus 10 tool `updater` strings referencing Spine vetting sandbox), and 14 recipes/options (`recipes/vetting-sandbox.md`, `recipes/vetting-sandbox-report.md`, `recipes/sandboxes.md` retitled `# Sandboxes (Spine primary, Depot backup)`, `recipes/connecting.md`, `recipes/security.md`, `recipes/code-navigation.md`, `recipes/jj.md`, `recipes/firecrawl.md`, `recipes/artcraft.md`, `recipes/lean.md`, `options/sandboxes.md`, `options/tests-in-a-sandbox.md`, `options/check.md`, `options/reach-outside.md`).
  - Refreshed `plugins/cookbook/compression-manifest.json` via `--update-entry` for all 15 audited Markdown files.
- **Tests:**
  - `scripts/sandbox-run.test.mjs`: added unit tests for default Spine `--vet` routing, explicit `--backend depot` warm backup, flag scoping, `parseVetProbeCommand`, `buildSanitizedSpineEnv`, `buildSpineVetArgs` (including `node --check` on `SPINE_VET_PROBE_SCRIPT`), `validateSpineVetReport` fail-closed hardening invariants, and zero silent Depot fallback.
  - `scripts/property-invariants.test.mjs`: added seeded `fast-check` test #9 covering `parseVetProbeCommand`, `buildSpineVetArgs` (zero `--network`, pinned digest), `buildSanitizedSpineEnv` (zero secret leakage), and `validateSpineVetReport` (pass iff all hardening and status invariants hold).
  - `scripts/vetting.test.mjs`: added test verifying `pinned-sandbox.sh` accepts Spine `SANDBOX-RUN: spinevet... stopped;` output and stages `lock/node_modules` when present.
  - `scripts/stack-updates-run.test.mjs`: updated line 1248 heading lookup to `Sandboxes (Spine primary, Depot backup)`.

## Verification

- **Independent Spec v2 semantic compression audit:** Fresh read-only subagent (`Semantic Compression Auditor`) compared all edited Markdown pages and `catalog.json` against `origin/main`. Found 1 HIGH (`recipes/security.md:16` still listed Depot as primary `--vet`), 6 MEDIUM (`catalog.json` 10 tool updaters, dropped `(outside code, no upload list)` / causal Depot rationale / `probe-targeting` threat-model note / `3600` s Spine timeout cap, and 5 stale tool recipes), and 3 LOW items — all 10 repaired before refreshing `plugins/cookbook/compression-manifest.json`.
- **Mechanical Cookbook checks:** `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` (`139 files, hard_errors=0, drift_or_new=0, needs_audit=0, bloat_warnings=0`), `node scripts/check.mjs --room` (`SKILL.md: 13985 of 14000 bytes, 15 left; Cookbook check passed`), and `node scripts/agents.mjs` (`Dispatch profile check passed`) all exit `0`.
- **Targeted & Spine local rootless sandbox tests:**
  - `node --test scripts/sandbox-run.test.mjs scripts/vetting.test.mjs scripts/stack-updates-run.test.mjs scripts/check.test.mjs`: `222/222` passed (`0` failed).
  - `node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`: `1,110` passed, `1` failed (`scripts/property-invariants.test.mjs` missing `fast-check` in Spine's current `claude-cookbook` `:ro` profile, tracked in Bucket 3 item #12), `4` skipped (`1,115` total).
- **End-to-end synthetic Spine `--vet` proof (safe synthetic fixture under `~/.local/share/vetting/`, zero untrusted third-party repos):**
  - Proof 1 (full E2E pass via `sandbox-run.mjs --vet` -> `scripts/spine-vet-sandbox.mjs` -> `packages/runner/src/vetting-sandbox.ts` with real host `gitleaks` + `osv-scanner` + 24h publish-age check -> Spine `CommandRunnerDaemon` Unix socket with `vetting-sandbox` policy verifying `--rm`, `--read-only`, `--network none`, `--user 65534:65534`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `:/workspace:ro`): exit `0` in `2.0 s` (`USD 0.0000`, `SANDBOX-RUN: spinevet... stopped;`).
  - Proof 2 (synthetic unacknowledged `postinstall` hook): fail-closed exit `1` before container execution (`manifest: 1 manifest lifecycle install hook(s) detected`).
  - Proof 3 (no socket / no rootless Docker socket): fail-closed exit `75` after pre-run checks with zero Depot calls and explicit `--backend depot` warm-backup hint.
- **Full GitHub Actions CI (`npm ci --ignore-scripts && npm test` including `fast-check`, `codeql`, `semgrep`) and post-merge `release-maintenance`:** run on this PR and recorded to `TOKYO-BEANS/release-verifier` after merge.

## Dead ends

- Initial synthetic E2E proof script ran `spawnSync` in the same Node process hosting the test `CommandRunnerDaemon`, blocking the event loop until the daemon socket wait timed out (`exit 75`); switching the test harness to async `spawn` resolved it immediately (`2.0 s` pass).

## Evidence

- Code & tests in this PR: `plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`, `plugins/cookbook/skills/stack-updates/scripts/vetting/pinned-sandbox.sh`, `scripts/sandbox-run.test.mjs`, `scripts/property-invariants.test.mjs`, `scripts/vetting.test.mjs`, `scripts/stack-updates-run.test.mjs`.
- Synthetic Spine `--vet` E2E proof log: `~/.local/share/claude-cookbook/evidence/2026-12-15-wire-spine-vetting-backend/e2e-proof.txt`.
- Compression manifest & structural checks: `plugins/cookbook/compression-manifest.json`, `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`.
- Pull request CI runs (`test`, `codeql`, `semgrep`), AI review, and post-merge `release-maintenance` release verification log recorded in `TOKYO-BEANS/release-verifier`.

## Outstanding

- Host-side `vetting-sandbox` policy profile on VPS `spine` (`/etc/spine/command-runner-shadow-policy.json` / `infra/command-runner-policy.example.json` owned by Bucket 3) to allow unprivileged `agent` to invoke `SPINE_VET_PROBE_SCRIPT` through `/run/spine-shadow-runner/runner.sock` without direct rootless Docker socket access (laptop `mk` and VPS user `spine` already use direct rootless Docker in `--mode auto`).
- Follow-up in `TOKYO-BEANS/spine`: extend `packages/runner/src/vetting-sandbox.ts` `runOsvVettingCheck` with Go/Rust binary plugins (and/or optional pre-scanned binary mode for `binary-vet.sh` targets whose lockfiles sit outside `$V/sandbox/`) so standalone release binaries run on Spine without `VETTING_BACKEND=depot` before Depot cancellation at Stop #1.
- After the 2-day burn-in ends on **17 December 2026**, owner Stop #1 cancellation sign-off governs retiring Depot completely and removing the `--backend depot` warm-backup path and Depot catalog/recipe entries.
