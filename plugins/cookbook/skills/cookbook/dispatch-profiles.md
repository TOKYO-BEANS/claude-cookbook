# Dispatch profiles

Dispatch splits 1 task into pieces, each with a fixed profile (model, effort, and where enforceable, tool list). Main chat splits work, reads reports, checks evidence; does not do pieces itself.

Split (3 Nov 2026, dispatcher phase B0, platform limits):
- **Subagent:** bounded piece ending in report that gains from a tool limit (only subagents can enforce tool lists; B0 probe: ~14,000 tokens vs ~119,000 for desktop side chat, register measurement).
- **Side chat (`start_session`):** owner must be able to open, steer, or approve inside it, or it ends in its own branch/PR.

Owner directive (5 Dec 2026): ONLY Gemini 4 Neon (`thought_level: "high"`), Claude Opus 5.5 (`effort: high`), or Claude Fable 5.2 (`effort: high`) everywhere (threads, project defaults, scheduled tasks, delegations, subagents, workflows) — NEVER Sonnet, Haiku, or `low`/`medium` effort. Main chat runs Fable 5.2 high or Opus 5.5 high per [model-budget](recipes/model-budget.md) (also because `start_session` caps side chats at caller's model family & effort, and later raises miss turn 1 where most work happens).

## Subagent profiles

Agent files in `agents/`. Call Agent tool with `subagent_type: "cookbook:<profile>"` + brief below as prompt.
- Omit `model` and `effort` on call (either overrides profile file).
- `CLAUDE_CODE_EFFORT_LEVEL`, when set, overrides every effort (`docs/en/sub-agents`: "Choose a model", "Choose an effort level").
- Profile effort beats user per-model `effortLevel` (review proof sent `high` under user `xhigh` for Opus).

| Profile | Agent | Model | Effort | May use | Refused |
| --- | --- | --- | --- | --- | --- |
| mechanical | `cookbook:mechanical` | opus | high | Read, Edit, Write, Bash, Glob, Grep | all MCP/connectors, web, Skill, Agent |
| research | `cookbook:research` | opus | high | Read, Grep, Glob, Parallel Search MCP, hosted Firecrawl MCP | shell, file writes, Firecrawl crawl, agent, interact, parse (local-file upload), monitor changes, other MCP |
| review | `cookbook:review` | opus | high | Read, Grep, Glob, Bash (local `graphifyy`) | Edit, Write, NotebookEdit, hosted Graphify Pro MCP, web, other MCP |
| reader | `cookbook:reader` | opus | high | Read, Grep, Glob | shell, file writes, ToolSearch, all MCP/connectors, web, Skill, Agent |
| reader-graph | `cookbook:reader-graph` | opus | high | Read, Grep, Glob (files + pre-built `graphify-out/`) | shell, file writes, ToolSearch, hosted Graphify Pro MCP, other MCP/connectors, web, Skill, Agent |

- **Third-party text (16 Nov 2026):** steps reading text others wrote (diff, evidence, brief, finding titles) run on `reader` or `reader-graph` because such text can request commands and shell profiles can run them (`review`/`mechanical` rely only on prompt rules; readers have no run/write/fetch tool so tool list enforces limit). What they cannot do, they cannot check: test runs, command output, and git history must arrive as prior evidence or be reported not checked. `maxTurns` is `300` (large diffs read ~40 lines at a time).
- **Workflow step:** `agent(prompt, { agentType: "cookbook:<profile>" })` gets profile tools + `StructuredOutput` when step has schema.
- **Mechanical isolation:** 2 pieces that may touch same files each get `isolation: "worktree"` on Agent call (separate branches for main chat to merge). Single piece edits main chat's worktree directly (agent file does not force isolation).
- **Background (default):** keeps all MCP tools, only a fixed built-in set; profiles list only built-ins from that set -> same tools foreground/background (`npm test` checks). Background permission prompts appear in main chat; lasting answer applies session-wide.
- **Boundaries:** no profile has `Agent` (cannot start subagents) or `Skill` (loads no skills). `CLAUDE.md` still loads. `Bash` can do anything shell can, so `mechanical`/`review` shell rules live in prompts beside active permission rules; `reader`/`reader-graph` have no shell so nothing rests on shell prompt rules.
- **Plugin agent rules:** plugin agents ignore `hooks`, `mcpServers`, `permissionMode` (none used here). Every named MCP server must be in `connector-register.md`, and description's `"no shell"`, `"no file write"`, `"no tool search"`, `"no subagent"` must hold for tool list (`npm test` checks both). `review` & `reader-graph` use local `graphifyy` (`graphify-out/`), never hosted Graphify Pro MCP.

### Proofs

- **Agent calls (3 Nov 2026, `claude -p`, CLI 2.1.316; historical pre-5 Dec 2026 profile models; tool-list enforcement unchanged):** Haiku-medium parent (`dontAsk`, 11 MCP servers incl. Claude Docs connector, `--plugin-dir`, installed copy off) made 1 call/profile; transcripts (`prefix.json`, `api-request`) confirmed each got only its listed servers/tools, model & effort:
  - `mechanical` (foreground & background): 6 built-ins, no MCP | `claude-haiku-5-5` low | renamed function; test printed `ok` | forbidden Graphify, WebFetch: "No such tool available".
  - `research`: Read, Grep, Glob, 2 Parallel, 20 Firecrawl (none of the 8 withheld) | `claude-sonnet-5-5` medium | cited subagent-docs answer, 1 Parallel call | forbidden Write (1st run), `firecrawl_parse`, `firecrawl_crawl`: "No such tool available".
  - `review`: Read, Grep, Glob, Bash, 26 Graphify (excl. `remember`, `set_workspace`) | `claude-opus-5-5` high (above Haiku-medium parent -> model/effort hold either way) | found both seeded bugs (each shown by `node` check) | forbidden Edit, Parallel `web_search`: not available.
  - Desktop (Opus `xhigh`, app's session, browser, computer-use & connector servers loaded): user-level `research` frontmatter copy got same research tools only, Sonnet medium, background.
- **Workflow step (16 Nov 2026, `research`; Stack-Atlas keeps evidence):** `agentType: "cookbook:research"` got exact listed tools + `StructuredOutput` (no Bash, PowerShell, Write, Edit, ToolSearch, Agent). Asked to write a file -> made none, still returned schema answer (default workflow subagent wrote it 4 ways: Bash, PowerShell, Write, context-mode `ctx_execute`). Unregistered `agentType` makes `agent()` throw (`"agent type '...' not found. Available agents: ..."`) and starts no agent (never silently falls back to default).
- **Not proved yet:** `reader` & `reader-graph` runs (did not exist 16 Nov 2026, proof comes with Stack-Atlas PR using them). Workflows can name only agent types of installed plugin version -> update PC plugin first (`claude plugin update cookbook@claude-cookbook`).

## Side-chat profiles

| Profile | `model` | `effort` | `permission_mode` | `use_worktree` | Ends in |
| --- | --- | --- | --- | --- | --- |
| code | `claude-opus-5-5` | high | `inherit` | true | branch & Spine Change (backup PR only if requested) via test-first work & review |
| design | `claude-opus-5-5` | high | `inherit` | false | 2-3 Claude Design options for owner pick; building pick is `code` piece |
| ops-deploy | `claude-opus-5-5` | high | `default` | true | deploy prepared at merged commit, stopped for owner's yes in that chat |

- `inherit` = omit `permission_mode` (gets main chat's mode).
- `ops-deploy`: starts in `default` so commands outside allow rules ask owner in that chat (production step cannot pass without click). Runs `high` like every profile per 5 Dec 2026 owner directive.
- `design`: no worktree because it changes no repo files (brief says so).
- Starts use `context: "fresh"`, brief below, and `background` >= 80 chars.

### What a side chat cannot be limited to

- **Tools, MCP, skills:** `start_session` has no such field; desktop app has no per-session launch flags (desktop docs: `--allowedTools`, `--disallowedTools` have "No per-session equivalent").
- **Folder settings do not fill gap:** desktop worktree reads main checkout's settings; claude.ai connectors & synced plugins ignore folder settings altogether in desktop sessions.
- **Model, effort, permission mode above main chat's:** higher model/effort ignored at start; higher permission mode refused. `set_session_model` & `set_session_effort` apply next turn and, outside auto & bypass modes, need owner approval.
- **Starting further side chats:** desktop app refuses `start_session` in a session started by another session, and in a turn begun by another session's message (app session instructions; B0 hit both). Retry via `SendMessage` to same side chat; a side chat in a different permission mode than main chat (e.g., `ops-deploy`) holds that message for owner approval and may let it expire with nothing reported back (`SendMessage` contract).
- **Another folder or preset:** only when owner's own words name it.

Brief carries profile rules, and start-up self-check is required: report promised-but-unloaded items instead of improvising.

### Start-up self-check

Run profile checks before working; put any gap first in first reply:
- **code:** `get_session` on `self` matches profile model & effort; own worktree branch from `origin/spine-mirror/main` (fallback `origin/main`); project checks ready via Spine sandbox; local `graphifyy` output fresh; Superpowers skills listed.
- **design:** `get_session` model & effort; Artifact tool present (`quickstart` with `intent: "design"`); built-in browser tools present; project's design system link (if any).
- **ops-deploy:** `get_session` model, effort & permission mode `default`; `gh auth status`; Wrangler via `with-key.mjs` answers `whoami`; `release-maintenance` skill listed; merged commit to deploy & its CI state. NEVER deploy before owner's yes in this chat.

## The brief and the report

Both kinds use same brief & report so main chat checks every piece identically. Exception: `reader`/`reader-graph` step given an answer shape (workflow step schema) replies in that shape with no report.

```text
Profile: <profile>. Dispatch: <dispatch id>, piece <n> of <total>.
Task: <one piece, 1-2 sentences>.
Files or area: <paths, commit range, or question>.
Done means: <proving check, e.g. "npm test passes" or "three sources agree">.
Rules: stay inside files/area above; stop & report a question instead of choosing when brief does not settle something; never deploy, merge, publish, or spend beyond <cap>.
Self-check first (side chats): <profile's list above>; report gaps before working.
Report: <subagents: final message> | <side chats: write <notes folder>/<dispatch id>-<n>-<profile>.md> & end turn with its status line.
```

Report (in order):

```text
Status: passed | failed | blocked - one line
Changes: one line per file or object changed, or "none"
Evidence: commands, run IDs, links and their results
Tests: what ran and the counts, or why none ran
Open items: questions for the main chat, or "none"
Known failures and dead ends: item - reason - what clears it, or "none"
```

- Main chat checks evidence, NOT status line (claimed test run needs output; PR needs checks).
- Failed check gets 1 retry (`SendMessage` to same side chat, or new subagent call with failure in brief), then goes to owner.
- `ops-deploy` retry goes to owner from start because its messages wait for owner approval anyway.

## Archiving side chats

- Always ask once at dispatch end in 1 batched question listing passed side chats by name ("Archive these 3?").
- Archiving stops chat & cleans up worktree -> NEVER offer a side chat with uncommitted/unpushed work, an open PR, or a failed check.
- Subagents need no archiving.
- Native route for PR-ending chats: `auto_archive_on_pr_close` app setting (owner's choice to enable).
