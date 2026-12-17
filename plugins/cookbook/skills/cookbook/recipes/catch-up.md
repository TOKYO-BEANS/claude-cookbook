# Catch up newest first

A chat that starts on a repo (new chat, Inbox, or Claude back after a spent week) reads what changed lately before any older doc. Why: 17 Dec 2026, an Inbox chat read an 18 Nov `HANDOFF.md` study before the 16 Dec cutover files in `handoff/` & before live DNS, and needed steering to catch up.

- **Any provider, before reading any doc:** `node <cookbook>/scripts/recent-state.mjs --repo <name>` (`TOKYO-BEANS/<name>` or `<name>`; `--days 7` default, or `--since <ISO>`; `--no-fetch` skips `git fetch`). Prints, newest first:
  - handoff entries (`handoff/`, `Notes/Handoff/`, `docs/handoff/`) in window (date from file name, else last commit) + newest 3 even if older; flags a `HANDOFF.md` top entry older than newest `handoff/` file;
  - chats on that project open or active in window, w/ provider (Claude/Gemini/Codex) & open/settled;
  - live probe the repo declares: a line ``Live probe: `<command>` `` in its `CLAUDE.md` or `AGENTS.md`; printed, NEVER run by script (why: repo text could carry any command); run it yourself only if read-only (`dig`, `curl -sI`);
  - commits on `spine-mirror/main` (else `main`); Spine lands w/ empty message, so each is named by its handoff file, else first changed paths.
- **Own mirror, never the checkout:** git runs ONLY in script's bare blobless mirror `~/.local/share/claude-cookbook/recent/mirrors/<name>.git`, cloned from `https://github.com/TOKYO-BEANS/<name>.git` built from validated name (why: a checkout's `.git/config` can run commands via sshCommand, fsmonitor, hooks, includes, worktree config; guarding keys failed AI review twice, 17 Dec 2026). A project checkout must name 1 `github.com/TOKYO-BEANS/<name>` origin in `.git/config` (read as text; https or ssh), else "not read". A file the mirror cannot read (offline, `--no-fetch` w/o blob) prints "COULD NOT READ", never "absent". 1st run clones (~20 s), then ~1.5 s. `--all` reads only T3 projects at `~/work/<name>` or `~/Desktop/<name>`; unreadable T3 database prints "NOT KNOWN", exit 1, never "nothing happened".
- **Then** live state (probe, dashboards, DNS), **then** older docs.
- **Back after a provider was spent** (Claude, Gemini or Codex): `recent-state.mjs --all --since <when it ran out>` = 1 line/project: commits, chats active by provider, open chats, newest handoff. Read each named repo w/ `--repo`.
- **Size:** prints <=3,800 B (under context-mode's 4,096 B cut, [context-mode](context-mode.md)); whole report in `~/.local/share/claude-cookbook/recent/<name>-<time>.md`, read w/ ranged `Read`.
- **Money & date facts** (renewal, price, deadline) in a handoff carry a source line (invoice, dashboard page, or owner's words + date). Why: 17 Dec 2026, a "renewal date" was really the last payment date.
