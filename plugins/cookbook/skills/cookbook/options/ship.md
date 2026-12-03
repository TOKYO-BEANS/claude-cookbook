# Options weighed: ship

Chosen by fit on 15 Nov 2026.

- **Source control & PRs: `gh` + Git.** 1 short cmd/answer, zero session overhead. Weighed: GitHub MCP server (dozens of tool names/session for what `gh api` already does); GitHub web UI (only for what has no API).
- **Finished change -> merged PR: `sa-release` (`merge: true`) + T3 `watch_pull_request`** (for waiting). Its merge cmds check merge condition & AI review and refuse w/o them. `sa-release` knows stops and records release check.
  - Weighed: tstack `full-send` (`t3dotgg/tstack`, 9 Markdown skills, read & scanned at `11e37a7`, not installed). Hand-run on Stack-Atlas #181 vs `sa-*` on #182 (Stack-Atlas `HANDOFF.md`, 15 Nov 2026). `sol-loop` did not run then (only Claude provider on).
  - Codex on since 16 Nov 2026, yet `sol-loop` & `council` still not in use (tstack not installed): `sol-loop` picks latest GPT Sol, while ChatGPT sign-in refuses `gpt-6.1-sol` (older `gpt-5.6-sol` answers), and starts reviewer in session's own mode round after round — owner yes to unattended Codex covers consult only, not a loop ([codex](../recipes/codex.md)). `council` needs 3 providers (only 2 on). Neither checks merge condition in code. PR review already has an owner. Cross-provider review is handled via consult as advice ([codex-consult](../recipes/codex-consult.md)).
  - Kept practice (`recipes/ci-releases.md`): in-route `sa-*` reviews found almost nothing. CI AI review + 1 non-author reviewer found defects. 3-round review budget held where unbudgeted change took 6.
  - Weighed 24 Nov 2026: Claude Code `/ship` & `/steward` (PR, `/code-review`, watch fixing checks/comments). Rejected: typed by hand only, unavailable in T3 sessions, no watch in bypass mode, merge stays human's, watch skips our hooks. `ai-review`, `ai-fix`, and `watch_pull_request` cover it.
- **Post-merge/deploy: Release Maintenance.** Checks exact commit, CI identities, deployed version & health; release verifier keeps ledger. Weighed: CI page check (no record, no deployed version); periodic monitor (late, untied to commit).
- **Hosting: Cloudflare + Vercel (front ends).** Cloudflare: Workers, D1, R2, KV, Access under 1 account/CLI. Vercel beside it since 27 Nov 2026 (owner: both together) for Next.js front ends deployed from GitHub ([vercel](../recipes/vercel.md) for split). Weighed: Netlify (3rd platform for same scope); virtual server (upkeep). Owner-approved exceptions: existing Wix/Shopify sites stay there. Product sign-in: [WorkOS](sign-in-workos.md) (weighed).
- **Wix: Wix MCP.** Business data via `ExecuteWixAPI`, no token on this PC. Weighed: Wix CLI (needs token; for code-built sites); dashboard in built-in browser (fallback: Editor page layout has no API).
- **Shopify: Shopify CLI + theme skills.** Theme work as Git files. Weighed: admin in built-in browser (fallback: settings w/ no CLI route).
- **Repo onboarding: `sa-onboard`.** Applies standard in 1 PR that merges only when green.
