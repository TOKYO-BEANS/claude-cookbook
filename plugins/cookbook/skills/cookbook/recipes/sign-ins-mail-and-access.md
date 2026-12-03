# Sign-ins: mailed links and Cloudflare Access

## Claude's own accounts
- Sign up as `<service>@in.nofix.dev` (owner, 17 November 2026): 1 address/service, created via `address <service>` below; store login in vault "Claude" per [sign-ins](sign-ins.md).
- Inbox drops mail after 15 min -> for sign-in links/codes only, NEVER mail that must be kept.
- `mail-link` opens links; no cmd reads mailed codes yet (build for first site that needs one).
- No forward: any service whose mail must be kept (bills, security notices, closing warnings) is not Claude-only -> goes to owner.

## Mailed sign-in link
- `agent-browser mail-link <name>@in.nofix.dev --host <site>` waits for mail (`--timeout`, def 120s), opens link in browser, deletes mail, returns `ok`, sender, landing page.
- NEVER prints link. Page addresses print w/ long query values cut.
- Opens ONLY `https` links on `<site>` or a subdomain of it. If 2 links look equally likely -> stops and asks for `--match <pattern>`.
- Backend: Cloudflare Worker `login-inbox` on owner's domain `nofix.dev` (keeps mail 15 min, no web address, read ONLY via Cloudflare API).
- Address exists only after: `node ~/.local/bin/with-key.mjs cloudflare-wrangler CLOUDFLARE_API_TOKEN node ~/.local/share/site-login/inbox/deploy.mjs address <name>` (1 address/site; `addresses` lists, `remove <name>` deletes).
- Delivery: account's own address is that inbox address, OR forwarding rule in owner's mailbox limited to that site's sender. Either needs owner's decision (except Claude's own accounts above) because whoever receives a site's mail can reset its pw.

## Cloudflare Access
- `agent-browser access <site>` signs in w/ Access service token instead of one-time mail code.
- Short child process reads client ID & secret from key store and sends 1 request to site's exact login address. Creds NEVER enter browser. Only returned session cookie does.
- Sites listed in `site-login/access.json` (login address, 2 key names, cookie name). Session permissions are site's decision.
- Current entry (1 site): owner's own product in prod (`<site>` = its key there) — 1h reader seeing what shared view link shows, NEVER owner. `/admin` needs personal account.
- Print ONLY status, address, title from its pages (because they hold staff & business data).
- New site NEEDS owner's yes (because a service token and its Access policy are an access change).
- Evidence: `access` proven on PC (14 November 2026). NOT tried on Linux: `access`, `mail-link`.
