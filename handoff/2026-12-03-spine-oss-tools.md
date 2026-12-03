# 3 December 2026: add Step 1B Spine OSS tools (`graphifyy`, `jj`, `firecrawl-local`)

**What changed.** Installed and added the three owner-approved Step 1B Spine OSS tools (approved 3 December 2026 in `TOKYO-BEANS/spine#1`, commit `90ea6f2269b616a7dfb084d2a73f34fe3863c304`) to the Cookbook:
- `graphifyy[mcp]==0.9.125` (`Graphify-Labs/graphify`, Apache-2.0): installed via `uv tool install --exclude-newer 2026-12-02T13:27:48Z 'graphifyy[mcp]==0.9.125'` (`graphify`, `graphify-mcp`); documented offline AST mode (`--code-only` / `update`), `GRAPHIFY_NO_CTA=1`, and ban on `graphify install` / platform `install` subcommands in `plugins/cookbook/skills/cookbook/recipes/code-navigation.md`; added `graphify-mcp` to `catalog.json` `ignored`.
- `jj@0.47.1` (`jj-vcs/jj`, Apache-2.0): installed via `mise use -g jj@0.47.1` with shim linked into `~/.local/bin/jj`; added `plugins/cookbook/skills/cookbook/recipes/jj.md` with colocated Git conflict caveat (keep `jj` authoritative while conflicts are unresolved) and recorded `LLawli/jujutsu-mcp` NO-GO.
- `firecrawl-local` (`firecrawl/firecrawl` commit `8e7893aea11d138958a88889932a91d6bd0dac5a`, `2026-11-30T21:09:07Z`, AGPL-3.0): completed full pre-install vetting (3 controlled local scanners + mandatory Depot `--vet` sandbox probe) on `8e7893aea1` (`url = "2.5.9"` fixing `RUSTSEC-2026-0592`), built stripped fat-LTO release binary via `apps/local/scripts/vendor-native.sh` + `cargo build --release`, installed to `~/.local/bin/firecrawl-local` (SHA-256 `795b1518a8cf96629a07d2eac015fb751265ca38e63d58b3acd720765002c5d5`), and documented the AGPL-3.0 standalone subprocess boundary, `FIRECRAWL_CLOUD=off`, `--public-only` / `serve` HTTP v2 API, and ban on `mcp`/`login`/`init` in `plugins/cookbook/skills/cookbook/recipes/firecrawl.md`.
- Updated `plugins/cookbook/catalog.json`, `plugins/cookbook/skills/cookbook/SKILL.md` map, `plugins/cookbook/skills/stack-updates/scripts/lib/tables.mjs` (`VERSION_COMMANDS`), `scripts/stack-updates-inventory.test.mjs`, and `plugins/cookbook/compression-manifest.json` after independent semantic audit.

**Verification.**
- `graphifyy`: `GRAPHIFY_NO_CTA=1 graphify --version` (`graphify 0.9.125`), `GRAPHIFY_NO_CTA=1 graphify --help`, `graphify-mcp --help`.
- `jj`: `jj --version` (`jj 0.47.1-d16ee1fc88a72c54142241b079a34bbf3b033bc0`).
- `firecrawl-local` (`8e7893aea1`): OSV-Scanner (368 pkgs, 0 active vulns; only the 2 previously reported unmaintained notices `chrono@0.4.45` and `ttf-parser@0.25.1`), Gitleaks (0 findings across 632.50 KB), Trivy (0 vulns, 0 secrets, 0 misconfigs), Depot `--vet` sandbox probe `xjplj8nfglh8bx2` (192.1 s, 8 vCPU, USD 0.0768; `install exit 0 | start exit 0`, 0 start DNS/net, 0 leftover processes), host smoke-tests (`FIRECRAWL_CLOUD=off firecrawl-local --version` -> `firecrawl-local 0.1.1`; `FIRECRAWL_CLOUD=off firecrawl-local scrape https://example.com --public-only --browser never` -> `statusCode: 200`, `creditsUsed: 0`, `source: "local"`).
- Cookbook checks: independent semantic audit (0 HIGH, 1 MEDIUM fixed, 3 LOW fixed), `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`, `node scripts/check.mjs --room` (`SKILL.md` 13,069 / 14,000 bytes), and full `npm test` in Depot sandbox (`21l8dzxqg5l6154`, 864 passed, 0 failed, 3 skipped).

**Outstanding.** Post-merge release maintenance (will record the verified merged commit under `~/.codex/release-maintenance/runtime/` immediately after merge).

**Dead ends.** None (`LLawli/jujutsu-mcp` remained NO-GO from `TOKYO-BEANS/spine#1`).

**Evidence.**
- `TOKYO-BEANS/spine#1` (commit `90ea6f2269b616a7dfb084d2a73f34fe3863c304`, `research/step1b-oss-trials/report.md`).
- `~/.local/share/vetting/graphifyy-0.9.125/`
- `~/.local/share/vetting/jj-v0.47.1/`
- `~/.local/share/vetting/firecrawl-local-8e7893aea1/` (`out/sha256.txt`, `out/osv.{json,log}`, `out/gitleaks.{json,log}`, `out/trivy.{json,log}`, `out/sandbox-probe.log`, `out/installed-sha256.txt`).
- Release-maintenance log path to be written post-merge: `~/.codex/release-maintenance/runtime/`.
