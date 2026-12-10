# Learning loop

Every session is kept, reviewed weekly, and recurring mistakes & owner directives become permanent shared laws across ALL teammates (Claude Code, Gemini (Antigravity), & Codex). Owner (21 Nov 2026) leaned to full loop; unified never-repeat-yourself rule approved 9 Dec 2026; no own model trained for now.

- **Keep:**
  - Claude Code keeps transcripts 10y (`cleanupPeriodDays: 3650` in `~/.claude/settings.json`; default deletes after 30d).
  - `agent-log` user timer (03:30) runs `~/.local/bin/agent-log-nightly.mjs`, which reads `~/.claude/plugins/installed_plugins.json` (`cookbook@claude-cookbook`, user scope; refuses paths outside `~/.claude/plugins`) and imports that installed plugin's `scripts/agent-log/archive.mjs`: copies new/grown Claude Code, Codex, & Antigravity/Gemini (`~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain/*/.system_generated/logs/transcript.jsonl` only; NEVER auth/OAuth/cred files) transcripts to `~/.local/share/agent-log/` (dir `0700`, files `0600`, zstd, ~1/10 size), masks every cred shape (`agentshield/sanitize.mjs`), drops images & thinking signatures, keeps ids. `last-run.json` records last night's outcome.
  - **Nightly sync (`spine` & laptop):** updating the installed Cookbook plugin (`claude plugin marketplace update claude-cookbook && claude plugin update cookbook@claude-cookbook`) automatically syncs `~/.local/bin/agent-log-nightly.mjs` w/ the updated `archive.mjs` (copy `agent-log-nightly.mjs` to `~/.local/bin/` only when the launcher itself changes).
  - Archive stays on the encrypted disk: NEVER in a repo, NEVER uploaded. Backup copy goes ONLY to an encrypted drive.
- **Read:** T3 task "Weekly lessons" (Mon 09:00, Cookbook project) runs `scripts/agent-log/digest.mjs --days 7`. Digest in `digests/` (80 KB/part; long week continues in `<date>-2.md`+; review reads every part) unifies **Claude Code, Gemini (Antigravity), & Codex** sessions together, tags each session's provider (`claude` / `antigravity` / `codex`), and lists: tool errors recurring in >1 session, assistant reply-length summary & longest outliers (`>= 1,500` chars; [owner-replies.md](owner-replies.md)), owner standing directives (`"make sure"`, `"always"`, `"remember"`, `"never"`, `"from now on"`, `"don't repeat"`), & what owner typed, by session (excluding harness & `[T3 Code:` inter-agent/watch notices). Reads archive ONLY, NEVER `~/.claude`, `~/.t3`, or `~/.codex`.
- **Never repeat yourself (immediate promotion — binds Claude Code, Gemini (Antigravity), & Codex equally):**
  - Whenever owner gives a standing preference, correction, or `"make sure"` / `"always"` / `"remember"` / `"never"` / `"from now on"` / `"don't repeat"` directive in *any* chat, NEVER leave it as a one-time chat note. Promote it **in that same job** (or open a clean follow-up PR in the owning repo immediately; global `~/.claude/CLAUDE.md` edits require owner approval + `agent-changes` backup) to the strongest shared layer enforcing it across **all** teammates:
    1. **Shared mechanical check** (script, test, CI gate, or hook stopping it / hook msg naming exact next step; compile recurring bugs & misses into `fast-check` property tests or offline replay evals per [ambitious-execution](ambitious-execution.md)) — catches Claude, Gemini, & Codex equally where repo/CI-based.
    2. **Shared instruction file** (`~/.claude/CLAUDE.md` — which `~/.codex/AGENTS.md` & `~/.gemini/config/GEMINI.md` read first — repo `CLAUDE.md` / `AGENTS.md` / `GEMINI.md`, tool recipe, or skill) + matching Claude hook when helpful — keeps Gemini, Codex, & Claude in sync (why: Claude hooks & auto-memory do not run in Gemini or Codex).
    3. **Owning repo handoff** (+ optional Claude memory mirror, NEVER memory alone — 8 Dec 2026 shared-record rule) ONLY for one-off project state or preference.
- **Lesson (weekly catch-net):** mistake in >=3 sessions, owner correction or unpromoted standing directive, same failure 2x in 1 job, or hook repeatedly denying same call (why: agent learned rule too late).
- **Session env audit** (23 Nov 2026, from measured [comparison](../options/skills-compared.md)) — propose fixes for each observed:
  - steering-file instruction never needed or followed;
  - existing check nothing runs, or mistake a mechanical check would catch;
  - info agent searched long for or couldn't see;
  - tool call reading far more than it used;
  - recurring walls of text in assistant replies (`>= 1,500` chars spotlight in digest — review signal, NOT a cap; never enforce a char/line limit; check whether verbose templates, scheduled prompts, or inline dumps caused unnecessary fatigue; [owner-replies.md](owner-replies.md)).
- **Promote** via normal PR (or owner-approved direct edit w/ backup for local `~/.claude/CLAUDE.md`) following the 3-tier shared hierarchy above:
  - NEVER loosen a check to make a repeat go away.
  - Ask owner first for any law changing how owner works (incl. global `~/.claude/CLAUDE.md` edits).
  - Bash mistake visible in cmd text -> shell guard (`hooks/shell-guard-lib.mjs`, run by Bash hook), denying w/ exact next step. Since 23 Nov 2026 stops `pkill -f` patterns matching their own shell & `rm -rf`.
  - Denial's next step also goes in `additionalContext` (30 Nov 2026), because when 2 hooks deny 1 call Claude Code shows 1 reason only, but passes every hook's added context on.
- **Laws ledger:** `~/.local/share/agent-log/laws.md` (per law: date, rule, where it lives & is enforced, backing session ids w/ no text). Review reads it first & counts already-listed lessons as "law not working" instead of a new law.
- **Outputs:** write `reviews/<date>.md`, open <=1 PR/repo, end w/ 1 line to owner (laws added & remaining repeats).
- **Direct-edit backups:** when editing `laws.md`, global `~/.claude/CLAUDE.md`, or a memory note, save before/after copies under `~/.local/share/claude-cookbook/agent-changes/<date>/weekly-lessons-<time>/` at file's full path; closing line names each file & copy (summary, changes, undo of [agent-changes](agent-changes.md)).
- **Concise memory:** write new memory notes & `MEMORY.md` entries directly in concise telegraphic English (keep dates, paths, commands, decisions, and rationales verbatim; [context-compression.md](context-compression.md)).
- **Public Cookbook:** because Cookbook is public, PR names rule & count ONLY — NEVER a project, client, or transcript text.
