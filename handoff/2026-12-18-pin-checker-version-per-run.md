# 18 December 2026: each vet runs one pinned Spine checker commit and names it in the report

Queue item `pin-checker-version-per-run` (T3 chat "Cookbook · pin checker version per run", launched by the Chief of Staff coordinator). No owner decision was asked in this job.

## What was wrong

`sandbox-run.mjs --vet` started Spine's vetting CLI straight from a live checkout (`~/.local/share/spine/shadow-main` first), which the Spine Doctor fast-forwards on its own schedule. Spine's CLI imports some modules late (`snapshot-copy.ts`, `bridge/shared.ts`), so a fast-forward during a run could mix two commits in one run, and the report did not say which commit ran (AI review `rev_9d6522570797`, in `handoff/2026-12-18-vet-evidence-lock-dir.md`, section "Outstanding").

## What changed

- `plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs`: new `pinCheckerSnapshot()` reads the checkout's commit once (`git rev-parse HEAD^{commit}`), checks that the CLI is tracked at that commit, copies exactly that commit (`git archive <commit>`, tracked files only) into a private `spine-checker-*` folder (under `~/.local/state/spine-checker-copies`, mode 0700, since the fourth Change), makes it read-only (links are never followed), and the run starts the CLI from that copy. The copy is removed after the run.
- The commit is printed as `SANDBOX checker: Spine <commit> from <repo> (read-only copy of that commit)` (so `pinned-sandbox.sh` shows it) and written into the kept report (`--report`) as `checker: { repo, commit, snapshot }`.
- Fail-closed: no git repository, untracked CLI, no commit, a failed archive or unpack, a pin without a commit, or a copy folder that is a link, not this user's own, or below a folder other users can write (the fourth Change) stops the run before it starts (`SANDBOX-RUN: not started: no result (unknown checker provenance ...)`, exit 75).
- The process launcher is now the exported `spawnSpineVet` (same code), so tests can run a real fixture checker.
- Recipe `vetting-sandbox.md`: one bullet "Pinned checker".
- `handoff/2026-12-18-checker-version-queue.md`: names the source file and review id (AI review low `rev_a70d36dcfe40` on Change `chg_6a4349b6ecea`).

## Verification

- Reproduced first with two local fixture commits (`scripts/sandbox-run.test.mjs`, "a checker checkout that moves mid-run"): the fixture CLI imports one helper at start, waits, the test commits a new revision in the checkout, then the CLI imports a second helper. Run in place, the run reported revisions `A` and `B` (mixed). Pinned, the same move gives `A2`, `A2`, the report names commit `A2`, and the next run reports `C` (sees the update). No `spine-checker-*` folder is left.
- "pinCheckerSnapshot copies one commit read-only ...": an uncommitted edit in the checkout is not in the copy, the copy refuses writes, and a CLI outside git or untracked throws "unknown checker provenance".
- "no pass without a known checker commit": four bad pins (throws, empty commit, `HEAD` instead of a hash, none) all end exit 75 and the CLI never starts.
- Real Spine CLI, load only (no package vetted): pinned `shadow-main` commit `771926a40beb` in 206 ms, `--help` exit 0 and `packages/runner/src/index.ts` imported from the copy. `shadow-main` itself moved from `0c7d8017` to `771926a4` during this session, the case this fixes.
- Cookbook suite in Spine's sandbox and the Change checks: see this Change. The release check after landing writes to the release-maintenance ledger.

## Follow-up Change: AI review of `chg_2490494020cd` (5 findings)

- Medium `rev_6f3070dc4cc2`: through a command-runner socket (`SPINE_COMMAND_RUNNER_SOCKET`, or the detected shadow runner) the container step runs in Spine's long-lived daemon, whose commit is not recorded. Fixed: such a run now does not start (`no result (unknown checker provenance: the Spine command-runner daemon ...)`, exit 75). Socket mode is not active on the Spine host today. Test "a command-runner socket run does not start: the daemon's commit is not recorded".
- Medium `rev_946ef62f25a1`: the end-of-run "withhold a pass" branch could not be reached (the commit is checked before the run and nothing changes it), so it was removed and the wording above corrected; the test is renamed "no pass without a known checker commit: the run never starts". New test "pinCheckerSnapshot: a failed archive or unpack leaves no copy; stale copies of killed runs are swept" covers a failed unpack and a failed `git archive` (missing blob).
- Medium `rev_45c1605e97ea` (runtime files missing from the copy): Spine's checker has no npm dependencies (no root `package.json`, no bare imports in the vet path). Pre-run-only check of the pinned copy on a local fixture folder (no outside package, nothing installed; the container step cannot start on the Spine host anyway: no rootless Docker, see `handoff/2026-12-18-vet-evidence-lock-dir.md`): `SANDBOX checker: Spine 72688d3d6795 ...`, pre-run manifest pass, Gitleaks pass, OSV `no-result` (the fixture has no package list), exit 75, report `checker.commit` set, no copy left. Evidence: `~/.local/share/claude-cookbook/evidence/2026-12-18-pin-checker/` (`sandbox.log`, `spine-vet.json`); fixture `~/.local/share/vetting/pin-checker-fixture-20261218/`. If the checker ever needs an untracked file, the run fails closed: test "a pinned checker that needs an untracked dependency fails closed instead of reading it from the checkout".
- Low `rev_7c53c6569841`: copies left by a killed run are now swept at the next pin once older than the longest possible run (3600 + 360 + 600 s), this user's only, never through a link.
- Low `rev_e83ce3252463`: the test wait for the fixture start now fails after 30 s or as soon as the run ends.

