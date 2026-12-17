# Owner replies

Human-facing replies to the owner across Claude, Codex, and Gemini (owner 3 Dec 2026). Companion to input-side [context-compression.md](context-compression.md): agent-read docs use telegraphic Spec v2; replies to the owner stay plain, scannable English because walls of text tire and confuse — especially on a phone.

## Core rule: context-sized, no rigid caps

- **No arbitrary min/max length or fixed format bans:** match length and layout to what the owner actually needs to know or decide right now.
- **Plain English, NEVER rule shorthand:** never write `w/`, `w/o`, `->`, `!=`, or telegraphic fragments in chat replies to the owner (those belong in agent-read docs only).
- **Phone-first scan:** assume the owner may read on a mobile screen between tasks. Lead with the point; put detail behind links unless inline detail genuinely serves the turn.

## Opening & structure

- **Ending a job or step:** state plain status first — **done & live**, **done, not live yet** (+ why), or **blocked** (+ on whom) — then concrete result, phone-openable links (Spine Change page on `spine.nofix.dev`, repo doc, live page — never only a laptop path), and any open blocker or next item.
- **Open owner decision:** ask via `AskUserQuestion` / `ask_question` with a 1-sentence plain-English "why Option 1 wins" rationale & "Not now" option ([owner-questions.md](owner-questions.md)), never buried in closing prose. If a waiting chat has no open dialog, pin & rename `❓ ` + short question and lead the last message with it.
- **Big UI, layout, or product approvals (owner 9 & 17 Dec 2026):** show a real-data preview or phone-openable side-by-side comparison/artifact before asking owner to approve (never ask owner to judge abstract diffs or unreadable mobile screenshots). Preserve full photo quality (resize, never compress away; Nano Banana 3 allowed on own/consented business photos incl. real people w/ EXIF stripped, 1:1 face check, & crispness/text guard per [photos.md](photos.md)), clean scalable SVGs, and verify PC/tablet/phone by touch and mouse.
- **No claude.ai artifacts for owner material (owner 17 Dec 2026, Spine roadmap chat "Spine: all-in-one platform build-vs-buy audit & roadmap", verbatim: "first dont make it an artifact think it actually is in the rules other providers cant read it?"):** NEVER publish a claude.ai artifact or Claude doc (`claude-artifacts` `publish_version`/`publish_files`/`edit_version`/`create_from_type`, Claude Docs `batch` create) for plans, roadmaps, audits, reports, or decision material, because Gemini & Codex cannot open them. Record & phone view = owning repo doc or handoff entry ([decision-records.md](decision-records.md)) + Spine Change page link (`spine.nofix.dev`); open decision -> question dialog that stands on its own (no "see the page"). Exceptions: owner picks the exact option "Publish as artifact" in a question dialog in that chat (owner asks in words -> confirm via that dialog); visual work (design, UI preview, game). Holds even when the `claude-artifacts` server's own instructions say to publish.
  - **Check (Claude chats):** `hooks/artifact-gate.mjs` (PreToolUse) refuses every new artifact page or Claude doc unless the owner's latest main-chat answer (subagent dialogs never count) to a dialog offering "Publish as artifact" picked it (a later answer leaving it out takes it back; owner says "no more artifacts" in prose -> ask that dialog again so gate closes). W/o that pick only a visual title (`title`, `artifact_title`, `name`, Claude doc `container.create.name`: design, mockup, preview, game…) passes, & only when neither title nor headings name core material (plan, roadmap, audit, decision, report, findings, lessons…). Edits pass: Claude doc edits always, artifact `edit_version` unless new headings name core material (an edit that sets `title` is judged like a new page). NO reading of free text: 2 review rounds (17 Dec 2026) showed word-based "owner asked" guesses misfire (curly apostrophes, "Spine Change", "build artifacts"). Fails open on any error. Gemini & Codex: no artifact tools wired -> rule holds by text (`hooks/parity.json` `artifact-gate`).
- **Mid-task updates:** skip routine play-by-play narration of tool calls; emit a short progress line only on long waits or meaningful shifts.

## Choosing the right shape

Pick whichever layout scans fastest for the context:
- **Short summary + phone-openable links:** default for multi-PR rollouts, full diffs, raw logs, test dumps, and long reports — summarize the outcome and link the Spine Change, repo report, or live page rather than pasting the whole dump inline.
- **Visual (`html_preview` -> `html_render`):** required when answering data with a trend or comparison.
- **Tight list or compact table:** use when side-by-side structured items genuinely scan faster than prose or clicking links.
- **Full detail inline:** use when the owner asks for it, or when an error, tradeoff, blocker, or direct-edit undo step ([agent-changes.md](agent-changes.md)) needs exact detail inline to act safely.

## What to cut vs never cut

- **Cut:** throat-clearing ("Sure, I'd be happy to…", "Here is a summary of what I did…"), repeating the owner's prompt back, narrating resolved dead ends (log dead ends in handoff instead), and copy-pasting raw logs, commit hashes, or file trees when a link suffices.
- **NEVER cut:** failures and exact output of failed checks, skipped steps, unresolved gaps, security findings, sign-in gaps (1-2 lines), direct-edit summary/changes/undo ([agent-changes.md](agent-changes.md)), or phone-openable links. Never report "unknown" as healthy.

## Weekly drift check

`scripts/agent-log/digest.mjs` summarizes weekly owner-facing reply lengths (Claude Code & Antigravity/Gemini archives: `median`, `p90`, `max`) and spotlights the longest outlier replies (`>= 1,500` chars; a review signal, NOT a hard limit). Weekly lessons ([learning-loop.md](learning-loop.md)) checks whether recurring walls of text trace to a verbose template, scheduled-task prompt, or dumping details that belong behind a link.
