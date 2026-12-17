# Vision board: per-model guidance (agents only)

Agent-facing anchor for the per-model guidance system (recipe: `plugins/cookbook/skills/cookbook/recipes/model-guidance.md`). NEVER an owner page, card, or queue. Read before every milestone of this system; tick the anti-drift checklist before each Spine Change. Version 1, 17 Dec 2026. Why: owner Inbox ask 17 Dec 2026 ("how can 1 rule … be fitted perfectly to a single model if all models are not the same?"; "create a vision-board for you not me, so you dont drift").

## North star

Every agent session — Claude (Opus/Fable), Gemini (Neon), Codex (Astra) — gets the SAME shared law, untouched, plus ONE thin steering card for its exact `(provider, model, effort)`, picked & delivered automatically by hooks it already runs. Every card line carries target model, source, & eval status; it is flagged for re-test the moment the model, the official guide, or the failure data shifts. Fresh w/o hourly hype; tuned w/o forking the rules.

## 3 layers (boundaries are the product)

| Layer | Holds | Lives in | NEVER |
| --- | --- | --- | --- |
| 1 Law (shared truth) | hard rules, 7 stops, Spine workflow, `catalog.json`, exact commands, thresholds, handoff contract | global `CLAUDE.md`/`AGENTS.md`/`GEMINI.md`, Cookbook `SKILL.md` & recipes; indexed by pointer in `guidance/laws.json` (title + verbatim anchor) | forked, paraphrased, or restated per model |
| 2 Steering profile | how a model works: scope, reading, verification, persistence, reporting, tool use, instruction style, planning | `guidance/profiles/<id>.json` (5 tiers) | commands, paths, digits, law terms, relax verbs; law emphasis only via `reinforce` (law id -> title pulled from Layer 1) |
| 3 Index & delivery | `layer`/`appliesTo`/`trigger` index of laws, recipes, profiles; first-prompt card injection; `find` on demand | `guidance.mjs index` (compiled live, never stored), `scripts/guidance-lib.mjs` (`sessionCard`), wired onto `hooks/freshness-gate.mjs` existing hook command | a new Codex hook line (resets owner `/hooks` trust); blocking a session |

## Non-negotiable invariants

1. **One truth:** a law exists only in Layer 1. Profiles reference law by id; rendered title comes from `laws.json`; every in-repo anchor must still appear verbatim in its source file (test).
2. **Tighten-only:** no profile line can relax, contradict, or override Layer 1 — lint (no commands, paths, digits, law terms, relax verbs; after NFKC + zero-width strip) + `fast-check` properties over adversarial spellings.
3. **Precedence header:** every rendered card opens w/ the fixed line: shared rules win.
4. **Thin:** rendered card body <= 1,700 bytes (finder path line extra), <= 8 rendered rules.
5. **Exactly one, never wrong provider:** selection total & deterministic; result provider == session provider; unknown model -> that provider's default; exactly 1 default per provider.
6. **Eval-gated:** rendered rules are `promoted` (eval: cases, runs, baseline, candidate > baseline, at, model) or `provisional` (Tier-1 official source or own `case:` + due date <= 30 days after `addedAt`). `hypothesis`, `rejected`, & Tier-2-only rules never render; rejected ones logged in `guidance/evals/rejected.json`. Tier 3 (hype) has no field to live in.
7. **Version-tagged:** each rule: `targetModel`, `why`, `source`, `addedAt`. Flagship moves (model-budget `DEFAULT_MODELS`) -> radar flags deletion-first re-test.
8. **Silent, trusted delivery:** card rides `hooks/freshness-gate.mjs` existing hook command (Claude `UserPromptSubmit` + `SubagentStart`, Codex `UserPromptSubmit`, Gemini `SessionStart` + `PreInvocation` strictly at `invocationNum === 0`; no new Codex hook line); any error -> no card, call proceeds. Keyed per own conversation (`ownSessionOf`: `card-<hash>.json`) so delegates & subagents receive their own provider/model card w/o parent suppression. Re-injected when `(provider, model, effort, card hash)` changes (mid-thread failover), & again after 4 h (why: compaction drops it). Manual print: `guidance.mjs card --thread`.
9. **Public-safe:** eval cases are sanitized shapes; scrub test rejects home paths, ids, emails, tokens.
10. **Parity:** every hook file in `parity.json`; gaps counted, never silent.

## Success metrics

- Per provider: card arm pass rate >= baseline on targeted cases, overall delta >= 0; scorecards under `~/.local/share/claude-cookbook/guidance/evals/`.
- Selection covers 100% of live T3 model selections; 0 lint errors; index compiles, every recipe the map names exists, law anchors present (`npm test`).
- Radar (weekly agent-log digest): model shift, rule-version mismatch, overdue provisional, stale source (>30 days), recurring single-provider failure, provider w/ no data.
- Card bytes flat or down over time (pruning beats adding).

## Anti-drift checklist (each milestone & Change)

- [ ] Any profile gained a command, path, number, threshold, or law wording? -> move to Layer 1 or reference by `reinforce`.
- [ ] Any change added a Codex/Gemini hook line? -> owner trust needed; avoid, ride existing lines.
- [ ] Every rendered rule eval-backed or Tier-1 provisional w/ due date?
- [ ] New sibling model landed -> deletion-first re-test before adding lines?
- [ ] Public repo: zero private project/client names, transcripts, secrets anywhere; zero home paths in cases, profiles, code? (Handoff keeps owner's words & chat id, private project/client names redacted.)
- [ ] `npm test`, `context-density-check.mjs`, independent semantic audit, `hook-parity` green?
- [ ] Still 1 logic + 3 adapters (no per-provider copies of decision code)?
