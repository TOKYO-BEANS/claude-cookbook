# Firecrawl without surprises

- Behind tool search (`"alwaysLoad": false`, 16 November 2026: -10,031 tok/session): before 1st call in session, load via `ToolSearch` w/ `select:mcp__firecrawl__firecrawl_scrape` (or needed tool).
- Scrape/map/search spend credits; JSON/extract cost extra. Check balance before batches.
- Every crawl needs explicit `limit`; every agent run needs explicit `maxCredits` & `effort: "low"`.
- Monitors need explicit schedule & reading `estimatedCreditsPerMonth` before creation. Recurring monitor spends monthly -> NEEDS owner's yes for that task.
- Blocked/bot-protected site: retrying elsewhere won't fix it -> report it.
- HTTP 402 ("Insufficient credits") stops Firecrawl: report, use Parallel where it covers need, name refill date (10th). HTTP 429 (rate limit): wait & retry.
- Alexandria (typed records: companies, people, jobs, filings, places): discover w/ `alexandria_library_search` (free), read contract & price, run ONLY discovery-returned provider & capability. Report returned cost/call; reuse request ID on uncertain-run retries.

## Local binary (`firecrawl-local`)

- **Provenance & license:** AGPL-3.0 standalone Rust binary at `~/.local/bin/firecrawl-local`, built from vetted >24 h `firecrawl/firecrawl` commit `8e7893aea1` (`apps/local` + `firecrawl-core`, `url = "2.5.9"` fixing `RUSTSEC-2026-0592`; owner approved 3 December 2026). Uses zero Firecrawl Cloud credits.
- **AGPL-3.0 boundary:** invoke ONLY as standalone subprocess (CLI or localhost `serve` HTTP v2 API) — NEVER link, vendor, or embed AGPL-3.0 code into proprietary repos (why: preserves clean AGPL process boundary).
- **Mandatory flags & env:** ALWAYS set `FIRECRAWL_CLOUD=off` (why: blocks accidental cloud hand-off/credit spend) & pass `--public-only` on CLI (why: enforces SSRF blocks against loopback/private/link-local IPs); `serve` HTTP v2 API enforces `BLOCKED_TARGET` SSRF checks directly.
- **Forbidden subcommands:** NEVER run `firecrawl-local mcp` (why: spawns unpinned `npx -y firecrawl-mcp`, bypassing vetting & 24 h age rule), `firecrawl-local login` (why: writes plaintext auth / enables Firecrawl Cloud, breaking OS key store & `FIRECRAWL_CLOUD=off` boundary), or `firecrawl-local init` (why: modifies local agent/project config outside Cookbook control).
- **Update:** vet newest >24 h commit touching `apps/local/` or `apps/api/native/crates/firecrawl-core/` (3 controlled scanners + Spine vetting sandbox `--vet`), run `apps/local/scripts/vendor-native.sh` in disposable build copy, `cargo build --release` in `apps/local`, install to `~/.local/bin/firecrawl-local`, smoke-test w/ `FIRECRAWL_CLOUD=off` & `--public-only`.
