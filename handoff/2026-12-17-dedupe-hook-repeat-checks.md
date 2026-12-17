# 17 December 2026: hooks stop repeating board looks, steering-card builds and mirror fetches

Owner's words, 17 December 2026, Inbox chat "OSV and Trivy scanner use" (`c5a7c53d-74c4-4332-b3a0-8929d2b3224c`), about automation doing the same work twice:

> waste time? runs more than it needs o? thats a huge issue?
>
> but this is one case? are there more similar?

The Spine chat "Spine: find and remove all duplicate work in our automation" (`mcp:launch:904337da…`) measured every case (TOKYO-BEANS/spine `handoff/2026-12-17-duplicate-work-audit.md`). Items #5 to #7 belong to the Cookbook, and this chat (`mcp:launch:dea6f7ce18065e664f598df1187eceaf43e545afd4abfec7182848e513c011ed`, "Cookbook: hooks stop repeating board looks, fetches and ste…") did them. Outcome: each check runs once for each input that hasn't changed, and every safety check stays exactly as strict.

**What changed.**
- #5, one board look per session. `board.mjs look` and `board.mjs claim` now write one "looked at" time per Claude Code session (`skills/cookbook/scripts/lib/look-stamp.mjs`, file `owner-answers/sessions/<hash>.look.json`). `claim` also records which repository it claimed in. Each owner-answers gate takes that stamp only inside its own window. The first-message note and the question stop accept a look up to 4 h old. The edit stop accepts only a `claim` in that same repository, up to 4 h old, because a look on its own skips the claim that step 4 of that stop asks for. The launch stop accepts a look up to 10 min old, unchanged. Follow-up Change, after the AI review of the first one (rev_64f8b24b3ee1, rev_8b21ee7ff511): the edit and launch stops also ask for step 1, a `t3_thread_list` across every project and only open chats. So they now pass only when that step was taken too. A PostToolUse note of such a call (`threadListAt`, only with `allProjects: true` and `settled: false`) proves it, inside the same window (edit stop 4 h, launch stop 10 min). On the default branch the edit stop still stops, to say that. `board.mjs done` now takes the repository's claim time out of the stamp (rev_bc184168b23c), so a later edit there asks again. The laptop-load note on a launch is not affected. Fails closed: no stamp, a stale one, a future-dated one, one that can't be read, or a board that could not be reached (no stamp is written then) means the gate asks as before. The stamp needs `CLAUDE_CODE_SESSION_ID`, which only Claude Code sets. In Codex and Gemini nothing changes. `recipes/board.md` says this.
- #6, the steering card is built only when it will be shown. `guidance-lib.mjs` `sessionCard` now first works out who the session is (the T3 model record, read as before, because a model switch partway through the thread must still show the card). It then compares a mark against the stored one. The mark covers who the session is, the install root, and the size, time and inode of laws.json and of every profile. If the mark matches and the card is under 4 h old, it returns before reading laws.json or any profile and before rendering anything. The shown text is unchanged (test). If a build finds the same card as before (an old state with no mark, or a file whose time changed but whose content didn't), it returns `{ text: "", state }`, so the mark is saved and the next start skips the build. `freshness-gate.mjs` already writes the state for any non-null result.
- #7, one mirror fetch per catch-up. This lands in a second Change, after the freshness chat's Change (`t3/freshness-commit-review`) lands. `freshness.mjs` `check` passes `refsFresh` to recent-state only when `measure()` fetched just now or its own fetch is still inside `FETCH_TTL_MS` (2 min), i.e. not `stale`. In that case recent-state skips fetching the branch tips again. It still reads files online. This deliberately does not use `--no-fetch`: on the blobless mirror, `--no-fetch` also turns off fetching each new file on its first read, so the report would print "COULD NOT READ" for a newly landed handoff. If the check's fetch failed, recent-state fetches for itself as before, and the report still says "not fetched".

**Verification.**
- New tests: `scripts/look-stamp.test.mjs` (for each gate, a fresh stamp passes and a missing, stale or future-dated one stops; the edit stop needs a claim in its own repository and a thread list; the launch stop needs a look and a thread list; `done` takes the claim away; end to end through `board.run` and the hooks' own store; an unreachable board writes no stamp), and `scripts/card-build-once.test.mjs` (a counter on the build shows 1 build for 51 prompts inside 4 h; a shown card is byte-identical to the old build; a change of model or effort, a changed profile, and the 4 h refresh each build again). #7's own test, `scripts/fetch-once.test.mjs`, comes with #7's Change.
- Before and after, replaying one session against the old tree (`git archive` of 52badb6, measured with all three fixes in the working tree) and the new one. The session: first prompt, board look and claim, an edit, a question, a launch 20 min in, then 40 prompts 3 min apart with a catch-up each and a landing every 5th, plus 10 subagent starts.

| | before | after |
|---|---|---|
| board-look asks (note + stops) | 4 | 2: the first-message note before any look, and the launch stop 20 min later, outside its 10-min window |
| steering-card builds (51 starts) | 51 | 1 |
| mirror fetches (40 catch-ups) | 79 | 79 with #5 and #6 only; 39 measured with #7 in the working tree (confirmed in #7's Change) |

With #7, the audit's 210 catch-ups on 17 December would mean about 210 fewer fetches of the same mirror per day. The replay after the review fixes also takes the thread-list step, as a real session does, and gives the same 2 asks and 1 build.
- First Change `chg_a910f00fb63d`: Spine sandbox 1295 tests, 0 failed. It landed with 5 medium and 4 low AI-review findings, fixed or answered in the follow-up Change (its text names each rev_ id).

**Outstanding.**
- #7 lands in the second Change, after `t3/freshness-commit-review` lands. That Change merges `spine-mirror/main`, reruns the freshness and guidance tests, runs `hook-parity.mjs --update`, and reruns the replay to confirm the #7 number after the merge.
- Owner decision, 17 December 2026, this chat (`mcp:launch:dea6f7ce…`, "Cookbook: hooks stop repeating board looks, fetches and ste…"). The question as asked: "The check that runs before a chat starts a new chat now accepts a board look from the last 10 minutes, the same window it always had. A chat that looked at the board 20 minutes ago is still asked to look again. Should that check accept a look from the last 4 hours, like the check before a question to you?" The owner's answer: "Keep 10 minutes (Recommended)". So the launch stop keeps its 10-minute window.

**Dead ends.**
- `--no-fetch` for the catch-up, as the brief first proposed: rejected, because it makes the blobless mirror unable to read newly landed files (see #7).
- Running node tests locally: the sandbox-route hook sends them to Spine's sandbox. The replay harness above ran locally because it is a measurement, not a test suite.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-17-dedupe-hook-repeat-checks/` (`measure-dedupe.mjs`, the replay harness; `results.jsonl`, the before and after numbers). Run it with `node measure-dedupe.mjs <plugins/cookbook of a tree>`.
