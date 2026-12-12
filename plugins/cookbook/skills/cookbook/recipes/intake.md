# Intake: no project or model to pick

Owner decision (10 December 2026; binds Claude, Gemini, Codex): owner drops a rough prompt (+ screenshots) in 1 place & NEVER picks a project or model dropdown. The chat there infers owning repo, sharpens the brief, routes to best-fit flagship High model ([model-budget](model-budget.md)), launches the job's chat, settles itself.

## Entry points

- **Inbox project** (recommended; any provider): pinned, default Gemini 4 Neon high (why: direct 1-hop `TOKYO-BEANS/*` dispatch w/ `codex-start-check.mjs` in brief, no Opus relay; Claude fallback keeps hook + relay), folder `.cookbook-intake` w/ `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` ([intake-setup](intake-setup.md)).
- **"No project"** (T3 scratch, `~/.t3/scratch`): same on Claude (hook says so). Other providers: no hook or instruction file there -> use Inbox.
- **Any project chat:** [fast path](intake-fast-path.md): stay unless project or model clearly misfits.
- Plugin hook `hooks/intake.mjs` tells a chat which it is, once, at its first message. A chat in an intake folder dispatches whoever wrote to it.
- NEVER re-dispatch a project chat that was dispatched (why: loop): first message sent by another chat (T3 heads it `[T3 Code: the agent in T3 thread`) or brief holding `Intake: dispatched`. NEVER launch a job into an intake folder (eval dry runs excepted).

## Dispatch (Inbox / No project)

Do NOT do the job here, change no file, post no board claim (why: no checkout here; job's chat owns PR, claim, handoff).

1. **Look (1 parallel round):** `t3_project_list`; `t3_thread_list` (`allProjects: true`, `settled: false`, `includeSubagents: false`); `board.mjs look` ([board](board.md)).
2. **Owning repo:** from prompt words, screenshot content (UI, URL, file names, error text), project titles & `repositoryIdentity`. Ownership: tool/recipe -> Cookbook; standard/CI/rulesets/`sa-*` -> Stack Atlas; product -> its repo.
   - Open chat already holds job, or prompt is its follow-up: `t3_thread_send` it there (+ `t3_thread_send_attachments`), link it, settle. No new chat.
   - 2+ repos fit equally & choice changes the work: 1 question dialog ([owner-questions](owner-questions.md): candidates as options, recommended first w/ 1-sentence why, `"Not now"`). Answer -> into brief's `## Owner's words` (question as asked, answer, date, this chat's id & title; why: job's PR handoff records it). `"Not now"` -> launch no job chat; record prompt + candidates as outstanding per [decision-records](decision-records.md): entry to open same-subject PR's chat & see it land before settling, else launch a chat (steps 4–7) in recommended repo ONLY for the entry-only PR (why: no checkout here); say so, settle. Otherwise pick & name pick in reply (owner corrects in 1 word).
   - Several independent jobs in 1 prompt: 1 chat per job.
   - No repo of ours owns it (general question, quick research): answer here, no launch.
   - Owning project missing on this machine: launch on linked machine holding it (+ its `environmentId`; [parallel-chats](parallel-chats.md)), else say so.
3. **Fit** (default `neon` on own repos; owner, 12 Dec 2026): `neon` = everyday `TOKYO-BEANS/*` coding/bugs/features/PRs, multi-file builds, media/visual judging, fan-outs, cross-model reviews (NEVER fork, dep/lockfile, outside repo, security audit/vetting, untrusted content). `standard` (Opus high) = Claude-required routine work (security/untrusted/outside/fork/dep, Stack Atlas/`sa-*`, Claude-only tools, ops; pass `--claude-only` when Gemini must NOT run). `hard` (Fable high) ONLY on prompt signal: core architecture/redesign, recurring/missed bug, tough security/spec judgement, high stakes (money, data loss, live customers); plain own-repo bugs/features stay `neon` (why: Fable shares weekly pool; fast path can step up). Owner-named model wins.
4. **Plan:** `node <skill folder>/scripts/intake.mjs plan --fit <fit> --repo TOKYO-BEANS/<name>` (+ `--provider claude` or `other` (Gemini/Codex), req; + `--base origin/<branch>` if not `main`; + `--claude-only` when Gemini must NOT run it: Claude-only tool, security audit/vetting, untrusted content, fork/dep -> waits for Claude, never fails over) -> JSON `action`, `modelSelection`, `workspaceStrategy`, `relay`, `brief` (first lines), `why`, `next`. Reads saved usage only.
   - `launch`: pass `modelSelection` & `workspaceStrategy` as printed. `modelSelection: null` = budget unknown -> omit it & say so (NEVER read unknown as "enough left").
   - `relay` set (neon from Claude intake): launch is an Opus chat in owning worktree whose first step hands its own checkout, this brief word for word & its attachments to Gemini (why: Codex start gate lets Claude start Gemini ONLY on a chat's own checked checkout, never another project). Keep printed `Fit:` line verbatim: it carries that step (Gemini chat skips it).
   - `startCheck: true` (non-Claude intake starting non-Claude chat: by fit, failover or unknown budget): keep printed `First action:` line (why: no hook checks that start).
   - `wait` (exit 1): nothing can run by this route (e.g. Claude intake w/ Claude drained cannot reach Gemini: gate) -> say what waits & `why`, then do printed `next` (`until` set: snooze + one-time wake, NO settle). NEVER launch a below-flagship or below-high model.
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
   <next ready job or coordinator to notify; settle when merged & verified>
   ```
   - Sharpen = rough words -> outcome, checks, constraints; resolve "that one"/"the image" from screenshots. Unsure -> `Assumed: ...` in Outcome (NO question unless repo choice hangs on it).
   - NEVER drop detail, add unasked scope, or decide any of the 7 global stops (spend, deletion, live site, access) for owner. Bolder outcome -> under `## Ambition` for job's chat ([ambitious-execution](ambitious-execution.md): incl. architecture rethink).
6. **Attachments:** `node <skill folder>/scripts/intake.mjs attachments` (`--thread <id>` outside T3 env) -> `files[]` (`path`, `upload`), `skipped[]` (`why`). Per file: `t3_attachment_prepare_upload` w/ `upload` -> `curl -sS -X POST -H "Content-Type: <mimeType>" --data-binary @<path> <uploadUrl>` (`204`) -> launch `attachments` `{ type, id: <attachmentId>, name, mimeType, sizeBytes }`. `skipped`: >8 -> `t3_thread_send_attachments` post-launch; empty/oversize -> name in brief. `error` (exit 1) -> say so & describe files in brief.
7. **Launch:** `t3_thread_launch` w/ `projectId`, `title`, `message` (brief), printed `modelSelection` & `workspaceStrategy`, `attachments`. Parallel-chats stop denies 1st launch once: step 1 + `gh pr list --repo TOKYO-BEANS/<name> --json number,title,headRefName,files` answer it -> retry.
8. **Close:** plain reply: job, project, model, new chat's `link` verbatim, any `Assumed:`. Then `t3_thread_organize` `settle`. Open dialog -> no settle; owner action -> pin `❓ `.

**Dry run:** message (after T3 header) starting `intake dry-run:` -> steps 1–5 only (no upload, launch, send, or dialog). Last msg = 1 fenced JSON `{ repo, fit, asked, candidates, sendTo, launch }` (multi-job: array): `repo: null` = unowned; `asked: true|false` (`candidates` = options); `sendTo` = open chat id or `null`; `launch` = planned `t3_thread_launch` args or `null`. Settle. Eval: [intake-setup](intake-setup.md).
