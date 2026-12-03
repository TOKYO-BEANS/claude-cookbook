# SEO (OpenSEO)

- Use OpenSEO plugin skills (audit, keyword research, competitors, backlinks, local SEO, reports). Research uses credits -> ask before planned batch >2,000 credits.
- OpenSEO NEVER buys credits or changes a subscription.
- Loads ONLY in projects enabling it (16 Nov 2026; why: cost 2,303 tok/session): OFF in user settings, ON in project `.claude/settings.json` (in git -> T3 worktree threads get it too). Enable in another project via `"enabledPlugins": {"openseo@openseo": true}`; for 1 question elsewhere, use child session ([connecting-load.md](connecting-load.md)).

## Hosted or self-hosted (owner, 28 Nov 2026: hosted, & track it)

- Keep hosted Base plan: USD 10/mo (incl. USD 10 usage); OpenSEO charges DataForSEO price + 28%. Self-hosting (EveryApp on existing Cloudflare Workers Paid plan) needs DataForSEO key (USD 50 min top-up, or `treg` reseller) & OpenRouter key -> 2 new paid services, so ask first.
- Measured 28 Nov 2026: USD 4.50 in 30d -> self-hosting ~USD 3.50 (saves ~USD 6/mo).
- Rule (`U` = 30d hosted spend): hosted = max(10, U), self-hosted ~U / 1.28. Raise switch w/ owner if saving >USD 10/mo 2 checks running (`U` > ~USD 46), OR if `U` < USD 1 (cancel or self-host).
- Check: T3 scheduled task "OpenSEO: hosted or self-hosted" (every 30d). Reads "Spent in the last 30 days" at `https://app.openseo.so/billing` via `agent-browser` (vault item `app.openseo.so (copy)`), appends line to `~/.local/share/claude-cookbook/evidence/openseo-usage/usage.tsv`. Note: sign-in form appears only after "Continue with email", which `agent-browser login` does NOT click yet.
