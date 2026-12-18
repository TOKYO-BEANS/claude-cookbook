# 17 December 2026: drain watcher moves threads off a spent model pool before their next turn

## For the owner, in one line

Automatic now: no new work starts on a model that is 95% used, and any thread that is paused between steps on a used-up model moves to one with room within 30 seconds (it also catches turns that ended or failed on the used-up model). Still not automatic: a thread that is mid-step when its model runs out moves only when that step ends, because T3 Code offers no outside way to stop and switch a running step. That part needs a change in T3 Code itself.

## Owner's words (chat `mcp:launch:6de365d4ab1d4b20399ce0bb075d3d210d0e3856afea3f892ca484fd13515979`, "Cookbook: switch models before usage runs out (no more manual switching)", dispatched from Inbox chat `7b4c058b-2fa8-4733-935c-f0e74a34badc`)

> so i just had to manually again switch AI models in a lot of threads because it dindt do it in time before the models own usage was used up, i am tired of doing what you told me was setup correctly?
>
> Fix this long term!

Second message, minutes later, with screenshots of the T3 usage page (Codex 5-hour 0% left, Gemini weekly 0% left, Claude weekly 61% left):

> now i switched back to a model that has no usage?

## Owner decision

- **Question (17 Dec 2026, this chat):** "Can the automatic model switcher get its own T3 Code key, limited to reading and steering threads, so it can stop a thread that is mid-task on a used-up model and restart it on one with room? Today it can only move threads that are paused between steps; 6 of the 11 threads you switched by hand today were mid-task."
- **Owner's answer:** "option 1 yes, but 30 days? what then do you, yourself re-gen a new one? i dont want to keep check of that?"
- **What happened:** The plan became a key the watcher makes itself for 5 minutes, uses once, and revokes, so nothing is stored or renewed. Tested: T3's thread-control door (MCP at `127.0.0.1:3773/mcp`) rejects such keys (`invalid_mcp_credential`); it only accepts an OAuth sign-in. The earlier route (the `t3` command switching a busy thread) also failed. Under the owner's rule (after 2 failed routes, stop and rethink) no third variant was built. No key exists and none was left behind (the probe key was revoked at once). The mid-step case is logged below as needing T3 Code.

## First action: threads moved off drained pools (19:36 UTC)

