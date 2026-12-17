# 17 December 2026: install vetting scans each file once per scanner (no duplicate Gitleaks / OSV runs)

**Owner's words (17 December 2026, Inbox chat "OSV and Trivy scanner use", thread c5a7c53d-74c4-4332-b3a0-8929d2b3224c, in order; dispatched to chat "Cookbook: vet each install once (no duplicate scans)"):**

> are we still supposed to use these two OVS and Trivy?
> Gitleaks? so we did not build our own ? you are not still trying to use the old setup are you?
> waste time? runs more than it needs o? thats a huge issue?

The last came after Inbox said the install-vetting flow runs some scanners twice.

**Answer in plain words.** Yes, OSV-Scanner, Gitleaks and Trivy are still the scanners we vet outside code with; what we built ourselves is Spine's hardened vetting sandbox around them (`TOKYO-BEANS/spine` `packages/runner/src/vetting-sandbox.ts`). The old setup was partly still running: `pinned-vet.sh` and `binary-vet.sh` ran their own Gitleaks and OSV-Scanner, and then Spine's pre-run ran both again on the same files. Measured cost: about 8 seconds per vetted update (not huge, but pure waste), and the two copies were not equal: the local Gitleaks was weaker (default path skips, no `--ignore-gitleaks-allow` in the npm script) and Spine's OSV could not read release binaries.

**What changed.**

- Spine Change `chg_ca894e2bd6fb` (landed, mirror `f1fe6eb`): the vetting pre-run's OSV-Scanner pass uses `--x-plugins lockfile,sbom,directory,go/binary,rust/cargoauditable` (reads release binaries too) and reports per-file package counts (`osv.sources`). Its 2 AI review findings (rev_4966bac92bc1 medium: path naming in `sources`; rev_8313e6aef101 low: a file read by two plugins counted twice) are fixed in a follow-up Spine Change (title "Vetting OSV sources: keep in-tree ..dirs, mark outside paths, count each file once").
- One owner per scanner: Gitleaks and OSV-Scanner run ONLY in Spine's pre-run; Trivy ONLY in the vetting scripts (Spine's `--include-trivy` stays off: it has only `fs` mode and treats 0 targets as no result, which would newly block binaries like mise).
- `sandbox-run.mjs --report <file>` keeps Spine's JSON report (outside the `--vet` folder, never through a link, earlier file removed first). `pinned-sandbox.sh` writes it to `<vetting folder>/out/spine-vet.json`.
- New `stack-updates/scripts/vetting/vet-summary.mjs` prints the same `OSV:`, `GITLEAKS:`, `TRIVY:` and `BINARY` lines as before from that report and `trivy.json`; exit 3 on any missing report, as before.
- `pinned-vet.sh` and `binary-vet.sh` no longer run `osv-scanner` or `gitleaks` (nor make the `copy/packages` copy for Gitleaks). `pinned-sandbox.sh` refuses a release that brings its own `.vet-lock/` (it could pose as the tag lockfile Spine's OSV reads).
- Recipes: `vetting-sandbox.md` (new "1 scan/file/scanner" rule), `vetting-sandbox-report.md`, `security.md`, `connecting.md`, `cloud-browser-setup.md`, the map in `SKILL.md`, `stack-updates/SKILL.md`. Independent wording audit (cookbook:reader): passed; its 1 medium and 2 of 3 low findings were applied; the third is listed under Outstanding.

**Verification.**

- Time, before (each scanner, both copies, real folders):

  | Folder | local OSV | local Gitleaks | local Trivy | Spine pre-run (Gitleaks + OSV) | duplicate cost |
  | --- | --- | --- | --- | --- | --- |
  | Shopify CLI 5.2.5 (npm) | 0.89 s | 7.13 s | 0.51 s | 9.93 s | 8.0 s |
  | uv 0.13.16 (binary) | 7.11 s | 1.29 s | 0.67 s | 4.59 s | 8.4 s |
  | mise 2026.12.9 (binary) | 5.81 s | 1.75 s | 0.71 s | 5.82 s | 7.6 s |

  After: scans are Trivy (0.5 to 0.7 s) + Spine pre-run with binary plugins (Shopify 8.38 s, uv 4.84 s, mise 5.27 s): about 8 s saved per vetted update. Whole new script runs, start to end: uv 10.8 s, mise 20.1 s, Shopify 40.2 s (npm resolve and unpack included).
- Same findings before and after (unique package + advisory pairs; Gitleaks rule + file + line): uv OSV 43 = 43, mise 22 = 22 (incl. HIGH gix GHSA-q54r-jf2p-rfr2), Shopify OSV 0 = 0 and Gitleaks 6 = 6 at the same lines; packages read: uv 1,806 (each binary 533 + Cargo.lock 740), mise 1,228, Shopify 82, equal to the old local copy. Trivy unchanged (uv 2 MEDIUM, others 0). No difference, so nothing for the owner under stop 6. The 3 held updates stay held (exit 1: Spine pre-run fail, as on 17 Dec).
- Planted proof through the new path (`plant.sh`): random fake AWS key + GitHub token in a package, lodash 4.17.20 lockfile: `gitleaks=fail (findings=3)`, `osv=fail (scanned=1, vulns=4)` (2 high), Trivy 4; run exit not 0.
- Tests: `scripts/vetting.test.mjs` 43/43, incl. new `each scanner runs once per vetting run, npm and binary alike` (replay: fails if any local Gitleaks/OSV runs or either runs twice), `Gitleaks findings from Spine's pre-run are printed as before, grouped by rule and file`, `a release that brings its own .vet-lock/ is no result: it could pose as the tag lockfile`; `scripts/sandbox-run.test.mjs` new `--report keeps Spine's report (pass or fail) outside the --vet folder, and removes an earlier one first`. Full suite in Spine's sandbox: `# tests 1281`, `# pass 1279`, `# fail 0`, 2 unrelated skips.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-17-vet-once/`: `measure.sh` and `before-*/` (before timings and reports), `osv-plugins-probe.sh`/`.txt` (Spine OSV with and without binary plugins), `spine-after-*/`, `after-run.sh`, `after-times.txt`, `after-*.txt` and `after-*-spine-vet.json` (new scripts end to end), `finding-compare.txt`, `plant.sh`/`plant.txt`, `old-out-*/` (the 3 folders' reports from the 17 Dec 04:00 run). Spine Change `chg_ca894e2bd6fb`; Spine handoff `handoff/2026-12-17-vet-osv-binary-plugins.md`.

