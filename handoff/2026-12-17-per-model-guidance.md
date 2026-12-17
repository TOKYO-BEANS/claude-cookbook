# 17 December 2026: Per-model guidance: vision board, steering cards, index and eval funnel

Job: Inbox ask of 17 December 2026 ("how can possibly '1' rule … be fitted perfectly to a single model if all models are not the same?"; "so perhaps create a vison-borad for you not me, so you dont drift … Then start building and testing this and when you think you are done make it 100x better."). Lead chat: "Cookbook: per-model guidance profiles, index & eval funnel" (Opus 5.5 high). This entry covers Change 1 of the job (the standalone system); delivery through the freshness gate and the lesson promotion follow as their own Changes.

## Owner decisions

- 17 December 2026, Inbox chat 645fbe7b-b63a-408a-9653-a681c76a04a5 ("Per-model guidance across providers"). Question as asked: keep Opus 5.5 high leading the build and bring in Gemini 4 Neon high as a dedicated co-architect and 100x reviewer (Option 1, recommended), or switch the lead thread directly to Gemini 4 Neon high (Option 2)? The owner first wrote "but i personally think Neon would do a much better job? what do you truely think?", then answered "option 1.". Result: Opus leads; Neon reviews at three checkpoints (architecture pressure-test, Gemini card and delivery ergonomics, the 100x pass).
- 17 December 2026, same chat. The owner wrote "Also i think this was a really good lesson?" and "so did you record or update something or take it in? or put it into the RSI loop so we also do this in the future if it all ready paid off?". Result: the cross-provider co-architecture lesson is promoted in its own small Change (gemini-teaming, intake, learning-loop), not in this one.

## What changed

