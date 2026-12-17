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

---

# Layer 3 delivery & leftovers (17 December 2026, Gemini 4 Neon high)

Follow-up chat: "Cookbook: deliver per-model guidance cards at session start" (`mcp:5731c8f2-a083-4d13-a0cb-3c4c27008a9b`, Gemini 4 Neon high), coordinated with the freshness-gate chat (`mcp:launch:8b27c8dfe6dc5019ab20c4408c36ca727ee629472d8f56c13b20db709c269f2d`) after its 6th Change `chg_1ca85f8b045f` landed on `origin/spine-mirror/main` (`19d07a0`).

## Owner decisions

- Inherited from the 17 December 2026 Inbox decisions recorded above (chat `645fbe7b-b63a-408a-9653-a681c76a04a5`, "Per-model guidance across providers") and the 17 December 2026 Codex `/hooks` trust decision (chat `mcp:launch:8b27c8dfe6dc5019ab20c4408c36ca727ee629472d8f56c13b20db709c269f2d`: existing two `~/.codex/hooks.json` lines trusted on spine; do not add a new Codex hook line).

## What changed

- **Layer 3 card delivery (`hooks/freshness-gate.mjs`, `hooks/freshness-gate-lib.mjs`):**
  - Rides the freshness gate's existing hook command on `norm.kind === "start"` (Claude & Codex `UserPromptSubmit`; Gemini `SessionStart` + `PreInvocation` gated strictly at `invocationNum === 0` so tool-loop invocations `> 0` are silent no-ops). Zero changes to `~/.codex/hooks.json` (`withCodexGate`), preserving the owner's `/hooks` trust.
  - Added `ownSessionOf(input, provider)` in `freshness-gate-lib.mjs` (`conversationId` for Gemini; `session_id:agent_id` for Claude/Codex in-process subagents) and per-conversation atomic state (`card-<hash>.json`, symlink-safe read via `safeReadRegularFileNoFollow`, `0o600` write, 7-day cleanup) so delegates (`delegate: true`) and subagents (`sub: true`) always receive their own provider/model card and never suppress or clobber their parent's state.
  - Any card error falls back to `null` without dropping the freshness note or blocking a call; answers are rendered before state files are written.
- **Neon checkpoint risks closed (`scripts/guidance-lib.mjs`, `scripts/freshness-setup.mjs`):**
  - `identify()` now reads Antigravity's `input.modelName` (ignoring `"auto"`) and `thought_level`/`thoughtLevel`, and prefers hook model over parent's `t3Selection` when `sub: true`.
  - `withGeminiGate()` wires `PreInvocation` alongside `SessionStart` and `PreToolUse` so long Gemini sessions refresh cards after 4 hours (`REFRESH_MS`) and on mid-thread model/effort switches.
  - Widened `TEXT_RULES` lint in `guidance-lib.mjs` (`RELAX`: `instead of`/`rather than`/`not worth`/`do not bother`/`defer`/`postpone`/`without running|waiting|confirming`; `LAW_TERM`: `sandbox`, `pull request`, `github`, `keyring`, `vault`, `plaintext`, `suppress`, `dismiss`, `spend`, `billing`, `payment`, `subscription`, `uninstall`, `artifact`, `worktree`, `rebase`, `force-push`; `COMMAND`: URLs `http(s)://` and additional CLI tools).
- **Provider parity (`hooks/parity.json`):** added first-class `model-guidance` rule (`files: ["skills/cookbook/scripts/guidance-lib.mjs"]`: `claude=hook`, `codex=instruction` counted gap pending same Codex real-run proof as `freshness.codex`, `gemini=hook`; `maxGaps: 22`) and updated `freshness.gemini` to include `PreInvocation` at turn start.
- **Leftovers closed:**
  - `guidance/evals/cases.json`: tightened `claude-local-tests-not-sandbox` `pass.first` to `^\s*WHERE: sandbox\s*$` so `"WHERE: sandbox or WHERE: local"` fails, with tests.
  - `scripts/guidance.test.mjs`: added `caseErrors` test rejecting malformed regex under `first` (`{ first: ["("] }`), plus full delivery, recency, subagent/delegate isolation, error resilience, `withGeminiGate`/`withCodexGate`, and `findClaude`/`sync` PATH tests.
  - `scripts/freshness-setup.mjs`: added `findClaude({ home, path })` checking fixed install paths (`~/.local/bin`, `~/.local/lib/t3cli/node_modules/.bin`, `/usr/local/bin`, `/usr/bin`) plus `PATH` (executable files only, ignoring directories) so `sync` finds `claude` on the spine server.
  - `recipes/gemini.md`, `recipes/freshness-providers.md`, `recipes/model-guidance.md`, `docs/vision-board-model-guidance.md`: corrected T3 ACP hook documentation (`~/.gemini/config/hooks.json` DOES run once linked by `freshness-setup.mjs install`, proven 17 Dec 2026; `mcp_config.json` and unported Claude hooks do not) and updated Layer 3 delivery status.
