# 16 December 2026: Cross-Project Chief of Staff Coordinator, Active-Work Course-Check Supervisor, Upgraded Daily Sidebar Sweep & All-Repo Work-Queue Rollout

## Owner requests recorded (verbatim)

- **Date:** 16 December 2026
- **Source thread:** `f82ddf6b-a9f9-403a-ad00-47ed015efc3d` ("Task tracking and follow-through")
- **Initial owner words:**
  > Do we have an "Agent" or something that keeps track and manged everything so nothing gets stalled or forgotten?
  > I want everything covered.
- **Follow-up owner words:**
  > And perhaps also an “agent” or something that checks in on current work being done and make sure it dosnt steer or go in the wrong direction for longer time work or multiple thread work?

## What changed

### Live T3 scheduled tasks (verified via `list_scheduled_tasks`)
- **Created `Cross-project Chief of Staff Coordinator`** (`scheduled-task:command:mcp:8ed54d17-7f65-4f30-aadf-e3510b637fbc:schedule-task:create-chief-of-staff-coordinator-20261216`):
  - Runs twice daily (`interval`, `everyMs: 43200000`, `freshSession: true`, auto-binding dedicated thread in `claude-cookbook` on run 1, Flagship High model).
  - Audits every active owned repository's canonical branch (`origin/spine-mirror/main` when present and not behind `origin/main`, else `origin/main`): latest handoff entries, `docs/work-queue.json`, open Spine Changes, shared chat board (`board.mjs look`), and unsettled top-level T3 threads.
  - Harvests concrete, non-declined, unqueued follow-ups into each owning repository's `docs/work-queue.json` (validating via `work-queue.mjs validate`, keeping public `claude-cookbook` strictly generic, skipping frozen Stack Atlas until the 17 December Stop #1 sign-off).
  - Actively nudges or rolls over stalled non-queued mid-job chats (`>2h`, across Claude, Gemini/Antigravity, and Codex), dispatches unclaimed idle ready queue lanes, asks Stop-gated owner choices via `ask_question` (never pinning `❓ ` on choices), and pins `❓ ` strictly for waiting owner actions per `recipes/owner-questions.md`.
  - Explicitly leaves actively running threads to Spine Mission Status's Active-Work Course-Check Supervisor so there is zero overlap or double-firing.
- **Upgraded `Daily sidebar sweep`** (`scheduled-task:1b4b7051-80de-43a2-a8f2-cc5721ab6bbd`, bound `freshSession: true` thread on `antigravity` / `gemini-4-neon` `thought_level: "high"`):
  - Retains dropped fixed-time run recovery, sidebar marking/settling, and stale `chat-board` pruning (`board.mjs prune` + cross-machine `t3_thread_read`).
  - Added `provider-guard.mjs audit-threads --only-flagged` inspection and active cross-provider stall recovery for stalled mid-job threads (`completed`/`interrupted`/`failed`/`idle` `>2h`, especially Gemini/Antigravity and Codex threads without Claude Stop hooks): first stall gets one crisp resume or `t3_thread_interrupt(stop: true)` + `freshContext: true` rollover nudge; repeat stall after a prior nudge escalates via `❓ Stalled: <topic>` pin (`<=25` chars) instead of silent abandonment or infinite nudge loops.

### Active-Work Course-Check Supervisor trigger contract (coordinated with Spine thread `mcp:launch:669f8e16b842f0beda4a9671da2dd002896623bfe33c1195ee155127341d1180`)
- **Single trigger owner = `spine-mission-status.mjs` (USD 0 idle AI quota; zero double-firing):** no polling T3 scheduled task was created for mid-flight course checks. Spine's 5-minute deterministic collector triggers a `🧭 Course Check: <summary>` supervisor thread ONLY when:
  - an active top-level thread runs `>= 35m`, reaches `>= 150` items/steps, or approaches `provider-guardrails.md` ceilings (`antigravity >= 250`, `codex >= 300`, `claudeAgent >= 400` items, or `>= 2` trailing failed runs); OR
  - `2+` active top-level threads run concurrently in the same repository/project.
