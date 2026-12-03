# Apply lossless context compression to Cookbook and add density check

**What changed.**
- Rewrote 121 of 123 Markdown files under `plugins/cookbook/` to the Calibrated Lossless Pareto Spec v2 (telegraphic English + standard unambiguous symbols, preserving all commands, flags, paths, dates, thresholds, stop rules, rationales, YAML schemas, and machine-parsed tables), reducing `SKILL.md` from 13,993 to 12,495 bytes (1,505 bytes of headroom) and cutting Cookbook tokens by ~16.5% after independent side-by-side semantic audit and repair.
- Kept `plugins/cookbook/skills/pr-text/SKILL.md` (style/voice skill; fixed only a strict-YAML unquoted `: ` in its `description` line) and `plugins/cookbook/skills/cookbook/recipes/wix.md` (dense external platform/app-ID reference) in plain English based on 4-model blind A/B evaluation findings.
- Added `plugins/cookbook/skills/cookbook/recipes/context-compression.md` documenting Spec v2, the 5 banned anti-patterns, exemptions, the concise-memory rule, and the mandatory 2-stage compress -> mechanical check -> independent semantic audit pipeline; linked it from `recipes/add-ons.md`, `recipes/connecting.md`, `recipes/learning-loop.md`, and `skills/stack-updates/SKILL.md`.
- Added zero-dependency `scripts/context-density-check.mjs`, unit tests in `scripts/context-density-check.test.mjs`, and `plugins/cookbook/compression-manifest.json`, wired into `package.json` `npm test` (hard-fails on YAML frontmatter errors, forbidden `disable-model-invocation: true`, invalid manifest, or untracked new files; warns on modified drift and prose bloat; supports `--strict` for scheduled audits).

**Verification.**
- Prior 4-model blind randomized A/B evaluation across 340 runs (Gemini 4 Neon, Claude Opus 5.5, Codex GPT-6.2 Sol, Claude Fable 5.2): 0 FAILs across all models, 100% frontmatter routing (47/47), Opus 5.5 +3.9 pts single-file and +1.3 pts stacked sessions.
- `node scripts/check.mjs --room`, `node scripts/agents.mjs`, and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` passed with 0 hard errors, 0 untracked/drift, and 0 bloat warnings.
- Full test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs` on the committed branch.
- Release check log after merge: `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/release-<sha>.log`.

**Outstanding.**
- Refresh the installed Cookbook plugin after merge (`claude plugin marketplace update claude-cookbook` and `claude plugin update cookbook@claude-cookbook`).
- Apply the companion audited swaps for machine global rules, vendored user skills, project `MEMORY.md` indexes, and owned repository rule files in their own follow-up PRs and backups.

**Dead ends.**
- Bare one-shot compression without an independent semantic audit caused subtle semantic drift in 67/116 audited critical files; adding an independent side-by-side audit + repair pass cost only +0.2% tokens and eliminated all hard regressions.
- Ultra-dense shorthand (pilot Tier B, -53.5% tokens) dropped causal rationales and exception scopes and fell to 13/24 PASS (1 FAIL), establishing the Spec v2 floor and 5 banned anti-patterns.
- Compressing `pr-text/SKILL.md` (-10 pts on Opus 5.5 and Codex) and dense external app-ID references (`recipes/wix.md`) regressed behavior; both are kept plain and listed in `compression-manifest.json` `exempt`.

**Evidence.**
- `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/evaluation_report.md`
- `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/full_eval_report.json`
- `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/opus_report.json`
- `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/cross_model_report.json`
- Release log: `~/.local/share/claude-cookbook/evidence/2026-12-03-context-compression/release-<sha>.log`
