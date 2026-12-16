# Work-queue canonical baseRef resolution and landMode (16 December 2026)

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:**
  - Exported `CANONICAL_MIRROR_REF` (`origin/spine-mirror/main`), `FALLBACK_MAIN_REF` (`origin/main`), and `resolveCanonicalBaseRef({ repoDir, spawnFn })`, returning `origin/spine-mirror/main` when present and not behind `origin/main` (via `git rev-parse --verify` + `git merge-base --is-ancestor`, failing safe on missing dir, NUL bytes, spawn errors, or signal-killed git processes), otherwise falling back to `origin/main`.
  - Updated `pickNextSlice()` to resolve target checkouts via `repoDir` (direct repo-name match gated on `.git`, T3 `<root>/<repo>/<worktree-id>` layout, `remote.origin.url` match for arbitrarily named checkouts, `workRoot`, or sibling checkout), honor optional `baseRef` override with strict git-ref validation, and emit `launchHint.workspaceStrategy` (`{ type: "worktree", baseRef, startFromOrigin: true }`) alongside top-level `startFromOrigin: true` and `launchHint.landMode` (`"spine-change"` for non-Stack-Atlas `TOKYO-BEANS/*` repos, `"github-pr"` otherwise).
  - Exported `formatNextText()` and surfaced `workspaceStrategy` (`baseRef`, `startFromOrigin`) and `landMode` (`spine-change` Spine Change commands vs `github-pr`) in its launch output.
  - Added optional `--repo-dir`, `--work-root`, and `--base-ref` flags on CLI `next` (rejected on other subcommands and on empty/NUL/invalid values), with `inferredRepoDir` prioritizing `findRepoRoot(dirname(filePath))`, then `findRepoRoot(cwd)`, before non-git `docs/..` fallback.
- **`plugins/cookbook/skills/cookbook/recipes/work-queue.md` & `plugins/cookbook/compression-manifest.json`:**
  - Documented `--repo-dir`/`--work-root`/`--base-ref`, `resolveCanonicalBaseRef`, `launchHint.workspaceStrategy`, `launchHint.landMode`, and `formatNextText` within the 8,500-byte Read budget (`8473 / 8500` bytes).
  - Completed independent Spec v2 semantic audit and code review (`research` subagent: Spec v2 PASS with 0 HIGH/MEDIUM; addressed 1 MEDIUM and 3 LOW code findings) and refreshed only `skills/cookbook/recipes/work-queue.md` in `plugins/cookbook/compression-manifest.json`.
- **`scripts/work-queue.test.mjs`:**
  - Added unit and real-git regression tests covering `resolveCanonicalBaseRef` (ahead/equal/behind/missing/main-missing/errors/signals/invalid dirs), T3 worktree and arbitrary-dir origin matching, non-git `docs/work-queue.json` fallback to `cwd` / `--work-root`, `launchHint.workspaceStrategy`/`startFromOrigin`/`landMode` for own-org vs external vs Stack-Atlas repos, `formatNextText`, and CLI `--repo-dir`/`--work-root`/`--base-ref` validation.
- **`docs/work-queue.json`:**
  - Marked `work-queue-canonical-baseref-and-landmode` `done` atomically inside this Spine Change.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`, `recipes/work-queue.md: 8473 / 8500`.
- `node --test scripts/work-queue.test.mjs`: 56/56 pass, 0 fail.
- `$0/run` Spine local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`): full Cookbook suite verified before Spine Change submit.
- Landed via FREE Spine Change (`spine bridge submit --wait` + `bridge sync --push-mirror --mirror-remote origin --mirror-branch spine-mirror/main`) with Spine CI, Atlas Guard, and AI Change Reviewer.
- Post-land release verification log written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-16-work-queue-canonical-baseref-and-landmode/release-<sha>.log`.

## Outstanding

- None.

## Dead ends

- Duplicate auto-dispatched thread (`mcp:launch:6145b9755fb1d9439840c8c5fbe1042fbdd57cf314ce7a84ded17968596f81ec`) stood down without edits after seeing this thread's live board claim.

## Evidence

- Spine local rootless sandbox run, Spine Change CI / Atlas Guard / AI review, and mirror sync recorded on Spine (`spine.nofix.dev`).
- Post-land release log: `~/.local/share/claude-cookbook/evidence/2026-12-16-work-queue-canonical-baseref-and-landmode/release-<sha>.log`.
