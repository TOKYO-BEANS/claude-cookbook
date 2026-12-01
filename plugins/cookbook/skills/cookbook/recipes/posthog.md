# PostHog

What people do in a product we build: analytics, replays, flags, experiments, surveys,
errors, logs and LLM calls, in one place. Added 1 December 2026 after a pilot on one app
that tried every product on the free plan (owner: "utilise all PostHog's abilities").

- **Where:** products and sites we build, never toolkit repositories. PostHog Cloud EU
  (`eu.posthog.com`), free plan, no card. Self-hosting is out. Its self-driving agents stay
  off our merge path: our checks and the `ai-review` decide. Its GitHub app wants write on
  code, issues and pull requests: the owner's call, not part of the stack.
- **The rule for every product:** the browser setup in [posthog-privacy](posthog-privacy.md),
  proved by capturing what the page sends. PostHog's defaults send page addresses, titles
  and, in replays, every element attribute.

## The account and the key

- Claude's own user `posthog@in.nofix.dev`, vault login "PostHog EU" (first URL `/signup`,
  second `/login`), signed in with `agent-browser login` ([sign-ins](sign-ins.md)). No
  CAPTCHA. The sign-up mails a 6-digit code: no stack command reads a mailed code yet
  ([sign-ins-mail-and-access](sign-ins-mail-and-access.md)), so the pilot read it with a
  one-off script. A `mail-code` beside `mail-link` is the open gap.
- The inbox drops mail after 15 minutes, so PostHog's limit warnings are not kept: read the
  usage (`billing-usage-get`) when a product's traffic grows.
- Personal API key: key store `posthog-personal` (vault note `key/posthog-personal`, 90
  days, expires 1 March 2027). A product's project token is public by design (it ships in
  the page); its project id goes in that product's own repository, never here.

## How Claude reaches it: the MCP server

PostHog's own MCP server, `https://mcp.posthog.com/mcp`, with the personal key as a Bearer
header from `key-header.mjs posthog-personal` ([keys](keys.md)); no OAuth. It has one tool,
`exec`, over a catalog of about 880 commands (`help`, `search <words>`, `info <tool>`,
`call <tool> <json>`, `learn <topic>`), and 305 skill and doc resources. Its instructions
are 1,807 characters; the tool's definition waits behind tool search.

Proved 1 December 2026: `initialize`, `tools/list`, `resources/list` and `call execute-sql`
(an event count of the pilot project) answered through the helper.

- **Which case applied** ([connecting](connecting.md)): the maker's official connector. The
  maker's CLI (`@posthog/cli` 0.20.2) gives the same catalog as shell commands, but is not
  installed: OSV-Scanner found advisories in 20 of the 446 crates of its `cli/Cargo.lock`
  (`rustls`, `quinn-proto`, `zip` among them; a scan of the npm wrapper parses none of
  them), and it sends a usage event (command name, project id) to PostHog's own project on
  every run, with no opt-out in 0.20.2. Weigh it again when a release scans clean.
- **Only in product repositories** (project scope, [connecting-load](connecting-load.md)):
  a tracked `.mcp.json` with

  ```json
  {"mcpServers": {"posthog": {"type": "http", "url": "https://mcp.posthog.com/mcp",
    "headersHelper": "/usr/bin/node /home/<user>/.local/bin/key-header.mjs posthog-personal"}}}
  ```

  and `"enabledMcpjsonServers": ["posthog"]` in the tracked `.claude/settings.json`, so a T3
  worktree has both. The update check gets the same pair in `~/.local/share/stack-updates`.
- With several projects in the org, name the project first (`switch-project`); the server
  asks when it is unclear.

## What it holds (free plan, per month)

Usage stops at a limit; the free plan never charges. 1 project per organisation (6 with a
card), so a second product needs a second organisation or a card: the card is the owner's.

| Product | Free limit | Pilot notes |
| --- | --- | --- |
| Product and web analytics: insights, funnels, retention, paths, lifecycle, dashboards, HogQL | 1M events | all tried |
| Session replay, heatmaps | 5K replays | masked as the privacy page says; the toolbar cannot load with the no-external bundle |
| Feature flags, experiments | 1M flag requests | |
| Surveys | 1,500 answers | |
| Error tracking | 100K exceptions | |
| Logs (OTLP `/i/v1/logs`, Bearer project token) | 10 GB | |
| LLM analytics (`$ai_generation`, `$ai_trace`) | 100K events | metadata only, from a plan-token `claude -p` call |
| Data warehouse: sources, views over events | 1M rows | 1,443 source types |
| CDP: destinations, transformations, webhook sources | 10K destination events | test with `mock_async_functions` |
| Workflows | 10K emails | draft by `exec`, then `--confirm workflows-test-run`; the sandbox mails org members only; real mail needs a verified sending domain |
| PostHog AI, Replay Vision | 500 and 2,500 credits | AI cannot make workflows; subprocessors Anthropic, OpenAI, Microsoft, Google |

- PostHog Desktop: Linux builds exist, but sign-ups are paused for accounts made after 1
  October 2026. The wizard: never a bare `npx @posthog/wizard` (npx fetches the newest
  release, past the 24-hour rule); set the SDK up by hand.

## What needs the owner

- A card, a paid plan or a paid add-on.
- Changing a flag, an experiment or a survey that people see on a live site: the site's
  visual check or the owner's yes, as any live change ([visual-check](visual-check.md)).
- A real email from a workflow (a message to other people), and the verified sending
  domain it needs.
- Deleting recordings, persons or events, a capture that leaked included: stop sending at
  once (turn capture or replay off in the project) and ask the owner straight away.
- Installing PostHog's GitHub app or the self-driving agents.
