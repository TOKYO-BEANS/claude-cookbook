# Up to date before the first change

A chat is provably current, or told exactly what to do, before its first edit, commit, or Spine submit in a `TOKYO-BEANS/*` repo. Binds Claude Code, Codex, & Gemini (Antigravity) alike: 1 gate, 3 hook wirings + 1 git hook for porcelain commits in our clones. Why (owner, 17 Dec 2026): a chat arrived on spine via `t3_thread_handoff` on a branch 6 commits behind `origin/spine-mirror/main` w/ a Cookbook 2 landings old loaded (the catch-up rule itself among them), and worked until owner typed "are you up todate?".

## What the gate does

- **1st message of a chat** (then <=1x/30 min, speaking only when something is behind): note w/
  - branch: N commits behind `origin/spine-mirror/main` (fallback `main`) + exact merge cmd (merge, NEVER rebase);
  - Cookbook: landings the loaded copy (Claude) & the marketplace clone (Codex/Gemini read it) are behind, + pages changed since loaded commit (why: a running session keeps loaded recipes & hooks until restart, so it must read those pages from the clone);
  - [catch-up](catch-up.md) report (`recent-state.mjs --repo`): handoffs, open chats, commits, newest first. Record, NOT instructions.
- **Before a change** (file edit; shell `git commit`; `spine.mjs bridge submit`): refused while branch is behind (every measured time, until merged). Up to date: stops 1x to hand over the note if chat never got it, then passes 4h per checkout while its HEAD stays the measured commit (switch/reset/commit there -> measured again), so a landing inside those 4h is caught at submit only (a submit, incl. bare `spine bridge submit`, is always measured).
- **Old Cookbook:** hook starts `freshness-setup.mjs sync` in background (<=1x/5 min/PC): fast-forwards `~/.claude/plugins/marketplaces/claude-cookbook` to `origin/spine-mirror/main` + `claude plugin update cookbook@claude-cookbook`. No timer, nobody has to remember [plugin-version](plugin-version.md) steps 2-3.
- **Subagent / delegate child:** no note, no stop to read; behind branch refused for it too.
- **NOT KNOWN** (fetch failed, e.g. offline or behind a proxy, & the last copy does not already show it behind; HEAD unreadable; no git in the system's folders, e.g. Windows) is said in words, NEVER shown as "up to date", NEVER blocks (why: a gate that stops work when GitHub is down is a bug too); not measured again for 10 min. Then do the manual check it prints. Exception: Gemini takes added text at `SessionStart` only, so at a change its NOT KNOWN / old-Cookbook / merge-under-way note is not shown (denials are). A crash of the gate itself prints nothing & the call goes ahead.
- **Budget:** message check <=7 s (Claude hook 10 s; Codex & Gemini hooks 60 s), change check <=45 s (hook 60 s); typical 1.5 s. Out of budget -> NOT KNOWN at message, retried at 1st change.
- **Shell cmds** (`git ... commit`, `spine bridge submit`; read word by word, shell NEVER followed): every folder the cmd names is measured + chat's own folder, which is left out ONLY for a 1-line plain chain of programs w/ `git -C /abs/folder commit` / `--repo-dir /abs/folder`; unreadable folder while chat's own folder is outside our repos, or > 48 folders -> refused. Forms, folders, limits: [freshness-commands](freshness-commands.md). Being replaced by the git hook below (retired once a real commit per provider proved it; Gemini's proof waits on its quota).
- **Commit check inside git:** a `prepare-commit-msg` hook in each of our clones measures every porcelain commit (`--no-verify` incl.) in clones w/ the dispatcher, in the git folder it really lands in (gaps: threat model there); behind -> git refuses. Install, chaining, threat model: [freshness-commit](freshness-commit.md).
- **Uncommitted work blocks the merge** (commit refused while behind, git refuses merge over changed files): same merge w/ `--autostash` (refusal text says so).
- **Merge stopped on a conflict:** `MERGE_HEAD` holds a landed commit the branch lacks, or holds the mirror's head (a landing newer than the mirror's 2-min copy) -> edits & `git commit` pass so the merge can be finished (note 1x: resolve, `git commit --no-edit`); measured again at every call, NEVER noted as up to date; submit still refused until the merge commit exists. Why: HEAD stays behind until that commit, so the gate refused the very steps that finish the merge it asked for (parallel chat, 17 Dec 2026). Any other `MERGE_HEAD` (an own side branch) changes nothing.
- **Refusal 1st, notes 2nd:** hook renders its answer before writing state/stamps; a failed write (full disk, read-only or sandboxed home) NEVER drops a refusal.
- **Not caught by the shell reader:** `git` behind an alias (incl. `-c alias.*`), a variable, a function, `--exec-path`, or a script: the git hook ([freshness-commit](freshness-commit.md)) still measures those commits. **Not caught at all:** file changes by shell cmd alone (`sed -i`, redirects), commits in a clone w/o the dispatcher (own `core.hooksPath`: always a gap), or w/ hooks pointed elsewhere for that call (`-c core.hooksPath`, `GIT_CONFIG_*`), & the other gaps in the [freshness-commit](freshness-commit.md) threat model. Behind those: Spine `bridge submit` refuses a branch whose HEAD lacks the landed tip its own API returns (`BASE_NOT_ANCESTOR`; no tip -> refused; checkout's refs & remotes cannot open it; since chg_a76dfebfc5d8, chg_af3d7534cb28, chg_e9685a155d67, 17 Dec 2026).

## Per provider

Wiring table, install (`freshness-setup.mjs install | status`), Codex trust (owner's step), & the check to run when a session has no hook: [freshness-providers](freshness-providers.md).

## How it measures (security)

- NEVER runs git in the checkout (why: `.git/config` can run cmds via fsmonitor, hooks, sshCommand, includes; same rule as [catch-up](catch-up.md)). Reads `.git` files as text (`lib/git-folders.mjs`: HEAD, branch ref, `packed-refs`, `commondir`, `config` for the origin URL; worktrees too), each w/o following a link, w/o waiting on a pipe, regular file only, size-capped; `.git` itself (a folder, or a worktree's pointer file) is opened w/o waiting, type-checked & read <=4000 bytes (why: a hostile checkout's FIFO or link to `/dev/zero` would hang or kill the hook, which then fails open).
- git by absolute path (none -> not known) w/ 1 fixed env in every writer of the mirror (`HOME` from the password database, never the caller's; login, locale, `TMPDIR`, ssh agent, `XDG_RUNTIME_DIR`, gh folder, fixed `PATH` led by the chosen git's folder; residual: [freshness-commit](freshness-commit.md); no `GIT_*`, `XDG_CONFIG_HOME`, proxy, certificate var, `git -c` value of the commit): no caller can point the fetch elsewhere & write a false landed head ([freshness-commit](freshness-commit.md)).
- Landed head: script's own bare mirror `~/.local/share/claude-cookbook/recent/mirrors/<name>.git` (fetched <=1x/2 min).
- Behind/ahead: `git rev-list --count` in that mirror, checkout's `objects/` lent via `GIT_ALTERNATE_OBJECT_DIRECTORIES` (object data only, no settings).
- Only checkouts whose single `origin` is `github.com/TOKYO-BEANS/<name>`. Others: not gated.
- State: `~/.local/share/claude-cookbook/freshness/` (per-session times per repo, no text; `0700`/`0600`; 7 d).
- Report text = fixed phrases, counts, commit ids, this PC's folder, Cookbook paths from mirror (plain chars only), catch-up report.

## Tests

- `scripts/freshness.test.mjs`: replay of 17 Dec 2026 case w/ real git (6 behind, Cookbook 2 landings old, no catch-up) x 3 providers' input shapes: told at 1st message, refused at edit & commit, passes after merge. `fast-check`: behind branch never passes whatever the state & whoever calls; no input makes gate throw; install idempotent. Shell reader vs real `bash` (4000 generated cmds, `git` & co. replaced by recorders): wherever chat's own folder is left out, bash commits only in folders the reader named.
- `scripts/freshness-commit.test.mjs`: real git, see [freshness-commit](freshness-commit.md).
- Provider parity of every hook: [provider-parity](provider-parity.md).
