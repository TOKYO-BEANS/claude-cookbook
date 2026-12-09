# Repo blueprints: Vision Boards, TRAPS & approved-copy checks

Three reusable repository blueprints under `plugins/cookbook/skills/cookbook/`: copy into product/platform repos to keep long-lived architecture legible, prevent repeated platform mistakes, and enforce deterministic approved-copy gates.

## 1. Modular Vision Board (`templates/vision-board.md`, `templates/vision-board.html`)

- **When:** multi-stage product, platform, or migration repo where slots evolve independently & need 1-glance status without stale calendar dates.
- **Setup:** copy `templates/vision-board.md` -> `docs/vision-board.md` and `templates/vision-board.html` -> `docs/vision-board.html`; replace `<placeholders>` with project scope.
- **Structure (keep exact order):**
  1. **North Star Pillars (4 cards):** non-negotiable trade-off rules (architecture, simplicity, ownership/security, cost).
  2. **Status Legend:** `[DONE]`/`[LIVE]`, `[BUILT]`, `[CURRENT PICK]`, `[PROOF GATE]`, `[KEEP EXTERNAL]`, `[DEFERRED]`.
  3. **Top -> Bottom Stages (`Step 1` .. `Step N`):** start w/ zero-cost proof, end w/ operator view & cutover gate. Each modular slot names **Pick/Built**, **Replaces**, and **Proof Gate / Swap**.
- **Rules:**
  - **No dates or timelines** (why: calendar guesses rot and pressure agents to cut quality bars; [build principles](build-principles.md)).
  - **Proof gate before retirement:** NEVER cancel/disable an existing safety gate or paid tool before its replacement passes on real workloads & gets explicit owner sign-off.
  - **Keep `.md` & `.html` in sync** in same PR when a slot changes state. `.html` uses zero external fonts/CDNs/scripts & adapts to light/dark CSS tokens — show to owner via `html_preview` + `html_render` (or phone-openable file).

## 2. Domain Gotcha File (`templates/traps.md`)

- **When:** any repo hitting non-obvious platform/framework/CDN/CSS/build quirks where reasoning alone causes wasted pushes or misleading checks (themes, static sites, mobile browsers, vendor APIs).
- **Setup:** copy `templates/traps.md` -> `docs/TRAPS.md` (or `docs/<DOMAIN>-TRAPS.md`) and link it from repo `CLAUDE.md` so every session reads it before editing that domain.
- **Evidence-only rule:** record ONLY failures observed & measured after breaking on the real system — NEVER speculative advice (why: unverified lore bloats context and triggers bogus workarounds).
- **Layout & markers:** organize by **topic** (CSS/layout, caching, platform limits, deploys, measurement), NOT chronology (dated narrative stays in `PROJECT-LOG.md` or `handoff/`). Tag entries:
  - `⛔` silent or high-cost trap (fails w/o error or invalidates a check);
  - `⚠️` stale-reading / caching hazard;
  - `✅` verified capability debunking older handoff lore.
- **Entry anatomy (4 parts):** bold trap statement + mechanism/why + measured symptom/numbers + exact rule or verification probe.
- **Maintenance:** add a trap in same PR whenever a platform quirk costs a push or misleads a check; delete/update entries after live-probing upstream fixes (git history keeps old traps).

## 3. Deterministic Approved-Copy Gate (`scripts/approved-copy-check.mjs`)

- **When:** client, brand, or legal sites where every visible word, accessible label (`alt`, `aria-label`, `title`, `placeholder`, SVG `title`/`desc`), & document `<title>` must come verbatim from approved copy, and required copy must never vanish silently.
- **Run (Node >=24, zero deps):**
  ```bash
  # Live/preview URL (--out defaults to reports/approved-copy; --help/-h prints usage):
  node plugins/cookbook/skills/cookbook/scripts/approved-copy-check.mjs \
    --config checks/approved-copy.json --url https://preview.example.test [--out dir] [--routes /,/about] [--year 2026] [--json]
  # Local static build dir (offline / noexec /tmp safe):
  node plugins/cookbook/skills/cookbook/scripts/approved-copy-check.mjs \
    --config checks/approved-copy.json --dir dist [--out dir] [--routes /,/about] [--year 2026] [--json]
  ```
- **Config (`checks/approved-copy.json`):**
  - Top-level: `baseDir` (optional, confined inside config dir), `matchMode` (`"whole-phrase"` default: exact or NFC whole-word/phrase inside approved entry, punctuation-only requires exact entry; `"exact"`; `"substring"`), `acceptLanguage` (default `"en-US,en;q=0.9"`), `attributeKinds` (lowercased, default `["alt", "aria-label", "title", "placeholder"]`), `skipAttrs` (lowercased, default `["data-live-content"]`).
  - `shared`: `{ sources, allowed, required, numberedPatterns }` (`shared.sources` defaults `role: "allowed"`; `numberedPatterns`: `{ prefix, start, max }` <= `200` items; `© YYYY` anywhere in a string auto-allows `--year` in both `allowed` & `required`).
  - `routes`: `[{ path, page, expectedStatus? }]` (max `500`; e.g., `expectedStatus: 404`) + optional `routePrefixes: [{ prefix, page, expectedStatus? }]` (max `500`, matches segment boundary only).
  - `pages.<key>`: `{ sources, allowed, required, includeShared, skipDocumentTitle, numberedPatterns }`. Sources (`role: "both" | "allowed" | "required"`, default `"both"` on pages) accept `.md` (supports `format`, `omitHeadings` stopping rest of file on match [default `["Omitted", "Excluded", "Notes"]`], `splitDelimiter` [`" · "`], `stripArrow` [`" → "`], `tableTextColumns`, `requireSections`), `.json` (`string[]`, `{ text }[]`, `{ texts }`, `{ allowed, required }`), `.txt`, or inline `{ allowed, required }`.
  - `skipAttrs` excluded from BOTH visible check AND completeness (why: live CMS/store data must neither fail approved-copy checks nor spoof required static copy). Hidden nodes (`[hidden]`, `[aria-hidden="true"]`, `<template>`) skipped for visible check & included for completeness (status messages/accordions).
- **Fail-closed guarantees & exit codes:**
  - `0` = all routes pass; `1` = unapproved or missing copy; `2` = error (bad CLI/config, redirect to another host/path or HTTPS->HTTP downgrade, wrong HTTP status, non-HTML MIME outside `text/html` / `application/xhtml+xml`, empty render, path traversal, symlink anywhere in config/baseDir/corpus/dist/out path chain, oversized file > `2 MiB` / HTML > `5 MiB`, invalid UTF-8 on both `--dir` & `--url`, report write failure).
  - Writes `report.json` + `summary.md` atomically via `O_EXCL`/`O_NOFOLLOW` temp + `fsync` + `rename` (no default CWD write on CLI usage errors unless `--out` explicitly given).
- **Pairing w/ live-site visual gate:** copy gate proves text accuracy only — it NEVER lifts the customer-visible live-site visual check stop ([visual-check](visual-check.md)).
- **Public-repo privacy:** templates/scripts in Cookbook stay 100% generic — NEVER place private client, product, or private repo names/copy here.
