# Global self-refilling multi-lane work queue (9 December 2026)

Branch `t3/global-multi-lane-work-queue`.

## Owner decisions recorded verbatim
- **Date:** 2026-12-09
- **Source thread:** `60a04645-e5e5-4da5-ab77-1894db052c26` (`Coordinating Parallel Threads for Development`)
- **Decision 1 (self-refilling multi-lane queue with Claude Code + Gemini teaming):**
  - Question as asked: `Which long-term fix should we build now?` (Option 1: `Fix both permanently: self-refilling work queue + archive Gemini chats into Weekly Lessons & audit recent "remember" items`)
  - Owner's exact words: `so i would say option 1. but remember you have a teammate Claude Code? what happens to him or her? I want long term solutions i dont want to repeat myself.`
- **Decision 2 (global Cookbook rollout + 5 generic cross-repo capability promotions + daily harvest scan):**
  - Question as asked: `How would you like to proceed with the global rollout and cross-repo scan?`
  - Owner's selected option: `(Recommended) Yes — make the work queue global, load all 5 gems for auto-pickup, and add the daily 06:30 UTC cross-repo harvest scan`

## What changed
- **`plugins/cookbook/skills/cookbook/scripts/work-queue.mjs`** (new zero-dependency Node 24+ universal CLI):
  - Works for any current or future repository holding a `docs/work-queue.json` (`--file <path>` or alias `--queue <path>`, defaults to `./docs/work-queue.json`).
  - `validate`: validates `schemaVersion: 1`, unique kebab-case IDs, valid repo `owner/name` segments (no `.`, `..`, or leading `-`), valid `status` (`ready` | `in-progress` | `blocked-on-owner` | `done`), valid `preferredTeammate` (`auto` | `claude` | `gemini`), optional `targetMachine` (`spine` | `laptop`) and `priority` (`1..1000`, `1` = highest), acyclic `dependsOn` (3-color DFS), path safety (rejects leading/trailing spaces, `.`/`..`, absolute/drive paths, NUL), `TOKYO-BEANS/Stack-Atlas` protection, and `TOKYO-BEANS/*` restriction for `preferredTeammate: "gemini"`.
  - `status`: concise summary counts (`ready`, `readyUnblocked`, `in-progress`, `blocked-on-owner`, `done`) and priority-ordered next ready slices.
  - `next`: enforces `--max-lanes` (counting active board claims + unclaimed `in-progress` items without double-counting), skips slices with unmet dependencies or active `board.mjs` / `in-progress` area or file overlaps (ignoring `STALE` claims >= 12h), and routes dynamically via sibling `model-budget.mjs --json` (compatible with both legacy and bidirectional Claude/Gemini schemas, including exit-1 stdout JSON): Claude Code (newest flagship Fable/Opus at `effort: "high"`) automatically rejoins whenever Claude has budget (`!held`, using Opus when `redeem && !held`), Gemini (newest flagship codename at `thought_level: "high"`) handles `TOKYO-BEANS/*` fan-out lanes and Claude-spent failover, and `action: "wait"` is returned only when both subscriptions are drained/unavailable or remaining ready slices require Claude while Claude is unavailable. Emits `launchHint` (`startFromOrigin: true`, `omitDelegatedFrom: true`, `codexStartCheckRequired`).
  - `mark` and `add`: serialize mutations with a safe `O_EXCL`/`O_NOFOLLOW` lock file (`withQueueLock`, verifying `(dev, ino)` before release and serializing stale-lock recovery), validate the full queue before writing atomically (`O_EXCL`/`O_NOFOLLOW`, `fchmodSync`, `fsync`, atomic rename, 1 MiB size cap, refuses symlinks); `add` safely appends without clobbering existing items (supports `--init` to bootstrap a new repo queue) and parses CSV flags strictly so invalid values fail validation.
- **`plugins/cookbook/skills/cookbook/recipes/work-queue.md`** (new Spec v2 compressed recipe) and **`plugins/cookbook/skills/cookbook/recipes/board.md`** (1-line cross-link so `SKILL.md` reachability holds with zero overlap against active sibling Cookbook PRs): documents universal repo opt-in, schema, CLI subcommands, Claude/Gemini routing, and the lane-close auto-refill procedure (`mark <id> done` in PR -> merge + release maintenance -> `board.mjs done` -> `work-queue.mjs next --max-lanes 4` -> `codex-start-check.mjs` -> `t3_thread_launch` omitting `delegatedFrom` -> `settle`).
- **`docs/work-queue.json`** (public-safe Cookbook queue): pre-loads the 5 generic cross-repo capability promotions (`shared-visual-judge-failover`, `shared-speed-budget-gates`, `shared-secure-env-guard`, `shared-atomic-io-helper`, `shared-repo-blueprint-templates`) with disjoint areas/files and zero private client/product/repository names.
- **`scripts/work-queue.test.mjs`**: 15 unit tests covering validation, symlink/size-bound atomic I/O, serialized concurrent locking and displaced-holder safety, board overlap & stale filtering (with `T3CODE_THREAD_ID` stripped on live `board.mjs look`), fail-closed legacy + bidirectional `model-budget.mjs` routing, `in-progress` overlap/lane counting, strict `mark`/`add`/`status`/`next` CLI flows, and zero executable `/tmp` shims (`noexec /tmp` safe).
- **`plugins/cookbook/compression-manifest.json`**: updated only `skills/cookbook/recipes/work-queue.md` and `skills/cookbook/recipes/board.md` with `audited: true` after independent semantic audit.

## Verification
- Independent non-author Gemini 4 Neon High Spec v2 semantic, code, security, `noexec /tmp`, and public-repo privacy audit caught 3 HIGH (auto-refill missing `mark <id> done` + `boardWarning` on launch; leading-space and trailing `/Stack-Atlas` path-guard bypasses; preemptive `// nosemgrep:` removal), 6 MEDIUM, and 5 LOW findings — all fixed and verified on independent re-audit with zero remaining findings (`work-queue.md`: 6,993 bytes Read cost vs 8,500 limit, `filler=0`; `board.md`: 4,132 bytes Read cost).
- Local verification: `node --test scripts/work-queue.test.mjs` (15/15 pass), `work-queue.mjs validate` on Cookbook `docs/work-queue.json` (5 items) and cross-repo schema check, `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`.
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in Depot sandbox via `sandbox-run.mjs` (recorded on PR).
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and PR review run on the latest head commit before merge.
- Post-merge release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-09-global-work-queue/release-<sha>.log`.

## Outstanding
- The 5 pre-loaded generic cross-repo promotion slices in `docs/work-queue.json` are `ready` for automatic multi-lane pickup.

## Dead ends
- None.

## Evidence
- Test runs, independent audit results, CI checks, and PR review recorded on this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-09-global-work-queue/release-<sha>.log`
