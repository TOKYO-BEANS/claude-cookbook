# Pre-read of local bulk (measured four times, not in the map)

Goal: open only relevant parts of logs, test output, long files, or other chats' transcripts. **No design met bar -> no map row.** Big output stays with [context-mode](context-mode.md); search file, then read ranges around hits.

1. **Jev (`scripts/pre-read.mjs`) — place bar** (>=90% answer places opened, <=10% wasted rows, <=35% text, >keyword rule):
   - Whole parts: 21/21 relevant, 39% wasted rows, 46% text. Choice of lines: 36% relevant, 17.6% wasted.
   - Measuring only (run: top comment). NEVER skip text on its verdict.
   - Leaves PC ONLY with `--send` to TypeSafe after secret-like text is stripped (owner's yes, 17 November 2026: logs, long files, other chats' transcripts; NOT customer data or live product records).
   - Nothing under compaction plugin's `privateRoots` is sent. Accepted risk: crafted text can steer its table (`handoff/2026-11-17-record-of-102.md`).
2. **Plain options (same bar, new labels):** `rg -i -C 3` (question terms): 77.6% recall, 89.6% wasted, 21% text. `ctx_search`: 13–30% recall. Claude Grep + ranged Reads: 14/14 answered, 3.6% text, 12% wasted, 44.4% recall (multi-place answers found once).
3. **Answer-based bar (owner's choice, 17 November 2026):** counts if opened text states all facts of blind-judged reference answer (written from text only). Bar: >=90% answered, 0 wrong, <=10% wasted ranges, <=35% text, >keyword rule at same lines. Claude Grep + ranged Reads, 1 agent/question (14 questions, 5 new sources): 9/14 answered, 1 wrong, 14/45 wasted ranges, 9.5% text, 7/12 vs keyword's 2 -> missed first 3 points; lenient reading (12/14, 11.4% wasted excl. 2 no-answer questions) still misses.
4. **Findings:** search-then-read opens little & is mostly right, but misses beyond query terms (e.g. helper-run `run("git", ...)` when searching `execFile`, 1/5 chat failures, summary just above range). Unanswerable questions waste empty ranges. Missed 2 bars -> no further variants tried. Stays everyday practice, not a recipe.
