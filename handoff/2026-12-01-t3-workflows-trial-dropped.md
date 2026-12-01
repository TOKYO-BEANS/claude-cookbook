# 1 December 2026: T3 Code's Beta "Workflows" tried for a week and dropped

**Why.** The owner said yes on 24 November 2026 to a one-week trial of T3 Code's Beta
"Workflows" setting, to see whether a workflow should own a scheduled job instead of a T3
scheduled task. The hope was that it would fix the weak spot that a fixed-time task run more
than ten minutes late is dropped.

**What was tried.** The AgentShield weekly scan, rebuilt as a workflow file in
`~/.t3/workflows` and run beside the unchanged task from 24 November to 1 December: the scan
in a code step (no model) into its own folder, one agent step for the triage with the task's
own prompt, a Monday 09:30 trigger, and an hourly trigger whose code step makes up a missed
week.

**What it showed.**
- A workflow's `daily` trigger drops a run late by more than ten minutes by the same function
  as a scheduled task (read in the app's code), and leaves no failed row, so nothing could
  notice the drop.
- The hourly make-up worked: it ran a missed Monday on 24 November, and after each sleep
  longer than an hour it started 11 to 76 seconds after wake-up. It took about 100 lines of
  code and left 127 empty (`skipped`) runs in a week.
- Both Monday runs on 30 November started on time; no step failed, so the automatic resume of
  a paused run was never exercised.
- The workflow's triage used more tokens in both runs (623,578 and 807,145 input, against the
  task's 488,211 on 23 November and 640,915 on 30 November), and on 30 November it missed a
  new MCP server that the task's summary flagged.

**Decision.** Dropped: no gain over the task and the daily sweep for this job, at more cost
and more code, on a Beta setting. The task keeps the scan.

**What changed.** `recipes/scheduled-runs.md` and `options/keep-healthy.md` record the trial
as weighed. On the laptop: the setting `workflowsEnabled` is off again, and the workflow file
and the trial's scan folder were moved to `~/.local/share/backups/2026-12-01-t3-workflows-trial`.
The task "AgentShield weekly scan" was never changed.

**Verification.** `node scripts/check.mjs` passed; `t3 workflow list` answers "Workflows are
off on this server". Release log: the `sa-release` run of this pull request.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-11-24-t3-workflows-trial/README.md`
(the code readings, the run log, the token counts).

**Outstanding.** None.

**Dead ends.** None beyond the trial itself.
