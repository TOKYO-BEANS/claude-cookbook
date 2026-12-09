# Owner Preferences & Global Defaults: Tier 1 Defaults & Tier 2 Stop Clarifications (9 December 2026)

## Owner decision (9 December 2026)

- **Chat:** `mcp:launch:8ef657ac25db0e2936c321091d52ac0514cca75ab8b7196c6ab928687f369ea2` (`Combine Laptop + Spine Owner Preferences & Approve Global Defaults`)
- **Context:** Unified full-history owner-preferences audit across 648 resolved decision dialogs, 651 direct owner messages, archived sessions, and saved project memories (private local report kept strictly off-repo at `0600`). Tier 3 sacred stops (spending money, real/unrecoverable data deletion, customer-visible live site changes and UX/visual design, access/OAuth/passkeys/sudo/private uploads/messages to others/first publication, real security findings and new advisories, and any check/ruleset/24-hour install age weakening) remain 100% untouched.

### Questions as asked (`ask_question`) and owner's exact selections

1. **Q1 (Tier 1 — zero stop loosening):**
   > "Tier 1 (zero stop loosening): Promote all 7 safe workflow defaults globally (1-sentence plain-English \"why Option 1 wins\" on every dialog; pre-flight check of prompt, live PRs, sibling threads, vault, and declined list; exhaust vault/API/browser/scheduled-watch/linked-laptop routes before manual asks; auto-merge green non-customer-visible PRs and chain next threads; default multi-item pickers to \"Do all N low-risk items\"; show real-data or phone-openable previews before big UI asks; promote cross-repo rules like \"rules can change\", merge origin/main instead of rebasing open PRs, check all repos before deleting keys, kill only own PIDs, and one private declined list)? Why Option 1 wins: it cuts avoidable back-and-forth across Claude, Gemini, and Codex without loosening a single safety stop (Option 2 leaves repeated cross-repo lessons trapped in single-project memories)."
   - **Owner's answer:** `(Recommended) Yes — promote all 7 Tier 1 defaults globally`

