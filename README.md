# claude-cookbook

Five skills for Claude Code. **cookbook**: which tool, skill or workflow to use for which task, how to use it without the usual mistakes, and `catalog.json`, the list of tools in the stack. **stack-updates**: the daily update check, which compares every tool in the catalog with its newest release and reports what changed, what is broken and which dates are close; it changes nothing. A Linux systemd user timer runs it each morning with no model session, and the plugin's hooks (13 registrations across `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, and `Stop`) handle update notices, model-budget advice, intake, parallel-chat coordination, sandbox routing, shell guards, and closing checks. **architecture-review**: a review of one whole repository's structure that names where to deepen and changes nothing (adapted from `mattpocock/skills`, MIT). **pr-text**: the text of a pull request in three parts: what changed, before-and-after output pasted from commands that ran, and how to roll back (adapted from the same source). **ux-critic**: a read-only advisory UX audit of rendered screens and flows across short phones, desktop, and locales (reachability under fixed chrome, copy/count vs rendered UI, empty/degraded/error-state recovery) that preserves each product's visual identity.

## Install in Claude Code

```
/plugin marketplace add TOKYO-BEANS/claude-cookbook@spine-mirror/main
/plugin install cookbook@claude-cookbook
```

Always add the marketplace at `@spine-mirror/main`, where landed changes go. Without that ref, Claude Code follows GitHub's frozen `main`. In `~/.claude/settings.json`, any `extraKnownMarketplaces["claude-cookbook"]` entry needs `"source": {"source": "github", "repo": "TOKYO-BEANS/claude-cookbook", "ref": "spine-mirror/main"}`. `freshness-setup.mjs sync` and `status` fail until the record names that repo and ref.

Installed at user scope, it is available in every project. Claude loads it at the start of non-trivial
tasks and whenever it picks a tool.

## Keep it current

`plugins/cookbook/catalog.json` is the list of tools in the stack. Change it together with the map in `plugins/cookbook/skills/cookbook/SKILL.md` and the tool's recipe page in `recipes/` beside it, in one Spine Change. `SKILL.md` holds only the map (every job, its one owner, one fallback) and the ground rules; each recipe is a page in `recipes/` that is read when its job comes up, and `options/` holds why each owner was chosen. A page must fit one `Read` (8,500 bytes as a result), and a recipe's further pages are named `<recipe>-<part>.md`. Run `npm test` (it runs `node scripts/check.mjs` — including `context-density-check.mjs` — `node scripts/agents.mjs` for the dispatch profiles in `plugins/cookbook/agents/`, and `node --test`; Spine CI runs it on every Change). The plugin has no version number: its commit is its version. After a Spine landing syncs `origin/spine-mirror/main`, fast-forward the local marketplace clone (`git -C ~/.claude/plugins/marketplaces/claude-cookbook fetch origin spine-mirror/main && git -C ~/.claude/plugins/marketplaces/claude-cookbook merge --ff-only origin/spine-mirror/main`) and run `claude plugin update cookbook@claude-cookbook`. Each tool lists its installed `parts`: how the installed version is read (`installed`) and where its releases appear (`feed`: `npm`, `github`, `marketplace`, `commit`, `changelog`, `gitForWindows`, `jevModels`, `nodeDist`, or `none` with a reason; see `scripts/check.mjs` for the fields). `scripts/measure/` measures a fixed set of tasks (`tasks.json`) on two versions of the setup, headless and read-only with a spend cap (`node scripts/measure/measure.mjs probe|run|report`); the first measurement is in `HANDOFF.md`. Commands and the changelog host allow list live in `plugins/cookbook/skills/stack-updates/scripts/lib/tables.mjs`, never in the catalog.

Nothing here is private: no keys, account ids, paths or project data. Personal and project rules stay in
your own `CLAUDE.md` or `AGENTS.md`.
