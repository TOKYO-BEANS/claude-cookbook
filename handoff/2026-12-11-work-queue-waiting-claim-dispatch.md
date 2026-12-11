# Work queue: waiting-claim future-wake staleness and shared queue-file overlap (11 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic queue tooling only).
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-waiting-claim-dispatch.log` (written by post-merge `release-maintenance`).

## Owner decision (verbatim)

- **Date:** 11 December 2026
- **Chat:** `a05c4126-df2b-4448-8300-d490239730e2` ("Cutover Readiness Status")
- **Question asked:** "Start active cutover-prep work now?"
- **Owner's words:** "Do all 3 cutover-prep items in parallel now (Recommended)"

## What changed

- `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:
  - **Shared queue-file overlap exclusion:** added `DEFAULT_SHARED_QUEUE_FILES` (`["docs/work-queue.json"]`), `resolveSharedQueueFiles({ queueFile, sharedFiles })`, and `isSharedQueueFile(filePath, options)`. `findBoardOverlaps`, `claimOwnsItem`, `countQueueActiveLanes`, and `pickNextSlice` exclude shared queue-metadata files (`docs/work-queue.json` plus any safe repo-relative `--file` under `cwd`) from file-overlap and ownership checks. Unrelated slices that list `docs/work-queue.json` solely to run `mark <id> done` no longer block each other or get falsely claimed by a sleeping `waiting` lane, while strict blocking on all real code/doc files, directory prefixes, and areas (exact or prefix across any repo) is preserved.
  - **Waiting-claim future-wake staleness past 12 h:** added `WAITING_CLAIM_MAX_AGE_MS` (72 h), `WAITING_CLAIM_MAX_FUTURE_MS` (`BOARD_DROP_MS`, 7 days), `parseWakeTimestampMs(text)`, `parseClaimWakeAtMs(claim)`, and `isWaitingWakeHonoured(claim, { nowMs, ageMs, maxAgeMs, maxFutureMs })`.
    - `parseWakeTimestampMs` parses strict UTC or explicit-offset ISO timestamps (`YYYY-MM-DD[T| ]HH:MM[:SS[.fraction]](Z|UTC|[+-]HH:MM)`) with linear-time matching and calendar rollover checks (rejecting `2026-02-29`, `2026-02-30`, `2026-04-31`, missing timezone, bare dates, bare times, and malformed combos).
    - `parseClaimWakeAtMs` checks explicit `wakeAt`, then `eta`, then `waiting` (never falling through when a higher-priority field is malformed or already carries a date).
    - Both `normalizeBoardClaims` (`--board-json`) and `parseBoardLookOutput` / `loadLiveBoard` (live `board.mjs look`, now passed `--now`) honour a `waiting` claim past `BOARD_STALE_MS` (12 h) when its age is known and `< 72 h` and its parsed wake/ETA timestamp is strictly in `(now, now + 7 days]`. `working` claims, claims `>= 72 h` old, claims without a known age, claims with past/malformed/far-future timestamps, and explicit JSON `stale: true` claims still expire as stale.
    - `parseLookWhatLine` parses `what ... | why ... | ETA ... | waiting on ...` structurally from the right so a crafted `| waiting on ...` or `| ETA ...` inside `what`/`why` cannot spoof a waiting state or future wake. `finishLookClaim` trusts `board.mjs`'s exact `STALE:` marker so an 11 h 31 m claim printed as `updated 12 h ago` without `STALE:` stays active.
    - Fail-closed `board.mjs` unreachable warning handling and `TOKYO-BEANS/Stack-Atlas` untouched guards are unchanged.
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: updated the board/overlap guard bullet to document shared queue-file exclusion and bounded future-wake staleness for `waiting` claims; stayed within the 8,500-byte Read limit (`8,486 / 8,500` bytes). Manifest entry refreshed after independent non-author semantic audit.
- `scripts/work-queue.test.mjs`: added unit, adversarial, CLI, and seeded deterministic property tests covering shared queue-file non-blocking, custom `--file` queues, `claimOwnsItem` / `countQueueActiveLanes`, `docs/**` vs real doc files, strict UTC/offset timestamp parsing, calendar rollover and spoofed-pipe rejection, 12 h / 72 h / 7 d safety bounds, live `board.mjs look` + `--now` end-to-end dispatch, and 3 seeded property suites (parser round-trip, staleness bounds with branch-coverage assertions, and shared-file overlap invariance).

## Verification

- `node scripts/check.mjs --room`: `Cookbook check passed.`; `recipes/work-queue.md` 8,486 of 8,500 bytes (14 left).
- `node scripts/agents.mjs`: `Dispatch profile check passed.`
- Independent non-author semantic audit of `recipes/work-queue.md`: first pass found 0 HIGH, 2 MEDIUM (`real file` vs `overlapping non-shared file`, dropped `.git suffix` and path `segment` qualifiers), 3 LOW; all repaired, re-audit confirmed 0 HIGH / 0 MEDIUM. Manifest entry refreshed (`compressed_sha: f8d78dc8ae9ba24f`, `audited: true`); `context-density-check.mjs --strict`: `hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`.
- Depot sandbox full suite (`t22cz9xldj7sx01`, 16.1 s at 4 vCPU, commit `b95358d`): `npm ci --ignore-scripts && npm test` -> `tests 1053, pass 1050, fail 0, skipped 3`.
- PR #370 review round 1 (head `4706b2c`): AI review reported 0 high, 0 medium, 3 low (`DATE_LIKE_RE` missing `YYYY-MM-DDTHH:MM` and oversize `eta` fall-through; `--file` relative to `cwd` instead of git repo root; missing test coverage for `waiting: "-"`). Graphify reported 2 P2 (`parseLookWhatLine` `indexOf(" | why ")` truncating `what` containing ` | why `; `3 days ago` day-rounding at 60–71 h). Fixed all 3 AI review lows and Graphify's `lastIndexOf(" | why ")` with regression tests (`findRepoRoot` for repo-relative `--file`, updated `DATE_LIKE_RE` + oversize `eta` fail-closed, `waiting: "-"` assertions, ` | why ` in `what`); answered Graphify's `3 days ago` thread explaining that treating `3 days ago` (60–83 h) as 72 h is an intentional fail-closed boundary so an 83 h claim never exceeds `WAITING_CLAIM_MAX_AGE_MS`.
- Final head checks and AI review: see the PR.

## Outstanding / dead ends

- After this PR merges and verifies, sync the matching local fallback update in the downstream repo's `scripts/work-queue.mjs` in a follow-up thread.

## Evidence

- Tests: `scripts/work-queue.test.mjs` (`work-queue.mjs shared queue-file overlap exclusion`, `work-queue.mjs waiting-claim future-wake staleness`).
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-11-work-queue-waiting-claim-dispatch.log`.
