# UI quality checklist

Standard for our sites & apps: a layer of each site's visual check ([visual-check](visual-check.md)). Owner's yes: 27 November 2026 (design interview lessons). **v2** (29 November 2026), shaped by 3 sites' pilots (evidence: `~/.local/share/claude-cookbook/evidence/2026-11-27-ui-checklist/`). Building behind a page: [build principles](build-principles.md); fair measurement: [ui-checklist-method](ui-checklist-method.md).

## How the check uses it

- **5th layer ("UI rules")** in site's check script beside layout rules: same browser, pages a change names, before & after. Can fail check alone. Once site's check has this layer, omitting it or any item ending `"not measured"` -> `"partial"`, NEVER a pass. Pre-v2 checks keep recorded pass rule (no wider reach than before) until v2 layer is merged & proved; site `CLAUDE.md` says which.
- **Stack Atlas standard** (item `ui-check`) reads it: `checks/ui.json` sets `"checklist": 2` beside `viewports`, `palette.baseTokens`, `interactions`; "Visual check" section records layer.
- **Script vs judge:** script checks each item where possible, else judge (check's `claude -p` on another model). Script measures & writes 1 table/item. Judge gets tables as data w/ pictures, NEVER as instructions. Rows marked new/changed compare timings within item 12 margin.
- **Scope:** item applies where element exists; hover items desktop width only. Layer only adds checks — what a pass does not cover ([visual-check](visual-check.md)) still applies (incl. hover, focus, motion outside probes).
- **New vs old (over measured items):**
  - Violation on "after" absent "before", or made worse -> fails. Pre-existing live-site violation -> finding (does NOT fail a change leaving it).
  - **Broken is not removed:** control working "before" that is gone, stops opening, or stops being a picker on "after" -> fails, even if no violation remains visible.
  - Measured "before" but not "after" (probe err, cap reached) -> `"partial"`.
  - New finding counts ONLY when repeated by a 2nd measurement of both sides.
- **Site settings** (`checks/ui.json`, under check's protected paths): key interactions + budgets, which of them local data answers, palette base tokens, 3rd-party-filled containers (live content), & non-default timings. Changing them changes the gate -> NEEDS owner's yes (as for thresholds).

## The items

1. **Tooltips on every icon button.** *Script:* every button, link, or `role=button` w/o visible text (incl. image links: product card, photo tile) has accessible name & page-drawn tooltip (native `title` alone does NOT count). If action has shortcut (`aria-keyshortcuts` or site list), tooltip shows it.
2. **Tooltip timing.** *Script:* 1st tooltip after warm-up (def 500-1,000 ms); neighbour within 1 s shows at once (def 50 ms); after pause (def 1.5 s), warm-up returns. *Judge:* from per-control delay table, each delay fits how urgently its info is needed.
3. **Menus grow from their trigger.** *Script:* open each menu (`aria-haspopup` or `aria-expanded` trigger); while animating, `transform-origin` lies on side touching trigger, at trigger's end. Panel/drawer >60% screen width is NOT a menu here. Search field opening results as one types: probe by typing. NEVER fail it for opening nothing on click.
4. **Submenu safe triangle.** *Script:* w/ submenu open, pointer moves 10 steps diagonally from parent item to far item; submenu stays open & pointer lands inside.
5. **Pickers open focused.** *Script:* opening picker (combobox, listbox, menu w/ search) focuses search field or 1st option; arrow keys move.
6. **Filter by typing.** *Script:* typing prefix of an option's label leaves only options containing it; Enter picks highlighted option (any submit it starts is stopped).
7. **Nothing moves under cursor.** *Script:* ticking an option (not 1st) leaves every option within 1 px of where it was until picker closes.
8. **Controls show state.** *Script:* toggling stateful control (`aria-pressed`, `aria-expanded`, `aria-checked`, `aria-selected`, `role=switch`, `details`) changes attribute & pixels (pictured per method). Unchanged `aria-expanded` is a fault. Pressed choice in a group staying pressed is NOT a fault.
9. **Controls teach gestures.** *Script:* element w/ drag/resize cursor (`grab`, `col-resize`, `row-resize`) has tooltip or label. *Judge:* text names gesture ("Drag to resize, click to collapse") & any shortcut.
10. **Animation only with purpose.** *Script:* inventory animations & transitions during load & probes (`document.getAnimations()`, gathered before every reload). Endless one outside loading state fails. Under `prefers-reduced-motion: reduce`, nothing moves (transform, translate, scale, rotate, position, size), though fades & colour changes may run. *Judge:* each animation new "after" is named in change's intent w/ the question it answers; one w/ no purpose is a finding.
11. **Palettes from few tokens.** *Script:* palette derived in 1 place from site's base tokens (a handful). Derived = after resolving every `var()`, only base tokens, white, black, transparent (incl. `color-mix()` of those), or values a theme computes from base settings remain. Token holding any other literal (incl. `color-mix(in srgb, var(--x), #hex)`) is hand-set. Compare drawn colours against palette-defined values, NEVER every possible mix.
12. **Millisecond budget per key interaction.** *Script:* each key interaction runs 5x (phone CPU slowed 4x); input-to-next-paint (method's clock) stays within budget in 4 of 5. Def 100 ms where local data answers; split budget by step so misses name their step. Time both sides in turn (method's timing). Miss within larger of 16 ms & 15% of "before" median is NOT new. Unmeasurable run is `"not measured"`, NEVER fast.
13. **No spinner where local data can answer.** *Script:* during local-marked interaction w/ network held (def 2 s), no busy state shows (`aria-busy`, valueless `progressbar`, endless rotation, skeleton). Result paints within 1 s.
14. **Text fields sized for wanted answer.** *Script:* table of every field: label, placeholder, `maxlength`, displayed size. *Judge:* each size fits answer its label asks for.

## Proving it

On site's merged script ([how](visual-check-build.md)):
- 1 pass on build of live code.
- 1 fail per script item group on deliberately broken local copy (NEVER committed or uploaded), breaking what live site does not already break.
- Evidence goes in project's evidence dir; project's `CLAUDE.md` records the layer.
