# 16 December 2026: Auto-prune settled chat-board claims, action-first intake planning, and unattended morning stack-updates with locked-down Gemini failover

## Owner decisions recorded

1. **Unattended morning routine updates & locked-down Gemini release-note failover (16 December 2026, T3 thread `27d251b3-0770-4c7f-92ee-d25ae8b95bd5`, "Today’s next priorities"):**
   - **Question as asked:** "Should we update the daily Stack Updates rule (Stop #5) so the 06:00 check can automatically install vetted routine updates (older than 24 hours, minor/patch, zero new advisories) on its own — and use locked-down tool-free Gemini to read release notes when Claude's weekly quota is spent? Option 1 wins because routine tool updates stop piling up for you while major/breaking bumps, new advisories, and new tools still stop and ask you. Option 2 fixes the broken morning reports when Claude is at 100%, but still waits for you to tell an agent to install routine updates."
   - **Owner's verbatim answer:** `"(Recommended) Auto-run morning updates unattended with Gemini failover"`
2. **Action-first planning/status prompts (16 December 2026, same thread):**
   - **Owner's words:** `"so why dindt you start or at least ask me if you should start them? i feel like the things you mentioned is things that could run automaticly? long term fix for tihis?"`
3. **Retained disabled OpenSEO plugin until access ends (15 December 2026, linked-laptop thread `mcp:a1f4b288-5ca2-4162-96fb-3e85066cfaa4`, "Export OpenSEO reports before 11 Jan"):**
   - **Question as asked:** "The OpenSEO add-on for Claude is switched off but still installed on the laptop (version 1.0.29, plus its 'open-seo' source); on Spine I found no copy. Both sites' saved OpenSEO results are now exported. May I uninstall the add-on and its source everywhere it remains?"
   - **Owner's verbatim answer:** `"Keep it until 11 January"` (honored by keeping `openseo` / `openseo@openseo` disabled and adding them to `catalog.json` `ignored` rather than uninstalling).

## What changed

