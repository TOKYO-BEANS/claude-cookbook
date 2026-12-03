# Codex as a second model

Codex (OpenAI's coding agent) runs in T3 Code beside Claude on owner's ChatGPT account. Narrow job: second opinion on our own work from a non-Claude model.

- **Use for:** Design, plan, or diagnosis; second review of our own risky change (beside `ai-review` job, never instead of it); cross-check when two Claude answers disagree. Reads & reports (brief says "change no file"). Asking it = consult: when, brief, allowed inputs -> [codex-consult](codex-consult.md).
- **Where it may start:** ONLY in a checkout whose instruction files match the reviewed ones of an owner's repo (because Codex auto-loads every `AGENTS.md` & `AGENTS.override.md` on its path before reading our rules). Before every start, run in checkout: `node <skill folder>/scripts/codex-start-check.mjs <repo>` (`<repo>` = plain repo name from task, NEVER from checkout). Compares every disk `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `GEMINI.md` and every file under `.codex`, `.gemini`, `.agents`, `.agent`, `_agents`, or `_agent` against GitHub default head of `TOKYO-BEANS/<repo>` (skipping registered linked worktrees under top-level `.claude/worktrees` only when reviewed root `.gitignore` or `.geminiignore` ignores them, matching Gemini/Antigravity's ignore-respecting scan):
  - exit 0 (`start Codex here: yes`): start it.
  - exit 3 (yes + `not main's version`): marketplace clone Codex reads Cookbook from is behind `main`. Start only if piece leans on no page changed since, or update plugin first (`stack-updates` says when owner is needed).
  - exit 1 (`start Codex here: no` + reason): do NOT start Codex. Route to `cookbook:review` subagent. For "not in the checkout's object files": `git fetch origin`, then re-check. Any failed step = no.
- **Hook:** Before T3 starts any non-Claude agent, plugin hook runs check and denies call unless it passes. Brief must carry one line `Repository: TOKYO-BEANS/<repo>`. Codex runs in this thread's own checkout: no `isolation: "worktree"`, other project, or other machine. Outside hook reach: [codex-setup](codex-setup.md).
- **Start it:** `orchestrator_capabilities` once/thread, then `delegate_task` with `target: { providerInstanceId: "codex", model }` (`gpt-5.6-sol` or `gpt-6-astra`) and:
  - `runtimeMode: "full-access"` (unattended): ONLY a consult on owner's own repos after [codex-limits](codex-limits.md) checks & start check. Because only brief stops writes, limits-page audit is mandatory.
  - `runtimeMode: "approval-required"` (supervised, read-only sandbox): anything else.
- **Owner's yes** to unattended mode: 17 November 2026; details & mode effects -> [codex-decisions](codex-decisions.md).
- **NEVER on text from outside** (supervised or not): fork PR, issue, web page, or dependency code -> `cookbook:review` subagent.
- **Not for:** Session itself, `sa-*` workflows, edits, merges, deploys. Verdict is one more input: merge condition & stops unchanged; model judgement never clears a security finding.
- **Brief:** Carries task, files, `Repository:` line, report shape — NOT rules (Codex reads them itself). An agent's answer is never the owner's yes.
- Rules/tools origin, model route, proof: [codex-setup](codex-setup.md).
