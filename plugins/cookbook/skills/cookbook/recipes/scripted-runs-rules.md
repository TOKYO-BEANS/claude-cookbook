# Scripted Claude Code runs: permission rules and limits

- File rules use `Edit(...)` (covers Write tool too). `Write(path)` NEVER matches. Absolute paths need 2 leading slashes: `Read(//home/mk/dir/**)`.
- `Read` rules also scope `Grep` & `Glob`: under `dontAsk` w/ only `Read(//dir/**)` allowed, all 3 work inside & are refused outside (Claude Code 2.1.325 Windows; 2.1.328 laptop, 19 Nov 2026). Bare `Glob` or `Grep` in `--allowedTools` lets run search all user-readable files.
- Bash allow rule matches cmd word-for-word. Rephrased cmd is denied yet can still exit 0 doing nothing -> check result, not exit code.
- Under `acceptEdits`, add `--disallowedTools Bash` unless run needs shell (why: `echo >>` into working-dir file went through outside `Edit(...)` allow list on laptop 2.1.328; outside working dir it was held).
- `.claude/` is protected: headless runs cannot edit it even w/ allow rule -> run self-editing skills interactively.
- Read `--output-format stream-json` to confirm skill ran (shows tool calls, denials, errors).
- `--setting-sources project` does NOT exclude user's `~/.claude/CLAUDE.md` (Claude Code 2.1.325, 15 Nov 2026: run named both rules files). To exclude it, pass `--settings` w/ `claudeMdExcludes` naming it; prove via 1 cheap run listing instruction files (`scripts/measure/measure.mjs probe` in Cookbook repo).
- `dontAsk` honours every loaded allow rule: keeping user settings lets run call their allowed tools even w/o `--allowedTools`. To block all calls w/o altering model's tool view, add PreToolUse hook exiting 2 in `--settings` (because deny rule or `--tools ""` drops tools from context; see `scripts/measure/servers.mjs`).
- Limits: `--setting-sources project,local` & `--strict-mcp-config` narrow loading but do NOT isolate run. Claude Code still writes under user profile (`~/.claude.json` backups, session-env dirs). `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` was set on every run, but no run proved it stops memory saves.