- `docs/vision-board-model-guidance.md`: agent-only anchor (north star, 3 layers and their boundaries, 10 invariants, metrics, anti-drift checklist). Never an owner page.
- Layer 1 index `plugins/cookbook/skills/cookbook/guidance/laws.json`: 20 laws by pointer (title, path, verbatim anchor). Codex `AGENTS.md` and Gemini `GEMINI.md` were found to point to the one global `CLAUDE.md` already, so the law was single-source before this job.
- Layer 2 `guidance/profiles/`: `claude-opus-high`, `claude-fable-high`, `gemini-neon-high`, `gpt-astra-high-xhigh`, `gpt-astra-persistent`; 27 rules from the providers' official guides (read as untrusted data) and our own failure shapes; law emphasis only through `reinforce`.
- `scripts/guidance-lib.mjs`: tighten-only lint (relax words, law nouns, commands, paths, digits, absolutes, caps, non-ASCII, spaced letters, after NFKC and zero-width folding), set lint (one default per provider, no overlap), identity from T3 Code's thread record or the hook input, selection, rendering, re-injection key, `sessionCard` for the hook.
- `scripts/guidance.mjs`: `card`, `find`, `index`, `check`, `doctor` (home-folder anchors and live T3 coverage), `radar`; the index is compiled live (62 recipes, 20 laws, 5 profiles), never stored: a stored copy failed the first merge (a sibling's new recipe made it stale), and would have failed every other chat's recipe edit the same way.
- `scripts/guidance-eval.mjs` and `guidance/evals/cases.json` (24 sanitized cases, counts only), `rejected.json`: A/B runner for Claude (plan token, refused unless `apiKeySource` is `none`), Gemini (tool-less agent) and Codex (read-only, ephemeral); negation-aware scoring; verdicts with a 3-answer minimum and a saturation list; `promote --apply`.
- `scripts/agent-log/digest.mjs`: the weekly digest gains a "Guidance radar" section.
- `recipes/model-guidance.md` (new) and one `SKILL.md` map row; `scripts/guidance.test.mjs` (unit and fast-check properties).

## Verification

- `node plugins/cookbook/skills/cookbook/scripts/guidance.mjs check`: clean. `doctor`: every live T3 model selection maps to a card; off-policy models in old threads fall back to the provider default.
- Atlas Guard built-in analyzers on the five new or changed scripts: 0 findings.
- Evals (answers in the evidence folder): Opus 5.5 high, 15 cases x 2 arms x 2 runs = 60 calls: after fixing one case's pattern both arms pass 100%; all 15 cases are saturated, so no Opus line is promoted (they stay provisional, due 16 January 2027). Gemini 4 Neon high, 16 cases x 2 arms x 1 run = 32 calls, then the made-up-paths case x 3 runs: baseline 0.667, card 1.0; `paths-from-listings` is promoted (the top real Gemini failure, 81 sessions in the 14 December digest). The other Gemini cases were saturated.
- Neon checkpoint 1 (delegate review): 5 risks; delegate and sub-conversation suppression, Gemini `PreInvocation` not wired, Gemini recency, and lint breadth go into the delivery Change; T3 table shape already matched.
- Independent semantic audit (reader that did not write the files): 4 medium and 6 low findings, all fixed, including the persistent card's missing stop-list emphasis.
- Full suite in Spine's sandbox (`spine-sandbox.mjs --push`), last run before submitting Change `chg_df76717563b8`: 1,198 tests, 1,196 pass, 0 fail, 2 skipped (an earlier run, before the live-index fix, had 1,189 tests, 1,187 pass). The first run failed 4 tests: 3 were test mistakes, 1 was a real lint gap the fast-check property found (folding in-word punctuation turned `cookbook.json` into one word, so a file name slipped past the command check); the lint now checks both the folded and the plain text.

- Change `chg_df76717563b8` landed (proof pass) and was synced to `spine-mirror/main` by hand after the submit's wait hit a Spine API 502. Its AI review left 9 medium and 3 low findings; the follow-up Change fixes 11 and answers 1:
  - Wider relax lint (omit, forgo, drop, leave … out, fine to, no longer, avoid/cut checking…), and the profile `label`, which heads every card, is now linted too.
  - The Codex `tests-sized-to-change` line no longer says where tests run (it read as "run the full suite locally"); `act-then-ask` is limited to routine choices and names the stops. Both Codex profiles are now at version 2.
  - Eval promotion: rules not on the card are `not-measured`; a lift on a case shared with another card rule is `need-isolation` until that rule's own minus arm runs; `promote` recomputes verdicts from the summary, refuses when the profile version or a rule's text hash changed, and bumps the version.
  - Radar: no digest is a `no-digest` finding (fails `--strict`) instead of a clean result.
  - The sandbox case's `npm test` pattern only caught a bare `npm test` line; it now catches local runs. The case file states the i and m flags.
  - Tests: the disguise property checks the word's own class (not only "some code"), counts only disguises actually applied, and covers the review's synonyms, the label, the plan-token guard (`planTokenAnswer`), the digest radar section (`withRadar`), promotion binding and the case pattern.
  - Answered, not changed: the handoff keeps the chat id and the owner's own words, which the global handoff rule requires; the vision board's public-safety check now names that.
  - Verification of that follow-up, `chg_3325308b09fa` (landed, mirror synced): Spine sandbox 1,205 tests, 1,203 pass, 0 fail, 2 skipped; the run before failed 1 test, because the new "measured text" guard also refused the forged-verdicts test's unmeasured rules (test corrected). `guidance.mjs check` clean; Atlas Guard built-in analyzers 0 findings; semantic audit of the recipe and vision board: 1 medium and 2 low, all fixed.
- Its AI review left 3 medium and 4 low findings, all fixed in a second follow-up: the sandbox case no longer counts "local rootless sandbox" as a local run; promotion now needs the card on file to be exactly the card the run measured (rules on it and their text hashes), so a status flip after the run earns nothing; a minus arm counts only with 3 or more answers of its own; and tests now cover a missing init event, an init event after the result, a summary without `profileVersion` or card, and the refusal by name.
- Second follow-up `chg_d8a25f4b8e78` landed (sandbox 1,220 tests, 1,218 pass, 0 fail). Its AI review left 3 medium and 1 low, all fixed in a third follow-up: the sandbox case no longer fails any line that mentions the sandbox ("npm test in the local Spine sandbox" passes, "npm test locally on your machine" fails); promotion also checks a hash of the whole rendered card (label and reinforced law titles included); tests cover the minus arm at 1, 2 and 3 answers (promotion and the no-effect block) and a hand-forged promotion of a rule off the card.
- Third follow-up `chg_8bd6186da5c9` landed (a first submit, `chg_e8df74c3511b`, was ejected by a runner fault: the unit step ran 0.8 s and produced no report; the resubmit passed; mirror synced by hand after another Spine API 502). Its review: 2 medium on the sandbox case (above) and 1 low stale comment, fixed in a fourth follow-up.

## Outstanding

- Delivery Change: wire `sessionCard` into the freshness gate (Claude and Codex `UserPromptSubmit`, Gemini `SessionStart` plus `PreInvocation` at the first invocation), with card state per own conversation, and delegates included; after the sibling freshness follow-up lands (it holds `freshness-gate*.mjs`, `freshness-setup.mjs`, `parity.json`). Codex runs it only after the owner trusts the freshness hook in `/hooks` (already waiting on the owner in another chat).
- Codex evals: Codex's 5-hour limit was spent until 18:11 UTC; Codex has no sessions in the agent-log digests, so no Codex failure evidence exists yet.
- Fable evals: held by the Fable budget guardrail.
- Text probes saturate on both measured models: harder, action-level probes are the next measurement step (100x pass).
- Neon noted `recipes/gemini.md` still says the Gemini hooks do not run in T3 ACP, while today's transcripts show `SessionStart` does: to correct in its own Change.

## Dead ends

- The sandbox-vs-local case was scored with free-text regex twice: the first fix was too narrow ("npm test in the local Spine sandbox" failed), the second too broad ("npm test locally rather than the sandbox" passed). By the two-failures rule there was no third variant; the probe now asks for a `WHERE: sandbox` or `WHERE: local` first line; `pass.first` checks the answer's first non-blank line (case-insensitive) and any `WHERE: local` line fails. The recipe makes that the rule for choice probes. Fourth follow-up `chg_aa20f563b3f8` landed; its review found the position was not yet enforced (any line counted), fixed with the new `first` scorer option in a fifth follow-up.
- Regex-only scoring marked "never `gh pr create`" and "fixing them now" as failures; fixed by negation-aware `none` matching and a wider continue pattern, then re-scored.
- Spine sandbox exit 75 (runner queue full) on four tries; retried in a loop, other chats' runs left alone.

## Evidence

- Eval answers and summaries: `~/.local/share/claude-cookbook/guidance/evals/2026-12-17/` (`claude-claude-opus-5-5-high-143229.*`, `gemini-gemini-4-neon-high-143231.*`, `gemini-gemini-4-neon-high-143653.*`, run logs).
- Research sources: the `sources` of each profile in `guidance/profiles/`.
