# 15 December 2026 — SlopScan and AI Design Skills review

## What changed

Recorded a recommendation to skip the subscription and the full skills. A small local
experiment could test whether a first-time visitor can spot the next action on
a short phone, even when fixed navigation takes up part of the screen. Keep it
advisory. No tool, rule, release check or product changed in this review.

## What the public source provides

- [AI Design Skills at 456d9e0](https://github.com/elayadesign/ai-design-skills/tree/456d9e0d3e2d84c748bb143c6ca3d90c45e16213)
  has two Markdown guides for building landing pages and working in Figma.
  The Python validator and its tests check skill metadata. They do not inspect
  websites. The README points to a separate [existing-project audit](https://github.com/elayadesign/redesign-skill/blob/7df13f6a289f4a7f91c5fe3efd70f51fd584ec28/skills/redesign-existing-projects/SKILL.md).
- [SlopScan](https://www.slopscan.co/#how-it-works) advertises URL or ZIP intake,
  annotated findings, conversion, design, SEO and AI search reports, a prompt
  built from selected fixes and a Studio redesign. Neither repository ships that
  service. The production rules may differ.
- Both repositories use the MIT license. Keep Elaya's copyright and permission
  notice with copies or substantial portions, plus the embedded Leonxlnx MIT
  notice where applicable. No public credit on an ordinary resulting site is
  required. No third-party material was imported.

## Verification

Compared the guides with the [UI checklist](../plugins/cookbook/skills/cookbook/recipes/ui-checklist.md),
[prior design trial](../plugins/cookbook/skills/cookbook/options/design-skills-compared.md)
and existing local captures of one interaction. The action buttons and direction
hint were absent from the initial view at 320 × 568 and 390 × 664. Buttons were
visible at 820 × 1100. The existing test covers a taller 390 × 844 phone.
This suggests a discoverability gap, not a failed interaction. The checklist
already covers gesture labels. The useful addition is checking what people can
see before scrolling. Reject blanket objections to paired typefaces and italics
when those choices already convey hierarchy.

## Outstanding

No hosted audit, upload, installation, third-party execution or user test took
place. Before considering adoption, compare normal review with the extra
question on unseen screens. Count reproducible new issues separately from
duplicate findings and taste-only suggestions. No rollout is scheduled.

## Dead ends

The web reader could not open the homepage. Local Firecrawl retrieved the
public page with HTTP 200. The first sandbox check flagged five missing
handoff headings, which were added before resubmission.

## Evidence

The linked source and the private local release captures support this review. Release
log at `~/.local/share/claude-cookbook/evidence/release-2026-12-15-design-skills-review.log`.
