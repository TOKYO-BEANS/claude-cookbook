# Intake: no project or model to pick

Owner decision (10 December 2026; binds Claude, Gemini, Codex): owner drops a rough prompt (+ screenshots) in 1 place & NEVER picks a project or model dropdown. The chat there infers owning repo, sharpens the brief, routes to best-fit flagship High model ([model-budget](model-budget.md)), launches the job's chat, settles itself.

## Entry points

- **Inbox project** (recommended; any provider): pinned, default Opus high (why: keeps Claude's `PreToolUse` brief check & `codex-start-gate`; `neon` dispatches use 1-turn Opus relay), folder `.cookbook-intake` w/ `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` ([intake-setup](intake-setup.md)).
- **"No project"** (`~/.t3/scratch`): same on Claude (hook says so). Other providers: no hook/instruction file there -> use Inbox.
- **Any project chat:** [fast path](intake-fast-path.md): stay unless project or model clearly misfits.
- `hooks/intake.mjs` tells a chat which it is once at 1st message. An intake-folder chat dispatches whoever wrote to it.
- NEVER re-dispatch a dispatched project chat (why: loop): 1st msg from another chat (`[T3 Code: the agent in T3 thread`) or brief holding `Intake: dispatched`. NEVER launch a job into an intake folder (eval dry runs excepted).

## Dispatch (Inbox / No project)

Do NOT do the job here, change no file, post no board claim (why: no checkout; job's chat owns Spine Change, claim, handoff).

1. **Look (1 parallel round):** `t3_project_list`; `t3_thread_list` (`allProjects: true`, `settled: false`, `includeSubagents: false`); `board.mjs look` ([board](board.md)).
2. **Owning repo:** from prompt, screenshots (UI, URL, file names, error text), project titles & `repositoryIdentity`. Ownership: tool/recipe -> Cookbook; standard/CI/rulesets/`sa-*` -> Stack Atlas; product -> its repo.
   - Open chat holds job or follow-up: `t3_thread_send` (+ `t3_thread_send_attachments`), link it, settle. No new chat.
   - 2+ repos fit equally & choice changes work: 1 question dialog ([owner-questions](owner-questions.md): candidates, recommended 1st w/ 1-sentence why, `"Not now"`). Answer -> brief's `## Owner's words` (question, answer, date, chat id & title; handoff records it). `"Not now"` -> no job chat; record prompt + candidates as outstanding ([decision-records](decision-records.md)): entry to open same-subject Change's chat & see it land, else launch chat (steps 4–7) in recommended repo ONLY for entry-only Change; say so, settle. Else pick & name pick in reply.
   - Several independent jobs in 1 prompt: 1 chat/job.
   - No repo of ours owns it (general question, quick research): answer here, no launch.
   - Owning project missing here: launch on linked machine holding it (+ `environmentId`; [parallel-chats](parallel-chats.md)), else say so.
3. **Fit** (default `neon` on own repos; owner, 12 & 15 Dec 2026): `neon` = everyday `TOKYO-BEANS/*` coding/bugs/features/PRs, multi-file, own media/visual judging, fan-outs (NEVER fork, dep/lockfile, outside, security audit, untrusted). `astra` = hard own-repo coding, large refactors/migrations, web/visual, `persistent` runs, consults (`TOKYO-BEANS/*` ONLY). `standard` (Opus high) = Claude-required routine (security/untrusted/outside/fork/dep, Stack Atlas/`sa-*`, Claude-only tools, ops, scripted `stack-updates` vetting). Pass `--claude-only` when Gemini/Codex must NOT run; for scripted `stack-updates` vetting (`pinned-vet.sh`, `binary-vet.sh`, `pinned-install.sh`, `updates.mjs verify`) pass `--no-codex` & omit `--claude-only` (fails over to Gemini high when Claude is spent, NEVER Codex; keep all scan/sandbox/stop gates; NEVER open `texts/`). `hard` (Fable high) ONLY on prompt signal: core architecture/redesign, recurring/missed bug, tough security/spec judgement, high stakes (money, data loss, live customers); plain own-repo bugs/features stay `neon` (why: Fable shares weekly pool; fast path can step up); Claude drained -> Astra on own repos. Owner-named model wins.
4. **Plan:** `node <skill folder>/scripts/intake.mjs plan --fit <fit> --repo TOKYO-BEANS/<name>` (+ `--provider claude|other`, req; auto-prefers `origin/spine-mirror/main` fallback `origin/main`, override w/ `--base`; + `--claude-only` for Claude-only/audit/untrusted/fork/dep/`texts/`; + `--no-codex` for scripted `stack-updates` vetting) -> JSON `action`, `modelSelection`, `workspaceStrategy`, `relay`, `brief`, `why`, `next`. Saved usage only.
   - `launch`: pass `modelSelection` & `workspaceStrategy`. `modelSelection: null` = budget unknown -> omit & say so (NEVER read unknown as "enough left").
   - `relay` set (`neon`/`astra` from Claude intake): launch Opus in owning worktree whose 1st step hands checkout, brief verbatim & attachments to Gemini/Codex (why: Codex start gate lets Claude start Gemini/Codex ONLY on own checked checkout). Keep `Fit:` verbatim.
   - `startCheck: true` (non-Claude intake -> non-Claude: fit, failover, or unknown budget): keep `First action:` (why: no hook checks start).
   - `wait` (exit 1): nothing can run (e.g. Claude intake w/ Claude drained: gate) -> say what waits & `why`, do `next` (`until` set: snooze + 1-time wake, NO settle). NEVER launch below-flagship/below-high.
   - `error` (exit 1): wrong input -> fix per `why`.
5. **Brief** (Claude hook denies launch missing first 3 lines, `## Outcome`, or quoted `## Owner's words`; Gemini/Codex MUST run `intake.mjs lint < brief` pre-launch since ACP has no `PreToolUse` hook):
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
   - Sharpen = rough words -> outcome, checks, constraints; resolve "that one"/"the image" from screenshots. Unsure -> `Assumed: ...` in Outcome (NO question unless repo choice hangs on it).
   - NEVER drop detail, add unasked scope, or decide any of the 7 global stops (spend, deletion, live site, access) for owner. Bolder outcome -> under `## Ambition` for job's chat ([ambitious-execution](ambitious-execution.md): incl. architecture rethink).
6. **Attachments:** `node <skill folder>/scripts/intake.mjs attachments` (`--thread <id>` outside T3 env) -> `files[]` (`path`, `upload`), `skipped[]` (`why`). Per file: `t3_attachment_prepare_upload` w/ `upload` -> `curl -sS -X POST -H "Content-Type: <mimeType>" --data-binary @<path> <uploadUrl>` (`204`) -> launch `attachments` `{ type, id: <attachmentId>, name, mimeType, sizeBytes }`. `skipped`: >8 -> `t3_thread_send_attachments` post-launch; empty/oversize -> name in brief. `error` (exit 1) -> say so & describe files in brief.
7. **Launch:** `t3_thread_launch` w/ `projectId`, `title`, `message` (brief), printed `modelSelection` & `workspaceStrategy`, `attachments`. Parallel-chats stop denies 1st launch once: step 1 + active Spine Changes (and `gh pr list --repo TOKYO-BEANS/<name> --json number,title,headRefName,files` if backup PRs exist) answer it -> retry.
8. **Close:** plain reply: job, project, model, new chat's `link` verbatim, any `Assumed:`. Then `t3_thread_organize` `settle`. Open dialog -> no settle; owner action -> pin `❓ `.

**Dry run:** message (after T3 header) starting `intake dry-run:` -> steps 1–5 only (no upload, launch, send, or dialog). Last msg = 1 fenced JSON `{ repo, fit, asked, candidates, sendTo, launch }` (multi-job: array): `repo: null` = unowned; `asked: true|false` (`candidates` = options); `sendTo` = open chat id or `null`; `launch` = planned `t3_thread_launch` args or `null`. Settle. Eval: [intake-setup](intake-setup.md).
