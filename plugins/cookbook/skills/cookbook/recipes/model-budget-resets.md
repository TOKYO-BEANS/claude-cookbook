# The model budget: where the banked resets come from

Part of [model-budget](model-budget.md). Measured 16 Nov 2026.

- **Endpoint filters by client:** script's own `api/oauth/usage` read returns `cedar_ember.eligible: false`, `ineligible_reason: "surface"`, no resets; `skip_spend=1` changes nothing (1 timed read, 200). T3 Code's read differs only in User-Agent `claude-cli/<version> (external, cli)` & receives them.
- **T3 Code's file:** `~/.t3/caches/claudeAgent.json` (`usageLimits.resetCredits`) holds list only in minutes T3 Code's own read succeeded (sometimes every other min, sometimes none for >=10 min). States: no key = "not read"; count `0` = "none"; list not fully understood (renamed label, entries not summing to count) = "not read".
- **Script behavior** (owner choices 16 Nov 2026: "Keep T3 Code's list" as source, then "Hold the advice" on GitHub security review of #80):
  - Adds list to a reading ONLY while T3 Code's file shows it & file's own timestamp is <1h old.
  - Saves list NOWHERE (because that file is unsigned, so nothing from it enters a file the script signs).
  - In other minutes resets = "not read": manual script run says so & gives no "Redeem" line.
- **Hook hold (keeps advice stable):** advice change while list is missing waits until list returns (<=1h max), then emits. Spent limit & session start are NEVER held back. Session file stores what was said & since when list is missing — NEVER the list.
- **Trade-offs & risk:**
  - Session starting w/o list hears advice w/o resets (Opus where banked Fable reset says Fable, no "Redeem" line), then updates once list appears.
  - While list is missing, figure-only changes also wait up to 1h.
  - At read time, T3 Code's file still selects among fixed lines: anyone able to write it as owner can make a session ask for a reset. Redeeming stays owner's click in T3 Code (which shows the real list).
- **After a reset is used:** next succeeding T3 Code read shows updated list (~1-2 min).

## Not chosen

- **Save list in script's signed file for 1h (0.38.0):** held advice, but gave unsigned file's data the standing of a signed file (security review finding).
- **List as-is w/ nothing held (0.35.4):** advice changed every minute.
- **Show list, never act on it:** no "Redeem" line, and Opus where banked Fable reset allows Fable.
- **Read as Claude Code (`claude-cli` User-Agent):** first-hand & signed, but identifies script as another client past an Anthropic gate, and script's read rarely succeeds while T3 Code runs.
- **Claude Code's saved reading (`cachedUsageUtilization` in `~/.claude.json`)** for figures/resets (weighed 16 Nov 2026): T3 Code fetches via Claude Code (`get_usage`), writing both files on success (refused read updates T3 Code's alone). Thus Claude Code's is never newer, lacks resets, and adds only Fable's week share (changes no advice).
