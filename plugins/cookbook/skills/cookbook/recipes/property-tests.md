# Property tests (fast-check)

Property test = rule stated once, checked on many generated inputs; breaking input is shrunk to smallest one that still breaks it. Tool: `fast-check` (`dubzzz/fast-check`, MIT, npm, 1 dependency `pure-rand`), exact-pinned `devDependencies` entry per repo, runs inside `node --test` (no extra runner). Owner yes 7 December 2026: trial, first use = release policy (`release-policy.mjs` in release-maintenance). Before 7 December 2026: 0 of 12 repos had a property test.

- **Write one ONLY when all 3 hold:**
  1. Small, pure decision code: same input -> same output; no network, disk or clock (time passed as argument).
  2. A rule must hold for EVERY input & is statable w/o re-implementing the code. Rule shapes: "never X when Y"; "result ignores key order / list order"; "same input, same result"; "never throws on any JSON value"; "encode -> decode gives input back"; "adding irrelevant data never changes verdict"; "worse evidence never gives better verdict".
  3. Wrong answer is costly: gates & verdicts (release policy, merge condition, 24h install age rule), money, permissions, parsers & validators of outside input.
- **Do NOT write one for:**
  - Glue to outside services (GitHub, Cloudflare, Wix, Shopify) (why: bugs live in service behaviour, which generated input does not show) -> example tests + real-call proof.
  - UI, pages, theme code -> visual check.
  - Code whose only statable rule is "output equals what code computes" (why: test re-implements code, proves nothing).
  - One known bug -> plain failing example test first ([debugging.md](debugging.md)).
- **Rules come from a source, NEVER invented:** take each rule from spec, contract doc, existing tests or code's stated intent; name source beside property (why: wrong rule passes or fails for wrong reason; rule that forgets a condition gets "checked" just the same).
- **Broken rule = finding:** keep shrunk counterexample as plain example test (fails first) -> fix code via normal PR. NEVER weaken property or narrow its generator to get a pass (why: same as weakening a check, which needs the owner's yes).
- **Adds to example tests, NEVER replaces them** (why: examples document known cases & past bugs; properties cover inputs nobody thought of). Mine fixed bugs & source-backed invariants (citing fixing commit/spec) from repo git history into properties continuously for pure decision code ([ambitious-execution](ambitious-execution.md)).
- **Generators:**
  - Build valid input first (passes validator), then properties that damage 1 field at a time (why: fully random input almost never gets past first validation line -> deeper rules never run).
  - Check what generator reaches: count how often each outcome (verdict, branch) occurs (`fc.statistics` or a counter). Outcome at 0% of runs = untested, NOT passing.
- **Reproducible runs (CI is a gate):**
  - CI: fixed `seed` & stated `numRuns` (why: random red on unrelated PR blocks merges & teaches reruns). Default 100 runs; pure code under 1 ms: 1000+.
  - Failure output names `seed`, `path` & shrunk counterexample -> replay w/ `{ seed, path }`, then add as example test.
  - Fresh seeds ONLY in separate non-gating run (local or scheduled), NEVER in required check.
  - No `Date.now()`, network or disk inside a property.
- **Stateful code (queue, state machine):** model-based commands (`fc.commands`, `fc.modelRun`): simple model & real code get same random command sequence; invariants checked after each step.
- **Install:**
  - `npm install --save-dev --save-exact --ignore-scripts --before=<now minus 24 h> fast-check@<version>`.
  - Spine CI runs offline from vetted immutable `:ro` volumes; Spine Dep Watch moves version (Safe Chain & Dependabot retired 17 Dec 2026).
  - Repo w/o `package.json`: adding one + CI install step = hand CI edit -> owner first ([ci-releases.md](ci-releases.md)).
  - Shipped code NEVER imports `fast-check` (tests only).
- **Vetted 7 December 2026:** `fast-check` 4.11.0 (published 21 November 2026) + `pure-rand` 8.4.2. OSV-Scanner: 2 pkgs, 0 advisories; Gitleaks: 0 findings; Trivy: 0 vulns, 0 secrets; no install scripts. 2 Depot sandbox runs: install asked only `registry.npmjs.org`, wrote no file outside project, left no process; real run (true rule passed 200 runs, false rule caught) made no network call. Evidence: `~/.local/share/vetting/fast-check-4.11.0/out/`.
