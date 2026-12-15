# 15 December 2026: OpenSEO retired; website SEO research now runs on Search Console and Firecrawl

**Why.** In the Spine chat "Subscription cost cuts (Dec 2026)" (thread `mcp:84a0f60f-4b7a-4696-af56-4741676480cb`, title at the time "❓ boat refund, OpenSEO, Claude billing"; machine-setup PR #96, handoff `handoff/2026-12-15-subscription-cost-cuts.md` in TOKYO-BEANS/machine-setup) the owner was asked, on 15 December 2026 at about 07:45 UTC: "OpenSEO (USD 10/month, only USD 2.43 used in 30 days): what should happen to it?" The owner's own words: "So we cancel it, but since it is open code, we could build our own that is better?" OpenSEO was cancelled at period end the same day; access and USD 9.94 of credits last until 11 January 2027.

**Answer to the owner's idea.** OpenSEO's code is open, but what the subscription paid for is DataForSEO data (keyword volumes, competitors, backlinks; DataForSEO's own minimum top-up is USD 50), not code. Copying the code would still need that paid data. For the owner's own sites the better source is free: Google Search Console shows what Google itself shows and how people click, and Firecrawl reads each page's title, description and headings. That is the new "Website SEO research" route. Keyword volumes, competitor rankings and backlinks are not covered by any free source; they need a new paid service, which goes to the owner first.

**What changed (this pull request).**
- `plugins/cookbook/catalog.json`: the OpenSEO entry is deleted.
- Cookbook skill map: "Website SEO research" is now Search Console via the Google Workspace CLI (`google api`) plus Firecrawl, fallback Firecrawl scrape of one page; the Google row's fallback "OpenSEO for Search Console" is gone.
- `recipes/seo.md`: rewritten as the new route: which account holds which property, the request shapes, three standard questions with their thresholds, the on-page check, what is not covered, and the privacy and write rules.
- `recipes/google.md`: records that both grants hold the full `webmasters` scope, not `webmasters.readonly`, so Search Console is read-only by rule only; links the SEO recipe.
- OpenSEO mentions removed from `recipes/connecting-load.md`, `connector-register.md`, `recipes/update-check.md` (the project-only plugin note), `recipes/sign-ins.md` (an example) and `options/reach-outside.md` (now names the new choice and why OpenSEO lost).
- Tests: `scripts/check.test.mjs` no longer reads the deleted entry; two fixtures in `scripts/measure-servers.test.mjs` and `scripts/stack-updates-connect.test.mjs` use Wix in place of OpenSEO.

**Measured first: three real questions, real data (15 December 2026).** Run on the laptop (the `google` command lives only there), read-only calls only, every call HTTP 200, over the 28 days to 14 December 2026. Site data is private and this repository is public, so search terms, numbers and which account holds which site stay in the evidence folder; here are the questions and what each answer showed.
1. *WeCare: which search terms show the site but get no clicks?* Answered: a handful of terms qualified (at least 20 impressions, under 2 % click rate). The largest sits near the top of page one for the coaching page with no clicks. Firecrawl shows that page's title already carries the term (set in November), so a title rewrite is not the fix; the likely cause is the local map results shown above it.
2. *Which terms sit just off the top (position 4 to 20, at least 10 impressions)?* Answered for WeCare: a handful of terms, including that coaching term. Molebo could not be answered from Search Console: neither connected Google account holds its property, and Firecrawl and `curl` show the shop's address redirects to its password page because the shop is not open yet (the owner's "not now" on opening, recorded in Molebo-Shopify). So Google cannot index the shop yet, which is itself today's answer for Molebo.
3. *Did any page lose clicks, and are the main pages indexed?* Answered for WeCare: no page lost clicks against the 28 days before (clicks rose). URL Inspection: the homepage and the prices page are "Submitted and indexed" with the expected canonical; the Business Profile link with tracking tags is unknown to Google, as expected. The sitemap reads 0 errors and 0 warnings; its `indexed` count reads 0 even for indexed pages, so the recipe says to trust URL Inspection.

**Evidence.** Laptop: `~/.local/share/claude-cookbook/evidence/seo-search-console/2026-12-15/` (summary.md, q2-wecare-quick-wins.md, every raw response). Laptop threads that ran it: "SEO via Search Console: measure 3 questions" and "SEO quick wins from saved Search Console data" (15 December 2026). Release log: the `sa-release` run of this pull request.

**Verification.** `node scripts/check.mjs` passes; the touched test files pass locally (91 tests); the full suite runs in a Depot sandbox and in Depot CI (see the pull request).

**Failures and dead ends.**
- Firecrawl's `includeTags: ["h1","h2"]` markdown joined the words of headings that hold inline spans (it read as one long word); the raw HTML was correct. The recipe now says to read headings from HTML.
- Only one of the two Google accounts holds a Search Console property (WeCare); Molebo's property is on neither.

**Follow-ups outside this pull request.**
- The OpenSEO plugin is still switched on in the project settings of WeCare-Wix and Molebo-Shopify (`"openseo@openseo": true`); each gets its own small pull request. Spine's hand-written `~/.local/share/stack-updates/.claude/settings.json` (only that switch) is removed after merge.
- Saved OpenSEO reports (Molebo's keyword research and pre-launch findings, WeCare's titles report and site audit, linked from those repositories' logs) live only on app.openseo.so and go when access ends on 11 January 2027. They are exported to each site's evidence folder by a follow-up chat before then.
- The paused laptop scheduled task "OpenSEO: hosted or self-hosted" (`2086b905-8ce5-4952-9a78-c751ed03b0cf`) is deleted after merge; its usage log stays as evidence.

**Outstanding.**
- Molebo's Search Console property: share it with the `camilla` or `owner` Google account when the shop opens (an access change, so the owner's; clears when the owner opens the shop and shares the property).
