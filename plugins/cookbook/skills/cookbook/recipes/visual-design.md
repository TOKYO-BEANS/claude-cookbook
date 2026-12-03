# Visual design (Claude Design)

- **Default (visual):** new pages, screens, dashboards, layouts, component looks, redesigns; start on Design canvas before UI code if look needs decision.
- **Not for:** backend, non-visual work, or small fixes inside existing clear design.
- **Start:** Artifact tool (`action: "quickstart"`, `intent: "design"`) -> publish returned Design type. Project design system if present, else default.
- **Options:** 2–3 side-by-side from a human-liked look (owner's or named ref site; why: Claude-only look = guess).
- **Owner pick:** new look (new site, redesign, product's first screen) -> owner picks from full-page 1440 & 390 px chat images. Build nothing more until picked, then carry over owner-named parts of others. Pick alone ONLY inside existing look. Canvas = decision record; repo = real implementation (themes, components, tests).
- **Principles:** [build principles](build-principles.md) — mood first, right way on default path; once look picked/exists, use 2–3 working versions of key screen before keeping 1.
- **Build w/o design skill:** Google `gemini-frontend-design` & Anthropic `frontend-design` both tried, neither used ([weighed](../options/design-skills-compared.md)).
- **Post-build:** capture full page (1440 & 390 px) & check phone sideways scroll. Unviewed captures check nothing -> non-builder reader compares vs picked option before done. Send images w/ owner report.
- **Privacy:** private until user shares. Send only mockup needs: NO secrets, customer data, or private repo content.
- **Sync:** local component library -> claude.ai design system = separate user-started `/design-sync`.
- **Sunset:** standalone claude.ai/design closes 14 December 2026 (design systems = Claude artifacts now). Start nothing there (2 November 2026: nothing of ours to move).
