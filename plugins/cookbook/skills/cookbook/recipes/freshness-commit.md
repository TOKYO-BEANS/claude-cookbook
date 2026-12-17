# Freshness: the commit check inside git

Part of the [freshness](freshness.md) gate. Why (owner, 17 Dec 2026: "Instead of trying the same thing again and again, attack it from a fresh angle"): 8 AI reviews in a row each found a shell spelling the gate's command reader measured in the wrong repository; git itself knows where a commit lands.

## What it does

- `prepare-commit-msg` dispatcher in each of our clones' hooks folder (`freshness-setup.mjs install`; each chat message tries to add it to its own clone if missing; where it cannot, the chat is told (never a subagent), at most 1x per 30 min). git runs it for every commit, `--no-verify` incl., & every merge commit, w/ a file in the git folder the commit really lands in; `freshness-commit.mjs` measures that folder, every commit, no pass. No shell text read: alias, script, function, `eval`, `GIT_DIR`, switched branch, retargeted `.git` file all land where measured. Behind -> exit 10, git refuses w/ merge cmd; else passes (NOT KNOWN, old Cookbook on stderr); crash or missing script never blocks (said). A hook already there runs after it, unchanged, as `prepare-commit-msg.before-cookbook`; `core.hooksPath` (husky & co.) never written, `status` reports it w/ the line to add. Plain git by a person in our clones is gated too: intended.
- Refusal text = the gate's branch lines (behind count, exact merge cmd, `--autostash` way out) + "The commit is refused". Merge under way whose `MERGE_HEAD` is landed history -> passes (the merge commit itself, conflict or not); next commit measured again.
- Install: `freshness-setup.mjs install` writes the dispatcher into every clone of ours under `~/work`, `~/Desktop`, `~/.claude/plugins/marketplaces`, `~/.t3/worktrees` (origin `TOKYO-BEANS/*` only; worktrees share their clone's hooks folder); `status` lists each, exit 1 on `missing`, `custom`, `unreadable` or a dispatcher whose script is not in the Cookbook clone yet. Idempotent; an earlier moved-aside hook is kept as `.before-cookbook.old-<ms>`, never deleted. Dispatcher runs `/usr/bin/node <marketplace clone>/plugins/cookbook/hooks/freshness-commit.mjs`, so landings reach it at next `sync`.

## Threat model

- Protects: ordinary commits & submits vs stale history, any provider & plain git. Checkout metadata (`.git` files, config) = untrusted data: read as text, NEVER executed.
- Out of scope: hooks disabled on purpose (`-c core.hooksPath=/dev/null`, dispatcher removed), other git implementations (libgit2, JGit, GitHub API), raw plumbing (`commit-tree` + `update-ref`), `git am` & `git stash` (git runs no `prepare-commit-msg` for them; cherry-pick, rebase, revert, `--amend` are checked); Spine checks at submit.
- Bugs: wrong repo measured; ordinary commit missed; silent install gap; current worktree B blocked by stale checkout A; checkout config executed.

## Tests

- `scripts/freshness-commit.test.mjs` (real git, each refusal w/ its passing control): stale A & current B (+ worktree), here-document messages; absolute git, alias, script, exported `GIT_DIR`, `--no-verify`, function, `eval`; branch switch & `.git` retarget; clean merge, conflict, landing mid-merge; earlier hook order & failure kept; third-party clones untouched; hostile config & env never run; crash never blocks.
