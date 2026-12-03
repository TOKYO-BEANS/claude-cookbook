# Cloud browser (Browserbase): setup and updates

- **Local setup:**
  - `browse` is a `#!/bin/sh` launcher passing key-store key `browserbase` to that 1 process (`with-key.mjs`) & setting `BROWSERBASE_TELEMETRY_DISABLED=1` (why: CLI otherwise sends cmd names & exit codes to PostHog).
  - Pinned `browse@0.12.0` in `~/.local/share/browserbase-cli`, installed from lockfile via `npm ci --ignore-scripts`. NEVER run `npm install -g browse` or `browse skills install` from a session.
  - Lockfile overrides `zod` to 4.6.7 (why: `browse`'s resolved version has high advisory `GHSA-mrhx-c7xc-m3w5`, fixed in 4.6.6).
- **Update flow:**
  - Resolve new version to lockfile in empty dir.
  - Run 3 local scans ([connecting.md](connecting.md)) + sandbox run ([vetting-sandbox.md](vetting-sandbox.md); `pinned-vet.sh` there runs all 4): OSV-Scanner on lockfile, Gitleaks on pkg copy outside `node_modules` (why: Gitleaks skips `node_modules`), Trivy, sandbox.
  - Drop `zod` override once `browse` resolves fixed version, run `npm ci --ignore-scripts` in install dir, run 1 session.
  - Packages w/ `hasInstallScript` in lockfile fetching their program (e.g. Parallel CLI) are NOT complete after `npm ci --ignore-scripts`: do manually what that script does w/ its checksum & start tool once BEFORE `updates.mjs verify` (why: `updates.mjs verify` reads version from lockfile & cannot tell whether tool starts).
  - Separate case w/o install script: site-login's `playwright-core` fetches browser build via `cli.js install chromium` when `browsers.json` moves Chromium rev — ONLY w/ owner's yes ([sign-ins-setup.md](sign-ins-setup.md)).
- **Audit log:**
  - **12 November 2026 vet:** OSV-Scanner 2.7.0 (210 pkgs): 0 critical/high, 4 medium (`glob`, two `minimatch` versions, `deepmerge` — below high/critical bar, stay open until `browse` updates). Gitleaks 8.30.1 (38.8 MB): 11 flags (doc examples, test fixtures, public-key pins, CLI's public PostHog project token; 0 creds). Trivy 0.76.2: no cfg files to scan (no result, NOT clean).
  - **20 November 2026 update -> 0.12.0 (owner's yes; 0.x step counts as major):** OSV-Scanner (186 pkgs): 1 medium (`minimatch` `GHSA-g3hv-75wg-m249`, same as 0.11.4), 0 high/critical. Gitleaks: same 11 flags as 0.11.4. Trivy: 1 medium, 0 secrets. Sandbox start asked only `registry.npmjs.org`. `zod` override stays.
  - **12 November 2026 test:** 1 cloud session (open, title, snapshot, stop) billed 1 browser min; 1 fetch & 1 search answered.
