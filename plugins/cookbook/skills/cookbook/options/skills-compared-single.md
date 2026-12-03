# Options weighed: the `mattpocock/skills` with no match here

Page 2 of [skills compared](skills-compared.md). Each skill ran vs no-skill agent on 1 made-up task. Blind Opus 5.5 judge scored 6 owner-need criteria, never skill format.

| Skill & task | Skill | None | Runs | Verdict |
| --- | --- | --- | --- | --- |
| `prototype`: booking-rules try-out | 6.0 | 6.0 | 2 | no gain |
| `wizard`: guided script (2 dashboards, CI secrets) | 5.2 | 3.8 | 5 | better at job we lack: writes keys to `.env`, against key rule |
| `codebase-design`: pricing into 1 tested module | 5.5 | 5.0 | 2 | noise; words already in `architecture-review` |
| `domain-modeling`: word list & decisions | 6.0 | 5.5 | 2 | noise |
| `wayfinder`: long effort as decision issues | 4.6 | 3.8 | 5 | small gain for 4.8 owner questions; plans in issue tracker |
| `to-questionnaire`: questions for non-technical person | 3.6 | 4.4 | 5 | worse: asked owner what repo answers |
| `teach`: 1st lesson from learner's script | 5.4 | 4.8 | 5 | small gain at 2x cost; no job here asks for it |
| `wait-what`: re-explain update | 4.0 | 4.5 | 2 | no gain: plain words already the rule |
| `triage`: 6 issues in local files | 5.0 | 5.0 | 2 | no gain |
| `ask-matt`: which skills & order | | | 2 | names his flow right; useful only w/ his set |
| `setup-matt-pocock-skills` | | | 2 | wrote 5 files, 3 owner questions; only his tracker skills need it |

Own trial for `improve-codebase-architecture`: [architecture-review](../recipes/architecture-review.md). `grill-me` only calls `grilling`.

**How run:** `claude plugin eval` (Claude Code 2.1.329) compares plugin vs none only. Has no cmd grader, no token/time per run, no scripted user. Small harness ran each arm as fresh `claude -p` on plan token in empty cfg w/ only that arm's plugin folder. Every Bash cmd ran in bubblewrap w/o network or home dir (why: Claude Code's sandbox does not start on Ubuntu 26.04 because AppArmor refuses its nested user namespace). Sonnet stand-in answered as owner from fact sheet & counted questions; hidden tests ran post-run. 16 of 27 run only when typed (flag removed in test copy). Nothing of his installed. Total: 233 runs (172 Sonnet, 43 Haiku, 18 Opus), 133 judge calls, USD 34 list rates, all on plan.

**Limits:**
- Small made-up tasks: 1-context job shows method cost, not savings on jobs exceeding 1 context. Coding tasks hit ceiling on every model.
- 2 runs/arm on most rows -> gap < 1 point is noise.
- Judge flagged pasted test output as invented when differing from stored task output -> replaced w/ programmatic check against each run's tool results: no arm showed an output line it had not been given.
- 4 retrospective lines written after seeing what our method missed, tested on same 3 logs. Opus PR-task runs had Opus judge.
