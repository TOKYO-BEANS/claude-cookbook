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

## Outstanding

None for this slice.

## Dead ends

The first post-fix sandbox run stopped at the handoff format check.
Added the required headings before rerunning the full suite.

## Evidence

The full Spine sandbox results, Change proof, mirror check and release
maintenance log are recorded under
`~/.local/share/claude-cookbook/evidence/2026-12-17-visual-judge-codex-isolated-home/`
in `regression.log`, `sandbox.log`, `proof.json`, `sync.json` and `release.log`.
The separate GitHub release profile tracks the backup main branch.
