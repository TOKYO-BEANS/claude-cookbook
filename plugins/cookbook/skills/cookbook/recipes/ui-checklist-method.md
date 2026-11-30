# Measuring the UI rules

How a site's UI rules layer ([ui-checklist](ui-checklist.md), version 2) measures fairly.
Each point is a false alarm or a review finding the first three sites' pilots met and fixed
(evidence `~/.local/share/claude-cookbook/evidence/2026-11-27-ui-checklist/`). They hold for
every layer, built new or brought up to version 2.

## The probes never write

- In every browser context that probes: a submit guard on the window in the capture phase,
  `form.submit` and `requestSubmit` made inert, and **every request that is not GET, HEAD or
  OPTIONS aborted**. A click handler's `fetch` is the real risk, not forms.
- Against a live host: one check at a time, requests paced, a 429 waited out.

## Nothing skipped without a word

- **Not measured, never partly probed.** A control lost to a reload, a list longer than the
  probes take (default cap 40 of a kind; a site may set a higher cap in its settings, never
  a lower one), a failed read, an off-screen control, a step that errs: the item ends "not
  measured", and the run is partial. Caps reached on "after" make it partial too.
- **Coverage across sides.** Compare what each side measured, not only what it found: a
  probe that measured on "before" and errs or is skipped on "after" makes the run partial;
  a control that worked on "before" and is gone or broken on "after" fails.
- **Bounded waits.** Every browser wait has a limit (15 s per action by default) and each page
  a cap (10 minutes), reported with the phase it stopped in, never a hang.
- **Late answers.** Menus, pickers and states get 2 s to appear; whether one waits on the
  network is item 13's to judge.
- **Inventories that live in the page** (item 10) are gathered before every reload.

## Findings that stay the same finding

- **Stable keys.** A violation is keyed by what it is (role, classes, accessible name), never
  by where it is (`:nth-of-type`, element positions), or an added sibling turns old
  findings new. Alike siblings are counted together; ids carry their page load; controls
  alike in description are found again by their order.
- **Re-measurement.** A layout rule that fails or a UI finding that is new is measured again,
  on both sides afresh, and counts only if repeated.
- **Live content.** A site names the containers a third party fills (a social feed, a review
  widget: `data-live-content`). Their violations are findings only, and only where the
  "before" side has that container too.

## Timing on a shared machine

Other chats' browsers can slow a phone tap from 30 to 300 ms. Measure both sides in turn,
runs alternating, so load falls on both alike; a missed budget gets one more set; compare
with the "before" median within the larger of 16 ms and 15% (Event Timing counts in 8 ms
steps). A run that still cannot be measured is "not measured", never a pass.

**Prove the clock on each page.** In headless Chromium (seen with Playwright 1.64), Event
Timing can stop delivering entries about 8 s after a page loads: an entry then comes only
with the next input, its duration the gap to it, or not at all, while frames keep running.
So "no entry" never means fast until the clock is proved on that page by difference: a pair
of test presses, one doing 60 ms of work and one 120 ms, at least 1 s apart, the page idle
before each (`requestIdleCallback`, at most 1 s). The clock is proved when each press reads
at least its own work and at most its work plus 400 ms, and the second reads 60 ms more than
the first, within the larger of
16 ms and 15% plus two of the page's own frames (the longest `requestAnimationFrame` gap
measured across both presses), at most 50 ms, either way. The page's own cost (input delay,
the frame after the work) is in both readings and mostly cancels, though its frames vary by
a frame or more from press to press, which the two frames allow for; a stalled clock, whose
reading is the gap to the next input (about 1 s), does not. A window on a single
press failed twice on a full page with the CPU slowed 4x: the frame after a long task is the
slow one, and no frame sampled around the press sees it. Press the pair just before and just after each set of timed runs on the
page: a set without a passing pair on both sides is timed by the in-page clock or is "not
measured". Where the pair fails, time input to next paint in the page: capture-phase
listeners on the window record each trusted input's timestamp, a task queued during the
dispatch marks the end of processing, and `requestAnimationFrame` plus a task marks the
paint; the same pair, with the same rule and placing, proves that clock. Both sides
of a comparison are timed by the same clock: where either side needs the in-page clock, both
sides are timed by it, each set proved by the pair, or the comparison is "not measured".

## Capture: both sides settled alike

- Transitions off for state pictures; the control centred and settled; the scrollbar fixed;
  two pictures in one load with a noise floor (8 of 255), never a byte compare of PNGs.
- What is shown is what `checkVisibility()` says: the content of a closed `<details>` has a
  box but is hidden.
- Pin each image to one `srcset` file chosen from layout, and lay films out by their poster
  with nothing downloaded; set scroll-in reveals, intro films and sticky headers to their end
  state; switch off `content-visibility: auto`; unroll an inner scroller before a full-page
  shot; capture very long pages in parts; answer a per-page gate (a country prompt) every
  time; remove a ticking countdown on both sides.

## Where "before" comes from

- **A site:** the live host before, a local build after, as named targets in the site's
  settings (`live`, `local`, `preview`), so a move to another host changes a file.
- **An app whose data moves or holds people's details:** both sides run on fixed data (the
  repository's fixture), and a **live leg** binds "before" to production: every front-end
  file production serves must be byte for byte the "before" commit's, read with GET only.

## The judge's data

Name what the judge's screenshots may contain. Where a page shows real people's or customers'
details, the judge runs only after the owner's yes is recorded in the site's settings, and the
check enforces it in code; otherwise the layer uses an invented fixture.

## Size and cost

- The first layers were about 2,000 lines. One file that size is past the AI review's input
  budget: split it (probes, comparison, a kit of shared helpers), or plan an independent
  `cookbook:review` of the large files.
- Seen in the pilots: 1 to 3 minutes per named page; full runs of 30 to 46 minutes; the judge
  USD 0.03 to 0.09 a page at list rates on the plan token, which the plan does not bill.

## The fail proof

One broken local copy per item group, each breaking one thing the live site does not already
break: a site that already fails an item cannot prove that item by breaking it the same way.
