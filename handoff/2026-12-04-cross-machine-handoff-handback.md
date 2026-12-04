# Cross-machine handoff and handback rule (4 December 2026)

Branch `docs/cross-machine-handoff-handback-rule`. Promotes the 4 December 2026 owner-correction lesson on cross-machine handoffs and explicit handback instructions into the Cookbook recipes.

## What changed
- **`plugins/cookbook/skills/cookbook/recipes/parallel-chats.md`**: added `## Cross-machine handoff and handback` recording two rules:
  1. When a job on an unprivileged or headless host hits steps requiring another linked machine's access (admin SSH, password vault, OS key store, or a provider/harness allowed to run those tools), check `t3_environment_links` and launch a top-level thread (`t3_thread_launch`) directly on that linked environment instead of giving the owner a manual multi-step CLI runbook, choosing provider/model per `recipes/model-budget.md` when Claude is needed, stopping for the owner only when no linked environment has the access or a global stop rule requires confirmation, and settling the originating thread after a 1-line summary.
  2. Always include an explicit handback instruction on cross-machine launches telling the remote thread to open the follow-up job as a fresh top-level thread back on the originating environment once its work is merged/verified — naming exact `environmentId`, `projectId`, and a worktree from `origin/main` (or repo's default branch: `workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true }`), noting Claude's `codex-start-gate` rule on `modelSelection` — and then settle itself instead of pinging the old settled thread.
- **`plugins/cookbook/skills/cookbook/recipes/gemini.md`**: added a matching `Cross-machine handoff` cross-reference under `## Tools & fallbacks` pointing to `recipes/parallel-chats.md` and `recipes/model-budget.md`, clarifying that `codex-start-check.mjs` applies to local checkouts only.
- **`plugins/cookbook/compression-manifest.json`**: updated hashes, byte/token counts, and `audited: true` entries for both edited recipes after independent semantic audit.

## Verification
- Independent semantic audit (`research` subagent) caught 2 HIGH (`codex-start-check.mjs` local-only scope on remote launches; Claude `codex-start-gate` blocking explicit non-Claude `modelSelection` on `t3_thread_launch`), 1 MEDIUM (complete `workspaceStrategy` fields, `merged/verified` wording, non-`main` default branch note), and 2 LOW findings (originating-thread settle step, naming `t3_thread_launch` in `gemini.md`); all 5 fixed and verified clean (0 HIGH, 0 MEDIUM, 0 LOW) on re-audit.
- `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and `npm test` all passed locally.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and `ai-review` on PR.
- Post-merge release maintenance verification recorded at `~/.local/share/claude-cookbook/evidence/2026-12-04-cross-machine-handoff-handback/release-<sha>.log`.

## Outstanding
- None.

## Dead ends
- `sandbox-run.mjs --push .` exited 75 on this host (`claude-cookbook` not in local `upload-allowed.txt`); verified full suite locally (`npm test`: 872 pass, 0 fail, 2 skipped) and via GitHub Actions CI (`test`, `codeql`, `semgrep`).

## Evidence
- Test runs, CI checks, and AI review recorded in this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-04-cross-machine-handoff-handback/release-<sha>.log`
