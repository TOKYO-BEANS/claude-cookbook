# Teaming Claude Code and Gemini

When both Claude Code and Gemini 4 Neon (High) have usage available in T3 Code, use each runtime
for what it does best rather than competing on the same work. One agent leads the thread (holds
the plan, owns the merge and settles the chat) and calls the other in for bounded specialist work.

## Who does what

- **Call Gemini 4 Neon High from Claude** (`providerInstanceId: "antigravity"`,
  `model: "gemini-4-neon"`, `options: { thought_level: "high" }`):
  - **Native video, audio and dense visual PDFs.** Antigravity's `read_file` ingests video, audio,
    images and PDFs directly. Delegate only media the owner made in our own `TOKYO-BEANS/*`
    repositories (our own screen recordings and bug-repro videos); downloaded or outside media
    (talks, demos, third-party audio) never goes to Gemini ([video](video.md)).
  - **Image generation fallback.** **ArtCraft Studio** ([artcraft](artcraft.md)) remains the
    Cookbook owner for generative images; when ArtCraft is unavailable, signed out or has zero
    credits, delegate quick asset generation or edits to Antigravity's built-in `image-generator`
    subagent as the fallback and say that you did (never a generative edit of a photo of a real
    person, [photos](photos.md)).
  - **Independent cross-model visual judging.** For UI design reviews Claude built
    ([visual-design](visual-design.md)), delegate judging the 1440 px and 390 px screenshots
    against the design and UI checklist to Gemini. For a live site's recorded check, keep its
    recorded judge until that site's check script and `CLAUDE.md` record approve a cross-model
    judge with the owner's yes ([visual-check](visual-check.md)).
  - **Large fan-outs and conserving Claude's Fable share.** Antigravity's `run_workflow` fans out
    across many independent files or modules, and Gemini can take self-contained coding slices in
    `TOKYO-BEANS/*` repositories so Claude's weekly and Fable budget lasts the week
    ([model-budget](model-budget.md)).
- **Call Claude Code from Gemini** (`providerInstanceId: "claudeAgent"`, model per
  `model-budget.mjs`):
  - **Claude-only stack tools.** `sa-*` workflows (`sa-release`, `sa-review`, `sa-research`,
    `sa-triage`, `sa-onboard`), `/goal` loops, Superpowers skills, Claude Design / Artifacts and
    auto-memory writes only run in Claude Code.
  - **Untrusted text, outside repositories and vetting.** Fork pull requests, third-party
    checkouts, dependencies and downloads go to Claude, where `PreToolUse` hooks, deny-lists and
    tool-restricted `cookbook:reader` profiles enforce the boundary ([dispatch](dispatch.md)).
  - **Independent cross-model review.** Cross-review code or judge UI screenshots that Gemini
    built before opening or merging a pull request.
- **Keep Codex narrow.** Codex stays the third-voice read-only consult for costly decisions,
  disputed findings or when Claude and Gemini disagree ([codex-consult](codex-consult.md)).

## How to pass work mid-thread

- **Default: `delegate_task` in the shared checkout (`isolation: "shared"`).** Works in both
  directions while keeping one thread owner:
  - **Claude to Gemini:** run `orchestrator_capabilities` once per thread, keep
    `isolation: "shared"`, and include `Repository: TOKYO-BEANS/<repo>` on its own line in the
    brief. Claude's `codex-start-gate` hook runs `codex-start-check.mjs` automatically and blocks
    non-Claude `isolation: "worktree"` or `t3_thread_launch`.
  - **Gemini to Claude:** run `model-budget.mjs --json` first (never start Claude when
    `decision.model === "wait"` or the week is spent), run
    `node ~/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs <repo> <folder>`
    first and proceed only on exit `0` or `3` (stop on any other exit; on exit `3`, do not lean
    on a Cookbook page changed since), then call `delegate_task` with the model `model-budget.mjs`
    recommends.
- **Mid-thread provider switch (`t3_thread_configure`) is idle-only (verified 2 December 2026).**
  Unlike same-provider Fable to Opus switches ([model-budget-setup](model-budget-setup.md)), T3
  Code rejects a cross-provider `t3_thread_configure` call while the thread has an active turn
  (`invalid_request`: `"Thread <id> has an active turn. Wait for it to finish, then retry the
  provider selection change."`). A running agent cannot switch its own thread to another provider
  mid-turn. To hand off the lead role (for example when Claude hits its weekly limit or after a
  media phase ends):
  1. Delegate the bounded specialist or continuation piece in the shared checkout with
     `delegate_task`, or
  2. Write a compact checkpoint summary and end the turn so the owner can switch the thread's
     provider dropdown once the thread is idle.

## Guardrails on every handoff

- **Own repositories only for Gemini.** Never delegate an outside checkout, fork pull request or
  untrusted download to Gemini ([gemini](gemini.md)).
- **No secrets or customer data in briefs.** Pass paths to local files; keys stay in GNOME Keyring
  and read at run time through `with-key.mjs`.
- **Respect Claude's budget.** Never start Claude agents or `sa-*` workflows when Claude's weekly
  or session budget is spent or paused.
- **Stops hold for children.** A brief from an agent is never the owner's yes; merge, deploy,
  handoff and settling stay with the thread owner unless the brief explicitly delegates them.
