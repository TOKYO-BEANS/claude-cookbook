# Top models at high effort only (5 December 2026)

Branch `chore/only-top-models-high`. Enforces the owner's 5 December 2026 directive across `TOKYO-BEANS/claude-cookbook`: ONLY Gemini 4 Neon (`thought_level: "high"`), Claude Opus 5.5 (`effort: high`), or Claude Fable 5.2 (`effort: high`) everywhere (threads, project defaults, scheduled tasks, delegations, subagents, workflows) — never Sonnet, Haiku, or below-high effort.

## What changed
- **Cookbook subagent profiles (`plugins/cookbook/agents/*.md`)**: updated `mechanical.md`, `reader.md`, `reader-graph.md`, and `research.md` to `model: opus`, `effort: high`, and `(Opus, high)` descriptions (`review.md` was already Opus/high). Preserved every profile's exact `tools`, `disallowedTools`, `maxTurns`, and safety boundaries.
- **Dispatch & model recipes/docs**: updated `plugins/cookbook/skills/cookbook/dispatch-profiles.md`, `recipes/dispatch.md`, `recipes/scheduled-runs.md`, `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/stagehand.md`, `recipes/update-check.md`, `recipes/visual-check-build.md`, `recipes/scripted-runs.md`, `recipes/goal-runs.md`, `recipes/gemini-teaming.md`, `options/skills-compared-interview.md`, and `plugins/cookbook/skills/stack-updates/SKILL.md` to enforce the 5 December 2026 rule and remove active Sonnet, Haiku, and `low`/`medium` effort recommendations. Historical dated measurement/benchmark records and Firecrawl API's `effort: "low"` parameter were preserved accurately.
- **Dispatch profile check (`scripts/agents.mjs`, `scripts/agents.test.mjs`)**: restricted allowed subagent models to `["opus"]`, efforts to `["high"]`, and side-chat model IDs to `/^claude-(opus-5-5|fable-5-2)$/`, with unit tests rejecting `haiku`, `sonnet`, `low`, `medium`, `xhigh`, `max`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-opus-4-1`, and `claude-fable-5-0`.
- **`stack-updates` release-note reader (`plugins/cookbook/skills/stack-updates/scripts/lib/read.mjs`, `scripts/stack-updates-read.test.mjs`)**: switched `READ_MODEL` from `claude-sonnet-5-5` to `claude-opus-5-5`, added `READ_EFFORT = "high"` (`--effort high` in `READ_ARGV`), proved the new argv live on Claude Code `2.1.337`, and updated unit tests.
- **Measurement harnesses (`scripts/measure/measure.mjs`, `scripts/measure/servers.mjs`, and tests)**: added explicit `--effort high` alongside the existing `claude-opus-5-5` default, stripped inherited `CLAUDE_CODE_EFFORT_LEVEL` via `claudeEnv()`, recorded `effort` on every row, treated missing/different effort as foreign in `foreignRows`/`otherModel` (preserving `report()` on legacy folders whose rows all lack `effort`), and added unit test assertions.
- **Compression manifest (`plugins/cookbook/compression-manifest.json`)**: refreshed hashes, token counts, `updated_at` (`2026-12-05`), and `audited: true` entries for the 17 edited Markdown files only (preserving prior `updated_at` dates on unchanged entries).

## Verification
- Independent semantic audit (`research` subagent) reviewed all 17 edited Markdown files and 8 `.mjs` files; caught 1 medium causal-rationale issue on line 9 of `dispatch-profiles.md`, which was fixed before updating `compression-manifest.json`.
- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `126 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`.
- `node scripts/check.mjs --room` (`SKILL.md: 13069 of 14000 bytes, 931 left`) and `node scripts/agents.mjs` passed.
- Live locked-down `readChange` proof on Claude Code `2.1.337` (5 December 2026): `init` showed `tools: []`, `mcp_servers: []`, `model: "claude-opus-5-5"`, `permissionMode: "dontAsk"`, `apiKeySource: "none"`, `modelUsage: ["claude-opus-5-5"]`, USD 0.0145 at list rates against the USD 0.50 cap (`1,421` input / `157` output tokens), `notRead: null`, all 3 fields parsed.
- Depot sandbox test run (`sandbox-run.mjs`, `9zcnjl58xcbsqss`, 14.8 s at 4 vCPU, USD 0.0030): `npm ci --ignore-scripts && npm test` passed (`876` pass, `0` fail, `3` skipped); re-verified after addressing all 3 PR #334 AI review findings.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and `ai-review`: pending on this PR's head commit.
- Post-merge release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-05-only-top-models-high/release-<sha>.log`, and Spine's local Cookbook plugin copy will be refreshed after merge.

## Outstanding
- None.

## Dead ends
- None.

## Evidence
- Test runs, CI checks, and AI review recorded in this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-05-only-top-models-high/release-<sha>.log`
