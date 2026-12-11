# 11 December 2026: harden `lib/atomic-io.mjs` BigInt stat checks, `EMLINK`/`singleLink`, and async descriptor reader

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic zero-dependency I/O helper only).
- **Queue slice:** `harden-atomic-io-bigint-and-async-read`, marked `done` in `docs/work-queue.json` in this PR.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-11-harden-atomic-io-bigint-and-async-read.log` (written by post-merge `release-maintenance`).
- **Started by:** work-queue slice dispatch (11 December 2026). No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs`:
  - **`oNoFollow <= 0x7fffffff` upper-bound check:** `resolveReadFsOps` and new `resolveAsyncReadFsOps` reject any `fsOps.oNoFollow` outside `[0, 0x7fffffff]` (preventing JS 32-bit bitwise `|` wrap-around such as `0x100000000 | 0 === 0` from silently disabling `O_NOFOLLOW` while bypassing the `oNoFollow === 0` fallback).
  - **64-bit BigInt stat identity & size comparison (`oNoFollow === 0` Windows fallback & async `handle.stat`):** requests `{ bigint: true }` on `lstatSync`/`fstatSync` when `oNoFollow === 0` (and on `handle.stat({ bigint: true })` / `lstat(..., { bigint: true })` in the async reader), compares 64-bit `dev`/`ino` BigInts directly so NTFS File Reference Numbers above `Number.MAX_SAFE_INTEGER` never lose low bits to float64 rounding, rejects `0` / `0n` inodes and unsafe float64 numeric mock IDs (`Number.isSafeInteger`), compares BigInt `st.size` against `BigInt(maxBytes)`, and normalizes safe-range BigInt `stat` fields (`uid`, `mode`, `size`, `nlink`) back to JS numbers without precision loss.
  - **FreeBSD `EMLINK` symlink refusal:** treats `EMLINK` from `open`/`openSync` alongside `ELOOP`, normalizing both to `{ exists: true, ok: false, code: 'ELOOP', error: 'refusing symlink' }`.
  - **Optional `singleLink: true` guard:** validates `singleLink` as boolean pre-disk and refuses files whose `nlink` is not `1` / `1n` (hard-linked, unlinked, or unverifiable link counts) with `{ exists: true, ok: false, code: 'EMLINK', ... }` before reading any bytes.
  - **Async descriptor-pinned reader (`safeReadRegularFileNoFollowAsync`, also exported as `safeReadRegularFileAsync`):** opens a single `fs.promises.open` `FileHandle` with `O_RDONLY | oNoFollow | O_NONBLOCK`, runs `handle.stat({ bigint: true })`, applies the Windows `oNoFollow === 0` identity check, enforces regular-file / `singleLink` / `maxBytes` guards, reads strictly through a bounded `handle.read` loop, and always closes the handle in `finally`.
- `scripts/atomic-io.test.mjs`: added regression tests covering `oNoFollow > 0x7fffffff` rejection and `resolveAsyncReadFsOps` contracts, 64-bit BigInt `dev`/`ino` low-bit preservation and `BigInt(maxBytes)` size comparisons, `EMLINK` symlink normalization, `singleLink` (real `linkSync` hard link + mock races), full `safeReadRegularFileNoFollowAsync` / `safeReadRegularFileAsync` coverage, and a real-FS name-swap TOCTOU test mocking `fs.readFileSync` and `fs.promises.readFile` to prove neither reader ever re-opens by path.
- `docs/work-queue.json`: marked `harden-atomic-io-bigint-and-async-read` as `done`.

## Verification

- Local checks (`node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node plugins/cookbook/skills/cookbook/scripts/work-queue.mjs validate --file docs/work-queue.json --json`) and Depot sandbox full suite (`node plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs --timeout 600 --push . -- bash -c 'npm ci --ignore-scripts && npm test'`) recorded on the PR.
- GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and head-commit AI review to pass before merge; post-merge `release-maintenance` writes `~/.local/share/claude-cookbook/evidence/release-2026-12-11-harden-atomic-io-bigint-and-async-read.log`.

## Outstanding / dead ends

- None.

## Evidence

- Regression tests: `scripts/atomic-io.test.mjs`.
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-11-harden-atomic-io-bigint-and-async-read.log`.
