# Daily update check per machine: laptop and spine (4 December 2026)

Branch `t3/machine-scoped-stack-checks`.

**Why.** The spine workstation migration (4 December 2026) moved the `stack-updates-daily`
timer to spine and disabled it on the laptop. Spine holds only part of the catalog on purpose,
so every spine report listed laptop-only tools as broken, missing or "could not check" (noise
that hides real breaks), and the laptop's own tools went unchecked. Evidence of the gap:
`~/.local/share/claude-cookbook/evidence/spine-tool-gaps/2026-12-04/` (on spine).

## What changed
- **Catalog field `machines`** (optional, on a tool or a part): the machines whose daily check
  covers it; left out, every machine. Names come from `MACHINES` in
  `plugins/cookbook/skills/stack-updates/scripts/lib/tables.mjs` (`laptop`, `spine`);
  `scripts/check.mjs` rejects any other name, an empty list or a repeat.
- **Laptop-only** (`"machines": ["laptop"]`): LightCraft, ArtCraft Studio, PhotoCraft, ArtCraft
  Launcher, yt-dlp, ffmpeg, ImageMagick, libvips, Inkscape, Blender, pandoc, Jupyter, eSpeak NG,
  Grammarly, CLIProxyAPI, Proton Pass CLI, Proton Mail Bridge, agent-browser, Google Workspace
  CLI, AgentShield, boat, rustup; parts REA `cli`, Language servers `gopls-lsp` and
  `rust-analyzer-lsp`. rustup was not in the job brief: spine has no Rust repositories and the
  trial showed it absent there. Typst and the REA skill stay on both (installed on spine).
- **`updates.mjs`**: reads the machine from `~/.local/share/stack-updates/machine.json`
  (`{ "machine": "spine" }`; no file = `laptop`, so the laptop needs no setup); an unreadable
  file or unknown name stops the run. Every check runs on `forMachine(catalog, machine)`;
  "Not in the Cookbook" still matches the whole catalog, so a laptop tool found on spine is
  never called unlisted. `result.json` carries `machine`.
- **Report header** names the machine unless it is the laptop (`Updates, 5 Dec, spine: ...`,
  quiet line `No changes, nothing broken (spine).`); the session notice (`lib/notice.mjs`)
  accepts that header and still replaces any other first line with the date.
- `stack-updates` SKILL.md and `recipes/update-check.md`: one timer per machine, the field,
  the file. Manifest re-recorded after an independent semantic audit.
- Tests: `scripts/stack-updates-run.test.mjs` (read machine, filter, spine end to end),
  `scripts/stack-updates-notice.test.mjs`, `scripts/check.test.mjs`.

## Verification
- `node --test` (878 tests) passes locally; new tests: `scripts/stack-updates-run.test.mjs` (machine read, filter, spine end to end),
  `scripts/stack-updates-notice.test.mjs`, `scripts/check.test.mjs`. Depot sandbox run on the PR head.
- Spine trial with this branch (`updates.mjs run --no-read --state <scratch>`, machine.json =
  spine): header `Updates, 4 Dec, spine: 9 still behind, 3 broken, 11 not in the Cookbook`;
  broken only Graphify, Cloudflare, OpenSEO (owner OAuth, real); could not check 0 (was 16);
  missing 0 (was 5); the "not in the Cookbook" list is the same 11 as before the change.
- Spine `~/.local/share/stack-updates/machine.json` = `{ "machine": "spine" }` written 4 Dec 2026.

## Outstanding
- After merge (this job): spine and laptop (`mk-ThinkPad-E15-Gen-3`, linked T3 environment)
  `claude plugin update cookbook@claude-cookbook`; laptop re-enable `stack-updates-daily.timer`
  (units kept from before the migration), read back with `systemctl --user list-timers`, trial
  shows laptop tools checked. Results go to the evidence folder below.
- Owner sign-in for Graphify, OpenSEO, Cloudflare on spine: done 4 Dec 2026 22:30-22:34 UTC
  (see the earlier job below; corrected in the follow-up PR).
- Cost: two machines now each make the day's one tiny paid Parallel check and up to 10
  plan-token release-note reads (before the migration the laptop alone did).

## Dead ends
None.

## Evidence
`~/.local/share/claude-cookbook/evidence/machine-scoped-stack-checks/2026-12-04/` (spine:
`spine-trial-prerelease-*`; the release check adds the laptop and post-merge runs).

## Earlier job, same day (no repo files changed)
4 Dec 2026, spine tool audit: daily report from 13:51 UTC was stale (most CLIs installed 15:02).
Fixed on spine: openseo@openseo off in user settings (on per project, per seo.md),
~/.local/share/stack-updates/.claude/settings.json enables it for the check, projects.json maps
first-site to TOKYO-BEANS/WeCare-Wix. Owner signed in graphify, plugin:openseo:openseo and
plugin:cloudflare:cloudflare on spine 4 Dec 2026 22:30-22:34 UTC (claude mcp login --no-browser
in a pseudo-terminal; callback through T3 request_secret); all three connected, Graphify
list_repositories real call OK. Evidence: ~/.local/share/claude-cookbook/evidence/spine-tool-gaps/2026-12-04/.
