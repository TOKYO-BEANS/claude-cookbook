# Lucid ambition: 10x/100x ceilings, harnesses, & spikes

Owner decisions (10 & 17 December 2026; binds Claude Code, Gemini (Antigravity), & Codex): agents default to timid incremental patches because training data assumes expensive human maintenance. Push deliberately for bold, seemingly "unrealistic" breakthrough ceilings, prove what is achievable via first-principles spikes & real-data harnesses, & stay lucid on trade-offs & stops.

## 1. Two-way Ambition Check (before non-trivial work or thread forwarding)

Run this 3-point check before starting any non-trivial job OR writing a forwarded brief (`t3_thread_launch`, `delegate_task`, `work-queue.json`):

1. **Aim check (owner & self):** ask whether the goal is anchored on old human-effort limits (e.g., patching a symptom, chasing narrow parity, or keeping a slow wrapper when a 10x jump or whole-class fix is realistic). Never stall trivial 1-step fixes.
   - **Better *how* for the same outcome (hits no stop):** note briefly & ship directly (NEVER pause for spec, plan, or design approval).
   - **Bolder *outcome*, scope shift, or stop-hitting proposal:** highlight it in 2–3 plain lines w/ the bolder target & real trade-off, then ask via `AskUserQuestion` / `ask_question` w/ `"Not now"` & 1-sentence rationale (NEVER closing prose; [owner-questions](owner-questions.md)).
   - **Forwarded thread / queue / Inbox brief (owner 17 Dec 2026 — Breakthrough-forcing framing):** do NOT default to timid incremental scope in `## Ambition`. State an **unconstrained 10x/100x or whole-class "impossible-looking" ceiling** (what an extraordinary result looks like if old human-effort assumptions vanished: native unified workflow, zero-friction automation, order-of-magnitude speed/quality jump) paired w/ a **first-principles feasibility spike** & measure-first harness, plus explicit permission to rethink architecture when a cleaner approach beats patching. On Inbox briefs, `intake.mjs lint` (CLI for Gemini/Codex + Claude `PreToolUse` launch hook) mechanically rejects missing, placeholder, copied-outcome, or timid `## Ambition` sections (narrow `Trivial:` / `Record-only:` exemption w/ reason allowed ONLY on non-`hard`/non-`astra` fits; [intake](intake.md)). NEVER weaken `## Outcome` accuracy or any stop.
2. **Measure-first harness:** name or make Step 1 a local, repeatable benchmark or eval measuring the **actual pain** on real-world shapes/traces (anonymized/sanitized in public repos; zero customer data, raw transcripts, or secrets) before bold iteration (why: proxy metrics cause agents to optimize the wrong path — e.g., measuring cold start when warm resume is slow).
3. **Explore-then-Extract & vertical PR splitting (for 10x speed, size, or architecture leaps):**
   - **Explore:** authorize a throwaway spike branch (e.g., Gemini flagship high on `TOKYO-BEANS/*` only w/ start check [gemini](gemini.md), or Claude `/goal` loop when budget & hooks allow [goal-runs](goal-runs.md) / [model-budget](model-budget.md)) to prove what is physically possible against the harness — even if the spike diff is huge or messy. Keep long optimization threads free of unrelated interjections (why: mid-run tangents make models stop early; use separate verifier/review passes instead).
   - **Extract & split to ship:** hand the working ceiling proof to a fresh pass (or cross-model teammate, [gemini-teaming](gemini-teaming.md)) to land ~80%+ of the win in small, clean, reviewable PRs. When a spike proves multiple independent wins or exceeds ~500–800 meaningful lines, split it into stacked or independent vertical PRs so each reviews fast & merges cleanly. NEVER merge an unreviewable exploratory mega-PR just because its benchmark passed.

## 2. Anti-over-engineering & review-bloat circuit breaker

