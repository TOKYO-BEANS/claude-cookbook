# Provider & harness guardrails

Prevent recurring HTTP 400 `INVALID_ARGUMENT` loops, malformed/oversized `t3-code` MCP bursts, context/step cliffs, orphaned `pendingBackgroundTasks` blocking `freshContext: true`, & blind retry loops across **Gemini (Antigravity)**, **Claude**, & **Codex** (owner decision 15 Dec 2026: long-term fix before errors occur; measured from local T3, ACP, Claude, & Codex logs).

## 1. Preflight rules (before T3 MCP / thread launches)

- **Script:** `node <skill folder>/scripts/provider-guard.mjs preflight [--provider antigravity|claudeAgent|codex] [--tool <name>] [--batch <n>] [--pending-bg <n>] [--input <json>]` (exit `0` ok, `1` blocked).
- **Claude hook:** `hooks/provider-guard.mjs` (`PreToolUse`, `PostToolUse`, & `PostToolUseFailure` on `mcp__t3[-_]code__*` tools) runs automatically in Claude sessions. **Gemini (Antigravity) & Codex** run no ACP `PreToolUse` hooks -> follow ceilings below & run `provider-guard.mjs preflight` before large/batched launches.
- **Antigravity/Gemini hard ceilings** (why: parallel 2–3x `t3_thread_launch` bursts of ~2–5 KB nested JSON triggered mid-stream `streamGenerateContent` HTTP 400 `INVALID_ARGUMENT` loops):
  - **1 `t3_thread_launch` per turn** (NEVER batch `create_threads` or emit parallel `t3_thread_launch` calls in one assistant turn on Antigravity/Gemini).
  - **Brief size:** <=3,000 bytes soft / <=5,000 bytes hard (`<=3,500` / `<=6,000` bytes total serialized tool args). Move long specs to repo files & pass paths.
- **Claude / Codex ceilings:** max 4 / 3 parallel launches, <=10 KB / <=8 KB soft launch brief (<=20 KB / <=16 KB hard), total serialized args <=16 KB/32 KB (Claude) & <=12 KB/24 KB (Codex).
- **Schema traps blocked pre-flight:**
  - `t3-code` `tool_call`: non-empty `name` + plain JSON object `arguments` (NEVER stringified JSON-in-JSON; NEVER hallucinated `mcp_t3-code_*` prefix).
  - `pull_request_read`: `{ repository, number }` ONLY (NEVER `url`).
  - `pull_request_create`: requires non-empty `title` & `body`.
  - `watch_pull_request`: requires `url` OR both `repository` & `number`.
  - `t3_thread_send(freshContext: true)`: blocked while `pendingBackgroundTasks > 0`.
  - Rejects lone UTF-16 surrogates, non-serializable cycles, & nesting depth `>12` (Antigravity) / `>14` (Codex) / `>16` (Claude).

## 2. Session-hygiene & rollover ceilings

- **Check:** `node <skill folder>/scripts/provider-guard.mjs session-health --provider <p> --steps <n> [--tokens <n>] [--pending-bg <n>] [--oldest-bg-min <n>] [--failures <n>] [--thread <id>]` (exit `1` when rollover due).
- **Live audit (read-only `statev2.sqlite`, zero secrets/prompts):** `node <skill folder>/scripts/provider-guard.mjs audit-threads --only-flagged`.
- **Ceilings (`warn` / `rotate` / `critical`):**
  - **Antigravity:** `250 / 400 / 520` steps/items; `180k / 280k / 340k` tokens; stale bg `>=15m` (why: 600-step / ~381k-token session looped 3x on HTTP 400).
  - **Claude:** `400 / 700 / 1,000` steps/items; `140k / 170k / 190k` tokens; stale bg `>=20m` (pair w/ [compaction](compaction.md)).
  - **Codex:** `300 / 500 / 750` steps/items; `150k / 220k / 260k` tokens; stale bg `>=20m`.
  - **Failure streak (all providers):** `2` consecutive failures -> `rotate`; `>=3` -> `critical`.
