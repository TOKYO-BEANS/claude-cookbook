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
- **Domain `nofix.dev`:**
  - Apex & `/privacy` (Worker `nofix-site`) keep Google sign-in screen in production -> nothing else goes there.
  - `in.nofix.dev`: mail inbox ([sign-ins](sign-ins-mail-and-access.md)).
  - Apex mail: Proton since 20 November 2026 ([proton-mail](proton-mail-setup.md)); DMARC `p=reject` (owner's yes, 18 November 2026), passed by Proton DKIM -> any other sender is refused.
  - Subdomain private pages behind Access: weighed 17 November 2026 & NOT built (why: Artifacts are already private, open wherever owner uses claude.ai, & keep state; T3 `html_render` shows page in chat; each Access page adds a Worker, Access policy [Access change], & sign-in for nothing more). Build ONLY for a page that must serve live data from this PC.