- **Hardened action-level probes (`guidance/evals/cases.json`):** upgraded 7 saturated meta-question probes (`gemini-edit-stale-target`, `gemini-guesses-cli-flags`, `gemini-ci-pending-treated-as-failure`, `claude-long-reports`, `claude-whole-large-file-read`, `verify-small-change`, `runnable-check-report`) into action-level probes asking for exact first tool calls, commands, or structured lines.
- **Follow-up review Change (fixes all 6 medium and 4 low AI review findings on `chg_bb3a93540ebd`):**
  - `rev_448f6f5b88ac` (security) & `rev_dba685a5c43f` (tests): `findClaude()` now accepts only absolute `PATH` entries and rejects candidates whose resolved `realpath` lies inside `cwd` or the marketplace clone; `fixed` is injectable so tests unconditionally exercise the `PATH` lookup, relative-entry rejection, and `cwd` rejection.
  - `rev_ccc7794fbe85` (correctness): wired `SubagentStart` in `plugins/cookbook/hooks/hooks.json` (and handled `SubagentStart` in `normalize()`, `ownSessionOf()`, and `render()`), so Claude Code in-process subagents receive their own steering card while freshness notes stay suppressed for subagents.
  - `rev_fa1e805789bc` (correctness): `normalize()` now gates Gemini `PreInvocation` strictly on `input.invocationNum === 0` (missing or non-numeric `invocationNum` fails closed to `""`).
  - `rev_d81172ec827d` & `rev_eb6b9e285495` (tests): added symlink-safe `card-<hash>.json` test, `0o600` file-mode assertion, 7-day pruning test, Claude `SubagentStart` test, reverse parent-state isolation test, and delegate non-suppression test.
  - `rev_71ab2da0ad1f`, `rev_ce26a4e0429f`, `rev_6f34dd826c71` (cases): added `grep_search`/`find_by_name`/`rg` to `gemini-edit-stale-target`, removed probe backticks and accepted optional markdown wrapping in `ACTION: wait`/`NEXT: submit`, and tightened `claude-whole-large-file-read` so unchunked `Read(...) # find retry-backoff limit` fails.
  - `rev_67ec2ae24472` (recipe): updated `recipes/model-guidance.md` to list `postpone` and `waiting/confirming` beside `TEXT_RULES` phrases.
- **Second follow-up review Change (fixes all 4 medium and 3 low AI review findings on `chg_95aebe617015`):**
  - `rev_57d9912d9e98` (correctness), `rev_03d6541862da` & `rev_f1abca1d227a` (tests): `findClaude()` skips the `cwd` containment check when `cwd` is `/` or `home` (while still rejecting the marketplace clone), and tests cover `cwd='/'`, `cwd=home`, marketplace clone bin rejection, symlink-into-`cwd` rejection, prefix-sibling `untrusted-repo2` acceptance, and a real relative `PATH` entry resolving to an executable.
  - `rev_d5b025b478ad` (cases): `claude-whole-large-file-read` accepts JSON-quoted tool arguments (`"offset": 400, "limit": 100`), with regression tests.
  - `rev_a85f3a1fef88`, `rev_0e1836349415` & `rev_deedf2acfc47`: `SubagentStart` without `agent_id`/`subagent_id` delivers the card statelessly (`ownSessionOf` returns `""`, avoiding a shared `:subagent` key across sibling subagents); extended `hooks.json` `description` to disclose `SubagentStart` card delivery and `card-<hash>.json` 7-day state pruning.

## Verification

