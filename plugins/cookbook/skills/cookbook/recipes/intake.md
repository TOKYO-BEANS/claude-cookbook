# Intake: no project or model to pick

Owner decision (10 Dec 2026; binds Claude, Gemini, Codex): owner drops prompt (+ screenshots), NEVER picks project/model. Infer repo, sharpen brief, route to best-fit flagship High ([model-budget](model-budget.md)), launch job chat, settle.

## Entry points

- **Inbox** (recommended; any provider): pinned, default Opus high (why: keeps Claude `PreToolUse` brief check & `codex-start-gate`; `neon` uses 1-turn Opus relay), `.cookbook-intake` w/ `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` ([setup](intake-setup.md)).
- **"No project"** (`~/.t3/scratch`): same on Claude (hook says so). Other providers: no hook/rule file there -> use Inbox.
- **Any project chat:** [fast path](intake-fast-path.md): stay unless project/model clearly misfits.
- `hooks/intake.mjs` tags a chat once at 1st msg. Intake-folder chats dispatch whoever wrote to it.
- NEVER re-dispatch a dispatched project chat (why: loop): 1st msg from another chat (`[T3 Code: the agent in T3 thread`) or brief holding `Intake: dispatched`. NEVER launch a job into an intake folder (eval dry runs excepted).

## Dispatch (Inbox / No project)

