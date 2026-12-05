# Board: chats claim repo, areas and files across both machines

**What changed.** Owner outcome (5 December 2026): a "board room" where chats see who does what, why and when, so no double work (case: a Spine `gh` wrapper fix and the ❓ Org read token chat overlapped on one credstore and wrapper unseen). New `plugins/cookbook/skills/cookbook/scripts/board.mjs`: `claim` / `look` / `done`, one JSON claim per chat (repo, areas, files, what, why, ETA, waiting-on, machine, updated) in `claims/` on branch `chat-board` of private `TOKYO-BEANS/Stack-Atlas`, through `gh` (this repo is public; both machines reach GitHub; Stack-Atlas CI and rulesets cover `main` only, so the branch runs nothing). `look` marks OVERLAP by shared area tag (any repo, prefix match on `/` parts) or file (same repo), then SAME REPO; 12 h without update is STALE, 7 days is hidden and deleted by the next claim. The parallel-chats hook (`owner-answers-lib.mjs`) now adds the board's `look` to its edit and launch stops, and the edit stop asks for a `claim` before the first change and `done` at close; the hook still reads nothing chat-written (it prints only the plugin's fixed script path). New recipe `recipes/board.md`; `parallel-chats.md`, SKILL.md map row, hooks.json description and compression manifest updated; independent semantic audit (Opus, high) found 0 high, 3 medium, 5 low, all fixed.

**Verification.** `npm test` passed locally (885 pass, 0 fail) with the new `scripts/board.test.mjs` (8 tests) and extended `owner-answers.test.mjs`. Live smoke test on Spine against GitHub: branch created on first claim with no history, two claims marked each other OVERLAP by area `spine/gh-wrapper` across repos, `done` removed both; no CI ran in Stack-Atlas for the branch. Two-chat cross-machine proof: see Evidence.

**Outstanding.** Plugin update reaches each machine at its next plugin refresh; until then chats there get the old stop text.

**Dead ends.** None. Rejected stores: a file in this repo (public), issue comments (notify the owner), a secret gist (readable by URL), a new private repo (the Stack Atlas daily run would onboard it).

**Evidence.** To fill after the two-chat proof.
