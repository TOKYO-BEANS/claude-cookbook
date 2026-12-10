# 10 December 2026: daily cross-repo gem and drift harvest

## What changed

- `docs/work-queue.json`: queued two generic cross-repo drift-hardening slices from the 24-hour harvest scan:
  - `harden-visual-judge-failover-security` (priority 10, `ready`): harden `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs` Gemini tool-step inspection (`step_type === "tool"` / `tool_name` / `tool_info` checked before `init`/transport fallbacks, explicit `workDir` path resolution, conflicting parameter rejection) and Claude 401/5xx transport-error failover classification, plus regression tests.
  - `harden-work-queue-repo-guard-and-atomic-io` (priority 20, `ready`): close the `.git`-suffix protected-repository bypass in `plugins/cookbook/skills/cookbook/scripts/work-queue.mjs` and deduplicate its inline file read and atomic JSON write helpers onto shared `plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs`, plus regression tests.
- `scripts/work-queue.test.mjs`: relaxed the committed `docs/work-queue.json` validation test so newly queued `ready` slices do not fail the exact-count (`5`) / all-`done` assertion, while keeping `itemCount >= 5`, `repo === "TOKYO-BEANS/claude-cookbook"`, and `ownedFiles` existence checks for every `done` slice.

## Verification

- `node plugins/cookbook/skills/cookbook/scripts/work-queue.mjs validate --json`: `ok: true`, `itemCount: 7`, `errors: []`.
- `node scripts/check.mjs --room`: 0 problems, 0 context-density errors.
- `node scripts/agents.mjs`: dispatch profile check passed.
- Full suite (`npm ci --ignore-scripts && npm test`) via Depot sandbox and GitHub Actions CI (`test`, `codeql`, `semgrep`) + AI review / fallback review before merge, followed by Release Maintenance.

## Outstanding

- Both newly queued slices (`harden-visual-judge-failover-security` and `harden-work-queue-repo-guard-and-atomic-io`) are `ready` for pickup via `work-queue.mjs next`.

## Dead ends

None.

## Evidence

- Release verification log written after merge to `~/.local/share/claude-cookbook/evidence/release-2026-12-10-daily-gem-drift-harvest.log`.
