# Three-provider routing with GPT-6.3 Astra and 3-way quota failover (15 December 2026)

## Owner decisions (15 December 2026)

- **Source chat:** `mcp:launch:033184d01c75e7153c43b6c57e2ccd4c91a018e2a8cf3b10416392c81eaa8473` (dispatched from Inbox thread `cb99a8a1-c9c9-4364-a9b8-e535b1799dc1`, "OpenAI’s Return to the Mix").
- **Context:** OpenAI released **GPT-6.3 Astra** on 11 December 2026 (1.05M context window, 3x ChatGPT subscription usage vs GPT-6.2 Astra, native audio/video understanding in ChatGPT/API, 24-hour Persistent reasoning mode, 67.3% Terminal-Bench 4.1, 89.6% Vals Code Migration v1.1) and bundled it as the default model in Codex CLI `0.177.3`/`0.177.4` (already installed on Spine as `codex-cli 0.177.4` with `hooks = true` stable `PreToolUse` support and live quota telemetry in `~/.t3/caches/codex.json`: 8% 5-hour session, 1% weekly, 1 banked reset). Meanwhile Claude's weekly quota was 100% spent until Thursday 17 December 11:00 CET, and Inbox had stalled on the owner's YouTube link (`https://www.youtube.com/watch?v=yvVo3eq0UKE`) because `recipes/video.md` forbade external YouTube downloads on Gemini and forced `--claude-only`.
- **Question 1 as asked (`ask_question`):**
  > "1. How should GPT-6.3 Astra (Codex) fit into our model policy and routing? Option 1 wins because it puts your 3x ChatGPT Astra pool (currently 1% weekly used, with 1 banked reset) to work on hard own-repo coding and refactors right away and stops Claude from hitting 100% mid-week, while keeping untrusted/security/Claude-only work strictly on Claude; Option 2 keeps a simpler two-primary setup at the cost of leaving most of your Astra weekly quota unused until Claude or Gemini runs dry."
- **Options offered for Q1:**
  1. `"(Recommended) Make GPT-6.3 Astra a full peer on our own repos (hard coding, refactors, long runs, consults) with 3-way quota failover"`
  2. `"Keep Gemini Neon and Claude as primaries; add GPT-6.3 Astra for automatic failover and upgraded consults only"`
  3. `"Keep Codex for read-only second-opinion consults only (just upgrade it to GPT-6.3 Astra)"`
  4. `"Not now"`
- **Owner's answer to Q1 (verbatim):**
  > "(Recommended) Make GPT-6.3 Astra a full peer on our own repos (hard coding, refactors, long runs, consults) with 3-way quota failover"
- **Question 2 as asked (`ask_question`):**
  > "2. Should we relax the video rule that caused today's failover stall on your YouTube link? Option 1 wins because it stops Inbox from freezing on public YouTube links when Claude is spent—and lets us watch your link right now—while keeping untrusted code checkouts, forks, and package vetting strictly Claude-only; Option 2 avoids stalls on talk videos while limiting media downloads, though visual-only demos still wait for Claude."
- **Owner's answer to Q2 (verbatim):**
  > `User Skipped` (not approved; `recipes/video.md` kept 100% intact and `https://www.youtube.com/watch?v=yvVo3eq0UKE` was NOT downloaded).
- **Question 3 as asked (`ask_question`):**
  > "3. Should we fix the remaining Inbox and work-queue failover block when Claude is drained, and enable Codex hooks? Option 1 wins because it eliminates the last stall where a Claude-hosted Inbox or work-queue lane cannot hand fresh own-repo branches to Gemini or Astra (since origin/main comes straight from GitHub and the new chat still runs codex-start-check first), while adding mechanical PreToolUse guardrails in Codex 0.177.4; Option 2 keeps the stricter gate untouched at the cost of still needing a Gemini/Codex-hosted Inbox or manual relay when Claude hits 99%."
