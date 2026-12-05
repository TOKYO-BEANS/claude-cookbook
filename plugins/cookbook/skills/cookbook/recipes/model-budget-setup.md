# The model budget: T3 Code settings, proofs, dead ends

Part of [model-budget](model-budget.md). Checked 16 Nov 2026.

## T3 Code's own settings

`~/.t3/userdata/settings.json` (Settings -> Threads), set 16 Nov 2026; standing rule (5 Dec 2026): ONLY Gemini 4 Neon (`thought_level: "high"`), Claude Opus 5.5 (`effort: high`), or Claude Fable 5.2 (`effort: high`) across all threads, project defaults, scheduled tasks, delegations, subagents, & workflows — NEVER Sonnet, Haiku, or below-high effort:
- `defaultModelSelection`: Fable 5.2, effort high (new threads start here).
- `fallbackModelSelection`: Opus 5.5, effort high (new threads start here while a default-model limit reads 100%; acts ONLY at 100% & ONLY for new threads).
- `autoResumeLimitedThreads`: `true` (limit-stopped thread resumes at reset).

## Proved

- **Reading:** `GET https://api.anthropic.com/api/oauth/usage` w/ Claude Code's stored sign-in returns week (`weekly_all`), Fable limit (`weekly_scoped`, "Fable"), Fable's week share (`weekly_scoped_shares`), & reset time.
- **Rate limit:** succeeding read closes endpoint to this sign-in for ~2 min (429 at 103s, 200 at 119s). T3 Code polls every 1 min & takes every slot: half its own reads get 429; script gets through only just before T3 Code's next poll.
- **T3 Code's saved reading:** `~/.t3/caches/claudeAgent.json`, key `usageLimits`: `windows` (`seven_day`, `seven_day_fable`, `five_hour` when open), `unavailable` on failed probe. Rewritten every 1 min; limits queried every 3-6 min (`checkedAt`: query time; figures trailed direct read by 2 pts). T3 Code gets them from Claude Code (`get_usage`).
  - Unsigned: script uses its figures ONLY when no signed reading <1h old exists & none can be read. It checks every value & stores no figure.
  - Signed reading <1h old comes first, so advice can trail T3 Code by 50 min (Fable 90% signed vs 97% there) — kept because signing answers a security finding.
- **Banked resets:** T3 Code's list, read while file shows it, never saved: [model-budget-resets](model-budget-resets.md).
- **Self-switching thread:** `t3_thread_configure` then `t3_thread_send` w/ `queue` -> queued turn ran on Opus 5.5 unattended.

## Dead ends

- **Claude Code `fallbackModel`:** overload & unavailable models ONLY. Rate-limit or usage-limit errors NEVER switch.
- **Redeeming reset from session:** no Claude Code cmd does it (help says button is not in Claude Code). T3 Code's "Use reset" posts to undocumented org endpoint; scripting it = unofficial write to owner's account -> owner's decision, not built.
- **Status line `rate_limits`:** has week & session window, NOT Fable limit.
- **More frequent reads / retries:** each succeeding read costs T3 Code its next 2.
- **Lock around read:** crash takeover wasn't race-free. Failed read now writes only its own mark file (cannot replace a reading).
- **Cross-provider `t3_thread_configure` during active turn** (checked 2 Dec 2026): unlike Fable -> Opus inside `claudeAgent`, changing `provider` / `instanceId` (e.g. `antigravity` -> `claudeAgent`) mid-turn fails w/ `invalid_request` (`"Thread <id> has an active turn. Wait for it to finish, then retry the provider selection change."`). Use `delegate_task` in shared checkout for mid-thread cross-provider work, or switch once thread is idle ([gemini-teaming](gemini-teaming.md)).

## Several subscriptions through one hub: always on

CLIProxyAPI, always on since 20 Nov 2026, w/ T3 instances "Claude (pool)" & "Codex (pool)": [subscription-proxy](subscription-proxy.md). T3's hub limit view is not set up (reason on its setup page). With accounts signed in, budget rules stay.
