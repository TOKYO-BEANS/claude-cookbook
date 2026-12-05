# Spine: six tool updates with the owner's yes (5 December 2026)

Branch `chore/spine-tool-updates-2026-12-05`. Job: `stack-updates` "update X" on spine, after the
owner picked all six in the question dialog of chat "Probiz: a board page in the visual check"
(5 Dec 2026, 20:57 UTC). Report: spine `~/.local/share/stack-updates/runs/2026-12-05/report.md`.
Release log: the `sa-release` / `release-maintenance` record for this PR's merge commit (runs on the
laptop; spine has no release tool yet).

## What changed on spine (`agent`)
Each release >24 h old at install (newest publish: uv 0.13.13 4 Dec 15:28 UTC; installs ~21:10 UTC 5 Dec).
Each: download + published checksum (and GitHub digest) compared, OSV-Scanner + Gitleaks (own
`--config`) + Trivy, Depot `--vet` sandbox run, install, `updates.mjs verify <part> --owner-yes <v>`
(exit 0 each).

| Tool | Before | After | Route | Findings / owner decision (5 Dec 2026) |
| --- | --- | --- | --- | --- |
| uv | 0.13.12 | 0.13.13 | release binaries `uv`, `uvx` -> `~/.local/bin` (old in `~/.local/share/backups/2026-12-05-uv-0.13.12/`) | 28 RustSec/GHSA (1 moderate `rsa` Marvin, 27 unrated), same 28 as 0.13.12; owner accepted for 0.13.13 |
| jj | 0.47.1 | 0.48.0 | release binary -> `~/.local/bin/jj` (old in `backups/2026-12-05-jj-0.47.1/`) | 10 unrated (`heapless` x9, `lru`), `rustix` fixed; installed before asking (judged covered by the 0.47.1 acceptance), then owner accepted for 0.48.0 |
| Trivy | 0.76.2 | 0.77.0 | `mise use -g trivy@0.77.0`; mise binary sha = vetted binary sha | 0 vulns / 0 secrets (380 Go modules) |
| graphifyy | 0.9.125 | 0.9.126 | `uv tool install --force --exclude-newer 2026-12-04T21:02:55Z 'graphifyy[mcp]==0.9.126'`; installed 59 packages = vetted lock | wheel 0 hits; 11 Gitleaks `generic-api-key` in deps (cryptography/PyJWT type names, numpy test hashes), same 11 in 0.9.125 env; owner accepted |
| mise | 2026.11.12 | 2026.12.3 | release binary -> `~/.local/bin/mise` (old in `backups/2026-12-05-mise-2026.11.12/`) | HIGH `gix` GHSA-q54r-jf2p-rfr2 (also in 2026.11.12), owner: install anyway; sandbox start looked up `mise.jdx.dev` (own update check, old copy does same), owner accepted |
| Shopify CLI | 5.0.2 | 5.2.1 | `pinned-vet.sh` + `pinned-install.sh shopify-cli 5.2.1` | 0 advisories (82 pkgs); 6 Gitleaks (3 = accepted 5.0.2 values, 3 new minified code in `chunk-GRCGFCYK.js`); owner accepted |

- Shopify CLI auto-upgrade: 5.0.2 ran `npm install -g @shopify/cli@latest` by itself after `shopify version`
  (failed: EACCES `/usr/lib/node_modules`). Set `shopify config autoupgrade off` on spine; status
  `Auto-upgrade off`. After #336's AI review (medium): `pinned-install.sh` now turns it off after
  every install of a copy holding `@shopify/cli` and fails with exit 4 unless the read-back says
  off (test `a copy that holds Shopify CLI gets its auto-upgrade turned off, and the install fails
  when the read-back is not off`); rule in `recipes/pinned-copies.md`.
