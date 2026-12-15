# Work-queue slice-ID board claims and normalized raw quota telemetry (15 December 2026)

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:**
  - Exported fail-closed `parseSliceAreaTag(value)` supporting explicit `slice:<id>` and `slice/<id>` board-claim tags (normalized lowercase against `ID_RE`; rejects bare `slice`, empty IDs, wildcards, nested paths like `slice/a/b`, leading/trailing slashes, backslashes, and non-`ID_RE` tokens).
  - Reserved `slice` and `slice/*` out of queue item `areas` in `validateQueue()` (non-reserved lookalikes such as `slices`, `slice-tools`, and `cookbook/slice` remain valid).
  - Updated `findBoardOverlaps()`, `claimOwnsItem()`, and board ingestion (`parseBoardLookOutput` / `normalizeBoardClaims` via `normalizeBoardArea`) to match explicit `slice:<id>` / `slice/<id>` tags strictly by exact normalized `item.id` within the same repo (or unset repo for overlap checks; strict same-repo in `claimOwnsItem`, preventing cross-repo ID collisions from blocking or hiding unclaimed `in-progress` slices), never prefix-matched and never falling through to generic `slice` area-prefix overlaps, deduplicating to `slice:<id>`, so code-done waiting lanes can release shared `ownedFiles` while preventing duplicate launches and holding zero active working lanes.
  - Exported `extractQuotaUsageRaw(raw)` preserving validated finite non-negative usage fields (`usage.week.used`, `usage.week.resetsAt`, `usage.fable.used`, `gemini.usage.week.used`, `gemini.usage.session.used`, normalizing `-0` to `0` and stripping extra/invalid fields) on `interpretBudget(raw).raw` (omitted when none are present) so status dashboards read normalized telemetry from one place.
- **`plugins/cookbook/skills/cookbook/recipes/work-queue.md` & `plugins/cookbook/compression-manifest.json`:**
  - Documented reserved `slice`/`slice/*` areas, exact `slice:<id>`/`slice/<id>` board-claim matching and waiting-lane ownership, and `interpretBudget(raw).raw` within the 8,500-byte Read budget (`8491 / 8500` bytes).
  - Completed independent Spec v2 semantic audit (`research` subagent: PASS, 0 HIGH, 0 MEDIUM) and refreshed only `skills/cookbook/recipes/work-queue.md` in `plugins/cookbook/compression-manifest.json`.
- **`scripts/work-queue.test.mjs`:**
  - Added unit, edge-case, and seeded property tests covering `parseSliceAreaTag`, reserved `slice`/`slice/*` validation, exact vs prefix non-overlap, malformed tag non-fallthrough (including through `normalizeBoardClaims`), code-done waiting-lane accounting (`pickNextSlice` / `countQueueActiveLanes` / `claimOwnsItem`), and `extractQuotaUsageRaw` / `interpretBudget().raw` normalization.
- **`docs/work-queue.json`:**
  - Marked `work-queue-slice-id-claims-and-quota-raw` `done` atomically inside the PR before merge.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: verified clean (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`).
- Independent Spec v2 semantic audit and code review (`research` subagent): PASS (0 HIGH, 0 MEDIUM; addressed both LOW items: `normalizeBoardArea` ingestion alignment and manifest refresh).
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs`: recorded on the PR.
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-15-work-queue-slice-claims-and-quota-raw/release-<sha>.log`.

## Outstanding

- None.

## Dead ends

- None.

## Evidence

- Depot sandbox test run, GitHub Actions CI checks (`test`, `codeql`, `semgrep`), and head-commit `ai-review` recorded on the PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-15-work-queue-slice-claims-and-quota-raw/release-<sha>.log`.
