# Record which checker produced each report

## What changed

The scheduled audit found a follow-up in the release-binary handoff that had no queue entry. The checkout supplying the checker can advance during a run. The report omits the revision, so a later reader cannot establish which code ran. The new ready item `pin-checker-version-per-run` assigns the work to Claude.

## Verification

The previous queue had 16 completed items. The updated queue must preserve those entries and add exactly one ready item. The queue validator and status report check the new entry. The Change checks cover the full Cookbook suite.

## Outstanding

The implementation remains open. Use two local fixture revisions to demonstrate that all modules in a run come from the same commit, even if the checkout moves between imports. Verify the report names that commit and a subsequent run uses the newer one. A missing or inconsistent revision must prevent a passing verdict.

## Dead ends

Recording the checkout head only after the run would identify the newer revision even if the earlier one ran. This queue change leaves checker behavior unchanged.

## Evidence

See [the earlier review finding](2026-12-18-vet-evidence-lock-dir.md#outstanding) and [the work queue](../docs/work-queue.json). The release check for this Change writes to the release ledger.
