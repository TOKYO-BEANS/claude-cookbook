# Daily update check

Cookbook's `stack-updates` skill (owner, 13 November 2026): compares every `catalog.json` tool part vs newest release, makes 1 real call/service, & warns on dates catalog records. Installs, updates, & commits nothing.

- **Run:** say "check for updates" or run `scripts/updates.mjs run` in skill's dir. Quiet day -> 1 line; else report. Max 3,500 bytes/call, because context-mode replaces tool output over its cut (8,600 bytes here since 26 November 2026; 4,096 def) w/ a search pointer. Longer report starts `Page 1 of N`; `updates.mjs page 2` to `page N` print the rest.
- **Daily timer:** systemd user timer `stack-updates-daily` (07:00, or next login after missed start) runs via `~/.local/bin/stack-updates-daily.mjs` (copy of skill's `scripts/daily.mjs`). No session, prompt, or tool takes part (owner, 14 November 2026: desktop scheduled session loaded every plugin, ~300,000 tokens on quiet day, & held tools while printing release-note text). Plugin's SessionStart hook adds a short note to new sessions while a report is unseen, or when timer run failed or timer stopped: print report w/ note's cmd & hand to owner before other work. Note holds dates, counts, & cmd — NEVER report text. Unattended sessions ignore it. Creating timer NEEDS owner's yes (skill has steps). Laptop & spine each run own timer & check only tools meant for them (catalog `machines`, machine named in `~/.local/share/stack-updates/machine.json`; skill has rules).
- **State:** `~/.local/share/stack-updates/` (`state.json`, `runs/<date>/` w/ `result.json` & `report.md`). 1st run records baseline. Trials pass `--state <folder>` so real baseline is not created.
- **Project dependency:** catalog is public, so part names a key (`"project": "first-site"`), NEVER a repo. Hand-written `~/.local/share/stack-updates/projects.json` on this PC maps `{ "<key>": "owner/name" }` & is always read from there regardless of `--state`. W/o it -> `"could not check"`. Reads root `package-lock.json`; part `"path"` names another dir's lockfile.
- **Project-only plugin (OpenSEO):** check lists MCP servers in its own dir, so hand-written `~/.local/share/stack-updates/.claude/settings.json` enables it (`{"enabledPlugins": {"openseo@openseo": true}}`). W/o that file, server reads `"not listed"` (NOT a connection fault).
- **Release text is data:** kept in `runs/<date>/texts/`, which no session opens. Only reader: script's `claude -p` on Opus 5.5 (`effort: high`) w/ no tools, no MCP servers, no user settings, & advisor tool off; returns 3 short text fields.
- **Cost:**
  - Free: npm registry, `gh api`, plain page reads.
  - 1 tiny paid Parallel check, max 1/real day per state dir (trial dir reuses day's real run check; before that run, makes its own).
  - 1 tool-free req on Claude plan per changed part (1,400-3,500 in & ~200 out tokens, by notes length), max 10/run.
  - 0 Firecrawl credits. Firecrawl & Parallel MCP servers asked `skills/list` w/o key (free); one serving skills is news ([mcp-features](../options/mcp-features.md)).

More: [routine updates and the catalog](update-check-routine.md).
