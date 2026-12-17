# Multi-agent workflows (`sa-*`)

Claude Code Workflow tool (`~/.claude/workflows/`). Ultracode structure, proportionate execution: 1 implementer + 1 reviewer/task, real evidence (tests, Spine CI, Atlas Guard, local `graphifyy`) over extra opinions, agent budget (exceeding needs stated reason: `budget` + `budgetReason`). (`sa-onboard` & `sa-triage` retired under owner Stop #1, 17 Dec 2026: new repos onboard directly onto Spine at USD 0 and alerts run on Spine Atlas Guard & Dep Watch.)

Active workflows in `~/.claude/workflows/` (budget):
- `sa-review` (3): commit range/Change; evidence first -> 1 reviewer
- `sa-release` (1): post-land / post-deploy release check via Release Maintenance after Spine `bridge submit --wait` + `spine-mirror/main`
- `sa-research` (4): public question with cited sources
- `sa-build` (11): written plan, task by task -> green Spine Change
- `sa-debug` (4): reproducible bug; failing test first -> fix & review

- Findings without failing test, Spine CI run, Atlas Guard alert, Dep Watch finding, `graphifyy` result, or line of code NEVER block.
- `merge: true` when [ci-releases.md](ci-releases.md) landing condition holds & no stop applies. Still stops & asks for: paid service, first publication, message to others, access change, uninstall, major-version update, deleting unrecoverable data, dismissing/accepting/suppressing security finding, by-hand edit to `.spine/**`, `.depot/**`, or `.github/workflows/**` (except strictly CI-tightening Changes), loosening these stops, weakening check/ruleset/CI job, or customer-visible live-site change (Wix, Shopify, or any other host) that has not passed its visual check or whose check + owner's yes are not yet recorded in project `CLAUDE.md` ([visual-check.md](visual-check.md)).
- `sa-review` & `sa-build` reviewer steps read text others wrote -> run without shell on `cookbook:reader` ([dispatch](dispatch.md)). Prior step runs reviewer's needed shell work (3 agents/task in `sa-build` -> budget 11).
