# Work queue: `.git`-suffix repo guard, shared atomic I/O, waiting claims hold no lane (10 December 2026)

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic queue tooling only).
- **Queue slice:** `harden-work-queue-repo-guard-and-atomic-io`, marked `done` in `docs/work-queue.json` in this PR.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-10-work-queue-repo-guard-waiting-lanes.log` (written by post-merge `release-maintenance`).
- **Started by:** a coordinator chat's queue brief (10 December 2026). No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:
  - **`.git`-suffix bypass closed.** Before, `TOKYO-BEANS/Stack-Atlas.git` passed validation because the protected-repo check compared the raw string. New `stripGitSuffix` / `normalizeRepo` remove every trailing `.git` (any case). `isValidRepo` rejects any segment ending in `.git`; `isStackAtlasRepo` compares the normalized name, and validation now checks it first, so `Stack-Atlas.git` gets the "protected" error. Same-repo claim matching (`sameRepo`, `countQueueActiveLanes`) compares normalized names. An `ownedFiles` path segment `stack-atlas.git` is rejected like `stack-atlas`.
  - **Shared atomic I/O.** The inline bounded reader and temp-file + rename writer are gone. `safeReadRegularFile` wraps `lib/atomic-io.mjs` `safeReadRegularFileNoFollow`; `writeJsonAtomic` keeps its non-regular-target refusal, 1 MiB cap and mode preservation, then calls `writeFileAtomic` (`.work-queue` temp prefix, `fsync`, parent dirs `0o755`). Error texts kept, so callers and old tests are unchanged.
  - **Waiting board claims hold no lane (live bug).** `next` reported `cap-reached` while parked or snoozed chats filled the lane count. `parseBoardLookOutput` and `normalizeBoardClaims` now record `state` (`working` / `waiting`, from the look header word and a non-empty `waiting` field; new `claimState` helper). `countQueueActiveLanes` skips waiting claims. An `in-progress` item is left out only when a working claim overlaps it or a waiting claim owns it (new `claimOwnsItem`: same repo plus an exact area tag or an overlapping owned file), so a loosely overlapping parked chat cannot hide an unclaimed item. Waiting claims stay in `boardClaims`, so `findBoardOverlaps` still blocks re-launching a parked slice. `next` output adds `waitingBoardClaims`.
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: documents the `.git` rule and that waiting claims block overlap but hold no lane. Manifest refreshed after an independent semantic audit.
- `scripts/work-queue.test.mjs`: 9 new tests: `.git` rejection (repo, Stack-Atlas, path segment, same-repo matching), shared-lib usage plus dir/missing/mode cases, working vs waiting parsing, lane count with overlap still blocked, cap from working lanes only.

## Verification

- Local `node --test scripts/work-queue.test.mjs`: 32 pass, 0 fail (before the sandbox rule hook stopped further local runs).
- `node scripts/check.mjs --room`: `Cookbook check passed.`
- Independent non-author semantic audit of the recipe edit: 0 HIGH/MEDIUM, 1 LOW (say overlapped `in-progress` items hold no lane either), fixed; then only this recipe's manifest entry was refreshed. `context-density-check --strict`: `drift_or_new=0`.
- Depot sandbox full suite (`39prx73g29ptfs2`, 15.4 s at 4 vCPU): `npm ci --ignore-scripts && npm test` -> `tests 1029, pass 1026, fail 0, skipped 3`.
- PR #365 review round 1 (head `6f5b5ca`): the AI review's 1 medium (a loose cross-repo waiting claim hid unclaimed `in-progress` items) and Graphify's 2 test findings (source-text check too broad; lane assertion dropped the file claim) were all fixed in `4d5d3a0` with the new test `still counts an unclaimed in-progress item that a waiting claim only loosely overlaps`. The recipe wording was re-audited (1 LOW, fixed). Depot sandbox (`ldnmqpvnvksmsdf`): `tests 1030, pass 1027, fail 0, skipped 3`.
- Final head checks and AI review: see the PR.

## Outstanding / dead ends

- None.

## Evidence

- Tests: `scripts/work-queue.test.mjs` (`work-queue.mjs .git-suffix repository guard`, `work-queue.mjs waiting board claims and activeLanes`, `work-queue.mjs safe atomic I/O`).
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-10-work-queue-repo-guard-waiting-lanes.log`.
