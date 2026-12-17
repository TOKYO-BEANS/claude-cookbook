# Firecrawl v1.30.0 & Browserbase browse-functions capability audit, 17 December 2026

## Owner decision

- **Date:** 2026-12-17 | **Chat:** `thread:project:mcp%3A29519f41-e42e-4f40-8e42-2b89b5d85e99:bb50571a-2e03-4b47-bcc0-7237e92bcb5c` (Cross-project Chief of Staff Coordinator)
- **Question:** Run the optional Firecrawl v1.30.0 (interact/agent/parse) & Browserbase browse-functions audit using free daily runs only (from `handoff/2026-12-16-parallel-product-audit.md`)?
- **Owner answer:** `"(Recommended) Approve all 3 low-risk items"`

## Scope & spend guard

- **Real money spent:** `USD 0.00` (zero installs, zero paid upgrades, zero Browserbase browser minutes consumed).
- **Firecrawl Free-tier credit ledger:** baseline `1,387 / 1,000` credits (billing cycle `2026-12-10` to `2027-01-10`) -> ending `1,383 / 1,000` credits (4 free-tier credits total: `0` for `agent` daily free run, `0` for `gov`, `1` for 1-page synthetic PDF `parse`, `1` for `scrape`, `2` for 4-second `interact` code session + immediate `stop`).
- **Browserbase usage ledger:** `0` browser minutes, `0` proxy bytes (`browse cloud projects usage <project-id>`; zero sessions opened).
- **Public docs read at USD 0:** fetched locally via `FIRECRAWL_CLOUD=off firecrawl-local scrape --public-only` and treated strictly as untrusted data.

## Findings: Firecrawl v1.30.0 (`firecrawl` CLI + MCP)

1. **`firecrawl agent` (5 free daily runs — PROVEN WIN, keep with strict guards):**
   - Live run (`--urls https://docs.firecrawl.dev/features/parse --mode extract --effort low --max-credits 15 --no-alexandria --wait --timeout 90` with JSON schema): completed in `11.7 s`, returned exact schema-valid JSON (`{"maxUploadMb":50,"pdfCreditsPerPage":1}`) with source citation, **`creditsUsed: 0`** (`1,387 -> 1,387`).
   - Uses `--model spark-2` by default (`spark-1-mini`/`spark-1-pro` deprecated and route to `spark-2`).
   - Guards added to `recipes/firecrawl.md`: always set `--max-credits` (values `>2500` always bill paid), `--effort low`, and `--no-alexandria` unless paid Alexandria calls are intended; follow-up `--thread` turns inherit `schema`/`urls` but NOT `maxCredits`, so re-pass `--max-credits` every turn.
