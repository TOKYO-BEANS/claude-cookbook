# The plugin's version is its commit

Until 16 November 2026, Cookbook PRs bumped `version` in `plugin.json`, causing conflicts or silent skipped updates when 2 PRs chose same number (why: Claude Code keeps installed copy while `version` stays equal).

- **No `version` field:** `plugins/cookbook/.claude-plugin/plugin.json` & `.claude-plugin/marketplace.json` entry carry NO `version`. `npm test` fails if added (`versionErrors` in `scripts/check.mjs`). Older PRs drop it when merging `main`.
- **Claude Code behavior** ("Versions and updates" docs; measured w/ 2.1.325): installs by commit. `~/.claude/plugins/installed_plugins.json` stores 12-char commit as `version`, full SHA as `gitCommitSha`, and cache dir uses those 12 chars. Uses repo HEAD, NOT newest commit under `plugins/cookbook` -> every merge updates (even w/o plugin edits). Numbered copies switch to commit on next update.
- **After merge (this PC):** run `claude plugin update cookbook@claude-cookbook` (16 November 2026 auto-refreshed marketplace clone: `"updated from 0.40.0 to 9853430351c2"`). If it says `"already at the latest version"` though `main` moved (seen w/ manually registered marketplace), run `claude plugin marketplace update claude-cookbook` first. Running sessions keep loaded copy until `/reload-plugins` or restart.
- **Names:** PR titles & handoff headings carry NO version number. Name changes by PR number; PC copy by 12-char commit (`git log`).
- **Daily update check:** compares Cookbook `main` HEAD vs registry commit (equal = current, unequal = behind); same for any versionless marketplace plugin (`lib/feeds.mjs`, `lib/compare.mjs` in `stack-updates`).
- **Codex start check:** compares commit of marketplace clone Codex reads vs `main` HEAD from clone files (`scripts/codex-start-check.mjs`).
- **Not chosen:** merge-time version bump (why: needs a workflow pushing to `main` past required checks, and Claude Code already versions every merge by commit).
