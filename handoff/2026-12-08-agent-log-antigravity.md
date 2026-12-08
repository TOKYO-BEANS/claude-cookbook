# Extend agent-log archive and digest for Antigravity/Gemini transcripts

**What changed.** Extended `agent-log` to archive and digest Antigravity/Gemini session transcripts alongside Claude Code and Codex:

- `plugins/cookbook/skills/cookbook/scripts/agent-log/archive.mjs`:
  - Added `discoverAntigravitySources()` for default discovery under `~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain` plus configurable root support via `defaultSources(home, { antigravityRoots })` and `--antigravity-root <folder>`.
  - Added strict `walkAntigravity()` scanning only `<brain>/<conv>/.system_generated/logs/transcript.jsonl`, rejecting symlinks at every path level (including trailing-slash roots and symlinked parent roots) and never touching auth, OAuth, credential, or sibling files.
  - Preserved `agentshield/sanitize.mjs` (`maskText`, `shapesIn`) credential masking, `0700` dirs / `0600` atomic `.jsonl.zst` writes, and idempotent `index.json` skipping; added `conversationId`/`conversation_id` to `ID_KEYS`, `thought_signature`/`thoughtSignature` to `DROPPED_KEYS`, and `data:image/...;base64,...` support in `IMAGE`.
- `plugins/cookbook/skills/cookbook/scripts/agent-log/digest.mjs`:
  - Extended `sessionSignals()` to parse Antigravity records (`PLANNER_RESPONSE`, `GENERIC`, `USER_INPUT`), pairing `tool_calls` with `GENERIC` results, normalizing tool and non-zero `run_command` exit errors through `signature(tool, text)`, unwrapping `<USER_REQUEST>`/`<user_request>` owner text while excluding harness/system messages, and recording owner-facing reply lengths.
  - Exported `archivedSessions()` and extended key parsing to read `antigravity/*/*.jsonl.zst` alongside `claude/*` while keeping compatibility with existing Claude/Codex archives and rejecting `.`/`..` path segments.
- `plugins/cookbook/skills/cookbook/recipes/learning-loop.md`, `plugins/cookbook/skills/cookbook/recipes/owner-replies.md`, and `plugins/cookbook/compression-manifest.json`: documented Antigravity/Gemini transcript archiving and digest coverage under Spec v2 with independent semantic audit.
- `scripts/agent-log.test.mjs`: added unit/integration tests for Antigravity discovery, strict file/symlink isolation, configurable roots, `0700`/`0600` perms, idempotent re-run, digest parsing and error clustering alongside Claude/Codex archives, and Proof Gate 1 redaction verification (decompressed `.jsonl.zst` scan with zero secret matches plus seeded canary detection).

**Verification.**
- Independent semantic audit (`research` subagent, `recipes/context-compression.md` stage 3): 0 HIGH / 0 MEDIUM / 0 LOW on both recipes; 3 MEDIUM and 4 LOW findings on the initial script/test diff (trailing-slash/parent symlink checks in `resolveBrainDir`, system-message filter and tag-strip order in `digest.mjs`, synthetic UUID and runtime-built assigned secret in `agent-log.test.mjs`, path-segment guard and CLI flag guard) — all fixed and re-tested.
- PR #344 review round 1 (`c425afe`): Graphify flagged 2 P2 archive-key collision risks in `safeScope` (distinct long/symbol-differing profile or conversation names mapping to the same key), and AI review noted 2 low findings (order-dependent configured-root scopes and untested CLI flag parsing). Fixed all 4 with collision-resistant hashed fallback in `safeScope`, path-derived `scopeForRoot`, exported `parseArgs`, and unit tests.
- `npm test`, `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` all passed (see PR Evidence for exact output).

**Outstanding.** None.

**Dead ends.** Initial `context-density-check.mjs --init-manifest` refreshed `updated_at` on all 130 manifest entries; reverted and updated only the 2 modified recipe entries cleanly.

**Evidence.** Test and check results are recorded in the PR description and GitHub Actions CI (`test`, `codeql`, `semgrep`).

**Release log.** Cookbook merges are checked with `after-merge.sh claude-cookbook claude-cookbook <sha>`.