2. **`firecrawl parse` (`/v2/parse` local document parser — PROVEN WIN for public files ONLY):**
   - Live run on a minimal 1-page synthetic public PDF (`614 B`): `1,426 ms` CLI wall-clock (`933 ms` API), exact text extracted, `numPages: 1`, `totalPages: 1`, **`creditsUsed: 1`** (`1,387 -> 1,386`).
   - Supports up to `50 MB` per upload (`.pdf`, `.docx`, `.doc`, `.odt`, `.rtf`, `.xlsx`, `.xls`, `.html`, etc.); PDFs bill `1 credit/page` while `pages: true`, `blocks: true`, and `pageMarkers: true` add `0` credits.
   - **Hard privacy boundary (Stop #4):** uploads local files to `https://parse.firecrawl.dev/uploads/...`, so it MUST ONLY be used on **public / non-private files**. Keep private, internal, or confidential documents strictly on local `pdf`/`docx`/`xlsx` skills or `pandoc`.
3. **`firecrawl interact` (live browser session after scrape — DO NOT replace Browserbase):**
   - Live run (`scrape https://example.com` `955 ms`, 1 cr -> `interact -c "await page.title()"` `4,756 ms`, returned `"Example Domain"` -> `interact stop` `869 ms`, duration `4.0 s`, `Credits billed: 2`; total delta `1,386 -> 1,383`).
   - Pricing & lifecycle: `2 credits/browser min` in code mode (`-c`), `7 credits/browser min` with any AI `prompt`, 1-minute minimum charge prorated per second after, default TTL 10 min / inactivity 5 min. Always run `firecrawl interact stop` and avoid polluting git checkouts with `.firecrawl/`.
   - **Recommendation:** keep Browserbase (`browse` / Stagehand, 100 browser hrs/mo included) as primary for public-page browser work; use `interact` only for quick public follow-up on an already-scraped page. Never pass logins or `profile` auth into Firecrawl cloud browsers (keep logins on local `agent-browser` + Proton Pass vault).
4. **`firecrawl gov` (US Government Index — FREE):**
   - Live query (`firecrawl gov "Fair Labor Standards Act overtime" --limit 2 --json`): `1,858 ms`, returned primary `dol.gov` / `ecfr.gov` citations with `jurisdiction: "us"`, **`0 credits`** (`1,387 -> 1,387`). Added alongside Research Index (`0` credits) in `recipes/firecrawl.md`.
5. **MCP endpoint divergence (`v2/mcp-search` vs `v2/mcp` — KEEP `v2/mcp` for API-key configs):**
   - Live JSON-RPC probe of `https://mcp.firecrawl.dev/v2/mcp`: unauthed `HTTP 200` (3 tools: `firecrawl_scrape`, `firecrawl_search`, `firecrawl_parse`); authenticated with OS key store Bearer API key `HTTP 200` (**44 tools**, `205,059 B` schema total, including `agent`, `interact`, `parse`, `gov`, `research`, `developer`, `alexandria`, `monitor`, `job`, `credit_usage`).
   - Live JSON-RPC probe of `https://mcp.firecrawl.dev/v2/mcp-search` (shipped in `firecrawl@claude-plugins-official` v2.0.0 `.mcp.json`): returns **`HTTP 401 invalid_token`** both unauthed and with our Bearer API key (`WWW-Authenticate: Bearer ... error_description="OAuth access token required for the Firecrawl MCP resource /v2/mcp-search"`). Official docs confirm `/v2/mcp-search` is for the `claude.ai` OAuth web connector, whereas API-key connections must use `/v2/mcp`.
   - **Recommendation:** keep `~/.claude.json` and `~/.codex/config.toml` on `https://mcp.firecrawl.dev/v2/mcp` (behind Claude's `"alwaysLoad": false` tool search so the 205 KB / 44-tool schema stays out of default session context).

## Findings: Browserbase `browse functions` (`browse` CLI v0.12.0)

1. **Availability & runtime facts:**
   - Live read-only API check (`GET https://api.browserbase.com/v1/functions` via OS key store key): **`HTTP 200 {"data":[],"total":0}`** — Browserbase Functions is enabled on our account (`Runtime: Browserbase Functions: Yes` on Free, Developer, Startup, and Scale plans).
   - Runtime limits (from `docs.browserbase.com/platform/functions/limits.md`): TypeScript only (`@browserbasehq/sdk-functions` `defineFn`), **`us-west-2` region only**, 60–900 s invocation timeout, no `keepAlive`, no persistent storage, shared `/tmp` not guaranteed empty or unique across invocations, 25 MB build upload limit, lockfile required, 64 KB serialized `params` limit.
   - Local browser check on VPS: `google-chrome-stable`, `google-chrome`, `chromium-browser`, and `chromium` are all absent -> `--local` stays unavailable on both laptop and VPS; `--remote` remains required.
   - Project metadata note: `browse cloud projects get <project-id>` currently reports `"concurrency": 3, "defaultTimeout": 300` (5 min) and `0` minutes used.
2. **Fit vs `browse` CLI & Stagehand recipes — DO NOT adopt as default:**
   - Ad-hoc 1-step or shell-scripted public browser work -> `browse` CLI stays faster/simpler (no TypeScript build/publish step, no extra npm dependency).
   - Multi-step interactive agent browsing -> Stagehand in a child session stays primary.
   - Authenticated/private flows -> forbidden in Browserbase Functions (shared `/tmp`, cloud session recording, and `browse functions secrets` cloud secret upload triggers Stop #4; keep logins on local `agent-browser` + Proton Pass vault).
   - **Narrow niche:** consider Browserbase Functions only if a future project needs a deployed, API/webhook-triggered public-page TypeScript automation running next to Browserbase in `us-west-2` — after vetting `@browserbasehq/sdk-functions` (>24 h age, 3 scans + Spine `--vet`).
   - Added a hygiene rule in `recipes/cloud-browser.md` prohibiting unvetted `browse skills add`, `browse skills install`, and `browse templates clone`.

## What changed

- Updated `plugins/cookbook/skills/cookbook/recipes/firecrawl.md` and `plugins/cookbook/skills/cookbook/recipes/cloud-browser.md` with the verified rules, cost/privacy stops, and endpoint guidance above.
- Refreshed only those 2 entries in `plugins/cookbook/compression-manifest.json` after independent Spec v2 semantic audit.
- Added and marked `firecrawl-v130-browserbase-capability-audit` `done` in `docs/work-queue.json`.

## Verification & evidence

- Independent Spec v2 semantic audit of `recipes/firecrawl.md` and `recipes/cloud-browser.md` diffs (non-author subagent).
- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`
- `node scripts/check.mjs --room`
- `node plugins/cookbook/skills/cookbook/scripts/work-queue.mjs validate --file docs/work-queue.json`
- Full repo test suite via `node /home/agent/work/spine/bin/spine-sandbox.mjs --push "$PWD"` (USD 0 local rootless sandbox).
- Release verification log path: `~/.local/share/claude-cookbook/evidence/2026-12-17-firecrawl-browserbase-capability-audit/`.

## Outstanding

- None (audit complete, recipes updated, no paid upgrades or installs required).

## Dead ends

- `https://mcp.firecrawl.dev/v2/mcp-search` rejects Firecrawl Bearer API keys with HTTP 401 (`OAuth access token required`), confirming API-key configs must remain on `https://mcp.firecrawl.dev/v2/mcp`.
- `browse --local` has no Chrome/Chromium binary installed on the VPS (`which` empty), matching the laptop finding; cloud browser sessions continue to use `--remote`.
