# Parallel product audit, head-to-head eval & automated capability-drift check, 16 December 2026

## Owner request & decision

- **Origin:** Dispatched from Inbox thread `20525719-873b-4cf7-8656-afa65475e475` (16 Dec 2026) into `TOKYO-BEANS/claude-cookbook` thread `mcp:launch:2b88eb807162ba9d03d862a625a5816e8aae58f20e249ffb85d0ee1f03e9aa57` ("Cookbook: Parallel eval, stack drift audit & automation").
- **Owner's initial question:** Shared screenshot of Parallel's 10-product menu (Web Tools: Search, Extract, Decisions, Parallel MCP; Web Agents: Task, Responses, Monitor, FindAll; Content and Data: Index by Parallel, Data Connectors) and asked whether we use all features or had audited what Parallel offers now compared to Jev and Firecrawl.
- **Question asked via `ask_question` (16 Dec 2026):** "Which Parallel follow-ups should we do next?" Options: (1) Recommended: Run small head-to-head eval + update Cookbook docs & Codex MCP URL; (2) Update Cookbook docs & Codex MCP URL only (no live eval); (3) Adopt Parallel Decisions & Responses fallback now; (4) Not now.
- **Owner's exact answer (16 Dec 2026):** `"so option 1, and also look into if there are more things like this in our system that needs checking or updates, also a long term fix for this could this be kinda automated?"`
- **Owner follow-up standing directives (16 Dec 2026, same thread):**
  - `"and did we find a long term solution for this case? like checking vendors for updates and checking if things we use have had updated or added things we could use? and in general look at all the tools we use in combination and see if something could be improved and made it a long term fix so it gets done automaticly with out me reminding you? and also look at other tools not just those 3 ones?"`
  - `"fx we now own our own system spine, so we can implement and improve and edited as we want when we want. get it?"`
  - `"and allways ceheck and see if we can build the tools or skills we use our self while keeping an eye up for updates on what they do, and that way fitted better to our system/needs?"` -> Promoted into `recipes/connecting.md`, `recipes/update-check.md`, `capability-drift.mjs` (all 25 stack CLIs + 29 external vendors + 30d renewals), and the bi-weekly automated T3 scheduled task `"Bi-weekly whole-stack capability, build-vs-adopt & Spine audit"`.

## Audit findings (Parallel 10-product lineup vs Cookbook stack)

Before this audit, Cookbook had not reviewed Parallel's product lineup since 15 November 2026 (`options/reach-outside.md`). Routine updates had quietly installed `parallel-web-cli` v1.1.0 (which already ships `decide`, `extract`, `findall`, `monitor`, `research`, `enrich`, `memory`) and `parallel@parallel-agent-skills` v0.13.2 (13 Dec 2026, 16 skills, switched Claude MCP to `https://mcp.parallel.ai/mcp/claude`), while Cookbook recipes only wired Search + three fallbacks and Codex (`~/.codex/config.toml`) stayed on legacy `https://search.parallel.ai/mcp`.

Published list pricing & roles verified from `docs.parallel.ai/getting-started/pricing`, `docs.parallel.ai/resources/changelog`, `firecrawl.dev/pricing`, and `docs.typesafe.ai/pricing` (16 Dec 2026; read strictly as untrusted data):
- **Parallel account allowance:** USD 5/month free credits on eligible accounts + free unauthed hosted MCP (`https://mcp.parallel.ai/mcp`) for `web_search`, `web_fetch`, `web_decisions`, `image_search` (`fast`), and `Places` (`fast`). Live Parallel credit balance and usage remain `"not reported"` via CLI because API-key-only auth cannot call OAuth `balance get`/`usage get`.
- **Search API:** USD 1/1k (`fast`/`turbo`) or USD 5/1k (`basic`/`advanced`), upgraded 14 Dec 2026 with Parallel for Coding.
- **Extract API:** USD 1/1k URLs (JS-heavy pages + PDFs, objective excerpts or full markdown), ~4–5x cheaper than Firecrawl paid Hobby (USD 19/mo for 5k credits = USD 3.80/1k; USD 5/1k extra).
- **Decisions API (25–26 Oct 2026):** USD 1/1k requests, up to 100 typed `noul`/`choice`/`score` questions/call grounded in live web + citations. Complements rather than replaces **TypeSafe/Jev** (`jev-1.14.0`, USD 0.042/M input tokens, local/private state, PNG/JPEG images + `Box` coordinates, 64k/262k context).
- **Responses API (Jul 2026; backs MCP `web_research`):** OpenAI-compatible flat USD 0.01 (`low`) / USD 0.05 (`medium`) / USD 0.25 (`high`), 5–60 s.
- **Task API (USD 5–2,400/1k runs)** & **FindAll (USD 0.25 + USD 0.03/match base; Entity Search USD 5/1k):** on-demand complements to `sa-research` and Firecrawl Alexandria.
- **Monitor API (USD 3–25/1k checks):** recurring spend — Stop #1 gated per monitor.
- **Data Connectors (free biomedical PubMed/ClinicalTrials, paid Carbon Arc, or BYOL MCPs):** BYOL / private data uploads — Stop #4 gated.
- **Index by Parallel (`index.parallel.ai`):** publisher analytics/monetization portal, not an agent tool.

