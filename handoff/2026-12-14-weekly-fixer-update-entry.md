# One manifest entry refreshes with one flag (14 December 2026)

Weekly fixer run (owner yes 18 November 2026, chat "Improve AI Coding Workflow and Setup": one repeated workaround becomes a fix). Branch `weekly-fixer/2026-12-14`.

**Workaround it removes.** After any recipe or skill edit, `context-density-check.mjs --init-manifest` restamped `updated_at` (and `audited: true`) on every one of the ~137 entries in `plugins/cookbook/compression-manifest.json`. So each chat copied the manifest to scratch, ran `--init-manifest` on the copy, and copied only its own entry back by hand. Four chats did it in a week: fast-check (7 December, #340), decisions-in-repo (8 December), agent-log-antigravity (8 December, "reverted and updated only the 2 modified recipe entries"), #365 (10 December), and a memory note carried the steps to the next one.

**What changed.**
- `scripts/context-density-check.mjs`: two new flags, each repeatable and needing `--manifest`. `--update-entry <path>` refreshes the entry of a scanned file. `--drop-entry <path>` removes the entry of a file that is gone; it refuses when the file is still scanned or on disk under the base. Every other entry stays byte-identical. Both stop when a scanned file has no entry and is not named, because that means a new file was left out, or a wrong `--root`/`--base` makes every file look new. `--update-entry` refuses exempt and unscanned paths. Neither combines with `--init-manifest`. Drift in files that were not named is still reported, so `--strict` still fails on it.
- AI review of the second head (180b85d), low finding: a failed write or rename could leave `manifest.json.<pid>.tmp` behind and block the next run. The temp name now has a random suffix and is removed on failure (new assertion in the `writeManifestIfUnchanged` test).
- `scripts/context-density-check.test.mjs`: four tests (partial refresh keeps the other entries and reports their drift; refusals, including a wrong base and a file outside the scan; the CLI writes only the named entry and refuses a file outside the scan; `writeManifestIfUnchanged` refuses a manifest another run changed and leaves no temp file when the rename fails).
- `recipes/context-compression.md` step 3: says to add `--update-entry <path>` per audited file and `--drop-entry <path>` per deleted file, with the path base (`plugins/cookbook`) and an example. `--init-manifest` is only for rebuilding the whole manifest. Its own manifest entry was refreshed with the new flag after independent audits by non-author agents.
- AI review of the first head (8a87f69), low finding: a named path that was in the manifest but not scanned was dropped, even when the file still existed outside a narrower `--root`. Fixed by splitting off `--drop-entry`, with its on-disk refusal, and by adding the stray-file stop.

**Verification.**
- On a copy of the real manifest: `--update-entry skills/cookbook/recipes/building.md` changed exactly one line (that entry's `updated_at`); the unrelated edited recipe still showed `MODIFIED_OR_UPSTREAM_DRIFT`; `--update-entry recipes/nope.md` stopped with exit 1 and named the path.
- The reviewer's case (`--root plugins/cookbook/skills/cookbook/recipes` with a Cookbook-relative name): before the stray-file stop, `--drop-entry` exited 0 and dropped the entry on the trial copy (`trial-review-fix.txt`). With the stop, it exits 1 ("add-ons.md has no manifest entry: …") and the manifest copy is unchanged.
- Full suite in a Depot sandbox (`sandbox-run.mjs ... npm ci --ignore-scripts && npm test`); result in the pull request.

**Outstanding.**
- None for this change. The Cookbook memory note `manifest-single-entry-refresh` is deleted after merge (this repository now records the step).

**Dead ends.**
- The first try at the review fix refused only names that exist on disk outside the scan. A wrong `--root` with no `--base` resolves a name to a path that does not exist, so the entry was still dropped. Replaced by the split into two flags plus the stray-file stop.

**Evidence.**
- `~/.local/share/claude-cookbook/evidence/2026-12-14-weekly-fixer-update-entry/` on the laptop: `manifest-before.json`, `trial-copy.json`, `trial.txt` (the three runs above), `trial-review-fix.txt` and `trial-copy-2.json` (the review fix), `sandbox.log`, `sandbox-2.log` and `sandbox-3.log` (one per head).
- Release check: the `sa-release` run after merge.