- MadMatch "Basis pantry & stock-up radar" (`mcp:launch:04f78429…`): Gemini Neon -> Opus 5.5 high, with a continuation message (it had lost a background-job notice on drained Gemini).
- machine-setup "Switch Claude to web billing by 31 Dec" (`mcp:84a0f60f…`, pinned, waits on the owner): Gemini Neon -> Opus 5.5 high, no message.
- Left on purpose: WeCare-Wix "Wix plan expiry" (snoozed until 8 Jan 2027, after Gemini's 20 Dec reset); the Gemini hook-proof task (child of the freshness-gate chat, Gemini-specific by design); Antigravity's own subagent rows.

## Root cause, per hand switch on 17 Dec

Source: T3 `statev2.sqlite` `orchestration_events` (`thread.provider-switched`; a plain-UUID command id is the owner's web UI, `mcp:` is an agent or the watcher), `orchestration_v2_projection_runs`, turn items, watcher `log.jsonl` and journal.

| Time (UTC) | Thread (sanitized case) | Why the watcher did not act |
|---|---|---|
| 08:45:42, 08:45:53, 08:47:46 | 3 Codex threads, out of credits (c01–c03) | Watcher not installed until 09:53. |
| 19:20:55 | Gemini thread, failed at 19:20:25 then a new turn started on drained Gemini (c04) | Watcher reads only the latest turn; it was running. Mid-turn. |
| 19:22:31 | Gemini thread, "⚠ Individual quota reached" posted at 19:20:41, turn kept running (c05) | Gemini's drain does not fail the turn; the watcher only reacted to failed turns. Mid-turn. |
| 19:24:28 | Thread the watcher itself moved Gemini -> Codex at 19:19; Codex ran out at 19:24 (c06) | Target pool had no headroom rule; then the owner beat the 1-minute timer (11 s). |
| 19:24:51 | New Codex thread launched into a drained pool (c07) | A stale `queued` turn that never ran made the thread look busy forever. |
| 19:25:36 | Gemini thread, quota notice at 19:25:19, turn running (c08) | Same as c05. Mid-turn. |
| 19:29:47, 19:29:59, 19:30:09 | 3 Gemini threads still working or waiting in a 12-minute timer on 99.9%-used Gemini (c09–c11) | No proactive rule; threads were mid-turn. |
| 19:31:23 | Basis thread put back on Gemini by T3 itself, no command (c12) | A turn queued at 19:06 kept its old model; when it started it switched the thread back, then ran empty. |
| 19:34:16 | Same thread: Claude's background-job notice ran on drained Gemini and did nothing (c13); owner: "now i switched back to a model that has no usage?" | Empty "completed" turn, no error for the watcher to see. |

Replay score (`node scripts/limited-failover-replay.mjs`, 14 sanitized cases incl. the pinned idle thread c14): **before 0 automatic, 14 missed; after 8 automatic, 6 mid-turn (reported, moved at turn end), 0 missed.**

## What changed

- `plugins/cookbook/skills/cookbook/scripts/limited-failover/core.mjs`: proactive drain sweep (`planDrainSweep`, `planTick`, `poolPressure`): idle top-level threads on a pool at `>=95%` (or one that failed a turn on a limit) switch in place before their next turn; turns that ended on a quota notice or ran empty get a continuation; pinned and snoozed threads are only reconfigured; targets must have room in every window (Gemini/Codex `near`, Claude `claudeNear`); limit failures anywhere in a thread's recent turns mark the pool; Gemini quota text detected; failure age 15 s -> 5 s.
- `plugins/cookbook/skills/cookbook/scripts/limited-failover/limited-failover.mjs`: reads latest-turn facts for threads on pressured pools, ignores stale queued turns behind newer ended ones, times empty turns from their start, adds Claude pressure, configure-only moves, `pools` in `--json`, `kind` in the log.
- `plugins/cookbook/skills/cookbook/scripts/limited-failover/limited-failover.timer`: every 30 s (was 1 min).
- `plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`: Gemini/Codex window `>=95%` = nearly spent (`near: true`, `available: false`), so `byFit`, Inbox launches and work-queue dispatches no longer start work on a pool about to run dry.
- New recipe `plugins/cookbook/skills/cookbook/recipes/drain-watcher.md`; `recipes/model-budget.md` links it.
- Tests: `scripts/limited-failover-replay.test.mjs` + harness `scripts/limited-failover-replay.mjs` + fixture `scripts/fixtures/limited-failover-2026-12-17-replay.json`; fast-check property 12 in `scripts/property-invariants.test.mjs` (never stuck idle on a pressured pool while a pool has room, never into a pressured pool, never below flagship-high, never out of scope, never messages pinned threads, never touches a running turn).

### Follow-up Change: AI review findings on `chg_6d5c26ff6c90` (7 medium, 4 low; all fixed)

- `rev_5dbaac2d296d`: only pool-wide evidence marks a pool spent (quota class, quota code, quota text); a bare `rate_limit_exceeded` throttle or T3's `limitRecovery` flag moves that thread alone (`poolWide` on the detection result).
- `rev_2685166c0847`: a completed turn that ended on a quota notice marks its pool spent for 30 minutes (`quotaNoticeLimits`), so the rest of that pool's idle threads move before the budget reading catches up; the reader now reads recent turns on every pool for this.
- `rev_738f17694bae`: a failed or blocked sweep move is recorded per thread; after 3 in the 4-hour window the thread is left alone (`sweep_backoff`), so no retry every 30 s.
- `rev_970979474d74`: when the switch took but the continuation send failed, the move is logged with its undo command and the send is retried on later ticks (up to 3 times, within 1 hour, only while nothing else ran on the thread), without a second switch.
- `rev_ab89eb7f3957`, `rev_02c7c0cdbbe9`, `rev_7412459d2232`: tests for the "has an active turn" refusal at exit 0, configure-only never sending, the 94/95/98% boundaries on both windows, expired windows and routing; property 12 now takes pool pressure from its generated inputs and also checks it against `tick.pools`.
- Low: full paths here (`rev_3aaf37733f37`); a pool first seen spent this tick waits one tick for its turn facts and repo origin (`newly_pressured`, `rev_2ee0cb3cd3cc`); a nearly spent Gemini/Codex window now reports its reset time (`rev_3daeef41fe59`); property 12 generates snoozed threads (`rev_3f2adc744fee`).

### Second follow-up Change: AI review findings on `chg_0aabae1dac04` (4 medium, 3 low; all fixed)

- `rev_fb54bd8500a5`: a pending continuation is dropped, never sent, when the owner pinned or snoozed the thread after the failed send.
- `rev_24730e85e4e7`: pool pressure is worked out before pending sends; a pending send whose new pool is now nearly spent is dropped and the sweep moves the thread instead.
- `rev_5b1919b80b16`: a pending thread's own failed quota run still marks its old pool spent (the reactive planner sees every thread; only its second switch is filtered out).
- `rev_1beccfd40bf7`, `rev_aa8a3d3c93e6`, `rev_d86e42145ac2`: tests for `readT3Snapshot` (recent quota notice on an unpressured pool read; older turns and first messages only on pressured pools), for a retried send failing again until it is dropped after 3 sends, and for "Claude spent, Gemini nearly spent" deciding `wait` with a time.
- `rev_26256e1f74f4`: this Verification section now records each Change's own sandbox run.

### Third follow-up Change: AI review findings on `chg_1f3a2794f741` (1 medium, 1 low; both fixed)

- `rev_b38c820ab80c`: a retried continuation whose new pool runs low is no longer thrown away: it is handed to the sweep, which moves the thread and sends the continuation on the pool with room; the retry is cleared only once that succeeds.
- `rev_abcd7c2a251f`: threads waiting on a retried send are left out of the reactive planner's actions before its per-tick cap (they still supply pool evidence), so they never take a cap slot from another failed thread.

### Fourth follow-up Change: the retry queue replaced by one stateless rule (findings on `chg_38f7b7645ab0`: 2 medium, 1 low)

Four review rounds in a row found new edge cases in the same place: the saved "pending send" retry queue added in the first follow-up (`rev_f1cf24ee2659`: a cap-downgraded move silently lost the continuation; `rev_1827d8e8ea56`: a thread with a stale retry entry lost its reactive failover). Under the owner rule (same fix looping: question the mechanism, not one more round) the queue is gone. In its place, each tick works out from T3's data and the per-turn record which continuation the watcher still owes: the watcher moved this thread for its last turn, that turn ended on a spent pool, the thread is idle on a pool with room, not pinned or snoozed, and no continuation for that turn went through (`planOwedSends`; at most 2 retries per turn, turns up to 30 minutes old). The sweep now also continues a thread whose last turn ended on a pool it already left, and the reactive planner leaves threads already moved off their failed provider to that rule. `rev_3c7ca8208e66`: each Verification line below names its own Change.

### Fifth follow-up Change: findings on `chg_d420ac106425` (5 medium, 2 low; all fixed)

The review tightened the new rule to "only turns the watcher itself owns": an owed send needs the thread still on the provider and model the watcher chose (`rev_912a4c476a47`, `rev_a37b17426f47`; owner re-moves are left alone, `owed_send_owner_moved`); the sweep continues a turn on another provider only when the watcher moved the thread off it for that turn within 30 minutes (`rev_ad7401cddbe9`); a successful owed send records a `continue` event so it counts toward the 2-per-4-hours window (`rev_672ef3f1ea86`). New end-to-end tests run through the real state file: a cap-downgraded move gets its owed send next tick (`rev_de49c71e742e`), and a state file saved by the previous watcher with a `pendingSend` entry gets its continuation exactly once (`rev_e344d3cb8586`). `rev_afedfc2d190d`: Change ID added below.


### Sixth follow-up Change: findings on `chg_a30faccaff1a` (1 medium, 2 low; all fixed)

The sweep continues a turn that ended on another provider only when the watcher's last move put the thread on the provider and model it is on now (`rev_89b3ed5765e6`, new test). The owner-moved skip is reported only for threads that actually owe a continuation (`rev_35b01694b7c3`). The fifth follow-up's test count wording was corrected (`rev_71260dc4654c`).

### Close-out Change: findings on `chg_3ba179035a61` (4 low; all fixed)

Two tests added: the sweep does not continue when the owner moved the thread to another provider (`rev_1eaff8173206`), and a normally ended turn is never reported as `owed_send_owner_moved` (`rev_9c08f2e03ffb`). Handoff Verification lines now name each Change, and the sixth follow-up has its own section (`rev_bb3731d1ff92`, `rev_f64a529807f2`).

### Test-tightening Change: findings on `chg_232ae9eaf3f8` (3 low; all fixed)

- `rev_8f59cc56c745`: the owner-moved-to-another-provider test now asserts the exact outcome: one `configure` move by the sweep off low Codex, with no continuation.
- `rev_153c6d3c40da`: the normally-ended-turn test now runs with Gemini (the turn's pool) spent, so it gets as far as the owed-send rule. It also has a contrast case: the same setup with a quota notice does report `owed_send_owner_moved`.
- `rev_421e1a3c7e49`: the stale Watch item under Outstanding is closed with what actually happened at the 23:11 UTC Codex reset.
- 18 Dec 2026, from close-out chat `mcp:launch:6de365d4…` ("Cookbook: switch models before usage runs out"): live proof after the close. At 04:07 UTC on 18 Dec, right after its turn ended, the watcher moved `mcp:0a7da64e…` from antigravity to Opus 5.5 high with no owner action (journal: `busy_on_drained` at 04:06, then `switched` at 04:07:08; `log.jsonl` has `kind: continue, source: sweep` at 04:07:05). The owner's "Not now" on a T3 mid-step feature request is already recorded under Outstanding.

## Verification

- Live dry-run against Spine's `statev2.sqlite` (19:57 UTC): 0 actions, 1 skip (`snoozed_past_reset`, the WeCare-Wix thread); pools: Gemini and Codex drained, Claude has room.
- Spine sandbox suite (`spine-sandbox.mjs --push .`): first run 1 fail (old test assumed the 15 s grace, now 5 s; test updated); rerun `# tests 1251 # pass 1249 # fail 0 # skipped 2`, `exit=0`.
- First follow-up `chg_0aabae1dac04` (landed, proof 571 pass): sandbox `# tests 1257 # pass 1255 # fail 0 # skipped 2`, exit 0; replay unchanged.
- Second follow-up `chg_1f3a2794f741`: sandbox `# tests 1276 # pass 1274 # fail 0 # skipped 2`, exit 0 (4 new watcher tests incl. a real SQLite `readT3Snapshot` read).
- Third follow-up `chg_38f7b7645ab0`: sandbox `# tests 1297 # pass 1295 # fail 0 # skipped 2`, exit 0 (2 new watcher tests: handed-over retry kept until the sweep's continuation succeeds; pending thread takes no cap slot).
- Fourth follow-up `chg_d420ac106425` (stateless owed-continuation rule, landed, proof 613 pass): sandbox `# tests 1302 # pass 1300 # fail 0 # skipped 2`, exit 0; first run failed 1 old test whose fixture left a switched thread on Codex while its new turn ran on Gemini (fixture fixed to the real shape); replay unchanged (8 automatic, 6 mid-turn, 0 missed).
- Fifth follow-up `chg_a30faccaff1a` (watcher-owned turns only, landed): sandbox `# tests 1307 # pass 1305 # fail 0 # skipped 2`, exit 0. Test changes: 3 new watcher tests and 1 existing test rewritten to run end to end (2 of these go through the saved state file); the suite total rose by 5 over the previous run.
- Sixth follow-up `chg_3ba179035a61` (landed): sandbox `# tests 1312 # pass 1310 # fail 0 # skipped 2`, exit 0.
- Close-out Change (this entry's last edit): adds the 2 tests asked for by `rev_1eaff8173206` and `rev_9c08f2e03ffb`; sandbox `# tests 1317 # pass 1315 # fail 0 # skipped 2`, exit 0.
- Test-tightening Change (findings on `chg_232ae9eaf3f8`): sandbox `# tests 1333 # pass 1331 # fail 0 # skipped 2`, exit 0. The suite total also includes tests from other Changes that landed since.
- Release check (`after-merge.sh claude-cookbook`, 17 Dec ~23:05 UTC): merge receipts for `59492e3` (fifth follow-up) and `fdc06fa` (sixth follow-up) **verified** and acknowledged by the Cloudflare verifier; required checks done (source spine); ruleset drift `none`. Deployed: Spine's Cookbook clone fast-forwarded to `fdc06fa` (`freshness-setup.mjs sync`), `limited-failover.timer` active every 30 s, service result `success`, live dry run `actions: 0` (one thread correctly skipped as `snoozed_past_reset`).
- Live proof, no owner action: 20:55:47 UTC the sweep moved `mcp:13c03edf…` ("Spine Cockpit /healthz" job) off spent Gemini to Opus 5.5 high; 20:56:17 the reactive planner sent its continuation; both log lines carry `undoCmd`. The other Gemini thread (`mcp:2bdb8846…`) was settled at 20:33, so it is correctly left.
- Replay: before (HEAD watcher) 0 automatic / 14 missed; after 8 automatic / 6 mid-turn / 0 missed. Property 12 (1500 runs) passes.
- Landed: Spine Change `chg_6d5c26ff6c90` (proof 563 pass), mirrored to `spine-mirror/main`; the Spine plugin checkout auto-updated to it. Timer copied to `~/.config/systemd/user/` (old copy backed up as `~/.local/share/claude-cookbook/limited-failover/limited-failover.timer.bak-20261217`), `daemon-reload`, restarted: fires every 30 s.
- Live dry-run after deploy (20:31 UTC): pools Gemini and Codex spent, Claude has room; 0 actions; skips `snoozed_past_reset` (WeCare-Wix) and `busy_on_drained` (one Gemini thread mid-turn, moves when its turn ends).
- Atlas Guard local analyzers on the changed code: 0 findings. Recipe audit by an independent reader: PASS after fixes (2 MEDIUM, 4 LOW fixed; 2 LOW from the fixes fixed).

## Outstanding

- **Mid-step switching needs T3 Code** (owner, no date): T3 should apply its own `fallbackModelSelection` when a turn hits a limit, or let the `t3` command interrupt or switch a busy thread. Clearing condition: such a T3 feature exists; then the watcher uses it. Sending T3 a feature request is a message to other people: owner's call.
  - Asked 18 Dec 2026 (this chat): "Should I send the T3 Code makers a feature request so a busy thread can switch models mid-step? Today the watcher moves it only after its current step ends: T3 refuses mid-step switches, and the key route you said yes to earlier turned out to be blocked by T3." Owner's answer: "Not now". No request sent; threads keep switching at the end of each step.
- **Watch item, closed 18 Dec 2026:** T3's `limitRecovery` on thread `mcp:44c2d699…` (MadMatch #2 "My stores") was armed to auto-resume at the Codex reset (23:11 UTC 17 Dec). Outcome: nothing happened at the reset. T3's state (`statev2.sqlite`) shows `limitRecovery.autoResume: false` with no resume or provider switch after 19:24 UTC 17 Dec. The thread stayed on Opus 5.5 high for all 24 runs after the move (runs 3–26). It settled at 22:59 UTC 17 Dec, and its only later run (00:42 UTC 18 Dec, a launch notice from another chat) also ran on Opus 5.5 high. The watcher log and journal since 23:00 UTC 17 Dec have no entry for it. No action needed.

## Dead ends

- `t3 thread configure` on a busy thread: prints "has an active turn. Wait for it to finish" and exits 0 without changing anything (the watcher now checks the text).
- `t3 auth session issue --scope orchestration:read --scope orchestration:operate` bearer against the local MCP: `401 invalid_mcp_credential` (OAuth-only resource). Probe session revoked.
- Interrupt then configure does work, but only through the MCP tools an agent inside T3 has (proved on a throwaway thread, since archived).

## Evidence

- `~/.local/share/claude-cookbook/evidence/2026-12-17-drain-watcher/switch-timeline-2026-12-17.txt`: every model change on 17 Dec from T3 events (time, thread suffix, from -> to, command or not).
- `…/replay-before.json` (HEAD watcher) and `…/replay-after.json` (this Change): replay scores per case.
- `…/live-dry-run-1957.json`: live dry-run against Spine's T3 state after the first action.
- Release check record: written by `release-maintenance` into the same folder after deploy.
