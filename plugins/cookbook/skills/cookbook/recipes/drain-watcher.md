# Drain watcher: threads leave a spent model pool on their own

Owner 17 Dec 2026: "so i just had to manually again switch AI models in a lot of threads because it dindt do it in time before the models own usage was used up ... Fix this long term!" Goal: zero owner model switches. Systemd user timer on Spine, every 30 s, 0 AI quota: `~/.local/bin/limited-failover.mjs` -> `scripts/limited-failover/limited-failover.mjs` (reads T3 `statev2.sqlite` read-only + cached [model-budget](model-budget.md) readings).

- **Nearly spent:** Gemini/Codex 5h or weekly `>=95%` (`decision.gemini.near`/`codex.near`; `>=99%` = drained): no new work starts there (`byFit` routes away) & never a failover target. Claude week/session `>=95%` (`claudeNear`): watcher moves idle threads off Claude & never fails over into it; new Claude work still routes until `99%` & guardrails ([model-budget](model-budget.md)). Pool that failed a turn on a limit counts drained until its reset (30 min when none given).
- **Targets:** fit-based order of [model-budget](model-budget.md); room in every window; `TOKYO-BEANS/*` only for Gemini/Codex (`codex-start-check.mjs` first); Claude-only work stays Claude; `--no-codex`/vetting never to Codex; after a failed turn, never back to a provider the thread left `<4 h` ago; flagship high only. No pool w/ room -> thread waits, log says why (`no_eligible_target`).
- **Idle top-level thread on nearly spent/drained pool:** `t3 thread configure` in place before next turn (worktree, branch & history kept; T3 hands context over). Pinned/snoozed: reconfigure only, never messaged; snoozed past a known pool reset: left (Claude & `95-98%` pools have none: reconfigured).
- **Turn ended on the pool:** failed on limit, ended on quota notice (`⚠ Individual quota reached`), or ran empty (<=60 s, no reply: lost notice) -> switch + continuation message. Max 2 continuations/thread/4 h (configure-only moves not counted); then a failed turn waits (`max_failovers_reached`), a sweep move turns configure-only.
- **Mid-turn thread:** T3 refuses cross-provider switch during active turn; no headless interrupt -> logged `busy_on_drained`, moved within 30 s of turn end. Fix belongs in T3 Code (dead ends).
- **Log & undo:** `~/.local/share/claude-cookbook/limited-failover/log.jsonl` (`kind`: `configure`|`continue`, `undoCmd`). Dry-run: `limited-failover.mjs --dry-run --json` (`pools`, `actions`, `skipped`). Proofs: [model-budget-setup](model-budget-setup.md).
- **Replay:** `node scripts/limited-failover-replay.mjs [--impl <old copy>]` scores the 14 sanitized 17 Dec cases (`scripts/fixtures/limited-failover-2026-12-17-replay.json`): before 0 automatic; after 8 automatic, 6 mid-turn, 0 missed.

## Facts from the 17 Dec 2026 replay

- Gemini drain mid-turn often posts assistant `⚠ Individual quota reached` & keeps turn running (no `failed` run). Codex fails turn at once (`usageLimitExceeded`, "out of credits").
- Turn queued before a switch keeps old model & switches thread back when it starts (no command id); on drained Gemini it completes empty in <1 s, losing its notice.
- T3 can leave stale `queued` run behind newer ended one: watcher ignores busy runs w/ later ended run (else thread looks busy forever).
- Owner hand switch = `thread.provider-switched` w/ plain-UUID command id (`mcp:` prefix = agent/watcher). T3's own `limitRecovery` (`autoResumeLimitedThreads`) resumes on same provider at reset; `fallbackModelSelection` (Opus 5.5 high) is not applied automatically.

## Dead ends

- **Headless mid-turn switch (17 Dec 2026):** `t3 thread configure` on busy thread prints "has an active turn" (exit 0, no change); CLI has no interrupt; local MCP (`127.0.0.1:3773/mcp`) rejects `t3 auth session issue` bearer (`invalid_mcp_credential`; OAuth only). Interrupt then configure works (MCP `t3_thread_interrupt`, proved on throwaway thread). 2 routes failed -> stopped per owner rule; needs T3 Code: auto-apply `fallbackModelSelection` on limit, or CLI interrupt / busy switch.
