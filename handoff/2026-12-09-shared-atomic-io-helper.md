# Shared hardened atomic-io.mjs helper and unit tests

Job opened 9 December 2026 on branch `t3/gem-shared-atomic-io` (work queue slice `gem-shared-atomic-io`, promoting the hardened symlink-safe atomic I/O and bounded regular-file reader helper into a shared zero-dependency Cookbook module for Node 24+ repositories).

**What changed.**
- `plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs`: added zero-dependency Node 24+ hardened I/O module exporting `ATOMIC_WRITE_MAX_OPEN_ATTEMPTS`, `isSystemErrnoError`, `resolveReadFsOps`, `resolveWriteFsOps`, `safeReadRegularFileNoFollow`, `writeFileAtomic`, and `writeJsonAtomic`:
  - `isSystemErrnoError(err)`: allowlists `Error` instances whose `code` belongs to `os.constants.errno` union `util.getSystemErrorMap()`, excluding plain/non-`Error` objects, Node `ERR_*` codes, and JS built-in error subclasses (`TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`, `AggregateError`).
  - `safeReadRegularFileNoFollow(filePath, maxBytes, options)`: FD-pinned `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` bounded regular-file reader (with pre-open `lstatSync`, FD `fstatSync`, and post-open `lstatSync` non-zero `(dev, ino)` verification on platforms where `O_NOFOLLOW` is absent so raced symlink swaps fail closed with `ELOOP` before reading any bytes), rejecting symlinks (`ELOOP`), non-regular files such as directories and FIFOs (`ENOTFILE`), and oversized or mid-read-growing files (`EFBIG`) while rethrowing programming errors cleanly.
  - `writeFileAtomic(filePath, content, mode = 0o600, options)`: exclusive sibling temp-file writer (`O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW`) with bounded `EEXIST` retries (`ATOMIC_WRITE_MAX_OPEN_ATTEMPTS = 8`) gated on `isSystemErrnoError`, pre-disk validation (including sibling-directory and non-target path checks), byte-count-checked short-write loops, FD-pinned `fchmodSync`, optional FD-pinned `fsyncSync` (`options.fsync = false`), configurable parent `dirMode` (default `0o700`), single-close guarantee, and post-open-only best-effort temp cleanup.
  - `writeJsonAtomic(filePath, data, mode = 0o600, options)`: validates path, mode, and JSON serializability pre-disk before delegating to `writeFileAtomic` with `resolvePath: options.resolvePath ?? true`.
- `scripts/atomic-io.test.mjs`: added 9 comprehensive, `noexec /tmp`-safe unit tests covering `isSystemErrnoError`, `resolveReadFsOps`/`resolveWriteFsOps` all-or-nothing contracts, real regular-file/multi-chunk/symlink/dangling-symlink/directory/FIFO/size-cap/mid-read-growth reads, non-`O_NOFOLLOW` TOCTOU symlink-swap race rejection, `O_EXCL`/`O_NOFOLLOW` flags, `EEXIST` retry bounds, short-write loops, `fchmodSync`, optional `fsyncSync`, failure cleanup matrix (including single-close semantics), pre-disk validation, and `writeJsonAtomic`.

**Verification.**
- First head (`8106a81`):
  - Depot sandbox full suite (`klk7sbzrc4l8jnx`, 20.5 s): PASS (`Cookbook check passed`, `Dispatch profile check passed`, `Context-density check: 132 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`, `node --test`: `953` tests, `950` pass, `0` fail, `3` skipped).
  - GitHub Actions CI (`test`, `codeql`, `semgrep`) all passed; Depot `ai-review` returned `review unavailable: rate limited or over the spend limit (429)`; Graphify flagged 1 high-impact bug (`atomic-io.mjs:152`, TOCTOU symlink swap between pre-open `lstatSync` and `openSync` when `O_NOFOLLOW` is absent) — fixed in this follow-up commit with regression tests.
- Second head (`64df179`):
  - Depot sandbox full suite (`x6j5prd3bm035bg`, 17.2 s): PASS (`954` tests, `951` pass, `0` fail, `3` skipped).
  - GitHub Actions CI (`test`, `codeql`, `semgrep`) and Graphify (`Looks safe to merge · Merge confidence 5/5`, 1 of 1 earlier findings resolved) all passed; Depot `ai-review` returned `429` on both initial run and single retry.
  - Independent non-author Gemini 4 Neon High fallback review found 0 critical/high/medium and 4 low findings (directory/trailing-slash `makeTempPath` pre-disk rejection, `writeJsonAtomic` rejecting `resolvePath: null`, platform-independent mock `oNoFollow` in tests, and stale handoff wording) — all 4 fixed in this follow-up commit.
- Final head:
  - Local checks (`node scripts/check.mjs --room` and `node scripts/agents.mjs`), Depot sandbox full suite (`npm ci --ignore-scripts && node scripts/check.mjs --room && npm test`), GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and PR review (with independent non-author Gemini 4 Neon High fallback per `recipes/ai-review-fallback.md` after one re-run if Depot `ai-review` returns 429) to run on the pushed final head before merge.
- Post-merge verification will run `release-maintenance` inline (release log will be written to `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-atomic-io-helper.log`).

**Outstanding.**
- Run Depot sandbox verification on the final head commit, push to PR #356, pass GitHub Actions CI (`test`, `codeql`, `semgrep`) and PR review, merge when green, and run post-merge `release-maintenance` (writing `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-atomic-io-helper.log`).
- Record completion of `gem-shared-atomic-io` for work-queue sync (and mark `shared-atomic-io-helper` in `docs/work-queue.json` once `scripts/work-queue.test.mjs` allows `done` items in Cookbook's committed queue).

**Dead ends.**
- Marking `shared-atomic-io-helper` as `done` in `docs/work-queue.json` inside this PR caused `scripts/work-queue.test.mjs` (`validates Cookbook's committed docs/work-queue.json cleanly`) to fail because it asserts `item.status === "ready"` for all 5 entries; reverted `docs/work-queue.json` so this PR remains strictly scoped to `atomic-io.mjs` and `atomic-io.test.mjs`.

**Evidence.**
- Full Depot sandbox test run (`npm ci --ignore-scripts && node scripts/check.mjs --room && npm test`), `meaningful-lines.mjs` diff summary, CI checks, and PR review recorded on the pull request.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-atomic-io-helper.log`.