- **Auto-prune settled chat-board claims (`plugins/cookbook/skills/cookbook/scripts/board.mjs`, `scripts/board.test.mjs`, `recipes/board.md`):**
  - Added `board.mjs prune [--db <path>] [--settled <id1,id2>] [--dry-run]` plus `readSettledThreads(dbPath, threadIds)` using read-only `node:sqlite` (`orchestration_v2_projection_threads`).
  - Prunes expired (`>7d`) claims, same-machine claims whose local T3 thread is settled/archived/deleted (never assuming another machine's thread is settled from local SQLite, and respecting `settledOverride != 'unsettled'`), and caller-verified `--settled` cross-machine IDs. Leaves unparseable JSON files and active/unsettled threads untouched.
  - Updated live `Daily sidebar sweep` scheduled task (`scheduled-task:1b4b7051-80de-43a2-a8f2-cc5721ab6bbd`) to run `board.mjs prune` daily and verify remaining `STALE` cross-machine claims via `t3_thread_read` before pruning settled ones.
  - Pruned 7 verified-settled stale claims live on `chat-board`, keeping 1 pinned unsettled laptop claim (`mcp:1926477e-5613-4731-aec8-9ccb5c2bfb5d`) intact.
- **Locked-down tool-free Gemini 4 Neon High failover for `stack-updates` release-note reading (`plugins/cookbook/skills/stack-updates/scripts/lib/read.mjs`, `lib/inventory.mjs`, `lib/report.mjs`, `updates.mjs`, `scripts/stack-updates-read.test.mjs`):**
  - Added `assertGeminiSubscriptionSettings`, `readGeminiEnv`, `buildGeminiRequest`, `readGeminiStream`, and `shouldFailoverToGemini`.
  - When Claude Opus 5.5 High fails for quota/availability/exit reasons (never on security refusals or malformed answers), `readChange(..., { failover: true })` runs `agy --model gemini-4-neon --effort high --agent cookbook-no-tools --sandbox --settings <strict-deny> --input-format stream-json --output-format stream-json --disable-slash-commands` inside isolated temp dirs (cleaned up in `finally`), verifying subscription-only settings (no API keys, no Vertex/ADC, no G1 credits, no `always-proceed`), `permission_mode === "strict"`, zero tool invocations, and strict 3-field JSON output. `runs/<date>/texts/` remains strictly off-limits to all agent sessions.
  - Added `cwd` override to `defaultRun` in `lib/inventory.mjs` and Gemini failover reporting in `report.mjs`.
- **Unattended morning routine-update auto-dispatch (`plugins/cookbook/skills/stack-updates/scripts/daily.mjs`, `scripts/stack-updates-notice.test.mjs`, `recipes/update-check.md`, `recipes/update-check-routine.md`, `skills/stack-updates/SKILL.md`):**
  - Extended `daily.mjs` with `actionableItems` and `maybeAutoDispatch`: after a clean `exit 0` check, if `runs/<day>/result.json` has `apply.routine` updates or `broken` checks, launches at most one deduplicated (`auto-dispatch.json`) morning T3 thread via `intake.mjs plan --fit standard --no-codex` (Opus 5.5 High primary, Gemini 4 Neon High failover; never Codex; checks `codex-start-check.mjs` before non-Claude launch) to vet and install routine updates under all scanner/sandbox/24h-age/Stop #5 gates.
- **Action-first Inbox/planning rule (`recipes/intake.md`, `recipes/owner-questions.md`):**
  - Added standing rule: on planning/status prompts ("what to focus on today?", "what's next?"), immediately dispatch all zero-stop ready maintenance/triage jobs and open one `ask_question` picker for Stop-gated or optional product tracks — never settling passively with "reply to start" prose.
- **Catalog cleanup (`plugins/cookbook/catalog.json`):**
  - Changed `graphify` `parts[0].installed` from `{ "kind": "hosted", "server": "graphify" }` to `{ "kind": "hosted" }` so the intentionally removed warm-backup Graphify Pro MCP reports honestly as `Unchecked` rather than `Broken` prior to tomorrow's 17 December Stop #1 review.
  - Added `openseo` and `openseo@openseo` to `ignored` per the owner's 15 December 2026 decision to keep them disabled until 11 January 2027.
- **Compression manifest (`plugins/cookbook/compression-manifest.json`):**
  - Updated audited entries for all 6 modified Markdown files after independent Spec v2 semantic audit.

## Verification

- **Unit & Cookbook checks (local + Spine `$0` sandbox):**
  - `node --test scripts/board.test.mjs`: 14/14 pass (covers local SQLite settled/archived/unsettled-override, `--settled`, expired `>7d`, `--dry-run`, unreadable DB, and invalid args).
  - `node --test scripts/stack-updates-read.test.mjs scripts/stack-updates-run.test.mjs`: 91/91 pass (covers locked-down `agy` flags/env/settings preflight, strict stream verification, failover on quota/exit, refusal to fail over on security violations, temp-dir cleanup, and Gemini report cost line).
  - `node --test scripts/stack-updates-notice.test.mjs`: 18/18 pass (covers ask-only no-op, routine+broken auto-dispatch, same-day signature deduplication, `codex-start-check` refusal block, and intake `wait` deferral).
  - `node --test scripts/check.test.mjs scripts/stack-updates-connect.test.mjs scripts/stack-updates-inventory.test.mjs`: 115/115 pass.
  - Full suite in Spine `$0` local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`): `1,173 pass, 0 fail, 4 skipped` (`1,177` tests, `exit=0`, `44.5s`, `hardening=ok`); `node scripts/check.mjs --room` (`recipes/intake.md: 8488/8500`) and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` (`142 files, hard_errors=0, drift_or_new=0, needs_audit=0, bloat_warnings=0`) all pass.
- **Live checks:**
  - Verified all 8 existing `chat-board` claims against live T3 thread states across Spine and the linked laptop before pruning 7 settled claims and preserving 1 pinned unsettled laptop claim (`mcp:1926477e-5613-4731-aec8-9ccb5c2bfb5d`).
  - Live locked-down `agy` probe confirmed `permission_mode: "strict"`, `agent: "cookbook-no-tools"`, `model: "gemini-4-neon"`, and single-turn JSON output in ~10.5s.
  - Live `board.mjs prune --dry-run` verified against live `statev2.sqlite` (`No stale claims to prune.`).
  - Synced `~/.local/bin/stack-updates-daily.mjs` and installed Cookbook marketplace/plugin after Spine Change landing; release verification recorded via `release-maintenance`.

## Dead ends

- Initial `recipes/intake.md` draft exceeded the 8,500-byte Read limit by 146 bytes; tightened telegraphic phrasing while preserving every command, flag, exception, and rationale (final size <= 8,500 bytes).
- Initial `board.test.mjs` prune test posted the expired claim before active claims, so `claim`'s own `>7d` cleanup deleted it before `prune` ran; planted the expired claim directly in fixture storage to test `prune`'s expired path cleanly.

## Evidence

- Unit tests: `scripts/board.test.mjs`, `scripts/stack-updates-read.test.mjs`, `scripts/stack-updates-notice.test.mjs`.
- Mechanical checks: `node scripts/check.mjs --room`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, and Spine `$0` sandbox run (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`).
- Compression manifest: `plugins/cookbook/compression-manifest.json`.
- Spine Change + post-land `release-maintenance` record (recorded in `TOKYO-BEANS/release-verifier`).

## Outstanding

- Non-routine updates in today's `2026-12-16` report (`Shopify CLI` 5.2.1 -> 5.2.5 flagged breaking/deprecated/removed, `mise` 2026.12.4 -> 2026.12.9 flagged risky/non-routine, `uv` 0.13.13 -> 0.13.16 non-routine command) remain Stop #5 gated (`apply.routine` empty) and are presented to the owner via `ask_question` after landing. `Depot cli` remains skipped until tomorrow's 17 December Stop #1 review.
- `openseo` marketplace and `openseo@openseo` plugin remain disabled and ignored until 11 January 2027 per the owner's 15 December 2026 decision.
- Sibling `TOKYO-BEANS/machine-setup` thread updates global `CLAUDE.md` Stop #5 and syncs ThinkPad copies.
