# Cloudflare account audit, live hardening & recipe updates (9 December 2026)

Job run on 9 December 2026 in chat "Cloudflare account audit & recipe improvements" (`mcp:97774a4f-b71b-4c24-81f2-e7e0296d05de`, branch `chore/cloudflare-audit`). Started by owner manually switching the thread from Claude Opus 5.5 (99% weekly limit) to Gemini 4 Neon High; tomorrow's snoozed wake task (`scheduled-task:34763acd-94fd-4cf8-af30-be2db1533ae9`) was cancelled.

## Owner decisions (9 December 2026)

- **Chat:** `mcp:97774a4f-b71b-4c24-81f2-e7e0296d05de` ("Cloudflare account audit & recipe improvements").
- **Decision 1 — Bidirectional Claude/Gemini auto-failover & newest-sibling family selection:**
  - *Question asked (`ask_question`):* `"Should I open a dedicated thread to build automatic Claude/Gemini failover and newest-sibling model selection (updates CLAUDE.md and codex-start-gate)?"`
  - *Owner's verbatim message & selection:* `"why does this keep happening? when claude is drained or vice versa with gemini they other should automaticly be able to take over? so in this case gemini 4 neon at high and vice versa if it was claude taking over Claude Opus 5.5 at high, and ofcause if a newer sibling to ist family come like opus 5.6 run that at hih and vice versa with gemini."` and selected `"(Recommended) Yes, open a dedicated Cookbook thread to implement bidirectional Claude/Gemini failover and newest-sibling family selection at high"`.
  - *Action taken:* Launched dedicated Cookbook thread `mcp:launch:86e828422ca190f46ece912df2fad50d8ae3b6aaa6abaeb47a5f80cf91a46519` ("Bidirectional Claude/Gemini failover & newest-sibling policy") on a fresh `origin/main` worktree after `codex-start-check.mjs` passed.