Do NOT work here, edit no file, no board claim (why: no checkout; job's chat owns Spine Change, claim, handoff).

1. **Look (1 parallel round):** `t3_project_list`; `t3_thread_list` (`allProjects: true`, `settled: false`, `includeSubagents: false`); `board.mjs look` ([board](board.md)).
2. **Owning repo:** from prompt, screenshots (UI/URL/file names/error), project titles & `repositoryIdentity`. Ownership: tool/recipe -> Cookbook; standard/CI/rulesets/`sa-*` -> Stack Atlas; product -> its repo.
   - Open chat holds job/follow-up: `t3_thread_send` (+ `t3_thread_send_attachments`), link, settle. No new chat.
   - 2+ repos fit equally & choice changes work: 1 dialog ([owner-questions](owner-questions.md): candidates, recommended 1st w/ 1-sentence why, `"Not now"`). Answer -> `## Owner's words` (Q, answer, date, chat id & title; handoff records it). `"Not now"` -> no job chat; record prompt + candidates outstanding ([decision-records](decision-records.md)): entry to open same-subject Change's chat & see it land, else launch chat (steps 4–7) in recommended repo ONLY for entry-only Change; say so, settle. Else pick & name pick.
   - Multiple independent jobs: 1 chat/job.
   - Planning/status asks ("what to focus on today?", "what's next?"; owner 16 Dec 2026): dispatch zero-stop ready maintenance/triage jobs immediately (steps 1–8) & open 1 `ask_question` picker for Stop-gated/optional choices — NEVER passive "reply to start" prose ([owner-questions](owner-questions.md)).
   - Unowned (general Q/research): answer here, no launch.
   - Missing project here: launch on linked machine (+ `environmentId`; [parallel-chats](parallel-chats.md)), else say so.
3. **Fit** (12, 15 & 17 Dec 2026): [Public reads only](research.md) -> `--outside public-source,public-license,public-docs` (applicable only), `neon`/`astra`, keep printed scope. Mixed/unclear outside or forbidden peer -> `--claude-only`. Else: `neon` = default everyday `TOKYO-BEANS/*` coding/UI/bugs/features/PRs, multi-file, own media/visual judging, fan-outs (NEVER fork/dep/lockfile/outside/security audit/untrusted); `astra` = hard own-repo coding, large refactors/migrations, web/visual, `persistent`, consults (`TOKYO-BEANS/*` ONLY; Codex drained -> Gemini high 1st, else Claude); `standard` (Opus high) = Claude-required routine (security/untrusted/outside/fork/dep, Stack Atlas/`sa-*`, Claude-only tools, ops, scripted `stack-updates` vetting: `pinned-vet.sh`, `binary-vet.sh`, `pinned-install.sh`, `updates.mjs verify` — `--no-codex`, omit `--claude-only` for Gemini high failover when Claude spent, NEVER Codex; keep all scan/sandbox/stop gates & NEVER open `texts/`); `hard` (Fable high) ONLY on core architecture/redesign, recurring/missed bug, tough security/spec judgement, high stakes (money/data loss/live customers); plain own-repo UI/bugs/features stay `neon` (why: Fable shares weekly pool, Codex 5h burns fast concurrently, & fast path can step up); `hard` + Claude drained -> Astra on own repos. Owner-named model wins.
4. **Plan:** `node <skill>/scripts/intake.mjs plan --fit <fit> --repo TOKYO-BEANS/<name>` (req `--provider claude|other`; `origin/spine-mirror/main` else `origin/main`, override `--base`; step 3 flags or `--claude-only` for Claude-only/audit/untrusted/fork/dep/`texts/`) -> JSON `action`, `modelSelection`, `workspaceStrategy`, `relay`, `brief`, `scope`, `why`, `next`. Saved usage only.
   - `launch`: pass `modelSelection` & `workspaceStrategy`. `modelSelection: null` = budget unknown -> omit & say so (NEVER treat as "enough left").
   - `relay` set (`neon`/`astra` from Claude intake): launch Opus in owning worktree whose 1st step hands checkout, verbatim brief & attachments to Gemini/Codex (why: start gate allows Claude->Gemini/Codex ONLY on own checked checkout). Keep `Fit:` verbatim.
   - `startCheck: true` (non-Claude -> non-Claude: fit/failover/unknown): keep `First action:` (why: no hook checks start).
   - `wait` (exit 1): nothing runnable (e.g. Claude intake w/ Claude drained) -> state wait & `why`, do `next` (`until` set: snooze + 1-time wake, NO settle). NEVER launch below-flagship/below-high.
   - `error` (exit 1): bad input -> fix per `why`.
5. **Brief** (Claude hook denies launch missing 1st 3 lines, `## Outcome`, or quoted `## Owner's words`; Gemini/Codex MUST run `intake.mjs lint < brief` pre-launch, as ACP has no `PreToolUse` hook):
   ```
   Repository: TOKYO-BEANS/<name>
   Intake: dispatched from <this chat's id: $T3CODE_THREAD_ID> (<date>); do not re-dispatch
   Fit: <as printed>

   ## Outcome
   <what is true when done; acceptance checks; deadline if given>
   ## Owner's words
   > <owner's message, every line, as written>
   ## Attachments
   <per file: name, what it shows, target vs current state>
   ## Ambition
   <aim, measure-first harness, explore-then-extract: ambitious-execution>
   ## Close
   <land via Spine Change (`spine bridge submit --wait` + `spine-mirror/main`); next ready job or coordinator; settle when verified>
   ```
   - Sharpen = rough words -> outcome, checks, constraints; resolve "that one"/"the image" from screenshots. Unsure -> `Assumed: ...` in Outcome (no Q unless repo hangs on it).
   - NEVER drop detail, add unasked scope, or decide any of the 7 global stops (spend/deletion/live site/access) for owner. Bolder outcome -> `## Ambition` ([ambitious-execution](ambitious-execution.md): incl. architecture rethink).
6. **Attachments:** `node <skill>/scripts/intake.mjs attachments` (`--thread <id>` outside T3) -> `files[]` (`path`, `upload`), `skipped[]` (`why`). Per file: `t3_attachment_prepare_upload` w/ `upload` -> `curl -sS -X POST -H "Content-Type: <mimeType>" --data-binary @<path> <uploadUrl>` (`204`) -> launch `attachments` `{ type, id: <attachmentId>, name, mimeType, sizeBytes }`. `skipped`: >8 -> `t3_thread_send_attachments` post-launch; empty/oversize -> name in brief. `error` (exit 1) -> say so & describe in brief.
7. **Launch:** `t3_thread_launch` w/ `projectId`, `title`, `message` (brief), `modelSelection`, `workspaceStrategy`, `attachments`. Parallel-chats stop denies 1st launch once: step 1 + active Spine Changes (& `gh pr list --repo TOKYO-BEANS/<name> --json number,title,headRefName,files` if backup PRs exist) answer it -> retry.
8. **Close:** plain reply: job, project, model, new chat `link` verbatim, any `Assumed:`. Then `t3_thread_organize` `settle`. Open dialog -> no settle; owner action -> pin `❓ `.

**Dry run:** msg (after T3 header) starting `intake dry-run:` -> steps 1–5 only (no upload/launch/send/dialog). Last msg = 1 fenced JSON `{ repo, fit, asked, candidates, sendTo, launch }` (multi-job: array): `repo: null` = unowned; `asked: true|false` (`candidates` = options); `sendTo` = open chat id/`null`; `launch` = planned `t3_thread_launch` args/`null`. Settle. Eval: [setup](intake-setup.md).
