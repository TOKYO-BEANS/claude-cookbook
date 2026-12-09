# Remove executable /tmp shims from claude-cookbook unit tests (noexec /tmp readiness)

Job opened 9 December 2026 as **Lane 4** of the 4-lane coordinated Spine cutover readiness wave (owner approved 9 December 2026 in thread `60a04645-e5e5-4da5-ab77-1894db052c26`); worked in thread `mcp:launch:0d6a26f6a2ae9996f3b68f33de243b8de0f6a43f253d903e4eb9edaefeb5115c` on branch `t3/0d02f11d`.

**Why.**
In `TOKYO-BEANS/spine`, `template:claude-cookbook-node` was held as `pending-tmpfs-exec` because unit tests wrote `chmod 0o755` executable shims inside `os.tmpdir()` and executed them via `execve`, which fails with `EACCES` on Spine's hardened `noexec /tmp` container mount. A full `strace` audit of `node --test` found 4 originally flagged test files (`cliproxyapi`, `codex-pool`, `sandbox-claude`, `sandbox-run`) plus 5 additional test files that executed or checked `X_OK` on files inside `TMPDIR` (`key-header`, `with-key`, `stack-updates-inventory`, `vetting`, `codex-start-check`).

**What changed.**
- Minimal dependency-injection entry points (preserving 100% of production CLI behavior, defaults, and security checks):
  - `plugins/cookbook/skills/cookbook/scripts/claude-pool.mjs`: exported `main(argv, deps = {})` guarded by `isMain(import.meta.url)`.
  - `plugins/cookbook/skills/cookbook/scripts/codex-pool.mjs`: exported `main(args, deps = {})` with injectable `readKey`, `say`, and `start`.
  - `plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`: added optional `deps = {}` (`{ runGitleaks }`) to `scan(dir, tmp, allowed = [], deps = {})`.
  - `plugins/cookbook/skills/cookbook/scripts/sandbox-claude.mjs`: exported `main(argv, deps = {})` with injectable `readClaudeVersion`, `runSandbox`, `scanFiles`, `runsDir`, `tmpRoot`, `out`, and `err`.
  - `plugins/cookbook/skills/cookbook/scripts/firecrawl-secure.mjs` & `plugins/cookbook/skills/cookbook/scripts/parallel-secure.mjs`: exported `run(argv, deps = {})` guarded by `isMain(import.meta.url)`.
  - `plugins/cookbook/skills/cookbook/scripts/with-key.mjs`: forwarded optional `say` to `startProgram` so in-process callers capture spawn-failure lines cleanly.
- Vetting shell scripts (preserving production behavior while letting tests invoke stubs without `execve` in `/tmp`):
  - `plugins/cookbook/skills/stack-updates/scripts/vetting/pinned-sandbox.sh`: runs `*.sh` `VETTING_RUNNER` via `bash` and `*.mjs`/`*.js` via `node`.
  - `plugins/cookbook/skills/stack-updates/scripts/vetting/pinned-vet.sh` & `binary-vet.sh`: replaced `env -u GITLEAKS_CONFIG -u GITLEAKS_CONFIG_TOML gitleaks ...` with `(unset GITLEAKS_CONFIG GITLEAKS_CONFIG_TOML; gitleaks ...)` so exported bash function stubs work in tests without putting an executable `gitleaks` in `/tmp`.
- Refactored all 9 test files to eliminate every executable shim and positive `X_OK` check inside `os.tmpdir()`:
  - `scripts/cliproxyapi.test.mjs`, `scripts/codex-pool.test.mjs`, `scripts/key-header.test.mjs`, `scripts/with-key.test.mjs`: replaced `/tmp` `secret-tool`/`systemd-creds`/`claude`/`codex` shell shims with dependency-injected runners and real `process.execPath -e` child-process checks (keeping real `O_NOFOLLOW`/`O_NONBLOCK` filesystem checks and real CLI entry-point subprocess assertions).
  - `scripts/sandbox-claude.test.mjs`: runs stub sandbox runner via `process.execPath` (keeping real stdout piping and `SIGTERM` signal handling) and injects `readClaudeVersion` and `scanFiles` (`runGitleaks`).
  - `scripts/sandbox-run.test.mjs`: triggers a real `git init` failure via a malformed `.git` file instead of a `/tmp/bin/git` shim, and passes `{ runGitleaks }` to `scan()` instead of a `/tmp/bin/gitleaks` shim.
  - `scripts/stack-updates-inventory.test.mjs`: runs `/bin/sh` on the temp script / inline timeout probe instead of `chmod 0o755` + direct `execve` on a `/tmp` file.
  - `scripts/vetting.test.mjs`: writes non-executable `stub/*.sh` scripts, exports bash wrapper functions (`export -f`), invokes `sandbox-run.sh` via `VETTING_RUNNER`, and checks `chmod u+x` mode bit via `fs.statSync(...).mode & 0o100` instead of `test -x`.
  - `scripts/codex-start-check.test.mjs`: uses `realpathSync(process.execPath)` as the valid executable outside the checkout so `locate()`'s `accessSync(..., X_OK)` does not depend on `/tmp` being mounted executable.

