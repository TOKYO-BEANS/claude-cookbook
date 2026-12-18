# Handoff: release-binary vets reach a real Spine pre-run verdict (2026-12-18)

Chat: "Spine: let release-binary vets pass the pre-run (Cargo.lock)" (T3 thread `mcp:launch:cc251ffef321094f66c782f776dec6357eec277564a00d8f6257dcac848daafe`), follow-up of "Cookbook: vet each install once (no duplicate scans)" (17 Dec 2026). No owner decision was asked in this job.

## What was wrong

Every release-binary vet (`binary-vet.sh` -> `pinned-sandbox.sh --cmd` -> `sandbox-run.mjs --vet`) stages the tag's lockfile (for example `Cargo.lock`) in `.vet-lock/` so Spine's one OSV pass can read it. Spine's manifest check could not parse a non-npm lockfile and returned `no-result` for it, so the pre-run never passed and the sandbox probe never started (uv 0.13.16 and mise 2026.12.9, 17 Dec).

## What changed

- Spine (4 landed Changes on 17 Dec 2026: `chg_768a52faf6e7`, `chg_9468847eb318`, `chg_76b026d4703d`, `chg_95943ad04abd`; record in Spine `handoff/2026-12-17-vet-binary-lockfile-scope.md`): with `--evidence-lock-dir`, a non-JS lockfile under `.vet-lock/` that OSV read packages from counts as OSV-only evidence and is not judged by the manifest check. JS lockfiles never qualify; without the flag nothing changes. Separately: a probe failure counts as `no-result` only when Docker created no container (`--cidfile`).
- Cookbook (this Change): `pinned-sandbox.sh --cmd` passes `--evidence-lock-dir` when it staged `.vet-lock/` (code being vetted that holds its own `.vet-lock/` is already refused there); `sandbox-run.mjs` accepts and forwards it; `sandbox-run.mjs` now runs Spine's vet CLI from `~/.local/share/spine/shadow-main` (landed code, kept current by the Spine Doctor) before the hand-kept `~/work/spine`, which was two landed fixes behind on 17 Dec.

## Verification (real vets, 18 Dec 2026, Spine code `shadow-main` `fdcc6d0`, Cookbook branch `t3/vet-evidence-lock-dir`)

Evidence: `~/.local/share/spine/evidence/2026-12-18-vet-binary-final/` (run script `after-run.sh`, per-folder `after-<name>.txt`, `after-<name>-spine-vet.json`, `after-times.txt`). Before-change reports: `~/.local/share/spine/evidence/2026-12-17-vet-binary-lockfile/old-out-*`.

| Folder | Manifest check before | Manifest check now | OSV | Verdict |
| --- | --- | --- | --- | --- |
| uv 0.13.16 (release binary) | `no-result` (`.vet-lock/Cargo.lock` not parsed) | `pass` (`.vet-lock/Cargo.lock` = evidence) | fail, 127 findings / 1806 packages (unchanged) | fail, probe not started |
| mise 2026.12.9 (release binary) | `no-result` (same) | `pass` (same) | fail, 22 findings / 1228 packages (unchanged) | fail, probe not started |
| @shopify/cli 5.2.5 (npm, control) | fail | fail (18 lifecycle install hooks) | — | fail |

All three still fail, on real findings, as before: no install moves. The 17 Dec hold on these three stays with the owner (`handoff/2026-12-17-hold-shopify-uv-mise-vetting-findings.md`).

Cookbook suite in Spine's sandbox: see this Change's checks.

## Outstanding

- No vet kind can start its container probe on the Spine host: user `agent` has no rootless Docker and no runner has a `vetting-sandbox` profile. Spine queue slice `spine-vet-probe-backend` (needs root through the laptop ops relay). Until then every vet that passes the pre-run ends `no-result` at the probe, which still blocks install.
- Go-module and Rust-crate source vets do not exist in Cookbook yet; a source tree holding its own `go.sum` / `Cargo.lock` stays `no-result` on purpose.
- AI review of `chg_f5dedb48a2b5`, low `rev_9d6522570797` (answered, not changed): the Spine Doctor can fast-forward `shadow-main` in the middle of a vet. A mixed-commit run fails or gives `no-result`, which blocks install either way. The report does not record which Spine commit vetted. A fix would pin a snapshot of that commit for the run and write its hash into the report. Medium `rev_7aa21ec5b01c` and low `rev_ad7c3bbae5e9` (missing negative tests) were fixed in the follow-up Change "Vetting test: the evidence flag stays off npm vets and --cmd runs without lockfiles". Red run with the flag forced on: 1319 pass, 3 fail; green: 1322 pass, 0 fail (`~/.local/share/spine/evidence/2026-12-18-vet-binary-final/cookbook-red-run.log`, `cookbook-green-run.log`).
- Spine slice `spine-vet-docker-start-signal`: a Docker failure after the container was created is labelled the package's failure instead of `no-result` (blocks either way).

## Dead ends

- Spine took 4 AI review rounds on one question: telling "the package's probe failed" apart from "Docker never ran it" (Docker error text, then a daemon `/_ping`, then exit 125). After the third failed approach it was redone from scratch with `--cidfile` (Docker writes the container id only once a container exists); the remaining post-create case went to slice `spine-vet-docker-start-signal` instead of a fifth variant.
- Waiting for `shadow-main` to carry the landed flag took about an hour: the Spine Doctor does not heal a checkout again within 60 min of a successful heal. Owned by the Spine Doctor follow-up chat ("Spine: retire health-watch + daily duplicate-work Doctor check"); that chat fast-forwarded `shadow-main` by hand at about 00:25 UTC on 18 Dec.
- The first Cookbook submit (`chg_fd67e05c975f`) was ejected: this handoff lacked the "Outstanding" and "Dead ends" parts that `cookbook-check` requires, and the submit ran even though the pre-push check had already failed. Resubmitted after the fix, with submit gated on a green pre-push check.
