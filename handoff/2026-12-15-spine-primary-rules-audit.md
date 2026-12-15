# 15 December 2026: Spine-primary hooks, scripts, recipes, and trust-check sync

## Owner decision (15 December 2026)

- **Date:** 15 December 2026
- **Summary (public repository record; full verbatim dialog and thread IDs are kept in the private `TOKYO-BEANS/spine` handoff):**
  - Owner approved Option 1 across all three Spine-primary audit items:
    - **A1:** Execute all immediate Spine-primary fixes now (Cookbook scripts, hooks, recipes, skills, dispatch agents, and local VPS Cookbook/plugin sync).
    - **A2:** Sync global model-policy line across all three instruction locations and update global `CLAUDE.md` plus trust-check references to Spine (`spine-mirror/main` canonical when present and not behind `HEAD`).
    - **A3:** Pause `stack-atlas-standard-daily` now; keep warm backups (GitHub Team, Depot, Graphify Pro), `.depot/**`, and repository rulesets untouched until the 17 December 2026 post-burn-in Stop #1 review.

## What changed

- **Scripts & hooks fixed for Spine-primary operation (with unit tests):**
  - `plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs` + `scripts/codex-start-check.test.mjs`: resolve canonical remote commit via `commits/spine-mirror/main` first when present and not behind `commits/HEAD` (fallback `commits/HEAD`), and compare the Cookbook marketplace clone against `commits/spine-mirror/main` (fallback `commits/main`) so Spine-landed Cookbook commits exit `0` instead of stale exit `3`. Fail-closed semantics and `INSTRUCTION_FILES`/`SETTINGS_FOLDERS` checks remain unchanged.
  - `plugins/cookbook/hooks/sandbox-route.mjs`, `plugins/cookbook/hooks/sandbox-route-lib.mjs` + `scripts/sandbox-route.test.mjs`: route `TOKYO-BEANS/*` own-repo test runs to Spine's zero-cost local rootless sandbox (`spine-sandbox.mjs --push <dir>`, omitting `-- <command>`) with Depot `sandbox-run.mjs` noted strictly as warm backup on real exit-75 `:ro` volume gaps; replace `gh pr checks` Semgrep hint with Spine Atlas Guard & Dep Watch.
  - `plugins/cookbook/skills/cookbook/scripts/intake.mjs` + `scripts/intake.test.mjs`: add `resolveDefaultBase` preferring `origin/spine-mirror/main` when present and not behind `origin/main` (fallback `origin/main`) in `run()`, include Spine Change landing guidance (`spine bridge submit --wait` + `spine-mirror/main`) in generated briefs and `INBOX_TEXT`.
  - `plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs` + `scripts/worktree-roundtrip.test.mjs`, and `plugins/cookbook/skills/pr-text/meaningful-lines.mjs` + `scripts/meaningful-lines.test.mjs`: prefer `origin/spine-mirror/main` (when present and not behind `origin/HEAD`/`origin/main`) before `origin/HEAD` / `refs/remotes/origin/main`.
  - `plugins/cookbook/skills/cookbook/scripts/provider-guard.mjs` and `plugins/cookbook/hooks/owner-answers-lib.mjs` + `scripts/owner-answers.test.mjs`: stop suggesting `gh pr create`, `baseRef: "origin/main"`, or PR-only handoffs for `TOKYO-BEANS/*` repos; point to Spine Changes (`spine bridge submit --wait` + `spine-mirror/main`) and `origin/spine-mirror/main`, scoping GitHub PR instructions strictly to explicit backup PRs.
  - `plugins/cookbook/skills/stack-updates/scripts/lib/feeds.mjs` + `scripts/stack-updates-feeds.test.mjs`: check `spine-mirror/main` (fallback default `main` on 404) for the `TOKYO-BEANS/claude-cookbook` marketplace feed so `stack-updates` tracks Spine-landed Cookbook commits.
- **Docs, catalog, recipes, skills, and dispatch agents updated:**
  - `CLAUDE.md` (lines 16-20 only; `<!-- stack-atlas-standard:begin ... -->` block untouched): switched own-repo test command from paid Depot `sandbox-run.mjs` to `node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`.
  - `plugins/cookbook/skills/cookbook/SKILL.md` and `plugins/cookbook/catalog.json`: updated map rows and ground rules for Spine-primary landing, Atlas Guard / Dep Watch, Spine direct onboarding, `.spine/**` alongside `.depot/**`, and frozen/warm-backup wording on `sa-*`, `Release Maintenance`, `fast-check`, and `aikido` (keeping all warm-backup entries until 17 Dec Stop #1).
  - Updated 20 recipes (`ci-releases.md`, `fast-merges.md`, `quality-fix.md`, `debugging.md`, `gemini.md`, `codex.md`, `parallel-chats.md`, `work-queue.md`, `intake.md`, `intake-setup.md`, `decision-records.md`, `sandboxes-setup.md`, `sandboxes-claude.md`, `stagehand-update.md`, `scripted-runs.md`, `workflows.md`, `learning-loop.md`, `owner-questions.md`, `architecture-review.md`, `jj.md`, `dispatch.md`), `dispatch-profiles.md`, 3 skills (`pr-text/SKILL.md`, `stack-updates/SKILL.md`, `architecture-review/SKILL.md`), and 2 dispatch agents (`agents/review.md`, `agents/reader-graph.md`, plus `scripts/agents.test.mjs`) to use local `graphifyy` (no hosted Graphify Pro MCP `mcp__graphify__*`) and Spine Changes.
  - Refreshed `plugins/cookbook/compression-manifest.json` via `--update-entry` for every modified Markdown file.

## Verification

- `node scripts/check.mjs --room` and `node scripts/agents.mjs` pass with zero errors and all byte/context-density budgets satisfied.
- Full unit test suite verified via Spine's zero-cost local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push <worktree>`) and Spine Change submission (`spine bridge submit --wait`).
- Live trust check `codex-start-check.mjs claude-cookbook <checkout>` verified exiting `0` after landing and syncing local VPS Cookbook copies and Claude Code plugin cache.

## Outstanding

- Post-burn-in Stop #1 decision on **17 December 2026** governs any retirement of warm-backup GitHub/Depot/Graphify Pro entries from `catalog.json`, `SKILL.md`, and recipes.

## Dead ends

- Initial `spine-sandbox.mjs` test run hit exit `75` (`command runner at maximum concurrency (2)`) while sibling workers ran; retried cleanly once a slot freed.

## Evidence

- Compression manifest & structural checks: `plugins/cookbook/compression-manifest.json`, `node scripts/check.mjs --room`, `node scripts/agents.mjs`.
- Spine Change submission, `spine-mirror/main` sync commit, and Spine local rootless sandbox run output recorded on `TOKYO-BEANS/claude-cookbook`.
