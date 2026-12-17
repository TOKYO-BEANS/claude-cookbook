# The model budget: T3 Code settings, proofs, dead ends

Part of [model-budget](model-budget.md). Checked 17 Dec 2026.

## T3 Code's own settings

`~/.t3/userdata/settings.json` (Settings -> Threads); standing rules (owner, 5, 9, 10, 12 & 15 Dec 2026): ONLY newest flagship sibling per family at `high`+ — Gemini Neon/flagship (`thought_level: "high"`, `gemini-4-neon`), OpenAI Codex Astra (`reasoningEffort: "high"`/`"xhigh"`, plus explicit `"persistent"`, `gpt-6.3-astra`), Claude Opus (`effort: "high"`, `claude-opus-5-5`), or Claude Fable (`effort: "high"`, `claude-fable-5-2`) across all threads, project defaults, scheduled tasks, delegations, subagents, & workflows — NEVER Sonnet, Haiku, Carbon, Hydrogen, Flash/Lite/Mini/Nano, Orchestrator, Sol/Terra/Luna, or below-high effort (sole model-policy exception, 12 Dec 2026: Antigravity's built-in `image-generator` (Nano Banana) hard-wired `gemini-4-hydrogen-tiered-high` wrapper for `generate_image`; routing stays per [gemini-teaming](gemini-teaming.md)); Neon-first everyday `TOKYO-BEANS/*`, Astra for hard own-repo coding/refactors/long runs, Opus for Claude/security/ops/untrusted, Fable for hard.
- **Cross-provider `fallbackModelSelection` proved supported (9 Dec 2026):** T3 Code `resolveNewThreadModelSelection` (`packages/shared/src/usageLimits.ts`) accepts any enabled, installed, authenticated provider instance for `fallbackModelSelection` (checks `exhaustedUsageWindow` on default provider at `>=100%`, checks fallback provider is not exhausted & not disabled on that project, then seeds new threads w/ fallback selection). Acts ONLY at 100% & ONLY for new threads.
- **Spine (`~/.t3/userdata/settings.json`):**
  - Global `defaultModelSelection`: `claudeAgent`, `claude-opus-5-5`, `effort: "high"` (safe default if any outside/untrusted checkout is added later; `Stack-Atlas` & `Inbox` also stay Opus high so `PreToolUse` gates stay enforced).
  - Per-project `defaultModelSelection`: set every verified `TOKYO-BEANS/*` repo project (excl. `Stack-Atlas`) to `antigravity`, `gemini-4-neon`, `thought_level: "high"` (Neon-first default for everyday own-repo work; agents pass Fable high for `--fit hard` or Opus high for `--fit standard` / `--claude-only`).
  - Global `fallbackModelSelection`: `claudeAgent`, `claude-opus-5-5`, `effort: "high"` (Neon-default `TOKYO-BEANS/*` projects automatically fall back to Opus high at 100% Gemini, while Opus-default outside checkouts NEVER auto-seed Gemini).
  - `autoResumeLimitedThreads`: `true` (limit-stopped thread resumes at reset).
- **Laptop (`mk-ThinkPad-T14-Gen-4`):** same rule as Spine — global `defaultModelSelection` & `fallbackModelSelection` on Opus 5.5 high, and per-project `defaultModelSelection` on verified `TOKYO-BEANS/*` projects (excl. `Stack-Atlas`) set to Gemini 4 Neon high (`Inbox` stays Opus high). Global Gemini fallback ONLY if `antigravity` is disabled per-project on any non-`TOKYO-BEANS/*` repo (else leave on Opus/unset — Opus/Fable share the same spent weekly pool).

## Proved

- **Claude reading:** `GET https://api.anthropic.com/api/oauth/usage` w/ Claude Code's stored sign-in returns week (`weekly_all`), Fable limit (`weekly_scoped`, "Fable"), Fable's week share (`weekly_scoped_shares`), & reset time.
- **Rate limit:** succeeding read closes endpoint to this sign-in for ~2 min (429 at 103s, 200 at 119s). T3 Code polls every 1 min & takes every slot: half its own reads get 429; script gets through only just before T3 Code's next poll.
- **T3 Code's saved readings:**
  - `~/.t3/caches/claudeAgent.json`: `usageLimits.windows` (`seven_day`, `seven_day_fable`, `five_hour` when open), `unavailable` on failed probe, & `models[]`. Rewritten every 1 min; limits queried every 3-6 min (`checkedAt`: query time; figures trailed direct read by 2 pts). T3 Code gets them from Claude Code (`get_usage`).
  - `~/.t3/caches/antigravity.json`: `usageLimits.windows` (`gemini-5h`, `gemini-weekly`; `3p-*` ignored as 3rd-party buckets) & `models[]`.
  - `~/.t3/caches/codex.json`: `usageLimits.windows` (`primary`/`session` 5h, `secondary`/`weekly` 7d) & `models[]` (`gpt-6.3-astra` flagship resolution).
  - All three caches are unsigned, read via `readOwnFile` (plain file, `O_NOFOLLOW`, owner uid, sole group), validated on every field, & NEVER written into signed cache files. Usage figures require `<1h` freshness; `claudeAgent.json` figures are used ONLY when no signed reading `<1h` old exists & none can be read — advice can trail T3 Code by 50 min (Fable 90% signed vs 97% there), kept because signing answers a security finding. Newest-sibling family labels are derived strictly from regex-validated slugs (NEVER raw JSON `name` strings).
- **Banked resets:** T3 Code's list, read while file shows it, never saved: [model-budget-resets](model-budget-resets.md).
- **In-place cross-provider handoff on stopped/`! Limited` threads (proved 17 Dec 2026):** once a turn ends (`status: "failed"`, `failure.class: "usage_limit"`, no active turn), `t3 thread configure --provider <id> --model <slug> --option <k>=<v> <threadId>` + `t3 thread send <threadId> <msg>` switches provider in-place, preserves worktree/branch/claims, & triggers T3's native `provider_handoff` (`full_thread_summary`). Automated by `scripts/limited-failover/limited-failover.mjs` (0 AI quota; reads `statev2.sqlite` read-only + cached `model-budget.mjs`; Codex -> Gemini high 1st else Claude high; Gemini -> Codex else Claude; Claude -> peer on non-Claude-only `TOKYO-BEANS/*`; runs `codex-start-check.mjs` before non-Claude switches; never switches outside/untrusted/Stack-Atlas/security-audit/`texts/` threads to peers or `--no-codex`/vetting to Codex; anti-loop: per-run ledger, excluded limited providers until `resetAt`, max 2 failovers/4h/thread, TOCTOU re-check; logs 1-step undo to `~/.local/share/claude-cookbook/limited-failover/log.jsonl`).
- **Self-switching same-provider thread:** `t3_thread_configure` then `t3_thread_send` w/ `queue` -> queued turn ran on Opus 5.5 unattended.

## Dead ends

- **Claude Code `fallbackModel`:** overload & unavailable models ONLY. Rate-limit or usage-limit errors NEVER switch.
- **Redeeming reset from session:** no Claude Code cmd does it (help says button is not in Claude Code). T3 Code's "Use reset" posts to undocumented org endpoint; scripting it = unofficial write to owner's account -> owner's decision, not built.
- **Status line `rate_limits`:** has week & session window, NOT Fable limit.
- **More frequent reads / retries:** each succeeding read costs T3 Code its next 2.
- **Lock around read:** crash takeover wasn't race-free. Failed read now writes only its own mark file (cannot replace a reading).
- **Cross-provider `t3_thread_configure` during active turn** (checked 2 Dec 2026): unlike Fable -> Opus inside `claudeAgent`, changing `provider` / `instanceId` (e.g. `antigravity` -> `claudeAgent`) mid-turn fails w/ `invalid_request` (`"Thread <id> has an active turn. Wait for it to finish, then retry the provider selection change."`). Use `t3_thread_launch` + `settle` for automatic provider takeover (`codex-start-gate` allows `antigravity` `gemini-*` & `codex` `gpt-*-astra` `t3_thread_launch` on this exact checked `TOKYO-BEANS/*` checkout), or `delegate_task` in shared checkout for bounded mid-thread work ([gemini-teaming](gemini-teaming.md)).

## Several subscriptions through one hub: always on

CLIProxyAPI, always on since 20 Nov 2026, w/ T3 instances "Claude (pool)" & "Codex (pool)": [subscription-proxy](subscription-proxy.md). T3's hub limit view is not set up (reason on its setup page). With accounts signed in, budget rules stay.
