# Options weighed: a frontend design skill on top of Claude Design

Tried 25 November 2026: Google `gemini-frontend-design` (demolab, 10 November 2026) & Anthropic `frontend-design` (Anthropic plugin dir) vs Opus 5.5 w/ no design skill. **Neither is used.** No-skill arm scored best; Gemini's skill made pages worse. Anthropic's skill was added 26 November 2026 on misreading owner's picks & removed same day on owner's word.

| Arm | Overall | Brief | Distinct | Craft | Phone | First | Last |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No skill | 7.8 | 8.8 | 7.3 | 7.9 | 7.7 | 8 | 0 |
| `frontend-design` (Anthropic) | 7.4 | 8.7 | 8.3 | 7.3 | 6.7 | 4 | 3 |
| `gemini-frontend-design` (Google) | 6.0 | 7.5 | 6.9 | 6.0 | 6.1 | 0 | 9 |

Mean /10 over 12 blind judgements; First/Last = judgement counts. Build cost within 12% (~25,000-29,000 output tokens, 3.5-4 min/page).

- **Gemini's skill:** Rules showed in pages (no small label above headings, no stat row under hero, 1 oversized centred headline); on Opus, cost > gain. Judge faults: phone sideways scroll or clipped prices/day pickers; conference programme all display type pushing tickets below 7,000 px; sections under strong hero turn plain. Written for Gemini; on Claude, last in 9/12, never 1st.
- **Anthropic's skill:** Most distinctive (8.3 vs 7.3), but weaker craft/phone layouts & 3 owner questions/run vs 1.3 -> narrow loss, not gain.
- **Judge:** Stills only, capped at 7,000 px (motion & page ends unseen). Scores are a measurement, NOT choice of look (chosen by person seeing pages).
- **Owner's picks:** 26 November, owner scrolled 18 pages blind, picked 1/brief (key mapped all 3 to `frontend-design`). Answered 1 question only: better than Gemini skill? NOT general liking, NOT ranking over no skill, NOT yes to adopt. Cookbook misread as adoption (#256). First real job built w/ skill was "a complete disaster"; owner ordered removal ("the 3 I picked out yesterday was just a do you like this better over the Gemini skill, not adopt it").
- **What stays:** Claude Design for look ([visual-design](../recipes/visual-design.md)), then Opus builds w/ no design skill. Plain post-build checks kept: 390 px phone capture w/ sideways-scroll test & full-page capture (not only 1st screen).
- **Lesson:** "Which do you like better" answers only that comparison, nothing more. Adding a tool is a separate owner question ([connecting](../recipes/connecting.md)).

**Method:** 3 briefs (bicycle repair workshop, on-call dashboard for team of 12, 2-day conference) × 2/arm = 18 fresh `claude -p` runs (plan token, Opus 5.5 medium effort, empty cfg + arm's skill loaded by name at start, no network). Captured at 1440 & 390 px via scrolled real window + stitch (why: page-tall window breaks sticky sections — 1st judge saw empty page; those captures/verdicts discarded). Judge: Opus 5.5 (plan token, Read only) scored each brief/rep's 3 pages (X/Y/Z) twice w/ reordered arms (same 1st in both orders in 4/6 groups). 7,000 px cap cut conference ticket sections in all 3 arms -> conference scores weigh slightly less.

**Evidence:** `~/.local/share/claude-cookbook/evidence/2026-11-25-design-skill-trial/`: `summary.json`, `runs/` (pages, streams), `shots/`, `judge/` (verdicts, reasons), `harness/`, `versions.txt` (skill commits), `owner-gallery/` (blind pages, key, full phone captures).
