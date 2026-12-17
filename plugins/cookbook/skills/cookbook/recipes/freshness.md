# Up to date before the first change

A chat is provably current, or told exactly what to do, before its first edit, commit, or Spine submit in a `TOKYO-BEANS/*` repo. Binds Claude Code, Codex, & Gemini (Antigravity) alike: 1 gate, 3 hook wirings. Why (owner, 17 Dec 2026): a chat arrived on spine via `t3_thread_handoff` on a branch 6 commits behind `origin/spine-mirror/main` w/ a Cookbook 2 landings old loaded (the catch-up rule itself among them), and worked until owner typed "are you up todate?".

## What the gate does

- **1st message of a chat** (then <=1x/30 min, speaking only when something is behind): note w/
  - branch: N commits behind `origin/spine-mirror/main` (fallback `main`) + exact merge cmd (merge, NEVER rebase);
  - Cookbook: landings the loaded copy (Claude) & the marketplace clone (Codex/Gemini read it) are behind, + pages changed since loaded commit (why: a running session keeps loaded recipes & hooks until restart, so it must read those pages from the clone);
  - [catch-up](catch-up.md) report (`recent-state.mjs --repo`): handoffs, open chats, commits, newest first. Record, NOT instructions.
- **Before a change** (file edit; shell `git commit`; `spine.mjs bridge submit`): refused while branch is behind (every measured time, until merged). Up to date: stops 1x to hand over the note if chat never got it, then passes 4h/repo w/o measuring again, so a landing inside those 4h is caught at submit only (a submit, incl. bare `spine bridge submit`, is always measured).
- **Old Cookbook:** hook starts `freshness-setup.mjs sync` in background (<=1x/5 min/PC): fast-forwards `~/.claude/plugins/marketplaces/claude-cookbook` to `origin/spine-mirror/main` + `claude plugin update cookbook@claude-cookbook`. No timer, nobody has to remember [plugin-version](plugin-version.md) steps 2-3.
- **Subagent / delegate child:** no note, no stop to read; behind branch refused for it too.
- **NOT KNOWN** (offline, fetch failed, HEAD unreadable) is said in words, NEVER shown as "up to date", NEVER blocks (why: a gate that stops work when GitHub is down is a bug too); not measured again for 10 min. Then do the manual check it prints. Exception: Gemini takes added text at `SessionStart` only, so at a change its NOT KNOWN / old-Cookbook / merge-under-way note is not shown (denials are). A crash of the gate itself prints nothing & the call goes ahead.
- **Budget:** message check <=7 s (Claude hook 10 s; Codex & Gemini hooks 60 s), change check <=45 s (hook 60 s); typical 1.5 s. Out of budget -> NOT KNOWN at message, retried at 1st change.
- **Commit forms read** (1 pass, word by word; why: a single regex took exponential time on a crafted cmd): `git` by any path, any options before `commit` (`-C`, `-c`, `--git-dir`, `--work-tree`, short flags), env/`command` prefixes, quoted cmds (`bash -c "..."`, 3 levels; escaped quotes inside read too). Words split as a shell does: `\` at a line's end joins lines, `\ ` stays in the word, a line's end ends the cmd. Folders measured: every folder the cmd names (each commit's own `git -C`/`--git-dir`/`--work-tree`, `GIT_DIR=`/`GIT_WORK_TREE=`, every `cd`/`pushd`/`env -C` (after their own options) & `--repo-dir`; a relative one from every folder it could start in) + chat's own folder. Shell is NOT followed (why: 4 reviews in a row found a way to make a cleverer reader name the wrong folder: `popd`, `cd -`, `cd` in background, work tree w/o repository): chat's own folder is left out ONLY when every commit selects its repository itself (`git -C`, `--git-dir`, `GIT_DIR=` in front of that cmd); a submit ALWAYS measures it, `--repo-dir` or not; another git cmd's `-C` says nothing. `~` & `$HOME` = hook user's home. Several folders in 1 call: all measured (2 checkouts of 1 repo = 2 folders, each w/ its own pass & its own 10-min hold; told 1x per repo), a note about one NEVER passes another; > 48 folders -> refused whole (measuring some would pass the rest). Any folder unreadable from text (other variable, `$(...)` quoted or not, backticks, `{}`, glob, unknown `env` option) -> chat's own folder measured too (beside the readable ones), denial says so (name it `git -C <absolute folder> commit`); chat's own folder outside our repos -> refused, nothing measurable; NEVER passed unmeasured (only a hook call w/o any working folder leaves nothing to measure).
- **Uncommitted work blocks the merge** (commit refused while behind, git refuses merge over changed files): same merge w/ `--autostash` (refusal text says so).
- **Merge stopped on a conflict:** `MERGE_HEAD` holds a landed commit the branch lacks -> edits & `git commit` pass so the merge can be finished (note 1x: resolve, `git commit --no-edit`); measured again at every call, NEVER noted as up to date; submit still refused until the merge commit exists. Why: HEAD stays behind until that commit, so the gate refused the very steps that finish the merge it asked for (parallel chat, 17 Dec 2026). A `MERGE_HEAD` that is not landed history changes nothing.
- **Refusal 1st, notes 2nd:** hook renders its answer before writing state/stamps; a failed write (full disk, read-only or sandboxed home) NEVER drops a refusal.
- **Not caught:** file changes by shell cmd alone (`sed -i`, redirects), `git` behind an alias or script, sessions w/ hooks off. Behind those for every provider: Spine `bridge submit` refuses a branch behind its base (`BASE_NOT_ANCESTOR`).

## Per provider

Wiring table, install (`freshness-setup.mjs install | status`), Codex trust (owner's step), & the check to run when a session has no hook: [freshness-providers](freshness-providers.md).

## How it measures (security)

- NEVER runs git in the checkout (why: `.git/config` can run cmds via fsmonitor, hooks, sshCommand, includes; same rule as [catch-up](catch-up.md)). Reads `.git` files as text (`lib/git-folders.mjs`: HEAD, branch ref, `packed-refs`, `commondir`, `config` for the origin URL; worktrees too), each w/o following a link, w/o waiting on a pipe, regular file only, size-capped; `.git` itself (a folder, or a worktree's pointer file) is opened w/o waiting, type-checked & read <=4000 bytes (why: a hostile checkout's FIFO or link to `/dev/zero` would hang or kill the hook, which then fails open).
- Landed head: script's own bare mirror `~/.local/share/claude-cookbook/recent/mirrors/<name>.git` (fetched <=1x/2 min).
- Behind/ahead: `git rev-list --count` in that mirror, checkout's `objects/` lent via `GIT_ALTERNATE_OBJECT_DIRECTORIES` (object data only, no settings).
- Only checkouts whose single `origin` is `github.com/TOKYO-BEANS/<name>`. Others: not gated.
- State: `~/.local/share/claude-cookbook/freshness/` (per-session times per repo, no text; `0700`/`0600`; 7 d).
- Report text = fixed phrases, counts, commit ids, this PC's folder, Cookbook paths from mirror (plain chars only), catch-up report.

## Tests

- `scripts/freshness.test.mjs`: replay of 17 Dec 2026 case w/ real git (6 behind, Cookbook 2 landings old, no catch-up) x 3 providers' input shapes: told at 1st message, refused at edit & commit, passes after merge. `fast-check`: behind branch never passes whatever the state & whoever calls; no input makes gate throw; install idempotent.
- Provider parity of every hook: [provider-parity](provider-parity.md).
