# Cross-machine handoff and handback rule (4 December 2026)

Branch `docs/cross-machine-handoff-handback-rule`. Promotes the 4 December 2026 owner-correction lesson on cross-machine handoffs and explicit handback instructions into the Cookbook recipes.

## What changed
- **`plugins/cookbook/skills/cookbook/recipes/parallel-chats.md`**: added `## Cross-machine handoff and handback` recording two rules:
  1. When a job on an unprivileged or headless host hits steps requiring another linked machine's access (admin SSH, password vault, OS key store, or a provider/harness allowed to run those tools), check `t3_environment_links` and launch a top-level thread (`t3_thread_launch`) directly on that linked environment instead of giving the owner a manual multi-step CLI runbook, choosing provider/model per `recipes/model-budget.md` when Claude is needed, stopping for the owner only when no linked environment has the access or a global stop rule requires confirmation, and settling the originating thread after a 1-line summary.
  2. Always include an explicit handback instruction on cross-machine launches telling the remote thread to open the follow-up job as a fresh top-level thread back on the originating environment once its work is merged/verified — naming exact `environmentId`, `projectId`, and a worktree from `origin/main` (or repo's default branch: `workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true }`), preserving the `codex-start-check.mjs` trust boundary on non-Claude remote launches and checking Claude budget + `codex-start-gate` `modelSelection` rules on handback — and then settle itself instead of pinging the old settled thread.
- **`plugins/cookbook/skills/cookbook/recipes/gemini.md`**: added a matching `Cross-machine handoff` cross-reference under `## Tools & fallbacks` pointing to `recipes/parallel-chats.md` and `recipes/model-budget.md`, requiring a fresh `origin/main` / default-branch worktree (`startFromOrigin: true`) and a first-action remote `codex-start-check.mjs <repo> <folder>` check (stop on exit `1`) for non-Claude remote repo launches.
- **`plugins/cookbook/compression-manifest.json`**: updated hashes, byte/token counts, and `audited: true` entries for both edited recipes after independent semantic audit.

## Verification
- Independent semantic audit (`research` subagent) caught 2 HIGH, 1 MEDIUM, and 2 LOW findings on the initial draft, all fixed and verified clean (0 HIGH, 0 MEDIUM, 0 LOW); re-audited after PR #330 AI review fixes (remote non-Claude `codex-start-check.mjs` + `startFromOrigin: true` requirement, handback Claude budget check, and handoff CI wording).
- `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and `npm test` (872 pass, 0 fail, 2 skipped) all passed locally.
- GitHub Actions CI (`test`, `codeql`, `semgrep` — public-repo exception per `recipes/ci-releases.md`) and `ai-review`: pending on PR #330 head commit.
- Post-merge release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-04-cross-machine-handoff-handback/release-<sha>.log`.

## Outstanding
- None.

## Dead ends
- `sandbox-run.mjs --push .` did not start on this host (exit 75: `claude-cookbook` not in local `upload-allowed.txt`); full suite ran locally (`npm test`: 872 pass, 0 fail, 2 skipped), with GitHub Actions CI (`test`, `codeql`, `semgrep`) pending on PR #330.

## Evidence
- Test runs, CI checks, and AI review recorded in this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-04-cross-machine-handoff-handback/release-<sha>.log`
