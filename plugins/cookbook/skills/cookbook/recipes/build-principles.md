# Build principles

Applies to anything people use: sites, apps, forms, screens, human-facing parts of our tools (cmd defaults, reports, status forms). Every build & design follows these; [UI checklist](ui-checklist.md) measures finished page. Owner's yes (27 November 2026) from public design interview lessons (`~/.local/share/claude-cookbook/evidence/2026-11-27-video-lessons/`, lessons 1, 3-6, 12-13, 18-20).

Each principle has a **Check**: confirmed by builder before done, verified by reviewer in change or running product (miss = review finding). Where a principle meets an owner rule, owner rule stands (noted inline).

## The principles

1. **Right way is default; rarely right option is 1 step deeper.** Default path (1st form view, top-level menu, flagless cmd) holds what most users should use. Rarely right options stay 1 step deeper ("More" menu, advanced section, flag) — NOT removed, NOT equal-weight beside default.
   - *Check:* every default option is for most users; rarely right option there, or requested option removed instead of tucked away = finding.
2. **Form asks only what system cannot derive.** Status updates, handoffs, reports, sign-ups: every field is person-only knowledge. Prefill/show system data (dates, names, links, counts, check results, what changed) — NEVER ask it. Free text: small box sized for answer (note, not essay), no template. Health: 1 signal (on track, at risk, off track), NEVER multiple scores.
   - *Check:* list fields; any system-derivable field or 2nd rating = finding. Box sizes: UI checklist item 14.
3. **Decide mood first.** Before 1st screen, pick mood from purpose: **work** (calm/quiet: no sound, no reward screens, purposeful motion only; principle 4's brief post-task moment aside) or **playful** (rewards, sound, livelier motion welcome). Write `Mood: work` or `Mood: playful` (1 line) in product `CLAUDE.md`. Claude decides from purpose; if owner's brief leaves purpose unclear, ask owner (outcome question).
   - *Check:* line exists & change fits it (sound, streaks, or reward screen in work product = finding).
4. **Delight is small, ends fast, never blocks.** Fun moments (cleared-list surprise, playful empty state): ONLY after work done, end by themselves in a few seconds or w/ 1 action, NEVER cover/delay main action, stay still under `prefers-reduced-motion: reduce`. Work products: rare & silent.
   - *Check:* shows ONLY after finished task, user can keep working immediately, NEVER runs on work path.
5. **Lists become tasks in 1 action.** Anywhere a product w/ tasks lets users write lists (notes, meeting notes, doc checklists), 1 action turns chosen items into tasks (1 each, linked back to source).
   - *Check:* list surface in product w/ tasks lacking this action = finding. Products w/o tasks exempt.
6. **Use what we build; file every annoyance.** Claude uses our products/tools daily where they fit. File every annoyance hit by Claude or told by owner (slow step, confusing label, wrong default, missing tooltip) immediately as issue in that repo (1 line: what + how to see it), even if unfixed now. [weekly quality fix](quality-fix.md) picks from these. Public repos: name NO project or client.
   - *Check:* handoff, review, or chat naming annoyance w/ no linked issue = finding.
7. **Date never beats quality bar.** Bar: all checks pass, high/medium review findings fixed/answered, visual check & UI checklist pass where applicable, nothing user-visible shipped knowingly broken. Claude-set dates (targets, release slots) move; bar does NOT.
   - *Owner rule stands:* keep owner deadlines by cutting scope, NEVER cutting merge condition or checks. If even cut scope cannot meet bar by date, ask owner before date via question dialog ([owner questions](owner-questions.md)).
   - *Check:* PR shipping known user-visible flaw "to fix later" = finding; under owner deadline, flawed part is cut from scope or owner was asked before date.
8. **Build important screens 2-3 ways, use before choosing.** Important = screen where users spend most time, main/1st screen, or flow costly to change later. Build 2-3 working versions (real code & data, preview or flag), use each on real task through key interactions, note learnings, keep 1, delete rest. Other screens get 1 version; size method to job ([building](building.md)).
   - *Owner rule stands:* new look (new site, redesign, product's 1st screen) uses Design-canvas options owner picks from full-page pictures ([visual design](visual-design.md)), w/ NO UI code before pick. Build working versions ONLY inside existing look or after owner's pick; there Claude chooses winner.
   - *Check:* PR for important screen names versions tried, what using them showed, and why winner won.
9. **Speed is core architecture.** Daily-use apps answer from local data first & sync w/ server in background: action shows immediately, NEVER after network round trip. Decided in initial design, NEVER added later as fix. Shared sync layer still being chosen (will link outcome once it exists).
   - *Check:* daily-use app design states local copy location & sync method; main actions waiting on network = finding. Measured by UI checklist items 12 & 13.

## Where they apply

- **Build & review:** read before designing anything people use; hold change to every Check before done ([building](building.md)).
- **Visual check:** UI checklist measures page; principles cover choices behind it (default path, form fields, mood). Both in Stack Atlas standard since 29 November 2026: rules section carries checks to every site/app build & AI review; `ui-check` item reads each site's layer.
- Stricter product rules win. Nothing lifts a stop: customer-visible live site change still NEEDS visual check or owner's yes.
