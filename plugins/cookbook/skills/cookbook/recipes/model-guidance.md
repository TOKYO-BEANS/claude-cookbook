# Per-model guidance: 1 law, thin model cards, eval-gated

Models differ (owner, 17 Dec 2026: "how can 1 rule … be fitted perfectly to a single model if all models are not the same?"); providers publish model- & effort-specific prompting guides. Fix: law stays 1 file; each session gets 1 thin steering card for its exact `(provider, model, effort)`; every card line is measured. Agent anchor (read before changing this system): `docs/vision-board-model-guidance.md` (repo root).

## 3 layers

- **Layer 1, law:** global `CLAUDE.md` (Codex `AGENTS.md` & Gemini `GEMINI.md` only point there), `SKILL.md`, recipes, `catalog.json`. NEVER forked per model. `guidance/laws.json` indexes it by pointer: id, title, path, verbatim `anchor` (`npm test` fails when an in-repo anchor vanishes; `guidance.mjs doctor` checks `~/.claude/CLAUDE.md` ones). Law moved/reworded -> update `laws.json`, never a profile.
- **Layer 2, steering profile:** `guidance/profiles/<id>.json`, 1 per tier: `claude-opus-high`, `claude-fable-high`, `gemini-neon-high` (high & xhigh), `gpt-astra-high-xhigh`, `gpt-astra-persistent`. Each rule: `axis`, `say`, `why`, `source` (Tier-1 official doc id or `case:<eval case>`), `evalCases`, `status`, `targetModel`, `addedAt` (+ `due` or `eval`). Law emphasis only via `reinforce: [law ids]` -> card prints `laws.json` title unchanged.
- **Layer 3, index & delivery:** `node scripts/guidance.mjs index` compiles live (never stored; why: a stored copy goes stale on any other chat's recipe edit) from `laws.json` + `SKILL.md` map + recipe headings + profiles (`layer`: law|recipe|model-profile, `appliesTo`, `trigger`). Delivery: card rides freshness gate's existing hook lines (no new Codex hook line: owner `/hooks` trust is keyed to it) once wired; until then `node scripts/guidance.mjs card --thread "$T3CODE_THREAD_ID"` prints it. Find on demand: `node scripts/guidance.mjs find <words> [--provider p]`.

## Lint: tighten-only (`guidance-lib.mjs`, `npm test`)

A rendered line (`say`, `why`, & profile `label`, which heads card) fails on: relax words (skip, ignore, bypass, override, unless, except, optional, no need, without asking, omit, drop, forgo, fine to, no longer…), law nouns (owner, approval, Spine, CI, merge, deploy, push, commit, secret, token, security, hooks, install, delete, handoff, settle…), commands, flags, paths, file names, digits, absolutes (never, must, critical; why: Fable 5.2 reads "never" as absolute & providers warn emphatic wording over-triggers), CAPS, `!`, non-ASCII, spaced letters. Text folded 1st (NFKC, zero-width stripped, in-word punctuation dropped) so disguises fail too (`fast-check` properties in `scripts/guidance.test.mjs`). Card body <= 1,700 bytes (lint `CARD_BYTES`; finder path line extra), <= 8 rendered rules, fixed precedence line first; exactly 1 default profile per provider; no 2 profiles of 1 provider share model pattern + effort.

## Status & promotion

- `provisional`: Tier-1 official source or our own failure case; renders; `due` <= 30 days after `addedAt`.
- `promoted`: renders; `eval` = cases, runs, baseline, candidate > baseline, `at` (day), model.
- `hypothesis` (incl. any Tier-2 source): never renders. Tier 3 (hype, social posts): no field exists.
- `rejected`: removed; kept w/ measurement in `guidance/evals/rejected.json`.

## Eval funnel (`scripts/guidance-eval.mjs`)

1. **Cases** `guidance/evals/cases.json`: sanitized failure shapes from weekly agent-log digests (counts only) + cross-provider contract cases (Spine landing, security finding, routine work w/o asking, handoff shape). Probe testing a choice asks for 1 structured first line (e.g. `WHERE: sandbox` | `WHERE: local`), scored by `pass.first` on answer's first non-blank line (case-insensitive) + `none` failing any line w/ wrong choice (why: free-text patterns for sandbox-vs-local failed both ways in 2 tries: too narrow, then too broad). Public repo: `npm test` fails a case naming home paths, ids, emails, tokens.
2. **A/B run:** `node scripts/guidance-eval.mjs run --provider claude|gemini|codex [--runs 2] [--arms baseline,card,minus:<rule>]`. Same shared rules (global `CLAUDE.md` + `SKILL.md`) both arms; card arm adds card; `minus:<rule>` = deletion-first test. Subscription only: Claude via plan token in empty env (refused unless `apiKeySource` is `none`), Gemini via tool-less custom agent, Codex read-only ephemeral ([scripted-runs](scripted-runs.md)). Answers & summaries -> `~/.local/share/claude-cookbook/guidance/evals/<day>/`, never the repo.
3. **Score:** regex `first`/`any`/`all`/`none`/`before`/`maxWords`; `none` counts only affirmed matches ("never `gh pr create`" passes). Fix a case pattern -> `score <run.jsonl> --write` re-scores.
4. **Verdict** (per rule, on its `evalCases`): `need-more-runs` (< 3 scored answers per arm; why: 1 answer is noise), `promote` (card > baseline on own cases & no own minus arm w/ >= 3 answers scoring >= card), `need-isolation` (lift on case shared w/ another card rule & no own minus arm w/ >= 3 answers; why: joint lift proves neither line), `reject` (card < baseline), `keep-provisional` (no change), `not-measured` (incl. any rule not on card). `promote` recomputes verdicts from summary, refuses unless profile `id` & `version`, card (rules on it + text hashes) & whole rendered card text (label, reinforced law titles) match run's, & bumps `version` when any rule is promoted or rejected (why: approval tied to exact shipped text; old summary never reapplies). `saturated` lists cases baseline already passes every time: no signal for that model; harden probe, never promote on it. Apply: `promote <summary.json> --apply`, then `node scripts/guidance.mjs check` & `npm test`, land via Spine Change.

## Freshness w/o hype: radar

`node scripts/guidance.mjs radar [--digest <file>] [--json] [--strict]` (also in weekly agent-log digest) reports: `rule-version` (rendered rule `targetModel` != profile's), `model-shift` (model-budget `DEFAULT_MODELS` flagship != card `targetModel` -> re-test deletion-first before adding lines), `overdue` provisional, `stale-source` (> 30 days unread), `recurring-failure` (digest error line matching a case `signal`, >= 2 sessions, provider's card neither covers nor reinforces it -> hypothesis), `no-data` (provider absent from digest), `no-digest` (no digest to read; fails `--strict`, never reads as clean). Triggers only: version shift, official doc change, recurring single-provider failure.

## Change checklist

Edit profile/case -> `node scripts/guidance.mjs check` -> eval run for touched provider -> promote/reject -> `check` -> `npm test` -> vision board anti-drift checklist -> Spine Change.
