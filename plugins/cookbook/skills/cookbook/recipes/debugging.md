# Debugging

- Reproduce first -> trace data flow (local `graphifyy --code-only` on `TOKYO-BEANS/*`) -> 1 hypothesis -> failing test -> fix.
- **2nd failed fix stops attempts.** Before a 3rd: 1 Codex consult on diagnosis ([codex-consult](codex-consult.md)) w/ what was tried, what each failure showed & question. Weigh answer -> rethink from scratch (simplest first). NEVER try a 3rd variant of same approach. Report in reply: what consult said, taken & declined.
- **CI-only or Linux-only failure:** reproduce in Spine's USD 0 local rootless sandbox before pushing again (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push <dir>`, omitting `-- <command>`; Depot `sandbox-run.mjs --timeout <seconds> --push . -- <failing command>` is warm backup only on real exit-75 `:ro` volume gaps, [sandboxes](sandboxes.md)).
