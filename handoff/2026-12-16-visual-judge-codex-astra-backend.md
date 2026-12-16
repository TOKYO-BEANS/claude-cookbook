# 16 December 2026: opt-in locked-down OpenAI Codex (gpt-*-astra) visual-judge backend

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic reusable scripts and recipes only).
- **Queue slice:** `visual-judge-codex-astra-backend`, marked `done` in `docs/work-queue.json` in this Change.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-16-visual-judge-codex-astra-backend.log` (written by post-land `release-maintenance`).
- **Started by:** 16 December 2026 daily cross-repo harvest scan. No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs`:
  - **Opt-in Codex provider & unified `openai` family:** added `"codex"` as an allowed recorded judge provider alongside `"claude"` and `"gemini"` in `normalizeRecordedProviders` and `evaluateLiveSiteGate`, unified `gpt`/`codex`/`astra`/`openai` under `"openai"` in `modelFamilyOf` for non-author cross-family separation, added `CODEX_FLAGSHIP_RE` (`gpt-*-astra` with `DEFAULT_MODELS.codex` floor and dynamic newest-sibling resolution via `model-budget.mjs`), `ALLOWED_CODEX_VISUAL_JUDGE_MODELS`, `ALLOWED_CODEX_VISUAL_JUDGE_EFFORTS` (`high`, `xhigh`), and list-rate pricing (`in: 2.5, out: 10.0` USD/MTok) for spend-cap accounting.
  - **Strict `recordedJudgeProviders` & `TOKYO-BEANS/*` gating:** Codex stays strictly opt-in and never auto-enables when `recordedJudgeProviders` is omitted; `planVisualJudgeModels` and `evaluateLiveSiteGate` fail closed whenever a site's recorded `CLAUDE.md` gate omits `"codex"`, when the repository is outside `TOKYO-BEANS/*`, or when Codex capacity is unknown while Claude is spent.
  - **Locked-down `codex exec` runner & stream guard:** added `CODEX_DISABLED_FEATURES` (14 built-in tool/execution features disabled via `--disable`), `buildVisualJudgeCodexArgs` (`--ephemeral`, `--ignore-user-config`, `--ignore-rules`, `-s read-only`, empty temp cwd via `-C`, `-c project_doc_max_bytes=0`, `-c mcp_servers={}`, `-c web_search="disabled"`, separate `-c model_instructions_file=...`, `--output-schema`, `-o`, `-i` tile attachments, and `-- -` before stdin), secret-free `buildVisualJudgeCodexEnv`, `buildCodexTextPrompt`, `parseCodexVisualJudgeStream` (refusing any tool/command/MCP/web-search/file-change item or duplicate lifecycle event fail-closed before transport fallbacks, tolerating only pre-turn `"code-mode host is disabled"` startup notice and transient top-level `error` events strictly before `turn.completed`, verifying `-o` output parity, classifying 429/401/5xx transport errors for failover vs 403/refusals/spend-cap without failover, and enforcing list-rate `maxBudgetUsd` caps), and `defaultCodexVisualJudgeRunner` with live `SIGKILL` stream enforcement and isolated temp workspace cleanup.
  - **Orchestration & CLI:** wired `codexRunner` into `runVisualJudge` (supporting `effort: "xhigh"` for Codex with automatic `effort: "high"` failover to Claude/Gemini) and `runCli` (`plan --recorded-providers claude,gemini,codex`, `--allow-codex`, `run`).
- `plugins/cookbook/skills/cookbook/recipes/visual-check.md` & `plugins/cookbook/compression-manifest.json`:
  - Documented opt-in locked-down OpenAI Codex (`gpt-*-astra` at `high`/`xhigh`) cross-model judging while preserving every site's `recordedJudgeProviders` and owner-yes gate; passed independent non-author Spec v2 semantic audit and refreshed the manifest entry.
- `scripts/visual-judge.test.mjs`:
  - Added comprehensive unit tests covering unified `openai` family separation, `gpt-*-astra` floor and newer-sibling resolution, strict opt-in and `recordedJudgeProviders`/`TOKYO-BEANS/*` gating, locked-down CLI args and secret-free env, stream guard refusals, transient pre-completion error tolerance, `-o` cross-check, list-rate `maxBudgetUsd` cap, transport failover classification, live `SIGKILL` runner guard, and CLI subcommands.
- `docs/work-queue.json`: marked `visual-judge-codex-astra-backend` as `done`.

## Verification

- `node scripts/check.mjs --room`: passed (`SKILL.md: 13951/14000`, `visual-check.md` well within 8,500-byte Read limit, `Context-density check: 142 files, hard_errors=0, drift_or_new=0, needs_audit=0, bloat_warnings=0`).
- Independent non-author semantic audit of `plugins/cookbook/skills/cookbook/recipes/visual-check.md`: PASS (0 HIGH, 0 MEDIUM findings).
- `node --test scripts/visual-judge.test.mjs`: 21/21 passed (6 suites, 0 failed).
- Spine local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`) full suite (`npm test`): run and verified prior to Spine submission.
- Spine Change `chg_9d5843a199e6` (`13f67c147f32fc0f0afd16431cdb113180cd92ab`, proof `96`) landed and synced to `origin/spine-mirror/main`; follow-up review-hardening Change addresses both medium `change-review` findings (early pre-`turn.started` startup notice transport-failover preservation and required `-o` / non-zero `exitCode` fail-closed guards). Final mirror sync and post-land `release-maintenance` verification will be recorded in `~/.local/share/claude-cookbook/evidence/release-2026-12-16-visual-judge-codex-astra-backend.log` after landing.

## Outstanding

- None.

## Dead ends

- None.

## Evidence

- Implementation & tests: `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs`, `scripts/visual-judge.test.mjs`, `plugins/cookbook/skills/cookbook/recipes/visual-check.md`.
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-16-visual-judge-codex-astra-backend.log`.
