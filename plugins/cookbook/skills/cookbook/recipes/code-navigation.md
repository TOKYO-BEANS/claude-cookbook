# Code navigation

- **Graphify:** answers structure queries from indexed snapshot. Compare `commitSha` w/ branch. Semantic match may name a different symbol. Empty caller list does NOT prove code is unused.
  - Unindexed changes (branch, local edits) -> `rg` & reading.
  - `set_workspace` changes account-wide default & `remember` saves workspace-shared note -> use either ONLY on purpose. Keep private data out of queries.
- **Language servers (4 Claude Code plugins behind `LSP`):** query current checkout (def, refs, symbol type), incl. unindexed changes.
  - Proven 19 November 2026: TypeScript/JavaScript, Python (pyright), Go (gopls).
  - TS server needs `typescript` w/ `tsserver`: 6.0.3 installed (why: 7.0.2 ships none).
  - Rust gave no answer for crate outside session workspace -> NOT proven from a session.
  - TS server & pyright are pinned copies: [pinned-copies.md](pinned-copies.md).
- **Cookbook TS server (`lspServers` in Cookbook `plugin.json`):** `typescript-lsp@claude-plugins-official` is OFF (why: 2 plugins cannot both take `.ts`). Starts w/o syntax server or typings installer -> 286 MB vs 688 MB/session, hover & diagnostics unchanged (measured 27 November 2026; why: laptop memory, paid per TS repo session). Undo: turn official plugin back on in `~/.claude/settings.json`.
- **Multi-file code-shape change (`ast-grep`):** `ast-grep run -p '<pattern>' -l <language> <folder>` finds pattern (code w/ `$HOLES`); `--rewrite '<new code>'` rewrites. Read matches before rewrite. Literal strings stay w/ `rg`.
