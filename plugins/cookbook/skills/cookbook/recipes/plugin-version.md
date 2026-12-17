# The plugin's version is its commit

Until 16 November 2026, Cookbook PRs bumped `version` in `plugin.json`, causing conflicts or silent skipped updates when 2 changes chose same number (why: Claude Code keeps installed copy while `version` stays equal).

- **No `version` field:** `plugins/cookbook/.claude-plugin/plugin.json` & `.claude-plugin/marketplace.json` entry carry NO `version`. `npm test` fails if added (`versionErrors` in `scripts/check.mjs`).
- **Claude Code behavior** ("Versions and updates" docs; measured w/ 2.1.325): installs by commit. `~/.claude/plugins/installed_plugins.json` stores 12-char commit as `version`, full SHA as `gitCommitSha`, and cache dir uses those 12 chars. Uses repo HEAD, NOT newest commit under `plugins/cookbook` -> every landing updates (even w/o plugin edits).
- **After Spine landing (public `claude-cookbook` USD 0 GitHub Free marketplace glue):**
  1. `spine bridge submit --wait --sync-mirror --mirror-remote origin --mirror-branch spine-mirror/main` pushes landed commit to `origin/spine-mirror/main` (NEVER push to GitHub `main`).
  2. Fast-forward the local marketplace clone from `origin/spine-mirror/main`: `git -C ~/.claude/plugins/marketplaces/claude-cookbook fetch origin spine-mirror/main && git -C ~/.claude/plugins/marketplaces/claude-cookbook merge --ff-only origin/spine-mirror/main` (NEVER run `claude plugin marketplace update claude-cookbook` while GitHub `origin/main` stays frozen behind `origin/spine-mirror/main`, why: it resets the clone back to stale `origin/main`).
  3. Refresh Claude's installed cache: `claude plugin update cookbook@claude-cookbook` (running sessions keep loaded copy until `/reload-plugins` or restart).
- **Steps 2-3 automated (17 Dec 2026):** `node <cookbook>/scripts/freshness-setup.mjs sync` does both; the [freshness](freshness.md) gate starts it in background (<=1x/5 min/PC) when any chat's hook sees an old clone or loaded copy, and names the pages changed since the loaded commit (why: 17 Dec 2026 a chat ran a copy 2 landings old because the steps waited for someone to remember).
- **Names:** Change titles & handoff headings carry NO version number. Name changes by Spine Change ID; PC copy by 12-char commit (`git log`).
- **Daily update check:** compares `TOKYO-BEANS/claude-cookbook` `spine-mirror/main` HEAD (fallback `main`) vs registry commit (equal = current, unequal = behind); same for any versionless marketplace plugin (`lib/feeds.mjs`, `lib/compare.mjs` in `stack-updates`).
- **Codex / Gemini start check:** compares commit of marketplace clone Codex & Gemini read vs `spine-mirror/main` HEAD (`scripts/codex-start-check.mjs`).
- **Not chosen:** merge-time version bump (why: needs a workflow pushing past checks, and Claude Code already versions every landing by commit).