Owner decision (10 December 2026): avoid the hyper-pedantic review death spiral (seen w/ Codex Sol/Astra reviews and repeated spec-lawyer rounds) where chasing contrived edge cases bloats small PRs 10x w/o real-world gain:

- **Real-reachability severity bar (non-security only):** reserve `critical`/`high`/`medium` non-security review findings for defects realistically reachable under the code's actual trust boundary & inputs (broken contracts, data loss, genuine regressions). Keep contrived or unreachable spec-lawyer edge cases on trusted/internal inputs at `low` (or omit). NEVER use this bar to dismiss, accept, suppress, omit, or downgrade **any** security finding — model judgement NEVER clears a security finding, & disputed security findings escalate to owner ([ci-releases](ci-releases.md), Stop #6).
- **3-round / 2x-diff circuit breaker:** if review-fix cycles hit 3 rounds (matching [ci-releases](ci-releases.md)'s 3-round budget) OR double a PR's original meaningful line count chasing edge cases rather than genuine bugs or security alerts, stop bolting on custom parser/adapter workarounds -> step back (global "rethink after 2 failures"), get a fresh angle from another provider's flagship via [codex-consult](codex-consult.md) (own `TOKYO-BEANS/*` work only, its checks hold; read-only, w/ failures & constraints; ask for its own design + file:line evidence, not a check of yours) & question the mechanism itself (owner 17 Dec 2026: "Have you considered switching model or ask for a new or different input? Instead of trying the same thing again and again, so attack it from a fresh angle?"; after 8 review rounds on 1 shell-text reader), answer non-blocking pedantry cleanly, simplify the boundary, or split into smaller vertical PRs. NEVER overrides the merge condition or Stop #6/#7: open `high`/`medium` non-security findings still need a fix or clean answer (disputed `high` after 2 replies -> owner), `low` non-security findings go to a follow-up PR ([fast-merges](fast-merges.md)), & any security finding still blocks.
- **No trivia stalls or unreadable walls:** NEVER pause mid-run to ask owner low-level internal implementation trivia, & keep closing explanations plain & forest-first ([owner-replies](owner-replies.md)).

## 3. Bug-history -> property tests, proofs, & evals

Turn past failures into permanent executable guards rather than prose notes alone:

- **Pure decision code, gates, parsers, validators:** mine fixed bugs & source-backed invariants (citing fixing commit or spec) from git history -> compile into reproducible [property tests](property-tests.md) (`fast-check`) & (where already approved) formal [Lean](lean.md) models/proofs.
- **AI reviewers, scanners, & agent workflows:** mine recurring misses & bad runs from archived logs/scorecards -> compile into offline replay eval harnesses w/ zero committed secrets or raw transcripts ([learning-loop](learning-loop.md)).

## 4. Safe complexity & flake purges

Periodically audit bloated test suites, dead shims, & redundant wrappers that slow feedback or add flakes:

- Measure per-file runtime, flake rate, & real invariant/coverage signal BEFORE deleting anything.
- Prune duplicate, timer-flaky, or type-redundant tests & dead layers ONLY when remaining checks prove equal or higher real signal. NEVER delete a failing or flaky test just to get a pass (fix or replace w/ a deterministic check proving `>=` signal first).
- **Hard boundary (NEVER cross):** NEVER weaken, silence, or delete any real security check, merge gate, required CI job, ruleset, Stack Atlas-managed file, property invariant, or approved visual check without explicit owner yes (global ground rules).

## 5. Lucid pushback (reality-checked, not blind delusion)

Ambition is NOT ignoring physics, security, or stops:

- Push back immediately w/ measured numbers & concrete trade-offs when a moonshot hits a real wall, costs money, or breaks a hard rule.
- All 7 global ground-rule stops (`SKILL.md` Ground rules: spend, unrecoverable deletion, live customer-facing visual check, access, first publication / messages / uninstalls / unvetted or `<24h` installs, security findings, rule/check weakening) hold unchanged during spikes & 10x pushes.
