# Unified never-repeat-yourself learning loop across Claude Code, Gemini (Antigravity), and Codex

**Owner decision (9 December 2026, thread `60a04645-e5e5-4da5-ab77-1894db052c26`).** Owner approved building a permanent, unified "never repeat yourself" learning loop covering all AI teammates (Claude Code, Gemini/Antigravity, and Codex) so standing preferences and corrections are promoted immediately to shared checks/rules rather than left as one-time chat notes.

**What changed.**
- `plugins/cookbook/skills/cookbook/scripts/agent-log/archive.mjs`:
  - Added `ensurePrivateDir(dir, stopAt)` with destination containment checks so every created directory up to `dest` (including provider subdirectories) is hardened to `0700` while refusing path traversal outside `dest`.
  - Verified live Antigravity/Gemini transcript archiving (`~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain/*/.system_generated/logs/transcript.jsonl` only; `lstat`/symlink checks; `agentshield/sanitize.mjs` redaction; zstd compression; `0700`/`0600` permissions) and confirmed `~/.local/bin/agent-log-nightly.mjs` dynamically loads `archive.mjs` from the installed `cookbook@claude-cookbook` plugin copy.
- `plugins/cookbook/skills/cookbook/scripts/agent-log/digest.mjs`:
  - Unified Monday's Weekly Lessons digest across **Claude Code (`claude`), Gemini/Antigravity (`antigravity`), and Codex (`codex`)** sessions with explicit provider tagging in the header breakdown, reply-length outliers, standing directives, and per-session headings.
  - Added Codex rollout JSONL parsing (`session_meta` project/id/subagent detection, `response_item` and legacy tool calls/outputs including `local_shell_call_output`, exit-0 guards, `event_msg` user/agent deduplication, and `rollout-<timestamp>-` prefix stripping so distinct Codex sessions never collapse under a shared prefix).
  - Added deterministic owner standing-directive detection (`STANDING_DIRECTIVE_PATTERNS`, `matchStandingDirectives()`, `standingDirectives()`, and the `## Owner standing directives (never-repeat-yourself check)` section matching `"make sure"`, `"always"`, `"remember"`, `"never"`, `"from now on"`, and `"don't repeat"`).
  - Deduplicated recurring errors and directive session counts by full session ID rather than truncated 8-char prefixes; resolved relative CLI paths via `resolve(process.argv[1])`; filtered automated T3 Code PR-watch, merge, delegate-completion, server-restart, auto-resume, environment-link, and `# AGENTS.md instructions` harness notices out of `HARNESS_PREFIX`.
- `plugins/cookbook/skills/cookbook/recipes/learning-loop.md` and `plugins/cookbook/compression-manifest.json`:
  - Documented the immediate "Never repeat yourself" 3-tier shared promotion rule binding Claude Code, Gemini (Antigravity), and Codex equally (1: shared mechanical check/test/CI/hook, 2: shared instruction file/recipe/skill + matching Claude hook when helpful, 3: owning repo handoff with optional Claude memory mirror, never memory alone).
  - Documented how `~/.local/bin/agent-log-nightly.mjs` syncs with the updated `archive.mjs` on plugin update and updated the digest description for all three providers plus standing directives.
  - Updated only `skills/cookbook/recipes/learning-loop.md` in `compression-manifest.json` after independent Spec v2 semantic audit.
- `scripts/agent-log.test.mjs`:
  - Added unit tests (zero executable `/tmp` shims) covering Claude + Antigravity + Codex unified digest parsing, provider tagging, standing-directive cues, Codex subagent skipping, exit-0 non-error guards, distinct rollout session IDs, harness-prefix filtering, intermediate `0700` dir hardening, and destination containment checks.

**Local backfill audit (private on disk, not committed).**
- Ran live `archive.mjs` (`195` newly archived transcripts, `217` unchanged, all credential shapes masked) and 14-day `digest.mjs` (`316` sessions unified across providers) and scanned recent repo handoffs.
- Wrote the full private report to `~/.local/share/agent-log/reviews/2026-12-09-owner-directives-backfill.md` (`0600`), identifying 5 unpromoted or partially promoted directives (multi-lane thread chaining, Gemini proactive parallelism without `/swarm`, automated check-wait fallback without asking the owner, cross-machine `ops` delegation recipe, and a proposed 1-line global `CLAUDE.md` rule addition).

**Verification.**
- Independent Spec v2 semantic audit and code review (`research` subagent): identified 1 HIGH (Codex `rollout-` session ID truncation collapsing recurring errors), 3 MEDIUM (Codex exit-0 plain-text/JSON error false positives, `ensurePrivateDir` containment guard, and `learning-loop.md` Spec v2 wording/privacy/tier-3 alignment), and 2 LOW groups — all fixed and re-tested.
- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and full `npm test` in Depot sandbox passed (recorded in PR Evidence).

**Outstanding.**
- After merge: refresh installed Cookbook plugin (`claude plugin marketplace update claude-cookbook && claude plugin update cookbook@claude-cookbook`) so `~/.local/bin/agent-log-nightly.mjs` picks up the merged `archive.mjs`, and run release maintenance.
- Follow-up items from the private backfill audit (proposed 1-line global `CLAUDE.md` addition requiring owner approval; follow-up recipe updates once sibling Cookbook PRs merge).

**Dead ends.** None.

**Evidence.** Test and check results are recorded in the PR description and GitHub Actions CI (`test`, `codeql`, `semgrep`); private backfill audit lives on disk at `~/.local/share/agent-log/reviews/2026-12-09-owner-directives-backfill.md` (`0600`).

**Release log.** Cookbook merges are checked with `after-merge.sh claude-cookbook claude-cookbook <sha>`.
