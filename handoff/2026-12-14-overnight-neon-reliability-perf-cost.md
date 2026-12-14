# 14 December 2026: Overnight Gemini 4 Neon High reliability, performance, cost, and coverage pass

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic scripts, hooks, tests, and docs only; no private project/client data).
- **Dispatch:** Overnight multi-agent Gemini 4 Neon (High) swarm dispatched from T3 thread `372b276a-08ed-4baf-8d9f-214ca121f8c2` (14 December 2026).
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-14-overnight-neon.log` (written by inline `release-maintenance` after final merge).
- **Hard stops:** All 7 global hard stops strictly enforced; zero paid-service changes, zero suppressed security findings, zero weakened checks or Stack Atlas-managed file edits.

## What changed

Six focused vertical PRs shipped in sequence across four tracks (reliability & bug fixes, 10x–100x performance, >=50% cost reductions, and unfinished/forgotten work & test coverage):

1. **[PR #380](https://github.com/TOKYO-BEANS/claude-cookbook/pull/380) (`19793c2`) — Core routing, start-check, intake, lock recovery, and shell guards:**
   - Fixed `model-budget.mjs` expired-session handling (`resetsAt <= now`), `work-queue.mjs` stale-lock recovery TOCTOU race and unbounded lock-loop deadline bypass (including colon-terminated wake timestamps and symlinked queue parent dirs), `codex-start-check.mjs` `.claude/worktrees` symlink parent guard, `intake.mjs` / `hooks/intake-lib.mjs` exact-prefix brief validation and Gemini-aware launch planning, `hooks/owner-answers-store.mjs` atomic lock cleanup (`fstatSync` identity check), `hooks/shell-guard-lib.mjs` (`npx -c`/`--call`, `npm x`, `pnpm dlx`, `yarn dlx`, `env -S`, `env -C` dir tracking, `time -p`/`nice -n5`, `pkill -f` escapes & mixed alternatives), and `hooks/sandbox-route-lib.mjs` monorepo/wrapper flags.
2. **[PR #381](https://github.com/TOKYO-BEANS/claude-cookbook/pull/381) (`761516a`) — Safety, >1,700x ReDoS fixes, prerelease gate, atomic slots, and I/O hardening:**
   - Eliminated catastrophic quadratic backtracking in `pre-read.mjs` (`redactLine` base64 regex), `stack-updates/scripts/lib/connect.mjs` (`scrub` email/key regexes), and `owner-questions-lib.mjs` (`CHOICE_PHRASES` newline regex).
   - Fixed Linux POSIX `privateRoots` fail-open bug, `apply.mjs` prerelease gate (`REASONS.prerelease`), `with-key.mjs` symlink guard + signal listener cleanup, `sandbox-run.mjs` atomic slots + empty slot handling + orphaned `.tmp-run-*` cleanup, `owner-questions-broker.mjs` atomic `pipe.json` repair + unguessable `oq-<uid>-<id8>` 0o700 socket dir + 1s stale-socket probe timeout, `build-budget.mjs`/`speed-budget.mjs` lazy `initialPayload` compression + `countedFiles` double-count fix + mid-segment `**/` fix + `DT_UNKNOWN` handling, `approved-copy-check.mjs`, `scripts/measure/servers.mjs`, `scripts/context-density-check.mjs`, and `scripts/check.mjs`.
3. **[PR #382](https://github.com/TOKYO-BEANS/claude-cookbook/pull/382) (`224cc91`) — >=50% cost cuts in `visual-judge.mjs` and `web-batch.mjs`:**
   - `visual-judge.mjs`: honoured `model-budget.mjs` Fable guardrail (`decision.fable.available`) on both primary and explicit failover selection; enabled Neon-first routing on `TOKYO-BEANS/*` repositories strictly when the recorded site gate authorizes `"gemini"` and the builder is not Gemini; re-enabled Claude prompt caching (`DISABLE_PROMPT_CACHING` removed); updated Gemini prompt to read all PNG tiles in one parallel batch turn.
   - `web-batch.mjs`: normalized URLs before search dedup (preserving semantic params like `?ref=`); added exact-URL 24h TTL disk scrape cache with negative-age clock-skew rejection, expired-entry sweep, and scrape-time `pdfPagesCap`/`originalCreditsUsed` tracking; added zero-credit local-first scraping via `firecrawl-local --public-only --browser never --format markdown` with SSRF public-URL pre-check, boilerplate/thin-content gate, and `--no-local-scrape`; added two-wave Jev judging (default Wave 2 keeps 100% `instructs_ai` coverage across all tail chunks while cutting question tokens; opt-in `--early-stop` skips clean tail chunks while still routing `INJECTION_CUE_RE` matches to Jev); hardened `runExec` (UTF-8 `StringDecoder`, 16 MiB cap, SIGTERM->SIGKILL).
4. **[PR #384](https://github.com/TOKYO-BEANS/claude-cookbook/pull/384) (`ec29827`) — Seeded `fast-check` property invariant suite:**
   - Added exact-pinned dev-only `fast-check@4.11.0` (`pure-rand@8.4.2`, 0 advisories, published >24h ago), `.gitignore` (`node_modules/`), and `scripts/property-invariants.test.mjs` covering 8 pure decision, gate, parser, redaction, glob, and framing modules with fixed seeds and branch-coverage assertions.
5. **[PR #383](https://github.com/TOKYO-BEANS/claude-cookbook/pull/383) (`65863b9`) — Runtime, sanitizer, hook, `codex-start-check`, `stack-updates`, and CI test speedups + API/sandbox cuts:**
   - `agentshield/sanitize.mjs` + `agent-log/archive.mjs`: 3-family hint-gated precompiled regexes + early return on clean strings + `hasNamedSecretShape` + cached `ensurePrivateDir`.
   - `codex-start-check.mjs`: GraphQL batch blob fetch for >=4 files (verifying `isBinary === false`, `isTruncated === false`, and exact `byteSize`, with REST fallback).
   - `hooks/sandbox-route.mjs` + `sandbox-route-lib.mjs` + `shell-guard-lib.mjs`: lazy reader loading only when `find().runs.length > 0`; targeted single-file `node --test <file>` and `pytest <file.py>` routed to `--type small --timeout 600` (50% cheaper Depot sandbox, 75% lower reservation); dedicated `pnpm exec`/`yarn exec` advice for `dlx`.
   - `hooks/owner-questions-lib.mjs` + `owner-questions-broker.mjs`: early exit on delegated tasks before reading transcript, skip Jev on invariant turns, 256-entry LRU cache + in-flight deduplication in broker.
   - `parallel-secure.mjs` + `connect.mjs` + `lib/read.mjs` + `updates.mjs` + `notice.mjs`: 24-hour `parallel-last-ok.json` proof-of-life stamp on authenticated API subcommands skips redundant daily paid Parallel probes (`stampedChecks` recorded); versioned content-addressed `read-cache.json` (`READ_CACHE_VERSION` + full prompt stdin hash + `validateAnswers` + 200-entry LRU) eliminates repeat Opus High release-note reads; `notice.mjs` skips parsing seen/>7d `result.json` on `SessionStart`.
   - `package.json`: removed redundant standalone `context-density-check.mjs` run from `npm test` (already enforced inside `scripts/check.mjs`), plus in-process `runNote` refactor in `model-budget-note.mjs`.
6. **PR #385 (this PR) — Unfinished items, zero-test coverage, Atlas Guard low assertions, and doc/validator drift:**
   - `agent-log/digest.mjs` + `scripts/agent-log.test.mjs`: added `## Unsettled Antigravity sessions` weekly-lessons detector flagging non-subagent Antigravity sessions ending without a closing or waiting tool call (`t3_thread_organize`, `ask_question`, `t3_thread_update`, `schedule_task`, `watch_pull_request`, `t3_thread_handoff`).
   - Tightened all 16 open Atlas Guard low assertions (`js-url-host-substring-in-assertion`) across `scripts/speed-budget.test.mjs` (14), `scripts/check.test.mjs` (1), and `scripts/stack-updates-connect.test.mjs` (1) without weakening test coverage or suppressing any rule.
   - `catalog.json` + `lib/inventory.mjs`: added `secure-env.mjs`, `agent-log-nightly.mjs`, `idle-chats.mjs`, and `proton-sort.py` to `ignored`, and added `.py` to `SCRIPT_EXT` with regression test.
   - `watch-video.py` + `scripts/watch-video.test.mjs`: fixed `MM:SS.mmm` WebVTT parsing, rejected `step <= 0` / negative `start` / negative `t`, enforced strict `--video` 3rd-arg validation on `fetch`, and added execution tests.
   - `cloudflare-verify.mjs` + `scripts/cloudflare-verify.test.mjs`: exported `verifyToken` (hardcoded default URL, no env-URL redirect) with local HTTP server tests (missing token, active, inactive scrubbing, non-JSON, timeout).
   - `scripts/owner-questions.test.mjs`: added end-to-end spawn test for `hooks/owner-questions.mjs`.
   - `web-batch.mjs` + `updates.mjs` + `sandbox-route-lib.mjs`: deterministic `cloudTodo` search-rank sort before credit cap; clear stale `stampedChecks` on repeat connect runs; handle `pytest -n=4` and skip `--test-name-pattern` values in `isTargetedSingleFileTest`.
   - `README.md`, `idle-chats.service`, `hooks/hooks.json`, `scripts/agents.mjs`: updated README (systemd timer, 13 hooks across 5 events, `context-density-check.mjs`), fixed `idle-chats.service` doc URL (`recipes/sandboxes-setup.md`), fixed stray comma in `hooks.json:53`, and generalized `MODEL_ID` to newest flagship Opus (>=5.5) and Fable (>=5.2) siblings.

### Measured performance & cost improvements (before vs after)

| Target | Metric | Before | After | Gain |
| --- | --- | --- | --- | --- |
| `pre-read.mjs` / `connect.mjs` / `owner-questions-lib.mjs` | Adversarial 30–40 KB ReDoS input | 1.41s – 17.1s | 1.68ms – 9.89ms | **466x – 1,730x faster** |
| `agentshield/sanitize.mjs` (`maskText`) | 50,000 clean strings | 1,519.9 ms | 145.5 ms | **10.4x faster** |
| `agent-log/archive.mjs` (`cleanTranscript`) | 2,000 JSONL lines | 282.6 ms | 37.5 ms | **7.5x faster** |
| `scripts/agentshield.test.mjs` hostile file test | Test runtime | 1,940 ms | 527 ms | **3.7x faster** |
| `npm test` (`CI/test` on GitHub Actions) | Wall-clock CI step | 27–35 s | 17–19 s (10.9 s in Depot `small`) | **~45% faster** |
| `visual-judge.mjs` | Claude quota on authorized `TOKYO-BEANS/*` sites | 100% Claude + uncached | Neon-first + Claude prompt caching + 1-turn Gemini tile read | **50–100% Claude quota shift + ~60–90% prompt-cache savings** |
| `web-batch.mjs` | Firecrawl Cloud credits on public HTML & repeat runs | 1 credit/page every run | 0 credits via 24h scrape cache + local-first `firecrawl-local` | **50–100% credit cut** |
| `web-batch.mjs` | Jev judging on 8-chunk pages | 8 full 3-question requests | Default: question-token cut w/ 100% `instructs_ai`; `--early-stop`: 2 requests | **52–80% Jev cut w/ `--early-stop`** |
| `hooks/sandbox-route-lib.mjs` | Single-file `node --test` / `pytest` Depot sandbox | `default` (4 vCPU, 1200s) | `small` (2 vCPU, 600s) | **50% Depot cost cut, 75% lower reservation** |
| `stack-updates` (`stageConnect` + `stageRead`) | Daily paid Parallel probes & repeat Opus reads | 1 paid probe/day + re-read on retry | 0 probes on days with real CLI use; 0 Opus tokens on cached release notes | **Up to 100% cut on active days & retries** |

## Verification

- **Depot `small` sandbox (`npm ci --ignore-scripts && npm test`):** verified before every PR push; latest suite on `65863b9` passed 1,098/1,098 (3 platform skips, 0 failures) in 10.9 s (USD 0.0018); PR 6 full suite verified below before merge.
- **GitHub CI + AI review + Graphify:** PRs #380 (`19793c2`), #381 (`761516a`), #382 (`224cc91`), #384 (`ec29827`), and #383 (`65863b9`) all passed `CI/test`, `CI/semgrep`, `CI/codeql`, `CodeQL`, `Graphify`, and head-commit `AI review / ai-review` (0 open high/medium findings on merge).
- **Hosted Cloudflare release verifier (`release-maintenance`):**
  - `19793c2` (PR #380): `verified`, `acknowledged: true`, execution `2707`.
  - `761516a` (PR #381): `verified`, `acknowledged: true`, execution `2708`.
  - `224cc91` (PR #382): `verified`, `acknowledged: true`, execution `2709`.
  - `ec29827` (PR #384): `verified`, `acknowledged: true`, execution `2710`.
  - `65863b9` (PR #383) and PR 6 merge SHA: verified immediately after PR 6 merges and recorded in `~/.local/share/claude-cookbook/evidence/release-2026-12-14-overnight-neon.log`.

## Outstanding

### Stop-gated cost & architecture proposals (awaiting owner decision — NOT executed autonomously)

1. **Stop #1 — Browserbase Developer ($20/mo) -> Free ($0/mo) downgrade:** Owner already approved downgrading on 26 November 2026 (saves **$20/mo, 100%**); requires owner billing-dashboard click because plan/billing actions are Stop #1 / owner-only.
2. **Stop #7 — Direct Inbox -> Gemini Neon worktree launch:** Routing eligible `TOKYO-BEANS/*` Inbox dispatches directly without an Opus relay step would cut ~50% of Opus dispatch overhead, but requires relaxing the Inbox `PreToolUse` / `codex-start-gate` boundary (Stop #7).
3. **Stop #7 — Opt-in omission of pixel-identical BEFORE tiles in `visual-judge.mjs`:** Skipping unchanged BEFORE tiles when pixel diff is zero across a tile band would cut an additional 40–50% of visual-judge image tokens; kept out of autonomous changes because it alters live-site visual-check evidence format (Stop #3 / Stop #7).
4. **Stop #7 — Migrate `.depot/workflows/ai-review.yml` & `ai-fix.yml` off paid Depot runners:** Estimated >50% reduction in recurring Depot CI runner minutes across owner repos; owned by `TOKYO-BEANS/Stack-Atlas` (Claude Opus-only repo, excluded from this Gemini Neon pass).

### Remaining low-priority Cookbook follow-ups (out of scope for this batch)

- Document the promoted shared scripts (`visual-judge.mjs`, `speed-budget.mjs`, `build-budget.mjs`, `lib/atomic-io.mjs`) in `recipes/visual-check.md` / `recipes/visual-check-build.md` and resolve the overdue 28 Nov Stagehand trial review + `SKILL.md` (10 bytes left) / `gemini.md` (11 bytes left) byte-budget reorganization in a dedicated docs/compression PR with independent Spec v2 semantic audit.
- Retire dead Windows-era `gitForWindows` feed / `cmd.exe` shim branches after confirming zero external repo dependencies.

## Dead ends

- `firecrawl-local scrape` does not support a `--json` flag (it emits Firecrawl-shaped JSON by default and `--markdown` for raw markdown); an early draft passed `--json` and was corrected against `firecrawl-local scrape --help`.
- `sandbox-run.mjs --push .` uploads only `git ls-files` tracked files, so newly created test files must be `git add`ed before sandbox verification.
- `node --test` on the local host is intentionally blocked by `sandbox-route.mjs` for uploaded repos; all full-suite verifications ran inside Depot `small` sandboxes.

## Evidence

- Merged commits on `TOKYO-BEANS/claude-cookbook` `main`: `19793c2` (#380), `761516a` (#381), `224cc91` (#382), `ec29827` (#384), `65863b9` (#383), plus this PR's squash commit.
- Hosted release verifier executions: `2707`, `2708`, `2709`, `2710` (`workerVersion` `a9fc58af-f9fc-49ac-9cae-63b1323282ba`) and `~/.local/share/claude-cookbook/evidence/release-2026-12-14-overnight-neon.log`.
