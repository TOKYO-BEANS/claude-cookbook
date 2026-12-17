# 17 December 2026 — Active Spine claims in the work queue

## What changed

Queue slice `work-queue-spine-active-claims` is complete in this Change.
Use `next --spine-claims` or `SPINE_WORK_QUEUE_CLAIMS=1` to include live
symbol claims. The queue groups files by repository and Change, skips
released claims and keeps lane counts unchanged. A missing or offline
CLI produces a warning and leaves the board and in-progress checks active.
`--spine-claims-json <path>` replaces the lookup for deterministic runs.

## Verification

The live endpoint returned an empty list. A live queue read skipped both
board-held slices. Sandbox tests cover file conflicts, grouping, lane
counts, missing or broken CLIs, partial responses and fixture precedence.
The queue validated and the unchanged recipe had 10 bytes to spare.

## Outstanding

The separate release verifier tracks GitHub main. Use the Spine proof
and mirror tree to verify this Change.

## Dead ends

The local development CLI lacked the claims command. The installed
mirror supported it, so discovery checks that location first.
Two final sandbox submissions timed out in the shared runner queue
before tests started. Both timeout logs are in the evidence directory.

## Evidence

`~/.local/share/claude-cookbook/evidence/2026-12-17-work-queue-spine-active-claims/`
holds `sandbox.log`, the Spine submission and proof, and the post-land
`release.log`.