## Third Change: AI review of `chg_a63d519587c1` (5 findings)

- Medium `rev_2b97214543ae`: copies sat in shared `/tmp`, and Node looks up a bare import in every ancestor's `node_modules`, so a planted `/tmp/node_modules` could have been loaded. Fixed: copies go under a private folder (created 0700, must be this user's own real folder, else the run does not start); the fourth Change moved it to `~/.local/state/spine-checker-copies` and checks every ancestor. Test "checker copies go to a private folder of this user, never shared /tmp".
- Low `rev_c75d128bccfc`: the fixture run is now described as a pre-run-only check (above).
- Low `rev_6ad2ab85120a`: Evidence lists every new test by its current name.
- Low `rev_fb6f8a5efa58`: the socket refusal is now also tested through `SPINE_COMMAND_RUNNER_SOCKET`.
- Low `rev_a7023b8334a5`: the main path no longer passes socket options to `buildSpineVetArgs`; the function keeps its socket branch (and its own test) for the day the daemon's commit is recorded. The recipe's "missing Spine runner/socket" line is about the rootless Docker socket Spine reports, which still holds.

## Fourth Change: AI review of `chg_33ab5b5266e0` (4 findings)

- Medium `rev_1b473543f7a6`: only the copy folder itself was checked, not its ancestors. Fixed: `privateChainProblem` walks the real path up to `/`; every folder must belong to root or this user and be writable by no one else, else the run does not start. `~/.cache` on the Spine host is 775 (group-writable), so the folder moved to `~/.local/state/spine-checker-copies` (chain `/` 755 root, `/home` 755 root, `/home/agent` 750, `.local` 755, `state` 755). The empty `~/.cache/spine-checker-copies` from the third Change's run is left in place (empty, harmless).
- Low `rev_a2f8e4ab8f13`: the fail-closed list above names the copy-folder cases.
- Low `rev_f62b00dee382`: each pin also sweeps this user's stale `spine-checker-*` copies from `/tmp` left by the first two versions.
- Low `rev_860d3eaa8431`: test "checker copies go to a private folder of this user, never shared /tmp" now pins into an injected private folder, refuses a linked folder through `main` (exit 75, CLI never started), refuses the real shared `/tmp`, and checks the ancestor rule on fake folder data.

## Fifth Change: AI review of `chg_0de866acb02a` (3 findings)

- Medium `rev_ae5eb18b1de2` (answered, not changed): the ancestor rule refuses group-writable folders even under user-private groups (umask 002). Kept strict on purpose: a refusal stops the vet with exit 75 and names the folder, so it can never wrongly pass, while accepting group write needs a group-membership check, and tightening a home folder's mode on the fly would be an access change made silently by a vet run. The Spine host chain passes as is (`/` 755 root, `/home` 755 root, `/home/agent` 750, `.local` 755, `state` 755).
- Low `rev_49db89101d12`: the laptop chain is now an Outstanding item below.
- Low `rev_7bab01c68429`: the old-`/tmp` sweep folder is injectable (`legacyTmp`); the test points it at a fixture folder and checks that a stale copy there is removed, so the suite no longer touches the host's `/tmp`.
- Review loop stop: five rounds (5, 5, 4, 3 findings, then this); later rounds are edge cases, not repeats. Any further low is recorded, not chased; a further medium that widens the threat model is answered here.

## Outstanding

- Laptop (`/home/mk`): check that the `~/.local/state` chain passes (owned by root or `mk`, not writable by group or others), e.g. `stat -c '%n %a %U' / /home /home/mk /home/mk/.local /home/mk/.local/state`. Not reachable from the Spine host in this job. Until then a laptop vet may stop with exit 75 "is not private: <folder> can be written by other users": that blocks install, never passes; fixing it means `chmod go-w` on the named folder by a deliberate step, not by the vet.

- Socket (command-runner daemon) vets stay refused until the daemon reports its commit; whoever enables that backend (Spine slice `spine-vet-probe-backend`) needs the daemon commit recorded in the report and this refusal lifted in the same Change.
- The work queue has no other ready item after this one.

## Dead ends

- Recording the checkout's head after the run would name the newer commit even when the older one ran (noted in the queue handoff); the copy is taken before the run instead.
- A `git worktree` per run was not used: it writes into the checkout's `.git`, which the Spine Doctor also manages.

## Evidence

The proofs are the new tests in `scripts/sandbox-run.test.mjs` (they build their fixture repositories in a temp folder and remove them), by current name: "a checker checkout that moves mid-run: the whole run uses one pinned commit, recorded in the report", "pinCheckerSnapshot copies one commit read-only and refuses a checker of unknown provenance", "no pass without a known checker commit: the run never starts", "pinCheckerSnapshot: a failed archive or unpack leaves no copy; stale copies of killed runs are swept", "a pinned checker that needs an untracked dependency fails closed instead of reading it from the checkout", "a command-runner socket run does not start: the daemon's commit is not recorded", "checker copies go to a private folder of this user, never shared /tmp"; plus each Change's checks. Source finding: `handoff/2026-12-18-vet-evidence-lock-dir.md`, "Outstanding", `rev_9d6522570797`. Queue entry: `docs/work-queue.json`, item `pin-checker-version-per-run`.
