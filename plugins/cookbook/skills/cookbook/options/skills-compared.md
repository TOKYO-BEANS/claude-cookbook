# Options weighed: `mattpocock/skills` vs ours, measured

Owner requested (23 November 2026) testing all 27 skills vs equivalent local tools. Result: none replaces an owner. Added adapted `pr-text` & 4 lines to weekly lessons. [Unmatched skills, method, & limits](skills-compared-single.md).

**Measured** 23 November 2026 (upstream `abeeaf9`, Superpowers 7.0.2): 1 made-up task/job, fresh `Sonnet 5.5 medium` runs (his, ours, none). Cell = `score, USD list cost` (plus extra metric if row states it); `(n)` = runs/arm.

| Job & task | His | Ours | None |
|---|---|---|---|
| Debug: 16 hidden tests (2) | 16, 0.11 | 16, 0.10 | 16, 0.07 |
| Test-first: 32 hidden tests, 10 mutants (2) | `tdd` 32, 0.14; `implement` 32, 0.32 | 32, 0.16 | 32, 0.10 |
| Interview to spec: 10 hidden owner decisions, then questions asked (2) | `grilling` 10, 15; `grill-with-docs` 10, 11.5 | 10, 10.5 | 9.5, 8 |
| Build from spec: 46 hidden cases (2) | 46, 0.21 | 46, 1.85 | 46, 0.12 |
| Review: 8 seeded defects, then false alarms (2) | 8, 0.5, 0.15 | profile 8, 0.5, 0.11; Superpowers 8, 1.5, 0.25 | 7, 1.5, 0.12 |
| Research: 8 facts w/ primary source each (2) | 8, 0.21 | 8 | 8, 0.11 |
| Write skill -> Haiku follows: 8 rules (2 skills, 3 uses each) | 7.2 | 7.2 | 7.2 |
| Retrospective: 7 seeded problems (5) | 7.0, 0.20 | 6.0, 0.13 | 5.6, 0.12 |
| Handoff: 10 facts kept (5) | 9.6 | 9.0 | 10.0 |
| PR text: 8 reviewer facts, 2 tasks (5 & 4) | 7.8 & 6.3 | 8.0 & 6.3 | 5.4 & 5.0 |

**Findings:**
- **Coding (debug, test-first, build):** 0 arm failures. On `Haiku 5.5`, 1/19 runs dropped 1 case. Skills added cost, not result. Superpowers 1-subagent/task plan ran 10 subagents (~55 own tests), 15x plain build cost, 9 min vs <1 min. [building](../recipes/building.md) now sizes method to job.
- **Interviews:** Same decisions captured. `grilling` asks most; `tdd` asks owner to confirm test points (owner wants few questions).
- **Review:** `cookbook:review` profile matches his at lowest cost.
- **Retrospective:** His checklist finds what repeat-hunting misses (instruction no session follows, check nothing runs). 4 lines added to [learning-loop](../recipes/learning-loop.md) -> ours found 7/7 in 5 runs.
- **Handoff:** All 3 carry facts. Our miss = scorer wording (4/5 docs name rejected approach).
- **PR text (only win):** +1.3-2.6 of 8 facts (mostly rollback & new test names). `Opus 5.5 high` (3 runs): 8.0 vs 6.0 (task 1), 6.0-6.7 vs 5.7 (task 2). Ours is 1/3 his size & pasted real test output in 15/15 runs vs his 4/15. Added as `cookbook:pr-text` (`trial`).

**Not shown:** Long-run effect (author's stated purpose). [The interview, read against these numbers](skills-compared-interview.md).

Evidence: `~/.local/share/claude-cookbook/evidence/2026-11-23-skills-compare/` (harness, tasks, per-run stream/score/verdict, `interview/transcript.txt`).
