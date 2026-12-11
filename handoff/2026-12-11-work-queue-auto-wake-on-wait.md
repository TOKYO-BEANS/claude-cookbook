# Work queue: auto-wake time on budget `wait` (11 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic queue tooling only).
- **Queue slice:** `work-queue-auto-wake-on-wait`, marked `done` in `docs/work-queue.json` in this PR.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-auto-wake-on-wait.log` (written by post-merge `release-maintenance`).
- **Started by:** a coordinator chat's queue brief (11 December 2026). No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:
  - **Problem:** when every subscription was drained, `next` said `wait` and gave only the raw reset time. With no lane open, no lane close would ever rerun refill, so the queue stalled until someone nudged it.
  - New exports `WAKE_BUFFER_MS` (5 minutes), `WAKE_FALLBACK_MS` (30 minutes), `computeWake(waitUntilMs, { bufferMs, nowMs })`, `computeWakeAtIso(...)` (its `wakeAt` only), `safeIso(ms)` and `wakeHintFor(wakeSource)`. A future `waitUntil` wakes 5 minutes after it (`budget-reset`). A stale (`<= now`), missing, non-numeric, non-finite or Date-overflowing `waitUntil` falls back to now + 30 minutes (`fallback-30m`, clamped to the Date maximum). In `pickNextSlice`, the wake is also capped at now + 30 minutes when any reset is stale, missing or invalid. An invalid or negative buffer uses the default; the fallback is always 30 minutes (no option), so the `fallback-30m` label always holds. An unrepresentable `nowMs` gives `wakeAt: null`, `wakeSource: null`; nothing throws.
  - `pickNextSlice()` takes `nowMs` (CLI passes `--now`). On `action: "wait"` it adds `wakeAt`, `wakeSource`, `wakeRecommended` (`activeLanes === 0`) and `wakeHint` (`wakeHintFor(wakeSource)` when recommended, else `null`). Other actions are unchanged.
  - `formatNextText()`: prints `Note:` on `launch` when the slice has a note; on `wait` prints `Wake at:` and `Wake hint:` only when `wakeRecommended`. `Earliest reset:` now uses `safeIso`, so a huge reset value no longer throws `RangeError`.
  - `--now` now rejects values outside the Date range (for example a 20-digit number) with `invalid --now timestamp`.
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: new auto-refill step 6 (on `wakeRecommended`: one-time `schedule_task` wake at `wakeAt` rerunning `next`, snooze the thread until then); step 5 points to it. A few words trimmed elsewhere to stay under the 8,500-byte Read limit. Manifest entry refreshed after an independent semantic audit.
- `scripts/work-queue.test.mjs`: new `work-queue.mjs auto-wake on budget WAIT` block (8 tests): constants, future reset + buffer handling, stale/equal/missing/invalid fallback, Date-overflow and bad `nowMs`, `activeLanes` 0 vs 2, wait fallback via `pickNextSlice`, no wake fields on `cap-reached`/`idle`, and CLI `--now` (ISO and ms) in JSON and text, busy lanes, stale resets, bad `--now`, and `Note:` on launch.

## Verification

- `node scripts/check.mjs --room`: `Cookbook check passed.`; `recipes/work-queue.md` 8,499 of 8,500 bytes.
- `node scripts/agents.mjs`: `Dispatch profile check passed.` `work-queue.mjs validate --file docs/work-queue.json --json`: `ok: true`.
- Independent non-author semantic audit of the recipe edit: 0 HIGH, 1 MEDIUM (step 5 said settle while step 6 said snooze on the wake path; step 5 now says snooze, never settle), LOWs on wording (the remote-brief sentence reworded; `--now` -> now). Then only this recipe's manifest entry was refreshed. `context-density-check --strict`: `drift_or_new=0`.
- Depot sandbox full suite (`n923xqf8sv0ql3g`, 14.7 s at 4 vCPU, commit `90f87d3`): `npm ci --ignore-scripts && npm test` -> `tests 1040, pass 1037, fail 0, skipped 3`.
- PR #368 review round 1 (head `3a84ccb`): the AI review (1 low) and Graphify (2 P2) both found that the fixed hint claimed "+5m past reset" even on the 30-minute fallback; Graphify also found that a valid `nowMs` at the Date maximum gave no wake time. Fixed at the cause: new `wakeHintFor(wakeSource)` (replaces the `WAKE_HINT` constant) words the hint per source, and the fallback clamps to the Date maximum, so any valid `nowMs` yields a wake. Tests added for both (fallback hint text, `nowMs` = maximum via `computeWake` and `pickNextSlice`).
- PR #368 review round 2 (head `64d0937`): AI review had no findings; Graphify (1 P2) found that a stale Claude reset could hide a future Gemini reset, because `waitUntil` is the plain minimum, so the wake fell back to 30 minutes. Fixed at the cause: `selectTeammate` now also returns `waitCandidates` (each reset that could unblock the slice), `pickNextSlice` collects them, and the new `earliestFutureWait(values, nowMs)` picks the earliest future one for the wake. `waitUntil` is unchanged for existing callers. Test: `a stale reset never hides a later future reset (wake from the earliest future one)`.
- PR #368 review round 3 (head `6144e13`): AI review had no findings; Graphify (1 P3) found that the text could print a past `Earliest reset:` beside a 30-minute fallback wake. Fixed: the `wait` result adds `nextResetAt` (ISO of the earliest reset still ahead, the one `wakeAt` uses, or `null`), and the text prints `Earliest reset:` from it only. `waitUntil` is unchanged. Tests assert `nextResetAt` on the mixed and stale paths and that the stale CLI text has no `Earliest reset:` line.
- PR #368 review round 4 (head `ed73a11`): AI review 1 low: the custom `fallbackMs` option let `computeWake` label a 1-minute wake `fallback-30m`. Fixed by removing the option (the brief's signature is `{ bufferMs, nowMs }`); a test checks a passed `fallbackMs` is ignored and source and hint still say 30m.
- PR #368 review round 5 (head `cbb8602`): AI review 1 medium: a stale, missing or invalid reset means that provider may already be usable again, yet a far-future reset from the other provider could push the wake out by hours or days (for example a Claude reset 1 minute past with Gemini's 5 hours away gave 5h05m). Fixed: when any reset is stale, missing or invalid, the wake is capped at now + 30 minutes (`fallback-30m`); a sooner future reset still wins. The hint now says "a reset time is past, unknown or invalid". Test: `a stale or unknown reset caps the wake at now + 30m; a sooner future reset still wins`. Recipe step 6 reworded to match; independent re-audit 0 HIGH/MEDIUM (LOW wording only, not changed: the page is at 8,500 of 8,500 bytes); manifest entry refreshed. Graphify (2 findings) answered, not changed: JSON `waitUntil` stays the raw earliest reset for existing callers (`nextResetAt` is the future-only value); the regex finding is a false positive (template literal `\\(` gives regex source `\(`, a literal paren; the test passes).
- Final head checks and AI review: see the PR.

## Outstanding / dead ends

- None.

## Evidence

- Tests: `scripts/work-queue.test.mjs` (`work-queue.mjs auto-wake on budget WAIT`).
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-auto-wake-on-wait.log`.
