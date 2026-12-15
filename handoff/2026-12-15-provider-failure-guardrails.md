# Provider & harness failure guardrails (HTTP 400 loops, MCP bursts, session cliffs)

Date: 2026-12-15

## Owner decision recorded

- **Chat:** `87a59a6a-76b3-45fa-9482-5687a2a1b672` ("Repeated Invalid Argument Errors", 2026-12-15)
- **Question as asked:** "How would you like to unstick the Spine cutover thread? Why Option 1 wins: clearing the 600-step session in place keeps the same thread while launching one thread at a time avoids the HTTP 400 loop right away. Option 2 trade-off: also clears the stale command pill cleanly, at the cost of replacing the thread in your sidebar."
- **Owner's own words:** "So option 1. But we also need a long term fix for this and long term fix for other errors like this before they happened."

## What changed

- **Failure taxonomy measured first (read-only local log mining, zero transcripts or secrets committed):** scanned 485 T3 provider event logs, 11 T3 server traces, 784 Antigravity ACP daemon logs, 614 Antigravity transcripts, 422 Claude project logs, Codex `logs_2.sqlite`, and 3,431 T3 runs in `statev2.sqlite`. Catalogued recurring provider/harness failure classes: Antigravity HTTP 400 `INVALID_ARGUMENT`/`BINVALID_ARGUMENT` on parallel large `t3_thread_launch` MCP bursts (2–3x ~2.2–5 KB nested JSON) and oversized sessions (600 steps / ~381k tokens), orphaned `pendingBackgroundTasks` blocking `freshContext: true`, malformed `tool_call` args (`name is required`, `arguments must be a JSON object`, `pull_request_read` unknown `url`, `pull_request_create` missing `title`/`body`, `watch_pull_request` missing target), missing T3 GitHub MCP credentials (`GitHub has no working credential`), Antigravity `VALIDATION_REQUIRED` account verification, capacity/quota errors (`503 UNAVAILABLE`, `529 overloaded_error`, `429 RESOURCE_EXHAUSTED`), Claude context overflow / corrupted thinking-block 400s, server shutdown interrupts, and TCP/peer disconnects.
- **Shared cross-provider guardrails script (`plugins/cookbook/skills/cookbook/scripts/provider-guard.mjs`):** zero-dependency Node >=24 ESM module + CLI (`preflight`, `session-health`, `classify`, `rollover-plan`, `audit-threads`) enforcing provider-aware payload/batch ceilings (1 `t3_thread_launch`/turn and <=3 KB soft / <=5 KB hard brief on Antigravity), JSON/schema/surrogate/depth validation, proactive session rollover thresholds, ordered rollover (`t3_thread_interrupt({ stop: true })` before `freshContext: true` whenever `pendingBackgroundTasks > 0`), deterministic failure classification, circuit-breaker recovery routing (never retrying identical non-retryable 4xx payloads, halting on Stop #4 auth/verification, tripping circuit at >=3 consecutive failures), and read-only `statev2.sqlite` active-thread health auditing.
- **Claude Code plugin hook (`plugins/cookbook/hooks/provider-guard-lib.mjs`, `plugins/cookbook/hooks/provider-guard.mjs`, `plugins/cookbook/hooks/hooks.json`):** `PreToolUse` preflight blocking invalid/oversized T3 MCP payloads (with dual `permissionDecisionReason` + `additionalContext`) and `PostToolUse` failure-loop breaker tracking counter-only atomic session state under `~/.local/share/claude-cookbook/provider-guard/sessions` (`0700`/`0600`, zero prompt/arg/error text).
- **Anonymized replay evals & property tests (`scripts/fixtures/provider-guard/replay-corpus.json`, `scripts/provider-guard.test.mjs`):** 12 preflight replay cases, 16 cross-provider failure replay cases, SQLite fixture audit tests, CLI/hook e2e tests, and 4 seeded `fast-check` property-invariant suites with explicit branch-coverage assertions.
- **Shared recipes & compression manifest:** added `plugins/cookbook/skills/cookbook/recipes/provider-guardrails.md`, linked from `recipes/gemini.md`, `recipes/parallel-chats.md`, and `recipes/compaction.md`, independently audited per `recipes/context-compression.md` and recorded in `plugins/cookbook/compression-manifest.json`.

## Verification

- Depot sandbox (`q480s8wp380g1rt`, 4 vCPU, 11.9 s): `npm ci --ignore-scripts && npm test` passed (`tests 1138`, `pass 1135`, `fail 0`, `skipped 3`, `6.19s`), including all 22 tests in `scripts/provider-guard.test.mjs` (12 preflight + 16 failure offline replay cases, SQLite fixture audit, paired `codex-start-gate` + `provider-guard` Claude-to-Gemini failover without `projectId`, `PostToolUseFailure` + content-block array + TTL expiry + non-T3 MCP pass-through + sliding 10s launch burst + concurrent 4-subprocess lock serialization, and 4 seeded `fast-check` property suites) and the updated 5-group `PreToolUse` pin in `scripts/codex-start-check.test.mjs`.
- `node scripts/check.mjs --room` passed (`SKILL.md: 13994 of 14000 bytes`, `recipes/gemini.md: 8500 of 8500`, `Context-density check: 140 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`); `node scripts/agents.mjs` passed.
- Independent semantic compression audit (Spec v2) and independent code/security review both verified **PASS** after fixing all initial findings (hook `res.buffer` read, linear `baseToolName` ReDoS fix, per-thread SHA-256 `pendingBgThreads`, read-tool prose false-positive guard, mixed-class global circuit breaker, and recipe branch parity).
- Live read-only check `node plugins/cookbook/skills/cookbook/scripts/provider-guard.mjs audit-threads --only-flagged` exited `0`, inspecting local `statev2.sqlite` read-only and cleanly flagging only the 3 active/unsettled threads needing attention out of 600+ historical threads.
- GitHub CI (`test`, `codeql`, `semgrep`), AI review, and post-merge `release-maintenance` verification run on PR merge (recorded in release log).

## Outstanding

- None.

## Dead ends

- Initial `auditThreads` filter checked boolean `pj.settled === true`, which missed T3 Code's actual `settledAt`/`unsettledAt` timestamps and `lineage.parentThreadId` fields in `statev2.sqlite` (flagging 118 historical threads instead of 3 active threads). Fixed to evaluate `settledAt`/`unsettledAt`, `lineage.parentThreadId`, and live running `command_execution`/`subagent` rows in `orchestration_v2_projection_turn_items`.

## Evidence

- Offline anonymized replay corpus: `scripts/fixtures/provider-guard/replay-corpus.json`
- Property & replay test suite: `scripts/provider-guard.test.mjs`
- Release log: `release-maintenance` verification run recorded after PR merge.
