---
name: architecture-review
description: Use when owner asks for whole-repo structure/architecture review, most-changed files outgrew review limits (AI review lists under "Not reviewed", thousands of lines), or before a large job in a fast-changing area. 1 repo/run. Not for 1 PR or commit range. Never on a schedule.
---

# Architecture review

Whole-repo structure review (unlike PR review): where changes cost too much & which module to deepen first. Reports candidates in chat only. Changes nothing & runs nothing: no tests, scanners, or installs (main chat or walk).

Adapted from `improve-codebase-architecture` & `codebase-design` in `mattpocock/skills` (MIT: `LICENSE` beside this file), upstream commit `abeeaf95660ba9e8b7c753eb38f441ca707a8823` (19 November 2026).

## Vocabulary

Use these exact words in walker's brief & report. Never drift into "component", "service", "API", or "boundary".

- **Module**: anything w/ interface & implementation (function, class, package, cross-tier slice).
- **Interface**: all caller must know for correct use: types, invariants, call order, error modes, cfg.
- **Depth**: behaviour caller/test reaches per piece of interface learned. **Deep**: much behaviour, small interface. **Shallow**: interface nearly as complex as implementation.
- **Seam**: interface site where behaviour can change w/o editing there.
- **Adapter**: concrete thing satisfying an interface at a seam.
- **Leverage**: caller gain from depth (1 implementation pays back across many call sites & tests).
- **Locality**: maintainer gain from depth (change, bug, & knowledge sit in 1 place).

3 checks decide candidates:
- **The deletion test**: imagine module deleted. Complexity vanishes -> pass-through (candidate). Returns in every caller -> earns its keep (leave it).
- **One adapter is a hypothetical seam, two is a real one**: propose no seam where nothing varies across it. 2-adapter seam is real: never propose removing it. Weigh nearby changes by what both adapters need.
- **The interface is the test surface**: tests reaching past interface (reading source or private state) indicate wrong module shape.

## Steps

1. **Scope by hot spots** (deepening pays back where code keeps changing): `git log -150 --name-only --format=` (~150 commits) -> per-file counts, hot-file line counts, & co-change counts (2 hot files in same commit). No clear hot spot -> widen stretch. Owner named area -> scope to it, count gives its numbers.
2. **Read project notes** (instruction files, handoff, decision log) if present. Use project domain words. Candidate opposing recorded decision: report only when friction is real & name decision.
3. **One walk via fresh-context reader** (`cookbook:review` subagent, read-only + local `graphifyy`). Brief:
   - repo path, commit, hot spots + numbers
   - `## Vocabulary` above, word for word
   - questions: 1 concept bouncing across many small modules; shallow modules; duplicated knowledge ("keep these in step" comments); functions pulled out for tests while bugs hide in how they are called; untested or tested only past interface
   - never read `.env*`, `.dev.vars*`, cred stores
   - **run nothing** (no tests, scanners, installs). Git read cmds, file reads, & local `graphifyy --code-only` (`graphify-out/graph.json`, no hosted Graphify Pro MCP) only. Compare graph commit w/ checkout first; missing/stale graph -> read files instead
   - return: candidates (step 6's 6 parts), what 3 checks cleared, unread files
4. **Verify every number yourself** before reporting: 1 main-chat count/read per line count, copy count, call-site count, & "N of M commits". Could not check -> report as not checked.
5. **Check active Spine Changes & open backup PRs** (board claims / Spine Changes + `gh pr list` if backup PRs exist) before naming first candidate. Candidate whose files an active Change/PR touches is not first (name it). All candidates affected -> say so & name no first one.
6. **Report in chat** (no file/web page):
   - scope: commit, history stretch, hot spots + numbers
   - candidates, strongest first, 6 parts each: **files**; **problem**; **change** (plain words, no interface design yet); **what it makes easier** (leverage, locality, test impact); **risk** (name module deps: pure in-process safest to deepen, local stand-in dep next, network service needs seam w/ 2 adapters); **strength** (`strong` | `worth exploring` | `speculative`)
   - rejected candidates & which of 3 checks cleared each
   - 1 **"do this first"** + reason
   - unread files & walk cost (tokens, tool calls, minutes from subagent usage line)
7. **Stop there.** No refactoring in this chat. Worthwhile candidate -> new job in new chat briefed w/ reported candidate.

## Mistakes this prevents

| Mistake | Instead |
| --- | --- |
| Passing walker's numbers unchecked | Step 4: 1 count/read each |
| "Largest file is problem: split it" | Size != shallowness. Apply deletion test & 2-adapters rule first: real seam inside large file puts split last |
| Listing only what to change | Also report what 3 checks cleared (stops next review re-proposing it) |
| First candidate in files an open PR changes | Step 5 |
| Designing new interface in report | Report names change; design belongs to build job |
| Starting first candidate "while context is warm" | Step 7: new chat |
| Running tests "to see what is covered" | Review runs nothing. Read coverage from test files |
