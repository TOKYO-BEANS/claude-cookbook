# Google accounts (google and gws)

1 consent/account -> no re-login: `google` holds per-account grant & fetches short-lived access token per call (added 13 Nov 2026 as trial).

- **Accounts:** `owner` (Drive, Docs, Sheets, Calendar, Search Console, Analytics read-only); `camilla` (Search Console & Analytics ONLY). Both accounts' Search Console grant is `webmasters.readonly` since 17 Dec 2026 (owner yes 15 Dec 2026; both re-consented, `google status` checked) -> Google itself refuses Search Console writes. Short name `searchconsole` = read-only (repo TOKYO-BEANS/sign-in-tools, Spine Change `chg_53c93b163df4`). Full access ONLY via full address `https://www.googleapis.com/auth/webmasters` in `--scopes`, after new owner yes. `google status` lists accounts & if each grant still works. SEO questions: [seo](seo.md).
- **Any API:** `google api <account> <METHOD> <https://…googleapis.com/…> [json body]` prints status & response (4,000 chars def; `--max` overrides). Refuses non-`https` or non-`googleapis.com` URLs.
- **Workspace CLI:** `google gws <account> <arguments>` (Drive/Sheets/Docs/Calendar), e.g. `google gws owner drive files list --params '{"pageSize":5}'` or `google gws owner schema drive.files.list`. gws 0.22.5 lists Workspace services ONLY. Search Console, Analytics & rest -> `google api`.
- **Privacy & writes:** Ask before any write in either account & read only what task needs (because these are private Drive files, calendars & live site search data). Gmail is NOT connected & has no short scope name on purpose (because reading mailbox enables resetting every pw tied to it).
- **Add scope/account:** `google login <account> --scopes drive,sheets,docs,calendar,searchconsole,analytics,business` prints `{"open": "<address>"}` & waits 5 min. NEEDS owner's yes before each consent. Replaces prior grant -> include ALL scopes to keep.
  - Start `google login` ONLY when owner is at laptop (why: address dies after 5 min).
  - Send address + `&login_hint=<account's address>` as chat link; owner opens it in Helium on laptop (why: 17 Dec 2026 owner could not see built-in browser panel; phone fails because redirect goes to `127.0.0.1` on laptop). `camilla` needs her Google pw (not in vault) -> owner signs in as her there.
  - Owner clicks "Go to Claude tools (unsafe)" (own unverified app), ticks every box, clicks Allow. Then `google status` verifies account & scopes; wrong email/scopes -> `google logout <account>` & redo.
- **Remove:** `google logout <account>` revokes grant at Google & forgets it.
- **New machine:** `google status` lists account ONLY w/ machine-local note in `google-auth/accounts/`. `google adopt <account>` recreates note from existing key-store grant w/o consent (Google reports whose grant it is & scopes). Broken grant NEEDS `google login` instead.

More: [setup and evidence](google-setup.md).
