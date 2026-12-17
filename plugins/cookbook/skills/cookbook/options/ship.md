# Options weighed: ship

Chosen by fit on 15 Nov 2026; **cut over to Spine-only 17 Dec 2026** (owner Stop #1 approval: GitHub Team/GHAS, Depot, Graphify Pro, & Stack Atlas retired; thin USD 0 GitHub Free glue kept strictly for `spine-mirror/main` mirrors, `board.mjs` `chat-board`, `codex-start-check.mjs`, & public `claude-cookbook` marketplace).

- **Source control, changes & sync/deploy bridge: Spine Change Engine (`bin/spine.mjs`, `scripts/spine-live-bridge.mjs`) + Git.** AI-native Change Store (`node:sqlite`), `jj`/Git workspace bridge, proof-gated promote, 1-click forward-revert rollback, & credential-free host sync/deploy bridge enforcing tree equality & Stop #3 visual-check gates. Weighed: GitHub PRs (retired for `TOKYO-BEANS/*`); GitHub MCP server (dozens of tool names/session); Forgejo 15 LTS (swap only if classic Git UI wanted).
- **Finished change -> landed: Spine `bridge submit --wait` + `bridge sync --push-mirror --mirror-branch spine-mirror/main` + `sa-release` / `release-maintenance`.**
  - Weighed: tstack `full-send` (`t3dotgg/tstack`, 9 Markdown skills, read & scanned at `11e37a7`, not installed). `sol-loop` & `council` not adopted: neither checks landing conditions in code; cross-provider review runs via consult as advice ([codex-consult](../recipes/codex-consult.md)).
  - Kept practice ([ci-releases](../recipes/ci-releases.md)): Spine AI Change Reviewer + 1 non-author reviewer on large changes, 3-round review budget.
  - Weighed 24 Nov 2026: Claude Code `/ship` & `/steward` — typed by hand only, unavailable in T3 sessions, skips our hooks.
- **Post-land/deploy: Release Maintenance.** Spine-proof native: verifies exact commit, Spine proofs, `spine-mirror/main`, deployed version & health; release verifier keeps ledger. Weighed: periodic monitor (late, untied to commit).
- **Hosting: Cloudflare + Vercel (front ends).** Cloudflare: Workers, D1, R2, KV, Access under 1 account/CLI. Vercel beside it since 27 Nov 2026 (owner: both together) for Next.js front ends ([vercel](../recipes/vercel.md) for split). Weighed: Netlify (3rd platform for same scope); virtual server (upkeep). Owner-approved exceptions: existing Wix/Shopify sites stay there. Product sign-in: [WorkOS](sign-in-workos.md) (weighed).
- **Wix: Wix MCP.** Business data via `ExecuteWixAPI`, no token on this PC. Weighed: Wix CLI (needs token; for code-built sites); dashboard in built-in browser (fallback: Editor page layout has no API).
- **Shopify: Shopify CLI + theme skills.** Theme work as Git files. Weighed: admin in built-in browser (fallback: settings w/ no CLI route).
- **Repo onboarding: Spine direct import (USD 0).** Replaces retired `sa-onboard` / Stack Atlas onboarding ([ci-releases](../recipes/ci-releases.md)).
