# MCP features: what we use

Anthropic "MCP turns two" (24 Nov 2026), checked Claude Code 2.1.332 on 25 Nov 2026 ([docs](https://code.claude.com/docs/en/mcp)). Our servers need nothing enabled for any of them.

- **Skills over MCP** (public beta; needs 2.1.331): server serves `<server>:<skill>` (plugin server: `plugin_<plugin>_<server>:<skill>`). Loads in interactive terminal or local desktop on plan login. NEVER loads in `claude -p`, Agent SDK (not T3 Code), cloud sessions, or behind custom `ANTHROPIC_BASE_URL` (subscription proxy). Measured (Cloudflare plugin server): serves 24 skills (22 plugin's own); terminal listed both copies, `claude -p` only plugin's 22. `deny` rule `Skill(mcp__<server>__*)` left server skills listed; `skillOverrides` `"off"` (written by `/skills`) removed them. User settings disable the 22 duplicates (machine-setup #51), keeping server-only `artifacts` & `flagship`. Plugin copy stays (loads where we work; plugin's skills go only with the plugin & its server).
- **Tasks** (GA): server answers long calls with self-run task. Terminal accepts from any offering server; Agent SDK needs `CLAUDE_AUTO_BACKGROUND_TASKS=1` (unset in T3 Code -> stays plain tool call). None of our servers is known to answer with tasks. Firecrawl agent & crawl keep own status tools.
- **Elicitation** (GA): server asks mid-call input (form or link to open, e.g. sign-in). Claude Code shows dialog; `Elicitation` hook could answer unattended (we have none).
- **File uploads** (coming soon): nothing until it ships. `stack-updates` follows Claude Code.

## A server's skills replace ours

- When a server we use serves a skill matching one of ours, retire ours in the recording PR (1 copy listed). Gate: first prove via a run that the server's skill lists in a T3 Code session; until server skills load there, ours stays & this rule waits.
- Our CLIs & scripts stay (`gh`, `depot`, `with-key.mjs`): a skill says how, a CLI runs.
- Plugins shipping same skills as their server keep their copy; disable server duplicates via `skillOverrides`.
- Daily update check queries Firecrawl & Parallel `skills/list` (no key) to flag any starting to serve skills (none on 25 Nov 2026). Graphify answers only after sign-in -> check manually at releases with `ListMcpResourcesTool` (docs resources only, 25 Nov 2026).
- Anthropic "code execution with MCP" (Nov 2025): tool search & context-mode give both its gains.
