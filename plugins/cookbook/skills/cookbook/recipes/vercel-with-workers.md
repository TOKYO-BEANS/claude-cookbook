# Vercel front end, Cloudflare back end: the proven setup

Proved 27–28 November 2026 (throwaway private repo, owner's personal GitHub): Next.js on Vercel (Hobby) saves/reads notes via Cloudflare Worker (D1); Durable Object pushes new notes to open pages over WebSocket. 2 browser windows synced live; PR got preview + passing `Vercel` check; merge -> prod. Split: [vercel](vercel.md).

## The shape

- **1 repo, 2 parts:** Next.js at root (Vercel builds); Worker in `worker/` w/ own `package.json` (pins Wrangler), `wrangler.jsonc`, D1 migrations. Page calls `workers.dev` HTTPS URL (public; in code or `NEXT_PUBLIC_WORKER_URL`). NEVER proxy Cloudflare in front of Vercel.
- **CORS from cfg:** Worker `vars` hold exact origins only — on `vercel.app`, prod (`https://<project>.vercel.app`) alone. Why: no other `vercel.app` host proves ownership because hyphenated scope slugs (`abcdefghi-<team>`, `git-<branch>-<team>`) w/ `<project>` get auto-alias `<project>-<that scope>.vercel.app` matching any preview/branch alias/pattern (2 patterns failed review 28 November 2026). Previews calling back end need own test Worker+data or exact origin on owner's domain. Unlisted origins get no CORS headers & writes return 403. WS upgrade checks same list. Origin check stops browsers only, NOT curl/scripts (not auth).
- **Bounded writes:** text 1–200 chars, table trimmed to last 100 rows (why: public endpoint cannot grow unbounded).
- **Live updates:** 1 SQLite-backed Durable Object room (`env.ROOM.getByName("main")`; free plan needs `new_sqlite_classes` in `migrations`), hibernating WebSockets (`ctx.acceptWebSocket`). Worker calls `broadcast()` via RPC after D1 insert; page reconnects on close & merges notes by id.

## One-time steps (ask first for each: [vercel](vercel.md))

1. Repo on owner's personal GitHub (why: Hobby cannot connect an org).
2. Create project: `POST /v11/projects` `{"name", "framework": "nextjs"}` -> `<name>.vercel.app` if free.
3. Connect GitHub login (Vercel Account Settings -> Authentication), install Vercel GitHub App on personal account for selected repos only (`github.com/apps/vercel/installations/new`). GitHub sudo needs owner's GitHub Mobile digits. Until installed: `GET /v1/integrations/git-namespaces?provider=github` is empty & link -> `repo_not_found`.
4. Link: `POST /v9/projects/<name>/link` `{"type": "github", "repo": "<owner>/<repo>", "productionBranch": "main"}` (starts no build). 1st prod deploy: `POST /v13/deployments` `{"name", "project", "target": "production", "gitSource": {"type": "github", "repoId": <id>, "ref": "main"}}`. Later deploys via GitHub.
5. Worker: `wrangler d1 create`, `wrangler d1 migrations apply <db> --remote`, `wrangler deploy --dry-run`, `wrangler deploy` — each via `with-key.mjs cloudflare-wrangler CLOUDFLARE_API_TOKEN` w/ `CLOUDFLARE_ACCOUNT_ID` set & Wrangler metrics off ([cloudflare](cloudflare.md)).

## Verification checks

- `curl`: prod `Origin` write -> 201 w/ that origin in `Access-Control-Allow-Origin`; other origins -> 403 (incl. `https://<project>-abcdefghi-<team>.vercel.app` [another scope's alias] & our real preview).
- 2 Node WS clients (`new WebSocket(url, { headers: { Origin } })`) both get note from 3rd req; other origin upgrade fails.
- 2 T3 preview tabs (default + incognito) on prod: note saved in 1 shows in other live; `wrangler d1 execute <db> --remote` reads it back.
- Deploy state: `GET /v6/deployments?projectId=<id>&target=preview|production` (match `meta.githubCommitRef` or `meta.githubCommitSha`).

## Pitfalls

- `npx wrangler --version` after failed `npm install --before` pulled newest Wrangler (7h old) into npx cache (why: `npx` ignores 24h rule). Run `./node_modules/.bin/wrangler`. NEVER run `npx` for an uninstalled tool. `npm view <pkg> version --before=<date>` prints newest, NOT pre-date -> read `npm view <pkg> time --json`.
- GitHub sudo `"Send a code via email"` mails Apple relay (nothing reached Proton in 10 min) -> use GitHub Mobile.
- T3 default browser profile held 1st Vercel account; new account signs in w/ code mailed to its Proton address (read via Bridge: [proton-mail](proton-mail.md)).

## A Next.js preview without Vercel

- **Static vs OpenNext** (proved 28 November 2026, WeCare trial, `TOKYO-BEANS/WeCare-Wix` branch `trial/nextjs-preview`): for pages identical across visitors, `output: "export"` on Workers static assets beat OpenNext (TTFB ~40 vs 340 ms, build 11 vs 30 s, Lighthouse level w/ Astro). Small Worker beside assets handles non-file routes (form POST, redirects) w/ `run_worker_first: ["/api/*"]` (without it, browser form POST — a navigation — gets 405 from assets layer; curl passes -> test in browser). OpenNext (`@opennextjs/cloudflare`) is for per-request SSR (4 pages + Route Handler = 1.08 MB gzipped; free limit 3 MB).
- **Public preview:** set `X-Robots-Tag: noindex` (`_headers` for static assets or `next.config` headers) + `robots.txt` disallow all; stub forms writing to live business.
- **Nested app:** set `turbopack.root` to app dir (why: Next infers root from parent lockfile & loads parent `src/middleware.ts` -> `"Middleware is missing expected function export name"`).
- **Parent Wrangler cfg:** `.wrangler/deploy/config.json` in parent dir causes Wrangler to refuse -> pass `--config wrangler.jsonc`.
- **Node 26:** npm skips `esbuild` & `workerd` install scripts until `npm install-scripts approve esbuild workerd`.
- **Advisories:** RSC RCE flaws reach Next via vendored React -> read Next's own advisories, not only React's (Next 16.4.1 patched vendored `react-server-dom` for GHSA-673q-mjm6-r5xr = React typed-array flaw GHSA-xqc2-xf4c-x3h3).
- **Weight:** App Router ships React+router (~125 KB wire) per page + 2nd HTML content copy (Astro: 31 KB total for text+photos).
- **Access:** Cloudflare Access apps stay on Workers (why: Vercel protection has no IdP sign-in below Enterprise). Details & Next.js SSR cost: [vercel-api-and-pro](vercel-api-and-pro.md).
