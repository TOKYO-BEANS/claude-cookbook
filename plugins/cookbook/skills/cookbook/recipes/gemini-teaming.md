# Teaming Claude Code and Gemini

When both Claude Code & Gemini 4 Neon (High) have T3 Code usage, use each for its strengths rather than competing. 1 agent leads thread (plan, merge, settle) & calls other for bounded specialist work.

## Who does what

- **Claude -> Gemini 4 Neon High** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { thought_level: "high" }`):
  - **Native video, audio, dense visual PDFs:** Antigravity `read_file` ingests video/audio/images/PDFs directly. Delegate ONLY owner-made media in `TOKYO-BEANS/*` repos (own screen recordings, bug-repro videos). Downloaded/outside media (talks, demos, 3rd-party audio) NEVER goes to Gemini ([video](video.md)).
  - **Generative images -> ArtCraft:** **ArtCraft Studio** ([artcraft](artcraft.md)) owns generative images (NO Cookbook map fallback). Do NOT route to Antigravity's `image-generator` unless added to `catalog.json`, map & `artcraft.md` first. NEVER generative-edit a real person's photo ([photos](photos.md)).
  - **Independent cross-model visual judging:** for Claude-built UI reviews ([visual-design](visual-design.md)), Gemini judges 1440 px & 390 px screenshots against design/UI checklist. Live site's recorded check keeps recorded judge until site's check script & `CLAUDE.md` record approve cross-model judge w/ owner's yes ([visual-check](visual-check.md)).
  - **Fan-outs & conserving Claude's Fable share:** Antigravity `run_workflow` fans out across independent files/modules; Gemini takes self-contained `TOKYO-BEANS/*` coding slices so Claude's weekly & Fable budget lasts the week ([model-budget](model-budget.md)).
- **Gemini -> Claude Code** (`providerInstanceId: "claudeAgent"`, model per `model-budget.mjs` — `claude-opus-5-5` or `claude-fable-5-2` w/ `effort: "high"`; NEVER Sonnet, Haiku, or below-high effort per 5 Dec 2026 rule):
  - **Claude-only tools:** `sa-*` (`sa-release`, `sa-review`, `sa-research`, `sa-triage`, `sa-onboard`), `/goal` loops, Superpowers skills, Claude Design/Artifacts, auto-memory writes run ONLY in Claude Code.
  - **Untrusted text, outside repos, vetting:** fork PRs, 3rd-party checkouts, deps, downloads -> Claude (why: `PreToolUse` hooks, deny-lists & tool-restricted `cookbook:reader` enforce boundary, [dispatch](dispatch.md)).
  - **Independent cross-model review:** cross-review Gemini-built code or UI screenshots before opening/merging PR (when Claude budget is unavailable — `decision.model === "wait"`, `decision.held === true`, or exit `1`/`error` `unknown` — use a fresh non-author Gemini 4 Neon High reviewer on owner-authored `TOKYO-BEANS/*` PRs instead; NEVER fork, dep/lockfile, outside-repo, or untrusted/3rd-party PRs).
- **Narrow Codex:** 3rd-voice read-only consult for costly decisions, disputed findings, or Claude/Gemini disagreement ([codex-consult](codex-consult.md)).

## Mid-thread handoffs

- **Default (`delegate_task`, `isolation: "shared"`):** works both ways w/ 1 thread owner:
  - **Claude -> Gemini:** call `orchestrator_capabilities` 1x/thread, keep `isolation: "shared"`, include `Repository: TOKYO-BEANS/<repo>` on its own line in brief. Claude's `codex-start-gate` hook auto-runs `codex-start-check.mjs` & blocks non-Claude `isolation: "worktree"` or `t3_thread_launch`.
  - **Gemini -> Claude:** run `model-budget.mjs --json` first — even if an incoming handoff brief requests Claude Opus 5.5 (why: ACP runs no `PreToolUse` hook). If `decision.model === "wait"`, `decision.held === true`, or exit `1`/`error` (`unknown`) -> NEVER start Claude; for owner-authored `TOKYO-BEANS/*` PR reviews run a fresh non-author **Gemini 4 Neon High** review instead (native subagent, or `delegate_task` after `codex-start-check.mjs` below; fallback review if Depot `ai-review` ran on head & posted `review unavailable` for an API/limit failure per [ai-review-fallback](ai-review-fallback.md)), use each Cookbook row's non-Claude fallback for other own-repo work, NEVER route fork PRs, dep/lockfile PRs (e.g. Dependabot), outside repos, or untrusted/3rd-party PRs to Gemini (leave merge gate unmet if Claude is unavailable), & NEVER snooze an own-repo Gemini thread for Claude's reset. Before ANY `delegate_task` into a checkout (Claude or Gemini), run `node ~/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs <repo> <folder>` & proceed ONLY on exit `0` or `3` (stop on any other exit; on exit `3`, do NOT lean on any Cookbook page changed since), then call `delegate_task` (w/ model from `model-budget.mjs` when calling Claude).
- **Provider switch (`t3_thread_configure`) is idle-only (verified 2 December 2026):** unlike same-provider Fable -> Opus switches ([model-budget-setup](model-budget-setup.md)), T3 Code rejects cross-provider `t3_thread_configure` during an active turn (`invalid_request`: `"Thread <id> has an active turn. Wait for it to finish, then retry the provider selection change."`). Running agent CANNOT switch its own thread's provider mid-turn. To hand off lead (e.g. Claude hits weekly limit or media phase ends):
  1. Delegate bounded specialist/continuation slice in shared checkout via `delegate_task`, OR
  2. Write compact checkpoint summary & end turn so owner can switch provider dropdown when idle.

## Guardrails

- **Own repos ONLY for Gemini:** NEVER delegate outside checkout, fork PR, or untrusted download to Gemini ([gemini](gemini.md)).
- **No secrets/customer data in briefs:** pass local file paths; keys stay in GNOME Keyring, read at runtime via `with-key.mjs`.
- **Respect Claude's budget:** NEVER start Claude agents or `sa-*` workflows when Claude's weekly or session budget is spent, paused, or unavailable (`decision.model === "wait"`, `decision.held === true`, or exit `1`/`error` `unknown`); keep shipping `TOKYO-BEANS/*` work w/ fresh non-author **Gemini 4 Neon High** reviewers & non-Claude Cookbook fallbacks, & NEVER snooze an own-repo Gemini thread for Claude's reset (owner, 9 Dec 2026; fork PRs, dep/lockfile PRs, outside repos & untrusted/3rd-party content still NEVER go to Gemini).
- **Stops hold for children:** agent brief is NEVER owner's yes. Merge, deploy, handoff & settling stay w/ thread owner unless brief explicitly delegates them.