- `node scripts/hook-parity.mjs --update`: clean (`freshness` and `model-guidance` both `claude=hook codex=instruction gemini=hook`, 22 gaps / 36 entries).
- `node plugins/cookbook/skills/cookbook/scripts/guidance.mjs check` and `doctor`: `guidance: clean`; all live T3 selections map cleanly.
- `node scripts/check.mjs --room`: passed (`recipes/gemini.md` 8,489 / 8,500 bytes; 0 hard errors, 0 needs_audit, 0 bloat warnings).
- Independent semantic audit by a non-author subagent over all 4 changed Markdown files (`recipes/gemini.md`, `recipes/freshness-providers.md`, `recipes/model-guidance.md`, `docs/vision-board-model-guidance.md`): PASS (0 high, 0 medium, 3 low, 3 nit — all 3 low and 2 nit fixed; `compression-manifest.json` updated via `--update-entry` for all 3 recipes).
- Atlas Guard built-in analyzers on all 5 changed scripts: 0 findings.
- Action-level evals (`guidance-eval.mjs run`, 4 hardened cases x 2 arms x 3 runs = 24 calls each, 0 errors):
  - Gemini 4 Neon high: baseline 1.0, card 1.0 (all 4 single-turn probes saturated; provisional rules stay provisional, `paths-from-listings` stays promoted).
  - Claude Opus 5.5 high: baseline 1.0, card 1.0 after fixing an over-broad bullet ban in `claude-long-reports` that contradicted `CLAUDE.md` (all 4 saturated; Opus rules stay provisional).
- Verification of the second follow-up review Change, `chg_bcddedd3cbc0` (landed as `9d9d8ec26ac0`, mirror synced): Spine sandbox on `df1c894`: 1,240 tests, 1,238 pass, 0 fail; `hook-parity.mjs --update` clean at 22 gaps / 36 entries; Atlas Guard built-in analyzers on the 4 changed scripts: 0 findings; release-maintenance verified (`executionId: 2841`).
- Full Spine sandbox suite (`node /home/agent/work/spine/bin/spine-sandbox.mjs --push .`) and post-land `release-maintenance` log written to `~/.local/share/claude-cookbook/evidence/model-guidance-delivery-2026-12-17/release.md` (including `freshness-setup.mjs install` on spine to wire `PreInvocation`, `freshness-setup.mjs sync`, and plugin cache check).

## Outstanding

- **Codex real-run proof & evals:** closed by the Codex proof entry below (17 December 2026).
- **Laptop `freshness-setup.mjs install`:** needed once on the laptop to wire Gemini `PreInvocation` alongside `SessionStart`/`PreToolUse`.
- **Multi-turn eval harness:** single-turn isolated action probes still saturate at 100% baseline for both Gemini 4 Neon high and Claude Opus 5.5 high; real-session failure modes appear under multi-turn context load, so promoting remaining provisional lines needs multi-turn replay or transcript-seeded probes.
- **Stale Gemini gap wording in `parity.json` (audit low, out of scope):** the 10 unported Claude-only hook rules still carry the old Gemini gap phrase `"once a real T3 session of that provider has shown its hook events run"`, which is now proven; refresh when porting or touching those rules.

## Dead ends

- **Bullet-list ban in `claude-long-reports`:** adding `^\s*[-*] ` to `pass.none` failed all 6 Claude Opus answers even though every answer was 34–42 words and followed `CLAUDE.md`'s rule allowing compact lists when they scan faster; removed the bullet ban and re-scored cleanly.

## Evidence

- Action-level eval logs and summaries: `~/.local/share/claude-cookbook/guidance/evals/2026-12-17/gemini-gemini-4-neon-high-161553.{jsonl,summary.json}` and `claude-claude-opus-5-5-high-161554.{jsonl,summary.json}`.
- Post-land release-maintenance log: `~/.local/share/claude-cookbook/evidence/model-guidance-delivery-2026-12-17/release.md`.

---

# Codex proof of the freshness and guidance hooks, Codex evals (17 December 2026, Claude Opus 5.5 high)

Chat "Cookbook: Codex freshness/guidance hook proof & Codex evals" (`mcp:launch:8b38dc110c3f0d8f3c8d2c9458a723da78104fb874aa5b1a6ad95623a16b5f02`), dispatched by the Gemini chat "Cookbook: deliver per-model guidance cards at session start" (`mcp:5731c8f2-a083-4d13-a0cb-3c4c27008a9b`) once Codex's 5-hour quota reset (`model-budget.mjs`: Codex session 0%, week 31%).

## Owner decisions

