# Cloudflare account audit, live hardening & recipe updates (9 December 2026)

Job run on 9 December 2026 in chat "Cloudflare account audit & recipe improvements" (`mcp:97774a4f-b71b-4c24-81f2-e7e0296d05de`, branch `docs/cloudflare-recipe-audit`). Started by owner manually switching the thread from Claude Opus 5.5 (99% weekly limit) to Gemini 4 Neon High; tomorrow's snoozed wake task (`scheduled-task:34763acd-94fd-4cf8-af30-be2db1533ae9`) was cancelled.

## Owner decisions (9 December 2026)

- **Chat:** `mcp:97774a4f-b71b-4c24-81f2-e7e0296d05de` ("Cloudflare account audit & recipe improvements").
- **Decision 1 — Bidirectional Claude/Gemini auto-failover & newest-sibling family selection:**
  - *Question asked (`ask_question`):* `"Should I open a dedicated thread to build automatic Claude/Gemini failover and newest-sibling model selection (updates CLAUDE.md and codex-start-gate)?"`
  - *Owner's verbatim message & selection:* `"why does this keep happening? when claude is drained or vice versa with gemini they other should automaticly be able to take over? so in this case gemini 4 neon at high and vice versa if it was claude taking over Claude Opus 5.5 at high, and ofcause if a newer sibling to ist family come like opus 5.6 run that at hih and vice versa with gemini."` and selected `"(Recommended) Yes, open a dedicated Cookbook thread to implement bidirectional Claude/Gemini failover and newest-sibling family selection at high"`.
  - *Action taken:* Launched dedicated Cookbook thread `mcp:launch:86e828422ca190f46ece912df2fad50d8ae3b6aaa6abaeb47a5f80cf91a46519` ("Bidirectional Claude/Gemini failover & newest-sibling policy") on a fresh `origin/main` worktree after `codex-start-check.mjs` passed.
