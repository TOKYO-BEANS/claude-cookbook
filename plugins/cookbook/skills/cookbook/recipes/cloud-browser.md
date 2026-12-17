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
- **Functions (`browse functions`):** enabled on our plan (`GET /v1/functions` 200; `us-west-2` only, 60–900 s timeout, no `keepAlive`/persistent storage, shared `/tmp` not isolated, 25 MB build, 64 KB params). Does NOT replace `browse` (1-step/script) or Stagehand (interactive multi-step); consider only for deployed API/webhook-triggered public-page TypeScript jobs (requires vetting `@browserbasehq/sdk-functions` >24 h + 3 scans + Spine `--vet`; NEVER attach private logins/secrets via `browse functions secrets` w/o Stop #4 owner yes).
- **External catalog hygiene:** NEVER run `browse skills add`, `browse skills install`, or `browse templates clone` unvetted (external unvetted code/instructions; `browse skills show` bundled local guide is safe).

More: [limits and what stays out](cloud-browser-rules.md), [setup and updates](cloud-browser-setup.md), [Browser automation in a session (Stagehand)](stagehand.md).
