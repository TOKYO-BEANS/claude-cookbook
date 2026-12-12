# Switch everyday own-repo work to Neon-first (12 December 2026)

## Owner decision (12 December 2026)

- **Source chat:** `8e498570-f595-4865-9a93-c314659ae4bd` ("Clarify Inputs for Done Threads"), following analysis in `e63a7810-5500-4f5e-b115-e0cb334acaa6` ("Neon Versus Claude Selection").
- **Context:** Audit of the 97 threads created on Spine since the 10 December 2026 fit-first rollout showed Claude Opus 5.5 high taking 71 threads (73%: 48 top-level + 23 subagents/delegates) versus 26 for Gemini 4 Neon high (27%: 21 top-level + 5 subagents/delegates), because `standard` (Opus) was the default fit, all 14 T3 projects defaulted to Opus, `work-queue.mjs` reserved lanes 0–1 for Claude whenever Claude was on pace, and `codex-start-gate` required a relay or Claude fallback when Claude threads launched fresh worktrees.
- **Question as asked (`ask_question`):**
  > "1. Model default (Neon vs Claude): Should we switch everyday work on your own repos to Gemini Neon first? Option 1 wins because it uses Gemini's spare weekly headroom and eases pressure on Claude's weekly pace while keeping Claude for hard tasks, security checks, and Claude-only tools; keeping Opus-first preserves Claude's built-in checks on routine edits and avoids using Gemini's weekly cap early."
- **Options offered:**
  1. `"(Recommended) Switch everyday repo work to Neon-first"`
  2. `"Keep Claude Opus-first as default"`
  3. `"Not now"`
- **Owner's answer (verbatim):**
  > "(Recommended) Switch everyday repo work to Neon-first"

## What changed

- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs` (`selectTeammate`, `pickNextSlice`, CLI `next`):**
  - Switched `preferredTeammate: "auto"` on `TOKYO-BEANS/*` repos to Neon-first (`gemini` whenever Gemini has fresh capacity, across all lanes including lane 0) with automatic failover to Claude when Gemini is drained or unavailable.
  - Added `--caller auto|claude|gemini` (default `auto`) so a Claude work-queue lane closing and refilling a fresh worktree passes `--caller claude` and receives a Claude launch hint instead of a Gemini launch hint that `codex-start-gate` denies.
  - Preserved strict Claude ownership for non-`TOKYO-BEANS/*` repos and `preferredTeammate: "claude"` slices (hard tasks, security audits/checks, `sa-*`, untrusted vetting), plus bidirectional quota failover.
- **`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`:**
  - Updated `line()` and `advice()` default output to advertise Neon-first for everyday `TOKYO-BEANS/*` work alongside Opus high (Claude/ops/untrusted) and Fable high (hard jobs while `decision.fable.available`), while preserving the `FITS` API (`standard|hard|neon`), `byFit` contract, no-figure hook privacy invariant, and bidirectional failover.
- **`plugins/cookbook/skills/cookbook/scripts/intake.mjs` & `plugins/cookbook/hooks/intake-lib.mjs`:**
  - Updated `INBOX_TEXT`, `INTAKE_NOTE`, and `FAST_NOTE` so everyday `TOKYO-BEANS/*` work defaults to `--fit neon`, Claude/ops/security/untrusted stays `--fit standard`, hard jobs use `--fit hard`, and Gemini/Codex Inbox chats explicitly pass `--provider other` and run `intake.mjs lint` before launch.
  - Left `hooks/codex-start-gate-lib.mjs` strictly untouched (no security gate loosened; owner's 10 December 2026 decision to keep the gate stands).
- **Cookbook recipes & manifest:**
  - Updated `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/gemini.md`, `recipes/gemini-teaming.md`, `recipes/intake.md`, `recipes/intake-fast-path.md`, `recipes/intake-setup.md`, and `recipes/work-queue.md` to Spec v2, ran mechanical density check and independent semantic audit, and refreshed ONLY those 8 entries in `plugins/cookbook/compression-manifest.json` (preserving original `updated_at` dates on all untouched entries).
- **Unit tests:**
  - Updated `scripts/work-queue.test.mjs` and `scripts/model-budget.test.mjs` for Neon-first `auto` lane selection, `--caller claude|gemini` handling and invalid-caller rejection, `preferredTeammate: "claude"` and external-repo Claude enforcement, Gemini-unknown/drained fallback to Claude, and Neon-first `line()`/`advice()` wording.
- **Live Spine config (to be applied immediately after merge, with `agent-changes` before/after backups):**
  - Update `/home/agent/.claude/CLAUDE.md` line 38 with the 12 December 2026 Neon-first everyday routing directive (backup saved under `~/.local/share/claude-cookbook/agent-changes/2026-12-12/neon-first-default-routing/`).
  - Keep Spine global `defaultModelSelection` and `fallbackModelSelection` on `claudeAgent` `claude-opus-5-5` high (safe if an outside/untrusted checkout is added later; `Inbox` also stays Opus high so Claude's `PreToolUse` brief check stays enforced, and `Stack-Atlas` stays Opus high for security/standards), and update verified `TOKYO-BEANS/*` repo projects to default to `antigravity` `gemini-4-neon` high via `t3_project_update` (backup of `~/.t3/userdata/settings.json` saved in the same `agent-changes` folder).
  - Re-run `intake.mjs setup /home/agent/work/inbox` so Inbox's `CLAUDE.md`, `AGENTS.md`, and `GEMINI.md` match the updated instructions.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: verified clean (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`).
- Live Intake eval on Spine (12 December 2026, Opus high Inbox dry runs reading the branch's updated `intake.md` and `intake.mjs`; 4/4 matched repo, fit, and brief lint; 3/4 within the 90 s dry-run latency budget, `hard` case at 91.0 s / +1.0 s; all chats settled):
  - Plain own-repo mobile bug -> right repo, `fit: "neon"` (Opus relay -> Gemini 4 Neon high), 60.6 s.
  - Own-repo recipe request -> `TOKYO-BEANS/claude-cookbook`, `fit: "neon"` (Opus relay -> Gemini 4 Neon high), 60.6 s.
  - CI/security required-checks rule -> `TOKYO-BEANS/Stack-Atlas`, `fit: "standard"` (Opus 5.5 high), 75.4 s.
  - Recurring server-token root-cause bug -> `TOKYO-BEANS/spine`, `fit: "hard"` (Fable 5.2 high), 91.0 s (+1.0 s over 90 s dry-run budget).
- Independent Spec v2 semantic audit + code review (`research` subagent): round 1 found 0 HIGH, 3 MEDIUM, 4 LOW; all fixed and re-audited to PASS; round 2 audited all 5 PR #374 AI-review fixes (`--caller`, Opus-default Inbox/global safety, manifest date preservation, eval proof) to PASS.
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs`: recorded on PR.
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-12-neon-first-default-routing/release-<sha>.log`.

## Outstanding

- Mirror the updated `/home/agent/.claude/CLAUDE.md` line 38 to `TOKYO-BEANS/machine-setup` (`claude/CLAUDE.md`) and sync laptop (`mk-ThinkPad-T14-Gen-4`) `/home/mk/.claude/CLAUDE.md` plus verified laptop `TOKYO-BEANS/*` project defaults (keeping laptop global default, `Inbox`, and `Stack-Atlas` on Opus high) once the laptop is online.

## Dead ends

- Loosening `hooks/codex-start-gate-lib.mjs` to allow Claude threads to launch Gemini into fresh worktrees: not done (would weaken a security gate and reverse the owner's 10 December 2026 decision to keep the gate; Claude work-queue refills pass `--caller claude` instead).
- Moving `Inbox` project default from Opus high to Gemini 4 Neon high: reverted after PR #374 AI review (Antigravity ACP runs no `PreToolUse` hooks, so moving Inbox would drop the enforced brief check without explicit owner approval; keeping Inbox on Opus keeps the hook enforced while dispatching everyday `TOKYO-BEANS/*` jobs to Neon via the verified 1-turn relay).

## Evidence

- Depot sandbox test run, CI checks, and AI review recorded on PR.
- Live Spine `CLAUDE.md` & T3 settings backup: `~/.local/share/claude-cookbook/agent-changes/2026-12-12/neon-first-default-routing/`
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-12-neon-first-default-routing/release-<sha>.log`
