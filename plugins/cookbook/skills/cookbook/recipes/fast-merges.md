# Fast merges

## Primary: Spine Change landing (`TOKYO-BEANS/*`)

- **Pre-push tests (USD 0/run):** run `node /home/agent/work/spine/bin/spine-sandbox.mjs --push <dir>` (omit `-- <command>` so Spine's allowlisted suite runs) in background; check `node scripts/check.mjs --room` first here (0.1s).
- **Submit & sync:** `node /home/agent/work/spine/bin/spine.mjs bridge submit --repo TOKYO-BEANS/<repo> --repo-dir <dir> --title "..." --intent "..." --wait --json` -> `bridge sync --push-mirror --mirror-remote origin --mirror-branch spine-mirror/main --json` -> deploy + `release-maintenance`.
- **Handoff entry in the job's own Change** (`handoff/YYYY-MM-DD-short-name.md`; `node scripts/new-handoff.mjs <slug> "<title>"` here). Fix whole class of finding in 1 commit; NEVER weaken checks or bypass security findings.

## Warm backup (explicit GitHub PRs only)

Measured over 3.3 days (22 November 2026): CI takes 1.5–6 min, 1-round PR 5 min open-to-merge, >50% of session clock waited on background tasks & hand-written `sleep` loops, and 2nd-round PRs took 47% of open-to-merge time. Rules below cut waits on explicit backup PRs; NONE changes [the merge condition](ci-releases.md).

- **Merges queue:** pushes cancel running `main` CI. `merge-when-green.sh` waits for it; hand merges & CI re-runs MUST check first. Fresh CI (when release check says `stale checks only`): `node ~/.codex/release-maintenance/claude/rerun-ci.mjs <Repo> <sha>` (refuses while branch has a run in progress). NEVER run bare `depot ci rerun`.
- **Background merge scripts:** launch `merge-when-green.sh` & `after-merge.sh` via Bash `run_in_background` w/ long timeout, write handoff entry meanwhile, wait for completion notification. NEVER poll w/ `sleep` & `gh` (why: 200–300 loops in 47 sessions; 2 foreground `after-merge.sh` runs hit 600s Bash limit). If T3 restart kills task, read script log/verdict line instead of starting a loop.
- **No high/medium finding ends rounds:** merge. Put low findings in a follow-up PR (as after last round; may be next change to same repo) — NEVER open a new round on this PR. ONLY rounds w/ a high or medium finding count toward budget of 3. Exceptions: security finding of ANY severity (MUST fix, [ci-releases](ci-releases.md)) or finding in a review thread ([review-threads](review-threads.md)).
- **Fix whole class of finding:** before pushing, scan rest of file & change for same mistake & fix all in 1 commit. Sibling finding in next round = same failure twice -> rethink change, don't patch next line (why: 1 PR in week to 30 November 2026 took 17 reviews this way).
- **Merge `main` ONLY for real conflicts:** rulesets don't require up-to-date branch, so merging `main` creates new head, triggers new CI & needs new review for nothing. Exception (this repo): merge `main` if it changed `SKILL.md` or a page this PR edits (why: 2 changes can each fit a limit & break it together).
- **Check room before push** (this repo): `node scripts/check.mjs --room` prints room left in `SKILL.md` & pages within 150 bytes of limit (0.1s; catches byte-limit failures before sandbox-run & CI, but is NOT a test suite).
- **Handoff entry in job's own PR** (owner, 22 November 2026), naming release log the run will write. Separate handoff PR ONLY if:
  1. Release check fails or owner answer arrives post-merge (max 1/repo/day), OR
  2. Repo's FIRST onboarding onto Stack Atlas standard (owner, 27 November 2026; NO other case) — that PR may hold ONLY standard's own files, so entry goes in separate post-merge PR (exempt from 1/repo/day limit). Upgrades & all other jobs keep entry in job's PR.
  - Here: `node scripts/new-handoff.mjs <slug> "<title>"` writes 5-part entry.
- **Background pre-push tests:** start sandbox-run w/ `run_in_background`, write PR text meanwhile, push ONLY after exit 0. NEVER pipe output to `tail`/`grep` w/o `set -o pipefail` (why: exit code becomes pipe's -> 31 failing runs read as passes).
- **Batch T3 tool loading:** 1 `ToolSearch` w/ `select:` for all needed T3 tools (PR set: `link_pull_request`, `watch_pull_request`, `unwatch_pull_request`, `t3_thread_organize`), NOT 1 call/tool (why: median 6 calls/session).
- **Ask owner once/job:** group decisions in 1 dialog (<=4 questions, each w/ "not now"): [owner-questions](owner-questions.md).
