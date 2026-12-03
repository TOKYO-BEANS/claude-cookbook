# Daily update check: routine updates and the catalog

- **Routine updates:** installed w/o asking (owner, 14 November 2026). Every other update NEEDS owner's yes, one tool at a time.
  - **Fixed rules** (`scripts/lib/apply.mjs`):
    - Type: plugin, pinned copy, or listed pinned binary. Skill copy & local port ALWAYS need owner's yes.
    - Readable version step w/ no major version bump. `0.y.z` version read one step up.
    - Notes read in full w/ no warning word (break, deprecate, remove, dropped support, "no longer", incompatible, migration). W/ no notes: patch release only.
    - Seen 3 days, no failed attempt at that version, max 5/day. Anything unreadable counts against the update.
  - **Install & verify:** interactive session installs routine updates by each tool's recipe AFTER giving owner the report, then runs `updates.mjs verify <part>`. Script refuses any part it did not list & counts install ONLY when its own disk read shows exact listed version AND service check passes. Owner-approved update: verify w/ `--owner-yes <version>` (version owner agreed to).
  - **Boundaries:** 07:00 task & unattended sessions install nothing. A release note NEVER decides an update. Skill has the steps.
- **Catalog side:**
  - Each tool's `parts` define `installed` (how installed version is read) & `feed` (where releases appear).
  - npm feed carries no release notes -> read from part's `notes` (GitHub repo whose releases carry its versions), else tool's `repository`. W/ neither -> `"No release notes found."`.
  - Commands live ONLY in fixed tables of `skills/stack-updates/scripts/lib/tables.mjs`. A `changelog` page's host MUST be on the allow list there.
  - A `changelog` feed follows ONLY a hosted (or not installed) part, because a page hash cannot say an installed version is behind.
  - Uncatalogued PC items show under `"Not in the Cookbook"` until added to catalog or `ignored`. Scan reads Claude Code plugins, marketplaces & skills, `~/.local/bin`, pinned dirs in `~/.local/share`, & MCP server list. Scan NEVER reads apt or snap packages (apps installed that way need no `ignored` entry). Laptop apps & apt sources live in `machine-setup` repo.
- **Proven:**
  - 13 & 14 November 2026 (trial state): 79 parts in ~45 s, 48 readable versions, 0 unreadable, 15 already behind; 1 real read (GitHub CLI 2.104.0: 3,488 in / 238 out tokens, no tools, on plan).
  - 19 November 2026 (probe unit): systemd user unit on this PC sees Node, signed-in `gh`, `claude`, OS key store, & no API key in env.
