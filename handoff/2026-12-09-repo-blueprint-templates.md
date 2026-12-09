# Reusable repo blueprints: Vision Boards, `TRAPS.md`, and approved-copy checks (9 December 2026)

Branch `t3/repo-blueprint-templates`.

## What changed
- **`plugins/cookbook/skills/cookbook/templates/vision-board.md`** & **`plugins/cookbook/skills/cookbook/templates/vision-board.html`** (new reusable modular Vision Board templates):
  - Generic, public-safe starters with 4 North Star Pillars, 6-state Status Legend (`[DONE]`/`[LIVE]`, `[BUILT]`, `[CURRENT PICK]`, `[PROOF GATE]`, `[KEEP EXTERNAL]`, `[DEFERRED]`), top-to-bottom Stages (`Step 1`..`Step 5`) with modular swappable Slots (`Pick/Built`, `Replaces`, `Proof Gate / Swap`), zero dates/timelines, and the explicit cutover rule ("Never cancel a gate before its replacement passes on real work and gets explicit owner sign-off").
  - HTML starter is zero-dependency, responsive (`max-width: 720px`), light/dark token-aware, and carries zero external scripts, fonts, or CDN references.
- **`plugins/cookbook/skills/cookbook/templates/traps.md`** (new reusable domain gotcha template):
  - Evidence-only `TRAPS.md` template organized by topic (CSS/layout specificity, caching/CDN stale readings, platform/schema limits, deploys/branch drift, measurement/emulation pitfalls) with `⛔`/`⚠️`/`✅` markers, 4-part entry anatomy (bold trap statement, mechanism/why, measured symptom, exact rule/probe), and same-PR maintenance rules.
- **`plugins/cookbook/skills/cookbook/scripts/approved-copy-check.mjs`** (new zero-dependency Node >=24 deterministic approved-copy gate):
  - Checks rendered HTML pages from live/preview `--url` or local static build `--dir` against a JSON config (`--config`) supporting Markdown (`.md`), JSON (`.json`), plain text (`.txt`), and inline copy corpora, shared vs per-page copy (`includeShared`), `routePrefixes` segment-boundary matching, `skipDocumentTitle`, dynamic `© YYYY` year handling (in both allowed and required checks), and bounded `numberedPatterns` (`<= 200`).
  - Depth-bounded, linear-time HTML tokenizer & extractor covering visible text blocks (joining inline tags and prose links while keeping standalone links separate), accessible/visible attributes (`alt`, `aria-label`, `title`, `placeholder`, SVG `title`/`desc`), and `<title>`, while excluding `skipAttrs` (`data-live-content`) from both visible and completeness passes and including hidden/`<template>` copy in completeness.
  - Supports NFC-normalized `"whole-phrase"` (default), `"exact"`, and `"substring"` matching with fail-closed exit codes (`0` pass, `1` unapproved/missing copy, `2` error), strict MIME allowlist (`text/html`, `application/xhtml+xml`), redirect/HTTPS-downgrade guard, fatal UTF-8 decoding on both `--dir` and `--url`, `O_NOFOLLOW`/symlink-segment & `baseDir` confinement, byte caps (`2 MiB` files / `5 MiB` HTML), and atomic `O_EXCL`/`fsync`/`rename` `report.json` + `summary.md` output.
- **`scripts/approved-copy-check.test.mjs`**: 14 unit and adversarial tests (`noexec /tmp` safe, zero real network calls) covering entity decoding, HTML/SVG/hidden/`<template>`/`data-live-content` extraction, 4000-deep nesting and 200k-char unclosed-tag ReDoS defense, NFC/combining-mark/quote-only matching, Markdown/JSON/TXT parsing, HTTP redirect/downgrade/MIME/UTF-8/byte-cap checks, `routePrefixes` boundaries, symlinked parent directories (`--config`, `--dir`, `--out`), `baseDir` confinement, `ENOTDIR` fallback, explicit `.html` routes, `..notes.md`, and CLI subprocess exit codes `0`/`1`/`2`.
- **`plugins/cookbook/skills/cookbook/recipes/repo-blueprints.md`**, **`plugins/cookbook/skills/cookbook/recipes/building.md`**, & **`plugins/cookbook/compression-manifest.json`**:
  - Added Spec v2 compressed recipe linked from `recipes/building.md` (preserving `SKILL.md` byte budget) and updated `compression-manifest.json` (`audited: true`) for the 4 changed/new Markdown files after independent semantic audit.

## Verification
- Independent non-author Gemini 4 Neon (High) code, security, public-repo privacy, and Spec v2 semantic audit caught 3 high (`END_TAG` ReDoS, symlinked parent dirs in `--out`/`--config`/`--dir` + unconfined `baseDir`, non-fatal UTF-8 on `--url`), 7 medium (header/MIME/redirect ordering + strict MIME, HTTPS->HTTP downgrade, unmemoized `ownText`, `readLocalRouteHtml` `ENOTDIR`/`.html`/symlink order, `parseCopyMarkdown` bold-start & bulleted labels, `routePrefixes`/array/role validation, `repo-blueprints.md` doc-to-code sync), and 5 low items — all fixed with regression tests; independent re-audit verified 0 critical/high/medium findings, 100% public-repo privacy PASS, and 4/4 Spec v2 PASS, plus 3 final low polish fixes (`normalize('" "')`, `baseDir` leaf directory check, `tableTextColumns`/`omitHeadings` validation) with regression tests.
- Local unit & adversarial suite: `node --test scripts/approved-copy-check.test.mjs` (14/14 pass, 0 fail, `noexec /tmp` safe).
- Cookbook integrity, agent check, and strict Spec v2 density check: `node scripts/check.mjs --room`, `node scripts/agents.mjs`, `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict` (0 errors, 0 drift, 0 bloat warnings).
- Secret scan: `gitleaks detect --no-git --source . --redact --no-banner` (0 leaks).
- Full Cookbook test suite (`npm ci --ignore-scripts && npm test`) executed in Depot sandbox via `sandbox-run.mjs`, plus GitHub Actions CI (`test`, `codeql`, `semgrep`) and PR review on head commit.
- Post-merge release maintenance verification will be recorded at `~/.local/share/claude-cookbook/evidence/2026-12-09-repo-blueprint-templates/release-<sha>.log`.

## Outstanding
- Update work-queue status for this slice in follow-up work once queue tests allow completed Cookbook slices.
- Product repositories can adopt these templates and `approved-copy-check.mjs` in per-repo follow-up PRs.

## Dead ends
- None.

## Evidence
- Test runs, gitleaks scan, independent audit & re-audit results, Depot sandbox run, GitHub Actions CI checks, and PR review recorded on this PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-09-repo-blueprint-templates/release-<sha>.log`
