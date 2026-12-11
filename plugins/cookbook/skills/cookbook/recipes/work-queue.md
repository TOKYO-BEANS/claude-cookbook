# Self-refilling multi-lane work queue

Owner outcome (9 December 2026): any repo keeps 3-4 parallel non-overlapping work lanes refilling automatically across Claude Code & Gemini w/o manual owner nudges.

- **Script:** `"$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"` (zero-dependency Node 24+). Default queue file: `./docs/work-queue.json` (override w/ `--file <path>` or alias `--queue <path>`).
- **Universal opt-in (any repo):** add `docs/work-queue.json` (or bootstrap w/ `add --init`). Works for every `TOKYO-BEANS/*` repo; public repos (`TOKYO-BEANS/claude-cookbook`) hold ONLY generic cross-repo items (NEVER private client, product, or private repo names).

## Queue schema (`docs/work-queue.json`, `schemaVersion: 1`)

- Root: `schemaVersion: 1`, optional `description` (`<= 500` chars), optional `defaultMaxLanes` (`1..16`, default `4`), `items: [...]`.
- Each item:
  - `id`: unique lowercase kebab-case (`^[a-z0-9][a-z0-9-]{1,79}$`).
  - `title`: non-empty string (`<= 200` chars); `brief`: concise done criteria (`<= 1000` chars); optional `note` (`<= 500` chars).
  - `repo`: `owner/name` (no `.`, `..`, leading `-`, or `.git` suffix; NEVER `TOKYO-BEANS/Stack-Atlas` — why: Stack Atlas changes require `stack-atlas-onboard` or explicit owner sign-off).
  - `targetMachine`: `spine` | `laptop` (optional, defaults to `spine`).
  - `priority`: optional int `1..1000` (`1` = highest, default `100`; ties keep array order).
  - `areas`: non-empty lowercase [board](board.md) tags (no `.`/`..` segments); `ownedFiles`: required array (`[]` allowed) of repo-relative paths (NO `.`, `..`, leading `/` or `\`, drive prefix, leading/trailing spaces, NUL, or `Stack-Atlas`/`Stack-Atlas.git` segment).
  - `dependsOn`: item IDs that must be `done` first (acyclic, verified by DFS).
  - `status`: `ready` | `in-progress` | `blocked-on-owner` | `done`.
  - `preferredTeammate`: `auto` | `claude` | `gemini` (`gemini` forbidden on non-`TOKYO-BEANS/*` repos).

## Subcommands

```bash
WQ="$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"
node "$WQ" validate [--file <path>] [--json]
node "$WQ" status   [--file <path>] [--json]
node "$WQ" next     [--file <path>] [--max-lanes 4] [--active-lanes N] [--board-json <path>] [--budget-json <path>] [--now <iso-or-ms>] [--json]
node "$WQ" mark     <id> <status> [--file <path>] [--note "..."] [--clear-note] [--json]
node "$WQ" add      --id <id> --title <t> --repo <o/n> --areas <a,b> --brief <text> [--files <p,q>] [--depends-on <ids>] [--status ready] [--priority <N>] [--preferred-teammate auto] [--target-machine spine] [--note "..."] [--init] [--file <path>] [--json]
```

- `mark` & `add` validate the full queue before writing atomically (`O_EXCL`/`O_NOFOLLOW`, `fchmodSync`, `fsync`, rename; refuse symlinks & > 1 MiB payloads). `add` appends w/o clobbering (safe for daily harvest scans) & fails on duplicate IDs.

## Teammate routing (via `model-budget.mjs --json`)

- Reads sibling `model-budget.mjs --json` (parses stdout even on exit `1` when Claude is unknown & Gemini status is present) & enforces newest flagship sibling at `high` ONLY ([model-budget](model-budget.md), [gemini-teaming](gemini-teaming.md)):
  - **Claude Code** (`claudeAgent`, newest `claude-fable-*` / `claude-opus-*` w/ `effort: "high"`): rejoins automatically whenever Claude has budget (`!held`); handles all `preferredTeammate: "claude"` slices (`sa-*`, untrusted vetting, cross-model reviews), non-`TOKYO-BEANS/*` repos, lead lanes (`fable` w/ `activeLanes < 2`, or `opus` w/ `activeLanes === 0`), & takes over `gemini`/`auto` slices whenever Gemini is drained/unavailable. Uses Opus while a banked reset awaits owner redeem (`redeem && !held`).
  - **Gemini** (`antigravity`, newest non-banned flagship codename — currently `gemini-*-neon` — w/ `thought_level: "high"`): handles `TOKYO-BEANS/*` parallel fan-out lanes & takes over `TOKYO-BEANS/*` `auto` slices when Claude is drained, paused, `held`, or unknown.
  - **`action: "wait"`:** emitted ONLY when both subscriptions are drained, Claude is unavailable (drained, `held`, or unknown) & Gemini is drained/missing/stale, or remaining ready slices require Claude (non-`TOKYO-BEANS/*` or `preferredTeammate: "claude"`) while Claude is unavailable.
  - **Board & queue overlap guard:** skips any `ready` slice overlapping an active [board](board.md) claim or `in-progress` queue item (`areas` across any repo, exact/prefix; `ownedFiles` in same repo) & counts unclaimed `in-progress` items toward `maxLanes`; ignores `STALE` board claims (>= 12h). `waiting` claims (parked/snoozed chats) still block overlapping slices but hold no lane (incl. `in-progress` items they own: same repo + exact area or overlapping file; why: parked chats once filled every lane & stalled refill at `cap-reached`).

## Auto-refill procedure (every lane close)

1. Mark the finished slice `done` (`node "$WQ" mark <id> done`) in its PR BEFORE merging (why: once `board.mjs done` clears the claim, an unmarked slice would be re-selected immediately).
2. Merge & verify PR, run post-merge Release Maintenance, & run `board.mjs done` FIRST (removes own claim so lane count & overlap checks are accurate).
3. Run `node "$WQ" next --max-lanes 4` (add `--file <path>` if queue lives outside cwd).
4. On `action: "launch"`:
   - `boardWarning` present (`board.mjs` exited non-zero or failed to spawn): verify `t3_thread_list` & open PRs before launching (why: remote claims could not be read).
   - **Start check (local & remote):** whenever `launchHint.codexStartCheckRequired` is `true` (non-Claude target) OR caller is Gemini/Antigravity, run `node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs" <repo-short> <checkout-dir>` FIRST on local launches (proceed ONLY on exit `0` or `3`; stop on ANY other exit; on `3`, do NOT lean on Cookbook pages changed since). For cross-machine non-Claude launches (`targetMachine` != caller's machine), local `codex-start-check.mjs` cannot inspect remote paths -> brief tells remote thread to run `codex-start-check.mjs <repo-short> <folder>` FIRST & stop on exit `1` ([parallel-chats](parallel-chats.md), [gemini](gemini.md)).
   - **Launch next lane:** call `t3_thread_launch` (`workspaceStrategy: worktree`, `startFromOrigin: true` from default branch, **OMITTING `delegatedFrom`** — why: threads with `delegatedFrom` are hidden from T3 Code's top-level Working view across local & linked machines), mapping `launchHint` to `modelSelection: { provider: launchHint.providerInstanceId, instanceId: launchHint.providerInstanceId, model: launchHint.model, options: launchHint.options }`. Brief must pass the Ambition Check ([ambitious-execution](ambitious-execution.md): bold outcome, measure-first harness, Explore-then-Extract when pushing ceilings), instruct posting `board.mjs claim` first, & instruct running `work-queue.mjs mark <id> done` in its PR. If a Claude caller's `codex-start-gate` hook denies non-Claude `t3_thread_launch` ([parallel-chats](parallel-chats.md)), launch a Claude lane when Claude has budget or follow [gemini-teaming](gemini-teaming.md) rather than bypassing the hook.
   - Settle finished thread (`t3_thread_organize`, action `settle`).
5. On `cap-reached`, `idle`, or `wait`: launch nothing & settle finished thread (note `boardWarning` in reply if present); on `wakeRecommended` snooze (step 6), never settle.
6. **Auto-wake (`wait`):** adds `wakeAt` (earliest future reset + 5m `WAKE_BUFFER_MS`; now + 30m `WAKE_FALLBACK_MS` if none, or sooner & any reset stale/missing/invalid), `wakeSource` (`budget-reset` | `fallback-30m` | `null`), `wakeRecommended` (`activeLanes === 0`). If recommended: one-time `schedule_task` (`bindToCurrentThread: true`, type `once`) at `wakeAt` rerunning step 3 & snooze thread until then (why: no lane close left to rerun refill; queue stalls).
