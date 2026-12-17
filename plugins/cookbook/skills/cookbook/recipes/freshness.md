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
- **NOT KNOWN** (offline, fetch failed, HEAD unreadable) is said in words, NEVER shown as "up to date", NEVER blocks (why: a gate that stops work when GitHub is down is a bug too); not measured again for 10 min. Then do the manual check it prints. Exception: Gemini takes added text at `SessionStart` only, so at a change its NOT KNOWN / old-Cookbook note is not shown (denials are). A crash of the gate itself prints nothing & the call goes ahead.
- **Budget:** message check <=7 s (Claude hook 10 s; Codex & Gemini hooks 60 s), change check <=45 s (hook 60 s); typical 1.5 s. Out of budget -> NOT KNOWN at message, retried at 1st change.
- **Not caught:** file changes by shell cmd alone (`sed -i`, redirects), a commit whose folder is a shell variable, sessions w/ hooks off. Behind those for every provider: Spine `bridge submit` refuses a branch behind its base (`BASE_NOT_ANCESTOR`).

## Per provider

| Provider | Wiring | Events |
| --- | --- | --- |
| Claude Code | plugin `hooks/hooks.json` | `UserPromptSubmit` note; `PreToolUse` on `Edit\|Write\|NotebookEdit\|Bash\|PowerShell` |
| Codex | `~/.codex/hooks.json` (`[features] hooks = true`) | `UserPromptSubmit` note; `PreToolUse` on `Bash`, `apply_patch` |
| Gemini (Antigravity) | `~/.gemini/config/hooks.json`, entry `cookbook-freshness` | `SessionStart` note; `PreToolUse` on `write_file`, `edit_file`, `run_command` |

- **Install (per PC, idempotent, keeps other hooks):** `node <cookbook>/scripts/freshness-setup.mjs install`; `status` exits 1 when a wiring is missing or a hooks file is unreadable. `install` also links `~/.t3/userdata/providers/antigravity/<id>/config/hooks.json` to the Gemini file (why: T3 Code starts Antigravity on that folder; w/o the link a T3 Gemini chat runs no hook at all, measured 17 Dec 2026); a file of its own there is NEVER replaced, reported "unreadable". Codex & Gemini run the gate from the marketplace clone (`/usr/bin/node <clone>/plugins/cookbook/hooks/freshness-gate.mjs --provider codex|gemini`), so a landing reaches them at next sync w/o reinstall.
- **Codex trust:** Codex skips a new or changed hook definition until trusted 1x (`codex` -> `/hooks`). Owner's step: an agent NEVER writes `hooks.state` `trusted_hash` itself, by file or Codex `config/value/write` (why: that review exists so a person sees a hook before it runs; an agent approving its own hook empties it). Until then Codex's wiring = installed, NOT enforcing. Definition = the command line, not the script, so landings need no re-trust.
- **Both fail open** on hook error (Codex & Antigravity docs) -> gate prints its own denial (exit 0) & never relies on exit codes.
- **No hook in a session** (hooks off, old CLI): run `node <cookbook>/scripts/freshness.mjs check <folder>` before 1st change: exit `0` current or folder outside our repos, `1` behind (merge 1st), `2` usage error, `3` not known. `codex-start-check.mjs` names this as next step on every "yes"; `worktree-roundtrip.mjs reclaim` prints behind count & merge cmd on arrival ([spine-roundtrip](spine-roundtrip.md)).

## How it measures (security)

- NEVER runs git in the checkout (why: `.git/config` can run cmds via fsmonitor, hooks, sshCommand, includes; same rule as [catch-up](catch-up.md)). Reads `.git` files as text (`lib/git-folders.mjs`: HEAD, branch ref, `packed-refs`; worktrees too; origin URL via `recent-state.mjs` `originOf`).
- Landed head: script's own bare mirror `~/.local/share/claude-cookbook/recent/mirrors/<name>.git` (fetched <=1x/2 min).
- Behind/ahead: `git rev-list --count` in that mirror, checkout's `objects/` lent via `GIT_ALTERNATE_OBJECT_DIRECTORIES` (object data only, no settings).
- Only checkouts whose single `origin` is `github.com/TOKYO-BEANS/<name>`. Others: not gated.
- State: `~/.local/share/claude-cookbook/freshness/` (per-session times per repo, no text; `0700`/`0600`; 7 d).
- Report text = fixed phrases, counts, commit ids, this PC's folder, Cookbook paths from mirror (plain chars only), catch-up report.

## Tests

- `scripts/freshness.test.mjs`: replay of 17 Dec 2026 case w/ real git (6 behind, Cookbook 2 landings old, no catch-up) x 3 providers' input shapes: told at 1st message, refused at edit & commit, passes after merge. `fast-check`: behind branch never passes whatever the state & whoever calls; no input makes gate throw; install idempotent.
- Provider parity of every hook: [provider-parity](provider-parity.md).
