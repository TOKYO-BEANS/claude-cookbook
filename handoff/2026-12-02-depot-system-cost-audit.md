# Depot & Multi-Agent System Cost Audit (2 December 2026)

**Why.** The November 2026 Depot invoice (`5XCIAX2F-0004`, paid 1 December) reached USD 185.46 (USD 148.37 ex-VAT + 25% VAT), and the post-26 November run rate climbed to USD 262.41/month inc-VAT while Claude Ultra's weekly quota hit 1% remaining. The owner asked for an evidence-backed cost and multi-agent system audit, a fresh re-evaluation of CodeRabbit, and a verdict on renaming the Proton Pass vault.

**What was measured (read-only audit).**
- **November Depot invoice (USD 185.46 inc-VAT):** Developer plan USD 25.00, Depot GHA runners USD 67.51 (`13,503` billed / `15,503` total min), Sandbox compute USD 92.95 (`1,487,288` billed / `1,727,288` total vCPU-s). **98.8%** (`1,706,064` vCPU-s) of Sandbox compute was Depot CI workflows; local `sandbox-run.mjs` was **1.2%** (`21,739` vCPU-s across 184 runs = USD 1.08 ex-VAT).
- **Post-26 Nov run rate (annualized inc-VAT): USD 262.41/month** — Depot CI USD 190.88/mo (90.9% `ci.yml`, 5.5% `ai-review.yml`, 3.5% `ai-fix.yml`), Depot GHA USD 46.54/mo (99.6% the Windows exception runner), Base plan USD 25.00/mo.
- **Top drivers:**
  - GitHub Team's **3,000 included Actions minutes/month** had **0 minutes used** in December after CodeQL moved off GitHub Actions and AI Scan turned off.
  - The main product repository (~64% of compute) ran 14 vCPUs of Depot CI on every draft push plus the 4 vCPU Windows runner on ready/main pushes.
  - One site repository (#2 Depot CI spender, USD 36.74/mo) averaged 696s (up to 972s) on `npm test` due to a serial 23-test real-browser suite (825s).
  - Public `claude-cookbook` (#3 Depot CI spender, USD 25.04/mo) is eligible for free unlimited GitHub Actions; 50% of PRs since 20 Nov were Markdown-only and 100% had zero lockfile changes.
  - `semgrep --supply-chain` ran ~75–145s on every push despite 88–100% of PRs touching no lockfile/manifest.
  - `ai-fix` caused 50% of all Depot CI workflow runs (mostly no-op sweeps plus 7 runs rejected on protected paths by `guardChange()`), and `ai-review` burned ~10M+ input / 500k+ output tokens/week of `claude-opus-5-5` high.
  - All 10 recurring T3 scheduled tasks ran on Claude (4 on 2x-cost `claude-fable-5-2` high; `AI Subscriptions refresh` every 4 hours on `claude-opus-5-5` high).

**Owner decisions recorded (2 December 2026).**
- **Approved Depot cuts:** move the Windows job to GitHub Team's 3,000 free min/mo; draft-gate heavy Depot CI jobs; run `semgrep --supply-chain` on lockfile diffs + daily `main`; optimize the 14-min serial browser test; move public `claude-cookbook` CI back to free GitHub Actions; add docs/md-only path filters and skip redundant post-merge `push: main` runs; move `ai-review` to a local T3 webhook task on Gemini 4 Neon (High) and retire/opt-in `ai-fix`.
- **CodeRabbit re-evaluated & ban kept:** Essentials costs USD 24–30/mo + 25% VAT (USD 30–37.50/mo), requires third-party cloning of private repositories, and lacks Stack Atlas merge-gate / UI checklist parity. Standing rule unchanged.
- **Proton Pass `"Claude"` vault & agent email kept:** 205+ active references across 63 files in 7 repositories plus GNOME Keyring `service=claude-keys` and 16 T3 task prompts; renaming adds breakage risk with zero functional gain.

**What changed.**
- **Machine-local (live):**
  - Migrated 8 of 10 recurring T3 scheduled tasks off Claude Fable/Opus to Gemini 4 Neon (High).
  - Slowed `AI Subscriptions refresh` from 4h → 12h (kept on Claude for `ArtifactData`); kept `Weekly fixer` on Claude (edits Claude auto-memory); deleted 8 stale completed/failed `once` tasks.
  - Registered shared T3 Code MCP servers (`cloudflare-docs`, `graphify`, `artcraft`) via `t3_mcp_server_update` for Gemini ACP parity.
  - Cancelled `boat.dev` (`boat billing cancel --yes`; ends 16 December 2026, saves USD 20/mo).
  - Disabled stale `adobe-for-creativity@synced` plugin in Claude Code.
- **This repository (`claude-cookbook`):**
  - Updated `plugins/cookbook/skills/cookbook/scripts/codex-start-check.mjs` so `onDisk()` skips registered linked worktrees directly under top-level `.claude/worktrees` only when verified bidirectionally through plain `.git` / `.git/worktrees/<id>/gitdir` files (OS-appropriate case folding) AND when the root `.gitignore` or `.geminiignore`, verified byte-for-byte against GitHub's head with no negation rule, ignores `.claude/worktrees/`. Documented the condition in `plugins/cookbook/skills/cookbook/recipes/codex.md` and added comprehensive unit tests in `scripts/codex-start-check.test.mjs`.

**Verification.**
- `node scripts/check.mjs --room` and full `npm ci --ignore-scripts && npm test` in a Depot sandbox (`sandbox-run.mjs`) on the final head commit (exact run ID and output recorded on the pull request).
- Verified `codex-start-check.mjs` passes (`exit=0`) on root checkouts whose reviewed `.gitignore` ignores `.claude/worktrees/` and fails closed (`exit=1`) when `.gitignore` does not ignore `.claude/worktrees/`.
- Verified `boat billing` (`ends Dec 16, 2026`), `t3_mcp_servers_read`, and T3 `scheduled_tasks` state.
- Release check log after merge: `~/.local/share/claude-cookbook/evidence/2026-12-02-depot-audit/release-<sha>.log`.

**Outstanding.**
- Dedicated worktree threads (Gemini 4 Neon High) for each owning repository's approved CI/test changes (Windows runner → GH free tier + draft gating; Stack Atlas standard updates for Semgrep lockfile-diff, docs path filters, `ai-fix` retirement/opt-in, and T3 webhook Gemini `ai-review`; public `claude-cookbook` migration to free GitHub Actions; serial browser test optimization).
- Refresh local plugin marketplace clone (`claude plugin marketplace update claude-cookbook`) after merge so the `codex-start-check.mjs` fix takes effect machine-wide.

**Dead ends.**
- CodeQL bundle caching: measured `scan.sh prepare` takes only 3.7–4.3s on Depot's network, so caching the bundle yields negligible savings compared to trigger/path gating.
- Headless `agy -p` inside ephemeral Depot CI runners: Antigravity CLI headless mode requires cached interactive OAuth credentials; routed `ai-review` to a local T3 webhook task instead.
- CodeRabbit Essentials (re-evaluated 2 December 2026): rejected on cost (USD 30–37.50/mo inc-VAT), private-repo third-party cloning, and loss of custom Stack Atlas merge-gate/UI checklist rules.

**Evidence.**
- Depot invoice `5XCIAX2F-0004` and usage breakdowns (1 Nov – 2 Dec 2026), GitHub org billing usage (Nov–Dec 2026), `~/.local/share/sandbox-run/ledger.jsonl`, and Depot CI step logs (`v70wf4qw1n`, `rhv6579856`, `xmtqcxmv8v`, `rxgrt9nndz`).
- Release check log after merge: `~/.local/share/claude-cookbook/evidence/2026-12-02-depot-audit/release-<sha>.log`.
