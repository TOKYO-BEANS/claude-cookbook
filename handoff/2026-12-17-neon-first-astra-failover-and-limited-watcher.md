# 2026-12-17: Neon-first Codex Astra failover, mid-run `! Limited` watcher, and Astra concurrency guard

## Owner decision

- **Date:** 17 December 2026
- **Source thread:** `fa54acbf-883f-4950-a2e7-6c1c80d01a03` (dispatched to `mcp:ee5eda18-24a2-4ea3-be22-a39bb571c605`, "Cookbook: auto-failover limited Astra threads to Neon high")
- **Owner's words:**
  > so it till happens a lot and really basicly everytime we run astra in a thread or multiple it runs out of usage fast, that is fine but it is not fine that it dosnt catch it and switch over to either claude or neon, i prefer neon?
  > just happened 3 times just now
- **Standing rule:**
  1. When OpenAI Codex (`gpt-*-astra`) is drained (`>=99%` 5h/weekly) or hits a mid-run usage limit (`! Limited`) on verified `TOKYO-BEANS/*` repositories, fail over to **Gemini flagship high** (`gemini-4-neon`, `thought_level: "high"`) **first**, then **Claude flagship high** (`claude-fable-5-2` / `claude-opus-5-5`, `effort: "high"`) **second**.
  2. Automatically catch and recover usage-limited (`! Limited` / `failure.class: "usage_limit"`) top-level T3 Code threads across all three providers while preserving strict `TOKYO-BEANS/*` trust boundaries (`codex-start-check.mjs`), anti-loop termination, and zero below-flagship fallbacks.

## What changed

- **Neon-first Codex/Astra failover (`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`, `chg_102ece4d2c4e`):**
  - Flipped `byFit.astra` and `decide({ fit: "astra" })` failover order from `codex -> claude -> gemini` to `codex -> gemini -> claude` (`scope: "tokyo-beans-only"` for Gemini).
  - Updated general `cdx.drained` failover target on `standard`/`hard` fits and `line()`/`advice()` text to prefer Gemini flagship high before Claude when Gemini has capacity.
- **Anti-stampede Codex concurrency cap (`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`, `chg_102ece4d2c4e`):**
  - Added `DEFAULT_MAX_CODEX_LANES = 1` and `--active-codex-lanes` / `--max-codex-lanes` flags to `selectTeammate()`, `pickNextSlice()`, and `next` CLI so concurrent Astra queue dispatches cap at 1 lane by default and spill to Gemini flagship high first, else Claude high (or wait with explicit concurrency-cap reason).
