# 14 December 2026: speed up slow unit tests for >50% margin under Spine's 120 s cap

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: test and `package.json` changes only; `plugins/` untouched).
- **Origin:** Owner approval in thread `mcp:launch:0d49594449289adf4ccf5359f9617bb2c7c59cea217a25e5a87c609c1232c71a` (14 December 2026), tracked under Spine's `claude-cookbook-live-step-time-margin` slice.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-14-fast-unit-tests.log` (written by post-merge `release-maintenance`).

## Why

On Spine's live 2-CPU runner, `cookbook-check` + `cookbook-unit` took 107.9 s against a 120 s step cap (under 10% margin). Profiling every `scripts/*.test.mjs` file in a 2-vCPU Depot `small` sandbox (`os.availableParallelism() === 2`) showed two causes:
1. `node --test` defaults to `Math.max(1, availableParallelism() - 1) = 1` on 2-CPU hosts, serializing all 49 test files onto one core while the second core sits idle during subprocess waits and timers.
2. Twelve test files spent most of the serial wall time in artificial sleeps, redundant synchronous `spawnSync` child processes, repeated git/Python fixture setup, and quadratic regex backtracking on an unbroken padding filler string.

## What changed

- `package.json`: updated `scripts.test` to run `node --test --test-concurrency=4` so 2-CPU runners do not serialize test files to concurrency 1.
- `scripts/stack-updates-inventory.test.mjs` (2.38 s -> ~1.3 s): ran independent `direct` and `readInstalled` probes in parallel via `Promise.all`; tightened timeout probes (`300 ms -> 150 ms`, child-tree timeout `1500 ms -> 1000 ms`) and `gone()` poll interval (`50 ms -> 15 ms`, up to 130 tries).
- `scripts/stack-updates-notice.test.mjs` (2.14 s -> ~1.6 s): ran independent `ok` and `hung` `runChild` calls in parallel; replaced unconditional 500 ms post-kill sleep with a 10 ms `waitGone` poll loop; used `sleep 60` grandchild on POSIX while keeping the 1500 ms timeout margin on all platforms.
- `scripts/model-budget.test.mjs` (2.13 s -> 1.39 s): converted `runHook`, `runGate`, and `SCRIPT` CLI calls to async `spawn` (with `child.stdin` `EPIPE` handling) and ran independent hook/gate/CLI tests with `{ concurrency: 4 }` plus `Promise.all` for read-only/isolated invocations (keeping shared-home CLI and hook writes sequential).
- `scripts/pre-read.test.mjs` (1.51 s -> 0.36 s): changed unbroken filler strings in `bulk()`/`line()` and the large-file truncation test (`"z ".repeat(449) + "zz"`, same 93/900-char line lengths) to avoid quadratic backtracking in `redactLine`'s base64 regex; made the corrupted-cache test target the newly written `"changed"` cache entry deterministically instead of `readdirSync(cache)[0]`.
- `scripts/vetting.test.mjs` (1.49 s -> 1.03 s): converted `report`, `step`, `runIn`, and direct `bash` helpers to async `spawn` and ran the 37 isolated tests with `{ concurrency: 4 }` plus `Promise.all` for independent scenarios within tests.
- `scripts/sandbox-run.test.mjs` (1.33 s -> 0.39–0.57 s): used Node's built-in `t.mock.timers` (`setTimeout`) in the in-process `a timeout stops the command and the sandbox: exit 124` test to eliminate a 1.00 s wall-clock sleep.
- `scripts/key-header.test.mjs` (1.16 s -> ~0.35 s): kept real `spawnSync` CLI tests (`key-header.mjs`, `firecrawl-secure.mjs --version`, `parallel-secure.mjs`, the self-update case-insensitivity test, plus real `spawnSync` calls for unkeyed and Linux keyed `firecrawl` paths) and exercised the remaining table-driven argument/env routing cases in-process via `start(program, childArgs, childEnv)`.
- `scripts/codex-start-check.test.mjs` (0.88 s -> 0.67 s): cached immutable template `ls-tree`/`cat-file` reads in `github()`, cached repeated `.gitignore`/`.geminiignore` worktree templates, and parallelized the 5 `SCRIPT` and 4 `HOOK` subprocess runs via async `spawn` (with `child.stdin` `EPIPE` handling).
- `scripts/owner-answers.test.mjs` (0.69 s -> 0.50 s): tightened `lockWaitMs` from `200 -> 40` in the held-lock test and parallelized independent-chat hook subprocess calls via async `spawn` (with `child.stdin` `EPIPE` handling), keeping same-chat (`CHAT.me`) and shared-ledger calls strictly ordered.
- `scripts/worktree-roundtrip.test.mjs` (0.49 s -> 0.33 s): created the immutable bare+main fixture repo once and copied it per test via `cpSync` with `git remote set-url origin`.
- `scripts/proton-mail.test.mjs` (0.46 s -> 0.27 s): memoized `run()` so the deterministic Python harness runs once instead of 7 times (matching `scripts/proton-sort.test.mjs`).
- `scripts/proton-sort.test.mjs` (0.43 s -> 0.21 s): replaced `time.sleep(0.3)` + `time.sleep(0.1)` in the lock-ordering test with deterministic `threading.Event()` synchronization plus `time.sleep(0.05)`.

All 1,067 test definitions, assertions, security checks, and `plugins/` production files remain intact.

## Verification

