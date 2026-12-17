# Browser automation in a session (Stagehand): updating

NEEDS owner's yes (NEVER a routine update).

1. **Scan** new commit's `pnpm-lock.yaml` & tree w/ the 3 scanners (pattern: `cfg/scan.sh` in vetting dir).
2. **Sandbox probe** (`pinned-vet.sh` is npm-only):
   - Stage pre-unpacked checkout under `~/.local/share/vetting` (with `sandbox-probe.sh`), run offline in Spine vetting sandbox:
     `sandbox-run.mjs --type default --timeout 1800 --vet <that checkout> -- bash sandbox-probe.sh --cmd true "<start command>"`
   - Read `SANDBOX` lines per [vetting-sandbox.md](vetting-sandbox.md).
   - Build runs locally after vetting passes (because SDK build needs 12 GB RAM).
3. **Install:** fetch commit in install dir, run:
   `pnpm install --frozen-lockfile --ignore-scripts --package-import-method copy --filter "@browserbasehq/stagehand-integrations..." --filter "@browserbasehq/stagehand-extension..."`
4. **Build** extension first, then `--filter "@browserbasehq/stagehand-integrations..." run build` w/ `NODE_OPTIONS=--max-old-space-size=12288` (because SDK build needs > Node default RAM) and `pnpm` on PATH (because SDK build calls it to pack).
5. **Verify:** list `node_modules/.pnpm` for any package named in an advisory, run 1 real call, verify NO session remains running.