- **Owner's answer to Q3 (verbatim):**
  > `User Skipped` (not approved; `hooks/codex-start-gate-lib.mjs` fresh-worktree cross-project restriction kept intact).

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`:**
  - Added `codex` (`gpt-6.3-astra`, `options: { reasoningEffort: "high" }`) to `DEFAULT_MODELS` and `"astra"` to `FITS` (`standard|hard|neon|astra`).
  - Added `parseCodex`, `codexStatus`, and `pickCodexFlagship` (`^gpt-\d+(?:[.-]\d+)*-astra$`, auto-upgrading newer Astra siblings while rejecting `sol`/`terra`/`luna`/`mini`/`nano`, custom, legacy, or non-high models), reading `~/.t3/caches/codex.json` via the same `O_NOFOLLOW` / owner-uid / sole-group `readOwnFile` check as `antigravity.json`.
  - Implemented 3-way routing and automatic failover in `decide()`, `line()`, `advice()`, `unknownLine()`, and exit-1 unknown-Claude JSON output:
    - Everyday `TOKYO-BEANS/*` (`--fit neon`): Gemini 4 Neon high -> GPT-6.3 Astra high -> Opus 5.5 high.
    - Hard own-repo coding/refactors/long runs (`--fit astra`): GPT-6.3 Astra high -> Fable 5.2 / Opus 5.5 high -> Gemini 4 Neon high.
    - Claude drained (`>=99%`): own-repo `hard` fails over to GPT-6.3 Astra high first (else Gemini 4 Neon high); own-repo `standard` fails over to Gemini 4 Neon high first (else GPT-6.3 Astra high); all peer targets carry `scope: "tokyo-beans-only"`.
    - Wait only when all eligible providers are drained/missing/stale `>1h`, computing earliest reset across drained providers (`claudeUntil`, `geminiUntil`, `codexUntil`).
- **`plugins/cookbook/hooks/model-budget-note.mjs`:**
  - Passed `codex: r.codex?.usage ?? null` to `decide()` and extended session dedup keys (`peerModel`, `cdxState`, `shownFamilies`, `customSlugs`, `waitDrained`) so Claude Code sessions receive 3-provider routing and Claude->Codex failover notices without exposing figures.
- **`plugins/cookbook/skills/cookbook/scripts/intake.mjs` & `plugins/cookbook/hooks/intake-lib.mjs`:**
  - Added `--fit astra` across `planLaunch`, `planHere`, `lintBrief`, `INBOX_TEXT`, `INTAKE_NOTE`, and `FAST_NOTE`.
  - Updated `planLaunch` for 3-provider failover (Claude drained `hard`/`astra` -> Codex Astra first, `standard`/`neon` -> Gemini Neon first; Claude intake still relays through Opus under `codex-start-gate`; `--claude-only` forbids both `neon` and `astra` and never routes to Gemini or Codex; unknown Claude with any drained peer and no ready peer waits instead of launching blind).
- **`plugins/cookbook/hooks/codex-start-gate-lib.mjs`:**
  - Added symmetric `plainlyCodex` (`codex` + explicit `gpt-*-astra` flagship only) alongside `plainlyAntigravity` for same-checkout `t3_thread_launch` 3-way failover on this exact checked `TOKYO-BEANS/*` checkout after `codex-start-check.mjs` passes. Fresh `type: "worktree"`, non-Astra slugs, cross-project, cross-machine, and scratch launches remain strictly denied (honoring Q3 skip).
- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`:**
  - Added `"codex"` to `VALID_PREFERRED_TEAMMATES` and `VALID_CALLERS` (forbidding `preferredTeammate: "codex"` on non-`TOKYO-BEANS/*` repos).
  - Extended `extractQuotaUsageRaw`, `interpretBudget`, `selectTeammate`, and `pickNextSlice` (`base.budget` `codexAvailable`/`codexModel`/`codexWhy`) for 3-way failover (`auto`: Gemini -> Codex -> Claude; `codex`: Codex -> Gemini -> Claude; `gemini`: Gemini -> Codex -> Claude; `caller: "claude"` and external repos remain strictly Claude-only).
- **Cookbook map, catalog, recipes & manifest:**
  - Updated `plugins/cookbook/skills/cookbook/SKILL.md`, `plugins/cookbook/catalog.json` (`codex` promoted from `trial` to `active`), and 14 recipes (`model-budget.md`, `model-budget-setup.md`, `codex.md`, `codex-decisions.md`, `codex-consult.md`, `codex-limits.md`, `codex-setup.md`, `gemini.md`, `gemini-teaming.md`, `intake.md`, `intake-fast-path.md`, `work-queue.md`, plus Spine-primary shipping/zero-spend freeze in `ci-releases.md` and zero-flag `spine-sandbox.mjs` usage in `sandboxes.md`), leaving `recipes/video.md` untouched.
  - Passed independent Spec v2 semantic audits and code/security review (`PASS: 0 HIGH, 0 MEDIUM`) and refreshed only the 15 audited entries in `plugins/cookbook/compression-manifest.json`.
- **Unit & property tests:**
  - Extended `scripts/model-budget.test.mjs`, `scripts/intake.test.mjs`, `scripts/codex-start-check.test.mjs`, `scripts/work-queue.test.mjs`, and `scripts/property-invariants.test.mjs` (seeded `fast-check` invariants over 3-provider routing, banned non-flagship slugs, and fail-closed gates).
- **Live Spine config (applied post-land with `agent-changes` backup):**
  - Update `/home/agent/.claude/CLAUDE.md` line 39 (Model policy) for 3-provider flagship routing including GPT-6.3 Astra (`high`/`xhigh`/`persistent`) and 3-way failover (preserving the existing 15 December `stack-updates` scripted vetting clause; backup in `~/.local/share/claude-cookbook/agent-changes/2026-12-15/three-provider-routing/`).
  - Update `~/.codex/config.toml` default `model = "gpt-6.3-astra"` (from `gpt-6-astra`), re-run `intake.mjs setup /home/agent/work/inbox`, and sync `/home/agent/.claude/plugins/marketplaces/claude-cookbook` to the Spine-landed tip.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`; all files within byte limits (`SKILL.md` 13977/14000, `work-queue.md` 8487/8500, `gemini.md` 8482/8500, `ci-releases.md` and `sandboxes.md` under 8500).
- Independent Spec v2 semantic audits & code/security review: routing batch (`research` subagent `3b42b3f0-c56b-4827-b5ea-5da820618169`) reached `PASS (0 HIGH, 0 MEDIUM)` after Round 2; `ci-releases.md` and `sandboxes.md` Spine-primary edits independently audited before manifest refresh.
- Full test suite verified via free zero-flag Spine sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`, `USD 0/run`, omitting `-- <command>`) and landed via Spine Change (`bridge submit --wait` -> `bridge sync --push-mirror --mirror-remote origin --mirror-branch spine-mirror/main`), leaving pre-flip GitHub PR #394 untouched.
- Post-land verification log written at `~/.local/share/claude-cookbook/evidence/2026-12-15-three-provider-routing/release-<sha>.log`.

## Outstanding

- **External YouTube rule (`recipes/video.md`, Q2 skipped) & `https://www.youtube.com/watch?v=yvVo3eq0UKE`:** Owner skipped Q2, so `recipes/video.md` stays Claude-only for external YouTube downloads and `yvVo3eq0UKE` remains unwatched until either Claude resets (Thursday 17 December 11:00 CET) or owner approves relaxing `recipes/video.md`.
- **`codex-start-gate` fresh-worktree cross-project launch & Codex `PreToolUse` hooks (Q3 skipped):** Owner skipped Q3, so Claude-hosted Inbox/work-queue lanes still require a 1-turn Opus relay (or Gemini/Codex-hosted Inbox) when launching non-Claude peers into fresh worktrees.
- **Laptop (`mk-ThinkPad-T14-Gen-4`) & `TOKYO-BEANS/machine-setup` sync:** Mirror the updated `/home/agent/.claude/CLAUDE.md` line 39 into `TOKYO-BEANS/machine-setup` (`claude/CLAUDE.md`) and sync `/home/mk/.claude/CLAUDE.md`, `/home/mk/.codex/config.toml` (`model = "gpt-6.3-astra"`), and Inbox instruction files on the laptop once sibling thread `8f804b93-b146-4ef3-bae4-bb209a9f8932` completes the ThinkPad Codex CLI update (`0.173.0` -> `0.177.4`).

## Dead ends

- Passing custom `-- <command>` to `bin/spine-sandbox.mjs --push .`: exited `75` (`no trusted command runner profile authorizes image 'node:26.15.0-trixie@...' and requested command`). Resolved by invoking zero-flag `node /home/agent/work/spine/bin/spine-sandbox.mjs --push .` (omitting `-- <command>`) and documented in `recipes/sandboxes.md`.
- Pre-flip GitHub PR #394 (`TOKYO-BEANS/claude-cookbook#394`): paused and left untouched after the 15 December Spine-primary flip so Depot CI and Graphify Pro stay at `USD 0/day`; superseded by the Spine Change landed and mirrored to `spine-mirror/main`.

## Evidence

- Zero-flag Spine sandbox test run, Spine Change proof verdict, live Gemini 4 Neon AI Change Reviewer pass, and `spine-mirror/main` sync recorded on Spine.
- Live Spine `CLAUDE.md` & `config.toml` backups: `~/.local/share/claude-cookbook/agent-changes/2026-12-15/three-provider-routing/`.
- Post-land release log: `~/.local/share/claude-cookbook/evidence/2026-12-15-three-provider-routing/release-<sha>.log`.
