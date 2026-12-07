# fast-check: property-based testing added to the stack

**What changed.** Owner yes (7 December 2026, in the chat that weighed Lean, thread `a9dc2691-dd8f-40ba-a6e5-111a9929960f`): add property-based testing with fast-check and use it first on the release policy. Before this, none of the 12 repositories had a property test.

- `plugins/cookbook/catalog.json`: new tool `fast-check` (npm, `dubzzz/fast-check`, MIT, trial). Its one part is `installed: none`, `feed: none`: it is an exact-pinned dev dependency in a repository's lockfile, so Dependabot moves it, not the update check.
- `plugins/cookbook/skills/cookbook/SKILL.md`: one map row under Check, "Rule that must hold for every input (small pure decision code, costly if wrong)", owner fast-check, fallback example tests. SKILL.md is 13,305 of 14,000 bytes.
- New page `recipes/property-tests.md`: when to write one (all three: small pure decision code, a rule for every input that can be stated without re-implementing the code, a costly wrong answer), when not (glue to outside services, UI, a rule that only restates the code, one known bug), rules come from a source and are never invented, a broken rule is a finding and the property is never weakened, valid-first generators and a reach count, fixed seed and stated run count in the gate, model-based commands for stateful code, the install line, the vetting record.
- `plugins/cookbook/compression-manifest.json`: the two changed pages only (`--init-manifest` rewrites every entry's date, so the other 126 entries were kept as they were).

**Verification.**
- Pre-install gate (`recipes/connecting.md`), 7 December 2026: `pinned-vet.sh fast-check fast-check 4.11.0` with `npm_config_before` 24 hours back resolved fast-check 4.11.0 (published 21 November 2026) and pure-rand 8.4.2, no install scripts. OSV-Scanner read 2 packages, 0 advisories; Gitleaks 0 findings; Trivy read 1 lockfile, 0 vulnerabilities, 0 secrets. Depot sandbox run 1 (install with scripts on): asked only `registry.npmjs.org`, wrote no file outside the project, left no process, USD 0.0019. fast-check has no command, so that run started nothing; run 2 (`pinned-sandbox.sh --cmd`) ran it for real: a true rule passed 200 runs, a false rule was caught, no network call, USD 0.0026.
- Independent semantic audit of the new page against its plain-English original (`cookbook:reader`): 1 medium (the owner stop for weakening a property was written as an arrow inside the reason) and 4 low findings (a comma for "in", an undated "Before:", the shorthand "Check reach", the map row without "costly if wrong"); all five fixed.
- `node scripts/check.mjs --room`: passed, context-density check 128 files, 0 errors, 0 drift, 0 needing audit. Full `npm test` in a Depot sandbox and CI: see the pull request.

**Outstanding.**
- Property tests for `release-policy.mjs` in TOKYO-BEANS/release-maintenance: chat `mcp:launch:bf151ebb35f1f9709518064309a1a6bd399090c09c9bf5218b097eb21f90a6dc`. That repository has no `package.json` and its CI test job installs nothing, so installing fast-check there needs a hand CI edit: an owner question, asked in that chat on 7 December 2026 (install there, or run the properties in release-verifier against the byte-identical vendored copy).
- TOKYO-BEANS/release-verifier: `vendor/release-policy.mjs` is byte-identical to the source today (sha256 `5f7a88d7736d4f75…` on both, release-maintenance `b4baf07`, release-verifier `25d6abf`); its CI checks the copy against `vendor/manifest.json`. A vendor sync follows only if a finding changes the policy.
- Next jobs, each its own chat, after the release policy tests merge (updated brief, 7 December 2026): property tests for Spine core (`packages/core/src/proof.ts`, `packages/core/src/queue.ts`, rules from `docs/architecture/spine-core.md`), then a Lean trial on Spine core in a Depot sandbox only. Adopting Lean is the owner's decision.
- The catalog part can become `installed: project` once a repository holds the dependency, if the update check should read its version; today Dependabot covers it.

**Dead ends.**
- `pinned-vet.sh` needs an install folder with a `package.json`: a temporary `~/.local/share/fast-check/package.json` was written for the run and removed after it, as `recipes/pinned-copies.md` says for a first copy.
- The sandbox step starts a package's command with `--version`; a library has none, so run 1 shows the install only. The `--cmd` form with `NODE_PATH=$PWD/packages` runs a library from the unpacked copy.
- `context-density-check.mjs --init-manifest` sets `audited: true` and today's date on every entry, not only the changed ones. Used here only to compute the two changed entries.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-07-fast-check/` on the laptop: `pinned-vet.log`, `sandbox-install.log`, `sandbox-real-run.log`, `package-lock.json` (the vetted lockfile), `property-tests.original.md` (the plain-English original the audit compared). Scanner reports: `~/.local/share/vetting/fast-check-4.11.0/out/`. Release check log: the `sa-release` run after merge.
