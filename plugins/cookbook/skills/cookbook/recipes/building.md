# Building a change (Superpowers)

- New behaviour starts w/ brainstorming (intent -> design Claude decides. Owner sets outcome and is NOT asked to approve spec, plan, or design). Run the 3-point Ambition Check first ([ambitious-execution](ambitious-execution.md): aim check, measure-first harness, Explore-then-Extract for 10x leaps). Multi-step work w/ independent parts or >1 session -> written plan, then subagent-driven-development or executing-plans (3rd bullet sizes the rest).
- Design/plan w/ costly-to-reverse choice (data model, migration, security-sensitive design, 2 real options) gets 1 Codex consult on that choice before build starts ([codex-consult](codex-consult.md)). Weigh answer, decide, state what was taken & declined. Routine changes get none.
- Size method to job: 1-agent, 1-session job from exact spec -> build directly, test-first (measured 23 November 2026: written plan + subagent/task cost 15x plain build for same result on 46 hidden cases; [skills compared](../options/skills-compared.md)).
- Anything people use (page, screen, form, tool defaults) follows [build principles](build-principles.md): hold change to every Check before done.
- Multi-stage architecture tracking, domain gotcha logs (`TRAPS.md`), & deterministic approved-copy gates use reusable [repo blueprints](repo-blueprints.md).
- Change behaviour test-first. Debug by reproducing & finding root cause before fixing.
- Verify w/ fresh evidence (tests, CI) before calling anything done.
