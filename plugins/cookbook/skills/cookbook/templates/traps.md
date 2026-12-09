# <Project / Domain> — Traps

Hard-won failures from `<domain>` work. Every entry here was **measured after a rule, deploy, or assumption visibly failed on the real system**, never theorized in advance. Read before editing `<domain files>` — each entry saves a wasted push or false diagnosis.

Organized by **topic** (not chronology). Dated narrative lives in `PROJECT-LOG.md` or `handoff/`.

**Markers:**
- ⛔ **Silent or high-cost trap** — fails without an obvious error, regresses production, or invalidates a check.
- ⚠️ **Stale-reading / caching hazard** — produces confidently wrong measurements unless busted or isolated.
- ✅ **Verified capability** — debunks outdated lore or handoff claims that would otherwise cause unnecessary workarounds.

**Maintenance rules:**
1. Add an entry in the same PR whenever a platform/framework quirk costs a push, breaks silently, or misleads a check.
2. Include four parts per entry: **bold trap statement**, **mechanism/why**, **measured symptom (numbers/behavior)**, and **exact rule or verification probe**.
3. Delete or update entries when upstream platform behavior changes (verify with a live probe first; git history keeps old traps).

---

## <Topic 1 · e.g. CSS Specificity & Styling Cascade>

- ⛔ **<Matching the base framework's selector is a tie, and ties lose on load order.>**
  `<base-framework.css>` loads after `<project.css>`, so an identical specificity selector silently loses. Measured: `<override>` had zero effect across two pushes. **Rule:** out-score the base selector explicitly (e.g. one extra scoping class) and verify winning rule via live computed-style probe instead of estimating specificity.
- **<Logical and physical CSS longhands never compete on specificity.>**
  `padding-inline-start` at higher specificity still loses to a later `padding-left` because they cascade as separate properties reconciled by declaration order. **Rule:** match the physical/logical property form the base stylesheet declares.
- **<Custom properties substitute as tokens, not computed pixel values.>**
  A `%` inside `--var` re-resolves against whichever descendant reads it. **Rule:** use container query units (`container-type: inline-size` + `cqw`) when descendants need an ancestor's width.

---

## <Topic 2 · e.g. Caching, CDN & Stale Readings>

- ⚠️ **<A warm cache lies in both directions about asset and responsive-image changes.>**
  Browsers reuse already-cached larger renditions (`transferSize: 0`), making a working fix look ineffective. **Rule:** run a cold A/B probe with unique query parameters on every candidate URL before concluding a fix did nothing.
- ⚠️ **<Busting the page HTML does not bust versioned asset URLs — and vice versa.>**
  Fetching an asset with `{ cache: "reload" }` still returns old bytes if the HTML points to a pre-push `?v=` hash. **Rule:** bust the HTML document first, read the new asset URL from it, then inspect the asset bytes.

---

## <Topic 3 · e.g. Platform, Framework & Schema Limits>

- ⛔ **<Invalid declarative config or schema can fail silently on upload.>**
  When an upload prints no confirmation banner or reports a downstream missing-reference error, the culprit is often a malformed JSON schema or an out-of-range numeric constraint (e.g. step precision / max steps). **Rule:** parse and range-validate every touched schema locally before pushing.
- **<Hidden or off-screen containers behave differently from rendered views.>**
  `display: none` does not prevent eager resource downloads, while a hidden tab (`visibilityState === "hidden"`) suppresses lazy loading. **Rule:** verify network transfers via `performance.getEntriesByType("resource")` in a foreground tab, not by visual absence.

---

## <Topic 4 · e.g. Deploys, Branches & Environment Drift>

- ⛔ **<Pushing a file from an unmerged branch is invisible to `main`, and the next deploy from `main` silently reverts it.>**
  Both deploys succeed with zero errors while reintroducing an old bug. **Rule:** merge to `main` first, or verify `git log --oneline main..<branch> -- <deploy-dir>/` is empty before deploying.
- **<Shared layout scripts execute on utility routes too (e.g. login, maintenance, 404).>**
  Adding global intro/modal code to a shared layout leaks onto locked or error routes. **Rule:** gate route-specific scripts explicitly by template/route identifier.

---

## <Topic 5 · e.g. Measurement, Emulation & Verification>

- ⛔ **<Mutating DOM attributes in DevTools tests CSS only — never server-rendered state or accessibility semantics.>**
  Toggling `data-*` attributes manually skips server-rendered `aria-*` and live-region output, producing false audit findings. **Rule:** inspect real server-rendered markup or template source for accessibility/state claims.
- ⛔ **<Sub-pixel font metrics round to integers at normal sizes.>**
  Measuring canvas or ink ratios at `24–30px` introduces several percent error. **Rule:** measure at `~100x` scale and divide down.
- **<Desktop browser emulation cannot reproduce mobile-only engine quirks (e.g. iOS Safari scroll anchoring).>**
  When a bug only occurs on real mobile hardware, capture a screen recording and measure frame by frame instead of assuming emulation reproduces it.
- ✅ **<Example verified capability — replace with your project's own measured fact.>**
  Document confirmed tool/harness capabilities that contradict older handoff notes so future sessions skip stale workarounds.
