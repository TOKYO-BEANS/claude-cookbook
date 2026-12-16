# 16 December 2026: Idle Improvement & Proposal Engine (Upgraded Chief of Staff + Cookbook Recipes)

## Owner request recorded (verbatim)

- **Date:** 16 December 2026
- **Source thread:** `21f2ba73-b187-4a90-8fee-b385ef539a6f` ("No work being proposed")
- **Owner's words:**
  > Any reason why no work is being done or proposed to me? other than the other inbox thread i just sent myself? i hate when notinhg is eing worked or improved or at least proposed to me? we need a long term fix?

## What changed

### Live T3 scheduled task upgraded and triggered immediately
- **Upgraded `Cross-project Chief of Staff Coordinator`** (`scheduled-task:command:mcp:8ed54d17-7f65-4f30-aadf-e3510b637fbc:schedule-task:create-chief-of-staff-coordinator-20261216`, `interval`, `everyMs: 43200000`, `freshSession: true`):
  - Retained full cross-repo canonical-branch audit, handoff-to-queue harvesting, stalled-chat recovery (`>2h`, across Claude/Gemini/Codex), and active-thread handoff to Spine's Active-Work Course-Check Supervisor.
  - Added **Proactive Idle Improvement Audit**: whenever 0 dispatchable local Spine `ready` items exist and at least one own-repo provider (Gemini/Codex/Claude) has spare capacity (weekly `<85%` and 5h not drained), audits active non-frozen `TOKYO-BEANS/*` repositories (skipping frozen Stack Atlas and unrelated non-cutover Spine churn until the 17 December 2026 11:00Z owner Stop #1 burn-in review) for high-impact zero-stop wins (bugs, UX/perf, tests, reliability), queues them into owning `docs/work-queue.json` files, and dispatches the first non-overlapping lane(s) immediately.
  - Added offline-laptop (`>2h`) `targetMachine: "laptop"` inspection to check for safe, separable Spine-side prep slices without false stall alarms.
  - Added **Proactive Owner Proposal Picker**: pre-flights active unsettled threads to enforce a strict **max 1 open proposal dialog** cap across the sidebar (`waitingForInput: true`), then batches un-asked `blocked-on-owner` queue items across active owned repositories plus the top 2–4 Stop-gated or product improvement ideas into one concise `ask_question` picker (Option 1 `"Approve all N low-risk items (Recommended)"`, `"Not now"`, 1-sentence plain rationale; never pinning `❓ ` on a choice; reserving `❓ ` strictly for waiting owner actions).
- **Immediate first run executed live (`run_scheduled_task_now`):**
  - Created and bound dedicated thread `thread:project:mcp%3A29519f41-e42e-4f40-8e42-2b89b5d85e99:bb50571a-2e03-4b47-bcc0-7237e92bcb5c` running `antigravity` / `gemini-4-neon` (`thought_level: "high"`), next scheduled run `2026-12-17T01:24:32.672Z`.
  - Audited all 9 active owned repositories immediately, dispatched zero-stop work lanes, surfaced un-asked Stop-gated items via one `ask_question` picker which the owner approved live, launched the approved items, and settled cleanly.

### Cookbook recipes updated (paired with `TOKYO-BEANS/spine` thread `mcp:launch:8322118df2fa34dafffe59484992a6bdbac90014eb1b96c847984d21332ca7a5`)
- `plugins/cookbook/skills/cookbook/recipes/scheduled-runs.md`: updated Chief of Staff summary and boundaries; added `## Idle Improvement & Proposal Engine` documenting Spine's deterministic `evaluateIdleDiscoveryTrigger` (`USD 0` idle quota, `activeLanes.length === 0`, `0` local `targetMachine === "spine"` `ready` slices, weekly `<85%` & 5h not drained, `>=20m` debounce, `>=6h` `lastIdleDiscoveryAtMs` cooldown, `💡 Proactive: idle queues & proposals` brief `<=3 KB`, offline-laptop `>2h` separable prep, `stateWriteError !== null` & self-loop exclusions), the 2x-daily Chief of Staff safety net, freeze boundaries, and the max-1 open proposal dialog contract.
- `plugins/cookbook/skills/cookbook/recipes/work-queue.md`: documented idle discovery, offline-laptop (`>2h`) separable Spine-side prep, and `blocked-on-owner` proposal batching while keeping the page within the 8,500-byte Read limit (`8490/8500`).
- `plugins/cookbook/skills/cookbook/recipes/owner-questions.md`: added proactive proposal batching and the max-1 open proposal dialog anti-spam pre-flight rule (`t3_thread_list(allProjects: true, settled: false)`, `waitingForInput: true`).
- `plugins/cookbook/compression-manifest.json`: refreshed `audited: true` entries for only the 3 modified recipes after independent semantic audit.

## Verification

- Independent Spec v2 semantic audit (`research` subagent `21fb3361-1a3a-4661-9c4b-ac5a6b2f1691`) across all 3 modified recipes: caught 2 MEDIUM findings (top-level `startFromOrigin: true` + separate caller settle step in `work-queue.md`; `t3_thread_organize`, corrective step, and unclear product choice wording in `scheduled-runs.md`) and 3 LOW findings; all 5 fixed prior to manifest refresh (`0` HIGH/MEDIUM remaining; zero private client/product/repo names and zero `$`+digit patterns verified).
- Spine Change `chg_b179b29fadf1` (`landedSeq: 130`, `66cb5027da231da6bd4d6f6a8d85d1ba6f713ac3`, `proofId: 164`: `cookbook-check`, `cookbook-unit-ro` `1006/1010` `0` fail `4` skipped, `atlas-guard` `0` errors/warnings, `change-review` all passed) surfaced 1 MEDIUM (`owner-questions.md` / `scheduled-runs.md`: keep `blocked-on-owner`/Stop-gated items as explicit `1 question/item` rather than bundled under low-risk bulk Option 1) and 2 LOW (`scheduled-runs.md`: add `💡 Proactive:` to Course-Check exclusions; explicitly settle ephemeral `💡 Proactive` wake threads when no dialog is opened) findings; all 3 fixed in this follow-up Spine Change and aligned in the live Chief of Staff task prompt.
- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`, all pages within 8,500-byte Read limit.
- Full test suite verified in Spine USD 0 local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`).
- Planned post-land verification: run inline `release-maintenance` collector + hosted verifier (`dispatch.mjs`) immediately after this follow-up Spine Change lands, writing its verification receipt under `~/.codex/release-maintenance/runtime/`.

## Dead ends

- Initial drafts of `recipes/scheduled-runs.md` (`9803/8500`) and `recipes/work-queue.md` (`9173/8500`) exceeded the 8,500-byte Read limit due to duplicating the full Spine trigger contract across multiple pages. Consolidated the full trigger thresholds into `scheduled-runs.md` with lossless Spec v2 cross-links from `work-queue.md` and `owner-questions.md`, bringing every page under 8,500 bytes.

## Evidence

- Compression manifest: `plugins/cookbook/compression-manifest.json`
- Live scheduled task run: `thread:project:mcp%3A29519f41-e42e-4f40-8e42-2b89b5d85e99:bb50571a-2e03-4b47-bcc0-7237e92bcb5c`
- Mechanical checks: `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and Spine USD 0 rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`)
- Post-land release-maintenance receipt: `~/.codex/release-maintenance/runtime/`

## Outstanding

- Paired `TOKYO-BEANS/spine` thread (`mcp:launch:8322118df2fa34dafffe59484992a6bdbac90014eb1b96c847984d21332ca7a5`) is landing the deterministic `evaluateIdleDiscoveryTrigger` collector upgrade in `scripts/spine-mission-status.mjs`.
