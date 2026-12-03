# Add owner-replies output conciseness standard and weekly-lessons reply-length check

**What changed.**
- Added `plugins/cookbook/skills/cookbook/recipes/owner-replies.md` defining the human-facing reply standard across Claude, Codex, and Gemini (owner 3 Dec 2026): plain, phone-scannable English with no arbitrary min/max length caps or rigid format bans — matching detail and shape to context (short summary + phone-openable links for big dumps, `html_preview`/`html_render` for trends/comparisons, compact list/table when it scans faster, full detail when asked or needed), clearly separated from agent-read Spec v2 telegraphic shorthand (`recipes/context-compression.md`), while preserving state-first openings, `AskUserQuestion`/`ask_question` with "Not now", failure/skipped-step/blocker/security reporting, and direct-edit summary/changes/undo (`recipes/agent-changes.md`).
- Linked `recipes/owner-replies.md` from `plugins/cookbook/skills/cookbook/SKILL.md` (`Keep healthy` table), `plugins/cookbook/skills/cookbook/recipes/context-compression.md` (input-vs-output scope split), and `plugins/cookbook/skills/cookbook/recipes/learning-loop.md` (weekly reply-length drift check, explicitly marked as a review signal and never a hard cap).
- Extended `plugins/cookbook/skills/cookbook/scripts/agent-log/digest.mjs` with `LONG_REPLY_CHARS` (1,500-char review spotlight, not a cap), `replyLengthStats()`, and assistant owner-facing reply extraction in `sessionSignals()` (grouped by `message.id`, skipping `tool_use` turns, sidechains, meta records, API errors, and `<synthetic>` placeholders) plus an `## Assistant reply lengths (owner-replies check)` section in `buildDigest()`. Added unit tests in `scripts/agent-log.test.mjs`.
- Updated `plugins/cookbook/compression-manifest.json` after independent semantic and code audit.
- Added the matching global rule bullet to `/home/mk/.claude/CLAUDE.md` (binding Claude, Codex, and Gemini) and refreshed `~/.local/share/claude-cookbook/compression-manifest.json`, with before/after backups saved under `~/.local/share/claude-cookbook/agent-changes/2026-12-03/output-conciseness-1441/`.

**Verification.**
- Independent semantic and code audit (separate `research` subagent) reviewed all Cookbook diffs, `owner-replies.md`, `digest.mjs`, `agent-log.test.mjs`, and `/home/mk/.claude/CLAUDE.md`: 0 HIGH, 2 MEDIUM (synthetic/API-error filtering and empty `message.id` guard in `digest.mjs`), and 5 LOW findings — all 7 fixed and verified.
- `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and `node scripts/context-density-check.mjs --strict` passed on both `plugins/cookbook` (125 files, 0 hard errors, 0 drift, 0 bloat) and `/home/mk/.claude/CLAUDE.md`.
- Full test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs` on the committed branch.
- Post-merge Release Maintenance log: `~/.local/share/claude-cookbook/evidence/2026-12-03-output-conciseness/release-<sha>.log`.

**Outstanding.**
- Refresh the installed Cookbook plugin after merge (`claude plugin marketplace update claude-cookbook` and `claude plugin update cookbook@claude-cookbook`) so the weekly-lessons task runs the updated `digest.mjs` and reads `recipes/owner-replies.md`.

**Dead ends.**
- Initial `sessionSignals()` extraction used `r.message?.id ?? "#i"` without filtering `isApiErrorMessage` / `model === "<synthetic>"` or empty string IDs; independent audit caught both edge cases before manifest lock and tests.

**Evidence.**
- Direct-edit before/after backup (global rules and local compression manifest): `~/.local/share/claude-cookbook/agent-changes/2026-12-03/output-conciseness-1441/`
- Release log: `~/.local/share/claude-cookbook/evidence/2026-12-03-output-conciseness/release-<sha>.log`
