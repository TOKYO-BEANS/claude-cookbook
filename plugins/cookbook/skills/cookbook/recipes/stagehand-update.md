# Browser automation in a session (Stagehand): updating

NEEDS owner's yes (NEVER a routine update).

1. **Scan** new commit's `pnpm-lock.yaml` & tree w/ the 3 scanners (pattern: `cfg/scan.sh` in vetting dir).
2. **Sandbox install probe** (install scripts ON; `pinned-vet.sh` is npm-only):
   - Copy `sandbox-probe.sh` into commit checkout under `~/.local/share/vetting`, run w/ explicit `--backend depot` (required because Spine's default `--vet` sandbox enforces `--network none`, whereas this probe runs online `npm install -g pnpm` + `pnpm install`):
     `sandbox-run.mjs --backend depot --type default --timeout 1800 --vet <that checkout> -- bash sandbox-probe.sh --cmd "npm install -g pnpm@11.11.0 && <the pnpm install below, without --ignore-scripts>"`
   - Read `SANDBOX` lines per [vetting-sandbox.md](vetting-sandbox.md).
   - ONLY install runs there (because build needs 12 GB RAM and `default` sandbox has 8 GB).
   - Not yet run for Stagehand (`--cmd` proven on npm install only) -> first update proves it.
3. **Install:** fetch commit in install dir, run:
   `pnpm install --frozen-lockfile --ignore-scripts --package-import-method copy --filter "@browserbasehq/stagehand-integrations..." --filter "@browserbasehq/stagehand-extension..."`
4. **Build** extension first, then `--filter "@browserbasehq/stagehand-integrations..." run build` w/ `NODE_OPTIONS=--max-old-space-size=12288` (because SDK build needs > Node default RAM) and `pnpm` on PATH (because SDK build calls it to pack).
5. **Verify:** list `node_modules/.pnpm` for any package named in an advisory, run 1 real call, verify NO session remains running.
