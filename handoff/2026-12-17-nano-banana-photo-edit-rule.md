# 17 December 2026: Allow Nano Banana 3 photo retouching on own/consented business photos

## Owner decision
- Owner asked on 17 December 2026 to update the standing photo-editing rule so Nano Banana 3 (`image-generator`) is allowed long-term on own or consented business photos (including real people) without hitting the old 10 November / 9 December blanket no-AI-on-people ban ("make sure the rule for Nano Banana gets updated, so it becomes a long term fix and we dont run into this problem again").

## What changed
- `plugins/cookbook/skills/cookbook/recipes/photos.md`: documented Nano Banana 3 (`image-generator`) for color harmony, background/distraction cleanup, and lighting polish on EXIF-stripped copies of own or consented business photos (including real people), with 4 required quality gates (1:1 face-crop fidelity check, no whole-frame AI on small text/logos/diplomas, ~1 MP output guard on `2000w+` Retina heroes, throttle 1–2 concurrent calls to avoid 503 capacity bursts, and owner/client approval before publish). Preserved Stop #4 hard stop for unconsented/private third-party photos and other external services.
- `plugins/cookbook/skills/cookbook/recipes/gemini-teaming.md`: aligned Antigravity `image-generator` (Nano Banana 3) guidance with the updated `photos.md` rule.
- `plugins/cookbook/skills/cookbook/recipes/owner-replies.md`: updated the 9 December approval bullet to match the 17 December Nano Banana 3 rule.
- Global `/home/agent/.claude/CLAUDE.md` updated in the same job with `before`/`after` backup under `~/.local/share/claude-cookbook/agent-changes/2026-12-17/nano-banana-rule/`.

## Verification
- `node scripts/check.mjs` and `node scripts/agents.mjs`: PASS (`hard_errors=0`, `filler=0`, `bloat_warnings=0`).
- Full `npm test`, Atlas Guard, and AI review verified in Spine CI upon landing; post-land `release-maintenance` writes to `~/.codex/release-maintenance/runtime/`.

## Evidence
- Global direct-edit backup: `~/.local/share/claude-cookbook/agent-changes/2026-12-17/nano-banana-rule/`.

## Outstanding
- None.

## Dead ends
- None.
