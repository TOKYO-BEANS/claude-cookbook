# Provider parity: a rule holds for all 3

Owner's rules bind Claude Code, Codex, & Gemini (Antigravity) by default; owner NEVER has to say "all three". Why (owner, 17 Dec 2026, after asking for the [freshness](freshness.md) gate): "remember this is also for Claude code, Codex and gemini, also if that was not understood then that also need a long term fix". Cause: a Claude Code hook runs in Claude Code only, so a rule built as one silently skips the other 2.

- **Manifest:** `plugins/cookbook/hooks/parity.json`. Every file in `plugins/cookbook/hooks/` (except `hooks.json`, `parity.json`) belongs to exactly 1 rule; each rule has `claude`, `codex`, `gemini` entries w/ `level` + `how`:
  - `hook`: provider's own hook stops or tells it.
  - `check`: script, test, or Spine gate that runs whichever provider did the work.
  - `instruction`: written rule only = **gap**; needs `gap` (what would close it, >=20 chars).
  - `absent`: nothing = **gap**; needs `gap`.
- **Check (`npm test`, `scripts/hook-parity.test.mjs`) fails when:**
  - a hook file or a `hooks.json` command is in no rule (new hook w/o 3 entries). Fail closed: a command is exactly `node|bash "${CLAUDE_PLUGIN_ROOT}/<script in a rule's files>"` + plain args (or the plugin's own folder); anything else fails (2nd cmd after `&&` `;` `|`, other program w/ the script as its arg, inline code, `..`; why: the rest would run under no rule & no `sha256`);
  - a rule lacks a provider entry, `level`, or `how`;
  - a rule's files changed since `sha256` was stamped (changed hook: look at all 3 entries again — does the change reach Codex & Gemini? — then `node scripts/hook-parity.mjs --update`);
  - gap count != `maxGaps` (`--update` also rewrites `maxGaps` to current count: new gap = raised in same Change, where a reviewer sees the diff; closed gap = lowered, so it stays closed);
  - a rule lacks `rule` text, lists a missing file, or an id appears 2x.
- **Gap is NEVER a silent pass:** `node scripts/hook-parity.mjs` lists every gap. Only owner turns a gap into an accepted state: `ownerApproved` = day + owner's words (e.g. `2 December 2026: "..."`; must start w/ that date pattern, then the words); NEVER written by an agent on its own judgement (why: it removes the gap from the count).
- **Building or changing a gate:** find each provider's strongest mechanism 1st:
  - Claude Code: plugin `hooks/hooks.json`.
  - Codex: `~/.codex/hooks.json` (`PreToolUse` on `Bash`/`apply_patch`, `UserPromptSubmit`, `SessionStart`, `Stop`; trust 1x via `/hooks`).
  - Gemini: `~/.gemini/config/hooks.json` (`PreToolUse` on `write_file`/`edit_file`/`run_command`, `SessionStart`, `Stop`; denial = exit 0 + `{"decision":"deny"}`).
  - Any provider: Spine gate, CI test, or a script the start check names.
  - Write decision code 1x, provider shape in a thin adapter (pattern: `hooks/freshness-gate-lib.mjs` `normalize` / `render`); install via `freshness-setup.mjs install`.
  - Prove each provider w/ a real session, not only a unit test; no blocking mechanism -> strongest available + gap listed in handoff w/ clearing condition.
- **Current state:** 1 rule on Claude Code's & Gemini's own hooks ([freshness](freshness.md)); Codex wired for it but a counted gap until owner trusted the hook on each PC & 1 real Codex session showed the refusal (why: a hook nobody saw run is NEVER recorded as enforced); other hooks are Claude-only w/ Codex & Gemini on written rules or nothing (`absent`: `laptop-load`, `stack-updates-notice`): listed as gaps in `parity.json`, cleared by porting each through the same adapter pattern.
