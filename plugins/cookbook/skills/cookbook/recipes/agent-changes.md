# Agent changes: summary, changes, & undo

Owner's yes (27 November 2026; design-interview lesson: "made some changes" w/ short summary, "show changes" toggle, undo): wherever a model/agent changes something people use, provide all 3. Scope: Claude, `claude -p`, Codex, Jev, T3 scheduled tasks; products & our tools; data, files, settings, mail, pages, dashboards.

## The three & checks

1. **Summary:** 1-2 plain lines where person already looks (PR, record, page log, run report): what changed, count, model attribution ("AI fix", "Jev's guess"), plus out-of-diff settings (ruleset, deploy, scheduled task). **Check:** read summary w/o code & state what changed.
2. **Show changes:** Per-item before & after where summary points (commit, log row w/ old & new value of every changed field, file copy, or earlier version). Count alone is NOT a diff. **Check:** pick 1 summary item & find before/after.
3. **Undo:** 1 step named beside summary (button, cmd, `git revert <sha>`) restoring before state. Store ALL before state pre-change: an undo unable to restore 1 field (sort number, earlier reading) is NOT an undo. Person's choice ALWAYS wins over model's. Undo NEVER overwrites post-model human edits. **Check:** test applies change, undoes it, asserts item equals original.

## Each kind

| Kind | Summary | Show changes | Undo |
|---|---|---|---|
| Commits & PRs (AI fix, `sa-*` builds, onboarding) | PR comment/body incl. model's own summary | commit; old setting value in body | `git revert <sha>` & (for AI fix) `no-ai-fix` label, both named in comment |
| Product data changed by model (Jev in product) | record label + page log line | log row: old & new value of every field | per row or per run, on same page |
| Mail, files, notes moved/edited by script | 1 line/run | per-item log: id, from, to | cmd replaying run's log backwards |
| Dashboards & artifacts refreshed by agent | 1 line/run | earlier version kept | republish earlier version |
| Memory, notes, & other non-git files | run report names each file & its copy | before & after copy under `~/.local/share/claude-cookbook/agent-changes/<date>/<task>-<time>/` at file's full path, NEVER overwritten | restore before-copy while file still equals after-copy; else show diff & ask |
| Browser actions on a website | report names each change | page, action, target (NEVER typed value) | named way back on site; none = write on live system -> its stops hold |

**Out of scope:** Changes to no one's data (report-only review comment, model's own context, output-folder report files) & fixed-rule-only changes even when agent-run.

## Cannot be undone

Sent mail, payment, publication, or provider deletion has NO undo -> require summary + preview beforehand (draft, dry run) & ground-rule stops (message to others asks first). An undo that itself deletes unrestorable data asks owner. An undo of a customer-visible change passes that site's visual check ([visual-check](visual-check.md)).

## New work

Any PR adding a model-change surface adds all 3 + undo test; reviewer checks them. 27 November 2026 inventory & gap fixes: `handoff/2026-11-27-agent-changes.md`.
