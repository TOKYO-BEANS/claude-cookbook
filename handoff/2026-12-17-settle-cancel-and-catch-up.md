# 17 December 2026 — Settle cancelled by a late message; newest-first catch-up

Owner's words (Inbox chat "Wix MCP sign-in required", f14b7a64-0b87-429e-97f7-254940a76328, 17 Dec 2026):
"it is not settel? second time now in a short amount of time this has happened? Look into it, and fix it with a long term solution. And why was you so slow and needed so much steering to get all the newest things/data from what had been done while you where out of usage?"

**What changed.**
- Cause of the unsettled chat: the Inbox turn called `t3_thread_organize` settle, and then the owner sent a follow-up while the turn was still running. T3 keeps a thread active when a message arrives after the settle call. The chat answered the follow-up but did not settle again. Claude Code stores such a mid-turn message as a `queued_command` attachment, not as a user prompt. The owner-questions Stop hook ignored those attachments, so it counted the old settle and let the stop through.
- The Stop hook (`hooks/owner-questions-lib.mjs`) now reads queued messages. Task notifications are excluded. A settle followed by a message, with no later settle or `AskUserQuestion` and no `❓` mark, stops the turn once with this instruction: answer it, then settle again as the last tool call. This check needs no Jev call. Shared rule helpers: `queuedMessage`, `isSettleCall`, `settleOutcome`.
- The #385 detector in the weekly agent-log digest covered only Antigravity sessions. That is why it missed this chat. It now also lists Claude sessions under `## Settles cancelled by a later message (Claude)`, and it keeps mid-turn messages as the owner's words.
- Shared rule for Gemini and Codex (Claude hooks do not run there): item (d) in the provider checklist in `recipes/owner-questions.md` says a message after `settle` cancels it, so answer it and settle again. The hook's internals moved to `recipes/owner-questions-hook.md`, because the page passed its size limit.
- Slow catch-up, cause 1: context-mode 2.2.7 (installed 4 Dec 2026) hard-codes a 4,096-byte cut and no longer reads `CTX_REPLACE_TRIGGER_BYTES`. The `8600` in `~/.claude/settings.json` has had no effect since then. Decision: keep the plugin unpatched. There is no per-tool exemption, and patching cache files is overwritten on update and fails `SHA256SUMS`. Instead, work under the cut: always read with `offset`/`limit` (ranged reads are never cut), send big shell output to a file, and keep `t3_thread_read` and `t3_thread_list` calls small (`recipes/context-mode.md`).
- Slow catch-up, cause 2 (stale-first reading): new `scripts/recent-state.mjs` and `recipes/catch-up.md`. It prints, newest first: the handoff entries (and flags a stale `HANDOFF.md` top entry), the chats open or active on the project with their provider, the declared live probe (`Live probe: \`<command>\`` in CLAUDE.md; `--probe` runs it), and the commits on `origin/spine-mirror/main`. Spine commits have empty messages, so each one is named by its handoff file. With `--all --since <time>` it prints what every project and provider did while one provider was spent. Output stays at or under 3,800 B, and the full report is in `~/.local/share/claude-cookbook/recent/`. It is linked from the map, `intake.md`, `parallel-chats.md` and `model-budget.md`.
- Slow catch-up, cause 3 (gate retries): the Inbox hook note now names the catch-up command and the three launch checks in order: `board.mjs look`, `t3_thread_list` with unsettled threads only, and `intake.mjs lint`.
- Cause 4 (a wrong date fact): `catch-up.md` now says money and date facts in a handoff carry a source line.

**Verification.**
- Replay: `scripts/fixtures/owner-questions/settle-cancelled-replay.jsonl` is the real Inbox turn with all text stripped. The hook blocks it, a re-settle or dialog clears it, and task notifications, earlier messages and other threads' settles pass.
- A seeded fast-check property test checks the transcript reader against the settle rule for any order of events. There are also digest tests, recent-state unit tests (including a fast-check property and a fake-git `run()`), and an intake note test.
- A scan of this machine's transcripts from the last 10 days (181 files, 58 mid-turn prompts) found exactly 1 cancelled settle: this Inbox chat at transcript lines 787, 793 and 801. The "second time" the owner mentioned was not on this machine. It may be the laptop, or an earlier turn of this chat.
- A live `recent-state.mjs --repo <the Wix site repo>` run listed the 16–17 Dec `handoff/` files first and flagged the 18 Nov `HANDOFF.md` top entry as older. A live `--all --days 2` run finished in 1.6 s.
- An independent semantic audit (cookbook:reader) found 1 MEDIUM issue (a wrong case number) and 4 LOW issues. All were fixed before the manifest was updated.
- The full suite ran in the Spine sandbox. The release-maintenance log is written to `~/.local/share/claude-cookbook/evidence/2026-12-17-settle-catchup/release.md`.

**Outstanding.**
- machine-setup should drop the dead `CTX_REPLACE_TRIGGER_BYTES` line from `~/.claude/settings.json`. It is harmless, so this is low priority.
- Repos with a live site may add a `Live probe:` line to their CLAUDE.md. None declares one yet.
- Optional (owner yes needed): a line in global `~/.claude/CLAUDE.md` saying "a message after settle cancels it: answer it, then settle again as the last call". It is proposed in the job's reply, not applied.

**Dead ends.**
- An exemption for T3 tools inside context-mode does not exist in 2.2.7. Only `Read` with `offset`/`limit` is exempt.
- Commit trailers cannot show which model did the work. Spine lands every commit as author "Spine" with an empty message. Per-provider chat activity from the T3 database replaces it.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-17-settle-catchup/`: `inbox-settle-sequence.txt` (the Inbox chat's settle and message order), the recent-state report for the Wix site repo, `context-mode-2.2.7-cut.txt` (the plugin's hard-coded 4,096 cut, its "no longer read" message and its range-read exemption, with file hashes), and `sandbox-suite.txt` (the full suite run).
