# Intake: setup, eval, proofs

Per machine running T3 Code (each has own project list). Job rules: [intake](intake.md), [fast path](intake-fast-path.md).

## Inbox project (once per machine)

1. `node <skill folder>/scripts/intake.mjs setup <absolute folder>` (e.g. `~/work/inbox` on spine, `~/Desktop/inbox` on laptop): writes marker `.cookbook-intake` + `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` (same words, so any provider starting there dispatches). Re-run rewrites them (script update). Refuses a folder inside any checkout & an unmarked 1 that is not empty; pick an empty or new folder outside any repo (why: Inbox is no project's folder; its `CLAUDE.md` reaches every chat below it; a marker inside a checkout is ignored).
2. `t3_project_create`: `title: "Inbox"`, `workspaceRoot` = that folder (NO `defaultModelSelection` here: create rejects it).
3. `t3_project_update`: `defaultModelSelection` = Opus high (`{ provider: "claudeAgent", instanceId: "claudeAgent", model: <newest Opus>, options: { effort: "high" } }`; why: keeps Claude's enforced `PreToolUse` brief check & `codex-start-gate` active on Inbox; `neon` jobs still run on Gemini via the verified 1-turn Opus relay, while chats started inside verified `TOKYO-BEANS/*` projects default directly to Neon high), `pinned: true`, `projectIcon: { kind: "lucide", name: "inbox", color: "blue" }`.
4. Other machine: same 3 steps w/ its `environmentId` ([parallel-chats](parallel-chats.md) cross-machine launch for step 1).
5. Plugin at a commit holding `hooks/intake.mjs` ([plugin-version](plugin-version.md)); instruction files alone already bind when hook is absent.

## What T3 Code gives natively (checked 10 December 2026)

- Project `defaultModelSelection` & `pinned`; "No project" scratch chats (`scratch: true`, folder under `~/.t3/scratch`, no default model -> last-used model applies: why Inbox project is the recommended entry).
- NO move of a chat to another project: `t3_thread_transfer` forks w/ same setup; `t3_worktree_handoff` stays in project. So dispatch = `t3_thread_launch` + settle.
- Attachments of a chat's messages: files `~/.t3/userdata/attachments/<chat id, ":" as "-">-<attachment id><ext>`; forwarded by upload (`t3_attachment_prepare_upload` -> POST -> `attachments` on launch).

## Gates intake works within

- **Codex start gate** (`hooks/codex-start-gate-lib.mjs`): Claude starts a non-Claude chat ONLY on its own checked `TOKYO-BEANS/*` checkout -> neon job from Claude intake = Opus relay chat + takeover there (1 short extra turn). Lifting it for a fresh `origin/spine-mirror/main` / `origin/main` worktree of a verified own project = loosening a check: owner's decision, NOT taken here.
- **Parallel-chats launch stop** (`owner-answers`): denies first launch once per 10 min w/ its 3-check list (+ laptop-load note on a loaded laptop); intake step 1 does 2 of the 3 up front & step 7's active Spine Change check answers the third, so the repeat passes.
- **Intake brief check** (`hooks/intake-lib.mjs` + `scripts/intake.mjs`): denies a Claude intake-folder launch whose brief lacks repository, intake, or fit line, `## Outcome`, quoted `## Owner's words`, or a bold `## Ambition` naming a breakthrough ceiling + feasibility spike/harness (rejects timid filler, placeholders, copied outcomes, & `Trivial:`/`Record-only:` on `hard`/`astra` fits; why: owner's intent must survive the rewrite, job's chat stands on brief alone, & Inbox dispatches must push past timid incremental patches per owner 17 Dec 2026). On Gemini/Codex (no `PreToolUse` hook), `GEMINI.md`/`AGENTS.md` + [intake](intake.md) require running `intake.mjs lint` pre-launch.

## Eval (measure-first harness)

Real pain = wrong project or model, lost intent, slow hop. Measured on the real path (an Inbox chat), not a proxy:

- **Cases:** `~/.local/share/claude-cookbook/intake/eval.json` (per machine, NEVER in repo: holds private project names): `[{ "prompt": "...", "repo": "TOKYO-BEANS/<name>" | null, "fit": "standard|hard|neon", "asked": false }]`. Shapes to cover: project named outright; named only by product words; screenshot-only hint; tool/CI job (-> Cookbook / Spine); 2 repos fit equally (`asked: true`); several jobs (case & reply = arrays, 1 per job); no repo (`repo: null`); hard vs routine vs neon wording.
- **Run** (from a Cookbook project chat; why: brief check denies launches from an intake folder): per case `t3_thread_launch` into Inbox project w/ `projectId`, `title`, Opus high `modelSelection` (why: an omitted model inherits the launching chat's, not the project default), `message: "intake dry-run: <prompt>"` -> `t3_thread_wait` -> `t3_thread_read` the JSON reply (last message; dry run settles itself) -> compare. Fresh chat per case (why: no carry-over). NO `outputSchema` on the launch (why: Codex start gate reads any launch key it does not know as a non-Claude start & denies).
- **Pass:** `repo`, `fit`, `asked` match on every case; `launch.message` passes `intake.mjs lint` (incl. non-timid breakthrough `## Ambition` ceiling + feasibility spike/harness per [ambitious-execution](ambitious-execution.md)) & quotes prompt verbatim; `launch.modelSelection` = `intake.mjs plan` output for that fit. Record misses + run date in owning handoff by case shape, w/o private project names; a miss becomes a new case.
- **Latency:** run `requestedAt` -> `completedAt` (`t3_thread_read`, `recentRuns`). Budget: dry run `<= 90 s`; real dispatch (upload + launch + settle) `<= 120 s`, measured on a live message (proofs below).
- Re-run after any change to [intake](intake.md), `intake.mjs`, the hook, or [model-budget](model-budget.md) fits.

## Proofs & dead ends

- 10 Dec 2026 (spine, Opus high, via Inbox instruction files): upload route proven (`t3_attachment_prepare_upload` -> POST `204` -> launch `attachments`); real dispatch w/ 1 picture took 54 s, job's chat started 47.5 s after the message & read the picture; dry runs took 29–68 s. Round 1 eval (7 cases): 1 plain bug rated `hard` -> tightened `hard` prompt-signal rule; round 2 (3 cases): repo & fit right on all.
- 12 Dec 2026 (spine, Opus high Inbox after Neon-first switch): 4/4 fit-critical dry runs matched repo, fit & brief lint (3/4 within 90 s budget; `hard` 91 s, +1 s): plain own-repo bug -> `neon` (Opus relay -> Gemini), own-repo recipe -> `neon` (Opus relay -> Gemini), CI/security required checks -> `standard` (Opus high), recurring root-cause bug -> `hard` (Fable high).
- Dead end: deterministic keyword matcher for repo inference (proxy for the model's reading; cannot see screenshots) -> not built; inference stays the chat's judgement, measured by eval above.
- Dead end: skipping the relay by launching Gemini cross-project from Claude -> start gate denies (by design).
