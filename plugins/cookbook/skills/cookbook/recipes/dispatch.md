# Dispatch profiles

8 fixed profiles for task pieces: 6 from dispatcher phase B1 (3 November 2026) + 2 reader profiles (16 November 2026). Tables, brief/report template, side-chat startup self-checks & proofs: `dispatch-profiles.md` in skill folder (13 KB: read 30 lines at a time or output cuts). T3 Code: pieces needing own checkout -> `delegate_task`; subagents work the same. Codex (2nd provider since 16 November 2026) takes NO work pieces: consult/2nd opinion only ([codex](codex.md)).

- **Subagents** (tool-limited, cheap to start; all Opus 5.5 high since 5 Dec 2026):
  - `cookbook:mechanical` (Opus, high): 1 bounded edit or test run.
  - `cookbook:research` (Opus, high): cited public answer via Parallel & Firecrawl (no shell or writes).
  - `cookbook:review` (Opus, high): read-only w/ Bash & Graphify.
  - `cookbook:reader` (Opus, high): Read, Grep, Glob only.
  - `cookbook:reader-graph` (Opus, high): same + 4 Graphify read tools.
- **Model & effort rule (owner, 5 Dec 2026):** ONLY Gemini 4 Neon (`thought_level: "high"`), Claude Opus 5.5 (`effort: high`), or Claude Fable 5.2 (`effort: high`) everywhere (threads, project defaults, scheduled tasks, delegations, subagents, workflows). NEVER Sonnet, Haiku, or `low`/`medium` effort. `xhigh` & `max` ONLY on named need (August 2026 published runs: strongest models gain a few points past high for several× cost & time).
- **Steps reading others' text** (diff, evidence, brief, finding titles) run on a reader profile: no shell, file write, tool search, or subagent (why: tool list is the limit, not prompt). Workflow step sets it via `agentType`.
- **Side chats** (`start_session`, where owner opens/approves): code (Opus, high, own worktree), design (Opus, high), ops-deploy (Opus, high, `default` permission mode). Nothing limits tools, MCP servers, or skills -> brief carries rules & 1st step is self-check.
- **Report** (every piece): status line, changes, evidence, tests, open items, known failures, dead ends. Check evidence, not status line.
