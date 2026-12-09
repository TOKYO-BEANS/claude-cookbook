# Shared `.env*` to OS keyring guard (`secure-env.mjs`) (9 December 2026)

Branch `t3/shared-secure-env-guard`.

## What changed
- **`plugins/cookbook/skills/cookbook/scripts/secure-env.mjs`** (new zero-dependency Node 24+ shared helper):
  - Unifies per-repository `.env*` secret migration and fail-closed checking into one reusable Cookbook helper built on `./with-key.mjs` (`service=claude-keys`, `name=<key-name>`, `label=key/<key-name>`).
  - **`--check` (fail closed, exit 1):** walks `--root` (ignoring `.git`, `node_modules`, `.venv`, `__pycache__`) and inspects configured `--file` / `--derived-file` paths. Fails closed on unconfigured plaintext `.env*` / `.dev.vars*` files, case/whitespace edge filenames, symbolic links (files, templates, parent directories, config files), env-named directories, FIFOs/non-regular files (`O_NOFOLLOW | O_NONBLOCK`), unreadable paths, files over 1 MiB, NUL bytes, UTF-8 BOMs, bare CR, malformed lines, unterminated quotes, escaped-quote parser differentials, invalid UTF-8 in assignments, and duplicate secret variable definitions. Allows exact lower-case `.env.example`, `.env.sample`, and `.env.template` only when regular, non-symlink, bounded, and cleanly parseable with no mapped secrets (and under `--strict-templates`, no non-placeholder values on secret-named keys).
  - **`--migrate` (dry-run by default; `--execute` applies):** stores secrets via `secret-tool store` on stdin only (never in argv, env, stdout, stderr, JSON, error messages, or backup files), verifies byte-for-byte read-back through `with-key.mjs` before changing any file, refuses to overwrite a different existing keyring secret unless `--overwrite` is passed, supports `--keep-plaintext`, optional `requireFiles` readiness checks, cross-file conflict detection, byte-preserving line scrubbing (replacing with a configured stand-in or `# <VAR> is stored in the OS key store (key <key>)` while preserving comments, blank lines, non-UTF-8 comment bytes, multi-line non-secrets, and CRLF/LF) via atomic `O_EXCL`/`O_NOFOLLOW` `0600` temp file + `fsync` + `(dev, ino)` re-check + `rename`, derived-file scrubbing only when every secret already matches the key store, and safe post-scrub `deleteCaches` removal.
- **`scripts/secure-env.test.mjs`**: 14 unit and adversarial tests covering strict parsing, unquoted `#` and escaped-quote (`\"`) parser-differential defenses, duplicate-key defenses (including duplicate stand-ins), byte-preserving scrubbing, stdin-only keyring writes and sanitized error handling, overwrite protection, `systemd-creds` shadowing guard, read-back verification, fail-closed `--check` across edge and multi-dot swap/temp filenames (`..env.swp`), `deleteCaches`, symlinked `--root` and nested symlinks, FIFOs, oversized/unreadable files, templates (`--strict-templates`), Phase 1->4 TOCTOU protection, end-to-end `--migrate` workflows, path traversal, and real subprocess CLI exit codes (zero executable `/tmp` shims, `noexec /tmp` safe).
- **`plugins/cookbook/skills/cookbook/recipes/keys.md`** & **`plugins/cookbook/compression-manifest.json`**: documented `secure-env.mjs` CLI, fail-closed check rules, migration invariants, and `~/.local/bin` rollout under Spec v2 (`lossless-pareto-v2`) and updated `skills/cookbook/recipes/keys.md` (`audited: true`) after independent semantic audit.

## Verification
- Independent non-author Gemini 4 Neon (High) code, security, public-repo privacy, and `keys.md` Spec v2 audit caught 1 critical (unquoted `#` parser differential), 3 high (`\"` + `#` escape differential, `deleteCaches` missing from `--check`, symlinked `--root` in `migrateWorkspace`/`loadConfig`), 3 medium (Phase 1->4 TOCTOU & pre-validating `derivedFiles`/`deleteCaches` before disk mutation, duplicate stand-in secret keys in `--check`, multi-dot swap/temp filenames like `..env.swp`), and 2 low polish/Spec v2 items — all fixed with regression tests and verified on independent re-audit with zero remaining findings and `Spec v2 audit: PASS`.
- Local unit & adversarial suite: `node --test scripts/secure-env.test.mjs` (14/14 pass, 0 fail, `noexec /tmp` safe).
- Cookbook integrity, agent check, and Spec v2 density check: `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` (0 errors, 0 drift, 0 bloat warnings).
- Secret scan: `gitleaks detect --no-git --source . --redact --no-banner` (0 leaks).
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in Depot sandbox via `sandbox-run.mjs`, plus GitHub Actions CI (`test`, `codeql`, `semgrep`) and PR review on head commit.
- Post-merge rollout and release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-09-shared-secure-env-guard/release-<sha>.log`.

## Outstanding
- After merge, copy updated `plugins/cookbook/skills/cookbook/scripts/secure-env.mjs` alongside `with-key.mjs` in `~/.local/bin` per `recipes/keys.md` and prove `--check` against a clean directory.
- Sync `docs/work-queue.json` (`shared-secure-env-guard`) in a follow-up PR alongside relaxing `scripts/work-queue.test.mjs`'s initial `status === "ready"` check, and update `TOKYO-BEANS/spine` `docs/work-queue.json` (`gem-shared-secure-env`).
- Product repositories can adopt `~/.local/bin/secure-env.mjs` in separate per-repo follow-up PRs.

## Dead ends
- None.

## Evidence
- Test runs, gitleaks scan, independent review findings/fixes, CI checks, and PR review recorded on this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-09-shared-secure-env-guard/release-<sha>.log`
