# 17 December 2026 — Isolate the Codex visual judge

## What changed

The regression test showed that the child received the caller's custom Codex
directory. The project document limit left global instructions in scope.
Each run now uses its temporary workspace as HOME and a private mode-0700
codex-home as CODEX_HOME. The runner links only regular auth.json and
.credentials.json files from the configured directory or the effective
home's .codex directory. It never opens the credentials. Missing files,
directories and redirected files are omitted. Existing cleanup removes the
temporary tree. Provider approvals, tool restrictions and verdict checks
are unchanged. The queue entry is complete in this Change.

## Verification

The new test was the only failure in the initial Spine sandbox run. It
inspects the environment at spawn, checks the exact directory contents
and link targets using unreadable synthetic files, then forces a spawn
failure to check cleanup and preservation of the source files. No live
model call or customer data is needed.

The corrected sandbox run passed 1,179 tests with four skips (two Node
version checks and two Gitleaks cases). Spine Change `chg_84cc05fe9bf1`
landed at `29f9628a2fb4299acc059d1255f0cce5d84f5606` with proof 262.
Atlas Guard reported zero errors and warnings. The mirror tree matched.
The review follow-up requires HOME to equal the run's root so an unset
HOME or a fallback to the host home fails the test.

## Outstanding

None for this slice.

## Dead ends

The first post-fix sandbox run stopped at the handoff format check.
Added the required headings before rerunning the full suite.
Two follow-up sandbox requests timed out in the runner queue before
starting (exit 75, 120 seconds each). Waited for runner capacity on Spine.

The standard plugin update selected backup main. Fast-forwarded the local
marketplace to the verified mirror, compared the plugin cache to that tree
and corrected the Cookbook registration to `29f9628a2fb4`. Claude's plugin
list confirmed that version enabled. The follow-up only changes tests and
this handoff.

## Evidence

The full Spine sandbox results, Change proof, mirror check and release
maintenance log are recorded under
`~/.local/share/claude-cookbook/evidence/2026-12-17-visual-judge-codex-isolated-home/`
in `regression.log`, `sandbox.log`, `proof.json`, `sync.json` and `release.log`.
The separate GitHub release profile tracks the backup main branch.
Receipt 2761 acknowledged an unknown result for that branch because
CodeQL and test evidence was stale or invalid and the scan unavailable.
The follow-up sandbox log is `review-sandbox.log` and its proof, sync and
release logs go in the `review/` subdirectory.