**Outstanding.**

- Spine: `runManifestVettingCheck` returns `no-result` for every binary vet that stages a `Cargo.lock` in `.vet-lock/` (non-npm lockfile not parsed), so a release-binary vet cannot pass Spine's pre-run and its container probe never starts. Owner: Spine. Clears with a Spine Change that inspects or scopes non-npm lockfiles used only as OSV evidence. Logged in Spine `handoff/2026-12-17-vet-osv-binary-plugins.md`.
- `pinned-sandbox.sh` prints "SANDBOX: no result (exit 1)" when Spine's pre-run found something (a fail, not a no result). The exit code is right; the wording misleads. Small Cookbook follow-up.
- `recipes/artcraft.md` update flow still scans source locally with Gitleaks and OSV before its Spine sandbox run, which may scan the same files again; not checked here (its staged folder may differ from the scanned source).
- Left on disk: `~/.local/share/vetting/vetonce-plant-1.0.0` (the planted proof folder; random fake keys, never real), removable any time.

**Ambition check, not done and why.** Running the three scanners in parallel would save at most about 1.5 s per vet (Gitleaks dominates); caching by file hash cannot hold for OSV and Trivy (advisory databases change daily) and Gitleaks alone saves 1 to 7 s only on an unchanged re-vet, which stack-updates rarely does (each vet is a new version). Neither was worth its risk against the 8 s won here.

**Dead ends.** First Spine submit lacked `--title`/`--intent`; the second ended on the `--wait` time limit while the Change was still queued (polled to `landed`, no resubmit).
