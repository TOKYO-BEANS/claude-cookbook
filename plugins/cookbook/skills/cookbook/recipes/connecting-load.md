# What a server costs a session start, and how it loads

Measured 16 November 2026 (Claude Code 2.1.325, Opus 5.5, tool search on): 1st-req input tok of new session, all servers on vs 1 omitted (repeats <=10 tok apart). All 9: 67,356; none: 48,100 (table lists 8: 1 plugin since retired, 2,303 tok, removed 15 Dec 2026).

|Server|Tok|Sessions calling (/557, 30d)|Loads|
|---|---|---|---|
|firecrawl|11,407|35|deferred since 16 Nov: 1,376 now|
|parallel-search (plugin)|1,783|75|every session|
|Claude Docs (claude.ai)|1,656|5|every session (owner: leave)|
|graphify|965|78|every session|
|context-mode (plugin)|885|79|every session|
|cloudflare (plugin)|91|10|every session (owner: leave)|
|cloudflare-docs|52|10|every session (owner: leave)|
|stagehand|39|1|child session only since 17 Nov (memory; owner's "leave" was on tokens)|

After the 2 moves (Firecrawl deferred; 1 plugin, since retired, made project-only): 55,308 tok (-12,048). T3 Code's own server is absent in headless runs and was not measured.

- **Memory too:** each `stdio` server spawns a process/session (Stagehand's 2 used ~450 MB across 14 sessions, 17 Nov) -> moved to way 3.
- **Cost drivers:** tool search defers defs until needed; server still costs tool names + instructions + author's always-load tools (5 of Firecrawl's = 10,031 tok).
- **Measure first:** `scripts/measure/servers.mjs` in Cookbook repo (`run --arm all`, `without:<server>`, `plugin-off:<plugin>`, `defer:<server>`, then `report`). `defer` copies only entries recorded in `servers.json` by fingerprint (`fingerprint --server <name>`) — read entry before recording (why: a key in it goes to a temp file). <~100 tok: leave alone. Owner decides moves: ask once w/ saving, usage & move cost.
- **3 ways out of session start (lightest first):**
  1. `"alwaysLoad": false` in server entry (user scope, `claude mcp add-json`; Claude Code >=2.1.287). Stays connected; tools wait behind tool search -> call `ToolSearch` w/ `select:<tool name>` first. Not for plugin servers or claude.ai connectors (why: no user entry).
  2. Plugin off in user settings, on in project `.claude/settings.json` (`"enabledPlugins": {"<plugin>@<source>": true}`): Wix. In git -> T3 worktree threads inherit it (`settings.local.json` is not). Project CANNOT lift a `deniedMcpServers` deny.
  3. Child session w/ 1 server. Disabled plugin: `claude -p --setting-sources "" --plugin-dir <plugin dir under ~/.claude/plugins/cache>`. Set limits per [scripted-runs.md](scripted-runs.md) before real runs.