All test runs executed in 2-vCPU Depot `small` sandboxes (Node v24.23.0, `os.availableParallelism() === 2`) via `sandbox-run.mjs`:

- **Baseline (`origin/main` `afa86f5`, sandboxes `9q6vnb4l73t62bc`, `rrv7wj8pcg0btzp`, `148vbdfpgxldldv`):**
  - `CI=true node --test` (default concurrency 1): **23.39 s** (`9q6vnb4l73t62bc`) / **22.86 s** (`rrv7wj8pcg0btzp`), `1067` tests, `1062` pass, `0` fail, `5` skipped.
  - `CI=true node --test --test-concurrency=4`: **11.22 s** (`rrv7wj8pcg0btzp`).
  - Serial sum of all 49 files: **21.84 s** (`148vbdfpgxldldv`).
- **After review fixes on `ba68568` (Depot AI review 3 medium + 2 low, Graphify 2 P2 + 1 P3 — all fixed; sandbox `gn8vgjtxngkhk0b`):**
  - `node scripts/check.mjs --room`: `Cookbook check passed.`
  - `node scripts/agents.mjs`: `Dispatch profile check passed.`
  - `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json`: `139 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`.
  - `CI=true npm test` (with `--test-concurrency=4`, 2 runs): **9.65 s**, **10.87 s** (**~2.3x faster / -56%** vs 23.39 s baseline; `1067` tests, `1062` pass, `0` fail, `5` skipped).
  - `npm test` (full, with real Gitleaks): **14.33 s** (`1067` tests, `1064` pass, `0` fail, `3` Windows-only skipped).
  - `strace -f -e trace=execve,execveat,openat` audit on `CI=true npm test`: `tmp_exec_count=0`, `ws_write_count=0`, `ALL AUDITS PASSED`.
  - Reverted `scripts/agentshield.test.mjs` `AGENTSHIELD_TIMEOUT` back to `"3"` (untested on Node 26 and off the critical path under `--test-concurrency=4`).
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and Depot `ai-review` on the final head commit to pass before merge; post-merge `release-maintenance` to run immediately after merge.

## Outstanding

- **Follow-up in `plugins/` (out of scope for this PR):** `plugins/cookbook/skills/cookbook/scripts/pre-read.mjs` line 403 uses `/[A-Za-z0-9+/]{24,}={1,2}/g`, which backtracks quadratically on long unbroken alphanumeric strings without `=` (observed taking 1.09 s on a 900-char `"z"` run). Worth hardening in a dedicated `plugins/` PR if large minified/alphanumeric lines are common inputs.
- **Spine runner note:** `npm test` now passes `--test-concurrency=4`. If Spine's `cookbook-unit` step invokes `node --test` directly instead of `npm test`, passing `--test-concurrency=4` there as well unlocks the full ~2.3x speedup on 2-CPU hosts (otherwise Spine still benefits from the serial-file optimizations).
- **PR, CI, merge, and release verification:** open PR, pass GitHub Actions CI + Depot AI review on the final head, merge, run inline `release-maintenance` (writing `~/.local/share/claude-cookbook/evidence/release-2026-12-14-fast-unit-tests.log`), and close the board claim.

## Failures and dead ends

- **Programmatic `node:test` `run({ files })` profiling (`rrv7wj8pcg0btzp`):** invoking `run()` from `node -e` forwarded `-e` in `process.execArgv` to child test processes, producing bogus ~0.19 s/file timings. Switched to a `spawnSync(process.execPath, ["--test", "--test-reporter=tap", full])` loop for accurate per-file profiling.
- **Template-repo `cpSync` caching in `scripts/sandbox-run.test.mjs`:** copying a cached git fixture invalidated `.git/index` stat entries, causing `git stash create` under `core.autocrlf=true` to fail when `user.name`/`user.email` were unset. Reverted `repo()` caching in `sandbox-run.test.mjs` and kept only `t.mock.timers`, which cleanly removed the full 1.00 s wall sleep.
- **Latent hash-order assumption in `scripts/pre-read.test.mjs`:** changing filler text altered SHA-256 cache filenames so `readdirSync(cache)[0]` selected the stale replaced part instead of an active part. Fixed deterministically by snapshotting cache filenames before writing `"changed"` and corrupting the newly created entry.

## Evidence

- Coordinating thread: `mcp:launch:0d49594449289adf4ccf5359f9617bb2c7c59cea217a25e5a87c609c1232c71a` (owner approval 14 December 2026).
- Depot 2-vCPU baseline sandboxes: `9q6vnb4l73t62bc` (23.39 s), `rrv7wj8pcg0btzp` (22.86 s default; 13.94 s `-c2`; 11.22 s `-c4`), `148vbdfpgxldldv` (49-file per-file profile, 21.84 s serial sum).
- Depot 2-vCPU post-edit verification sandboxes: `1jnzq4bpxbcn2lz` (initial PR head `ba68568`), `cw5zk1lkpd4flkk` (`worktree-roundtrip.test.mjs`), `gn8vgjtxngkhk0b` (post-review fix head `78f703f`: `CI=true npm test` 9.65 s / 10.87 s; full `npm test` with Gitleaks 14.33 s; `strace`: `tmp_exec_count=0`, `ws_write_count=0`), and `xnghnndt5nqz0sp` (final polish head: `CI=true npm test` **8.14 s**, `1062/1062` pass).
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-14-fast-unit-tests.log`.
