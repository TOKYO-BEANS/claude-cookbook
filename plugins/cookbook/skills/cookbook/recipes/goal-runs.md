# Long runs toward a check (`/goal`)

Program-decidable jobs run autonomously until check passes: Claude `/goal` loops turns; small model judges condition from transcript (`met`|`not yet`|`impossible`). Hill-climbing: closer to pass/fail test -> longer unattended run.

- **When:** tests pass, output matches ref, benchmark beats target, list/queue hits 0. NOT for taste-only jobs. NEVER past a stop: customer-facing change still NEEDS visual check & merge still NEEDS every PR check.
- **How:** T3 thread: `/goal <condition>`. Headless: `claude -p "/goal <condition>"` per [scripted-runs](scripted-runs.md) (`--model claude-opus-5-5` or `claude-fable-5-2`, `--effort high`, permission mode w/ `--allowedTools`, `--max-budget-usd`, `--no-session-persistence`) + `--output-format stream-json --verbose` (else long goal looks stuck). Historical smoke test (18 Nov 2026, Claude Code 2.1.327, `claude-haiku-5-5`, plan): set, judged met, ended in T3 & headless (since 5 Dec 2026, never use Haiku/Sonnet or below-high effort).
- **Hooks off -> no `/goal`:** Unavailable w/ hooks off (`disableAllHooks`, `allowManagedHooksOnly` in managed settings) or untrusted folder because `/goal` is a Stop hook. Fallback: fresh `claude -p` (same rules) each round w/ last check output in prompt until pass or round limit (`--no-session-persistence` leaves nothing for `--continue` to resume).
- **Condition (<=4,000 chars):** 1 end state + proving cmd that MUST print result (because evaluator runs nothing & reads only transcript); invariant `"no test, check, fixture or reference file edited"`; bound `"or stop after 30 turns"`. 2nd stage once correct: `"N times faster than <baseline>, with the same check green"`.
- **Judge vs program (screenshots/prose):** weaker -> pin ref, judge on another model ([visual-check](visual-check.md)); public run drifted brighter until author swapped ref image.
- **"Met" != done:** evaluator reads only Claude's own account. Done when result checks pass (tests, CI, review).
- **Usage:** plan ONLY, NEVER bought usage ([model-budget](model-budget.md)). Read budget line before long goal. Pauses at usage limit; cleared by err needing fix; stops after several turns w/o tool use.
- **Slowdowns:** ask at end what blocked/slowed run & what removes it -> handoff; recurring blocker becomes own job (like sign-in gap).
- **NEVER set `ANTHROPIC_DEFAULT_HAIKU_MODEL`** to change evaluator (because it changes every use of small model).

**Weighed (18 Nov 2026):** `/loop` (time interval, not condition); custom Stop hook (fallback for script-decided check); many Claude subscriptions flat out (public video, 28 Oct 2026 — plan limits `"assume ordinary, individual usage"`: [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance) & owner buys no usage).
