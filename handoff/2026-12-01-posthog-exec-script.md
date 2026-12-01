# 1 December 2026: PostHog through `posthog-exec.mjs`, not a project MCP entry

**Why.** #317 put PostHog's MCP server in product repositories as a project-scope
`.mcp.json` entry with a `headersHelper`. Setting it up for the update check after the merge
showed that route cannot work in our sessions.

**What changed.**
- `scripts/posthog-exec.mjs` (skill folder): one command to PostHog's MCP server as its
  `exec` tool, the key `posthog-personal` read in the process, the endpoint fixed; it prints
  the answer and never the key. Tests: `scripts/posthog-exec.test.mjs`.
- `recipes/posthog.md`: the route is now this script, with why the CLI and both MCP
  entries were not used. `recipes/keys.md` lists the script beside the other helpers.
- `key-header.mjs` is back to printing `firecrawl` only: nothing uses a PostHog header now.
- `catalog.json`: the PostHog part is a hosted service with no server name, so the update
  check no longer looks for a `posthog` MCP server. SKILL.md's row names the script.

**Verification.** `node scripts/check.mjs` passed; `scripts/posthog-exec.test.mjs` 7 of 7;
the suite in a Depot sandbox (see the pull request). Live from the worktree: a HogQL count
answered, a catalog search answered, an unknown tool ended with exit 1. Release log: the
`sa-release` run of this pull request.

**Outstanding.**
- Done after the merge (e68cb0d): both copied to `~/.local/bin`; a HogQL count answered
  through the copy, and `key-header.mjs` there prints `firecrawl` only. The review's one
  low finding (the copy was missing from `catalog.json`'s `ignored`) was fixed in the next
  pull request.
- A `mail-code` command beside `mail-link` (from #317's entry), and the CLI when a release
  scans clean, stay open.

**Dead ends.**
- A tracked `.claude/settings.json` with `enabledMcpjsonServers` does not approve a
  project's `.mcp.json` server: `claude mcp list` still says "Pending approval"; the same
  in `settings.local.json`.
- Approved at user level, Claude Code (and `claude -p`) still will not run a project
  server's `headersHelper` without persisted workspace trust, and T3 worktrees have none.
  Writing trust into `~/.claude.json` per worktree path, or approving every project's
  servers, would loosen a safety gate; a user-scope entry costs every session.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-01-posthog-stack/README.md`
(section "Follow-up"). The update check's `.mcp.json` was moved to
`~/.local/share/backups/stack-updates-posthog.mcp.json.2026-12-01`.
