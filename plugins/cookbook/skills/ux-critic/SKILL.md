---
name: ux-critic
description: Use when auditing a rendered app or site for user-facing UX gaps beyond mechanical UI checks — short-phone reachability under fixed chrome, copy/count vs rendered-UI contradictions, and empty/degraded/error-state recovery. Read-only advisory review; preserves product visual identity and never prescribes fonts, colours, or redesigns.
---

# UX critic

Read-only advisory UX audit of rendered screens & flows across desktop & short phone sizes. Complements [UI checklist](../cookbook/recipes/ui-checklist.md) & [build principles](../cookbook/recipes/build-principles.md); NEVER replaces a site's visual-check release gate, NEVER edits app code, & NEVER uploads private captures or code externally.

Original Cookbook skill shaped by our 15 December 2026 local trial comparing Cookbook baseline checks w/ ideas from `elayadesign/ai-design-skills` & `elayadesign/redesign-skill` (no third-party text copied; aesthetic/generation rules excluded per [design-skills-compared](../cookbook/options/design-skills-compared.md)).

## Boundaries

- **Preserve visual identity:** NEVER flag established typography pairings, italics, colour palettes, or layout style as defects when they convey hierarchy. Reject taste-only opinions; report only concrete usability, reachability, contradiction, or recovery failures.
- **Read-only & local:** run on local build or offline/synthetic fixture w/ external network blocked. NEVER mutate live services, upload screenshots, or fix code inside the audit run.

## 3 checks

1. **Next-step reachability under fixed chrome**
   - Capture short phones (`390x664`, `320x568`) beside tall phone (`390x844`), tablet (`820x1100`), & desktop (`1440x900`), both touch & mouse.
   - Measure visible fold above any `position: fixed` bottom nav or sticky bar.
   - Verify primary screen actions AND newly opened drawers, forms, or zero-hit results appear visibly above fixed chrome after trigger — NEVER assume `.focus()` scrolls a control clear of a fixed bottom bar.
2. **Copy, count, & cue vs rendered reality**
   - Check every heading, subtitle, directional cue ("above", "below"), option limit ("1-2 times"), comparison header ("1 vs 2 stops"), & summary count against the live controls & rows rendered right beside it in every supported locale.
   - Flag any stale or hardcoded wording contradicting actual controls or item evidence.
3. **Empty, degraded, & invalid-input recovery**
   - Probe 0-data / offline / degraded feeds, zero-hit searches, invalid inputs (bad codes, postcodes, URLs), & failed actions in every supported locale.
   - Verify each state explains what happened in the active language, NEVER contradicts visible state (e.g., "none planned" above planned rows; "regular price" above "no price" rows), & offers a clear recovery step instead of failing silently.

## Steps

1. **Read project rules & handoff first** to list known/accepted issues (excluded from new findings).
2. **Run baseline checks first** (or freeze baseline pass) so mechanical faults (overflow, clipping, tooltips, spinners, field sizing) stay separate from UX-critic findings.
3. **Probe main flows + empty/error states** locally on fresh synthetic state across short phones, tablet, desktop, & supported locales. Save screenshots & JSON measurements in `~/.local/share/<project>/evidence/<date>-ux-critic/`.
4. **Verify every candidate against both rendered evidence & source lines.** Count distinct root causes across tasks, NEVER duplicate counts across locales or viewports. Drop cosmetic/taste suggestions.
5. **Report in chat (and handoff when appropriate):**
   - Scope (commit, viewports, locales, synthetic/offline fixture)
   - Findings ranked by user impact: task, repro steps, viewport/locale, rendered evidence path, exact source file:line
   - Cleared states (what worked cleanly) & rejected taste noise
   - Stop there; fixes go in a separate build Change.

## Mistakes this prevents

| Mistake | Instead |
| --- | --- |
| Testing only tall phones (`390x844`) or desktop | Always include `390x664` & `320x568` w/ fixed-nav fold check |
| Assuming `.focus()` makes an opened form visible | Measure element `bottom <= fixedNav.top` after trigger |
| Auditing only happy-path populated screens | Probe 0-data/empty feeds, zero-hit search, & bad inputs in all locales |
| Importing opinionated font/colour/animation bans | Preserve product look; reject taste-only flags |
| Mixing audit & edits in one noisy diff | Report verified findings cleanly; fix in separate Change |
