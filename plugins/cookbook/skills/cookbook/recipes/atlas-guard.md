# Code scanning (Spine Atlas Guard)

**Spine Atlas Guard** (`packages/atlas-guard/`, `packages/runner/src/atlas-guard.ts` in `TOKYO-BEANS/spine`) owns SAST and secret push-gating for all `TOKYO-BEANS/*` repos (CodeQL, GHAS, and Depot CI retired under owner Stop #1 cutover, 17 Dec 2026).

- **Atlas Guard Change-Gate (SAST):** built-in uncacheable `'atlas-guard'` runner plugin. Combines deterministic YAML rules + zero-dep JS/Python/Liquid/regex analyzers + raise-only AI Security Auditor (subscription-only Claude Opus `high` -> locked-down Gemini 4 Neon `high` failover), outputting SARIF 2.1.0 (`56/56` historical CodeQL recall, `<3 s` cached median).
- **Raise-only AI invariant:** AI NEVER dismisses, accepts, suppresses, or clears deterministic findings; model judgement never clears a security finding (Stop #6).
- **Atlas Guard Push-Gate (secrets):** `packages/atlas-guard/src/push-gate.mjs` + `rules/gitleaks-org.toml` (suppression-resistant, fail-closed on every push/Change). Push blocked on fake test value -> only owner-approved exact literal rules/exceptions; real secret -> rotate, NEVER bypass.
- **Pre-approved synthetic vulnerable test fixtures (owner 9 Dec 2026):** ONLY inside benchmark fixture dirs explicitly pre-approved in a repo's `CLAUDE.md` (intentionally vulnerable security-scanner benchmark suites), adding new synthetic vulnerable fixtures needs no exclusion re-ask. Every real app, library, or script finding ALWAYS stops for owner.
- **No ignore-file silencing:** NEVER add scanner ignore files or inline suppressions to get a Change through. Fix findings in the Change or escalate to owner.
