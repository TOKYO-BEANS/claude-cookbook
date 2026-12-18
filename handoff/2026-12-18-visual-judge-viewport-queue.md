# Keep large visual reviews within request limits

## What changed

The daily scan found a reusable way to divide a large page review by
viewport. The new queue item `visual-judge-viewport-batches` asks for a
Codex request planner and a single verdict covering every expected group.
This Change only adds the task. It leaves all visual checks unchanged.

## Verification

The shared runner allows 90 images per request. Its input reader limits
each file to 16 MiB, which still permits several smaller files to exceed
that total together. The queue check compares all 17 previous entries
with the mirror and verifies that the new item is the only addition.

## Outstanding

Use offline examples to measure coverage at the proposed limits of 48
images and 16 MiB combined. Every required view must retain its evidence.
A partial result must never pass, even when the other views pass.

## Dead ends

A count alone misses large images. A limit per file alone misses large
batches. Splitting also needs one shared budget across requests.

## Evidence

See `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs` at
`b9128dc68f1f`, especially `VISUAL_MAX_IMAGES_PER_REQUEST` and
`MAX_VISUAL_IMAGE_BYTES`. The sandbox and release logs belong in
`~/.local/share/claude-cookbook/evidence/2026-12-18-harvest/`.