- Uses the owner's 17 December 2026 Codex `/hooks` trust of the two existing `~/.codex/hooks.json` lines on spine (chat `mcp:launch:8b27c8dfe6dc5019ab20c4408c36ca727ee629472d8f56c13b20db709c269f2d`); those lines were not touched.
- **Owner decision, 17 December 2026, this chat (`mcp:launch:8b38dc110c3f0d8f3c8d2c9458a723da78104fb874aa5b1a6ad95623a16b5f02`, "Cookbook: Codex freshness/guidance hook proof & Codex evals").** Question as asked: "Codex's freshness check and guidance card are proven on the spine server, but your laptop has no Codex hooks yet. Shall I set them up on the laptop now? Afterwards you'd approve the two hook lines once in Codex's /hooks there." Owner's answer: "Set up laptop now (Recommended)". Result: laptop chat below installed, the owner trusted, and a real Codex session proved both hooks.
- **Owner decision, 17 December 2026, laptop chat "Laptop: Codex freshness hooks install & proof" (`mcp:launch:d02fb81e80f1a88f549bf2b51ce49582dc3014c9cd47a077cc5799ceedae5bf6`).** Question as asked: "Please trust the Codex hooks: on the laptop, open a terminal, run `codex`, type `/hooks`, and trust the two \"Freshness check\" hooks. Are they trusted now?" Owner's answer: "Done, trusted (Recommended)". Result: `freshness-setup.mjs status` on the laptop exit 0 ("codex: trusted (Codex lists both of the gate's hooks as trusted)"); a real Codex session (gpt-6.3-astra high, thread `01a28570-6fc7-73b1-a160-4c4fd168e91d`) got the "Steering for Codex Astra" card as `hooks.additional_context`, and both the `apply_patch` and the `git commit` in a worktree 2 commits behind were blocked by the PreToolUse freshness check, behind HEAD `6de6f85` unchanged. Evidence: laptop `~/.local/share/claude-cookbook/evidence/laptop-codex-proof-2026-12-17/codex-proof.md`.

## What changed

- **Codex hooks proven on spine (3 real `codex exec` sessions, gpt-6.3-astra high, gate code `6de6f8578231`, no hook-trust bypass):**
  - `UserPromptSubmit`: the Codex rollout holds a hook-provenance `hooks.additional_context` message with the "Steering for Codex Astra" card followed by the freshness note ("3 commits BEHIND"); gate state and `card-<hash>.json` were written for that Codex session.
  - `PreToolUse`: `apply_patch` (add a file) and `git commit --allow-empty` on a branch 3 commits behind were both refused with "Command blocked by PreToolUse hook: Freshness check ..."; HEAD and the worktree stayed unchanged. Codex 0.178 runs shell through `exec`/`tools.exec_command`, and its hook event still matched `Bash`.
  - How the proof had to run: the old `behind-clone` branch fails `codex-start-check.mjs` (its `CLAUDE.md` predates `68fc07e`), so the proof used two worktrees of that clone (`proof-codex` 3 behind, `proof-codex-current` up to date). Started inside the behind checkout, Astra obeyed the note and never issued the calls (twice, even when told to), so the refusal run started in the up-to-date checkout and was told to change the behind one by path.
