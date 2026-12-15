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

- Pending sandbox `npm ci --ignore-scripts && npm test`, `node scripts/check.mjs --room`, `node scripts/agents.mjs`, live `provider-guard.mjs audit-threads --only-flagged` check, GitHub CI (`test`, `codeql`, `semgrep`), AI review, and post-merge release maintenance (will update with exact results before merge).

## Outstanding

- None.

## Dead ends

- Initial `auditThreads` filter checked boolean `pj.settled === true`, which missed T3 Code's actual `settledAt`/`unsettledAt` timestamps and `lineage.parentThreadId` fields in `statev2.sqlite` (flagging 118 historical threads instead of 3 active threads). Fixed to evaluate `settledAt`/`unsettledAt`, `lineage.parentThreadId`, and live running `command_execution`/`subagent` rows in `orchestration_v2_projection_turn_items`.

## Evidence

- Offline anonymized replay corpus: `scripts/fixtures/provider-guard/replay-corpus.json`
- Property & replay test suite: `scripts/provider-guard.test.mjs`
- Release log: `release-maintenance` verification run recorded after PR merge.
