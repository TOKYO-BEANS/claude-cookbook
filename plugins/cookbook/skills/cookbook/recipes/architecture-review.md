# Architecture review

**architecture-review** skill (`cookbook:architecture-review`, this plugin) reviews one whole repo's structure and names where to deepen. Claude starts it.

- **When:** owner asks; most-changed files outgrew what reviews can read; before large job in hot area. NOT on schedule, NOT per Change/PR (Spine AI Change Reviewer owns per-Change; `sa-review` owns commit ranges).
- **How:** commit-history hot spots -> one `cookbook:review` subagent walk (read-only, w/ local `graphifyy --code-only` on `TOKYO-BEANS/*`, runs nothing) -> main chat checks every number & active Spine Changes (plus open backup PRs if any), reports in chat: candidates, cleared items, one "do this first".
- **Read-only:** changes nothing. Any candidate worth doing is a new job in a new chat.
- **Fallback:** `cookbook:review` walk w/ brief holding skill's vocabulary & questions.
- **Source:** adapted `improve-codebase-architecture` & `codebase-design` from `mattpocock/skills` (MIT; licence & upstream commit in skill folder).
  - Removed: HTML report (CDN Tailwind/Mermaid), interview loop (`grilling`, `domain-modeling`), required `GLOSSARY.md`/`docs/adr` inputs, design-it-twice (unused in trial).
  - Added (from trial): number check, open-PR check, no refactoring in review chat, brief naming what not to read & "run nothing".
- **Upstream updates:** surfaced by update check (tracks both upstream folders). Read diff, port fitting parts by hand, record new commit in skill file. NEVER copy upstream folder over ours. No sandbox run (as for any skill): [vetting-sandbox-report](vetting-sandbox-report.md).

## The trial (23 November 2026)

1 run, 1 product repo.

- **Cost:** 1 walk, 142,109 tokens, 57 tool calls, 4.5 min.
- **Hot spots (last 150 commits):** routes (15,302 lines, 32 commits), render (14,796 lines), database (8,600 lines); 26/39 feature commits touched routes & render together.
- **Found (named by no review before):** view-state URL parsed/normalised/written in 2 files (~20 "keep the two in step" comments); 2,744-line single-function request handler w/ 51 copies of same guard + 3 test files finding its routes via source regex; loader of ~21 load-bearing-order DB reads (36 call sites) inside routes file.
- **Cleared:** deletion test kept 5 small service files; two-adapters rule confirmed real storage seam -> "split the database file" ranked last, not first.
- **Prior reviews:** last 4 feature PRs on those files -> `ai-review` listed routes under "Not reviewed" (over input budget) w/ 3 low single-line findings; `cookbook:review` found lows + 1 medium (all change-scoped). None structural. Single-function handler is also why routes went unread.
- **Built that day:** 1st candidate, behaviour proven unchanged; 2 files lost 713 lines -> 1 module of 607; exposed 5 unnamed old defects (by the fix still in review). Later cost: unmeasured.
- **Limits:** 1 repo; render past line 1,060 & 2 folders left unread.
