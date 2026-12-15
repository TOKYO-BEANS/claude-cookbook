# Owner decisions & job results: in the owning repo, in words

Why (8 Dec 2026): a sandbox-only Spine job (Lean trial, no PR) kept owner's decision & trial result in a Claude artifact, server evidence folder & Claude memory. Gemini & Codex never open artifacts & read Claude memory only now & then, never writing it, so neither is a record they can rely on; evidence they find only when a repo file names its path. Repo files = only record every model on every machine reads.

- **What:** every owner decision (question as asked, owner's own answer word for word, date, chat id & title) & every job result (what ran, numbers, verdict, evidence path) -> handoff entry of owning repo, in full words that stand w/o any link, chat, or model-private memory. Applies to dialog & prose answers alike, "not now" incl. (recorded as outstanding).
- **Never sole record:** artifact (owner's phone view), chat, Claude memory (Claude-only copy), evidence folder (named by path from entry).
- **Job w/ Spine Change (or backup PR):** entry in that Change (global handoff rule).
- **Job w/o own Change** (sandbox-only trial, research, investigation, consult): entry text goes to first that fits:
  1. Active Spine Change (or open backup PR) on same subject in owning repo: send full entry text to its chat (`t3_thread_send`) & see it land in its branch before settling.
  2. Follow-up job's first Change: launch it now w/ full entry text in its brief & order to commit it as its `handoff/` entry in its first Spine Change.
  3. Neither: land a Spine Change (`spine bridge submit --wait` + `spine-mirror/main`) holding only the entry. It is the job's own Change, not a separate handoff Change (only use a GitHub PR if the owner explicitly requested a backup PR).
- **Check (Claude chats):** `hooks/owner-answers.mjs`, before `t3_thread_organize` `settle` of own chat: ledger shows owner answered >=1 of this chat's dialogs in a repo (72h) -> stops settle once per new answer w/ count & date; settles again -> passes (why once: entry may sit in another chat's Change, out of hook's sight). Prose answers & results: by rule only.
- **Gemini & Codex:** T3 ACP & Codex run no Claude hooks -> rule holds by text. Both read `~/.claude/CLAUDE.md` in full every task ([gemini](gemini.md), [codex-setup](codex-setup.md)), whose handoff bullet carries this rule.
- **Find a past decision:** owning repo's `handoff/` & `HANDOFF.md` (`rg`, or `gh search code`/`gh api` remotely), then active Spine Change branches. NEVER assume another model can open an artifact or Claude memory.
