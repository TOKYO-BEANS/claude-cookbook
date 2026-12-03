# Compaction

One compactor (checked 19 November 2026 in `~/.claude/vendor/compaction/state/jev-compaction-decisions.jsonl`).

- **Jev compaction:** plugin `fast-jev-compaction-atlas` (`0.5.0`, local `claude-local` marketplace) loads in every session (incl. T3 Code, `claude -p`) and compacts at 60% context. Keeps conversation verbatim and drops old tool calls/results judged unneeded instead of summarizing. First Linux run: -59% (19 -> 9 msgs, 1 TypeSafe req).
- **Auto fallback:** built-in compactor runs automatically (no manual step) when Jev fails (`error`, incl. unreadable key), would remove <25% (`below-minimum`), or session is in a `privateRoots` dir (`private-root`).
- **TypeSafe payload & key:** sends user/assistant text + tool names/inputs (<=1,000 chars each); tool results go as 1-line note. Key `jev-compaction` is read from OS key store at call time ONLY by `with-key.mjs` in child process posting req — never held by session, file, or setting.
- **Scope & opt-out:** runs in every project (owner decision, 2 October 2026). Opt out via plugin `privateRoots` (`;`-separated dirs; matches when working dir OR main git repo checkout is inside one). NEVER revert to `0.3.0` (why: checked only current dir).
- **Updates:** pinned copy in `~/.claude/vendor/compaction/local-marketplace/fast-jev-compaction-atlas` w/ `PROVENANCE.json` (upstream commit, omitted upstream dev toolchain, local edits). Refresh ONLY after reading upstream diff: update copy -> re-apply listed edits -> run `claude plugin test` on dir -> update `PROVENANCE.json` -> run `claude plugin marketplace update claude-local` & `claude plugin update fast-jev-compaction-atlas@claude-local` -> record commit w/ `stack-updates` skill's `updates.mjs record jev/compaction <commit>`. Keep dir copy in `machine-setup` repo (why: Windows build was lost when omitted).
- **After compaction / resume:** run `ctx_resume` (context-mode) for last task, changed files & open errs before repeating work.
- **When compaction looks wrong:** read log first. `kind: "compact"` rows hold trigger (`precompute`, `auto`, `manual`), outcome (`jev` or `builtin` + reason) & reduction. No row holds transcript text.
