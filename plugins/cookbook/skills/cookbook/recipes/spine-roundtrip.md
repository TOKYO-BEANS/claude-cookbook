# Spine <-> laptop thread round-trips

Owner rule (9 Dec 2026): `spine` is the default home for ongoing work (24/7 always-on, faster builds/checks, no laptop battery/RAM drain). Move to the laptop ONLY for laptop-only tools, and return automatically to `spine` once those steps finish.

## Auto-return to `spine`

- **Laptop-only tools:** `pass-cli` (Proton Pass vault), `agent-browser`, `~/.wix` / Wix MCP, `google` (Google Workspace CLI), Proton Mail Bridge (`proton-mail.py`), T3 built-in browser (`preview_*`), desktop GUI apps, local photos (`lightcraft`), or laptop-only OS keyring / device / admin SSH access.
- **Return automatically:** once laptop-only steps finish and remaining work can run on `spine` (code, tests, Spine Changes, reviews, deploys, Cloudflare/GitHub Free glue work, CI waits, or pinned waiting threads), check `t3_environment_links` for `spine` (`status === "reachable"`) & hand the thread back via `t3_thread_handoff`.
- **Stay on laptop ONLY when:** `spine` is unreachable/offline (say so in 1 line); the very next expected turn still needs laptop-only tools (e.g. right after an owner browser sign-in/CAPTCHA); or the entire job is finished and ready to settle right now.
- **`t3_thread_launch` vs `t3_thread_handoff`:** bounded laptop sub-task needing NO live conversation or uncommitted edits -> `t3_thread_launch` on laptop w/ explicit handback ([parallel-chats](parallel-chats.md) § Cross-machine handoff and handback; zero worktree collision). Ongoing thread needing live context/edits -> `t3_thread_handoff` below.
- **Linked-laptop `ops` delegation from `spine` (owner 9 Dec 2026):** when running on `spine` as an unprivileged user & needing owner-approved host ops (root/`sudo`/Docker/host config), check `t3_environment_links` & delegate to the linked laptop (e.g. `spine-ssh`) instead of asking owner to paste terminal commands.

## Safe round-trip worktree procedure (`worktree-roundtrip.mjs`)

1. **Before leaving `spine` -> laptop (`t3_thread_handoff`):**
   - Commit WIP on the branch first if safe (why: leaves `spine`'s original worktree clean for automatic cleanup on return).
   - Include in `continuationPrompt`: `spine` `environmentId`, current branch name `<orig>`, current `spine` worktree path (`t3_worktree_status`), & instruction to return automatically to `spine` via this recipe once laptop-only steps finish.
2. **Before returning laptop -> `spine` (or any repeat handoff to a host that may hold `<orig>`):**
   - Run:
     ```bash
     node <this skill's folder>/scripts/worktree-roundtrip.mjs prepare-return
     ```
     Switches to a collision-free `<orig>-rt-<n>` hop branch at the same `HEAD` (keeps staged/unstaged edits; refuses default branch or detached `HEAD`; strips prior `-rt-<n>` suffixes) & prints the exact `reclaim` command.
   - Call `t3_thread_handoff` to `spine` (`environmentId` from `t3_environment_links`), pasting the printed `reclaim` command into `continuationPrompt`.
3. **On arrival back on `spine`:**
   - Run immediately:
     ```bash
     node <this skill's folder>/scripts/worktree-roundtrip.mjs reclaim --branch <orig> --hop <hop>
     ```
   - **Then catch up (17 Dec 2026):** a reclaimed branch sat on another machine; `reclaim` prints how many commits it is behind `origin/spine-mirror/main` + the merge cmd (merge, NEVER rebase). Merge before the 1st change; the [freshness](freshness.md) gate refuses changes until then (why: a handed-off chat worked 6 commits behind until owner asked).
   - **Hard safety gates (ALL required; NEVER `--force`, NEVER `git branch -D`; exits `2` touching nothing on any refusal):**
     - stale worktree != main worktree & != current worktree;
     - path inside `.t3/worktrees/` (pass `--allow-outside-t3` ONLY after manual inspection);
     - NOT locked, NOT bare, directory exists (not `prunable`);
     - NO in-progress git op (`MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`, `rebase-merge`, `rebase-apply`);
     - completely clean (`git --no-optional-locks status --porcelain --untracked-files=all` empty — rejects modified, staged, & untracked files);
     - stale worktree `HEAD` AND local `refs/heads/<orig>` are ancestors of current `HEAD` (`git merge-base --is-ancestor`).
   - When all gates pass: removes stale worktree via `git worktree remove`, moves `<orig>` to `HEAD`, switches to `<orig>` (preserves uncommitted edits), restores `origin/<orig>` upstream if present, & deletes `<hop>` via `git branch -d`.
   - **On exit `2`:** inspect `git -C <stale> status` & `git log HEAD..<stale-head>` manually; NEVER force-remove unverified work.
4. **Periodic stale worktree sweep (`prune`):**
   - Always preview first (`--dry-run`) & cross-check open threads (`t3_thread_list`):
     ```bash
     node <this skill's folder>/scripts/worktree-roundtrip.mjs prune --dry-run
     ```
   - Removes ONLY `.t3/worktrees/` worktrees passing every safety gate above whose `HEAD` is an ancestor of `origin/HEAD` (or `--target <ref>`) AND age `>= --min-age-hours 24` (elapsed time since latest worktree/gitdir `mtime`; default 24h protects newly created clean worktrees of active sibling chats). Squash-merged PR worktrees stay untouched because their commits are not git ancestors of `origin/HEAD`.

## Hooks & non-Claude agents

- **Claude Code in T3 (`hooks/owner-answers.mjs`):**
  - `UserPromptSubmit` on laptop (`isLaptopHost`: `~/.local/share/stack-updates/machine.json` `"laptop"`, or non-`spine` host holding `~/.local/share/stack-updates` or `~/.local/share/boat-chat/state.json`): reminds at most 1x/hr per session to return to `spine` once laptop-only steps finish. Silent on `spine`, in sandboxes, outside T3, & for subagents/delegates.
  - `PreToolUse` on `t3_thread_handoff`: stops once per 10 min w/ the round-trip checklist & `worktree-roundtrip.mjs` path.
- **Gemini (Antigravity ACP) & Codex:** run NO Claude hooks -> follow this recipe directly (auto-return to `spine` + `worktree-roundtrip.mjs`).

## Upstream T3 Code limitation & retirement

- **Limitation (Dec 2026):** T3 Code's `t3_thread_handoff` leaves the originating worktree checked out on `<orig>` on `spine` when moving `spine -> laptop`, then attempts `git worktree add` on `<orig>` on return `laptop -> spine` — rejected by Git (`branch already used by worktree`) while accumulating stale worktrees.
- **Retirement condition:** once an upstream T3 Code release natively reuses, detaches, or cleans up the originating worktree on round-trip `t3_thread_handoff` (verified by a real `spine -> laptop -> spine` worktree round-trip on the same branch w/o collision or leftover worktree), retire `prepare-return`, `reclaim`, & the `t3_thread_handoff` hook gate; keep the auto-return-to-`spine` rule/reminder & `prune` if still needed.
