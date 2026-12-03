# PostHog

Product telemetry (analytics, replays, flags, experiments, surveys, errors, logs, LLM calls). Added 1 December 2026 after free-plan pilot of all products (owner: "utilise all PostHog's abilities").

- Scope: our products/sites only (NEVER toolkit repos). PostHog Cloud EU (`eu.posthog.com`), free plan, no card. Self-hosting is out.
- Agents & GitHub app: self-driving agents stay off merge path (why: our checks & `ai-review` decide). GitHub app wants write on code, issues, PRs -> owner's call, not in stack.
- Privacy (every product): apply [posthog-privacy](posthog-privacy.md) browser setup, proved by capturing sent page data (why: defaults send page addresses, titles, and every element attribute in replays).

## Account & key

- Claude user `posthog@in.nofix.dev`, vault login "PostHog EU" (1st `/signup`, 2nd `/login`), `agent-browser login` ([sign-ins](sign-ins.md)); no CAPTCHA.
- Sign-up mails 6-digit code: no stack cmd reads mailed code yet ([sign-ins-mail-and-access](sign-ins-mail-and-access.md)) -> pilot used one-off script (open gap: `mail-code` beside `mail-link`).
- Inbox drops mail after 15 min -> limit warnings not kept -> check `billing-usage-get` as product traffic grows.
- Personal API key: key store `posthog-personal`, vault note `key/posthog-personal` (90d, expires 1 March 2027).
- Project token is public by design (ships in page). Store project id in that product's repo, NEVER here.

## Access: `posthog-exec.mjs`

- `node ~/.local/bin/posthog-exec.mjs '<command>'` sends 1 cmd to fixed MCP `https://mcp.posthog.com/mcp` (sole tool `exec`), prints reply, exits 1 on err. Reads key from key store in-process ([keys](keys.md)); NEVER prints it.
- ~880 cmds: `help`, `search <words>`, `info <tool>`, `call <tool> <json>`; `learn <topic>` loads PostHog skills. Ex: `posthog-exec.mjs 'call execute-sql {"query":"select count() from events"}'`.
- Proved 1 December 2026 on pilot: HogQL count, catalog search, exit 1 on unknown tool. Multi-project org: `call switch-project` first (server asks if unclear).
- Why API script over maker's server ([connecting](connecting.md)):
  - `@posthog/cli` 0.20.2 (same catalog) NOT installed (why: (1) OSV-Scanner found advisories in 20/446 `cli/Cargo.lock` crates incl. `rustls`, `quinn-proto`, `zip` — npm-wrapper scan parses none; (2) sends cmd name & project id telemetry to PostHog's project every run, no opt-out). Re-weigh when a release scans clean.
  - MCP entry NOT used (why: (1) user scope adds 1,807 chars to every session, product or not; (2) project scope fails twice — tracked `.claude/settings.json` cannot approve `.mcp.json`, and Claude Code/`claude -p` run project `headersHelper` only in persisted-trust dirs, which T3 worktrees NEVER have, 1 December 2026).

## Free plan (monthly)

Usage stops at limit; free plan never charges. 1 project/org (6 with card) -> 2nd product needs 2nd org or card (owner's call).

- Product/web analytics (insights, funnels, retention, paths, lifecycle, dashboards, HogQL): 1M events (all tried).
- Session replay, heatmaps: 5K replays (masked per privacy page; toolbar cannot load with no-external bundle).
- Feature flags, experiments: 1M flag reqs. Surveys: 1,500 answers. Error tracking: 100K exceptions.
- Logs (OTLP `/i/v1/logs`, Bearer project token): 10 GB.
- LLM analytics (`$ai_generation`, `$ai_trace`): 100K events (metadata only, plan-token `claude -p` call).
- Data warehouse (sources, views over events): 1M rows (1,443 source types).
- CDP (destinations, transformations, webhook sources): 10K destination events (test: `mock_async_functions`).
- Workflows: 10K emails (draft via `exec`, then `--confirm workflows-test-run`; sandbox mails org members only; real mail needs verified sending domain).
- PostHog AI, Replay Vision: 500 & 2,500 credits (AI cannot make workflows. Subprocessors: Anthropic, OpenAI, Microsoft, Google).
- Desktop: Linux builds exist; sign-ups paused for accounts made after 1 October 2026.
- Wizard: NEVER bare `npx @posthog/wizard` (why: `npx` fetches newest release, past 24-hour rule). Set up SDK manually.

## Needs owner

- Card, paid plan, or paid add-on.
- Live visible flag, experiment, or survey change -> needs site visual check or owner's yes, as any live change ([visual-check](visual-check.md)).
- Real workflow email (msg to others) & its needed verified sending domain.
- Deleting recordings, persons, or events (incl. leaked capture): stop sending at once (turn capture/replay off in project) & ask owner immediately.
- Installing PostHog's GitHub app or self-driving agents.
