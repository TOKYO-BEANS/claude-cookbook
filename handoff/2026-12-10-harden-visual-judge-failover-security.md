# 10 December 2026: harden visual-judge.mjs failover and Gemini tool-step security

Job completed on branch `t3/harden-visual-judge-failover-security` for Cookbook work queue slice `harden-visual-judge-failover-security`.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs`:
  - **Gemini `step_update` inspection before init/transport fallbacks**: added `isGeminiToolStepUpdate` (inspecting every `step_update` carrying `step_type === "tool"`, non-empty/non-null `tool_name`, or non-null `tool_info`) and applied it in both `defaultGeminiVisualJudgeRunner`'s live `SIGKILL` guard and `parseGeminiVisualJudgeStream` before invalid-JSONL, missing-init, or transport-error fallbacks so tool violations always fail closed (`refused:...`) and never trigger provider failover.
  - **Tool-name and `Path`/`path` conflict rejection**: hardened `validateGeminiVisualToolStep` to reject malformed `tool_info`, non-string tool names, mismatches between `tool_name` and `tool_info.name`, and conflicting/invalid case-insensitive `Path`/`path` parameters.
  - **Explicit absolute `workDir` resolution (never `process.cwd()`)**: added `isExplicitAbsolutePath` / `resolveAgainstExplicitWorkDir`, returned `workDir` from `defaultGeminiVisualJudgeRunner`, forwarded `res.workDir` in `runVisualJudge`, and required an explicit absolute `workDir` in `parseGeminiVisualJudgeStream` and `validateGeminiVisualToolStep` whenever resolving relative `read_file` or `allowedTilePaths` entries (failing closed without touching `process.cwd()`).
  - **Claude 401 auth-expiry alignment with `AUTH_UNAVAILABLE_RE`**: fixed the trailing word-boundary bug after `\(401\)` in `AUTH_UNAVAILABLE_RE`, broadened auth-expiry patterns (`authentication_error`, `OAuth token has expired`, HTTP/status/error/code `401`), added `"authentication_error"` to `FAILOVER_API_ERRORS`, and ensured Claude 401 `unavailableReason` (`"authentication failed (401)"`) triggers failover via `classifyFailoverDecision` while keeping `403` non-failover.
  - **429/401/5xx transport classification across all 4 stream branches**: added `classifyClaudeTransportError` and `extractClaudeResultErrorText`, updated `parseClaudeVisualJudgeStream` to classify 429/401/5xx across invalid-JSONL, no-init, no-result, and error-result branches (after security refusal and deterministic budget/turn/truncation/403 checks), and aligned `parseGeminiVisualJudgeStream` across all 4 branches (including plain-text invalid-JSONL lines and exact 5xx status codes).
  - **Fail-closed unjudged declared routes**: hardened `decideVisualCheck` to track declared routes from `status === "changed-as-declared"`, `route.declared === true`, and `input.declaredRoutes`, reject blank/unnamed declared routes (preventing `"<unknown route>"` spoofing), reject explicit `judged: false`, reject unmeasured declared routes, and fail closed (`partial`, exit 2; preserving `fail`, exit 1 on judge failure) whenever any declared route is unjudged.
- `scripts/visual-judge.test.mjs`: added regression tests covering pre-init/pre-invalid-JSONL Gemini tool-step refusals, `tool_name` vs `tool_info.name` mismatches, conflicting `Path`/`path` params, strict explicit `workDir` resolution vs `process.cwd()`, Claude 401 `AUTH_UNAVAILABLE_RE` alignment, 429/401/5xx transport classification across all 4 branches for both Claude and Gemini, end-to-end Claude 401/503 failover and relative-path Gemini runs, and fail-closed unjudged declared-route checks.
- `docs/work-queue.json`: marked `harden-visual-judge-failover-security` `done` atomically inside this PR.

## Verification

- Local checks: `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and `node plugins/cookbook/skills/cookbook/scripts/work-queue.mjs validate --file docs/work-queue.json --json` all passed (`0` errors).
- Depot sandbox full suite (`npm ci --ignore-scripts && npm test`): passed (`1023` tests, `1020` pass, `0` fail, `3` skipped).
- GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and head-commit AI review (or non-author fallback review if `ai-review` API fails) to pass before merge.
- Post-merge verification will run `release-maintenance` inline and write the release log to `~/.local/share/claude-cookbook/evidence/release-2026-12-10-harden-visual-judge-failover-security.log`.

## Outstanding

- Pass GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and AI review on the PR head, merge when green, run `release-maintenance` inline, post `board.mjs done`, and check `work-queue.mjs next --queue docs/work-queue.json --max-lanes 4`.

## Dead ends

None.

## Evidence

- Depot sandbox test runs (`npm ci --ignore-scripts && npm test`), `meaningful-lines.mjs` diff summary, CI checks, and PR review recorded on the PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-10-harden-visual-judge-failover-security.log`.
