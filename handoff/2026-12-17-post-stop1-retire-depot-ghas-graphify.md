# Post-Stop #1 cutover: retire Depot, GHAS, Graphify Pro, Semgrep, Dependabot & Safe Chain

Owner approved Stop #1 cutover on 17 December 2026 (`TOKYO-BEANS/spine` `handoff/2026-12-17-stop-1-cutover-decision.md`, chat `mcp:launch:1ef05e7cd0b1ec3150309fa2e69bb7997fdca51924fa86c1f7a1e300921b0013`), retiring Depot CI/Sandboxes, GHAS Code Security/Secret Protection, Graphify Pro, Semgrep Supply Chain, Dependabot, Aikido Safe Chain, and Stack Atlas warm-backup paths while keeping thin `$0` GitHub Free glue (`origin/spine-mirror/main`, `board.mjs` `chat-board`, `codex-start-check.mjs`, public `claude-cookbook` marketplace).

**What changed**

- **Catalog & update tables (`plugins/cookbook/catalog.json`, `plugins/cookbook/skills/stack-updates/scripts/lib/{tables,report}.mjs`, `plugins/cookbook/skills/stack-updates/scripts/daily.mjs`, `plugins/cookbook/skills/cookbook/scripts/capability-drift.mjs`, `plugins/cookbook/skills/stack-updates/SKILL.md`):**
  - Deleted retired tools `depot`, `graphify` (Graphify Pro), `semgrep`, `aikido` (Safe Chain), `sa-onboard`, and `sa-triage` from `catalog.json` `tools` and added pending-uninstall `ignored` entries (`depot`, `depot@depot-skills`, `depot-skills`, `semgrep`, `stack-atlas-onboard`, updated `pysemgrep` & `aikido@claude-plugins-official`) so `stack-updates` inventory stays clean until Stop #5 post-cancellation uninstalls run.
  - Updated `spine`, `github` (thin `$0` GitHub Free glue), `graphifyy`, `Release Maintenance` (Spine-proof native), `gitleaks`, `osv-scanner`, `sa-build`/`sa-debug`/`sa-release`/`sa-research`/`sa-review`, `mise`, `boat`, `uv`, `language-servers`, `fast-check`, and `lean` descriptions/`uses` arrays; removed `depot/cli` and `semgrep/cli` from `VERSION_COMMANDS`, `depot` from `CONNECTION_CHECKS`, and retired tools from `capability-drift.mjs`; changed `report.mjs` project update text from Dependabot PRs to Spine Dep Watch Changes.
- **Forensic audit of `2026-12-17T04:02Z` ledger write & Spine-only `--vet` lockdown (`plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`, `plugins/cookbook/skills/stack-updates/scripts/vetting/{pinned-sandbox,pinned-vet,binary-vet}.sh`):**
  - Audited `~/.local/share/sandbox-run/ledger.jsonl` entry `7h90nh35f392n5t` (`2026-12-17T04:02Z`, 21.2 s @ 2 vCPU = USD 0.0021): triggered during the morning `04:00Z` vetting of `shopify-cli-5.2.5` (6 Gitleaks findings + `esbuild` install script) via explicit `VETTING_BACKEND=depot` fallback, while `mise-2026.12.9` and `uv-0.13.16` hit exit 75 (`osv-scanner exit 128: no package sources found`) on Spine because `pinned-sandbox.sh --cmd` copied only `$V/copy/.` and omitted `$V/lock/Cargo.lock`.
  - Removed all Depot Connect API (`api.depot.dev`), `depot-org`/`claude-depot` key reads, and `ledger.jsonl` writes from `sandbox-run.mjs`; locked `--vet` strictly onto Spine `scripts/spine-vet-sandbox.mjs` with zero Depot fallback; refused `--backend depot`, `--push`, `--claude`, `--list`, and `--stop` fail-closed (exit `75`).
  - Locked `pinned-sandbox.sh` `VETTING_BACKEND` to `spine` only, updated `--cmd` mode to stage tag lockfiles from `$V/lock/` into `$SB/.vet-lock/` (skipped by `SPINE_VET_PROBE_SCRIPT` `copyDir`) so Spine's recursive pre-run OSV scan reads `Cargo.lock`/`go.sum`, and removed retired `sandbox-claude.mjs`, `scripts/sandbox-claude.test.mjs`, and `boat-run.mjs`.