## Head-to-head real-query eval (16 Dec 2026)

Spent ~USD 0.07 total (4 Decisions = USD 0.004, 3 Extract = USD 0.003, 2 Responses = USD 0.06, plus earlier 3 audit Search calls = USD 0.015; all within Parallel's USD 5/mo free allowance) + 3 Firecrawl free credits (1,390/1,000 remaining on Free tier) + 4 Jev calls (<USD 0.001):
1. **Parallel Decisions vs Jev Direct (`jev-1.14.0`, no web):**
   - `parallel_eu_residency` (Oct 14 fact): Parallel `noul=0.98` (1,999 ms, 8 citations) vs Jev `noul=0.28` (256 ms).
   - `parallel_mcp_url` (Nov 5 fact): Parallel `mcp_parallel_ai` `p=1.00` (2,015 ms, 10 citations) vs Jev `unknown` `p=0.91` (265 ms).
   - `firecrawl_free_tier_credits`: Parallel `1000_monthly` `p=1.00` (1,852 ms, 10 citations) vs Jev `unknown` `p=0.83` (296 ms).
   - `unannounced_fictional_check` (TOKYO-BEANS Probiz public price): Parallel `unknown` `p=0.85, conf=0.77` (1,820 ms; minor 0.15 noise from unrelated "probiz-erp" hit) vs Jev `unknown` `p=1.00` (301 ms).
   - **Result:** Parallel Decisions 4/4 on live-web verdicts (with citations); Jev ~7x faster & ~50x cheaper when context is already local/private.
2. **Parallel Extract vs `firecrawl-local` (USD 0) vs Firecrawl Cloud:**
   - Static docs (`docs.parallel.ai/decisions/decisions-quickstart`): `firecrawl-local` 279 ms / 26.1 KB (USD 0); Parallel Extract 1,997 ms / 26.3 KB full (7.9 KB excerpts); Firecrawl Cloud 1,619 ms / 165.6 KB (nav chrome bloat).
   - JS pricing (`firecrawl.dev/pricing`): `firecrawl-local` 574 ms / 18.7 KB (USD 0); Parallel Extract 1,977 ms / 17.3 KB (8.8 KB excerpts); Firecrawl Cloud 1,207 ms / 17.6 KB.
   - Public PDF (`w3.org/.../dummy.pdf`): `firecrawl-local` failed (0 chars); Parallel Extract passed (1,950 ms, 21 chars); Firecrawl Cloud passed (1,092 ms, 18 chars).
3. **Parallel Responses API (`POST /v1/responses`):**
   - `low` (R2 lifecycle rules): 2.6 s, 2 searches, 6 official citations, accurate answer.
   - `medium` (Parallel MCP 2.0 vs legacy): 5.2 s, 3 searches, 8 official citations, accurate comparison.

## System-wide capability & config drift findings (16 Dec 2026)

1. **Codex MCP URL stale (FIXED on VPS):** `~/.codex/config.toml` `[mcp_servers.parallel-search]` updated from `https://search.parallel.ai/mcp` to `https://mcp.parallel.ai/mcp` (probed HTTP 200 JSON-RPC `initialize`). Before/after backup saved at `~/.local/share/claude-cookbook/agent-changes/2026-12-16/codex-parallel-mcp/`.
2. **Ignored plugin accidentally enabled (`aikido@claude-plugins-official` v1.2.14 — FIXED on VPS):** `catalog.json` records the owner's 19 Nov 2026 choice ("installed switched off; Aikido is used as Safe Chain only"), yet it was `enabled: true` in VPS `~/.claude/settings.json`. Switched back to `false` (disabled, not uninstalled; before/after backup saved at `~/.local/share/claude-cookbook/agent-changes/2026-12-16/aikido-plugin-disable/`).
3. **Retired `openseo@openseo` plugin (`v1.0.37`):** honored as intentionally disabled until 11 January 2027 per the owner's 15 December 2026 decision (`catalog.json` `ignored`); `capability-drift.mjs` skips disabled plugins listed in `catalog.json` `ignored` while still flagging any ignored plugin that gets re-enabled.
4. **Firecrawl MCP divergence & un-audited CLI features:** `firecrawl@claude-plugins-official` v2.0.0 uses `https://mcp.firecrawl.dev/v2/mcp-search` while `~/.claude.json` & `~/.codex/config.toml` use `https://mcp.firecrawl.dev/v2/mcp`; `firecrawl` CLI v1.30.0 ships `interact` (live browser, 2 cr/min), `gov` (US gov index), `parse` (local PDF/DOCX/XLSX), `batch-scrape`, `find-skills`/`read-skill`, and `agent` (5 free daily runs) not yet weighed in `recipes/firecrawl.md`.
5. **TypeSafe/Jev (`jev-1.14.0`) undocumented features (UPDATED in Cookbook):** added PNG/JPEG image inputs, `Box` bounding boxes, and 262k long context (`TypeSafe-Danger-Zone-Long-Context: true`) to `catalog.json` & `recipes/judgement.md`.
6. **Cloudflare `cf` CLI reached stable `1.1.0` (UPDATED in `catalog.json`):** `catalog.json` previously called it a `1.0.0` release candidate.
7. **Browserbase `browse` CLI v0.12.0:** now ships local Chrome mode, `browse functions`, and `browse templates` not yet reflected in `recipes/cloud-browser.md`.
8. **Root cause fixed (`capability-drift.mjs` + monthly scheduled audit):** `stack-updates` tracks package versions only and skips 9 hosted vendors marked `feed.kind: "none"`. Added deterministic USD 0 `plugins/cookbook/skills/cookbook/scripts/capability-drift.mjs` + `scripts/capability-drift.test.mjs` (flags legacy/diverged MCP URLs, unlisted/retired plugins, new CLI subcommands/plugin skills vs `~/.local/share/stack-updates/capability-baseline.json`, and lists hosted `feed: "none"` blind spots), initialized VPS baseline, and created recurring 30-day T3 scheduled task `"Monthly stack capability & config drift audit"` (Gemini 4 Neon High, USD 0 `firecrawl-local` doc sweep, strictly read-only).

## What changed

- `plugins/cookbook/catalog.json`, `plugins/cookbook/skills/cookbook/SKILL.md`, `recipes/research.md`, `recipes/judgement.md`, `recipes/update-check.md`, `options/reach-outside.md`, and refreshed only those 5 entries in `plugins/cookbook/compression-manifest.json` after independent Spec v2 semantic audit.
- `plugins/cookbook/skills/cookbook/scripts/capability-drift.mjs` + `scripts/capability-drift.test.mjs`.
- Local VPS edits: `~/.codex/config.toml` (Parallel MCP 2.0 URL; undo via `~/.local/share/claude-cookbook/agent-changes/2026-12-16/codex-parallel-mcp/config.toml.before`), `~/.claude/settings.json` (`aikido@claude-plugins-official` switched off per owner's 19 Nov 2026 `catalog.json` rule; undo via `~/.local/share/claude-cookbook/agent-changes/2026-12-16/aikido-plugin-disable/settings.json.before`), and `~/.local/share/stack-updates/capability-baseline.json`.
- T3 scheduled task: upgraded to `"Bi-weekly whole-stack capability, build-vs-adopt & Spine audit"` (`scheduled-task:497bce07-f59a-4226-b740-05ad732c133d`, every 14 days, next run `2026-12-30T09:17Z`, fresh-session thread, Gemini 4 Neon High) after the owner's follow-up asking for a full-stack automated solution across all tools in combination — including directly upgrading our own `TOKYO-BEANS/spine`, having Spine absorb paid/redundant vendors, and always weighing build-our-own vs adopt.
- Expanded `capability-drift.mjs` to probe 25 allowlisted stack CLIs (when installed), watch all 29 active/trial external stack vendors (`findVendorWatchList`), and surface upcoming 30-day renewal/expiry/review dates (`findUpcomingDates`).

## Verification & evidence

- `node --test scripts/capability-drift.test.mjs` (3/3 pass), live `capability-drift.mjs check` + `init` verified on VPS.
- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --strict` after independent Spec v2 audit.
- Full repo test suite via `node /home/agent/work/spine/bin/spine-sandbox.mjs --push .` (USD 0 local rootless sandbox) before Spine landing.
- Release verification log path: `~/.local/share/claude-cookbook/evidence/2026-12-16-parallel-product-audit/`.

## Outstanding

- **Optional follow-up audits (no action taken without approval):** evaluate Firecrawl v1.30.0 `interact` / `agent` (5 free daily runs) / `gov` / `parse` and Browserbase `browse functions`, align Firecrawl plugin `v2/mcp-search` vs `v2/mcp` if desired, and sync ThinkPad laptop `~/.codex/config.toml` Parallel MCP URL + `capability-drift.mjs init` when next running on laptop. `openseo@openseo` stays disabled until 11 January 2027 per the owner's 15 December 2026 decision.

## Dead ends

- `parallel-cli balance get` and `parallel-cli usage get` require OAuth org-admin login (`ReauthenticationRequired: not logged in; run 'parallel-cli login'`); our API-key-only OS key store launcher intentionally keeps no OAuth file on disk, so live Parallel credit balance and billed usage remain `"not reported"` from the CLI.
- `firecrawl-local` returned 0 characters (`ok: false`) on the public PDF benchmark URL (`w3.org/.../dummy.pdf`), confirming static local fetch cannot parse PDFs and Cloud Firecrawl or Parallel Extract is required for PDFs.

