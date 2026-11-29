# UI quality checklist

What our sites and apps are held to: a layer of each site's visual check
([visual-check](visual-check.md)). Owner's yes, 27 November 2026, from a design interview's
lessons; **version 2** (29 November 2026) is shaped by three sites' pilots (evidence
`~/.local/share/claude-cookbook/evidence/2026-11-27-ui-checklist/`). The ways of building
behind a page are the [build principles](build-principles.md); how to measure fairly is
[ui-checklist-method](ui-checklist-method.md).

## How the check uses it

- **A fifth layer, "UI rules",** in the site's own check script, beside the layout rules: the
  same browser, on the pages a change names, before and after the change. It can fail the
  check alone. Once a site's check has the layer, a run that leaves it out, or an item that
  ends "not measured", is "partial", never a pass. A check built before this version keeps
  its recorded pass rule, with no more reach than before, until its layer at this version
  is merged and proved; its `CLAUDE.md` says which.
- **The Stack Atlas standard reads it** (item `ui-check`): `checks/ui.json` names the
  version met (`"checklist": 2`) beside `viewports`, `palette.baseTokens` and
  `interactions`; the "Visual check" section records the layer.
- **Each item is checked by the script where it can be, else by the judge** (the check's
  `claude -p` on another model). The script measures and writes a table per item; the judge
  gets the tables as data with the pictures, never as instructions; rows marked new or
  changed compare timings within the item 12 margin.
- **An item applies where its element exists;** hover items at desktop width only.
- **New against old, over what was measured.** A violation "after" has and "before" had not
  fails, and so does one made worse; one the live site already has is a finding, and does
  not fail a change that leaves it. **Broken is not removed:** a control that worked
  "before" and is gone, no longer opens or is no longer a picker on "after" fails, though
  no violation is left to see. What "before" measured and "after" did not (a probe that
  errs, a cap reached) makes the run partial. A new finding counts only when a second
  measurement of both sides repeats it.
- **The site's settings** (in `checks/ui.json`, under the check's protected paths): the key
  interactions with their budgets, which of them local data answers, the palette's base
  tokens, the containers a third party fills (live content), and any timing that differs
  from the defaults here. Changing them changes the gate: the owner's yes, as for thresholds.
- The layer adds checks: what a pass does not cover ([visual-check](visual-check.md)) still
  asks, hover, focus and motion outside its probes included.

## The items

1. **Tooltips on every icon button.** *Script:* every button, link or `role=button` with no
   visible text, image links (a product card, a photo tile) included, has an accessible
   name and a tooltip drawn on the page (a native `title` alone does not count). Where the
   action has a shortcut (`aria-keyshortcuts` or the site's list), the tooltip shows it.
2. **Tooltip timing.** *Script:* the first tooltip appears after a warm-up (default 500 to
   1,000 ms); a neighbour within 1 s shows its tooltip at once (default 50 ms); after a
   pause (default 1.5 s) the warm-up returns. *Judge:* from the table
   of delays per control, each delay fits how urgently its information is needed.
3. **Menus grow from their trigger.** *Script:* open each menu (an `aria-haspopup` or
   `aria-expanded` trigger); while it animates, its `transform-origin` lies on the side that
   touches the trigger, at the trigger's end. A panel or drawer wider than 60% of the
   screen is not a menu here. A search field whose results open as one types is probed by
   typing, never failed for opening nothing on a click.
4. **The submenu safe triangle.** *Script:* with a submenu open, the pointer moves in ten
   steps on a diagonal from its parent item to its far item; it stays open and the pointer
   lands in it.
5. **Pickers open focused.** *Script:* opening a picker (combobox, listbox, a menu with a
   search) puts focus on its search field or first option; arrow keys move.
6. **Filter by typing.** *Script:* typing a prefix of an option's label leaves only options
   that contain it, and Enter picks the highlighted one (a submit it starts is stopped).
7. **Nothing moves under the cursor.** *Script:* ticking an option (not the first) leaves
   every option where it was (within 1 px) until the picker closes.
8. **Controls show their state.** *Script:* toggling a control with a state (`aria-pressed`,
   `aria-expanded`, `aria-checked`, `aria-selected`, `role=switch`, `details`) changes the
   attribute and the control's pixels (pictured as the method says). An `aria-expanded`
   that does not change is a fault; a pressed choice in a group that stays pressed is not.
9. **Controls teach their gestures.** *Script:* an element with a drag or resize cursor
   (`grab`, `col-resize`, `row-resize`) has a tooltip or label. *Judge:* that
   text names the gesture ("Drag to resize, click to collapse") and any shortcut.
10. **Animation only with a purpose.** *Script:* the inventory of animations and transitions
    during load and the probes (`document.getAnimations()`, gathered before every reload);
    an endless one outside a loading state fails; under `prefers-reduced-motion: reduce`
    nothing moves (transform, translate, scale, rotate, position, size); fades and colour
    changes may run. *Judge:* each animation new on "after" is named in the change's intent
    with the question it answers; one with no purpose is a finding.
11. **Palettes from a few tokens.** *Script:* the palette is derived in one place from the
    site's base tokens (a handful). Derived means: after every `var()` is resolved, nothing
    is left but base tokens, white, black and transparent (`color-mix()` of those included),
    or the value a theme computes from its base settings. A token holding any other literal
    (`color-mix(in srgb, var(--x), #hex)` too) is hand-set. Drawn colours are compared with the
    values the palette defines, never with every possible mix.
12. **A millisecond budget per key interaction.** *Script:* each key interaction runs five
    times (the phone at 4x CPU); input to next paint (as the method times it) stays within
    its budget in four of five. Default 100 ms where local data answers; the budget is split
    by step, so a miss names its step. Both sides are timed in turn (the method's timing);
    a miss within the larger of 16 ms and 15% of the "before" median is not new, and a run that cannot be
    measured is "not measured", never fast.
13. **No spinner where local data can answer.** *Script:* during an interaction marked
    local, with the network held (default 2 s), no busy state shows (`aria-busy`, a
    valueless `progressbar`, an endless rotation, a skeleton); the result paints within 1 s.
14. **Text fields sized for the answer wanted.** *Script:* a table of every field: label,
    placeholder, `maxlength`, and the size it shows. *Judge:* each size fits the answer its
    label asks for.

## Proving it

On the site's merged script ([how](visual-check-build.md)): one pass on a build of the live
code, and one fail per script item group on a deliberately broken local copy (never
committed or uploaded), breaking what the live site does not already break, with the
evidence in the project's evidence folder. The project's `CLAUDE.md` records the layer.
