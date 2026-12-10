# Intake: no project or model to pick (10 December 2026)

## Owner decision (10 December 2026)

- **Source chat:** `791fb539-df8a-4308-9c1b-884040f10082` ("Claude Thread Model Selection"), on spine; the build ran in chat `mcp:fc44d96c-4090-41da-9dc9-13f7a2532153` ("Design and ship zero-friction Intake / Auto-Dispatcher").
- **Owner's own words (the idea):** "What if it dindt matter what model i choose in the begining because before it even start i had kinda project that auto started that thread for me just optimized, so perhaps re-written to be more ambigush and routed to the best fitted model and so on, much of what we have also worked on and found out about today? so basicly im not going to use that new thread, but then i dont know how we combat how to pick the rigth project?"
- **Owner's own words (the go-ahead, read in the source chat):** "i want that \"zero-friction Intake/Auto-Dispatcher next!\""
- **What it decides:** the owner drops a rough message, with or without screenshots, in one place and never picks a project or a model. The chat there finds the repository that owns the job, sharpens the message into a brief that keeps the owner's words, picks the model by fit (Opus 5.5 high, Fable 5.2 high or Gemini 4 Neon high, under the model budget's guardrails), starts the job's chat in the owning project and settles itself.
- **Owner answers in the build chat** (`mcp:fc44d96c-4090-41da-9dc9-13f7a2532153`, "Design and ship zero-friction Intake / Auto-Dispatcher", question dialog, 10 December 2026):
  - Asked: "May I add one line to your global rules file (~/.claude/CLAUDE.md) saying: drop any message in the Inbox project and it gets dispatched, and a chat started inside a project stays there unless the project or model is clearly wrong?" Owner chose: "Yes, add it (Recommended)". The other options were "Keep it in the Cookbook only" and "Not now".
  - Asked: "When a Claude Inbox chat sends a job to Gemini, it currently takes one extra short Opus step, because a safety check only lets Claude start Gemini on a chat's own checkout. Should that stay?" Owner chose: "Keep the extra step (Recommended)". The other options were "Loosen the check" and "Not now". So the Codex start gate stays as it is and the relay stays.

**What changed.**

- `plugins/cookbook/skills/cookbook/scripts/intake.mjs` (new): `plan` turns a judged fit and repository into the exact `t3_thread_launch` model and workspace (from `model-budget.mjs`, saved reading only), or, with `--here`, says whether a project chat stays, switches its model or hands over; `--claude-only` keeps a job Gemini must not run (a Claude-only tool, untrusted content, a fork or a dependency) on Claude or waiting; `attachments` lists a chat's own files shaped for the upload call; `lint` names what a brief lacks; `setup` marks a folder as the Inbox and writes its `CLAUDE.md`, `AGENTS.md` and `GEMINI.md`.
- `plugins/cookbook/hooks/intake.mjs`, `intake-lib.mjs` (new), `hooks.json`: at a chat's first message, a chat in an intake folder (the marked Inbox folder, or T3 Code's "No project" scratch space) is told to dispatch the job, and a T3 project chat the owner started is told the fast path once; before a chat in an intake folder starts the job's chat, a brief without its repository line, intake line, fit line, outcome or the owner's quoted words is denied.
- Recipes (new): `recipes/intake.md` (the dispatch, step by step, and the dry run), `recipes/intake-fast-path.md` (a chat the owner starts inside a project: stay unless project or model clearly misfits), `recipes/intake-setup.md` (the Inbox project per machine, what T3 Code gives natively, the gates intake works within, the eval). `SKILL.md`: the model row now also names intake.
- `scripts/intake.test.mjs` (new): 16 tests; the plan is walked over every fit, provider and budget state. `scripts/codex-start-check.test.mjs`: the test that pins the `PreToolUse` groups whole now pins four (the gate still first; the intake brief check last).
- On spine (not in the repository): T3 project "Inbox" (`/home/agent/work/inbox`, pinned, default Opus 5.5 high, id `mcp:29388c93-3704-41bb-a0eb-9cded9fce337`), made with `intake.mjs setup` and `t3_project_create` / `t3_project_update`.

**Verification.**

