# One manifest entry refreshes with one flag (14 December 2026)

Weekly fixer run (owner yes 18 November 2026, chat "Improve AI Coding Workflow and Setup": one repeated workaround becomes a fix). Branch `weekly-fixer/2026-12-14`.

**Workaround it removes.** After any recipe or skill edit, `context-density-check.mjs --init-manifest` restamped `updated_at` (and `audited: true`) on every one of the ~137 entries in `plugins/cookbook/compression-manifest.json`. So each chat copied the manifest to scratch, ran `--init-manifest` on the copy, and copied only its own entry back by hand. Four chats did it in a week: fast-check (7 December, #340), decisions-in-repo (8 December), agent-log-antigravity (8 December, "reverted and updated only the 2 modified recipe entries"), #365 (10 December), and a memory note carried the steps to the next one.

**What changed.**
- `scripts/context-density-check.mjs`: new `--update-entry <path>` (repeatable, needs `--manifest`). It refreshes only the named entries and leaves every other entry byte-identical. A named path that is no longer on disk loses its entry. It refuses a path that is exempt, or that is neither scanned nor in the manifest (a typo or the wrong base). It cannot be combined with `--init-manifest`. Drift in files that were not named is still reported, so `--strict` still fails on it.
- `scripts/context-density-check.test.mjs`: three tests (partial refresh keeps the other entries and reports their drift; refusals; the CLI writes only the named entry).
- `recipes/context-compression.md` step 3: says to add `--update-entry <path>` per audited file, with the path base (`plugins/cookbook`) and an example; `--init-manifest` is only for rebuilding the whole manifest. Its own manifest entry was refreshed with the new flag after an independent audit by a non-author agent.

**Verification.**
- On a copy of the real manifest: `--update-entry skills/cookbook/recipes/building.md` changed exactly one line (that entry's `updated_at`); the unrelated edited recipe still showed `MODIFIED_OR_UPSTREAM_DRIFT`; `--update-entry recipes/nope.md` stopped with exit 1 and named the path.
- Full suite in a Depot sandbox (`sandbox-run.mjs ... npm ci --ignore-scripts && npm test`); result in the pull request.

**Outstanding.**
- None for this change. The Cookbook memory note `manifest-single-entry-refresh` is deleted after merge (this repository now records the step).

**Dead ends.**
- None.

**Evidence.**
- `~/.local/share/claude-cookbook/evidence/2026-12-14-weekly-fixer-update-entry/` on the laptop: `manifest-before.json`, `trial-copy.json`, `trial.txt` (the three runs above), `sandbox.log`.
- Release check: the `sa-release` run after merge.