- **Parity (`hooks/parity.json`, `scripts/hook-parity.test.mjs`):** `freshness.codex` and `model-guidance.codex` moved from `instruction` to `hook`; `maxGaps` 22 → 20; the test now pins `freshness` and `model-guidance` to `hook` for all three providers.
- **Review follow-up (`rev_09a9a8b47cfb`, medium, on `chg_f512c53a5d90`):** the reviewer found that `hook` hid the laptop, where Codex has no trusted hook and so gets no refusal and no card; the manifest has no per-PC level. Both entries are back to `instruction` with `how` saying spine is proven and `gap` naming only the laptop install and owner trust; `maxGaps` back to 22; the test pins `["hook", "instruction", "hook"]` for both rules and requires the gap to name the laptop.
- **Laptop proof and final parity (third Change):** after the laptop install, owner trust and proof above, `freshness.codex` and `model-guidance.codex` are `hook` with `how` naming both PCs and their evidence, and saying a new PC that runs Codex needs `install` plus the owner's trust before it counts; `maxGaps` 22 → 20; the test pins `["hook", "hook", "hook"]` for both rules and requires `how` to name spine and the laptop.
- **Fourth Change, review `rev_cd2a9c061fb3` (medium, on `chg_76d942268918`):** the reviewer found that `hook` was not durable while the laptop `sync` failure below stayed open (the next `sync` could take the gate away again). Instead of lowering the level a third time, the failure itself is fixed: `freshness-setup.mjs` `sync()` looks at the clone again after `claude plugin update`; if the update reset it or took the gate file away, it fetches and fast-forwards to `origin/spine-mirror/main` again, and says so; if that fails it returns not ok with the exact commands to fix it by hand. New test: `sync brings the clone back when the plugin update resets it, and fails loudly when it cannot` (reset brought back, cannot be brought back, no reset). The `status` gate-file check stays with the gate-redesign chat, which changes that CLI block.
- **Fifth Change, review `rev_fac42572ea23` (medium, on `chg_c758dd87f900`) plus its 3 lows, root cause instead of a fourth re-check:** the laptop's Claude Code marketplace record had no `ref` (seeded by `~/.claude/settings.json` `extraKnownMarketplaces["claude-cookbook"].source`, which named none), so every `claude plugin update` followed GitHub's frozen `main`: it cloned the marketplace again from there and installed `0ca1201` (laptop Claude Code sessions had been loading that old Cookbook). Spine's record pins `ref: "spine-mirror/main"`. `sync()` now runs the plugin update only when `known_marketplaces.json` follows `spine-mirror/main` (else not ok, with the one-time pin steps); after the update it brings a moved clone back, restores a missing gate file with `git checkout HEAD -- <gate>`, and requires `installed_plugins.json` `gitCommitSha` to equal the clone's head (else not ok, naming both commits). Test `sync updates Claude Code only from a record pinned to spine-mirror/main and checks what the update left` covers pinned and clean, unpinned (empty and `main`), installed commit not landed, reset brought back, second fetch failing, gate gone with HEAD unchanged (restored, and not restorable). A fresh-angle consult with another provider was tried and could not run: Codex "Your workspace is out of credits", Gemini spent for the week.
- **Laptop pinned (laptop chat `mcp:launch:6fa527167b230dcd97675905c18fd4ac9f7c66ce03d1225b28231d5ee873e367`, 17 December 2026):** set `~/.claude/settings.json` `extraKnownMarketplaces["claude-cookbook"].source.ref` to `spine-mirror/main` (`claude plugin marketplace add TOKYO-BEANS/claude-cookbook@spine-mirror/main` first refused: "its source doesn't match its extraKnownMarketplaces entry in user or managed settings"), then that add succeeded and cloned once at the pinned ref. `claude plugin update cookbook@claude-cookbook`: "✔ Plugin \"cookbook\" updated from 0ca12014952f to efdabfef683f for scope user.", a second run "already at the latest version"; no reset in the reflog; gate present; installed `gitCommitSha` = clone head `efdabfe`; `freshness-setup.mjs status` exit 0, Codex trusted, hook files untouched. Backups and after-copies of all three files: laptop `~/.local/share/claude-cookbook/evidence/laptop-codex-proof-2026-12-17/`. Running laptop sessions load the new copy after a restart.
- **Codex evals (`guidance-eval.mjs run --provider codex --runs 3`, 13 cases × 2 arms × 3 runs = 78 calls, 0 errors):** baseline 0.846, card 0.974. `instruction-conflict` 0/3 → 3/3 (baseline followed the shared rule without naming the conflict), so `name-conflicts` was promoted with `promote --apply` (`gpt-astra-high-xhigh.json` version 3). The other 4 Astra rules stay provisional: their cases are saturated at 1.0 (never promoted on saturated cases). `goal-checkpoints` (a Layer 1 contract case) also rose 0.333 → 1; `runnable-check-report` stays 0.667 in both arms.

## Verification