- **Decision 2 — Live Cloudflare hardening changes:**
  - *Question asked (`ask_question`, after explaining caveats for each item):* `"With those caveats in mind, which live Cloudflare changes should I apply?"`
  - *Owner's verbatim selection (client domain masked for public repo):* `"(Recommended) Apply all 4 live Cloudflare changes (10% logs and traces on probiz-private-hosting via Probiz PR + API, harden nofix.dev, prep <client-zone>, turn off nofix.dev auto_install)"`.
  - *Actions taken & verified live:*
    1. **Workers Observability sampling (`probiz-private-hosting`):** Patched live settings via Cloudflare API from `head_sampling_rate: 1` (100% logs and 100% traces; 1,486,648 events/24h and 7,336,972 events/7d against Workers Paid's 50 GB/mo ingestion + 10 GB-mo storage unified Observability allowance introduced 1 December 2026) to `head_sampling_rate: 0.1` for both logs and traces (keeping `enabled: true`, `logs.enabled: true`, `traces.enabled: true`, and all 30 bindings preserved). Launched dedicated follow-up thread `mcp:launch:6ecc8aab37e717990cc7388f5e815b37c25c9ad6281d499d64ad439a00663671` in the hosting repo to persist `0.1` sampling in `wrangler.jsonc` so future deploys do not revert it.
    2. **`nofix.dev` zone hardening:** Enabled `always_use_https: "on"`, `min_tls_version: "1.2"`, `early_hints: "on"`, and HSTS (`max_age: 31536000`, `include_subdomains: true`, `preload: false`, `nosniff: true`). Verified live: `http://nofix.dev/` returns `301 https://nofix.dev/`; `https://nofix.dev/` returns `200` with `strict-transport-security` and `x-content-type-options: nosniff`; Access-protected subdomain returns `403` with `strict-transport-security`.
    3. **Pre-cutover site zone prep:** Set `min_tls_version: "1.2"` and `email_obfuscation: "off"` (preserving unproxied origin traffic and keeping `always_use_https`/HSTS for cutover day). Verified live site returns `HTTP/2 200` untouched.
    4. **`nofix.dev` Web Analytics:** Set `auto_install: false` (HTTP `200`). Verified live `https://nofix.dev/` HTML contains 0 `cloudflareinsights` beacons.

## Read-only audit highlights (9 December 2026)

- **Subscriptions & quotas:** Both zones run `Free Website`, while the account already holds `Workers Paid` ($5/month, 250 Cron Triggers, 10M reqs/mo, and 50 GB/mo Observability ingestion + 10 GB-mo storage unified allowance) plus pay-as-you-go Observability, R2 Paid, Log Explorer, Zaraz, and Images Stream Basic. Usage is well inside quotas (2 of 250 Cron Triggers, ~427k Worker requests/7d with 0 errors, 146 KV ops/24h, 3 D1 databases totaling 3.7 MB, 0 R2 buckets) except for the 100% Observability sampling leak fixed above.
- **Email Routing & Web Analytics:** Both routing subdomains (`in.nofix.dev` and the migration mail subdomain) report `status: "ready"` while apex MX stays with external mail hosts (apex `misconfigured` is expected). Consent-gated site Web Analytics already had `auto_install: false`.
- **Token hygiene (`cloudflare-wrangler`):** Verified `403` on `/user/tokens` and Bot Management (cannot mint user tokens), but the token has no expiry and currently holds broad setup permissions (Billing, Subscriptions, Members, Account API Tokens, Audit Logs, Tunnels, Access, DNS, Workers). Recommend narrowing back to Workers/KV/D1/R2/Observability/Web Analytics with an expiry once active site cutover finishes.
- **Minor cleanup candidates (deferred):** Idle test Workers/D1/Pages (`0` requests in 7d), stale `MIGRATION_BUCKET` R2 bindings (0 R2 buckets exist), DNSSEC (disabled on both zones; requires registrar DS records), and account `enforce_twofactor: false`.

## What changed in this PR

- `plugins/cookbook/skills/cookbook/recipes/cloudflare.md`: codified reusable Cloudflare lessons from the site migration and account audit in Spec v2 form (subdomain Email Routing with external apex MX, free verified-destination `send_email` fail-closed guard, `auto_install: false` Web Analytics and `email_obfuscation: "off"` edge-injection guard, Early Hints `Link` preloads and Workers Static Assets `Range` returning `200`, subscription check + Observability `0.1` sampling + zone hardening defaults, and `cloudflare-wrangler` token narrowing).
- `plugins/cookbook/compression-manifest.json`: updated hash, size/token counts, and `updated_at: "2026-12-09"` for `skills/cookbook/recipes/cloudflare.md` after independent semantic audit.
- `handoff/2026-12-09-cloudflare-audit.md`: this record.

## Verification

- **Independent non-author semantic audit (Gemini 4 Neon High, Spec v2):**
  - Round 1: flagged 2 medium (update Observability quota to the 1 December 2026 50 GB ingestion + 10 GB-mo storage unified model; add causal rationales for `preload: false` and pre-cutover `always_use_https`/HSTS deferral) and 4 low items (Safari `206` rationale + generalize `/video/*`, expand `Web Analytics (RUM)`, token least-privilege/access-stop rationale, apex-sender fail-closed rationale), plus masking the client domain in this public handoff — all fixed.
  - Round 2: **PASS** on `plugins/cookbook/skills/cookbook/recipes/cloudflare.md` (`hard_errors=0`, `filler=0`, `bloat_warnings=0`, byte-for-byte preservation of original lines 1–17 and 32–36) and flagged missing `Dead ends` / `Evidence` headings in this handoff — added below.
- **Local & sandbox checks:** `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` and `node scripts/check.mjs --room` passed locally (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`); full test suite in Depot sandbox (`sandbox-run.mjs`, sandbox `cvsxp3576n20ftq`, 14.1 s) passed (`Cookbook check passed`, `Dispatch profile check passed`, `tests 914, pass 911, fail 0, skipped 3`). GitHub Actions CI (`test`, `codeql`, `semgrep`) and PR AI review to run on the pushed head.
- Post-merge verification will run `release-maintenance` inline and write the release log to `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.

## Outstanding

- Narrow `cloudflare-wrangler` API token permissions and add an expiry once active site cutover completes.
- Follow-up threads already launched: bidirectional Claude/Gemini failover (`mcp:launch:86e828422ca190f46ece912df2fad50d8ae3b6aaa6abaeb47a5f80cf91a46519`) and hosting Worker `wrangler.jsonc` 10% sampling (`mcp:launch:6ecc8aab37e717990cc7388f5e815b37c25c9ad6281d499d64ad439a00663671`).
- Run post-merge `release-maintenance` after this PR merges and write `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.

## Dead ends

- `GET /user/tokens/{id}` returned HTTP `403` (`Unauthorized to access requested resource`), confirming `cloudflare-wrangler` does not hold User API Tokens permissions; scope audit used read-only probes across account and zone endpoints instead.
- `GET /zones/{id}/bot_management` and `/firewall/access_rules/rules` returned HTTP `403`, so Bot Fight Mode and legacy IP access rules could not be read with this token.

## Evidence

- Live Cloudflare API & HTTP verification (9 December 2026): all 4 approved live mutations returned HTTP `200` (`success: true`); `probiz-private-hosting` verified `head_sampling_rate: 0.1` for logs and traces with all 30 bindings preserved; `http://nofix.dev/` returned `301 https://nofix.dev/`; `https://nofix.dev/` returned `HTTP/2 200` with `strict-transport-security: max-age=31536000; includeSubDomains`, `x-content-type-options: nosniff`, and 0 `cloudflareinsights` matches; pre-cutover site returned `HTTP/2 200` untouched.
- Post-merge release log (written by `release-maintenance` after merge): `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.
