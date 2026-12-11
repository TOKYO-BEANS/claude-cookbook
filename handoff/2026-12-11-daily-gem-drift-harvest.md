# 11 December 2026: daily cross-repo gem and drift harvest

## What changed

- `docs/work-queue.json`: queued two generic cross-repo capability and drift-hardening slices from the 24-hour harvest scan:
  - `work-queue-auto-wake-on-wait` (priority 10, `ready`): promote auto-wake calculation on budget `WAIT` (`WAKE_BUFFER_MS`, `WAKE_FALLBACK_MS`, `computeWakeAtIso`, and `wakeAt` / `wakeSource` / `wakeRecommended` / `wakeHint` fields + `note` display) into `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`, `plugins/cookbook/skills/cookbook/recipes/work-queue.md`, and `scripts/work-queue.test.mjs` so global delegation emits concrete wake timestamps whenever active lanes reach zero under quota limits.
  - `harden-atomic-io-bigint-and-async-read` (priority 20, `ready`): harden `plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs` and `scripts/atomic-io.test.mjs` with `fsOps.oNoFollow <= 0x7fffffff` upper-bound validation, `{ bigint: true }` `lstatSync`/`fstatSync` BigInt `dev`/`ino` identity checks (plus `Number.isSafeInteger` for numeric test mocks and `BigInt(maxBytes)` comparisons) in the `oNoFollow === 0` Windows fallback, FreeBSD `EMLINK` symlink refusal alongside `ELOOP`, optional `singleLink` (`nlink === 1`) guard, `safeReadRegularFileAsync` (`FileHandle`), and a name-swap TOCTOU regression test.
- `scripts/model-budget.test.mjs`: pass a relative future `ends_at` (`Date.now() + 20 * 24 * HOUR`) to the live-clock `SessionStart`/`PostToolUse` hook test (`s-8`) so it no longer fails after the hardcoded `2026-12-10T22:00:00Z` fixture date expired.

## Verification

- `node plugins/cookbook/skills/cookbook/scripts/work-queue.mjs validate --file docs/work-queue.json --json`: `ok: true`, `itemCount: 9`, `errors: []`.
- `node scripts/check.mjs --room`: 0 problems, 0 context-density errors.
- `node scripts/agents.mjs`: dispatch profile check passed.
- `node --test scripts/work-queue.test.mjs`: `24/24` passed.
- `node --test scripts/model-budget.test.mjs`: verified after updating the expired live-clock grant fixture.

## Outstanding

- Pass GitHub Actions CI (`test`, `codeql`, `semgrep`) and head-commit AI review on this PR before merge, then run Release Maintenance.
- Both newly queued slices (`work-queue-auto-wake-on-wait` and `harden-atomic-io-bigint-and-async-read`) are `ready` for pickup via `work-queue.mjs next`.

## Dead ends

None.

## Evidence

- Release verification log written after merge to `~/.local/share/claude-cookbook/evidence/release-2026-12-11-daily-gem-drift-harvest.log`.