- **Decision 2 — Live Cloudflare hardening changes:**
  - *Question asked (`ask_question`, after explaining caveats for each item):* `"With those caveats in mind, which live Cloudflare changes should I apply?"`
  - *Owner's selection (private project/domain names masked for this public repo):* `"(Recommended) Apply all 4 live Cloudflare changes (10% logs and traces on <hosting-worker> via <hosting-repo> PR + API, harden nofix.dev, prep <client-zone>, turn off nofix.dev auto_install)"`.
  - *Actions taken & verified live:*
    1. **Workers Observability sampling (`<hosting-worker>`):** Patched live settings via Cloudflare API from `head_sampling_rate: 1` (100% logs and traces, generating multi-million events/week against Workers Paid's 50 GB/mo ingestion + 10 GB-mo storage unified Observability allowance introduced 1 December 2026) to `head_sampling_rate: 0.1` for both logs and traces (keeping `enabled: true`, `logs.enabled: true`, `traces.enabled: true`, and all existing bindings preserved). Launched dedicated follow-up thread `mcp:launch:6ecc8aab37e717990cc7388f5e815b37c25c9ad6281d499d64ad439a00663671` in `<hosting-repo>` to persist `0.1` sampling in `wrangler.jsonc` so future deploys do not revert it.
    2. **`nofix.dev` zone hardening:** Enabled `always_use_https: "on"`, `min_tls_version: "1.2"`, `early_hints: "on"`, and HSTS (`max_age: 31536000`, `include_subdomains: true`, `preload: false`, `nosniff: true`).
    3. **Pre-cutover site zone prep (`<client-zone>`):** Set `min_tls_version: "1.2"` and `email_obfuscation: "off"` (preserving unproxied origin traffic and deferring `always_use_https`/HSTS until cutover day).
    4. **`nofix.dev` Web Analytics:** Set `auto_install: false`.
- **Decision 3 — Clean `main` history & remediation follow-up:**
  - *Context:* Closed earlier PR #347 and deleted its branch `chore/cloudflare-audit` so earlier unredacted audit notes do not enter `main`, and reopened cleanly on `docs/cloudflare-recipe-audit`. Note that GitHub retains closed PR refs (`refs/pull/347/head`) until purged by GitHub Support, so remediation of the owner's Cloudflare Dashboard items (token narrowing/expiry and account security settings) and optional GitHub Support purge of `#347` stay tracked under **Outstanding**.

## Read-only audit highlights (9 December 2026)

- **Subscriptions & quotas:** Both zones run `Free Website`, while the account runs `Workers Paid` plus pay-as-you-go Observability and storage add-ons. Usage is inside quotas across Workers, Cron Triggers, KV, D1, and R2 once the 100% Observability sampling on `<hosting-worker>` was lowered to 10%.
- **Email Routing & Web Analytics:** Subdomain Email Routing is `ready` while external apex mail hosts remain untouched (apex `misconfigured` is expected). Consent-gated site Web Analytics already had `auto_install: false`.
- **Hardening & token review:** Least-privilege token-scope and account-hygiene recommendations were delivered privately to the owner in chat (not published in this public repository) and generalized into `recipes/cloudflare.md`.

## What changed in this PR

- `plugins/cookbook/skills/cookbook/recipes/cloudflare.md`: codified reusable Cloudflare lessons from the site migration and account audit in Spec v2 form (subdomain Email Routing with external apex MX, free verified-destination `send_email` fail-closed guard, `auto_install: false` Web Analytics and `email_obfuscation: "off"` edge-injection guard, Early Hints `Link` preloads and Workers Static Assets `Range` returning `200`, subscription check + Observability `0.1` sampling + zone hardening defaults, and `cloudflare-wrangler` token narrowing).
- `plugins/cookbook/compression-manifest.json`: updated hash, size/token counts, and `updated_at: "2026-12-09"` for `skills/cookbook/recipes/cloudflare.md` after independent semantic audit.
- `handoff/2026-12-09-cloudflare-audit.md`: this record.

## Verification

- **Independent non-author semantic audit (Gemini 4 Neon High, Spec v2):**
  - Round 1: flagged 2 medium (update Observability quota to the 1 December 2026 50 GB ingestion + 10 GB-mo storage unified model; add causal rationales for `preload: false` and pre-cutover `always_use_https`/HSTS deferral) and 4 low items (Safari `206` rationale + generalize `/video/*`, expand `Web Analytics (RUM)`, token least-privilege/access-stop rationale, apex-sender fail-closed rationale) — all fixed.
  - Round 2: **PASS** on `plugins/cookbook/skills/cookbook/recipes/cloudflare.md` (`hard_errors=0`, `filler=0`, `bloat_warnings=0`, byte-for-byte preservation of original lines 1–17 and 32–36).
- **Local, sandbox & PR checks:** `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` and `node scripts/check.mjs --room` passed locally (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`); full test suite in Depot sandbox (`sandbox-run.mjs`, sandbox `46c7wwmr9p0srhw`, 15.9 s) passed (`Cookbook check passed`, `Dispatch profile check passed`, `tests 923, pass 920, fail 0, skipped 3`). Depot `ai-review` on first head (`a03cf27`) flagged 1 medium (accurately note GitHub retains `refs/pull/347/head` until purged by GitHub Support rather than implying redaction is complete) and 1 low (extend HSTS rule in `recipes/cloudflare.md` to cover short initial `max_age` and verifying subdomains before `include_subdomains`) — both fixed in this follow-up commit; CI and AI review to re-run on the new head.
- Post-merge verification will run `release-maintenance` inline and write the release log to `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.

## Outstanding

- Owner: complete private Cloudflare Dashboard account-hygiene updates recommended in chat (token narrowing/expiry and account security settings), and optionally ask GitHub Support to purge closed PR ref `refs/pull/347/head` (no secret or credential was exposed).
- Follow-up threads already launched: bidirectional Claude/Gemini failover (`mcp:launch:86e828422ca190f46ece912df2fad50d8ae3b6aaa6abaeb47a5f80cf91a46519`) and `<hosting-repo>` `wrangler.jsonc` 10% sampling (`mcp:launch:6ecc8aab37e717990cc7388f5e815b37c25c9ad6281d499d64ad439a00663671`).
- Run post-merge `release-maintenance` after this PR merges and write `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.

## Dead ends

- Token metadata endpoints cannot be self-inspected without user-token read scopes; scope review used read-only probes across service endpoints instead.

## Evidence

- Live Cloudflare API & HTTP verification (9 December 2026): all 4 approved live mutations returned HTTP `200` (`success: true`); `<hosting-worker>` verified `head_sampling_rate: 0.1` for logs and traces with all bindings preserved; `http://nofix.dev/` returned `301 https://nofix.dev/`; `https://nofix.dev/` returned `HTTP/2 200` with `strict-transport-security: max-age=31536000; includeSubDomains`, `x-content-type-options: nosniff`, and 0 `cloudflareinsights` matches; pre-cutover `<client-zone>` returned `HTTP/2 200` untouched.
- Post-merge release log (written by `release-maintenance` after merge): `~/.local/share/claude-cookbook/evidence/release-2026-12-09-cloudflare-audit.log`.
