# Security review threads on a pull request

Rule ([ci-releases](ci-releases.md)): NO merge while a GitHub security review thread is open. Below: how to read threads & what merge cmds do.

Status: GitHub AI scanning was **turned off on 17 November 2026** by owner for cost (proof: [security-costs](security-costs.md)). Rule still holds for every open thread; a new thread means it is back on -> say so.

- **What they are:** `github-advanced-security` reviews each push & posts diff-line review threads (e.g. `"Prompt injection risk"`, `"Excessive agency risk"`), ~1 round/push, 1-2 min after push. NEVER closes a thread & gives NO alert to look up. Older-commit threads stay as-is when a later commit meets them.
- **Read them:** `gh api --paginate repos/<owner>/<repo>/pulls/<n>/comments`. First comment lacks `in_reply_to_id`. Replies set `in_reply_to_id` to it. `original_commit_id` is the thread's commit. `gh pr view --json comments` shows PR comments only, NEVER these threads; `gh pr view` has NO `reviewThreads` field.
- **Fix:** Push commit, then reply starting w/ `Fixed in <commit>` (7-40 chars of a PR commit later than thread's). Next push's review checks fix (remaining findings return as new threads). Thread on head has no later commit -> fix NEEDS a new push & new round.
- **Before disputing:** Run 1 Codex consult ([codex-consult](codex-consult.md)) w/ finding, code, & why it looks wrong. Codex agrees -> fix. Codex disagrees -> put verdict in owner's question. A consult NEVER answers a thread.
- **Not fixing (dispute / accepted risk / follow-up):** Owner's decision. Ask via question dialog (1/thread or 1/group w/ recommendation). Write `Owner's yes (<date>): <the owner's words>` in each thread ONLY after the yes (`16 November 2026` or `2026-11-16`). Gate counts it ONLY from a GitHub-listed org owner. Gate **cannot tell who typed a reply**, so writing either reply (`Fixed in` or `Owner's yes`) w/o its ground is a rule breach, NOT a way through.
- **Gate:** `merge-when-green.sh`, standard's `merge-when-green`, & `sa-release` call Stack Atlas `scripts/workflows.mjs ai-review --gate` w/ threads, PR commits, owners, & head (runs ONLY from Stack Atlas `main` clone). Threads are read last before merge; merge names that exact head; refusal prints open thread IDs.
- **Late thread:** Merge cmds re-read threads post-merge & print `{"threadsAfterMerge":{"new":[...]}}`. `merge-when-green.sh` exits `4`; `sa-release` ends w/ `unknown`. Open finding for owner: NEVER dismiss & NEVER undo merge. `unreadable` -> read threads by hand.
- **Manual `gh pr merge`:** Runs same gate first & `new-threads` after (cmds in Stack Atlas `docs/claude-code.md`).