**Verification.**
- Depot sandbox full run (`node plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs --timeout 600 --push .`, sandbox `1q118k8ch99gw6c`, 24.3 s):
  - `node scripts/check.mjs --room`: `Cookbook check passed.` (`SKILL.md: 13481 of 14000 bytes, 519 left`; `recipes/lean.md: 8356 of 8500 as a Read result, 144 left`).
  - `node scripts/agents.mjs`: `Dispatch profile check passed.`
  - `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json`: `130 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`.
  - `npm test` (with real Gitleaks in sandbox): `tests 914, pass 911, fail 0, skipped 3` (Windows-only skips).
  - `CI=true npm test` under `strace -f -e trace=execve,execveat,access,faccessat,faccessat2,openat`: `tests 914, pass 909, fail 0, skipped 5` (3 Windows-only + 2 CI-skipped Gitleaks tests), **0 successful `execve`/`execveat` calls targeting `/tmp` or `TMPDIR`** (only 4 expected negative `ENOENT`/`EACCES` spawn-failure tests), and **0 write opens targeting the repository workspace**.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and Graphify (`No issues reported`, 5/5) all passed on first head `cabc4a1`; Depot `ai-review` (Opus 5.5) found 0 critical/high/medium and 2 low findings (default `startClaude`/`startCodex` spawn/Promise paths untested and `as a process` / `#!/bin/sh` test titles stale) — both fixed in commit `03a43a0`.
- On second head `03a43a0`, GitHub Actions CI (`test`, `codeql`, `semgrep`) passed and Depot `ai-review` found 0 critical/high/medium and 3 low findings (`startClaude`/`startCodex` signal-listener cleanup with `process.off`, reusing exported `defaultRunSandbox` in `sandbox-claude.test.mjs`, and a subprocess `isMain` test for `firecrawl-secure.mjs`) — all 3 fixed in the follow-up commit.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and Depot `ai-review` to run on the latest head commit.
- Post-merge verification will run `release-maintenance` inline (release log will be written to `~/.local/share/claude-cookbook/evidence/release-2026-12-09-noexec-tmp-shims.log`).

**Outstanding.**
- Wait for GitHub Actions CI (`test`, `codeql`, `semgrep`) and Depot `ai-review` on the PR, resolve any findings, merge when green, and run post-merge `release-maintenance` (writing `~/.local/share/claude-cookbook/evidence/release-2026-12-09-noexec-tmp-shims.log`).
- After merge and verification, run `codex-start-check.mjs` and launch the next wave worktree thread in `TOKYO-BEANS/release-maintenance` (to clear its 5 `/tmp` shim test files and chain next to `TOKYO-BEANS/machine-setup`).
- In `TOKYO-BEANS/spine`, `template:claude-cookbook-node` can now be promoted off `pending-tmpfs-exec` once this PR merges.

**Dead ends.**
- Simulating a read-only workspace with `chmod -R a-w` on a copied tree caused `scripts/stack-updates-run.test.mjs` (`cpSync(HOME, home)`) to preserve `0o444`/`0o555` bits on copied temp files (unlike a real `mount -o ro` bind mount, which preserves `0o644`/`0o755` bits). Verified read-only workspace safety instead via `strace` `openat` write-flag auditing (`0` write opens targeting the workspace).

**Evidence.**
- Coordinating thread: `60a04645-e5e5-4da5-ab77-1894db052c26` (Spine cutover 4-lane wave, approved 9 December 2026).
- Depot sandbox audit run: `1q118k8ch99gw6c` (`911/911` pass; `CI=true` `strace`: `0` successful `/tmp` `execve`, `0` workspace write opens).
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-09-noexec-tmp-shims.log`.
