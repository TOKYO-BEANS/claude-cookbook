# Self-refilling multi-lane work queue

Owner outcome (9, 15 & 16 Dec 2026): active owned repos keep validated queues (empty when idle; skip frozen Stack Atlas) w/ 3-4 parallel non-overlapping lanes refilling across Claude, Gemini, & Codex Astra w/o manual nudges.

- **Script:** `"$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"` (0-dep Node 24+). Default: `./docs/work-queue.json` (`--file`/`--queue <path>`).
- **Cross-repo coverage:** active `TOKYO-BEANS/*` repos keep `docs/work-queue.json` (`add --init`; `items: []` when idle), auto-discovered from `origin/spine-mirror/main` (else `origin/main`) by Spine Mission Status & harvested 2x daily by Chief of Staff ([scheduled-runs](scheduled-runs.md)). Public repos (`TOKYO-BEANS/claude-cookbook`) hold ONLY generic items (NEVER private client/product/repo names).

## Queue schema (`docs/work-queue.json`, `schemaVersion: 1`)

- Root: `schemaVersion: 1`, optional `description` (`<= 500` chars), optional `defaultMaxLanes` (`1..16`, default `4`), `items: [...]`.
- Each item:
  - `id`: unique lowercase kebab-case (`^[a-z0-9][a-z0-9-]{1,79}$`).
  - `title`: non-empty string (`<= 200` chars); `brief`: concise done criteria (`<= 1000` chars); optional `note` (`<= 500` chars).
  - `repo`: `owner/name` (no `.`, `..`, leading `-`, or `.git` suffix; NEVER `TOKYO-BEANS/Stack-Atlas` — why: needs `stack-atlas-onboard` or owner yes).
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

- `mark`/`add` validate full queue before atomic write (`O_EXCL`/`O_NOFOLLOW`, `fchmodSync`, `fsync`, rename; refuse symlinks & >1 MiB). `add` appends w/o clobbering (safe for harvest scans) & rejects duplicate IDs.

## Teammate routing (via `model-budget.mjs --json`)

- Reads `model-budget.mjs --json` (parses exit-1 stdout if Claude unknown & Gemini/Codex present; `interpretBudget(raw).raw` keeps finite `usage.week`/`usage.fable`/`gemini.usage`/`codex.usage` for dashboards); newest flagship `high`+ ONLY ([model-budget](model-budget.md), [gemini-teaming](gemini-teaming.md)):
  - **Gemini** (`antigravity`, `gemini-*-neon`, `thought_level: "high"`): default **Neon-first** on `TOKYO-BEANS/*` `auto`/`gemini` slices (owner 12 Dec 2026) while capacity holds.
  - **Codex** (`codex`, `gpt-*-astra`, `reasoningEffort: "high"`+): `preferredTeammate: "codex"` on `TOKYO-BEANS/*` & `auto`/`gemini` own-repo failover when Gemini unavailable (before Claude).
  - **Claude** (`claudeAgent`, `claude-fable-*`/`claude-opus-*`, `effort: "high"`): `preferredTeammate: "claude"` (hard, security, `sa-*`, untrusted vetting), non-`TOKYO-BEANS/*`, `--caller claude` refills (fresh-worktree `codex-start-gate`), & own-repo failover when Gemini & Codex unavailable. Uses Opus while banked reset awaits redeem (`redeem && !held`).
  - **`action: "wait"`:** ONLY when all eligible pools drained/missing/stale, or Claude unavailable while `--caller claude` or ready slices require Claude (non-`TOKYO-BEANS/*` or `preferredTeammate: "claude"`).
  - **Board & queue overlap guard:** skips `ready` slices overlapping an active [board](board.md) claim or `in-progress` item (`slice:<id>`/`slice/<id>` exact `item.id` same/unset repo, never prefix/generic `slice`, so waiting lanes drop shared files w/o relaunch; `areas` any repo, exact/prefix; `ownedFiles` same repo, excl. `docs/work-queue.json`/repo-relative `--file`), counting unclaimed `in-progress` items toward `maxLanes`. Ignores `STALE` claims (>=12h), EXCEPT `waiting` <72h w/ parsed future UTC/offset `wakeAt`/`ETA`/`waiting` (<=7d). `waiting` claims block overlap yet hold no lane (incl. owned `in-progress`: same repo + `slice:<id>`/`slice/<id>`, exact area, or non-shared file; why: parked chats once stalled refill at `cap-reached`).

## Auto-refill procedure (every lane close)

1. Mark slice `done` (`node "$WQ" mark <id> done`) in its Change BEFORE landing (why: unmarked slice re-selects after `board.mjs done`).
2. Land via Spine (`spine bridge submit --wait` + `spine-mirror/main`; backup PR only if asked), run Release Maintenance, & `board.mjs done` FIRST.
3. Run `node "$WQ" next --max-lanes 4` (Claude callers pass `--caller claude` to avoid `codex-start-gate` on fresh worktrees; `--file <path>` if outside cwd).
4. On `action: "launch"`:
   - `boardWarning` present (`board.mjs` failed): verify `t3_thread_list` & active Changes/PRs before launching.
   - **Start check (local & remote):** if `launchHint.codexStartCheckRequired` (non-Claude target) OR caller is Gemini/Antigravity, run `node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs" <repo-short> <checkout-dir>` FIRST on local launches (proceed ONLY on `0`|`3`; stop else; on `3`, ignore changed Cookbook pages). Cross-machine non-Claude launches (`targetMachine` != caller's) -> brief tells remote thread to run `codex-start-check.mjs <repo-short> <folder>` FIRST & stop on `1` ([parallel-chats](parallel-chats.md), [gemini](gemini.md)).
   - **Launch next lane:** `t3_thread_launch` w/ `launchHint.workspaceStrategy` (`{ type: "worktree", baseRef, startFromOrigin: true }`; `resolveCanonicalBaseRef` picks `origin/spine-mirror/main` if present & not behind `origin/main`, else `origin/main`; override: `--base-ref`/`--repo-dir`/`--work-root`), `startFromOrigin: true`, **OMIT `delegatedFrom`**, `modelSelection: { provider: launchHint.providerInstanceId, instanceId: launchHint.providerInstanceId, model: launchHint.model, options: launchHint.options }`, & `launchHint.landMode` (`spine-change` on `TOKYO-BEANS/*`, else `github-pr`; in `formatNextText`). Brief passes Ambition Check ([ambitious-execution](ambitious-execution.md)), posts `board.mjs claim` 1st, lands per `landMode`, & runs `work-queue.mjs mark <id> done`.
   - Settle finished thread (`t3_thread_organize`, `settle`).
5. On `cap-reached`, `idle`, or `wait`: launch nothing & settle (note `boardWarning` if present); on `wakeRecommended` snooze (step 6), never settle.
6. **Auto-wake (`wait`):** emits `wakeAt` (earliest future reset + 5m `WAKE_BUFFER_MS`; now + 30m `WAKE_FALLBACK_MS` if none, or sooner & any reset stale/missing/invalid), `wakeSource` (`budget-reset` | `fallback-30m` | `null`), `wakeRecommended` (`activeLanes === 0`). If recommended: 1-time `schedule_task` (`bindToCurrentThread: true`, type `once`) at `wakeAt` rerunning step 3 & snooze until then (why: no lane close left to rerun refill; queue stalls).
