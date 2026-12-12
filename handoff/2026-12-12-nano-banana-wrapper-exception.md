# Standing narrow exception for Antigravity Nano Banana (`image-generator`) wrapper (12 December 2026)

## Owner decision (12 December 2026)

- **Source chat:** `374a20da-cd0f-40fb-9550-bd7c7a5092a6` ("Image Attachment Read Failure").
- **Context:** A T3 Code subagent row showed Antigravity's built-in `image-generator` (Nano Banana) subagent running on `Gemini 4 Hydrogen Tiered High` even though the parent Gemini 4 Neon (High) agent omitted `Model` (`inherit`). Inspection confirmed that Antigravity hard-wires its built-in `image-generator` thin wrapper to `gemini-4-hydrogen-tiered-high` solely to invoke `generate_image` (ignoring `Model: "inherit"`), whereas non-image built-in subagents such as `research` inherit `gemini-4-neon-high` normally.
- **Owner's initial words:**
  > why did this happen?
  > can you see it or need more guidence on what it is i mean?
  > that was it, can it be fixed?
- **Question as asked (decision dialog, 12 December 2026):**
  > "How should we handle Antigravity's built-in Nano Banana image-generator subagent?"
- **Owner's answer (verbatim):**
  > "Allow built-in Nano Banana wrapper exception (Recommended)"
- **Standing rule:** Model-policy exception only — when Antigravity's built-in `image-generator` (Nano Banana) subagent is used (tool routing stays per `recipes/gemini-teaming.md`: ArtCraft Studio owns generative images), Antigravity hard-wiring its thin wrapper to `gemini-4-hydrogen-tiered-high` to invoke `generate_image` (ignoring `Model: "inherit"`) does not breach the flagship-only model rule. All coding, research, planning, review, and reasoning threads and subagents remain strictly on newest flagship High models (`gemini-4-neon`, `claude-opus-5-5`, `claude-fable-5-2` — never Hydrogen, Carbon, Flash, Lite, Mini, Nano, Orchestrator, Sonnet, Haiku, or below-high).

## What changed

- **`plugins/cookbook/skills/cookbook/recipes/model-budget.md`:** Documented the 12 December 2026 sole narrow model-policy exception for Antigravity's built-in `image-generator` (Nano Banana) wrapper right beside the flagship-only allowed-models policy (explicitly scoped to the model policy, pointing tool routing to `gemini-teaming.md`), while keeping all coding, research, planning, review, and reasoning threads/subagents strictly on newest flagship High.
- **`plugins/cookbook/skills/cookbook/recipes/model-budget-setup.md`:** Added the matching scoped model-policy exception clarification to the standing T3 settings summary.
- **`plugins/cookbook/skills/cookbook/recipes/gemini.md`:** Added the dedicated `Nano Banana (image-generator) model exception (owner, 12 Dec 2026)` bullet under `Tools & fallbacks` (scoped to the model policy with tool routing kept per `gemini-teaming.md`) and cross-referenced it from the header flagship-only rule.
- **`plugins/cookbook/skills/cookbook/recipes/gemini-teaming.md`:** Cross-referenced the exception from the Gemini flagship rule and updated the `Generative images -> ArtCraft` bullet to keep the existing catalog gate completely intact (**ArtCraft Studio** owns generative images with no map fallback; do not route to Antigravity's `image-generator` unless added to `catalog.json`, the map, and `artcraft.md` first; never generative-edit a real person's photo) while documenting the narrow 12 December 2026 model-policy exception when `image-generator` (Nano Banana) is used.
- **`plugins/cookbook/compression-manifest.json`:** Updated hashes, byte counts, token estimates, and `updated_at: "2026-12-12"` ONLY for the 4 edited recipes after independent Spec v2 semantic audit (all untouched entries preserved as-is).
- **Scripts & tests checked (no changes needed):** Audited `plugins/cookbook/skills/cookbook/scripts/model-budget.mjs`, `work-queue.mjs`, `visual-judge.mjs`, `hooks/`, and `scripts/*.test.mjs`. All code checks enforce flagship-only models for coding, work-queue, intake, and visual-judging threads and properly keep banning `hydrogen` fail-closed.

## Verification

- `node scripts/check.mjs --room`: passed (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`; all edited recipes under 8,500-byte Read-result limit).
- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: passed (`139 files (2 exempt) | hard_errors=0 | drift_or_new=0 | needs_audit=0 | bloat_warnings=0`).
- `node scripts/agents.mjs`: passed.
- Independent Spec v2 semantic audit (`research` subagent comparing `HEAD` vs working tree side-by-side across all 4 edited recipes): PASS (0 HIGH, 0 MEDIUM, 3 LOW polish items applied before updating the manifest).
- Full test suite (`npm ci --ignore-scripts && npm test`) executed in a Depot sandbox via `sandbox-run.mjs`: recorded on PR.
- Post-merge release verification log to be written by `release-maintenance` at `~/.local/share/claude-cookbook/evidence/2026-12-12-nano-banana-wrapper-exception/release-<sha>.log`.

## Outstanding

- Sibling thread in `TOKYO-BEANS/machine-setup` handles the matching global-rule update in `~/.claude/CLAUDE.md` and `claude/CLAUDE.md`.

## Dead ends

- Trying to override Antigravity's built-in `image-generator` wrapper model via `Model: "inherit"`: Antigravity ignores `Model: "inherit"` for `image-generator` and hard-wires the wrapper to `gemini-4-hydrogen-tiered-high` solely to call `generate_image`, which is why the owner approved the narrow standing exception instead of banning Nano Banana.
- Relaxing `BANNED_GEMINI_TIERS` in `model-budget.mjs`, `work-queue.mjs`, or `visual-judge.mjs`: not done, because those scripts select models for coding, queue, intake, and visual-judging runs that must remain strictly flagship-only fail-closed.

## Evidence

- Depot sandbox test run, CI checks, and AI review recorded on PR.
- Post-merge release log: `~/.local/share/claude-cookbook/evidence/2026-12-12-nano-banana-wrapper-exception/release-<sha>.log`
