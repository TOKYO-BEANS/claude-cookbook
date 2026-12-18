# 18 December 2026: each vet runs one pinned Spine checker commit and names it in the report

Queue item `pin-checker-version-per-run` (T3 chat "Cookbook · pin checker version per run", launched by the Chief of Staff coordinator). No owner decision was asked in this job.

## What was wrong

`sandbox-run.mjs --vet` started Spine's vetting CLI straight from a live checkout (`~/.local/share/spine/shadow-main` first), which the Spine Doctor fast-forwards on its own schedule. Spine's CLI imports some modules late (`snapshot-copy.ts`, `bridge/shared.ts`), so a fast-forward during a run could mix two commits in one run, and the report did not say which commit ran (AI review `rev_9d6522570797`, in `handoff/2026-12-18-vet-evidence-lock-dir.md`, section "Outstanding").

## What changed

- `plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`: new `pinCheckerSnapshot()` reads the checkout's commit once (`git rev-parse HEAD^{commit}`), checks that the CLI is tracked at that commit, copies exactly that commit (`git archive <commit>`, tracked files only) into a private `spine-checker-*` temp folder, makes it read-only (links are never followed), and the run starts the CLI from that copy. The copy is removed after the run.
- The commit is printed as `SANDBOX checker: Spine <commit> from <repo> (read-only copy of that commit)` (so `pinned-sandbox.sh` shows it) and written into the kept report (`--report`) as `checker: { repo, commit, snapshot }`.
- Fail-closed: no git repository, untracked CLI, no commit, a failed archive or unpack, or a pin without a commit stops the run before it starts (`SANDBOX-RUN: not started: no result (unknown checker provenance ...)`, exit 75). A pass is also withheld if the recorded commit is missing at the end.
- The process launcher is now the exported `spawnSpineVet` (same code), so tests can run a real fixture checker.
- Recipe `vetting-sandbox.md`: one bullet "Pinned checker".
- `handoff/2026-12-18-checker-version-queue.md`: names the source file and review id (AI review low `rev_a70d36dcfe40` on Change `chg_6a4349b6ecea`).

## Verification

- Reproduced first with two local fixture commits (`scripts/sandbox-run.test.mjs`, "a checker checkout that moves mid-run"): the fixture CLI imports one helper at start, waits, the test commits a new revision in the checkout, then the CLI imports a second helper. Run in place, the run reported revisions `A` and `B` (mixed). Pinned, the same move gives `A2`, `A2`, the report names commit `A2`, and the next run reports `C` (sees the update). No `spine-checker-*` folder is left.
- "pinCheckerSnapshot copies one commit read-only ...": an uncommitted edit in the checkout is not in the copy, the copy refuses writes, and a CLI outside git or untracked throws "unknown checker provenance".
- "no pass without a known checker commit": four bad pins (throws, empty commit, `HEAD` instead of a hash, none) all end exit 75 and the CLI never starts.
- Real Spine CLI, load only (no package vetted): pinned `shadow-main` commit `771926a40beb` in 206 ms, `--help` exit 0 and `packages/runner/src/index.ts` imported from the copy. `shadow-main` itself moved from `0c7d8017` to `771926a4` during this session, the case this fixes.
- Cookbook suite in Spine's sandbox and the Change checks: see this Change. The release check after landing writes to the release-maintenance ledger.

## Outstanding

- When the Spine shadow runner socket is configured, the container step runs in Spine's long-running command-runner daemon, whose own commit is not recorded; only the CLI commit is pinned. Not active on the Spine host today (no `vetting-sandbox` profile; Spine slice `spine-vet-probe-backend`).
- The work queue has no other ready item after this one.

## Dead ends

- Recording the checkout's head after the run would name the newer commit even when the older one ran (noted in the queue handoff); the copy is taken before the run instead.
- A `git worktree` per run was not used: it writes into the checkout's `.git`, which the Spine Doctor also manages.

## Evidence

The proofs are the three new tests in `scripts/sandbox-run.test.mjs` (they build their fixture repositories in a temp folder and remove them) and this Change's checks. Source finding: `handoff/2026-12-18-vet-evidence-lock-dir.md`, "Outstanding", `rev_9d6522570797`. Queue entry: `docs/work-queue.json`, item `pin-checker-version-per-run`.