- **Guardrails:** `50m` cooldown per thread and per parallel-repo group (`courseCheckedTargets`), max 1 supervisor launch per tick, skipped if a `🧭 Course Check:` thread is running or all providers are drained, and self-loop exclusion for `🧭 Course Check:` and `🚨 Mission Status:` threads.
- **Protocol:** stays silent and settles when work is on track; sends one crisp evidence-backed `t3_thread_send(mode: "steer")` only on real scope drift, wrong direction, retry loops, weakened checks, or cross-thread collisions; asks Stop-gated or unclear product choices via `ask_question` (never pinning `❓ ` on choices) and reserves `❓ ` pin + rename strictly for waiting owner actions.

### All-repo `docs/work-queue.json` rollout
- Audited all 7 remaining active owned product and utility repositories (skipping frozen Stack Atlas until 17 December 2026 and already-seeded Cookbook and Spine).
- Synced 2 clean local root checkouts that were fast-forward ancestors of `origin/spine-mirror/main` so `codex-start-check.mjs` passed with exit `0` across all 7 repositories.
- Launched 7 dedicated owning-repo worktree threads (strictly 1 `t3_thread_launch` per turn per `provider-guardrails.md`, briefs `<= 3 KB`, Flagship High `gemini-4-neon`, avoiding overlap with concurrently running feature threads) to seed validated `schemaVersion: 1` `docs/work-queue.json` files (harvested from each repo's latest handoffs, or clean empty `items: []` queue where idle) via owning-repo Spine Changes.

### Cookbook recipes updated
- `plugins/cookbook/skills/cookbook/recipes/scheduled-runs.md`: added Chief of Staff Coordinator, upgraded Daily sidebar sweep summary, aligned model list with newest flagship high+ including Codex Astra, and added the `Active-Work Course-Check Supervisor` contract and boundary rules.
- `plugins/cookbook/skills/cookbook/recipes/owner-questions.md`: documented the cross-provider stall safety net (upgraded Daily sidebar sweep + Chief of Staff Coordinator + Spine Active-Work Course-Check Supervisor).
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: documented cross-repo coverage (`docs/work-queue.json` across active owned repos, Spine Mission Status auto-discovery from `origin/spine-mirror/main` / `origin/main`, and 2x-daily Chief of Staff harvesting) within the 8,500-byte Read limit.
- `plugins/cookbook/compression-manifest.json`: updated audited entries for the 3 modified recipes after independent Spec v2 semantic audit.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`, all pages within 8,500-byte Read limit.
- Independent Spec v2 semantic audit (`research` subagent `42206b4e-81dc-4724-adfe-c47fc4e7364b`) across all 3 edited recipes: passed with 0 HIGH/MEDIUM findings.
- Full test suite in Spine USD 0 rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`).
- Live verification of T3 scheduled tasks via `list_scheduled_tasks`.
- Spine Change `chg_f40e92b7ef10` (`landedSeq: 110`, `b8d5cb6e`, `proofId: 141`: `cookbook-check`, `cookbook-unit-ro`, `atlas-guard`, `change-review` all passed) surfaced 1 Medium (`scheduled-runs.md` `ask_question` vs `❓ ` pin contract) and 1 Low (pre-land release-maintenance wording) finding; both fixed in this follow-up Spine Change.
- Planned post-land verification: run `release-maintenance` collector + hosted verifier (`dispatch.mjs`) immediately after this follow-up Spine Change lands.

## Dead ends

- `codex-start-check.mjs` initially exited `1` on 2 of the 7 target repositories because their local default-branch root checkouts lagged `origin/spine-mirror/main` (where instruction files had been updated via Spine); verified both working trees were clean fast-forward ancestors and fast-forwarded them to `origin/spine-mirror/main`, after which `codex-start-check.mjs` passed (`exit 0`) on all 7 repositories.
- First draft of `recipes/work-queue.md` exceeded the 8,500-byte Read cap by 146 bytes; tightened phrasing without dropping any command, flag, threshold, exception, or rationale (final size `<= 8,500` bytes).

## Evidence

- Compression manifest: `plugins/cookbook/compression-manifest.json`.
- Mechanical checks: `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and Spine USD 0 sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`).
- Spine Change `chg_f40e92b7ef10` (proof `141`) + this follow-up Spine Change; post-land `release-maintenance` receipt will be written under `~/.codex/release-maintenance/runtime/`.

## Outstanding

- Monitor completion of the 7 owning-repo `docs/work-queue.json` rollout threads and the paired Spine Mission Status thread (`mcp:launch:669f8e16b842f0beda4a9671da2dd002896623bfe33c1195ee155127341d1180`) via Spine Mission Status and the next Chief of Staff / Daily sidebar sweep runs.
