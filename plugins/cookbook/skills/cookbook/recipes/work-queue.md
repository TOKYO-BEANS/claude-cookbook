# Self-refilling multi-lane work queue

Owner outcome (9 & 15 Dec 2026): any repo keeps 3-4 parallel non-overlapping lanes refilling across Claude Code, Gemini, & Codex Astra w/o manual nudges.

- **Script:** `"$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"` (0-dep Node 24+). Default: `./docs/work-queue.json` (`--file`/`--queue <path>`).
- **Universal opt-in (any repo):** add `docs/work-queue.json` (or `add --init`). Works for every `TOKYO-BEANS/*` repo; public repos (`TOKYO-BEANS/claude-cookbook`) hold ONLY generic cross-repo items (NEVER private client, product, or private repo names).

## Queue schema (`docs/work-queue.json`, `schemaVersion: 1`)

- Root: `schemaVersion: 1`, optional `description` (`<= 500` chars), optional `defaultMaxLanes` (`1..16`, default `4`), `items: [...]`.
- Each item:
  - `id`: unique lowercase kebab-case (`^[a-z0-9][a-z0-9-]{1,79}$`).
  - `title`: non-empty string (`<= 200` chars); `brief`: concise done criteria (`<= 1000` chars); optional `note` (`<= 500` chars).
  - `repo`: `owner/name` (no `.`, `..`, leading `-`, or `.git` suffix; NEVER `TOKYO-BEANS/Stack-Atlas` — why: requires `stack-atlas-onboard` or owner sign-off).
  - `targetMachine`: `spine` | `laptop` (optional, defaults to `spine`).
  - `priority`: optional int `1..1000` (`1` = highest, default `100`; ties keep array order).
  - `areas`: non-empty lowercase [board](board.md) tags (no `.`/`..`; `slice`/`slice/*` reserved for board); `ownedFiles`: required array (`[]` ok) of repo-relative paths (no `.`, `..`, leading `/`/`\`, drive prefix, leading/trailing spaces, NUL, or `Stack-Atlas`/`Stack-Atlas.git` segment).
  - `dependsOn`: item IDs that must be `done` first (acyclic, verified by DFS).
  - `status`: `ready` | `in-progress` | `blocked-on-owner` | `done`.
  - `preferredTeammate`: `auto` | `claude` | `gemini` | `codex` (`gemini`/`codex` forbidden on non-`TOKYO-BEANS/*` repos).

## Subcommands

```bash
WQ="$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"
node "$WQ" validate [--file <path>] [--json]
node "$WQ" status   [--file <path>] [--json]
node "$WQ" next     [--file <path>] [--max-lanes 4] [--active-lanes N] [--caller auto|claude|gemini|codex] [--repo-dir <dir>] [--work-root <dir>] [--base-ref <ref>] [--board-json <path>] [--budget-json <path>] [--now <iso-or-ms>] [--json]
node "$WQ" mark     <id> <status> [--file <path>] [--note "..."] [--clear-note] [--json]
node "$WQ" add      --id <id> --title <t> --repo <o/n> --areas <a,b> --brief <text> [--files <p,q>] [--depends-on <ids>] [--status ready] [--priority <N>] [--preferred-teammate auto] [--target-machine spine] [--note "..."] [--init] [--file <path>] [--json]
```

- `mark` & `add` validate full queue before atomic write (`O_EXCL`/`O_NOFOLLOW`, `fchmodSync`, `fsync`, rename; refuse symlinks & > 1 MiB payloads). `add` appends w/o clobbering (safe for daily harvest scans) & fails on duplicate IDs.

## Teammate routing (via `model-budget.mjs --json`)

- Reads sibling `model-budget.mjs --json` (parses exit-1 stdout if Claude unknown & Gemini/Codex present; `interpretBudget(raw).raw` keeps finite `usage.week`/`usage.fable`/`gemini.usage`/`codex.usage` for dashboards); newest flagship `high`+ ONLY ([model-budget](model-budget.md), [gemini-teaming](gemini-teaming.md)):
  - **Gemini** (`antigravity`, `gemini-*-neon`, `thought_level: "high"`): default **Neon-first** for `TOKYO-BEANS/*` `auto` & `gemini` slices (owner, 12 Dec 2026) while Gemini has capacity.
  - **Codex** (`codex`, `gpt-*-astra`, `reasoningEffort: "high"`+): handles `preferredTeammate: "codex"` on `TOKYO-BEANS/*` & takes `auto`/`gemini` own-repo slices when Gemini is drained/unavailable (before Claude).
  - **Claude Code** (`claudeAgent`, `claude-fable-*`/`claude-opus-*`, `effort: "high"`): handles `preferredTeammate: "claude"` (hard, security, `sa-*`, untrusted vetting), non-`TOKYO-BEANS/*` repos, `--caller claude` refills (fresh-worktree `codex-start-gate`), & own-repo failover when Gemini & Codex are unavailable. Uses Opus while banked reset awaits redeem (`redeem && !held`).
  - **`action: "wait"`:** ONLY when all eligible subscriptions are drained/missing/stale, or Claude is unavailable while `--caller claude` or remaining ready slices require Claude (non-`TOKYO-BEANS/*` or `preferredTeammate: "claude"`).
  - **Board & queue overlap guard:** skips `ready` slices overlapping an active [board](board.md) claim or `in-progress` item (`slice:<id>`/`slice/<id>` exact `item.id` same/unset repo, never prefix/generic `slice`, so waiting lanes drop shared files w/o relaunch; `areas` any repo, exact/prefix; `ownedFiles` same repo, excl. `docs/work-queue.json`/repo-relative `--file`), counting unclaimed `in-progress` items toward `maxLanes`. Ignores `STALE` claims (>=12h), EXCEPT `waiting` <72h w/ parsed future UTC/offset `wakeAt`/`ETA`/`waiting` (<=7d). `waiting` claims block overlap yet hold no lane (incl. owned `in-progress`: same repo + `slice:<id>`/`slice/<id>`, exact area, or non-shared file; why: parked chats once stalled refill at `cap-reached`).

## Auto-refill procedure (every lane close)

1. Mark slice `done` (`node "$WQ" mark <id> done`) in its Change BEFORE landing (after `board.mjs done`, unmarked slice re-selects immediately).
2. Land via Spine (`spine bridge submit --wait` + `spine-mirror/main`; backup PRs only if requested), run post-land Release Maintenance, & run `board.mjs done` FIRST.
3. Run `node "$WQ" next --max-lanes 4` (Claude callers pass `--caller claude` to avoid `codex-start-gate` on fresh worktrees; `--file <path>` if outside cwd).
4. On `action: "launch"`:
   - `boardWarning` present (`board.mjs` exited non-zero/failed): verify `t3_thread_list` & active Changes/PRs before launching.
   - **Start check (local & remote):** whenever `launchHint.codexStartCheckRequired` is `true` (non-Claude target) OR caller is Gemini/Antigravity, run `node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs" <repo-short> <checkout-dir>` FIRST on local launches (proceed ONLY on `0`|`3`; stop otherwise; on `3`, ignore changed Cookbook pages). Cross-machine non-Claude launches (`targetMachine` != caller's) -> brief tells remote thread to run `codex-start-check.mjs <repo-short> <folder>` FIRST & stop on `1` ([parallel-chats](parallel-chats.md), [gemini](gemini.md)).
   - **Launch next lane:** `t3_thread_launch` w/ `launchHint.workspaceStrategy` (`{ type: "worktree", baseRef, startFromOrigin: true }`; `resolveCanonicalBaseRef` picks `origin/spine-mirror/main` if present & not behind `origin/main`, else `origin/main`; override: `--base-ref`/`--repo-dir`/`--work-root`), `startFromOrigin: true`, **OMIT `delegatedFrom`**, `modelSelection: { provider: launchHint.providerInstanceId, instanceId: launchHint.providerInstanceId, model: launchHint.model, options: launchHint.options }`, & `launchHint.landMode` (`spine-change` on `TOKYO-BEANS/*`, else `github-pr`; in `formatNextText`). Brief passes Ambition Check ([ambitious-execution](ambitious-execution.md)), posts `board.mjs claim` 1st, lands per `landMode`, & runs `work-queue.mjs mark <id> done`.
   - Settle finished thread (`t3_thread_organize`, action `settle`).
5. On `cap-reached`, `idle`, or `wait`: launch nothing & settle finished thread (note `boardWarning` in reply if present); on `wakeRecommended` snooze (step 6), never settle.
6. **Auto-wake (`wait`):** adds `wakeAt` (earliest future reset + 5m `WAKE_BUFFER_MS`; now + 30m `WAKE_FALLBACK_MS` if none, or sooner & any reset stale/missing/invalid), `wakeSource` (`budget-reset` | `fallback-30m` | `null`), `wakeRecommended` (`activeLanes === 0`). If recommended: one-time `schedule_task` (`bindToCurrentThread: true`, type `once`) at `wakeAt` rerunning step 3 & snooze thread until then (why: no lane close left to rerun refill; queue stalls).
