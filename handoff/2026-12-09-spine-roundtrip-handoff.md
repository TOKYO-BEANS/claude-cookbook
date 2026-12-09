# Spine <-> laptop auto-return rule and safe round-trip worktree handoff (9 December 2026)

Branch `chore/spine-roundtrip-handoff`. Owner request (9 December 2026, from a product-repo round-trip job): stop threads from staying stranded on the laptop after laptop-only steps finish, and fix Git worktree branch-in-use collisions (`branch already used by worktree`) plus stale worktree pile-up on `spine -> laptop -> spine` T3 Code `t3_thread_handoff` round-trips.

## What changed
- **`plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs`** (new zero-dependency helper):
  - `prepare-return`: switches the worktree onto a collision-free `<orig>-rt-<n>` hop branch at the same `HEAD` (keeping staged/unstaged edits untouched, refusing default branch or detached `HEAD`, stripping stacked `-rt-<n>` suffixes) and prints a host-portable `reclaim` command using `"$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs"`.
  - `reclaim`: locates any stale worktree holding `<orig>`, enforces all safety gates (not main worktree, not current worktree, path and realpath inside `.t3/worktrees/` unless `--allow-outside-t3`, unlocked, non-bare, directory present, zero in-progress git ops, completely clean via `git --no-optional-locks status --porcelain --untracked-files=all`, and both stale `HEAD` and local `refs/heads/<orig>` are ancestors of current `HEAD`; exits `2` touching nothing on any refusal), removes it with `git worktree remove` (never `--force`), moves `<orig>` to `HEAD`, switches back to `<orig>` preserving edits, restores `origin/<orig>` upstream when present, and deletes `<hop>` via `git branch -d`.
  - `prune`: sweeps only `.t3/worktrees/` worktrees passing every safety gate whose `HEAD` is an ancestor of `origin/HEAD` (or `--target <ref>`) and whose age is `>= --min-age-hours 24` (default 24h protects freshly created clean worktrees of active sibling chats).
- **`plugins/cookbook/hooks/owner-answers-lib.mjs`**, **`owner-answers-store.mjs`**, **`hooks.json`**:
  - `UserPromptSubmit`: on the laptop (`isLaptopHost`: `machine.json` `"laptop"`, or non-`spine` host holding `~/.local/share/stack-updates` or `~/.local/share/boat-chat/state.json`), adds a lightweight `Spine return` reminder to `additionalContext` at most once per hour per top-level T3 session (zero extra Node starts; silent on `spine`, in sandboxes, outside T3, and for subagents/delegates).
  - `PreToolUse`: matches `mcp__.+__t3_thread_handoff` and stops once per 10 minutes with the round-trip checklist and `worktree-roundtrip.mjs` path.
- **`plugins/cookbook/skills/cookbook/recipes/spine-roundtrip.md`** (new Spec v2 recipe), linked from **`SKILL.md`**, **`recipes/parallel-chats.md`**, **`recipes/sandboxes-boat-chat.md`**, and **`recipes/gemini.md`**: codifies the auto-return-to-`spine` rule, `t3_thread_launch` vs `t3_thread_handoff`, the `worktree-roundtrip.mjs` procedure, hook behavior + non-Claude direct compliance, and the upstream T3 Code limitation + retirement condition.
- **`plugins/cookbook/compression-manifest.json`**: refreshed with hashes/counts and `audited: true` after independent semantic audit.
- **Tests:** new `scripts/worktree-roundtrip.test.mjs`, expanded `scripts/owner-answers.test.mjs`, and updated pinned `hooks.json` matcher assertion in `scripts/codex-start-check.test.mjs`.

## Verification
- Independent semantic + doc-to-code + public-repo privacy audit (`research` subagent) caught 1 HIGH (host-specific `/home/...` path in `reclaimCommand` -> fixed to host-portable `"$HOME/.claude/plugins/marketplaces/claude-cookbook/..."`), 2 MEDIUM (personal username/hostname in test fixtures -> replaced with generic placeholders; manifest update), and 4 LOW findings (`realpath` symlink check on `.t3/worktrees/`, empty `--min-age-hours` validation, stacked `-rt-<n>` suffix stripping, doc/hook-description/test-hermeticity polish) — all fixed and verified.
- Local checks: `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and `npm test` (full suite — exact counts recorded in PR).
- Live read-only trial on `spine`: `node plugins/cookbook/skills/cookbook/scripts/worktree-roundtrip.mjs prune --dry-run` verified read-only `--no-optional-locks` inspection and 24h min-age protection for active sibling worktrees.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and AI review (or non-author Gemini 4 Neon High fallback review if `ai-review` is unavailable): pending on PR head.
- Post-merge release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-09-spine-roundtrip-handoff/release-<sha>.log`.

## Outstanding
- Upstream T3 Code `t3_thread_handoff` limitation: retire `prepare-return`, `reclaim`, and the `t3_thread_handoff` hook gate once an upstream T3 Code release handles round-trip worktrees natively (verified on a real `spine -> laptop -> spine` worktree round-trip).

## Dead ends
- Putting the `spine`-return reminder in `laptop-load-note.mjs` conflicted with `laptop-load-note.mjs`'s single-purpose contract (`scripts/idle-chats.test.mjs` asserts silence when memory is ample) and gated on `boat-chat/state.json`. Integrating it into `owner-answers.mjs` (`UserPromptSubmit`) avoided adding a new Node process start and works independently of `boat-chat`.
- Initial `prune` dry-run without a minimum-age guard flagged a freshly created clean worktree belonging to an active sibling chat researching at `origin/main`, and running `git status` before reading `mtime` refreshed the worktree index. Fixed by adding `--min-age-hours 24` (default), reading `mtime` before `status`, and passing `--no-optional-locks`.

## Evidence
- Test runs, CI checks, and PR review recorded on this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-09-spine-roundtrip-handoff/release-<sha>.log`
