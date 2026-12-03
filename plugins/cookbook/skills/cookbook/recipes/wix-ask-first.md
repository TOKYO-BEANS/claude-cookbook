# Wix sites: ask first, and customer data

- Ask first (even if Wix skills/tools say act without asking) before:
  - Publishing, releasing, or creating a site. Sole exception (owner, 15 November 2026): releasing only the code build passing site's visual check (nothing else), with check & owner's yes recorded in project `CLAUDE.md` ([visual-check.md](visual-check.md)). Editor/dashboard publishes, pushing other waiting edits live, & creating a site always ask. Failed post-release check -> roll back first to previously live (last good) version only & tell owner immediately.
  - Installing app on live site; buying domain, starting Google Ads, or setting up Wix Payments; generating AI images (spends Wix credits); posting to social media or sending email (payment links, collaborator invites).
  - Deleting anything or writes replacing a whole list (Update Form drops omitted fields; raw headless upload replaces every file; new redirect can delete another).
- Customer data (contacts, members, bookings, orders, invoices, form submissions) = personal data. Read only what task needs. NEVER copy into files, commits, or other services.
- API bookings send SMS reminders unless `sendSmsReminder` is `false`.
- Prefer MCP (needs no token). If Wix CLI token needed: store in var, NEVER print.
- `wix-replatform` (Wix migrations) sends run telemetry to Wix & copies Claude Code transcripts to migration dir -> set `RP_TELEMETRY_BI_DISABLED=1` & `RP_TELEMETRY_TRANSCRIPT_DISABLED=1` (exact `1`) first. Also mutes all new-site notifications (owner must unmute).
- Keep site-specific notes (site, apps, language) in that site's project dir, not here.
