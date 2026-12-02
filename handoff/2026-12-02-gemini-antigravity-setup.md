# Add Gemini 4 Neon (Antigravity) to the Cookbook and start check

**What changed.**
- Added `gemini` (Gemini 4 Neon High via Antigravity in T3 Code) to `plugins/cookbook/catalog.json`, updated `t3-code`'s purpose to cover Claude Code, Gemini (Antigravity) and Codex, added a map row in `plugins/cookbook/skills/cookbook/SKILL.md` (scoped to `TOKYO-BEANS/*` own repos, fallback Claude Code or Codex), added a bullet in `plugins/cookbook/skills/cookbook/options/plan-and-build.md`, and added `plugins/cookbook/skills/cookbook/recipes/gemini.md` (recording the owner's 2 December 2026 yes accepting no `PreToolUse` hook enforcement in T3 Code's Antigravity ACP harness for `TOKYO-BEANS/*` repositories only).
- Extended `plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs` so `INSTRUCTION_FILES` also checks `gemini.md` and `SETTINGS_FOLDERS` also checks `.agent`, `_agents`, and `_agent`, covering every file Antigravity auto-loads from a repository checkout; added unit tests in `scripts/codex-start-check.test.mjs` for those paths and for `antigravity` / `gemini-4-neon` targets in `codex-start-gate-lib.mjs`.
- Configured machine-local Antigravity files under `~/.gemini/` (`~/.gemini/GEMINI.md` -> `~/.gemini/config/GEMINI.md`, `~/.gemini/config/rules/global-rules.md`, `~/.gemini/config/skills.json`, plus `hooks.json` / `mcp_config.json` for standalone Antigravity CLI/IDE use).

**Verification.**
- `node scripts/check.mjs --room` passed (`SKILL.md` under 14,000 bytes; all pages under 8,500 bytes).
- Full test suite (`npm ci --ignore-scripts && npm test`) run in a Depot sandbox via `sandbox-run.mjs` on the committed branch.
- Live verification in fresh T3 Code Antigravity ACP child sessions (`gemini-4-neon`, `thought_level: "high"`): confirmed `<RULE[user_global]>` automatically injects the pointer to `~/.claude/CLAUDE.md`, `skills.json` loads all 4 Cookbook skills and all 10 `~/.claude/skills` skills, and shared CLI tools (`with-key.mjs`, `gh`) work.
- Release check log after merge: `~/.local/share/claude-cookbook/evidence/2026-12-02-gemini-setup/release-<sha>.log`.

**Outstanding.**
- After merge, refresh the local Claude plugin marketplace clone (`claude plugin marketplace update claude-cookbook` and `claude plugin update cookbook@claude-cookbook`) so Claude and Codex see `recipes/gemini.md` and the extended `codex-start-check.mjs`.

**Dead ends.**
- Placing rules only in `~/.gemini/config/GEMINI.md` did not inject them into T3 Code's Antigravity ACP sessions; adding `~/.gemini/GEMINI.md` (symlinked to `~/.gemini/config/GEMINI.md`) and `~/.gemini/config/rules/global-rules.md` (`trigger: always_on`) resolved it (`<RULE[user_global]>` loaded cleanly).
- `~/.gemini/config/hooks.json` and `~/.gemini/config/mcp_config.json` (and plugin `hooks.json`) are not executed by T3 Code's Antigravity ACP harness; safety rules and sandbox routing are enforced via `<RULE[user_global]>` and `CLAUDE.md`, and Firecrawl/Parallel/PostHog/Depot/GitHub/Proton Pass/Google Workspace are used via the existing `~/.local/bin/` CLI launchers.

**Evidence.**
- `~/.local/share/claude-cookbook/evidence/2026-12-02-gemini-setup/verification.md`
- Release log: `~/.local/share/claude-cookbook/evidence/2026-12-02-gemini-setup/release-<sha>.log`
