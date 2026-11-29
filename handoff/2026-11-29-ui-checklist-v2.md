# 29 November 2026: UI checklist version 2, from three sites' pilots, into the standard

**Why.** The owner's outcome (27 November 2026): "the UI quality checklist should become a new
standard for everything we have built and build later, shaped by how it worked out on each
site." Three pilots (a site with a check already built, an app with live data, a store) built
or extended their visual check with the UI rules layer, merged and proved it, and each wrote
what it would change on this page.

**What changed.**
- `recipes/ui-checklist.md`, now version 2: new against old over what was measured
  ("broken is not removed", partial on lost coverage, a new finding counts only when a
  second measurement repeats it); live content in the settings; the Stack Atlas standard's
  `ui-check` item and the `checks/ui.json` fields it reads (`checklist: 2`, `viewports`,
  `palette.baseTokens`, `interactions`); item 1 counts image links; item 3 says what a menu
  is and how a type-to-search field is probed; item 8's faults; item 10 names the moving
  properties; item 11 defines "derived" exactly; item 12 a noise margin and fair timing;
  the fail proof per item group, breaking what the live site does not already break.
- `recipes/ui-checklist-method.md` (new, linked from the checklist and the build page): the
  pilots' lessons on measuring fairly: read-only probes enforced at the network level,
  "not measured, never partly probed", coverage across sides, bounded waits, stable keys,
  re-measurement, live content, timing on a shared machine, capture settings, where "before"
  comes from (a live host, or fixed data plus a live leg for an app), the judge's data needing
  the owner's yes for real people's details, the layer's size against the AI review, cost.
- `recipes/visual-check.md`, `recipes/visual-check-build.md`, `recipes/build-principles.md`:
  the standard now carries both pages (its rules section to every site's and app's build and
  review, its `ui-check` item to each site's layer). SKILL.md is unchanged (7 bytes of room).
- Nothing loosens a site's gate: a check keeps its recorded pass rule until its layer at
  version 2 is merged and proved.

**Verification.** `node scripts/check.mjs` passes (the checklist page 8,481 of 8,500 bytes);
the suite runs in a Depot sandbox (see the pull request).

**Dead ends.** None.

**Outstanding.** Each site's layer to version 2 is a job of its own in its repository (the
standard names it as the next job `ui-upgrade`); one site's follow-up on its own check was
already running on 29 November 2026 and is left to that chat.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-11-27-ui-checklist/` (the plan
and the three pilot reports). Release log: the `sa-release` run of this pull request.
