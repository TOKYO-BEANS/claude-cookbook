# Cloudflare

Default host. Next.js front end may use Vercel; DNS stays here: [vercel](vercel.md).

- **CLIs:** `wrangler.jsonc` -> project-pinned Wrangler; `cloudflare.config.ts` -> project-pinned `cf` CLI in its `package.json`. NEVER install either machine-wide despite plugin skills (`npm install --global cf`; weighed 20 November 2026: 1.0.0 RC, no project here needs it). Other Workers / account work -> plugin `execute` or small API script w/ key-store token.
- **Deploy & stops:**
  - Before deploy: build, test, dry run, list pending D1 migrations, note rollback version.
  - Deploy follows a merge whose checks passed; release check follows deploy immediately.
  - Needs owner's yes: any Access change, OR any customer-visible live-site change that has NOT passed that site's visual check or whose check is NOT yet recorded in project `CLAUDE.md` w/ owner's yes ([visual-check.md](visual-check.md)). Cloudflare hosting does NOT bypass this stop.
- **Wrangler env:** set `WRANGLER_SEND_METRICS=false`, `WRANGLER_SEND_ERROR_REPORTS=false`, `WRANGLER_NO_SKILLS_UPDATE_PROMPTS=true` (why: Wrangler 4.151's skills install/update prompt can write into `~/.claude/skills` from an interactive terminal).
- **Queries w/o MCP:**
  - D1: `wrangler d1 execute <database> --remote --command "<SQL>"`.
  - Worker logs: `POST /accounts/<account>/workers/observability/telemetry/query` w/ same key-store token (`with-key.mjs cloudflare-wrangler CLOUDFLARE_API_TOKEN`), or plugin `execute` once its login grants observability & D1 scopes (owner re-authorizes in `/mcp`).
  - `cloudflare-docs` stays for doc search.
- **Access service tokens (`cloudflare-one` skill 1.0.4):** skill allows secret store or env vars, but here store = OS key store. Token (2 keys) reaches a site ONLY via `agent-browser access` ([sign-ins](sign-ins-mail-and-access.md)) — NEVER env var, `.env` file, or cmd line ([keys](keys.md)). ONLY for sites in `site-login/access.json`. New site = Access change -> needs owner's yes.
- **Local dev:** `wrangler dev` reads required Worker secrets from env -> start w/o secret-looking vars set. Keep `compatibility_date` <= bundled `workerd` date.
- **Fail closed:** endpoints starting paid work or relying on a protecting setting MUST return 503 while unset, w/ a test covering unset case (template: release-verifier `src/auth.mjs`).
- **Subdomain Email Routing & `send_email`:**
  - When apex mail stays elsewhere (Proton, Simply.com, strict SPF `-all` / DMARC `p=reject`), enable Email Routing on a dedicated subdomain (e.g. `mail.<domain>`, `in.<domain>`) w/o touching apex MX/SPF. Apex status `misconfigured` (`mx.foreign`/`spf.foreign`) is expected & harmless while subdomain status is `ready`.
  - Worker `send_email` binding to a verified account destination (`/accounts/<account>/email/routing/addresses`) is free on all plans (incl. Workers Free). Fail closed (503) if binding/config is unset OR sender uses apex when apex mail stays off Cloudflare (why: external SPF/DMARC or unrouted apex rejects it).
- **Consent-gated Web Analytics & edge injection:**
  - Create Web Analytics (RUM) sites w/ `auto_install: false` on consent-gated or mixed-privacy zones (why: zone-level `auto_install: true` auto-injects `beacon.min.js` across every proxied subdomain, incl. private Access apps & unconsented pages); load the beacon explicitly only after consent.
  - Set `email_obfuscation: "off"` on strict-JS-budget, strict-CSP, or DOM-parity sites before proxying (why: otherwise Cloudflare injects `/cdn-cgi/scripts/.../email-decode.min.js` wherever HTML contains an email address).
- **Early Hints & Static Assets `Range`:**
  - Enable zone `early_hints: "on"` & return `Link: <...>; rel=preload; as=...` headers for free HTTP 103 Early Hints.
  - Workers Static Assets (`assets` binding) answers `Range: bytes=0-1` w/ HTTP `200` (full file, NOT `206` Partial Content) — keep client `fetch`/Blob (or R2/Stream) workarounds for iOS/iPadOS `<video>` (why: Safari requires `206` to play `<video>`) while caching immutable video paths (e.g. `/video/*`).
- **Plan check, Observability sampling & zone hardening:**
  - Verify `/accounts/<account>/subscriptions` before assuming Free quotas (zones can be `Free Website` while account runs `Workers Paid` + pay-as-you-go Observability).
  - Avoid `head_sampling_rate: 1` (100%) logs + traces on busy Workers (why: Workers Paid includes 50 GB/mo Observability ingestion + 10 GB-mo storage [replaced 20M events/mo on 1 Dec 2026], then bills overage -> default busy Workers to `0.1`, keeping `enabled: true` where preflight checks require it).
  - Proxied HTTPS-only zones: `always_use_https: "on"`, `min_tls_version: "1.2"`, `early_hints: "on"`, HSTS starting w/ short `max_age` (300–86400s) & `preload: false` (raise to `31536000`s & enable `include_subdomains` only after verifying every subdomain serves HTTPS; why: long `max_age` + `include_subdomains` or `preload` locks browsers to HTTPS & is hard to undo if any subdomain lacks HTTPS). On DNS-only pre-cutover zones, prep `min_tls_version: "1.2"` & `email_obfuscation: "off"`, & leave `always_use_https`/HSTS until cutover (why: avoids redirect loops or premature browser HSTS lock before proxied origin TLS is verified).
- **Token hygiene:** widen `cloudflare-wrangler` only for active setup/migration, then narrow day-to-day tokens back to Workers/KV/D1/R2/Observability/Web Analytics w/ an expiry — keep Billing, Members, Account API Tokens, Access, & Tunnels write scopes off the routine deploy token (why: least privilege; token scope changes are an access change -> need owner's yes).
- **Domain `nofix.dev`:**
  - Apex & `/privacy` (Worker `nofix-site`) keep Google sign-in screen in production -> nothing else goes there.
  - `in.nofix.dev`: mail inbox ([sign-ins](sign-ins-mail-and-access.md)).
  - Apex mail: Proton since 20 November 2026 ([proton-mail](proton-mail-setup.md)); DMARC `p=reject` (owner's yes, 18 November 2026), passed by Proton DKIM -> any other sender is refused.
  - Subdomain private pages behind Access: weighed 17 November 2026 & NOT built (why: Artifacts are already private, open wherever owner uses claude.ai, & keep state; T3 `html_render` shows page in chat; each Access page adds a Worker, Access policy [Access change], & sign-in for nothing more). Build ONLY for a page that must serve live data from this PC.
