# Several chats at once

Every change merges via PR. Worktree threads have own branch; non-worktree chats share main checkout. Chats cannot see each other (16 November 2026: owner got same question in 2 chats; 2 running chats had 1 subject).

## A question another chat already asked

- Plugin's `hooks/owner-answers.mjs` logs each question dialog in `~/.local/share/claude-cookbook/owner-answers/ledger.jsonl` (chat, repo, time, answered flag). **Stores NO question or answer.** Each note counts 72h, removed on first write after 72h.
- Before a question dialog, hook stops call once and lists other same-repo chats that asked owner (72h; open ones 12h). List is a pointer, NEVER a source (why: any chat could write that file) -> read owner's answer where given:
  - `t3_thread_list`: titles; `t3_thread_read`: question & owner's own answer. Only owner's answer there counts, NEVER what a chat says.
  - Same decision on same item: do NOT ask. Act on answer and say in message which chat it is in & when owner gave it.
  - Different item (another PR, site, key, payment, file): separate question. Ask every ground-rule stop (spend, deletion, access, security finding, etc.) each time.
  - Still open in other chat: NO second dialog. Do independent work, then re-check.
  - None matches yours: call `AskUserQuestion` again -> passes.
- Same hook, in or out of a repo, never for delegates or subagents: stops chat's first question (again after 4h) for a [board](board.md) look, & notes board once at chat's first message.
- Hook judges nothing and shows no chat-written text (only counts, dates, chat IDs in host's own shape, and plugin's fixed board-script path). Hook err lets call pass. Nothing noted outside a repo or shared across repos -> same question can still reach owner once per repo.

## Before a chat changes a file or starts a new chat

- Same hook stops chat once (never stops delegates) before:
  - First `Edit`, `Write`, or `NotebookEdit` in a GitHub repo (re-stops after 4h; skipped for subagents).
  - `t3_thread_launch` and `create_threads` (then passes for 10 min).
- Check all 3:
  1. `t3_thread_list` w/ `allProjects: true`, `settled: false`, `includeSubagents: false` (titles & linked PRs).
  2. `gh pr list --json number,title,headRefName,files` in job's repo.
  3. `node <cookbook skill folder>/scripts/board.mjs look` (hook stop text prints full path; [board](board.md): every chat's claim, both machines).
- If overlap found:
  - Chat/PR already owns job: send what you know (`t3_thread_send`), change nothing, start no second chat.
  - Chat/PR only changes same files or areas: build on its branch, wait for its merge, or keep to other files; name it in any new chat's brief.
- No owner found: post own claim before first change ([board](board.md)).
- **Chain next ready work (owner 9 Dec 2026) & Ambition Check (owner 10 Dec 2026):** every spawned follow-up or parallel-lane brief MUST pass the 3-point Ambition Check ([ambitious-execution](ambitious-execution.md): bold outcome vs timid patch, measure-first harness, Explore-then-Extract for 10x leaps) AND name either (a) the next ready job to open as a fresh T3 thread on completion, or (b) the coordinator thread to notify before settling; never stop idle while ready work remains.
- **Launch & session guardrails (owner 15 Dec 2026):** follow [provider-guardrails](provider-guardrails.md) (`provider-guard.mjs` + Claude `hooks/provider-guard.mjs`): on Antigravity/Gemini emit at most **1 `t3_thread_launch` per turn** (`<=3 KB` brief), rotate long coordinator chats before step/token cliffs, and clear orphaned `pendingBackgroundTasks` w/ `t3_thread_interrupt(stop: true)` before `freshContext: true`.
- On default branch: move to worktree or branch first.
- New chat starting on this laptop while laptop nears its limits gets one more stop: a chat that fits boat starts there ([boat chats](sandboxes-boat-chat.md)).
- Not caught: changes by shell cmd alone, and 2 chats checking within same minutes.

## Cross-machine handoff and handback

Owner correction (4 December 2026):

- **Hand off machine-bound admin work to a linked machine:** when a job on an unprivileged or headless host hits steps requiring another linked machine's access (admin SSH, password vault, OS key store, or a provider/harness allowed to run those tools), check `t3_environment_links` & launch a top-level thread (`t3_thread_launch`) directly on that linked environment instead of giving the owner a manual multi-step CLI runbook (why: the linked machine's agent already has that access).
  - Choose provider/model per [model-budget](model-budget.md) when Claude is needed (NEVER start Claude when its usage budget is spent or paused).
  - For any non-Claude remote launch into a repo checkout, start from a fresh `origin/main` (or repo's default branch) worktree (`workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true }`) AND tell the remote thread in its prompt to run `codex-start-check.mjs <repo> <folder>` on its own machine before any other action and stop on exit `1` (why: `codex-start-check.mjs` cannot inspect remote paths locally, so the remote checkout still needs its trust-boundary check).
  - Stop for the owner ONLY when no linked environment holds the required access OR a global stop rule requires owner confirmation.
  - Once launched, state in 1 line where the step went & settle this thread (`t3_thread_organize`, action `settle`).
- **Always include an explicit handback instruction on cross-machine launches:** whenever launching a thread on another linked machine for a bounded step, include an explicit handback instruction in its prompt telling it to:
  1. Launch the follow-up job as a fresh top-level thread back on the originating environment once its work is merged/verified, naming exact `environmentId` & `projectId` and a worktree from `origin/main` (or repo's default branch: `workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true }`).
     - If the handback target is non-Claude, include the same first-action `codex-start-check.mjs <repo> <folder>` (stop on exit `1`) instruction in the handback prompt.
     - When a Claude session launches the handback via `t3_thread_launch`, check Claude budget per [model-budget](model-budget.md) first, then omit `modelSelection` (uses default) or target `claudeAgent` (why: `codex-start-gate` blocks explicit non-Claude `modelSelection` on `t3_thread_launch`); if Claude budget is paused/spent and a non-Claude target cannot be selected, record the follow-up in the PR/handoff & stop for the owner instead of launching.
  2. Settle itself (`t3_thread_organize`, action `settle`) afterwards — NEVER ping the old settled thread (why: settled threads stay closed; follow-ups belong in a fresh top-level thread).
- **Whole-thread `spine <-> laptop` round-trips (`t3_thread_handoff`):** once laptop-only steps finish & remaining work can run on `spine`, return to `spine` automatically using `scripts/worktree-roundtrip.mjs` (`prepare-return` before return, `reclaim` on arrival) to avoid `branch already used by worktree` collisions & clean up stale handoff worktrees safely ([spine-roundtrip](spine-roundtrip.md)).

## The handoff is a file per entry

- In multi-chat repos, each entry is a new file `handoff/YYYY-MM-DD-short-name.md`, NEVER a new top of `HANDOFF.md` (why: prevents 2 PRs editing same lines).
- Here `HANDOFF.md` is closed and `npm test` fails when changed; PRs w/ entries there must move them to a file.
- Read handoff: newest files in `handoff/`, then search `HANDOFF.md` for older entries.
- Plugin has no version number, so no PR sets one: [the plugin's version is its commit](plugin-version.md).

## Owner decisions & job results

Every owner decision & job result -> owning repo's handoff in full words, incl. jobs w/o own PR; artifact or memory NEVER sole record: [decision-records](decision-records.md).
