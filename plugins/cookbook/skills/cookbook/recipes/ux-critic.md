# UX critic

**ux-critic** skill (`cookbook:ux-critic`, this plugin, `trial`) runs a read-only advisory UX audit of rendered screens & flows across short phones, tablet, desktop, & locales. Agents start it when auditing interactive screens; no typed trigger needed.

- **When:** after building or reworking interactive screens, before broad polish passes, or when short-phone/multi-locale usability & empty/error states have not been probed. NOT a visual-design generator ([visual-design](visual-design.md) / Claude Design owns look); NOT a replacement for recorded [visual-check](visual-check.md) or [UI checklist](ui-checklist.md) release gates.
- **How:** freeze baseline mechanical checks -> probe 3 axes locally on synthetic/offline data (`320x568`, `390x664`, `390x844`, `820x1100`, `1440x900`, all locales, touch + mouse): (1) next-step reachability above fixed bottom/sticky chrome after open/trigger; (2) copy, directional cues, & summary counts vs rendered controls/evidence; (3) empty, degraded, & invalid-input recovery in every active locale -> verify each finding in screenshots + source -> report & stop (fixes go in a separate Change).
- **Preserves visual identity:** rejects blanket bans on paired fonts, italics, or established palettes (avoiding the regression measured in [design-skills-compared](../options/design-skills-compared.md)).
- **Fallback:** run the 3 checks inline in Playwright + source verification.
- **Provenance:** original Cookbook skill shaped by our 15 December 2026 comparison trial inspired by `elayadesign/ai-design-skills` & `elayadesign/redesign-skill` (no third-party text copied; hosted service skipped).

## The trial (15 December 2026)

1 private mobile-first PWA (20 screens across 4 tabs, 4 planning branches, overlays; 9 viewport/locale/input configs: `320x568` to `1440x900`, 2 locales, touch + mouse; offline catalog + bundled offers + empty-feed & invalid-input probes; zero external calls, zero product edits; pre-committed bar >= 2 distinct repeatable additional causes across tasks).

- **Pass 1 (frozen Cookbook baseline — UI checklist, build principles, playtest):** 270/270 unit tests pass; 0 console errors; 0 overflow; 0 local spinners; icon tooltips & `aria-expanded` intact. Found **3 distinct new causes**: narrow-phone (`320x568`) primary button clip, 6 truncated input placeholders beyond 1 known field (Checklist #14), & narrow-phone mid-word title cut beside primary button.
- **Pass 2 (`ux-critic` 3 checks, excluding prior swipe-fold finding, known handoff items, & Pass 1 duplicates):** found **7 distinct repeatable causes across 6 different tasks** (5 distinct failure classes), all verified in screenshots + source:
  1. Opened custom-dish drawer hidden behind fixed bottom nav on `390x664` despite `.focus()` (`14 px` top border visible; focused input behind nav; zero-hit search CTA pushed below nav too).
  2. Route drawer header hardcoded `"1 stop vs 2 stops"` directly above 3-vs-2 route cards (while desktop rail rendered dynamic `"3 vs. 2"`).
  3. Deal-builder subtitle pointed to `"cuisine above"` where no cuisine control existed, while filter chip rows pushed search & first offer below the `603 px` fold.
  4. Meal-prep intro promised `"1-2 times a week"` right above a `1x / 2x / 3x` frequency control.
  5. Empty/degraded feed caused Week header to state `"No dinners planned yet"` above 5 planned dinners, Shop to ask to plan the week, & Swipe summary to claim `"7 at regular price"` right above 7 `"No price"` rows.
  6. Invalid postcode silently closed autocomplete dropdown w/ zero feedback & reverted silently on close.
  7. Invalid sync code displayed a hardcoded non-English error toast on the English locale.
- **Cleared & rejected:** zero-hit deal search, failed URL import, all-skipped week recovery, & required-field checks passed cleanly; blanket font-pairing & italic bans rejected as taste noise.
- **Limits:** 1 single-reviewer trial on 1 app; skill enters `catalog.json` as `trial` until proven across additional repos.
- **Evidence:** `~/.local/share/claude-cookbook/evidence/2026-12-15-design-trial/` (`plan.md`, `pass1-baseline.md`, `pass2-findings.md`, `baseline/`, `extra/`, `pass2/`).
