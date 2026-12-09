# Shared Lighthouse speed and build-output budget check scripts

Job opened 9 December 2026 on branch `t3/shared-speed-budget-gates` (Cookbook work queue slice `shared-speed-budget-gates`, priority 20 — the 5th and final slice in Cookbook's `docs/work-queue.json`).

**What changed.**
- `plugins/cookbook/skills/cookbook/scripts/speed-budget.mjs`: added a zero-dependency Node >=24 Lighthouse lab speed budget runner & evaluator supporting live `--url` runs (via shell-free `execFile` Lighthouse invocation or injected `runLighthouse`), single/multi-run `--lhr` files, and `--lhr-dir` directories (filename + metadata matching):
  - Configurable per-repo JSON thresholds (`schemaVersion: 1`, flat or per-form-factor `mobile`/`desktop`, per-route overrides, strict unknown-key rejection) covering all 4 Lighthouse category scores (`performance`, `accessibility`, `bestPractices`, `seo` in `[0, 1]`), Core Web Vitals & lab timings (`lcpMs`, `fcpMs`, `cls`, `tbtMs`, `inpMs` with `experimental-interaction-to-next-paint` fallback, `siMs`, `ttfbMs`, `ttiMs`), resource-summary transfer/request budgets (`totalByteWeight`, `maxJsBytes`, `maxCssBytes`, `maxImageBytes`, `maxFontBytes`, `maxDocumentBytes`, `maxThirdPartyBytes`, `maxRequests`), and `allowedHosts` verification on `network-requests` (exact + strict `*.domain` wildcard matching, HTTPS enforcement, union across runs).
  - Multi-run median aggregation across N runs (`default: 3`, `1..15`), failing closed (`exit 2`) on `runtimeError`, `formFactor` mismatch, HTTPS-to-HTTP downgrade, cross-origin redirects (unless `allowCrossOriginRedirect: true`), missing/null required metrics, missing `network-requests` audit when `allowedHosts` is set, or non-loopback `http:` base URLs (unless `--allow-insecure-http`).
  - Uses `./lib/atomic-io.mjs` (`safeReadRegularFileNoFollow`, `writeJsonAtomic`, `writeFileAtomic` with `fsync: true`, `mode: 0o600`) plus intermediate symlink-segment verification (`assertNoSymlinkSegments`) for `--config`, `--lhr`, `--lhr-dir`, and `--out`.
- `plugins/cookbook/skills/cookbook/scripts/build-budget.mjs`: added a zero-dependency Node >=24 build-output bundle, font, source-map, and allowed-host budget checker (`--config <path> --dir <dist>`):
  - Total, per-category (`js`, `css`, `html`, `font`, `image`, `media`, `json`, `wasm`, `other`), per-file, and custom linear-time glob `rules` budgets across raw, `gzip`, and `brotli` byte counts plus file counts.
  - Per-HTML-entry `initialPayload` budgets resolving locally referenced `<script src>`, `<link rel="stylesheet">`, `<link rel="modulepreload">`, and `<link rel="preload" as="font|script|style">` assets with path confinement and deduplication.
  - Font budgets & hygiene (`maxFiles`, `maxTotalBytes`, `maxTotalGzipBytes`, `maxFileBytes`, `allowedFormats`, `@font-face` `requireFontDisplay`, `forbidExternalFonts`, optional `forbidUnreferenced`), `forbidSourceMaps`, and zero-ReDoS linear-time HTML/CSS/JS/SVG/XML `allowedHosts` scanning (ignoring standard XML/JSON-LD namespace URIs by default, skipping non-executable `<script type="application/ld+json">`, enforcing `forbidHttp` and `allowProtocolRelative`).
  - Hardened filesystem walking via `safeReadRegularFileNoFollow` + `lstatSync` symlink/special-file rejection, empty-dir fail-closed check, file/depth/byte caps, and atomic `build-budget-report.json` + `build-budget-summary.md` output via `./lib/atomic-io.mjs`.
- `scripts/speed-budget.test.mjs`: added comprehensive `noexec /tmp`-safe unit and adversarial tests covering both scripts (config validation, host/glob matching, ReDoS stress tests, multi-run medians, fail-closed LHR errors, bundle/gzip/brotli/initial-payload/font/source-map/allowed-host checks, symlink defenses, atomic report writes, and real `process.execPath` CLI subprocess exit codes `0`/`1`/`2`).
- `docs/work-queue.json` & `scripts/work-queue.test.mjs`: marked all 5 shipped Cookbook capability slices (`shared-visual-judge-failover` PR #357, `shared-speed-budget-gates`, `shared-secure-env-guard` PR #355, `shared-atomic-io-helper` PR #356, `shared-repo-blueprint-templates` PR #358) as `done` and updated the committed-queue test to assert each `done` slice's `ownedFiles` exist on disk.

**Verification.**
- First head (`9e55637`):
  - Local Cookbook structural checks: `node scripts/check.mjs --room` (`Cookbook check passed.`, `SKILL.md: 13928 of 14000 bytes, 72 left`, `Context-density check: 135 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`) and `node scripts/agents.mjs` (`Dispatch profile check passed.`).
  - Depot sandbox full suite (`0mj76w6x20qlkjg`, 16.2 s at 4 vCPU): PASS (`npm ci --ignore-scripts && node scripts/check.mjs --room && npm test` -> `tests 1004, pass 1001, fail 0, skipped 3`).
  - GitHub Actions CI (`test`, `codeql`, `semgrep`) passed; GitHub CodeQL flagged 1 alert on `build-budget.mjs:1360` (`Incomplete URL scheme check` — `javascript:` denylist without `vbscript:`) and Graphify flagged 1 P2 bug on `build-budget.mjs:1118` (`Entity-encoded HTML URLs bypass host checks`).
- Second head (`2ee2241`):
  - Fixed CodeQL alert by removing the redundant scheme denylist in `evaluateExternalUrl` and relying strictly on the network-scheme allowlist; replied `Fixed in 2ee22411eafcd3cd7dc0c4a22732d56de614fb0b` on the `github-advanced-security` thread.
  - Depot sandbox full suite (`7st8t0dtq8kl6m2`, 18.7 s at 4 vCPU): PASS (`1004` tests, `1001` pass, `0` fail, `3` skipped); Depot `ai-review` returned `429`.
- Third head (`1ff67db`):
  - Fixed Graphify's P2 bug by adding linear-time HTML entity decoding (`decodeHtmlEntities`), WHATWG tab/CR/LF stripping in `evaluateExternalUrl`, and CSS hex-escape decoding (`decodeCssEscape`) with regression tests.
  - Depot sandbox full suite (`47j79mp36x5bn84`, 20.3 s at 4 vCPU): PASS (`1004` tests, `1001` pass, `0` fail, `3` skipped); GitHub Actions CI (`test`, `codeql`, `semgrep`) and CodeQL all passed; Depot `ai-review` returned `429` on both initial run and single retry.
  - Graphify flagged 1 P2 finding (`speed-budget.mjs:790`: same-host requests on different ports bypassed `allowSameOrigin`), and an independent non-author Gemini 4 Neon High fallback review found 9 findings (2 high: leading-zero numeric HTML entities & incomplete WHATWG C0-control/backslash normalization across `evaluateExternalUrl` and `forbidExternalFonts`; 5 medium: HTML5 `<script/>`/`<style/>` self-closing raw-text skip, `parseSrcsetUrls` `data:` skip bug, `buildLighthouseArgs` omitting `performance` when only non-performance scores + `allowedHosts` are configured, flat top-level `thresholds` not inherited by route-level `formFactors` overrides, and whitespace/launcher flags in `chromeFlags`; 2 low: `fonts.maxFiles` rendered as bytes in Markdown and `walkBuildDir` buffering all files simultaneously) — all 10 fixed with regression tests in this commit.
- Final head:
  - Depot sandbox full suite (`npm ci --ignore-scripts && node scripts/check.mjs --room && npm test`), GitHub Actions CI (`test`, `codeql`, `semgrep`), CodeQL, Graphify, and PR review (with fresh independent non-author Gemini 4 Neon High fallback per `recipes/ai-review-fallback.md` after one retry if Depot `ai-review` returns 429) to pass before merge.
- Post-merge verification will run `release-maintenance` inline (`after-merge.sh claude-cookbook claude-cookbook <merged-sha>`), writing the release log to `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-speed-budget-gates.log`.

**Outstanding.**
- Pass Depot sandbox suite, open PR, pass GitHub Actions CI (`test`, `codeql`, `semgrep`), Graphify, and PR review, merge when green, and run post-merge `release-maintenance` (writing `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-speed-budget-gates.log`).

**Dead ends.**
- None.

**Evidence.**
- Full Depot sandbox test run (`npm ci --ignore-scripts && node scripts/check.mjs --room && npm test`), `meaningful-lines.mjs` diff summary, CI checks, and PR review recorded on the pull request.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-09-shared-speed-budget-gates.log`.
