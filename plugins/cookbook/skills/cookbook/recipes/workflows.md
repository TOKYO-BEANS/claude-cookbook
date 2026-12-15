# Multi-agent workflows (`sa-*`)

Claude Code Workflow tool (**frozen during Spine-primary warm-backup window until 17 Dec 2026 Stop #1**; Stack Atlas daily sync paused). Ultracode structure, proportionate execution: 1 implementer + 1 reviewer/task, real evidence (tests, Spine CI, Atlas Guard, local `graphifyy`) over extra opinions, agent budget (exceeding needs stated reason: `budget` + `budgetReason`).

Workflows in `~/.claude/workflows/` (budget):
- `sa-review` (3): commit range/Change; evidence first -> 1 reviewer
- `sa-release` (1): post-deploy release check, or warm-backup GitHub PR merge when explicitly requested (primary `TOKYO-BEANS/*` landing uses Spine `bridge submit --wait` + `spine-mirror/main`)
- `sa-research` (4): public question with cited sources
- `sa-build` (11): written plan, task by task -> green Spine Change (GitHub PR warm backup only)
- `sa-debug` (4): reproducible bug; failing test first -> fix & review
- `sa-triage` (6): warm backup / frozen — legacy CodeQL & Semgrep findings; primary SAST & supply-chain alerts run on Spine Atlas Guard & Dep Watch
- `sa-onboard` (2): warm backup / frozen — legacy Stack Atlas onboarding; new `TOKYO-BEANS/*` repos onboard directly onto Spine at USD 0 ([ci-releases](ci-releases.md))

- Findings without failing test, CI run, Atlas Guard / CodeQL alert, Dep Watch / Semgrep finding, `graphifyy` result, or line of code NEVER block.
- `merge: true` when [ci-releases.md](ci-releases.md) merge condition holds & no stop applies. Still stops & asks for: paid service, first publication, message to others, access change, uninstall, major-version update, deleting unrecoverable data, dismissing/accepting/suppressing security finding, by-hand edit to `.spine/**`, `.depot/**`, or `.github/workflows/**`, loosening these stops, weakening check/ruleset/CI job, or customer-visible live-site change (Wix, Shopify, or any other host) that has not passed its visual check or whose check + owner's yes are not yet recorded in project `CLAUDE.md` ([visual-check.md](visual-check.md)).
- `sa-review`, `sa-build`, `sa-triage` reviewer steps read text others wrote -> run without shell on `cookbook:reader` (`sa-triage` triager on `cookbook:reader-graph`); `sa-review`/`sa-triage` since Stack-Atlas #188, `sa-build` since Stack-Atlas #190 ([dispatch](dispatch.md)). Prior step runs reviewer's needed shell work (3 agents/task in `sa-build` -> budget 11).
- Record completed runs per Stack-Atlas `workflows/README.md` "After a run".
