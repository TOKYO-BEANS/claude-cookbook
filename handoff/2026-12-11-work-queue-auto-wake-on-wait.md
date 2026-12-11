# Work queue: auto-wake time on budget `wait` (11 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic queue tooling only).
- **Queue slice:** `work-queue-auto-wake-on-wait`, marked `done` in `docs/work-queue.json` in this PR.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-auto-wake-on-wait.log` (written by post-merge `release-maintenance`).
- **Started by:** a coordinator chat's queue brief (11 December 2026). No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:
  - **Problem:** when every subscription was drained, `next` said `wait` and gave only the raw reset time. With no lane open, no lane close would ever rerun refill, so the queue stalled until someone nudged it.
  - New exports `WAKE_BUFFER_MS` (5 minutes), `WAKE_FALLBACK_MS` (30 minutes), `computeWake(waitUntilMs, { bufferMs, fallbackMs, nowMs })`, `computeWakeAtIso(...)` (its `wakeAt` only), `safeIso(ms)` and `WAKE_HINT`. A future `waitUntil` wakes 5 minutes after it (`budget-reset`). A stale (`<= now`), missing, non-numeric, non-finite or Date-overflowing `waitUntil` falls back to now + 30 minutes (`fallback-30m`). Invalid or negative buffer/fallback values use the defaults. An unrepresentable `nowMs` gives `wakeAt: null`, `wakeSource: null`; nothing throws.
  - `pickNextSlice()` takes `nowMs` (CLI passes `--now`). On `action: "wait"` it adds `wakeAt`, `wakeSource`, `wakeRecommended` (`activeLanes === 0`) and `wakeHint` (`WAKE_HINT` when recommended, else `null`). Other actions are unchanged.
  - `formatNextText()`: prints `Note:` on `launch` when the slice has a note; on `wait` prints `Wake at:` and `Wake hint:` only when `wakeRecommended`. `Earliest reset:` now uses `safeIso`, so a huge reset value no longer throws `RangeError`.
  - `--now` now rejects values outside the Date range (for example a 20-digit number) with `invalid --now timestamp`.
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: new auto-refill step 6 (on `wakeRecommended`: one-time `schedule_task` wake at `wakeAt` rerunning `next`, snooze the thread until then); step 5 points to it. A few words trimmed elsewhere to stay under the 8,500-byte Read limit. Manifest entry refreshed after an independent semantic audit.
- `scripts/work-queue.test.mjs`: new `work-queue.mjs auto-wake on budget WAIT` block (8 tests): constants, future reset + buffer handling, stale/equal/missing/invalid fallback, Date-overflow and bad `nowMs`, `activeLanes` 0 vs 2, wait fallback via `pickNextSlice`, no wake fields on `cap-reached`/`idle`, and CLI `--now` (ISO and ms) in JSON and text, busy lanes, stale resets, bad `--now`, and `Note:` on launch.

## Verification

- `node scripts/check.mjs --room`: passes; `recipes/work-queue.md` 8,486 of 8,500 bytes.
- Depot sandbox full suite: see below.

## Outstanding / dead ends

- None.

## Evidence

- Tests: `scripts/work-queue.test.mjs` (`work-queue.mjs auto-wake on budget WAIT`).
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-auto-wake-on-wait.log`.
