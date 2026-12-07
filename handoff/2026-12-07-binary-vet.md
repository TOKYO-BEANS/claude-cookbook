# Release binaries get their own vetting script (7 December 2026)

Weekly fixer run (owner yes 18 November 2026: one repeated workaround becomes a fix). Branch `t3/weekly-fixer-cookbook`.

**Workaround it removes.** Every release-binary update (uv, jj, mise, Trivy, Gitleaks: mise or `~/.local/bin` installs) was scanned by hand: `pinned-vet.sh` covers only npm copies. On 5 December 2026 the spine updates hit three dead ends doing it by hand (plain `osv-scanner scan source` reads no binary, exit 128; `trivy fs` reads no binary; a hand-run Gitleaks scanned ~0 bytes), and a memory note carried the flags to the next agent.

## What changed
- New `plugins/cookbook/skills/stack-updates/scripts/vetting/binary-vet.sh <name> <version> "<start command>"`: takes the checksum-checked release files from `~/.local/share/vetting/<name>-<version>/dl/` (and the tag's own `Cargo.lock`/`go.sum` in `lock/` for a binary without its own package list), unpacks them (tar.gz/xz/bz2/zst, zip, bare binaries; anything else stops), stops on a link, special file or control-character name after each download, each into a new empty stage that is checked (link, special file, control-character name, a file already in the copy from another download) before it joins the copy; one run per release at a time (`flock`); a bare binary is staged runnable (`chmod u+x`). Then it runs OSV-Scanner with `--x-plugins lockfile,sbom,directory,go/binary,rust/cargoauditable`, Gitleaks (`--ignore-gitleaks-allow`) and `trivy rootfs`. It checks each executable (ELF, Mach-O, PE) had packages read from it, or a lockfile in `lock/` was read; else exit 3. Last, the sandbox step.
- `pinned-sandbox.sh --cmd <name> <version> "<start command>"`: second form that sends the unpacked copy and runs the start command under the probe; a start exit other than 0 is no result. The npm form is unchanged.
- `recipes/vetting-sandbox.md` and `stack-updates/SKILL.md` (pinned-binary row) point to the script; the binary row now says to install exactly the vetted file. Manifest entries refreshed for those two pages only.
- 7 tests at the end of `scripts/vetting.test.mjs` (stand-in scanners and runner).

## Verification
- Real run on spine with the installed uv 0.13.13 (as a `.tar.gz` with `uvx`) and jj 0.48.0: first without jj's lockfile, exit 3 with `BINARY jj: no result`, uv read 533 packages by both OSV and Trivy, sandbox `z8vfgq5h31twzbc` (USD 0.0061). After the review fixes, with jj's v0.48.0 `Cargo.lock` in `lock/`: exit 0, OSV read 1613 packages, sandbox `6h6hgn0pk72kqmb` started both binaries (USD 0.0069).
- Independent review (`cookbook:review`): 2 medium (a later download could write through a link an earlier archive left before the link check ran; a start command that failed still passed) and 6 low findings; all fixed, each medium with a test. Semantic audit of both pages: nothing dropped.
- PR #338 reviews of `effb3d7`: AI review 2 low (two archives with the same inner path overwrote each other silently; a bare download without exec bit could not start), Graphify 1 medium (two runs of one release share copy and reports). All fixed with tests. Third real run, jj as a 644 bare download: exit 0, sandbox `tvcf2f3t5d3bfgq` (USD 0.0045).
- Depot sandbox `pzc39517whgdspc`: `npm ci --ignore-scripts && npm test` 900 pass, 0 fail, 3 skipped. `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `context-density-check.mjs --strict`: passed (0 drift).
- Release check after merge: `~/.local/share/claude-cookbook/evidence/2026-12-07-binary-vet/release-<sha>.log` on spine.

## Outstanding
- None.

## Dead ends
- None. (Shell guard refused `rm -rf` of a scratch folder; used fresh `mktemp -d` folders.)

## Evidence
- `~/.local/share/claude-cookbook/evidence/2026-12-07-binary-vet/` on spine: `run1-out/` (scanner reports, sandbox log of the first run), `run2/` and `run3/` (later runs, full output in `run2.txt`, `run3.txt`).