2. **Q2 (Tier 2 — Stop #2 clarification):**
   > "Tier 2 — Stop #2 clarification (18/18 Yes historically): Allow safe cleanup of strictly disposable, regenerable scratch folders older than 1 hour in /tmp, ~/.cache/*-tmp, or known test/rehearsal temp prefixes without asking — keeping Stop #2 100% intact for user files, repos, databases, credentials, and real backups, and keeping the rm -rf ban? Why Option 1 wins: it removes a 100%-approved routine chore with zero risk to real data (Option 2 keeps interrupting you for temporary test leftovers)."
   - **Owner's answer:** `(Recommended) Yes — auto-clean strictly disposable temp/test scratch`

3. **Q3 (Tier 2 — Stop #5 clarification):**
   > "Tier 2 — Stop #5 clarification (17/17 Yes historically): In interactive sessions, allow >24-hour minor/patch/0.x tool updates and CI-only Cookbook bumps to install automatically (with a 1-line report after) when vetting finds 0 new advisories, 0 high/critical findings (carrying forward unchanged already-accepted low/medium/unrated advisories on the same tool), and no breaking/permission/hook changes — still stopping on any new advisory, major/breaking bump, or new tool? Why Option 1 wins: it eliminates 100%-approved repeat update dialogs while keeping strict gates on new advisories, breaking changes, and the 24-hour install age rule (Option 2 re-asks the same already-accepted findings on every patch)."
   - **Owner's answer:** `(Recommended) Yes — treat vetted minor/0.x and unchanged-advisory updates as routine`

4. **Q4 (Tier 2 — Stop #7 / Cookbook Ground Rule):**
   > "Tier 2 — Stop #7 / Cookbook Ground Rule (8/8 Yes + 4 Dec approval): Promote your 4 December approval globally so CI edits that strictly add checks/scans, raise flaky timeouts, or tighten gates (zero weakening, zero secret-scope expansion) proceed via normal PR, CI, and AI review without a separate owner stop? Why Option 1 wins: agents can add test coverage and security scans autonomously while still stopping for any weakened gate or secret-scope change (Option 2 pauses even purely additive safety checks)."
   - **Owner's answer:** `(Recommended) Yes — allow strictly CI-tightening PRs without a separate stop`

5. **Q5 (Tier 2 — Stop #6 narrow scope):**
   > "Tier 2 — Stop #6 narrow scope, optional (6/6 Yes historically): Only inside benchmark fixture directories explicitly pre-approved in a repo's CLAUDE.md (intentionally vulnerable security-scanner test suites), skip re-asking for CodeQL exclusion when adding new synthetic vulnerable fixtures — while every real app, library, or script finding still always stops for you? Why Option 1 wins: it stops repeat prompts on intentionally vulnerable test fixtures without touching real security triage (Option 2 keeps manual sign-off on synthetic test data)."
   - **Owner's answer:** `(Recommended) Yes — allow inside explicitly pre-approved benchmark fixture dirs only`

## What changed

- `plugins/cookbook/skills/cookbook/SKILL.md`: updated Ground rules to reflect approved Tier 2 stop clarifications (disposable scratch >1h exemption w/ `rm -rf` ban intact; vetted >24h minor/patch/0.x & CI-only routine updates; strictly CI-tightening PRs excluding Stack Atlas-managed files; narrow CodeQL-exclusion re-ask exemption for pre-approved benchmark fixture dirs).
- `plugins/cookbook/skills/cookbook/recipes/owner-questions.md`: added 1-sentence plain-English "why Option 1 wins" rationale, `"Do all N low-risk items (Recommended)"` Option 1 default, mandatory pre-flight check, exhaust-agent-routes rule, and Gemini/Codex closing checklist.
- `plugins/cookbook/skills/cookbook/recipes/owner-replies.md`: added real-data/phone-openable preview rule for big UI/product approvals + photo quality, SVG, and touch/mouse rules.
- `plugins/cookbook/skills/cookbook/recipes/parallel-chats.md`: added mandatory chain-next-ready-work rule for spawned follow-up and parallel-lane briefs.
- `plugins/cookbook/skills/cookbook/recipes/gemini-teaming.md`: clarified Gemini proactive parallelism via `invoke_subagent`, `run_workflow`, or parallel `t3_thread_launch`/`delegate_task` without waiting for `/swarm`.
- `plugins/cookbook/skills/cookbook/recipes/ci-releases.md`: added merge-`origin/main` (never rebase open PRs) rule, strictly CI-tightening PR exemption (excluding Stack Atlas-managed files), and `schedule_task` fallback when `watch_pull_request` fails.
- `plugins/cookbook/skills/cookbook/recipes/spine-roundtrip.md`: added linked-laptop `ops` delegation from `spine` via `t3_environment_links` / `spine-ssh`.
- `plugins/cookbook/skills/cookbook/recipes/connecting.md`: updated vetting carry-forward rule for unchanged already-accepted low/medium/unrated advisories on vetted >24h minor/patch/0.x updates (still stopping on any new advisory, high/critical finding, major/breaking bump, or new tool).
- `plugins/cookbook/skills/cookbook/recipes/update-check-routine.md` & `plugins/cookbook/skills/stack-updates/SKILL.md`: updated routine update docs & Step 4 guard (`any new or high/critical advisory`).
- `plugins/cookbook/skills/stack-updates/scripts/lib/apply.mjs` & `scripts/stack-updates-apply.test.mjs`: removed `0.y.z` shift-up in `levelOf` so `0.y.z -> 0.(y+k).*` is `"minor"` (routine only with clean full notes) and `0.y.z -> 0.y.(z+k)` is `"patch"`, while `0.x.y -> 1.0.0` remains `"major"` (always asks).
- `plugins/cookbook/skills/cookbook/recipes/codeql.md`: added narrow Stop #6 scope exception for synthetic vulnerable fixtures inside benchmark dirs explicitly pre-approved in a repo's `CLAUDE.md`.
- `plugins/cookbook/compression-manifest.json`: refreshed manifest after independent Spec v2 semantic audit and fixes.

## Verification

- `node scripts/check.mjs --room`: passed (`SKILL.md` 13,928/14,000 B; `recipes/gemini-teaming.md` 8,382/8,500 B).
- `node scripts/agents.mjs`: passed.
- `node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json --strict`: passed (`hard_errors=0`, `drift_or_new=0`, `needs_audit=0`, `bloat_warnings=0`).
- `node --test scripts/stack-updates-apply.test.mjs`: passed (`12/12`).
- Independent Spec v2 semantic audit + public-repo hygiene review (non-author Gemini 4 Neon High `research` subagent): all HIGH/MEDIUM findings caught and fixed before manifest refresh; zero private project/client names or transcripts in diff.
- Depot sandbox full `npm test` (`sandbox-run.mjs`), GitHub Actions CI (`test`, `codeql`, `semgrep`), and PR AI review (or non-author Gemini 4 Neon High fallback review if Claude weekly budget is spent): pending on this PR.

## Evidence

- Companion global `CLAUDE.md` PR: `TOKYO-BEANS/machine-setup#81`.
- Post-merge release verification log (written after merge): `~/.local/share/claude-cookbook/evidence/2026-12-09-owner-preferences-global-defaults/release-<sha>.log`.

## Outstanding

- Companion global `CLAUDE.md` PR in `TOKYO-BEANS/machine-setup` + live `~/.claude/CLAUDE.md` sync on `spine` and laptop (with `agent-changes` before/after backups).
- Sync installed Cookbook plugin on `spine` & laptop post-merge.

## Dead ends

- None.
