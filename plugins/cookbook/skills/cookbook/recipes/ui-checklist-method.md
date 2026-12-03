# Measuring the UI rules

Fair-measurement rules for a site's UI rules layer ([ui-checklist](ui-checklist.md), v2), from false alarms/review findings fixed in the first 3 site pilots (evidence: `~/.local/share/claude-cookbook/evidence/2026-11-27-ui-checklist/`). Applies to every new or v2 layer.

## The probes never write
- Every probing browser context: capture-phase submit guard on `window`, `form.submit` & `requestSubmit` inert, **abort every request not GET, HEAD, or OPTIONS** (why: click-handler `fetch` is the real risk, not forms).
- Live host: 1 check at a time, paced requests, wait out 429s.

## Nothing skipped without a word
- **Not measured, never partly probed:** control lost to reload, list over probe cap (def 40/kind; site settings may raise, NEVER lower cap), failed read, off-screen control, or step err -> "not measured" & partial run. Caps hit on "after" make run partial too.
- **Cross-side coverage:** compare what each side measured, not only findings. Probe measured on "before" that errs/skips on "after" -> partial run. Control working on "before" that is gone/broken on "after" -> fail.
- **Bounded waits:** cap browser waits (def 15 s/action) & pages (10 min); report stopped phase, NEVER hang.
- **Late answers:** 2 s for menus, pickers & states to appear; whether one waits on network is item 13's to judge.
- **In-page inventories (item 10):** gather before every reload.

## Findings that stay the same finding
- **Stable keys:** key violations by identity (role, classes, accessible name), NEVER position (`:nth-of-type`, element positions), because added siblings turn old findings new. Count alike siblings together; ids carry page load; re-find alike-described controls by order.
- **Re-measurement:** re-measure failing layout rules & new UI findings afresh on both sides; count only if repeated.
- **Live content:** site marks 3rd-party containers (social feed, review widget: `data-live-content`). Violations there are findings only, and only where "before" also has that container.

## Timing on a shared machine
Other chats' browsers can slow a phone tap from 30 to 300 ms. Alternate runs across sides (balances load); missed budget gets 1 extra set; compare vs "before" median within `max(16 ms, 15%)` (why: Event Timing uses 8 ms steps). Still-unmeasurable run -> "not measured", NEVER pass.

**Prove the clock on each page:** Headless Chromium (seen w/ Playwright 1.64) can stop delivering Event Timing entries ~8 s post-load (delivering only on next input w/ gap as duration, or never, while frames keep running). Thus "no entry" NEVER means fast until proved on that page:
- **Test press:** `click` handler (press's last event) does 60 ms work after page idle (`requestIdleCallback`, max 1 s) & NO other input for 1 s after click. Proved when click entry arrives within 1 s & reads >= 60 ms (`pointerdown`/`pointerup` are NOT next input). Why: stalled clock emits only on next input (fails w/ none for 1 s), while working clock emits at next paint.
- Do NOT judge size above 60 ms: on full page w/ slowed CPU it holds real input delay & slow frame (size windows/tolerances failed 4 times, 29 & 30 Nov 2026).
- **Placement:** press right before & after each timed set on page; set w/o passing press on both sides uses in-page clock or is "not measured".
- **In-page clock (when press fails):** capture-phase `window` listeners record trusted input timestamp, queued dispatch task marks processing end, `requestAnimationFrame` + task marks paint. Proved by same test press, rule & placement (mark arrives within 1 s & reads >= 60 ms).
- **Same clock:** if either side needs in-page clock, BOTH sides use it (each set proved by press), else comparison is "not measured".

## Capture: both sides settled alike
- State shots: transitions off, control centered & settled, scrollbar fixed; 2 shots in 1 load w/ noise floor (8/255), NEVER byte-compare PNGs.
- Visibility = `checkVisibility()` (closed `<details>` content has box but is hidden).
- Normalize both sides: pin each image to 1 layout-chosen `srcset` file; lay films out by poster w/o downloading; set scroll-in reveals, intro films & sticky headers to end state; switch off `content-visibility: auto`; unroll inner scrollers before full-page shot; capture very long pages in parts; answer per-page gates (country prompt) every time; remove ticking countdowns on both sides.

## Where "before" comes from
- **Site:** live host before, local build after, as named targets in site settings (`live`, `local`, `preview`), so host move edits 1 file.
- **App w/ moving data or people's details:** both sides run on fixed repo fixture + **live leg** binds "before" to prod: every front-end file prod serves must match "before" commit byte-for-byte (GET only).

## The judge's data
Name what judge screenshots may contain. If page shows real people's/customers' details, judge runs ONLY after owner's yes is recorded in site settings (enforced in code); else layer uses invented fixture.

## Size and cost
- First layers (~2,000 lines) exceeded AI review's input budget -> split (probes, comparison, shared helper kit) or plan independent `cookbook:review` of large files.
- Pilots: 1-3 min/named page; full runs 30-46 min; judge USD 0.03-0.09/page at list rates on plan token (unbilled by plan).

## The fail proof
1 broken local copy per item group, each breaking 1 thing live site does NOT already break (why: a site already failing an item cannot prove that item by breaking it the same way).
