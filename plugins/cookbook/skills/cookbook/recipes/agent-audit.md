# Agent configuration audit (AgentShield)

- Scan a sanitized copy of agent cfg, NEVER live cfg w/ secrets.
- Advisory only: report findings new since baseline; change nothing automatically.
- **Scan (`scripts/agentshield/` in skill folder; tests `scripts/agentshield.test.mjs` in repo):** `install.sh` copies to `~/.local/share/stack-atlas/agentshield`. T3 task "AgentShield weekly scan" (Mondays 09:30) runs `scan.sh` there & triages per its prompt:
  1. Verifies installed copy vs pin (version, lockfile, every file).
  2. Copies fixed file list (own settings/instructions, MCP servers, installed plugins, each Desktop project's instruction/settings files) w/ cred values stripped.
  3. Re-runs sanitizer on copy -> anything it would still change stops run.
  4. Runs AgentShield under Node permission model (Node 25+: no network, no child process, 1 output folder); `net-guard.mjs` counts blocked attempts.
  5. Deletes copy; writes `new-findings.md` starting w/ `NEW_FINDINGS`, `RESOLVED_FINDINGS`, `MODE` (`failed` from run start until end).
  - Omitting any of user's own 4 files FAILS run; any other omitted file counts in `SKIPPED`.
- **Masking caveat:** No cred-shape list is complete. Copy is best effort; scanner quotes are masked more strictly pre-write (`maskOutput`).
- **Pinned copy (`~/.local/share/agentshield`):** `ecc-agentshield@1.6.0` w/ `zod`, `glob`, `minimatch` overridden to fixed versions (owner, 19 November 2026). Update: `pinned-vet.sh` -> `pinned-install.sh` -> `scan.mjs` version line via PR -> `scan.sh --pin`.
- **Baseline (owner-owned):** `scan.sh --rebaseline` ONLY on owner's yes. NEVER run `scan.sh --rebaseline` or `scan.sh --pin` in a scheduled run. Without baseline (`MODE: no-baseline`, state since 19 November 2026 while laptop setup continues), run reports totals, delta vs prior run, and critical + high findings.
- **MCP servers, connectors, & skills:** `connector-register.md` in skill folder (read 30 lines at a time) lists every-session loads, 30-day calls, and route per [connecting.md](connecting.md). Redo quarterly & after adding a plugin/connector w/ `scripts/usage-census.mjs` in skill folder (count each `tool_use` id once; w/o that, ran 42.5% high).
  - Flag: server loaded twice (plugin + connector copy), server whose instructions say deprecated, large server only some projects use, server duplicated by stack CLI (`gh` vs GitHub MCP; `rea`, `firecrawl`, `parallel-cli`).
  - Removal/scope change = standing cfg -> owner decides. Measure startup before & after (per register's last section).
- **Skill cost:** Skills cost `description` every session -> propose `"name-only"` in `skillOverrides` for rarely used personal/bundled skills. Plugin skills follow `enabledPlugins` (`"<name>@synced"` for claude.ai-synced plugins); `skillOverrides` does NOT reach them. Owner decides.
- **Settings check:** Flag any `Write(...)` allow rule in settings: NEVER matches ([scripted-runs-rules.md](scripted-runs-rules.md)).
