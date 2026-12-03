# Cloud browser (Browserbase)

Route: official `browse` CLI (1 short cmd -> 1 short JSON answer; no plugin or MCP server, so zero session overhead).

- **Use:** operating a public page (click, fill, wait for state, read value, screenshot) from a script or for 1 step.
  - Multi-step -> Stagehand in child session ([stagehand.md](stagehand.md)), `browse` as fallback.
  - Read-only page -> Firecrawl & Parallel.
  - Sign-in needed -> agent-browser ([sign-ins.md](sign-ins.md)), NEVER a cloud session.
- **Session cmds:** `browse open <url> --remote --session <name>` -> `browse snapshot` (accessibility tree w/ element refs), `browse click <ref>`, `browse fill <ref> "<text>"`, `browse get title` / `browse get text <ref>`, `browse screenshot` -> ALWAYS end w/ `browse stop --session <name>`. Read `browse skills show` (version guide) on 1st use.
- **Plan (Developer, USD 20/mo, since 12 November 2026):** 100 browser hrs/mo (billed/min, 1-min min/session), 25 concurrent browsers, 6-hr max session, 25 new sessions/min. Always `browse stop` & reuse 1 named session per task.
- **Allowance stop:** NEVER exceed allowance w/o owner's yes (why: uncapped overage bills USD 0.12/browser hr, USD 12/GB proxy, USD 1/1,000 fetch, USD 7/1,000 search).
  - Before any task opening > a few sessions: read `browse cloud projects usage <project id>` (`browse cloud projects list` prints id).
  - Stop at allowance & report it.
  - Batch that could use > 10 browser hrs -> needs owner's yes before starting, regardless of remaining allowance.

More: [limits and what stays out](cloud-browser-rules.md), [setup and updates](cloud-browser-setup.md), [Browser automation in a session (Stagehand)](stagehand.md).