- Per-version acceptance (AI review, low): `recipes/connecting.md` now says an acceptance covers
  only the version it names (jj 0.48.0 was installed before the owner's yes for it).
- Shopify 5.2.1 vs Molebo-Shopify (local only): theme subcommands same; flags of `theme
  check/list/pull/push/publish/duplicate` same, `theme dev` adds `--json`; `theme check`
  horizon exit 1 before & after (same 1 `ImgWidthAndHeight` error), warnings 7 -> 49 and atelier
  6 -> 49 (Theme Check 4.1.0: more `UnusedDocParam`, new `ValidSelectDefault` x8). Molebo CI runs no
  Theme Check. Notes: `app init --template node/remix` deprecated (app only); custom Theme Checks
  need explicit permission (Molebo has none). Remote theme commands not run: spine has no Molebo
  `.venv`/token route (pre-existing, see spine handoff).
- Spine PR TOKYO-BEANS/spine#37 bumps `infra/t3-server.sh` pins (uv, jj + SHA256, graphifyy) so
  `dev-tools` cannot roll spine back.
- Cookbook: catalog + `code-navigation.md`, `jj.md`, `pinned-copies.md` record spine versions,
  acceptances, spine update route, Shopify auto-upgrade rule.

## Verification
- Version reads after install: `uv 0.13.13` / `uvx 0.13.13`, `jj 0.48.0-7c41378f…`, `Version: 0.77.0`
  (trivy), `graphify 0.9.126` (+ `graphify-mcp --help` ok), `2026.12.3 linux-x64 (2026-12-04)` (mise),
  `5.2.1` (shopify). Installed sha256 = vetted sha256 for uv, jj, Trivy, mise.
- `updates.mjs verify` exit 0 for `uv/cli`, `jj/cli`, `trivy/cli`, `graphifyy/cli`, `mise/cli`,
  `shopify-cli/cli` (each `--owner-yes <version>`).
- Sandbox runs: uv `drfd572qwnmh655`, jj `8ccl88g3jp8fvdk`, Trivy `sd1zvd3b5rjl4dr`, Shopify
  `t4znbs5z80h3j4x`, graphifyy `ctjn6lq37p0fkk3`, mise `9qlb02sqqx9ndj9`: install & start exit 0,
  0 leftover processes; network only PyPI (graphifyy install), npm registry (Shopify install),
  `mise.jdx.dev` (mise start, owner accepted).
- Spine #37 merged after all checks passed and AI review had no findings.

- Laptop Shopify check (5 Dec 2026, delegated chat on the laptop, files read before any CLI start):
  launcher intact (19 Nov), pinned copy 5.0.2, no global `~/.local/lib/node_modules/@shopify/cli`,
  no `@shopify/cli` in `~/.npm/_logs`; `autoUpgradeEnabled` was unset (default on). Ran
  `shopify config autoupgrade off` -> config `{"autoUpgradeEnabled":false}`. An empty
  `~/.local/lib/node_modules/@shopify/` (3 Dec 22:42) exists; nothing in it, left alone.

## Outstanding
- Laptop: other five tools still on old versions (not touched here).
- Spine #37 merged; nothing on the host changes until a later `dev-tools` run, which now keeps these versions.

## Dead ends
- `osv-scanner scan source` on release binaries: "No package sources found" (no result). Used
  `--x-plugins go/binary,rust/cargoauditable` (uv, Trivy) and the tag's `Cargo.lock` (jj, mise).
  `--x-plugins binary` is not a plugin name.
- `trivy fs` reads no binaries; `trivy rootfs` does.
- `gitleaks dir` on a uv tool env scans ~0 bytes (env has `.gitignore` `*`): scan a copy.

## Evidence
`~/.local/share/claude-cookbook/evidence/spine-tool-updates/2026-12-05/` on spine (`scans/`,
`shopify-baseline/`, `shopify-vet.txt`, `shopify-notes.md`, `spine-infra-test.txt`); vetting
folders `~/.local/share/vetting/2026-12-05/` and `~/.local/share/vetting/shopify-cli-5.2.1/`.