- **Ordered rollover (`rollover-plan --thread <id> [--provider <p>] [--pending-bg <n>] [--repeat-400 <n>] [--mode in_place|fresh_thread]`):**
  1. If `pendingBackgroundTasks > 0`: **MUST** run `t3_thread_interrupt({ threadId, stop: true })` first (why: T3 rejects `freshContext: true` while running/orphaned background pills remain after ACP/server restarts).
  2. Default **in-place** (owner preference 15 Dec 2026: preserves sidebar thread): `t3_thread_send({ threadId, freshContext: true, message: "<brief <=2.5 KB Antigravity / <=6 KB Claude|Codex>" })`.
  3. Persistent corruption (`>=4` repeated 400s) or cross-provider failover (`--mode fresh_thread`): single `t3_thread_launch` on `existing_worktree` + `t3_thread_organize({ threadId, action: "settle" })`.

## 3. Failure-loop circuit breaker & recovery

- **Classify & route:** `node <skill folder>/scripts/provider-guard.mjs classify --provider <p> [--attempts <n>] [--steps <n>] [--tokens <n>] [--pending-bg <n>] [--code <c>] [--status <code>] [--thread <id>] --message "<err>"`.
- **Hard invariants (NEVER violate):**
  - **Context overflow & corrupt Claude history (`prompt is too long`, `413`, `no summary returned from GenerateContent`, Claude `thinking`/`tool_use_id` 400):** NEVER retry in place -> immediate `clear_bg_and_rollover` / `rollover_fresh_context` on attempt 1 (`circuitOpen: true`).
  - **HTTP 400 `INVALID_ARGUMENT` / `BINVALID_ARGUMENT`:** NEVER retry identical payload. Attempt 1 on healthy session -> shrink/serialize (`mutate_and_retry`); attempt `>=2` OR bloated session -> trip circuit (`circuitOpen: true`) & rotate (`clear_bg_and_rollover` / `rollover_fresh_context`; `fresh_thread` at `>=4`).
  - **Tool schema / args (`name is required`, `arguments must be a JSON object`, `Invalid parameters`, `Unknown argument`, `unknown tool`):** NEVER retry identical args. Attempt 1 -> `tool_search` + `preflight` (`mutate_and_retry`); attempt `>=2` or `>=3` consecutive failures -> `circuitOpen: true`, `fallback_cli`.
  - **Orphaned background task (`still running background agents`, `fresh session would end them`, `t3_background_wait` `task_not_found`):** NEVER retry `freshContext: true` -> `clear_bg_and_rollover` (`t3_thread_interrupt(stop: true)` first, or inspect live task list).
  - **Auth / verification (`VALIDATION_REQUIRED`, `401`/`403`):** STOP immediately (`stop_for_owner`, Stop #4); NEVER retry or bypass.
  - **Missing T3 GitHub MCP cred (`GitHub has no working credential`):** 0 MCP retries -> `fallback_cli` (`gh` CLI + `schedule_task`, [ci-releases](ci-releases.md)).
  - **Linked peer unreachable (`did not answer at https?:`, `ECONNREFUSED`, `peer offline`):** `fallback_cli` -> check `t3_environment_links` for `reachable` instead of looping (`circuitOpen` at attempt `>=2`).
  - **Transient capacity (`503 UNAVAILABLE`, `529 overloaded`) vs 5xx/TCP (`500/502/504`, `ECONNRESET`, `DEADLINE_EXCEEDED`):** bounded backoff (`<=2` retries), then circuit opens -> `503/529` routes to `failover_provider` (check [model-budget](model-budget.md), `TOKYO-BEANS/*` only); `5xx`/TCP routes to rollover.
  - **Quota (`429` / `RESOURCE_EXHAUSTED`):** attempt 1 -> 5s backoff + check `model-budget.mjs --json`; attempt `>=2` -> `failover_provider` (`TOKYO-BEANS/*` only) or snooze + wake.
  - **Server shutdown / interrupt:** clear stale `pendingBackgroundTasks` w/ `t3_thread_interrupt(stop: true)` if present, else resume once (circuit opens at `>=3`).
  - **Global cap:** `>=3` consecutive failures of ANY class open the circuit (`circuitOpen: true`, `allowRetrySamePayload: false`); NEVER loop waiting for owner rescue.
