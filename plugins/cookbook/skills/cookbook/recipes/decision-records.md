# Owner decisions & job results: in the owning repo, in words

Why (8 Dec 2026): a sandbox-only Spine job (Lean trial, no PR) kept owner's decision & trial result in a Claude artifact, server evidence folder & Claude memory. Gemini & Codex never open artifacts & read Claude memory only now & then, never writing it, so neither is a record they can rely on; evidence they find only when a repo file names its path. Repo files = only record every model on every machine reads.

- **What:** every owner decision (question as asked, owner's own answer word for word, date, chat id & title) & every job result (what ran, numbers, verdict, evidence path) -> handoff entry of owning repo, in full words that stand w/o any link, chat, or model-private memory. Applies to dialog & prose answers alike, "not now" incl. (recorded as outstanding).
- **Never sole record:** artifact (owner's phone view), chat, Claude memory (Claude-only copy), evidence folder (named by path from entry).
- **Job w/ PR:** entry in that PR (global handoff rule).
- **Job w/o own PR** (sandbox-only trial, research, investigation, consult): entry text goes to first that fits:
  1. Open PR on same subject in owning repo: send full entry text to its chat (`t3_thread_send`) & see it land in its branch (`gh pr view <n> --json files`, read file) before settling.
  2. Follow-up job's first PR: launch it now w/ full entry text in its brief & order to commit it as its `handoff/` entry in its first PR.
  3. Neither: open PR holding only the entry. It is the job's own PR, not a separate handoff PR (global limit counts extra PRs beside a job's PR).
- **Check (Claude chats):** `hooks/owner-answers.mjs`, before `t3_thread_organize` `settle` of own chat: ledger shows owner answered >=1 of this chat's dialogs in a repo (72h) -> stops settle once per new answer w/ count & date; settles again -> passes (why once: entry may sit in another chat's PR, out of hook's sight). Prose answers & results: by rule only.
- **Gemini & Codex:** T3 ACP & Codex run no Claude hooks -> rule holds by text. Both read `~/.claude/CLAUDE.md` in full every task ([gemini](gemini.md), [codex-setup](codex-setup.md)), whose handoff bullet carries this rule.
- **Find a past decision:** owning repo's `handoff/` & `HANDOFF.md` (`rg`, or `gh search code`/`gh api` remotely), then open PR branches. NEVER assume another model can open an artifact or Claude memory.
