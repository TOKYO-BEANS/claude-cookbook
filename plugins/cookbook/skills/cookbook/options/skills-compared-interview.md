# Options weighed: the `mattpocock/skills` interview, read against the numbers

Page 3 of [skills compared](skills-compared.md). Author's 2-hr interview (NetworkChuck, pub 20 Nov 2026, `youtube.com/watch?v=mU8WKII1gpk`), read whole from captions 23 Nov 2026; `(N)` = minute.

**His claims:**
- Agents excel at single tasks (sergeant's battle) but fail long-view (general's war): trained/scored on single tasks -> long-view mistakes return months later (5-8); code degrades run by run unless kept in order.
- Skills make agents do that upkeep; a harness could do it w/o a person (73).
- Does not measure skills (too hard, too dear). Relies on user reports (81-83).

**Impact on our result:** no table number changes, no skill replaces an owner. 1-task runs match his critique: show 1-task gain, nothing about a repo a year on. Neither side has numbers for that.

| His long-run habit | Here |
| --- | --- |
| Review comment -> lint rule or test before rule to read (51, 85) | Same order: [learning-loop](../recipes/learning-loop.md) |
| PR names merge danger: door, blast radius (40) | `pr-text` |
| Small contexts: 1 session/ticket (25-28) | 1 job/chat (owner rule) |
| Types, tests, linters as agent feedback (48-50) | CI & CodeQL on every PR |
| Structure review finding shallow modules (56, 61) | [architecture-review](../recipes/architecture-review.md): 1st candidate built |
| Daily structure review opening PR, 1-in-5 sampled (62) | Not taken: ours triggers on code sign, 1 walk ~142,000 tokens, 1st repo has candidates waiting |
| Word list & decision records/repo (14-23) | Not taken: `domain-modeling` showed no 1-task gain & was not run longer. Handoff holds decisions |
| Medium effort except verification, web research, debugging (30-32, 47) | Not adopted: owner 5 Dec 2026 rule requires `high` effort only ([model-budget](../recipes/model-budget.md)) |

**Setting gap:** his = personal software, no security work, person reads one-way doors (47, 80). Ours = no person reads code -> upkeep is a tool's job and needs a trigger, making structure review's built result worth more than the table.

**To measure long run:** same files before/after a built candidate (tokens/PR, files review could not read, defects found later). Nobody is on it.

Evidence: `~/.local/share/claude-cookbook/evidence/2026-11-23-skills-compare/interview/` (captions, video details, `transcript.txt` w/ 1 mark/min).
