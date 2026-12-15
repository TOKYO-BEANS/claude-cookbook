# Scripted Claude Code runs (`claude -p`)

From 94 local headless runs (Claude Code 2.1.314, Oct 2026); each rule below was broken >=1 time.

- Pass every limit on CLI: `--model` (`claude-opus-5-5` or `claude-fable-5-2`; NEVER Sonnet or Haiku per owner 5 Dec 2026 rule), `--effort high` (NEVER `low`/`medium`), `--permission-mode` (`dontAsk` or `default`, each w/ `--allowedTools`, or `acceptEdits`; NEVER `bypassPermissions` or `--dangerously-skip-permissions`), `--max-budget-usd`, `--no-session-persistence` (why: w/o it, transcript saves under `~/.claude/projects`).
- Load only needed capabilities: `--tools` (built-ins), `--strict-mcp-config` + `--mcp-config` (MCP servers). Dropping `user` from `--setting-sources` also drops user deny rules -> drop `user` ONLY when both tools & MCP servers are limited to the job.
- `--tools ""` is incomplete (Claude Code 2.1.323, 13 Nov 2026): run still receives server-side advisor tool (hidden from stream tool list; visible only in `--debug-file` log). `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` (not in `--help`) removes it.
  - `--setting-sources ""` keeps user plugins from loading & their prompt hooks from receiving prompt.
  - `apiKeySource` in stream `init` event shows plan login (`none`) vs key.
- MCP startup race: hold prompt until MCP servers connect (`--input-format stream-json`; write prompt to stdin once `--debug-file` logs `MCP server "<name>": Successfully connected` for each). Why: immediate prompts run w/o still-connecting servers -> thousands-of-tokens drift & missing tools (held back: repeats agreed within 10 tokens, `scripts/measure/servers.mjs`).
- Bash results can end w/ harness line ("Shell cwd was reset to …"). Runs told to end w/ cmd output copied it & dropped line 1 until prompt named both: keep every line from 1st, omit harness line.
- **Subscription only, NEVER API usage** (owner, 20 Nov 2026: "we should not run over API usage, only Claude Subscription Token"). No Claude API key & no Messages API calls.
  - Script needing Claude runs locked-down `claude -p` w/ plan token (key store `claude-plan-review`, made w/ `claude setup-token` under subscription login) as `CLAUDE_CODE_OAUTH_TOKEN` in that run only, in empty env (so no `ANTHROPIC_API_KEY` reaches it), and refuses any run whose `apiKeySource` is a key.
  - Patterns: Spine AI Change Reviewer / Depot `ai-review` ([ai-review](ai-review.md)) & 1st site's visual-check judge ([how it is built](visual-check-build.md)): name model every run, cap spend at API list rates (`--max-budget-usd`), log usage beside output.
  - Long jobs away from the laptop run on Spine (`spine`, [spine-roundtrip](spine-roundtrip.md)); Depot `sandbox-claude.mjs` (`claude-depot`, [sandboxes-claude](sandboxes-claude.md)) is warm backup only until 17 Dec 2026 Stop #1.
- Run changing something people use (files, mail, data, page) leaves summary, changes & undo: [agent-changes](agent-changes.md).
- More: [permission rules and limits](scripted-runs-rules.md).
