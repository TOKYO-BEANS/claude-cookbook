# Learning loop

Every session is kept, reviewed weekly, and recurring mistakes become laws. Owner (21 Nov 2026) leaned to full loop; no own model trained for now.

- **Keep:**
  - Claude Code keeps transcripts 10y (`cleanupPeriodDays: 3650` in `~/.claude/settings.json`; default deletes after 30d).
  - `agent-log` user timer (03:30) runs `scripts/agent-log/archive.mjs` via `~/.local/bin/agent-log-nightly.mjs`: copies new/grown Claude Code, Codex, & Antigravity/Gemini (`~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain/*/.system_generated/logs/transcript.jsonl` only; NEVER auth/OAuth/cred files) transcripts to `~/.local/share/agent-log/` (dir `0700`, files `0600`, zstd, ~1/10 size), masks every cred shape (`agentshield/sanitize.mjs`), drops images & thinking signatures, keeps ids. `last-run.json` records last night's outcome.
  - Archive stays on laptop's encrypted disk: NEVER in a repo, NEVER uploaded. Backup copy goes ONLY to an encrypted drive.
- **Read:** T3 task "Weekly lessons" (Mon 09:00, Cookbook project) runs `scripts/agent-log/digest.mjs --days 7`. Digest in `digests/` (80 KB/part; long week continues in `<date>-2.md`+; review reads every part) lists tool errors recurring in >1 session, assistant reply-length summary & longest outliers (`>= 1,500` chars; [owner-replies.md](owner-replies.md)), & what owner typed, by session (Claude Code & Antigravity/Gemini archives). Reads archive ONLY, NEVER `~/.claude` or `~/.t3`.
- **Lesson:** mistake in >=3 sessions, owner correction, same failure 2x in 1 job, or hook repeatedly denying same call (why: agent learned rule too late).
- **Session env audit** (23 Nov 2026, from measured [comparison](../options/skills-compared.md)) — propose fixes for each observed:
  - steering-file instruction never needed or followed;
  - existing check nothing runs, or mistake a mechanical check would catch;
  - info agent searched long for or couldn't see;
  - tool call reading far more than it used;
  - recurring walls of text in assistant replies (`>= 1,500` chars spotlight in digest — review signal, NOT a cap; never enforce a char/line limit; check whether verbose templates, scheduled prompts, or inline dumps caused unnecessary fatigue; [owner-replies.md](owner-replies.md)).
- **Promote** via normal PR to strongest fitting form:
  1. check, test, or hook stopping it, or hook msg naming exact next step;
  2. line read before acting: tool recipe, skill, or project `CLAUDE.md`;
  3. memory line, ONLY for an owner preference.
  - NEVER loosen a check to make a repeat go away.
  - Ask owner first for any law changing how owner works.
  - Bash mistake visible in cmd text -> shell guard (`hooks/shell-guard-lib.mjs`, run by Bash hook), denying w/ exact next step. Since 23 Nov 2026 stops `pkill -f` patterns matching their own shell & `rm -rf`.
  - Denial's next step also goes in `additionalContext` (30 Nov 2026), because when 2 hooks deny 1 call Claude Code shows 1 reason only, but passes every hook's added context on.
- **Laws ledger:** `~/.local/share/agent-log/laws.md` (per law: date, rule, where it lives & is enforced, backing session ids w/ no text). Review reads it first & counts already-listed lessons as "law not working" instead of a new law.
- **Outputs:** write `reviews/<date>.md`, open <=1 PR/repo, end w/ 1 line to owner (laws added & remaining repeats).
- **Direct-edit backups:** when editing `laws.md` or a memory note, save before/after copies under `~/.local/share/claude-cookbook/agent-changes/<date>/weekly-lessons-<time>/` at file's full path; closing line names each file & copy (summary, changes, undo of [agent-changes](agent-changes.md)).
- **Concise memory:** write new memory notes & `MEMORY.md` entries directly in concise telegraphic English (keep dates, paths, commands, decisions, and rationales verbatim; [context-compression.md](context-compression.md)).
- **Public Cookbook:** because Cookbook is public, PR names rule & count ONLY — NEVER a project, client, or transcript text.
