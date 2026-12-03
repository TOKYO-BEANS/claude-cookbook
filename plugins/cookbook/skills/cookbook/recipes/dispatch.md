# Dispatch profiles

8 fixed profiles for task pieces: 6 from dispatcher phase B1 (3 November 2026) + 2 reader profiles (16 November 2026). Tables, brief/report template, side-chat startup self-checks & proofs: `dispatch-profiles.md` in skill folder (13 KB: read 30 lines at a time or output cuts). T3 Code: pieces needing own checkout -> `delegate_task`; subagents work the same. Codex (2nd provider since 16 November 2026) takes NO work pieces: consult/2nd opinion only ([codex](codex.md)).

- **Subagents** (tool-limited, cheap to start):
  - `cookbook:mechanical` (Haiku, low): 1 bounded edit or test run.
  - `cookbook:research` (Sonnet, medium): cited public answer via Parallel & Firecrawl (no shell or writes).
  - `cookbook:review` (Opus, high): read-only w/ Bash & Graphify.
  - `cookbook:reader` (Sonnet, medium): Read, Grep, Glob only.
  - `cookbook:reader-graph`: same + 4 Graphify read tools.
- **Effort follows piece, not task stakes.** Higher effort bets piece needs thinking; on clear small pieces it invents work (neighboring refactor, impossible case) & costs time. Low: known edit | medium: read & judge | high: review/design. `xhigh` & `max` ONLY on named need (August 2026 published runs: strongest models gain a few points past high for several× cost & time).
- **Steps reading others' text** (diff, evidence, brief, finding titles) run on a reader profile: no shell, file write, tool search, or subagent (why: tool list is the limit, not prompt). Workflow step sets it via `agentType`.
- **Side chats** (`start_session`, where owner opens/approves): code (Sonnet, medium, own worktree), design (Opus, medium), ops-deploy (Opus, medium, `default` permission mode). Nothing limits tools, MCP servers, or skills -> brief carries rules & 1st step is self-check.
- **Report** (every piece): status line, changes, evidence, tests, open items, known failures, dead ends. Check evidence, not status line.
