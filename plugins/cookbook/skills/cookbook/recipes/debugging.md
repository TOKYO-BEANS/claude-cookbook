# Debugging

- Reproduce first -> trace data flow (Graphify) -> 1 hypothesis -> failing test -> fix.
- **2nd failed fix stops attempts.** Before a 3rd: 1 Codex consult on diagnosis ([codex-consult](codex-consult.md)) w/ what was tried, what each failure showed & question. Weigh answer -> rethink from scratch (simplest first). NEVER try a 3rd variant of same approach. Report in reply: what consult said, taken & declined.
- **CI-only or Linux-only failure:** reproduce in sandbox before pushing again w/ `sandbox-run.mjs`: `--timeout <seconds> --push . -- <failing command>` ([sandboxes](sandboxes.md)).
