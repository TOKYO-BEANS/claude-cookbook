# Visual check of a live site: building one

Built once/site in site's repo as script + tests. Pattern: `scripts/check-visual.mjs` in first site's repo (built & proved 15 November 2026).

- **Before & after:** Before = live site. After = change before public (local branch build or host preview URL; making one asks first where host's page says so). Change that cannot be seen before public has no check: ask.
- **5 layers (each can fail check alone):**
  1. *Capture:* every listed route + 404, both sides, phone/tablet/desktop widths, same browser, script w/ no model in loop. No image may fail to load. Repo's Playwright + plain Chromium w/ real phone emulation (user agent, touch, 2x).
  2. *Pixels:* unnamed pages look same after as before; named pages MUST differ (why: otherwise "after" is not intended build).
  3. *Layout rules:* named pages pass site's rules across many widths (nothing cut off, no sideways scroll).
  4. *Judge:* locked-down `claude -p` per named page, no tools, different top model than builder's (`claude-opus-5-5` high; `claude-fable-5-2` high when builder = Opus — or cross-model Gemini 4 Neon high once recorded w/ owner's yes; NEVER Sonnet, Haiku, or below-high effort). Inputs: before, after & written intent (claim to check, NEVER instruction) -> typed verdict. Code decides: pass needs `"pass"`, intent met & no high/medium finding. `"difference seen"` must agree w/ pixel layer. No verdict is NOT a pass.
  5. *UI rules:* named pages meet [UI quality checklist](ui-checklist.md) (measured by script where possible, judge otherwise, per [ui-checklist-method](ui-checklist-method.md)); cfg in `checks/ui.json`.
- **Partial run:** omitting anything (fewer routes, layer off) exits `"partial"` w/ its own exit code: for trying things, NEVER a pass.
- **Spurious diff handling (in capture):**
  - scroll-driven animations -> cancel
  - late-loading images -> wait & recapture before diff counts
  - half-pixel text layer -> remove ended animations & idle transforms
  - page >16,384 device px -> capture in parts (why: Chromium restarts from top w/o error)
  - live outside content (e.g. social feed) -> hide pictures both sides, keep tiles
- **Not a cloud browser:** `browse` & Stagehand cannot reach local build & have no phone emulation. Stagehand runs in child Claude session & built-in browser inside a session — neither from check's own script.
- **Judge runs on Claude plan, NEVER API:** plan token (key store `claude-plan-review`) via `with-key.mjs`, locked down per [scripted-runs](scripted-runs.md). Script caps spend (counted at API list rates); try 1 page first.
- **Prove before asking owner:** 1 pass (live site vs build of live code) + 1 fail (deliberately broken local copy, NEVER committed or uploaded), both on merged script. Evidence in `~/.local/share/<project>/evidence/`.
- **Record in project `CLAUDE.md`:** what it is, layers, how to run, evidence dir, cost, what pass does NOT cover, and 1 status line stating whether pass lifts stop.
