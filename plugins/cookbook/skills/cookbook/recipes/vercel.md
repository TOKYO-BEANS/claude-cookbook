# Vercel

Added beside Cloudflare 27 November 2026 (owner: use together, not one over the other). Cloudflare stays default host ([cloudflare](cloudflare.md)); Vercel takes front ends it fits better.

## Which goes where

| Piece | Where |
| --- | --- |
| Domains, DNS, mail records | Cloudflare (Vercel front end gets DNS-only/grey record) |
| Next.js front end (SSR, ISR, image opt, AI SDK UI, v0 start) | Vercel |
| Static/simple site, client site, landing page | Cloudflare Workers static assets |
| APIs, webhooks, cron, queues, long work | Cloudflare Workers, Queues, Durable Objects |
| Data & files (SQL, KV, media) | Cloudflare D1, KV, R2 (no egress fee) |
| Private pages, staff access | Cloudflare Access; product sign-in: [WorkOS](../options/sign-in-workos.md) |
| Firewall & DDoS | Each platform for own traffic |

- **NEVER proxy Cloudflare in front of Vercel (orange cloud):** breaks Vercel bot protection, triggers visitor challenges, & leaves 2 caches stale against each other (Vercel guide "Using Cloudflare and other reverse proxies with Vercel"). Call Cloudflare back end over HTTPS from Vercel front end instead.
- **Plan:** Hobby (free, personal non-commercial only). Commercial = any deployment earning anyone money, incl. paid builder (client sites, care plan, ads, affiliate links) -> use Cloudflare, or Vercel Pro (USD 20/seat/month; spend -> ask owner first).
- **1st Wix migration** (Astro + Stripe, planned on Cloudflare): commercial & not Next.js -> stays on Cloudflare (Workers static assets + Worker for Stripe checkout/webhook). Vercel candidate only on Pro (spend owner decides).
- **Branch previews ("after" for [visual-check](visual-check.md)):**
  - Cloudflare: Workers Builds gives linked-repo branches stable preview URL (`<alias>-<worker>.<subdomain>.workers.dev`, or `wrangler versions upload --preview-alias <branch>`); public once preview URLs are on -> put nothing secret there.
  - Vercel: branch pushes build preview w/ branch URL behind Vercel sign-in (proved 28 November 2026: preview, branch & deploy URLs return 302 to `vercel.com/sso-api`; prod `<project>.vercel.app` returns 200). Capture script bypasses via project's "Protection Bypass for Automation" secret (all plans), stored in key store.
- **Next.js:** commercial preview on Cloudflare, no Pro ([vercel-with-workers](vercel-with-workers.md#a-nextjs-preview-without-vercel)); API, Pro, protection, weight: [vercel-api-and-pro](vercel-api-and-pro.md).
- **Sync/real-time back end** (shared state, WebSockets): Cloudflare Durable Objects hold room state + connections w/ own storage. Vercel Functions hold WebSockets, but each connection pins to 1 instance for limited time -> shared state needs external store. Shared sync layer weighed in own chat (27 November 2026); split follows it.
- **Vercel Connect** (`vercel.com/connect/cloudflare`): gives Vercel app short-lived Cloudflare creds at runtime (OIDC) instead of env-var token. Creating connector grants Vercel Cloudflare account access -> access change, ask first. Not set up.

## How Claude works with it

- **Deploys via GitHub:** push to linked repo builds on Vercel; PR gets preview URL + passing `Vercel` check; merge to default branch -> prod (proved end-to-end 28 November 2026 w/ Worker back end + one-time link steps: [vercel-with-workers](vercel-with-workers.md)). Hobby requires repo on owner's personal GitHub (cannot connect GitHub org). Standard deploy rules ([ci-releases](ci-releases.md)): after merge w/ passing checks, then release check. Ask owner first for: 1st repo link to Vercel, 1st public deploy, live-domain DNS change. Customer-visible changes need visual check ([visual-check](visual-check.md)).
- **REST API** (`https://api.vercel.com`, docs `vercel.com/docs/rest-api`) w/ key-store token `vercel` ([keys](keys.md)). Pass token to curl on stdin, NEVER on cmd line:

  ```sh
  node ~/.local/bin/with-key.mjs vercel VERCEL_TOKEN bash -c \
    'printf "Authorization: Bearer %s\n" "$VERCEL_TOKEN" |
     curl -sS -H @- https://api.vercel.com/v2/user' | jq '.user.username'
  ```

  Endpoints: projects `GET /v10/projects`, deploys `GET /v6/deployments`, build log `GET /v3/deployments/<id>/events`, env vars `/v10/projects/<id>/env`. Writes (env, domains, project settings) follow same stops as Cloudflare.
- **Docs:** every page has Markdown copy (`vercel.com/docs/<page>.md`, KB `vercel.com/kb/...`), read via Firecrawl or curl.
- **Token:** classic token `claude-linux-laptop` on owner's account (`vercel.com/account/tokens`), vault note `key/vercel`, expires 28 November 2027 (catalog `dates`). Proved 27 November 2026 (`GET /v2/user` & `GET /v10/projects` -> 200). Vercel emails code before token creation or device auth (incl. `vercel login`) -> primary email must receive mail. "Sign in with Apple" relay made for another app (GitHub) accepts mail only from that maker & drops Vercel's; owner's 1st account had one & could not be changed/deleted -> active account is new one on owner's Proton address (27 November 2026) w/ owner's GitHub login connected (1st account has none).

## Not used, and why (27 November 2026)

- **Vercel CLI** (`vercel` on npm): since 67.0.0, 1 native binary/platform (`@vercel/vc-native-linux-x64`, 186 MB) bundling JS libs; vetting found 62 advisories (1 critical `tar`, 23 high: `undici` 5, `minimatch`, `path-to-regexp`, `js-yaml`, `smol-toml`, `zod`, & `sandbox` w/ no fix); npm overrides cannot reach inside binary. Owner chose API + GitHub instead. Update check tracks npm pkg; vet new release (`pinned-vet.sh vercel-cli vercel <version>`) & install pinned copy only once scan is clean, run via `with-key.mjs vercel VERCEL_TOKEN vercel ...`. NEVER run `vercel login` (why: stores token in plain file).
- **Vercel plugin** (`vercel/vercel-plugin`): hooks on every prompt/tool call in every session, own telemetry, 40 skills, no license GitHub can read. Standalone skills (`vercel-labs/agent-skills`) not needed while no project here uses Next.js.
- **Hosted MCP** (`https://mcp.vercel.com`, OAuth): adds tool names to every session for what API already does. Re-evaluate when a project lives on Vercel -> put in project `.mcp.json` w/ owner's 1st OAuth consent.
- **`vercel deploy --temporary`** (no account, claimable URL): 1st publication w/ no owner -> not used.
