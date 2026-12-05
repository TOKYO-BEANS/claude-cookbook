# Pinned npm copies: setup and evidence

Stack npm CLIs live in `~/.local/share/<folder>`, installed from vetted lockfile, behind a `#!/bin/sh` launcher in `~/.local/bin` invoking `/usr/bin/node` + copy's program. Rules & scanners: [connecting.md](connecting.md).

- **First copy** (no folder yet):
  - Write `<folder>/package.json` (`"private": true`, exact pkg version in `dependencies`).
  - Run `pinned-vet.sh <folder> <package> <version>` ([vetting-sandbox.md](vetting-sandbox.md)) w/ `npm_config_before` = 24h ago (def).
  - Same-day Codex update: read selected stable release's platform versions from `optionalDependencies` on `registry.npmjs.org`. Lockfile entry qualifies ONLY if version is stable version or platform-suffixed build of it declared there as `npm:@openai/codex@<version>` AND `resolved` URL exactly matches `https://registry.npmjs.org/@openai/codex/-/codex-<version>.tgz` for that entry. Check every other entry's registry publish time before installing -> MUST be >24h old or vetting fails.
  - Read report, remove that `package.json`, then run `pinned-install.sh <folder> <version>` for first install. 2 pkgs in 1 folder: 1 vetting each, 1 install.
- **Launcher:** replace old symlink by rename (`mv -fT`), NEVER write through symlink. `npm uninstall -g <package>` removes matching cmd including a launcher -> recreate launcher afterwards.
- **On this PC since 19 November 2026** (unvetted npm globals before then):
  - Codex CLI: `@openai/codex` 0.173.0 (2 December 2026), dir `codex-cli`, cmd `codex` (started by T3 Code). OSV-Scanner 2.7.1: 7 pkgs, 0 advisories; Gitleaks 8.30.1 (`--config`): 0 findings; Trivy 0.76.2: 0 vulns/secrets. T3 Code started pinned 0.173.0 app-server.
  - TypeScript server: `typescript-language-server` 6.1.0 + `typescript` 6.0.3, dir `typescript-language-server`. Starts adjacent `tsserver`; `typescript` 7 ships none -> stays on 6.x, has no feed, moves w/ server.
  - `pyright` 1.1.414, dir `pyright`, cmd `pyright-langserver`.
  - Shopify CLI: `@shopify/cli` 5.0.2, dir `shopify-cli`, cmd `shopify`, launcher sets `SHOPIFY_CLI_NO_ANALYTICS=1`. Its `esbuild` install script does not run here. `esbuild` 0.28.1 answered a transform w/o it.
- **Spine (5 December 2026):** Shopify CLI `@shopify/cli` 5.2.1, same dir/cmd/launcher. Owner accepted its 6 Gitleaks hits (3 = 5.0.2 values; 3 new = minified `isAttributeKey` code in `chunk-GRCGFCYK.js`).
- **Shopify self-upgrade (every machine):** CLI defaults to auto-upgrade (`npm install -g @shopify/cli@latest` after commands; spine's 5.0.2 tried 5 December 2026, failed only on `/usr/lib` EACCES). `pinned-install.sh` turns it off after every successful install of a copy holding `@shopify/cli` & reads `config autoupgrade status` back (npm global prefix -> throwaway dir during both calls; not off, no throwaway dir or program missing -> exit 4, run stays pending so backup is kept: copy IS installed -> run `shopify config autoupgrade off` & check status before any other `shopify` cmd); install not via `pinned-install.sh` (e.g., by hand) -> same 2 cmds (why: skips 24 h rule & vetting; on laptop (npm prefix `~/.local`) it could overwrite launcher).
- **Vetted 19 November 2026** (OSV-Scanner 2.7.1, Gitleaks 8.30.1, Trivy 0.76.2; 1 boat sandbox run/pkg):
  - OSV-Scanner: 7, 2, 2, 82 pkgs -> 0 advisories; Trivy: 0 vulns/secrets.
  - Sandbox runs queried only npm registry and left no processes. Shopify ran `esbuild` install script; Codex wrote lock file in own `~/.codex`.
  - Gitleaks (all rule `generic-api-key`): 0 in Codex 0.170.0 & TypeScript; 6 in Shopify CLI (1 `apiKey` string in error-reporting setup, 5 long bundled identifiers); 19 in pyright (bundled type stubs: pywin32 18, paramiko 1). Owner accepted both sets for these versions on 19 November 2026 (question dialog); no model cleared them.
- **Proven 19 November 2026:** session `LSP` hovered `.mjs` & `.py` from pinned servers (also after stopping running TS server); T3 Code started `codex app-server` from copy; `shopify version` & `shopify theme check` answered. Removed 5 npm globals (owner: "Duplicates only").
- **Still npm globals** (owner's choice; nothing starts them): `pi-coding-agent`, 5 `*-axi` tools, `firecrawl-mcp`, `@napi-rs/keyring`. Update check lists them as not in Cookbook.