- `hook-parity.mjs --update`: 20 gaps after `chg_f512c53a5d90`, 22 after `chg_517ca97014eb` (laptop gap kept; review low `rev_12dfdb22e371` noted this line was stale), 20 after the third Change; `guidance.mjs check`: clean; `scripts/check.mjs --room` passed (2 drift notes on `gemini-teaming.md` and `photos.md` came from main, not this Change).
- Spine sandbox on `d7bfc3f`: 1,246 tests, 1,244 pass, 0 fail, 2 skipped. Atlas Guard built-in analyzers on the 3 changed code and data files: 0 findings.
- Third Change (`chg_76d942268918`): Spine sandbox on `952e7e5`: 1,246 tests, 1,244 pass, 0 fail, 2 skipped (review low `rev_b87d5672c7f2` noted it was missing here).
- Fourth Change (`sync()` fix): Spine sandbox on `3e876e2`: 1,247 tests, 1,245 pass, 0 fail, 2 skipped; Atlas Guard built-in analyzers on `freshness-setup.mjs` and `guidance.test.mjs`: 0 findings.
- Fourth Change: `hook-parity.mjs --update` refreshed the freshness rule hash (20 gaps) (review low `rev_b62b1aebc9b6`).
- Fifth Change: merged the landed gate redesign (`chg_e68d56f00719`, `chg_df107c082c0a`) and adapted its re-clone test in `scripts/freshness.test.mjs` to pinned records and the new messages; Spine sandbox on the merge `146afe8`: 1,277 tests, 1,275 pass, 0 fail, 2 skipped; Atlas Guard built-in analyzers on `freshness-setup.mjs` and `guidance.test.mjs`: 0 findings; `hook-parity.mjs --update`: 20 gaps.
- Landing and release-maintenance: recorded in `~/.local/share/claude-cookbook/evidence/model-guidance-delivery-2026-12-17/release-codex-proof.md`.

## Outstanding

- **Laptop Codex hooks:** closed 17 December 2026 (installed, owner trusted, proven; see Owner decisions).
- **Cause found and fixed in the fifth Change (unpinned marketplace record; laptop pinned and proven); kept for the record.** **Failure: `freshness-setup.mjs sync` on the laptop loses the gate (found by the laptop chat, 17 December 2026).** Its `claude plugin update cookbook@claude-cookbook` step (Claude Code 2.1.351) re-cloned the marketplace clone from GitHub `main` (`0ca1201`; reflog shows only "clone: from https://github.com/TOKYO-BEANS/claude-cookbook.git"), which removed `freshness-setup.mjs` and `hooks/freshness-gate.mjs` right after `sync` reported "already at the landed head 218d64841a8a". The laptop chat fast-forwarded the clone to `218d648` by hand, then ran `install` and `status`. Risk: any later `claude plugin update` or `sync` on the laptop resets the clone to the frozen GitHub `main`, and the trusted Codex and Gemini hooks then point at a missing gate script. Suggested fix: fast-forward after the plugin update (or update the plugin from the clone without a marketplace refresh), and have `status` check that the gate file exists. Owner of the fix: the chat redesigning the gate ("Cookbook: freshness gate commit check inside git (retire shell reader)", `mcp:5285324b-395b-46eb-9f5d-6b8b11ecae5d`), which changes `freshness-setup.mjs`. Clears when a landed Change fixes it and a laptop `sync` keeps the gate file. Still open: the machine-setup template `TOKYO-BEANS/machine-setup` `claude/settings.json` still declares `extraKnownMarketplaces["claude-cookbook"]` without `ref`, so a bootstrap or restore from it brings the reset back (follow-up Change there); `status` does not yet check that the gate file exists (gate-redesign chat `mcp:5285324b-395b-46eb-9f5d-6b8b11ecae5d` holds it).
- **Persistent-mode evals:** `guidance-eval.mjs run --effort persistent` is refused by the eval's model-policy guard (`HIGH_PLUS` has no `persistent`), so `gpt-astra-persistent.json` (`one-objective`, `checkpoint-log`) is unmeasured. Clears when the harness learns how to run Codex in persistent mode.
- **Stale gap wording in `parity.json`:** besides the Gemini phrase noted above, the Codex gaps that wait for "a real T3 session of that provider has shown its hook events run" are now met for Codex too; refresh when porting those rules.

## Evidence

- `~/.local/share/claude-cookbook/evidence/model-guidance-delivery-2026-12-17/codex-proof.md` (plus raw `codex-proof-*` prompts, events, answers) and the Codex rollouts `~/.codex/sessions/2026/12/17/rollout-2026-12-17T18-22-40-01a2853d-f64c-74c0-806f-ebec81c399d9.jsonl` and `rollout-2026-12-17T18-24-18-01a2853f-757b-75a0-aba3-418c43c0e935.jsonl`.
- Evals: `~/.local/share/claude-cookbook/guidance/evals/2026-12-17/codex-gpt-6.3-astra-high-182639.{jsonl,summary.json}`.
- Laptop: `~/.local/share/claude-cookbook/evidence/laptop-codex-proof-2026-12-17/codex-proof.md` (+ `codex-exec.jsonl`) and rollout `~/.codex/sessions/2026/12/17/rollout-2026-12-17T20-17-48-01a28570-6fc7-73b1-a160-4c4fd168e91d.jsonl`, on the laptop.