- **Hooks (`plugins/cookbook/hooks/{sandbox-route-lib,sandbox-route,owner-answers-lib}.mjs`, `hooks.json`, `scripts/{intake,provider-guard}.mjs`):**
  - Routed `TOKYO-BEANS/*` test commands exclusively to `node /home/agent/work/spine/bin/spine-sandbox.mjs --push <dir>` (zero Depot fallback), blocked retired `semgrep`/`semgrep ci` commands pointing to Spine Atlas Guard & Dep Watch, removed `.depot/semgrep-requirements.txt` reads from `sandbox-route.mjs`, and removed backup-PR / `gh pr list` prompts from `owner-answers-lib.mjs`, `intake.mjs`, `provider-guard.mjs`, and `hooks.json`.
- **Map, recipes, options & marketplace sync (`SKILL.md`, `recipes/*.md`, `options/*.md`, `connector-register.md`, `dispatch-profiles.md`, `agents/review.md`, `skills/*/SKILL.md`, `README.md`, `CLAUDE.md` below standard marker, `compression-manifest.json`):**
  - Deleted retired pages `recipes/{safe-chain,sandboxes-claude,security-costs,review-threads,ai-review-fallback,codeql}.md` and `options/{ci-depot-vs-blacksmith,semgrep-code-vs-codeql,security-platforms}.md`; replaced `recipes/codeql.md` with `recipes/atlas-guard.md`.
  - Removed all 17 Dec warm-backup and retired-tool fallback wording while preserving all 7 global stops (including Stop #7 `.spine/**`, `.depot/**`, `.github/workflows/**` and Stop #6 security findings) and accurately documenting Spine-only `origin/spine-mirror/main` marketplace sync in `recipes/plugin-version.md` and `README.md`.
  - Ran an independent read-only semantic audit (`recipes/context-compression.md`), fixed all 8 audit findings (2 HIGH, 6 MEDIUM), and refreshed `plugins/cookbook/compression-manifest.json` via `--drop-entry` / `--update-entry`.

**Verification**

- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: `134 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`.
- `node scripts/check.mjs --room` and `node scripts/agents.mjs`: passed (`SKILL.md: 13855 of 14000 bytes, 145 left`).
- Full suite in Spine `$0/run` local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push "$(pwd)"`): verified green before Spine Change submission (including `check.mjs`, `agents.mjs`, `context-density-check.mjs`, and all unit/property tests).
- Post-land: `after-merge.sh claude-cookbook claude-cookbook <landed-sha>` (Spine-proof native) and local marketplace fast-forward sync (`~/.claude/plugins/marketplaces/claude-cookbook` -> `origin/spine-mirror/main` + `claude plugin update cookbook@claude-cookbook`); release log written to `~/.local/share/claude-cookbook/evidence/release-2026-12-17-post-stop1-retire-depot-ghas-graphify.md`.

**Outstanding**

- Owner-only Stop #1 cancellations (Depot, GHAS, Graphify Pro, GitHub Team -> Free, 4 GitHub Apps) and post-cancellation Stop #5 local binary/plugin/keyring uninstalls remain tracked in `TOKYO-BEANS/spine` `docs/work-queue.json` (`post-stop1-cli-plugin-keyring-retirement`, `blocked-on-owner`).
- Legacy `.depot/**` files in `TOKYO-BEANS/*` repos remain untouched in this Change and are handled separately once owner confirms cancellations.

**Dead ends**

- First Spine sandbox run failed 3/1,095 tests: `boat-chat.mjs` still imports pure local staging/data-file helpers (`stage`, `dataFiles`, `unnamed`, `repoKey`) from `sandbox-run.mjs`, and two `vetting.test.mjs` assertions matched the old `"the sandbox may still be running"` string instead of `"the Spine vetting container may still be running"`. Restored those pure non-Depot helpers in `sandbox-run.mjs` and updated the two `vetting.test.mjs` assertions.

**Evidence**

- Spine Stop #1 cutover decision: `TOKYO-BEANS/spine` `handoff/2026-12-17-stop-1-cutover-decision.md`.
- Forensic audit of `2026-12-17T04:02Z` ledger write: `~/.local/share/sandbox-run/ledger.jsonl` and `~/.local/share/vetting/{shopify-cli-5.2.5,mise-2026.12.9,uv-0.13.16}/out/sandbox.log`.
- Post-land release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-17-post-stop1-retire-depot-ghas-graphify.md`.