- **Zero-AI-quota mid-run `! Limited` failover watcher (`plugins/cookbook/skills/cookbook/scripts/limited-failover/`):**
  - Added pure decision core (`core.mjs`, `chg_6649b4fa5b87`), thin SQLite/T3 CLI runner (`limited-failover.mjs`, `chg_0a0e741c44d3`, symlink `realpathSync` fix `chg_e3fb09495ed2`), and systemd user unit templates (`limited-failover.service`, `limited-failover.timer`) alongside `scripts/idle-chats/`.
  - Installed launcher symlink `~/.local/bin/limited-failover.mjs` and enabled 1-minute `limited-failover.timer` on Spine after owner approval below.
  - Reads T3 Code `statev2.sqlite` (read-only) and cached `model-budget.mjs` readings (`cacheOnly: true`); detects `usage_limit` / `usageLimitExceeded` / `limitRecovery` failures while explicitly ignoring `provider_error`, `permission_error`, `transport_error`, settled, archived, pinned (`❓`), future-snoozed, subagent, or active threads.
  - Enforces fail-closed `TOKYO-BEANS/*` scope (excludes outside/untrusted repos, `TOKYO-BEANS/Stack-Atlas`, `--claude-only`, security audits, `sa-*`, and `texts/`; excludes `--no-codex` and scripted vetting from Codex), runs `codex-start-check.mjs <repo> <checkoutDir>` before any non-Claude switch, performs a second-look TOCTOU re-read of `statev2.sqlite`, executes in-place `t3 thread configure` + `t3 thread send` (preserving worktree/branch and T3's native `full_thread_summary` context handoff), enforces per-run idempotency, global/per-thread cooling exclusions until `resetAt`, and a hard cap of 2 failovers per thread per 4-hour window, and logs each switch plus 1-step `undoCmd` to `~/.local/share/claude-cookbook/limited-failover/log.jsonl`.
- **Recipes & compression manifest:**
  - Updated `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/codex.md`, `recipes/intake.md`, and `recipes/work-queue.md` under Spec v2, passed independent semantic audit (0 HIGH/MEDIUM drift), and refreshed `plugins/cookbook/compression-manifest.json` for those five entries.
- **Tests & property invariants:**
  - Updated `scripts/model-budget.test.mjs`, `scripts/intake.test.mjs`, and `scripts/work-queue.test.mjs`.
  - Added `scripts/limited-failover.test.mjs` (sanitized 3-thread concurrent Astra incident replay, SQLite end-to-end, `codex-start-check` fail-closed, TOCTOU, idempotency, audit/undo log).
  - Extended `scripts/property-invariants.test.mjs` with Neon-first Astra failover invariants and full `fast-check` properties for `limited-failover.mjs`.

## Outstanding

- **Global rules alignment (`~/.claude/CLAUDE.md` line 41):** Owner skipped updating `~/.claude/CLAUDE.md` during post-land confirmation (17 Dec 2026, chat `mcp:ee5eda18-24a2-4ea3-be22-a39bb571c605`, "Cookbook: auto-failover limited Astra threads to Neon high"). Left untouched; Cookbook scripts (`model-budget.mjs`, `work-queue.mjs`, `limited-failover.mjs`) and recipes already enforce Neon-first Codex failover.
- **Post-land owner decision (17 Dec 2026, chat `mcp:ee5eda18-24a2-4ea3-be22-a39bb571c605`, "Cookbook: auto-failover limited Astra threads to Neon high"):**
  - Q1: "Enable the new 1-minute limited-failover systemd user timer on Spine so stuck `! Limited` threads automatically switch to Gemini 4 Neon high (or Claude high)?" -> Answer: `(Recommended) Enable the 1-minute limited-failover timer on Spine`. Done and verified live (`limited-failover.timer` enabled, active, next tick 59s, `limited-failover.service` finished cleanly with `limited-failover: no limited threads`).
  - Q2: "Update line 41 of `~/.claude/CLAUDE.md` so the global rule matches Neon-first Codex failover (Gemini 4 Neon high first, then Claude high) with an agent-changes restore backup?" -> Answer: `User Skipped`. Left `~/.claude/CLAUDE.md` untouched.
- **Stale GitHub backup PR #394 (`t3/three-provider-routing-failover`):** Confirmed superseded by `origin/spine-mirror/main` (already contains `handoff/2026-12-15-three-provider-routing-gpt-6-3-astra.md` and 3-provider routing); left untouched under the Spine-primary GitHub freeze.

## Dead ends

- **Creating a new worktree thread via `t3 thread start` CLI for `! Limited` recovery:** `t3 thread start` only supports `--worktree <base>` (new worktree), not re-binding an existing worktree, and creates duplicate sidebar rows. Proved from live `statev2.sqlite` (`orchestration_v2_projection_context_handoffs`) that once a `! Limited` turn fails (`status: "failed"`), `t3 thread configure` + `t3 thread send` works cross-provider in-place, preserves the exact worktree/branch/claims, and triggers T3's native `full_thread_summary` handoff.
- **Relying solely on T3 provider cache JSONs for mid-run exclusion:** T3 refreshes `codex.json` / `antigravity.json` every 1–5 minutes, so right after a mid-turn `usage_limit` error the cache can temporarily still show capacity. Solved by excluding `failedProvider` and recording globally observed `resetAt` limits across threads in `state.json`.

## Verification

- Mechanical & strict density checks: `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` passed (0 hard errors, 0 drift, 0 bloat).
- Full test suite in Spine rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`): all tests passing (including `scripts/limited-failover.test.mjs` and `scripts/property-invariants.test.mjs`).
- Live `--dry-run --json` via symlink `~/.local/bin/limited-failover.mjs` against Spine's production `~/.t3/userdata/statev2.sqlite`: clean exit `0` (`actions: []`, zero currently stuck `! Limited` threads).
- Systemd user timer live verification (`systemctl --user enable --now limited-failover.timer`, `systemctl --user start limited-failover.service`): `limited-failover.timer` active (every 1m), `limited-failover.service` succeeded (`limited-failover: no limited threads`).
- Post-land release maintenance evidence: `~/.local/share/claude-cookbook/evidence/2026-12-17-limited-failover/release-check.json` (Spine tip `c984ee8`, proof #304, `fsckVerified: true`, `treeVerified: true`; GitHub `origin/main` frozen per Spine-primary, `collector.mjs` returned `events: [], problems: []`).

## Evidence

- Root-cause audit (17 Dec 2026): T3 `statev2.sqlite` showed 15 historical `codex` `failure.class: "usage_limit"` (`usageLimitExceeded`) failures, plus 10 short supervisor runs and 3 concurrent own-repo work threads exhausting Codex's 5h pool in ~15 minutes; all 3 threads were already switched to Gemini 4 Neon high (1 completed and settled, 2 running; 0 stuck `! Limited` threads remained).
- Independent semantic compression audit on all 5 updated recipes: PASS (0 HIGH, 0 MEDIUM drift).
- Post-land release maintenance record written under `~/.local/share/claude-cookbook/evidence/` (see `release-maintenance` run after Spine landing).
