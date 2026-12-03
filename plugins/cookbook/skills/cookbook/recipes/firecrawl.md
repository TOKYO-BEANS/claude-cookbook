# Firecrawl without surprises

- Behind tool search (`"alwaysLoad": false`, 16 November 2026: -10,031 tok/session): before 1st call in session, load via `ToolSearch` w/ `select:mcp__firecrawl__firecrawl_scrape` (or needed tool).
- Scrape/map/search spend credits; JSON/extract cost extra. Check balance before batches.
- Every crawl needs explicit `limit`; every agent run needs explicit `maxCredits` & `effort: "low"`.
- Monitors need explicit schedule & reading `estimatedCreditsPerMonth` before creation. Recurring monitor spends monthly -> NEEDS owner's yes for that task.
- Blocked/bot-protected site: retrying elsewhere won't fix it -> report it.
- HTTP 402 ("Insufficient credits") stops Firecrawl: report, use Parallel where it covers need, name refill date (10th). HTTP 429 (rate limit): wait & retry.
- Alexandria (typed records: companies, people, jobs, filings, places): discover w/ `alexandria_library_search` (free), read contract & price, run ONLY discovery-returned provider & capability. Report returned cost/call; reuse request ID on uncertain-run retries.
