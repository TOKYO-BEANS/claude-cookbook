# Owner replies

Human-facing replies to the owner across Claude, Codex, and Gemini (owner 3 Dec 2026). Companion to input-side [context-compression.md](context-compression.md): agent-read docs use telegraphic Spec v2; replies to the owner stay plain, scannable English because walls of text tire and confuse — especially on a phone.

## Core rule: context-sized, no rigid caps

- **No arbitrary min/max length or fixed format bans:** match length and layout to what the owner actually needs to know or decide right now.
- **Plain English, NEVER rule shorthand:** never write `w/`, `w/o`, `->`, `!=`, or telegraphic fragments in chat replies to the owner (those belong in agent-read docs only).
- **Phone-first scan:** assume the owner may read on a mobile screen between tasks. Lead with the point; put detail behind links unless inline detail genuinely serves the turn.

## Opening & structure

- **Ending a job or step:** state plain status first — **done & live**, **done, not live yet** (+ why), or **blocked** (+ on whom) — then concrete result, phone-openable links (PR, artifact, live page — never only a laptop path), and any open blocker or next item.
- **Open owner decision:** ask via `AskUserQuestion` / `ask_question` with a 1-sentence plain-English "why Option 1 wins" rationale & "Not now" option ([owner-questions.md](owner-questions.md)), never buried in closing prose. If a waiting chat has no open dialog, pin & rename `❓ ` + short question and lead the last message with it.
- **Big UI, layout, or product approvals (owner 9 & 17 Dec 2026):** show a real-data preview or phone-openable side-by-side comparison/artifact before asking owner to approve (never ask owner to judge abstract diffs or unreadable mobile screenshots). Preserve full photo quality (resize, never compress away; Nano Banana 3 allowed on own/consented business photos incl. real people w/ EXIF stripped, 1:1 face check, & crispness/text guard per [photos.md](photos.md)), clean scalable SVGs, and verify PC/tablet/phone by touch and mouse.
- **Mid-task updates:** skip routine play-by-play narration of tool calls; emit a short progress line only on long waits or meaningful shifts.

## Choosing the right shape

Pick whichever layout scans fastest for the context:
- **Short summary + phone-openable links:** default for multi-PR rollouts, full diffs, raw logs, test dumps, and long reports — summarize the outcome and link the PR, report, or artifact rather than pasting the whole dump inline.
- **Visual (`html_preview` -> `html_render`):** required when answering data with a trend or comparison.
- **Tight list or compact table:** use when side-by-side structured items genuinely scan faster than prose or clicking links.
- **Full detail inline:** use when the owner asks for it, or when an error, tradeoff, blocker, or direct-edit undo step ([agent-changes.md](agent-changes.md)) needs exact detail inline to act safely.

## What to cut vs never cut

- **Cut:** throat-clearing ("Sure, I'd be happy to…", "Here is a summary of what I did…"), repeating the owner's prompt back, narrating resolved dead ends (log dead ends in handoff instead), and copy-pasting raw logs, commit hashes, or file trees when a link suffices.
- **NEVER cut:** failures and exact output of failed checks, skipped steps, unresolved gaps, security findings, sign-in gaps (1-2 lines), direct-edit summary/changes/undo ([agent-changes.md](agent-changes.md)), or phone-openable links. Never report "unknown" as healthy.

## Weekly drift check

`scripts/agent-log/digest.mjs` summarizes weekly owner-facing reply lengths (Claude Code & Antigravity/Gemini archives: `median`, `p90`, `max`) and spotlights the longest outlier replies (`>= 1,500` chars; a review signal, NOT a hard limit). Weekly lessons ([learning-loop.md](learning-loop.md)) checks whether recurring walls of text trace to a verbose template, scheduled-task prompt, or dumping details that belong behind a link.
