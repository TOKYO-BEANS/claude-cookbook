# 30 November 2026: the upload scan's tests run in the sandbox

**Why.** The weekly fixer's run (one repeated workaround becomes a fix). Two tests in
`scripts/sandbox-run.test.mjs` run the real Gitleaks against a copy: a key stops an upload, and
an allowed value passes only for its rule and exact text. They skipped wherever Gitleaks was
missing, and a Depot sandbox has none. So the tests of the check that guards every upload did
not run where the suite runs before a push; on 28 November (#303, which changed that check) the
agent fetched the release into the sandbox by hand, and a memory note told the next one to do
the same.

**What changed.**
- `scripts/gitleaks-for-tests.mjs` (new): Gitleaks on PATH is used as it is. Where there is
  none, release 8.30.1 (the laptop's version) is fetched, checked against its pinned SHA-256,
  unpacked into a new temp folder that goes first on PATH, and removed when the process ends.
  A failed download, wrong bytes or a binary that answers another version throws.
- `scripts/sandbox-run.test.mjs`: the two tests ask the helper. A fetch that failed makes them
  fail; they no longer skip in silence.
- In CI they still skip, now with the reason printed: `catalog.json` says Gitleaks is never
  part of CI, and this pull request does not change that rule.
- `catalog.json`: the Gitleaks updater names the second place its version is pinned.

**Verification.** Red: the new test file in a sandbox before the helper existed
(`ERR_MODULE_NOT_FOUND`, `red.txt`). Green: the whole suite in a Depot sandbox with no
Gitleaks installed (`green.txt`): both scan tests ran and passed, and the helper's seven
offline tests passed. `node scripts/check.mjs`.

**Outstanding.**
- The pin is a second copy of the laptop's Gitleaks version. Owner: Claude, at the next
  Gitleaks update (the catalog's updater line says so).
- The fixer's next two candidates: `merge-when-green.sh` checks by itself that its installed
  copy is current (the release-maintenance repository; today a by-hand step before each
  merge), and a shell-guard rule for `npx` of a tool that is not installed (it fetched a
  7-hour-old release on 27 November). Owner: Claude, the next weekly run.

**Dead ends.** Fetching in CI as well: it would make Gitleaks part of CI, which the catalog
rules out and the standard's audit reads as a retired scanner in use; cleared only by the
owner changing that line. A cache of the binary under `/tmp` or `node_modules`: a fixed path
another process could fill; a new folder per run costs one 8 MB download.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-11-30-scan-tests-in-the-sandbox/`
(`red.txt`, `green.txt`). The merge run writes `release-cookbook-merge.log` there. The memory
notes this run changed are copied before and after under
`~/.local/share/claude-cookbook/agent-changes/2026-11-30/weekly-fixer-0830/`.
