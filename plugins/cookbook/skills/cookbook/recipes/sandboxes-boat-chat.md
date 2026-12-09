# Whole Claude chats on boat

Standing route since 27 Nov 2026 (trial kept same day; owner dialog "option 2"): not all threads need to start on boat—use when fitting, compute-limited, or proactively before limits so PC never throttles again. Why: local chat uses 0.3–4 GB RAM w/ children vs 1 local `ssh` forward (6 MB) for boat.

- **What:** T3 Code server in boat sandbox via `boat forward`, linked to local T3 as an environment. Full T3 chat: Claude Code runs on owner's subscription via boat's AI credentials proxy (placeholder keys only; plan token NEVER enters sandbox, unlike [Depot](sandboxes-claude.md)). Opus 5.5, high effort.
- **Money:** boat plan USD 20/mo (next 16 Dec 2026); proxy USD 1/day while on (same-day restart adds nothing, seen 27 Nov) + USD 1/1,000 reqs from wallet. Both inside owner's standing yes.
- **Stops:** wallet top-up, larger plan, or size > `default` stops for owner. `boat-chat.mjs up` warns aloud if wallet < USD 5.

## Which chats start on boat

- **Fits boat:** long, self-contained work in our own repos (build, refactor, test-and-fix loop, review round) needing nothing local: no key-store key, display/desktop app, local-only MCP server, owner sign-in, or device. No GitHub login in sandbox (granting one = access change): commit there, `pull` back, open PR locally.
- **Stays local:** needs any item above; short job (minutes); owner mail/photos/files; sending/publishing/changing a live site; customer data; turn-by-turn owner-steered chat.
- **When:** fitting chat starts on boat when long or laptop nears limits; short fitting chat stays local while laptop has room.

## Offload before the laptop runs short

- `node <this skill's folder>/scripts/boat-chat.mjs where` -> prints `boat` or `local` + reasons from Linux counters (`laptop-load-lib.mjs` in plugin hooks).
- **Near limits (ANY):** mem avail < 25% RAM (room for 1 local chat); swap >= 90% used w/ mem avail < 35%; mem pressure (`some`, 1 min) >= 5%; CPU pressure >= 30%; load >= 1/CPU.
- **Launch hook:** before local `t3_thread_launch` or `create_threads` (no `environmentId`), `owner-answers` hook checks load; when near, blocks once (10 min cooldown) w/ reasons -> fitting chat goes to boat, rest repeat call. Launches w/ `environmentId` skip check.
- **Owner-started & running chats:** notified at owner msg, 1x/hr (`laptop-load-note.mjs`); fitting chat moves w/ brief. Idle chats: [setup](sandboxes-setup.md).
- **Returning laptop chats to `spine`:** once laptop-only steps finish & remaining work can run on `spine`, return automatically via `t3_thread_handoff` + `worktree-roundtrip.mjs` ([spine-roundtrip](spine-roundtrip.md); reminded 1x/hr by `owner-answers.mjs` on laptop).

## Bring a chat up, and down

- **`boat-chat.mjs up`:** `node <this skill's folder>/scripts/boat-chat.mjs up <repository folder> [--hours 4] [--type small|default] [--push]` (~10 s stopped, ~30 s new):
  - Proxy on; resumes recorded sandbox or creates new (`small`, env `claude-proxy`); T3 at laptop's version (`npm` `--before` 24 h ago) w/ `linkedEnvironmentsEnabled`.
  - Pushes repo to `/home/user/<repo>-<branch>` if absent (same rules as `sandbox-run.mjs`: on upload list, git-tracked files w/ edits, no unnamed data-shaped file, Gitleaks clean; finding goes to owner) as git repo w/ 1 base commit (`--push` re-copies only over copy w/ no unpulled changes).
  - Starts `t3 serve` on `127.0.0.1:3773` (restarted after resume), `boat forward` to `127.0.0.1:13773`, keeps or re-pairs link; prints `environmentId` & path.
  - Then `t3_project_create` (that env & path; set default model afterwards via `t3_project_update`) + `t3_thread_launch` (model `claude-opus-5-5`, effort `high`).
  - 2nd repo: run `boat-chat.mjs up` again; 1 sandbox holds multiple chats (`small` = 4 GB; 1 chat left 2.4 GB free).
- **`boat-chat.mjs pull`:** `boat-chat.mjs pull <repository folder> [--apply]` -> exports all changes since last pull (or base commit), committed or not, as 1 patch in `~/.local/share/boat-chat/patches/`. Gitleaks scans first (finding -> exit 4, nothing applied, owner decides). `git apply --check` verifies locally; `--apply` applies only to folder w/ no local changes and only then marks it pulled. Review, commit, ship locally (job's own branch/worktree).
- **`boat-chat.mjs down`:** `boat-chat.mjs down [--delete]` once last boat chat settled & pulled -> ends forward + `ssh`, stops sandbox (data/mem kept 14 d; `boat-chat.mjs up` resumes), turns proxy off when no `claude-proxy` sandbox runs.
  - `--delete`: deletes & unlinks ONLY when running AND no copy has unpulled changes (why: work lives only there).
  - `--discard`: deletes anyway; requires owner's word for that work.
- **`boat-chat.mjs status`:** shows load, sandbox, proxy, forward, link, wallet. State: `~/.local/share/boat-chat/state.json` (sandbox id & repos).
- **Auto-stop:** stops after `--hours`; working chat pauses w/ it and resumes after `boat-chat.mjs up`. Long job: `boat-chat.mjs up --hours 8`.

## What the script keeps right (the traps of 27 November)

- Resume rotates proxy placeholder -> restart `t3 serve` or chat gets 401 (`"This placeholder credential is not valid any more"`). Thread keeps context.
- `t3 serve` binds `127.0.0.1` (why: sandbox inbound is open). NEVER read its log (why: prints pairing QR at start).
- Pipe pairing cred (`t3 auth pairing create --ttl 5m`) via stdin to `t3 environment link --from -`. NEVER pass on CLI or in output.
- Killing `boat forward` leaves child `ssh` holding port -> end both.
- boat labels running sandbox w/ no active work as `idle` -> counts as running (v1 misread as gone and made 2nd sandbox).
- T3 refuses link until `linkedEnvironmentsEnabled` is set. New sandbox gets new link (unlink old link at that address first); resumed keeps `environmentId`.
- Manual fallback if script fails: run `up` steps in `boat-chat.mjs` in order; `boat exec` times out at 30 s unless `--timeout` set.

## Numbers (27 November 2026, `small`, the Cookbook)

- 6 turns real work + full suite (797 passed): 23 proxied reqs (USD 0.023), 355 plan s (USD 0.0036 of plan), USD 1 proxy day. Sandbox RAM: T3 server 441 MB, Claude Code 253 MB; 2.4/4 GB free.
- Chat hr: compute inside plan (552 h `default` left that day; 2x for `small`); proxy ~440 reqs/active model hr (USD 0.44), USD 0 waiting. Day w/ 3 active model hrs: ~USD 2.3. [The comparison](../options/sandboxes.md).
- Simpler no-T3 route: `boat prompt <id> --provider claude --model opus-5-5 --reasoning-effort high "<prompt>"`, then `--resume <conversation>` (50 MB local).
