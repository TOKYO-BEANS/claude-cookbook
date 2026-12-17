# Self-refilling multi-lane work queue

Owner outcome (9, 15 & 16 Dec 2026): active owned repos keep validated queues (skip frozen Stack Atlas) w/ 3-4 non-overlapping lanes refilling across Claude/Gemini/Codex Astra; idle spare quota -> zero-stop wins or proposals.

- **Script:** `<skill>/scripts/work-queue.mjs` (0-dep Node 24+); default `./docs/work-queue.json` (`--file`/`--queue`).
- **Cross-repo coverage:** active `TOKYO-BEANS/*` repos keep `docs/work-queue.json` (`add --init`; `items: []` when idle), auto-discovered on `origin/spine-mirror/main` (else `origin/main`) by Spine Mission Status & harvested 2x/day by Chief of Staff ([scheduled-runs](scheduled-runs.md)); public `TOKYO-BEANS/claude-cookbook` holds generic items ONLY (NEVER private client/product/repo names).

## Queue schema (`docs/work-queue.json`, `schemaVersion: 1`)

- Root: `schemaVersion: 1`, opt `description` (`<=500`), `defaultMaxLanes` (`1..16`, default `4`), `items: [...]`; each item:
  - `id`: unique lowercase kebab-case (`^[a-z0-9][a-z0-9-]{1,79}$`); `title` (`<=200`), `brief` (done criteria, `<=1000`), opt `note` (`<=500`).
  - `repo`: `owner/name` (no `.`, `..`, leading `-`, or `.git` suffix; NEVER `TOKYO-BEANS/Stack-Atlas` — why: needs `stack-atlas-onboard` or owner yes).
  - `targetMachine`: `spine` | `laptop` (default `spine`); `priority`: int `1..1000` (`1`=highest, default `100`; ties keep array order).
  - `areas`: non-empty lowercase [board](board.md) tags (no `.`/`..`; `slice`/`slice/*` reserved for board); `ownedFiles`: required repo-relative paths (`[]` ok; no `.`, `..`, leading `/`/`\`, drive prefix, leading/trailing spaces, NUL, or `Stack-Atlas`/`Stack-Atlas.git` segment).
  - `dependsOn`: acyclic DFS-verified IDs (must be `done` first); `status`: `ready` | `in-progress` | `blocked-on-owner` | `done`.
  - `preferredTeammate`: `auto` | `claude` | `gemini` | `codex` (`gemini`/`codex` forbidden on non-`TOKYO-BEANS/*` repos).

## Subcommands

```bash
WQ="$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/work-queue.mjs"
node "$WQ" validate [--file <path>] [--json]
node "$WQ" status [--file <path>] [--json]
node "$WQ" next [--file <path>] [--max-lanes 4] [--active-lanes N] [--max-codex-lanes 1] [--active-codex-lanes N] [--caller auto|claude|gemini|codex] [--repo-dir <dir>] [--work-root <dir>] [--base-ref <ref>] [--board-json <path>] [--budget-json <path>] [--now <iso-or-ms>] [--json]
node "$WQ" mark <id> <status> [--file <path>] [--note "..."] [--clear-note] [--json]
node "$WQ" add --id <id> --title <t> --repo <o/n> --areas <a,b> --brief <text> [--files <p,q>] [--depends-on <ids>] [--status ready] [--priority <N>] [--preferred-teammate auto] [--target-machine spine] [--note "..."] [--init] [--file <path>] [--json]
```

- `mark`/`add` validate full queue pre-atomic write (`O_EXCL`/`O_NOFOLLOW`, `fchmodSync`, `fsync`, rename; refuse symlinks & >1 MiB); `add` appends w/o clobbering & rejects duplicate IDs.

## Teammate routing (via `model-budget.mjs --json`)

- Reads `model-budget.mjs --json` (parses exit-1 stdout if Claude unknown & Gemini/Codex present; `interpretBudget(raw).raw` keeps finite `usage.week`/`usage.fable`/`gemini.usage`/`codex.usage` for dashboards); newest flagship `high`+ ONLY ([model-budget](model-budget.md), [gemini-teaming](gemini-teaming.md)):
  - **Gemini** (`antigravity`, `gemini-*-neon`, `thought_level: "high"`): **Neon-first** default on `TOKYO-BEANS/*` `auto`/`gemini` (12 Dec 2026) while capacity holds.
  - **Codex** (`codex`, `gpt-*-astra`, `reasoningEffort: "high"`+): `preferredTeammate: "codex"` (`TOKYO-BEANS/*`) & `auto`/`gemini` fallback when Gemini down (`--max-codex-lanes 1`/`--active-codex-lanes` caps 5h stampedes; Codex down/capped -> Gemini 1st, else Claude).
  - **Claude** (`claudeAgent`, `claude-fable-*`/`claude-opus-*`, `effort: "high"`): `preferredTeammate: "claude"` (hard/security/`sa-*`/untrusted), non-`TOKYO-BEANS/*`, `--caller claude` (fresh-worktree `codex-start-gate`), & own-repo fallback when Gemini & Codex unavailable; Opus while banked reset awaits redeem (`redeem && !held`).
  - **`action: "wait"`:** ONLY when all eligible pools drained/missing/stale, or Claude unavailable w/ `--caller claude` or Claude-required ready slices (non-`TOKYO-BEANS/*` or `preferredTeammate: "claude"`).
  - **Board & overlap guard:** skips `ready` slices overlapping active [board](board.md) claim or `in-progress` item (`slice:<id>`/`slice/<id>` exact `item.id` same/unset repo, never prefix/generic `slice`, so waiting lanes drop shared files w/o relaunch; `areas` any repo, exact/prefix; `ownedFiles` same repo, excl. `docs/work-queue.json`/repo-relative `--file`), counting unclaimed `in-progress` toward `maxLanes`. Ignores `STALE` (>=12h), EXCEPT `waiting` <72h w/ future UTC/offset `wakeAt`/`ETA`/`waiting` (<=7d). `waiting` blocks overlap yet holds no lane (incl. owned `in-progress`: same repo + `slice:<id>`/`slice/<id>`, exact area, or non-shared file; why: parked chats stalled refill at `cap-reached`).
- **Idle discovery & `blocked-on-owner`:** when local (`targetMachine === "spine"`) `ready` queues empty w/ spare quota, Spine Mission Status (`💡 Proactive: idle queues & proposals`) + Chief of Staff audit non-frozen repos -> queue/launch zero-stop wins, check offline (`>2h`) `laptop` slices for separable Spine prep, & batch un-asked `blocked-on-owner` items in 1 `ask_question` picker (max 1 open; [scheduled-runs](scheduled-runs.md), [owner-questions](owner-questions.md)).

## Auto-refill (every lane close)

1. `node "$WQ" mark <id> done` in Change BEFORE landing (why: unmarked slice re-selects post `board.mjs done`).
2. Land via Spine (`spine bridge submit --wait` + `spine-mirror/main`; backup PR if asked), Release Maintenance, & `board.mjs done` 1st.
3. Run `node "$WQ" next --max-lanes 4` (Claude passes `--caller claude` to avoid `codex-start-gate` on fresh worktrees; `--file <path>` outside cwd).
4. On `action: "launch"`:
   - `boardWarning` (`board.mjs` failed): check `t3_thread_list` & active Changes/PRs 1st.
   - **Start check (local/remote):** if `launchHint.codexStartCheckRequired` (non-Claude) or caller is Gemini, run `node "$HOME/.claude/plugins/marketplaces/claude-cookbook/plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs" <repo-short> <checkout-dir>` 1st locally (`0`|`3` only; stop else; on `3` ignore changed Cookbook pages). Cross-machine non-Claude (`targetMachine` != caller) -> brief tells remote thread: run `codex-start-check.mjs <repo-short> <folder>` 1st, stop on `1` ([parallel-chats](parallel-chats.md), [gemini](gemini.md)).
   - **Launch:** `t3_thread_launch` w/ `launchHint.workspaceStrategy` (`{ type: "worktree", baseRef, startFromOrigin: true }`; `resolveCanonicalBaseRef` picks `origin/spine-mirror/main` if present & not behind `origin/main`, else `origin/main`; override `--base-ref`/`--repo-dir`/`--work-root`), `startFromOrigin: true`, **OMIT `delegatedFrom`**, `modelSelection: { provider: launchHint.providerInstanceId, instanceId: launchHint.providerInstanceId, model: launchHint.model, options: launchHint.options }`, & `launchHint.landMode` (`spine-change` on `TOKYO-BEANS/*`, else `github-pr`; in `formatNextText`). Brief passes Ambition Check ([ambitious-execution](ambitious-execution.md)), claims via `board.mjs claim` 1st, lands per `landMode`, & marks `done`.
   - Settle caller (`t3_thread_organize`, `settle`).
5. On `cap-reached`, `idle`, or `wait`: launch nothing & settle (note `boardWarning`); on `wakeRecommended` snooze (step 6), never settle.
6. **Auto-wake (`wait`):** emits `wakeAt` (earliest future reset + 5m `WAKE_BUFFER_MS`; now + 30m `WAKE_FALLBACK_MS` if none, or sooner & any reset stale/missing/invalid), `wakeSource` (`budget-reset` | `fallback-30m` | `null`), `wakeRecommended` (`activeLanes === 0`). If recommended: 1-time `schedule_task` (`bindToCurrentThread: true`, type `once`) at `wakeAt` rerunning step 3 & snooze until then (why: no lane close left to refill).
