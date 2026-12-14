# Context compression

Telegraphic compression for owned instruction, rule, recipe, and skill Markdown files — cuts ~23% context tokens with 0 comprehension loss across frontier models (measured 3 Dec 2026: 340 blind A/B runs across 4 models, 0 FAILs, 100% frontmatter routing, Opus 5.5 +3.9 pts single-file & +1.3 pts stacked). Input-side only: human-facing chat replies stay plain English per [owner-replies.md](owner-replies.md).

## Calibrated Lossless Pareto Spec (v2)

- **Keep verbatim:**
  - YAML frontmatter keys & structure; exact commands, flags, file paths, URLs, IDs, env vars, error strings, regexes, and fenced code blocks.
  - Exact thresholds, dates, quotas, numbers, and all hard stop / security rules.
  - Causal rationales (`why:` / `because ...`) and negative-constraint exceptions (`NEVER X except Y`).
  - Machine-parsed Markdown table schemas (`SKILL.md` 4-cell map, `dispatch-profiles.md` 6-cell tables, `stack-updates` update table).
- **Compress:** cut conversational filler, repeated clauses, and verbose transitions; use tight imperative telegraphic bullets + standard unambiguous ASCII symbols (`->`, `>=`, `<=`, `!=`, `w/`, `w/o`, `&`, `|`).
- **5 banned anti-patterns** (degraded comprehension in pilot testing):
  1. Dropping causal rationale (agents bypass rules whose "why" vanished).
  2. Dropping negative-constraint scope or exceptions.
  3. Collapsing distinct procedure steps, table columns, or conditional branches.
  4. Inventing opaque shorthand or unexplained acronyms.
  5. Putting unquoted `: ` or ` #` in YAML frontmatter `description:` (breaks YAML parsers).

## Mandatory 2-stage pipeline (new or updated owned files)

Bare one-shot compression without an independent audit introduced subtle drift in 67/116 critical files during evaluation; audit + repair added only +0.2% tokens and reached 0 FAILs across 340 runs.

1. **Compress or draft** the file to Spec v2 (skip exempt classes below).
2. **Run mechanical check:**
   ```bash
   node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json
   ```
   Catches unquoted YAML `: ` / ` #`, forbidden `disable-model-invocation: true`, prose-bloat warnings, untracked new files, and upstream hash drift.
3. **Independent semantic audit + repair (mandatory):** an agent that did NOT author the compressed file compares original vs compressed side-by-side for dropped commands, thresholds, exceptions, edge cases, stop rules, or rationales, and fixes every HIGH/MEDIUM drift before updating the manifest (recording `audited: true`). Refresh only audited files: add `--update-entry <path>` per file (path relative to `plugins/cookbook`, e.g. `skills/cookbook/recipes/building.md`) to step 2's command, `--drop-entry <path>` per deleted file; every other entry stays byte-identical. `--init-manifest` restamps all entries: use only to rebuild whole manifest.

## Exemptions (keep plain English)

- **Style / voice / prose-output skills** where wording IS the behavioral target (e.g., `skills/pr-text/SKILL.md`).
- **Dense opaque external-ID reference blocks** where compression drops exact app/platform IDs or workflow nuances (e.g., `recipes/wix.md`, site-specific external app-ID sections).
- **Third-party caches & upstream-synced dirs** (`~/.claude/plugins/cache/*`, `~/.claude/plugins/marketplaces/*`, `~/.claude/skills/synced/`, `~/.codex/skills/.system/` — read-only upstream; overwritten on update).
- **Standard-managed blocks** (`<!-- stack-atlas-standard:begin ... -->` in repo `CLAUDE.md` files — managed only by `stack-atlas-onboard`).

## Concise auto-memory

Write new memory notes and `MEMORY.md` index entries directly in concise telegraphic English (preserving dates, paths, commands, exact decisions, and rationales). Do not bulk-rewrite existing cold memory notes; tighten `MEMORY.md` indexes only when they grow verbose.

## Ongoing drift & check-up cadence

- **Cookbook CI (`npm test`):** runs `scripts/context-density-check.mjs` on `plugins/cookbook` (fails hard on YAML errors, typed-only flags, or invalid manifest; prints drift/new/bloat summary).
- **Strict audit (`--strict`):** exits 1 on any `UNTRACKED_NEW`, `MODIFIED_OR_UPSTREAM_DRIFT`, or `NEEDS_AUDIT` file — run when onboarding a skill, refreshing vendored copies after `stack-updates`, or auditing via `/doctor-plus`.
- **Local rules & vendored skills manifest:** `~/.local/share/claude-cookbook/compression-manifest.json` tracks `~/.claude/CLAUDE.md`, `~/.codex/{AGENTS.md,DEPOT.md}`, `~/.gemini/config/{GEMINI.md,rules/global-rules.md}`, and vendored `~/.claude/skills/*` copies.