- Tests: see the pull request's Evidence for the Depot sandbox run of `npm test`.
- Independent semantic audit (`cookbook:reader` subagents that did not write the pages): the first pass found 0 high, 8 medium, 11 low; the second, on the fixed text, 0 high, 3 medium, 9 low (a "Not now" answer had no record, a dry run was not recognised under T3 Code's header line, and a job Gemini must not run could fail over to Gemini: hence `--claude-only`). Each was fixed in the pages or the script. The third pass, on those fixes, found 0 high, 2 medium, 4 low: a "Not now" record did not wait to see its entry land, and a wait with no reset time (Claude held for a banked reset) had the wrong next step. The fix moved that judgement out of the pages: every `wait` the script prints now carries `next` (a reset time: snooze and a one-time wake, no pin, no settle; held: the owner's redeem question; budget unknown: the job needs a Claude chat), a Claude-only job from an intake chat that is not Claude waits when the budget is unknown instead of launching with no model named, and `--claude-only` with `--repo` requires `--provider`. The fourth pass, by the same reader on that text, found 0 high, 0 medium, 3 low (wording); the three were fixed with the reader's own suggested words and were not read a fifth time.
- Live eval on spine, through the Inbox project, on Opus 5.5 high (10 cases in two rounds, dry runs of 29 to 68 seconds): round 1 found the right repository in 6 of 7 (the seventh belonged to an open chat, which the case had not foreseen) and rated one plain bug `hard`; after the recipe's fit rule was tightened, round 2 was right on repository and fit in 3 of 3.
- Live dispatch on spine: a message with a picture sent to the Inbox was dispatched in 54 seconds: picture uploaded and forwarded, job chat started in a fresh worktree of the owning project on Opus 5.5 high 47.5 seconds after the message, brief held every part with the message quoted word for word, the job chat read the picture's exact colour, both chats settled themselves.
- Release check: the release log named in the pull request.

**Outstanding.**

- The plugin hook is proven by tests and as a process, not yet in a live session: it runs once spine's plugin is at this pull request's merge commit. Until then the Inbox folder's instruction files carry the dispatch (that route is the one the live proof used). Owner: the chat that merges this. Clears when a fresh Inbox chat shows the hook's note.
- Laptop: the Inbox project exists on spine only. Owner: the chat that merges this (launch on the laptop's environment, `recipes/intake-setup.md`). Clears when the laptop's T3 Code lists a pinned Inbox.
- Global rules: `~/.claude/CLAUDE.md` still says only "Owner starts chats in any open project". The owner said yes (above) to one line naming the Inbox and the fast path. Not done in this pull request: the file and its mirror belong to `machine-setup`. Owner: a follow-up chat in `machine-setup`, started by the chat that merges this (backup with `agent-changes` first, then the line, the mirror `claude/CLAUDE.md`, the laptop sync). Clears when both machines' global rules file holds the line.
- A neon job from a Claude intake takes one extra short Opus turn (the relay), because the Codex start gate lets Claude start Gemini only on a chat's own checked checkout. Letting the gate allow a fresh `origin/main` worktree of a verified own project would remove the hop; that loosens a check, and the owner chose to keep the extra step (above). Closed: do not re-raise unless the hop proves costly in use.
- No eval case has produced a real question dialog yet (both "ambiguous" cases were settled by evidence); add one when a real prompt does.

**Dead ends.**

- A deterministic keyword matcher for the owning repository: not built. It would measure a proxy (it cannot read a screenshot or an open chat's subject), and the live eval shows the chat's own reading is right; the eval on the real path is the harness instead.
- `outputSchema` on the eval's `t3_thread_launch`: denied by the Codex start gate, which reads any launch key it does not know as a start that is not plainly Claude. The eval reads the dry run's JSON reply instead.
- Launching Gemini from a Claude intake straight into another project: denied by the same gate, by design. Hence the relay.
- T3 Code has no way to move a chat into another project (`t3_thread_transfer` forks with the same setup, `t3_worktree_handoff` stays in the project), so dispatch is launch and settle.
- First draft's "never re-dispatch a message another chat sent" also stopped the Inbox from dispatching a test message another chat sent; the rule now covers project chats only, and a chat in an intake folder dispatches whoever wrote to it.

**Evidence.**

- `~/.local/share/claude-cookbook/evidence/2026-12-10-intake-auto-dispatcher/eval-and-live-proof.md` on spine: every eval case with expected and got, seconds, the misses and what changed, the live dispatch with chat ids and times.
- Eval cases (private project names, so not in this repository): `~/.local/share/claude-cookbook/intake/eval.json` on spine.
- Release log: `~/.local/share/claude-cookbook/evidence/2026-12-10-intake-auto-dispatcher/release.log` on spine, written by the release check after the merge.
