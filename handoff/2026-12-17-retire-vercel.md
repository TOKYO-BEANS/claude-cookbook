# Retire Vercel trial entry, recipes, and stack-updates tracking

Owner approved retiring Vercel on 17 December 2026 (`TOKYO-BEANS/spine` `handoff/2026-12-17-stop-1-cutover-decision.md`, chat `mcp:launch:1ef05e7cd0b1ec3150309fa2e69bb7997fdca51924fa86c1f7a1e300921b0013`, title `❓ Uninstall 4 GH Apps`).

- **Question as asked:** "Should we retire Vercel from Cookbook and remove the unused vercel keyring token? Why Option 1 wins: nothing in production uses Vercel, so retiring it drops pointless daily stack-updates checks and removes an unused API token with zero impact on your sites. Option 2 trade-off: keeps Vercel ready for free if you ever decide to spin up a personal Next.js project later."
- **Owner's verbatim answer:** "(Recommended) Retire Vercel from Cookbook (stop tracking it in stack-updates) and delete the unused vercel keyring token"
- **Live audit context:** Hobby (`$0/month`) plan with only 1 unused Nov 28 test project, zero production sites, and no local Vercel CLI, plugin, or MCP installed.

**What changed**

- Removed the `vercel` entry from `plugins/cookbook/catalog.json`, stopping daily `stack-updates` npm tracking for `vercel` and removing its 2027-11-28 token expiry reminder.
- Updated `plugins/cookbook/skills/cookbook/SKILL.md` Hosting row to list **Cloudflare** (`recipes/cloudflare.md`) only.
- Deleted retired recipe pages `plugins/cookbook/skills/cookbook/recipes/vercel.md`, `plugins/cookbook/skills/cookbook/recipes/vercel-api-and-pro.md`, and `plugins/cookbook/skills/cookbook/recipes/vercel-with-workers.md`.
- Updated remaining cross-links in `plugins/cookbook/skills/cookbook/recipes/cloudflare.md` and `plugins/cookbook/skills/cookbook/options/ship.md`, and removed `vercel` from `HOSTED_VENDOR_DOCS` in `plugins/cookbook/skills/cookbook/scripts/capability-drift.mjs`.
- Ran an independent semantic audit per `recipes/context-compression.md` on the three updated Markdown files (`SKILL.md`, `recipes/cloudflare.md`, `options/ship.md`) and updated `plugins/cookbook/compression-manifest.json` via `--drop-entry` / `--update-entry`.

**Verification**

- `node scripts/check.mjs --room` and `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: verified zero errors, zero drift, zero unaudited entries, and zero bloat warnings.
- Full test suite in Spine `$0/run` local rootless sandbox (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push "$(pwd)"`): verified green before Spine Change submission.
- Post-land: `after-merge.sh claude-cookbook claude-cookbook <landed-sha>` and local marketplace fast-forward sync (`~/.claude/plugins/marketplaces/claude-cookbook` -> `origin/spine-mirror/main` + `claude plugin update cookbook@claude-cookbook`); release log written to `~/.local/share/claude-cookbook/evidence/release-2026-12-17-retire-vercel.md`.

**Outstanding**

- Deletion of the unused `vercel` keyring token (VPS + ThinkPad) stays in Claude-only `TOKYO-BEANS/spine` work-queue slice `post-stop1-keyring-and-access-retirement` (gated on this slice completing).

**Dead ends**

- None.

**Evidence**

- Owner decision record: `TOKYO-BEANS/spine` `handoff/2026-12-17-stop-1-cutover-decision.md`.
- Post-land release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-17-retire-vercel.md`.
