# Code navigation

- **`graphifyy` (local offline AST graph, `Graphify-Labs/graphify`, Apache-2.0):** sole owner for code structure, definitions, callers, impact, & AST graphs across all `TOKYO-BEANS/*` repos (`USD 0`, `<0.5 s` incremental updates, powers Spine symbol claims; hosted Graphify Pro retired under owner Stop #1, 17 Dec 2026). Installed via `uv tool` `graphifyy[mcp]==0.9.125` (`graphify`, `graphify-mcp`); builds local `graphify-out/graph.json` w/o cloud indexing or LLM calls. 3 synthetic test-fixture Gitleaks hits in `0.9.125` sdist (`tests/test_security.py:504-505`, 0 in wheel) accepted by owner 3 December 2026. Spine runs `0.9.126` (5 December 2026): wheel 0 hits; owner accepted 11 `generic-api-key` hits in deps (cryptography/PyJWT key type names, numpy test hashes; same 11 in `0.9.125` env).
  - ALWAYS run offline AST mode (`--code-only` or `update`) & set `GRAPHIFY_NO_CTA=1` (why: keeps runs offline, deterministic, & free of CTA noise/cloud prompts).
  - Serve existing `graphify-out/graph.json` via `graphify-mcp` only when an MCP reader needs it (`--graph <path>`).
  - NEVER run `graphify install` or any platform `install` subcommand (why: writes directly into agent/platform config dirs outside Cookbook control).
  - Compare graph freshness w/ current checkout; empty caller list does NOT prove code is unused; unindexed local edits -> `rg` & reading.
  - Update: `uv tool install --exclude-newer <now minus 24 h> 'graphifyy[mcp]==<version>'` after 3 scans + Spine vetting sandbox (`sandbox-run.mjs --vet`); verify w/ `GRAPHIFY_NO_CTA=1 graphify --version`.
- **Language servers (4 Claude Code plugins behind `LSP`):** query current checkout (def, refs, symbol type), incl. unindexed changes.
  - Proven 19 November 2026: TypeScript/JavaScript, Python (pyright), Go (gopls).
  - TS server needs `typescript` w/ `tsserver`: 6.0.3 installed (why: 7.0.2 ships none).
  - Rust gave no answer for crate outside session workspace -> NOT proven from a session.
  - TS server & pyright are pinned copies: [pinned-copies.md](pinned-copies.md).
- **Cookbook TS server (`lspServers` in Cookbook `plugin.json`):** `typescript-lsp@claude-plugins-official` is OFF (why: 2 plugins cannot both take `.ts`). Starts w/o syntax server or typings installer -> 286 MB vs 688 MB/session, hover & diagnostics unchanged (measured 27 November 2026; why: laptop memory, paid per TS repo session). Undo: turn official plugin back on in `~/.claude/settings.json`.
- **Multi-file code-shape change (`ast-grep`):** `ast-grep run -p '<pattern>' -l <language> <folder>` finds pattern (code w/ `$HOLES`); `--rewrite '<new code>'` rewrites. Read matches before rewrite. Literal strings stay w/ `rg`.
