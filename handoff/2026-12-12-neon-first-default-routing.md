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

- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs` (`selectTeammate`):**
  - Switched `preferredTeammate: "auto"` on `TOKYO-BEANS/*` repos to Neon-first (`gemini` whenever Gemini has fresh capacity, across all lanes including lane 0) with automatic failover to Claude when Gemini is drained or unavailable.
  - Preserved strict Claude ownership for non-`TOKYO-BEANS/*` repos and `preferredTeammate: "claude"` slices (hard tasks, security audits/checks, `sa-*`, untrusted vetting), plus bidirectional quota failover.
- **`plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`:**
  - Updated `line()` and `advice()` default output to advertise Neon-first for everyday `TOKYO-BEANS/*` work alongside Opus high (Claude/ops/untrusted) and Fable high (hard jobs while `decision.fable.available`), while preserving the `FITS` API (`standard|hard|neon`), `byFit` contract, no-figure hook privacy invariant, and bidirectional failover.
- **`plugins/cookbook/skills/cookbook/scripts/intake.mjs` & `plugins/cookbook/hooks/intake-lib.mjs`:**
  - Updated `INBOX_TEXT`, `INTAKE_NOTE`, and `FAST_NOTE` so everyday `TOKYO-BEANS/*` work defaults to `--fit neon`, Claude/ops/security/untrusted stays `--fit standard`, hard jobs use `--fit hard`, and Gemini/Codex Inbox chats explicitly pass `--provider other` and run `intake.mjs lint` before launch.
  - Left `hooks/codex-start-gate-lib.mjs` strictly untouched (no security gate loosened; owner's 10 December 2026 decision to keep the gate stands).
- **Cookbook recipes & manifest:**
  - Updated `recipes/model-budget.md`, `recipes/model-budget-setup.md`, `recipes/gemini.md`, `recipes/gemini-teaming.md`, `recipes/intake.md`, `recipes/intake-fast-path.md`, `recipes/intake-setup.md`, and `recipes/work-queue.md` to Spec v2, ran mechanical density check and independent semantic audit, and refreshed `plugins/cookbook/compression-manifest.json`.
- **Unit tests:**
  - Updated `scripts/work-queue.test.mjs` and `scripts/model-budget.test.mjs` for Neon-first `auto` lane selection, `preferredTeammate: "claude"` and external-repo Claude enforcement, Gemini-unknown/drained fallback to Claude, and Neon-first `line()`/`advice()` wording.
- **Live Spine config (to be applied immediately after merge, with `agent-changes` before/after backups):**
  - Update `/home/agent/.claude/CLAUDE.md` line 38 with the 12 December 2026 Neon-first everyday routing directive (backup saved under `~/.local/share/claude-cookbook/agent-changes/2026-12-12/neon-first-default-routing/`).
  - Update Spine `~/.t3/userdata/settings.json` (`defaultModelSelection` -> `antigravity` `gemini-4-neon` high, `fallbackModelSelection` -> `claudeAgent` `claude-opus-5-5` high, with backup saved in the same `agent-changes` folder) and update verified `TOKYO-BEANS/*` projects plus `Inbox` to default to `gemini-4-neon` high via `t3_project_update` (keeping `Stack-Atlas` and `Spine server smoke test` on `claude-opus-5-5` high for security/standards and non-repo work).
  - Re-run `intake.mjs setup /home/agent/work/inbox` so Inbox's `CLAUDE.md`, `AGENTS.md`, and `GEMINI.md` match the updated instructions.

## Verification

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: verified clean (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`).
- Independent Spec v2 semantic audit + code review (`research` subagent, two rounds): round 1 found 0 HIGH, 3 MEDIUM, 4 LOW; all fixed and re-audited to PASS (recorded on PR).
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs`: recorded on PR.
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-12-neon-first-default-routing/release-<sha>.log`.

## Outstanding

- Mirror the updated `/home/agent/.claude/CLAUDE.md` line 38 to `TOKYO-BEANS/machine-setup` (`claude/CLAUDE.md`) and sync laptop (`mk-ThinkPad-T14-Gen-4`) `/home/mk/.claude/CLAUDE.md` plus verified laptop `TOKYO-BEANS/*` project defaults (keeping laptop global default on Opus high for untrusted checkouts and `Stack-Atlas` on Opus high) once the laptop is online.
- Re-run the live Intake eval (`recipes/intake-setup.md`, `~/.local/share/claude-cookbook/intake/eval.json`) on Neon-first Inbox when convenient to verify fit expectations on all private eval cases.

## Dead ends

- Loosening `hooks/codex-start-gate-lib.mjs` to allow Claude threads to launch Gemini into fresh worktrees: not done (would weaken a security gate and reverse the owner's 10 December 2026 decision to keep the gate; setting `Inbox` and everyday `TOKYO-BEANS/*` projects to Neon high removes the relay hop cleanly while keeping `codex-start-check.mjs` in the brief).

## Evidence

- Depot sandbox test run, CI checks, and AI review recorded on PR.
- Live Spine `CLAUDE.md` & T3 settings backup: `~/.local/share/claude-cookbook/agent-changes/2026-12-12/neon-first-default-routing/`
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-12-neon-first-default-routing/release-<sha>.log`
