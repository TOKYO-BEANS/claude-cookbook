# Connector and skill register

Per-session Claude Code loads (job, usage, route) via "Connecting a new app or service" (`recipes/connecting.md`): Cookbook -> maker's official connector/CLI -> community CLI -> small API script -> MCP last. Project-only MCPs -> project scope, not user scope.

- **Census (2 Nov 2026):** fresh desktop `session_connectors_status` + prior 30d calls, each `tool_use` id once (`scripts/usage-census.mjs` beside this file). "Folders" = calling transcript folders, not projects. Calls reflect pre-2 Nov setup (before user-scope Aikido, GitHub, REA & 3 Cloudflare servers left, OpenSEO -> project scope, 2 unused connectors disconnected). 0 calls = removal candidate.
- **Load cost (16 Nov 2026):** per-server session-start cost + prior 30d calls (`recipes/connecting-load.md`); 2 servers changed loading that day (see rows).
- **Project scope (plugins):** `false` in user settings, `true` in project tracked `.claude/settings.json`.

## Servers and connectors

| Server | Kind | Job | Calls (folders) | Tool names | Route & decision |
|---|---|---|---|---|---|
| graphify | user, HTTP | code graph: symbols, callers, impact, tests | 685 (5) | 28 | User-scope MCP (no CLI). Keep: most called, across code projects |
| firecrawl | user, HTTP | hosted scrape, search, crawl, map, agent | 273 (11) | 31 | MCP + `firecrawl` CLI (scripts). Keep: page-extraction; crawl & agent have ask rules. Deferred 16 Nov (`"alwaysLoad": false`): was 5 full-loaded tools (11,407 tokens/session) -> 1,376 now, every tool via tool search |
| openseo | plugin, HTTP | SEO: audits, keywords, competitors, backlinks, local SEO, reports | 186 (3 projects), 30d to 16 Nov | 85 | Project scope (`"openseo@openseo": false`; `true` in 2 site projects). Done 16 Nov (2 Nov move had not held: on in user settings): 2,303 tokens/session, 32/557 sessions |
| Firecrawl | claude.ai connector | search, developer, research indexes | 1 (1) | 10 | Disconnected 3 Nov: dup of user `firecrawl` (same tools); connectors used only in Claude Code |
| parallel-search | plugin, HTTP | web search/fetch; since 0.12.0 (14 Nov 2026) research (needs sign-in, not set up), typed decisions, verticals, image search | 383 (17) | 8 (2 pre-0.12.0) | Plugin MCP; `parallel-cli` (extract, research). Keep: default research. 2->8 names after move to `mcp.parallel.ai/mcp/claude`; `web_search`, `web_fetch` kept names |
| cloudflare | plugin, HTTP | API `execute`, `search`, docs | 25 (5) | 4 | Plugin MCP; Wrangler (D1), API (Workers logs)—MCP login lacks those scopes. Keep: 4 names, full API |
| cloudflare-docs | user, HTTP | docs search | 40 (4) | 2 | User-scope MCP. Keep: weekly, 2 names |
| stagehand | none: child session, stdio | cloud browser automation: `run`, `snapshot`, `screenshot` | 18, 1 project (14-15 Nov 2026) | 3 | Child MCP (`~/.local/share/stagehand-mcp.json`); `browse` CLI (single/scripted step). Trial added 14 Nov (owner "install and use"); kept 15 Nov (browser work). Left user scope 17 Nov: 2 Node processes/session (~450 MB across 14 concurrent) for 1/557 sessions. Review 28 Nov: if 0 child-session calls -> propose retiring to owner (uninstall is owner's) |
| aikido-mcp | plugin, stdio | local scans & issues | 1 (1); 2 Nov removed user-scope copy: 27 (25 daily fixer probes, 2 dependency scans) | 10 | Project scope (`"aikido@claude-plugins-official": false`; `true` in 0 Linux laptop projects -> no session starts it. 20 Nov 2026: Windows `settings.local.json` did not move). Done 2 Nov: ~188 MB & 5 processes/open session for ~2 scans/month; daily fixer removed with Stack Atlas dashboard 12 Nov |
| wix-mcp | synced claude.ai plugin, HTTP | site work, 11 `wix:*` skills | 37 (2) | 34 | Project scope (`"wix@synced": false`; `true` in 1 site). Done 2 Nov: 1 site; longest skill descriptions |
| Wix | claude.ai connector | dup of `wix-mcp` | 11 (2) | 32 | Disconnected 3 Nov: owner uses connectors only in Claude Code, not claude.ai chat. Runs in site dir via `wix-mcp` (`ListWixSites` verified after) |
| Shopify | claude.ai connector | docs & store tools | 3 (1), all docs search | 48 | Disconnected 3 Nov (same reason). Shopify CLI (themes); project Admin API scripts (store data); project-scope server if more needed |
| Wispr Flow | claude.ai connector | meeting notes & scratchpad | 0 | 15 | Disconnected by 3 Nov (same reason); none needed in Code |
| Google Drive | claude.ai connector | files | 8 (1) | 11 | Official; disconnected 3 Nov by owner. Download needed file to project dir, or reconnect per task |
| Claude Docs | claude.ai connector | Claude's own docs | 60 (4) | 8 | First-party. Keep: doc route |
| context-mode | plugin, stdio | keeps big tool output out of context: `ctx_execute`, `ctx_batch`, `ctx_search`, `ctx_doctor` | new 5 Nov | 9 | User-scope plugin MCP; bundle `cli.mjs` (`doctor`). Added 5 Nov by owner (all projects & new sessions). 1 Node process/session; recount next census |
| Adobe for creativity | claude.ai connector (denied: terminal, T3 Code) | photo masks, cut-out, straighten, blur, expand; Adobe Fonts | 1 site's photos (10 Nov) | 0 in session | Official hosted; Adobe refuses direct Claude Code connection. Retired 17 Nov: owner cancelled trial -> no map job, child-session script gone. Stays denied here. Disconnecting in claude.ai (desktop still loads it) is owner's call |
| scheduled-tasks | desktop app | scheduled runs | 177 (7) | 6 | Built-in. Keep |
| atlas (Stack Atlas CLI) | own CLI, 1 process/cmd | status, Sync, `Claude Code:` records | 6-12 Nov | 0 | None: removed 12 Nov (owner slimmed Stack Atlas to standard & `sa-*` workflows; dashboard deleted) |

Unlisted desktop built-ins: sessions, pull requests, browser, Chrome, computer use, terminal, widgets, connector registry.

**Desktop Code connectors:** App ignores `deniedMcpServers` for delivered connectors. Terminal sessions honour it. Only other toggle (`+ > Connectors`, same as app connector tool) persists to new sessions, but open bug `anthropics/claude-code` issue 101370 (11 Oct 2026) reports it also disables the connector in claude.ai chat & Cowork. Per-project choice = open request issue 106619. Until one exists, connectors wanted in chat stay connected & load tool names in every desktop session.

## Skills

- **Controls:** Skills cost descriptions every session until used. `skillOverrides` (`on`, `name-only`, `user-invocable-only`, `off`) covers personal, project, bundled & MCP-served skills (`"<server>:<skill>": "off"`, proven 25 Nov 2026; `deny` rules do NOT remove them from listing: [mcp-features](options/mcp-features.md)). Plugin skills (incl. claude.ai synced) follow plugin scope via `enabledPlugins` (`"<name>@synced"` for synced plugins).
- **Listing budget (`skillListingBudgetFraction`, undocumented in public settings ref):** Default 1% context window. Over budget, Claude Code drops least-used descriptions -> Claude sees bare names & cannot judge when to start them (owner leaves triggering to Claude, 23 Nov 2026).
  - **24 Nov 2026 check** (2 `claude -p` runs, Opus 5.5, 111 skills, setting-only diff): `0.01` dropped 20 beyond the 7 `name-only` skills (incl. `superpowers:verification-before-completion`, `superpowers:using-git-worktrees`, 3 Firecrawl skills, `init`, `security-review`, 12 `anthropic-skills:*`); `0.02` dropped 0 (+~3,000 input tokens/start). User settings hold `0.02` since. Re-check after adding a plugin & raise budget before losing a description.

| Skills | 30d calls | Decision & reason |
|---|---|---|
| `liquid-theme-a11y`, `liquid-theme-standards`, `shopify-liquid-themes` | 0 | `name-only` (done 2 Nov): 1 store project, 0 theme work in 30d. Names state purpose |
| `code-review`, `simplify`, `keybindings-help`, `fewer-permission-prompts` | 0 | `name-only` (done 2 Nov): 0 calls & 0 typed uses in 30d. Name still lets model/owner invoke |
| `run`, `loop`, `schedule`, `artifact-diagramming` | 0 | On: names too general without description to trigger from plain requests |
| `doctor-plus` (added 30 Oct), `reverse-engineer-anything` | 0-1 | On: younger than 30d window |
| Rule-named (`release-maintenance`, `stack-atlas-onboard`, `stop-slop`, `typesafe-ai`, `sa-*` workflows) | 0-33 | On: rule gives name & moment |
| `wix:*` | 4 | Project scope with plugin (done 2 Nov) |
| `aikido:*` | 0 | Project scope with plugin (done 2 Nov) |
| `anthropic-skills:*` (claude.ai, app-delivered plugin) | 0-100 | On: `skillOverrides` does not reach them. Browser skill is most called |
| Parallel, Cloudflare, Depot, Superpowers, Firecrawl, Cookbook plugin skills | 0-41 | On: core stack; plugins carry Cookbook routes |

**Measured 2 Nov:** 2 identical `claude -p` runs (Haiku, built-ins `Read`, `Skill`, `ToolSearch`, empty dir): 50,246 input tokens (x2) before the 2 changes -> 49,059 & 49,063 after (~1,200 fewer/start; desktop ~119,000).

## Doing it again

Quarterly, and after adding a plugin or connector:

1. Fresh session: list servers (`session_connectors_status` desktop; `claude mcp list` terminal).
2. Run `node scripts/usage-census.mjs` from this skill's dir (defaults: `~/.claude/projects`, 30d): counts each `tool_use` id once, Skill calls by skill, slash cmds by msg.
3. Update rows here. Census prints claude.ai connectors by id -> write name from step 1, NEVER the id, and NO project names or paths (because this repo is shared). 0 calls = candidate; skill younger than 30d window stays on.
4. Measure session start before & after a change: same `claude -p` twice (same model, flags, dir); read 1st assistant `usage` from transcript.
5. Removals & scope changes are standing cfg: back up settings file & get owner's yes.
