# Browser automation in a session (Stagehand): setup and evidence

## On this PC
- Built from source (upstream publishes no package for this server): `browserbase/stagehand` commit `6f2686d` in `~/.local/share/stagehand`.
- Pinned `pnpm` 11.11.0 (version repo names) in `~/.local/share/pnpm`; store in `~/.local/share/pnpm-store`.
- Installed ONLY server pkg, extension, and their deps (401 of lockfile's 1,787 pkgs) w/ `--ignore-scripts`.
- MCP entry `stagehand` in `~/.local/share/stagehand-mcp.json` (user scope in `~/.claude.json` until 17 November 2026; prior copy in `~/.local/share/backups/`):
  `with-key.mjs browserbase BROWSERBASE_API_KEY node <install folder>/packages/integrations/core/dist/facade/stdio-server.mjs` (absolute paths).
- `STAGEHAND_FACADE_ARTIFACT_ROOT` points to `~/.local/share/stagehand-artifacts` (because w/o it server writes into current project).

## Telemetry
- None found in installed build. Built server & SDK reference ONLY Browserbase API hosts. "Telemetry" in source is run stats returned to caller + 1 stderr line.
- Gitleaks-flagged PostHog key is in `packages/cli` (`browse` CLI), NOT in this build (`browse` shim disables it).

## Daily check behavior
- Catalog entry names NO server (because `claude mcp list` no longer lists it) -> connection shows as unchecked, NEVER working. Feed is SDK npm releases.
- New SDK release is a prompt to check upstream, NOT a statement about this build:
  - Check CANNOT read installed commit -> NEVER reports build as behind.
  - Server changes shipped w/o an SDK release are NOT reported.
  - Installed commit is the one named in this recipe (`6f2686d`).
- Reported SDK releases carry NO notes (because repo tags `<package>@x.y.z`, which notes reader does not follow -> read on GitHub).

## Vetting (14 November 2026)
- **OSV-Scanner 2.7.0** (1,787 lockfile pkgs): 4 high advisories (`extract-zip` 2.0.1 twice, `zod` 3.24.0 & 3.25.76). None are in installed set (has `zod` 4.6.6 only).
- **Trivy 0.76.2:** no high advisory, no secret.
- **Gitleaks 8.30.1:** 15 flagged strings (test fixtures, example files, public telemetry key), reviewed 1 by 1 — assessment, NOT a clean result.
- **pnpm 11.11.0:** 1 pkg, no install script. OSV-Scanner & Trivy found nothing. Gitleaks flagged 1 PGP header string + 2 public registry keys.
- Evidence: `~/.local/share/vetting/stagehand-6f2686d/` and `~/.local/share/vetting/pnpm-11.11.0/`.

## Proof
- **14 November 2026:** MCP call w/ no model -> `run` opened example.com on cloud browser (title in 7.8s), `snapshot` returned tree, no session left running.
- **17 November 2026:** child-session route returned example.com title in 55s (startup included).
- **NOT proven:** desktop app use, `local` mode.
