# Multi-agent workflows (`sa-*`)

Claude Code Workflow tool. Ultracode structure, proportionate execution: 1 implementer + 1 reviewer/task, real evidence (tests, CI, Semgrep, Graphify) over extra opinions, agent budget (exceeding needs stated reason: `budget` + `budgetReason`).

Workflows in `~/.claude/workflows/` (budget):
- `sa-review` (3): commit range/PR; evidence first -> 1 reviewer
- `sa-release` (1): post-merge/deploy, or merge PR when merge condition holds
- `sa-research` (4): public question with cited sources
- `sa-build` (11): written plan, task by task -> green PR
- `sa-debug` (4): reproducible bug; failing test first -> fix & review
- `sa-triage` (6): open CodeQL alerts & Semgrep Supply Chain findings -> 1 fix PR
- `sa-onboard` (2): bring repo onto shared standard

- Findings without failing test, CI run, CodeQL alert, Semgrep finding, Graphify result, or line of code NEVER block.
- `merge: true` when [ci-releases.md](ci-releases.md) merge condition holds & no stop applies. Still stops & asks for: paid service, first publication, message to others, access change, uninstall, major-version update, deleting unrecoverable data, dismissing/accepting/suppressing security finding, by-hand edit to `.depot/**` or `.github/workflows/**`, loosening these stops, weakening check/ruleset/CI job, or customer-visible live-site change (Wix, Shopify, or any other host) that has not passed its visual check or whose check + owner's yes are not yet recorded in project `CLAUDE.md` ([visual-check.md](visual-check.md)).
- `sa-review`, `sa-build`, `sa-triage` reviewer steps read text others wrote -> run without shell on `cookbook:reader` (`sa-triage` triager on `cookbook:reader-graph`); `sa-review`/`sa-triage` since Stack-Atlas #188, `sa-build` since Stack-Atlas #190 ([dispatch](dispatch.md)). Prior step runs reviewer's needed shell work (3 agents/task in `sa-build` -> budget 11).
- Record completed runs per Stack-Atlas `workflows/README.md` "After a run".
