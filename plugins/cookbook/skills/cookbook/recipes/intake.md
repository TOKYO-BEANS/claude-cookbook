# Intake: no project or model to pick

Owner decision (10 December 2026; binds Claude, Gemini, Codex): owner drops a rough prompt (+ screenshots) in 1 place & NEVER picks a project or model dropdown. The chat there infers owning repo, sharpens the brief, routes to best-fit flagship High model ([model-budget](model-budget.md)), launches the job's chat, settles itself.

## Entry points

- **Inbox project** (recommended; any provider): pinned, default Opus high, folder marked `.cookbook-intake` w/ own `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` ([intake-setup](intake-setup.md)).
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
3. **Fit** (default `standard`; unsure -> `standard`): `hard` ONLY on a signal in the prompt: architecture or redesign of a core, a bug that came back or whose cause earlier tries missed, tough security/spec judgement, high stakes (money, data loss, live customers). A plain bug report or feature is `standard` however vague (why: Fable shares the weekly pool; job's chat can still step up by fast path). `neon` = fit `TOKYO-BEANS/*` multi-file/broad-context build, native video/audio/PDF/visual judging, parallel fan-out, cross-model review (NEVER fork, dep, outside repo, untrusted content). Owner-named model overrides fit.
4. **Plan:** `node <skill folder>/scripts/intake.mjs plan --fit <fit> --repo TOKYO-BEANS/<name>` (+ `--provider other` when this chat is not Claude; + `--base origin/<default branch>` when not `main`; + `--claude-only` for a job Gemini must NOT run: Claude-only tool, untrusted content, fork or dep, so it waits for Claude & never fails over; needs `--provider`) -> JSON `action`, `modelSelection`, `workspaceStrategy`, `relay`, `brief` (first lines), `why`, `next`. Reads saved usage only.
   - `launch`: pass `modelSelection` & `workspaceStrategy` as printed. `modelSelection: null` = budget unknown -> omit it & say so (NEVER read unknown as "enough left").
   - `relay` set (neon from Claude intake): launch is an Opus chat in owning worktree whose first step hands its own checkout, this brief word for word & its attachments to Gemini (why: Codex start gate lets Claude start Gemini ONLY on a chat's own checked checkout, never another project). Keep printed `Fit:` line verbatim: it carries that step (Gemini chat skips it).
   - `startCheck: true` (non-Claude intake starting Gemini, by fit or by failover when Claude is drained): keep printed `First action:` line (why: no hook checks that start).
   - `wait` (exit 1): nothing can run by this route (e.g. Claude intake w/ Claude drained cannot reach Gemini: gate) -> say what waits & `why`, then do printed `next` (`until` set: snooze + one-time wake, NO settle). NEVER launch a below-flagship or below-high model.
   - `error` (exit 1): wrong input -> fix per `why`.
5. **Brief** (hook denies an intake launch lacking any of first 3 lines, `## Outcome`, or quoted `## Owner's words`; by hand: `intake.mjs lint < brief`):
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
   - Sharpen = rough words -> outcome + checks + constraints; resolve "that one"/"the image" from screenshots. Unsure reading -> `Assumed: ...` line in Outcome (NEVER a question for it unless repo choice hangs on it).
   - NEVER drop a detail, add scope owner did not ask, or decide any of the 7 global stops (e.g. spend, deletion, live site, access) for the owner. Bolder outcome -> name it under `## Ambition` for job's chat to raise ([ambitious-execution](ambitious-execution.md): incl. permission to rethink architecture).
6. **Attachments:** `node <skill folder>/scripts/intake.mjs attachments` (`--thread <id>` outside T3 env) -> `files[]` (`path`, `upload`), `skipped[]` (`why`). Per file: `t3_attachment_prepare_upload` w/ its `upload` -> `curl -sS -X POST -H "Content-Type: <mimeType>" --data-binary @<path> <uploadUrl>` (expect `204`) -> launch `attachments` entry `{ type, id: <attachmentId>, name, mimeType, sizeBytes }`. `skipped`: beyond 8 per launch -> `t3_thread_send_attachments` after launch; empty or over size -> name in brief. `error` set (exit 1) -> say so & describe files in brief.
7. **Launch:** `t3_thread_launch` w/ `projectId`, `title` (short job title), `message` (brief), printed `modelSelection` & `workspaceStrategy`, `attachments`. Parallel-chats stop denies first launch once: step 1 + `gh pr list --repo TOKYO-BEANS/<name> --json number,title,headRefName,files` answer it -> repeat call.
8. **Close:** reply in plain words: job, project, model, new chat's `link` verbatim, any `Assumed:`. Then `t3_thread_organize` `settle`. Open dialog -> no settle; owner action needed -> pin `❓ `.

**Dry run:** message whose text (after any T3 header line) starts `intake dry-run:` -> steps 1–5 only: no upload, launch, send, or question dialog. Last message = 1 fenced JSON object `{ repo, fit, asked, candidates, sendTo, launch }` (several jobs: array of them): `repo: null` = no repo owns it; `asked: true|false` = a question would be needed (`candidates` = its options); `sendTo` = id of open chat that would get it, else `null`; `launch` = planned `t3_thread_launch` arguments, else `null`. Then settle. Eval: [intake-setup](intake-setup.md).
