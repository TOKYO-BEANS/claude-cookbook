# Lean (model and proofs as a CI check)

Lean 4 (`leanprover/lean4`, Apache-2.0) = proof assistant & programming language. 1 use in our stack: Lean model of small decision code + proved rules about model + comparison run checking on every change that model & real code give same answer to same commands. Owner yes 8 December 2026 (answer "Option 1 and option 2" to "Shall we add Lean? TypeScript stays the running code. The Lean model, its proofs and the side-by-side comparison run in Depot CI on every core change"): trial. First & only use: Spine core promote gate & queue table (`packages/core/lean/` in TOKYO-BEANS/spine, Depot CI job `lean-core` runs `packages/core/lean/check.sh`). Running code stays TypeScript. Lean as running code (rules compiled from Lean, called from Node) = separate owner decision, NOT covered by this yes.

- **Where it runs:** Depot CI & Depot sandboxes ONLY. NEVER install on laptop or Spine server (why: owner's yes covers CI check only; unpacked release is 3.1 GB).
- **Use ONLY for:** small, pure decision code where wrong answer is costly & rules are written in a source (spec, contract doc, code's stated intent). Property tests first ([property-tests.md](property-tests.md)); Lean comes after & adds proof for EVERY input where property tests check many. NOT for glue to outside services, UI or storage.
- **Install in CI:**
  - `curl` release archive `lean-<version>-linux.tar.zst` from GitHub release of `leanprover/lean4`; pin version & archive SHA-256 (must equal digest GitHub shows for the asset); ONLY a release published >24 h ago.
  - NEVER elan (why: downloads whichever toolchain a `lean-toolchain` file names, checks no checksum we pinned).
  - NEVER Mathlib (why: model does not need it; large).
  - No package manager takes part: job installs nothing via npm or pip.
- **A check must contain all 5, else green run says nothing:**
  1. No `sorry`, `admit`, `native_decide`, own `axiom`, `unsafe`, `opaque`, `implemented_by` or `extern` in model & proof files; no build warning.
  2. Canary file w/ false claims Lean must refuse; Lean accepts it -> run fails.
  3. Axiom audit: `#print axioms` for main theorems shows ONLY `propext`, `Classical.choice`, `Quot.sound`.
  4. Comparison w/ real code on fixed seed & stated case count, w/ list of answers random cases must reach. Answer that never comes up = untested, NOT passing.
  5. Mutant: copy of model w/ 1 rule changed must disagree w/ real code; still agrees -> comparison does not test that rule.
- **Broken proof or model/code disagreement = finding:** one of the two is wrong, or model must follow a rule change -> fix via normal PR. Rule changed in code -> changed in model in SAME PR. NEVER weaken a theorem, remove a canary, shorten list of answers to reach, or change seed to get a pass (why: same as weakening a check, which needs the owner's yes).
- **State limits in model file:** what is not modelled & what is not proved (why: else green check is read as more than it is).
- **Vetted 8 December 2026:** Lean 4.36.0 (published 16 November 2026), archive SHA-256 `2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb`.
  - `binary-vet.sh` stops on archive's 13 library links (all point inside archive) -> 3 scanners run by hand w/ its flags on unpacked release & source tag.
  - OSV-Scanner: exit 128, no package sources found, in both = NO result, NOT clean.
  - Gitleaks: 25 `generic-api-key` matches in release, 28 in source tag, every one in Lean source text.
  - Trivy: release 0 vulnerabilities, 0 secrets (0 language files parsed); source tag 3 misconfigurations in `.gitpod.Dockerfile` (file not in release).
  - Read by hand: release ships OpenSSL 3.6.0 as static libraries (known CVEs: 3 high, 10 moderate, 48 low, all fixed by 3.6.5) & zlib 1.2.11 (CVE-2018-25032, CVE-2022-37434), used by bundled linker. Lean's own programs & the model program we build hold no OpenSSL code.
  - Depot sandbox run: install asked only `github.com` & `release-assets.githubusercontent.com`; run made no connection, wrote no file outside project, left no process.
  - Owner accepted these findings 8 December 2026 for Lean 4.36.0, for CI check in Depot ONLY. Records: `~/.local/share/vetting/lean-4.36.0/` on Spine server.
- **Update:** new version = new vetting (3 scanners + Depot sandbox run) on release >24 h old. Any finding -> owner accepts THAT version's findings before use, even if they match those accepted for 4.36.0. Then version & SHA-256 change in using repo's check script via PR there. NEVER a release candidate.
- **Measured (2 vCPU):** download 2-5 s, unpack 3.3 s, build of model & proofs 3.3 s, whole Spine check 19 s.
