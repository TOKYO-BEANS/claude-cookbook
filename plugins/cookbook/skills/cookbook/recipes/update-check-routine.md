# Daily update check: routine updates and the catalog

- **Routine updates:** installed w/o asking (owner, 14 November 2026; expanded 9 December 2026 for vetted >24h minor/patch/0.x & CI-only Cookbook bumps w/ 0 new advisories). Every other update NEEDS owner's yes, one tool at a time.
  - **Fixed rules** (`scripts/lib/apply.mjs`):
    - Type: plugin, pinned copy, or listed pinned binary. Skill copy & local port ALWAYS need owner's yes.
    - Readable version step w/ no major version bump (first number unchanged; `0.y.z` -> `0.(y+k).*` = minor needing clean full notes, `0.y.z` -> `0.y.(z+k)` = patch, `0.x.y` -> `1.0.0` = major -> ask).
    - Notes read in full w/ no warning word (break, deprecate, remove, dropped support, "no longer", incompatible, migration). W/ no notes: patch release only.
    - Seen 3 days, no failed attempt at that version, max 5/day. Anything unreadable counts against the update.
    - Vetting carry-forward (owner 9 December 2026): unchanged already-accepted low/medium/unrated advisories on same tool carry forward across >24h minor/patch/0.x updates when vetting finds **0 new advisories**, **0 high/critical findings**, & no breaking/hook/permission changes (still STOP on any new advisory, major/breaking bump, or new tool).
  - **Install & verify:** ONLY interactive sessions (after giving owner the report) AND the deduplicated morning T3 thread auto-dispatched by `daily.mjs` (owner, 16 December 2026: Opus high or Gemini 4 Neon High failover; NEVER Codex) may install `apply.routine` updates by each tool's recipe, then run `updates.mjs verify <part>`. Script refuses any part it did not list & counts install ONLY when its own disk read shows exact listed version AND service check passes. Owner-approved update: verify w/ `--owner-yes <version>` (version owner agreed to).
  - **Boundaries:** `updates.mjs` & other unattended sessions install nothing; non-routine updates, new advisories, high/critical findings, major/breaking bumps, & new tools ALWAYS stop & ask owner via `ask_question`. A release note NEVER decides an update. Skill has the steps.
- **Catalog side:**
  - Each tool's `parts` define `installed` (how installed version is read) & `feed` (where releases appear).
  - npm feed carries no release notes -> read from part's `notes` (GitHub repo whose releases carry its versions), else tool's `repository`. W/ neither -> `"No release notes found."`.
  - Commands live ONLY in fixed tables of `skills/stack-updates/scripts/lib/tables.mjs`. A `changelog` page's host MUST be on the allow list there.
  - A `changelog` feed follows ONLY a hosted (or not installed) part, because a page hash cannot say an installed version is behind.
  - Uncatalogued PC items show under `"Not in the Cookbook"` until added to catalog or `ignored`. Scan reads Claude Code plugins, marketplaces & skills, `~/.local/bin`, pinned dirs in `~/.local/share`, & MCP server list. Scan NEVER reads apt or snap packages (apps installed that way need no `ignored` entry). Laptop apps & apt sources live in `machine-setup` repo.
- **Proven:**
  - 13 & 14 November 2026 (trial state): 79 parts in ~45 s, 48 readable versions, 0 unreadable, 15 already behind; 1 real read (GitHub CLI 2.104.0: 3,488 in / 238 out tokens, no tools, on plan).
  - 19 November 2026 (probe unit): systemd user unit on this PC sees Node, signed-in `gh`, `claude`, OS key store, & no API key in env.
