# Bidirectional Claude <-> Gemini model failover & newest-sibling family resolution (9 December 2026)

## Owner decision (9 December 2026)

- **Source thread:** `mcp:97774a4f-b71b-4c24-81f2-e7e0296d05de` ("Cloudflare account audit & recipe improvements")
- **Owner's own words:**
  > "why does this keep happening? when claude is drained or vice versa with gemini they other should automaticly be able to take over? so in this case gemini 4 neon at high and vice versa if it was claude taking over Claude Opus 5.5 at high, and ofcause if a newer sibling to ist family come like opus 5.6 run that at hih and vice versa with gemini."
- **Question as asked (`ask_question`):**
  > "Should I open a dedicated thread to build automatic Claude/Gemini failover and newest-sibling family selection at high (updates CLAUDE.md and codex-start-gate)?"
- **Owner's selection:**
  > "(Recommended) Yes, open a dedicated Cookbook thread to implement bidirectional Claude/Gemini failover and newest-sibling family selection at high"

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs` & `plugins/cookbook/hooks/model-budget-note.mjs`:**
  - Added `parseAntigravity()` and `geminiStatus()` to read live Gemini usage limits (`gemini-5h`, `gemini-weekly`, ignoring `3p-*` buckets) from `~/.t3/caches/antigravity.json` using the existing `readOwnFile` security checks and `<1h` freshness window (never written to signed cache files).
  - Added `resolveModels()` and `DEFAULT_MODELS` to resolve the newest non-legacy flagship sibling at `high` in each allowed family (`claude-opus-*`, `claude-fable-*` at `effort: "high"`, `gemini-*-neon` or default flagship Gemini at `thought_level: "high"`) from `~/.t3/caches/{claudeAgent,antigravity}.json`, deriving labels strictly from regex-validated slugs (never raw JSON `name` strings) and explicitly banning Sonnet, Haiku, Carbon, Hydrogen, Flash, Lite, Mini, Nano, Orchestrator, custom models, and below-high options.
  - Updated `decide()`, `line()`, `advice()`, CLI `--json`, and `model-budget-note.mjs` for bidirectional failover:
    - Claude drained (`>=99%` week/session, no usable reset) + fresh Gemini capacity -> `decision.model === "gemini"`, `decision.held === true`, `decision.target` = newest flagship Gemini high, `decision.failover` (`claudeAgent -> antigravity`, `scope: "tokyo-beans-only"`).
    - Gemini drained (`>=99%` 5h/weekly) + usable Claude capacity (`!held`) -> `decision.failover` (`antigravity -> claudeAgent`, `scope: "all"`) using Claude budget's newest flagship Fable/Opus high.
    - `"wait"` emitted only when Claude is drained and Gemini is also drained or missing/stale `>1h`, or for Claude-only/untrusted jobs.
- **`plugins/cookbook/hooks/codex-start-gate-lib.mjs`:**
  - Unblocked `t3_thread_launch` for `antigravity` (explicit `gemini-*` models only) strictly on checked `TOKYO-BEANS/*` checkouts when `Repository: TOKYO-BEANS/<name>` is declared and `codex-start-check.mjs` passes: allowed workspaces are `existing_worktree` matching the current checkout, `root`/omitted (checking both linked worktree and main checkout root via `realpath`), or `worktree` with `startFromOrigin: true`, `baseRef` in `origin/(main|master|HEAD)`, and fail-closed verification of `.git/config` `[remote "origin"]` URL (`TOKYO-BEANS/<repo>`, rejecting `[include]`/`[includeIf]`/`[url ...]`, case-insensitive duplicates, inline keys, `mirror`, and non-standard `fetch` refspecs). Verified in T3 Code `apps/server/src/mcp/toolkits/project/handlers.ts` that `t3_thread_launch` with omitted `modelSelection` from an active Claude thread inherits `caller.modelSelection` (never `fallbackModelSelection`).
  - Preserved all existing denials for `codex`, non-Gemini/unknown providers, outside repos, forks, `environmentId`, `projectId`, `scratch: true`, unchecked worktrees, symlinks/UNC paths, and unknown fields.
- **Cookbook recipes & manifest:** Updated `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/gemini.md`, and `recipes/gemini-teaming.md` (Spec v2, mechanically checked and independently semantically audited) and refreshed `plugins/cookbook/compression-manifest.json`.
- **Unit tests:** Added unit tests in `scripts/model-budget.test.mjs` and `scripts/codex-start-check.test.mjs` covering `parseAntigravity`, `resolveModels`, bidirectional failover (including `held` + banked reset guard), hook/CLI JSON output, untrusted/stale cache rejection, and `antigravity` `t3_thread_launch` allow/deny matrix including real git origin and linked-worktree checks.
- **Live Spine config (with `agent-changes.md` before/after backups):**
  - Updated live `/home/agent/.claude/CLAUDE.md` line 37 with the 9 December 2026 newest-sibling + bidirectional failover policy (independently audited).
  - Configured `/home/agent/.t3/userdata/settings.json` on Spine (all repo projects are `TOKYO-BEANS/*`): `defaultModelSelection` (`claudeAgent` / `claude-opus-5-5` / `effort: "high"`), cross-provider `fallbackModelSelection` (`antigravity` / `gemini-4-neon` / `thought_level: "high"` — verified supported in T3 Code `packages/shared/src/usageLimits.ts`), and `autoResumeLimitedThreads: true`.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: passed (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`; all 4 updated recipes under 8,500 Read bytes).
- Independent Spec v2 semantic audit (non-author `research` subagent on Gemini 4 Neon High, two rounds): round 1 found 1 HIGH (`held` + banked reset emitting `antigravity -> claudeAgent` failover), 6 MEDIUM, 4 LOW; all fixed and re-audited to PASS (0 HIGH, 0 MEDIUM, 0 LOW) across all 4 recipes and live `/home/agent/.claude/CLAUDE.md`.
- Live check on Spine (`node plugins/cookbook/skills/cookbook/scripts/model-budget.mjs --json`): correctly detected Claude week 99% spent and Gemini 5h 10% / weekly 32%, returning `decision.model: "gemini"`, `decision.held: true`, `decision.target.model: "gemini-4-neon"`, and `decision.failover.scope: "tokyo-beans-only"`.
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in Depot sandbox via `sandbox-run.mjs` (recorded on PR).

## Outstanding

- Mirror the updated global `CLAUDE.md` line 37 to `TOKYO-BEANS/machine-setup` (`claude/CLAUDE.md`) via PR and sync laptop (`mk-ThinkPad-T14-Gen-4`) `/home/mk/.claude/CLAUDE.md` (keep `antigravity` disabled per-project on any non-`TOKYO-BEANS/*` laptop repo if enabling cross-provider `fallbackModelSelection` there).
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-09-bidirectional-model-failover/release-<sha>.log`.

## Dead ends

- Cross-provider `t3_thread_configure` during an active turn remains rejected by T3 Code (`invalid_request`), so automatic cross-provider takeover uses `t3_thread_launch` + `settle` instead.

## Evidence

- Spine live config before/after backups (`CLAUDE.md` and `settings.json`): `~/.local/share/claude-cookbook/agent-changes/2026-12-09/bidirectional-model-failover-1330/`
- Release verification log (post-merge): `~/.local/share/claude-cookbook/evidence/2026-12-09-bidirectional-model-failover/release-<sha>.log`
