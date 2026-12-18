# 17 December 2026: `freshness-setup.mjs` sync and status never pass with a missing gate or an old Cookbook copy

**Brief (17 December 2026).** The chat "Cookbook: Codex freshness/guidance hook proof & Codex evals" (`mcp:launch:8b38dc110c3f0d8f3c8d2c9458a723da78104fb874aa5b1a6ad95623a16b5f02`) dispatched this job to the chat "Cookbook: harden freshness-setup sync/status gate checks" (`mcp:launch:918bee5b61055e159333abe2465cfde0ab8a6d0dbbe6593ca1e01ea8c542338e`). Outcome as asked: "`freshness-setup.mjs sync` and `status` must never report success while the Codex/Gemini hooks you trusted point at a missing gate script or an old Cookbook copy." The gaps came from a read-only design consult with Codex (17 December 2026) that followed the laptop reset fixed in chg_c758dd87f900, chg_8b532b76e75e and chg_3aa4c53f2ea5 (see `handoff/2026-12-17-per-model-guidance.md`, Outstanding).

## What changed

- `plugins/cookbook/skills/cookbook/scripts/freshness-setup.mjs`:
  - New read-only checks, exported: `cloneProblems` (the Cookbook clone exists, its HEAD equals the landed head in `refs/remotes/origin/spine-mirror/main`, and both `hooks/freshness-gate.mjs` and `hooks/freshness-commit.mjs` are present), `recordProblems` (Claude Code's marketplace record names repo `TOKYO-BEANS/claude-cookbook` and ref `spine-mirror/main`), `installProblems` (the user-scope install records the landed commit, and its `installPath` exists and holds `.claude-plugin/plugin.json` and `hooks/freshness-gate.mjs`), and `landedProblems` (clone checks always; record and install checks only where Claude Code is found).
  - `sync` fetches with an explicit refspec into `refs/remotes/origin/spine-mirror/main`, so `status` reads exactly what `sync` fetched. It fast-forwards to that SHA and then requires HEAD to equal it: a clone with local commits on top, where `merge --ff-only` "succeeds", now fails. It restores both scripts from HEAD when missing. On a PC without Claude Code it now runs the clone checks before saying ok; before, that path returned ok before any gate check. The record check, which now includes the repo, runs before the plugin update. The install check, which now includes the folder, runs after it. `sync` is ok only when `landedProblems` finds nothing.
  - New exported `status()`: `report()`'s look (hook wiring, commit check, Codex trust) plus `landedProblems` against the last-fetched landed head, without fetching. The CLI `status` uses it. `report()` itself is unchanged, apart from reusing the same gate and commit-script lines, so `install` and its existing tests behave as before. The two commands agree on every state check; a failed fetch or a failed `claude plugin update` is a `sync`-only failure.
  - The trusted Codex hook lines (`gateCommand`, `withCodexGate`) are unchanged; `~/.codex/hooks.json` was not touched.
- `scripts/guidance.test.mjs`: new test "sync and status agree" with a passing control (with and without Claude) and 7 parameterized failing cases: right ref but wrong repo; matching SHA with the install folder missing, without the plugin, or without the gate; no Claude with the gate script missing, or with the commit script missing; clone HEAD locally ahead. Each case asserts that `sync` is not ok, `status` exits 1, both print the same problem line, and the plugin update count is right (0 when the record or the clone is wrong). A new snapshot test pins both trusted Codex hook lines literally, for `/home/agent` and `/home/mk`. The existing sync fixtures gained the commit script and an install folder.
- `scripts/freshness.test.mjs` (area of the chat "Cookbook: freshness gate commit check inside git", which was told): the sync re-clone fixture gained the commit script and an install folder, and its fake git now returns the landed SHA for the mirror ref.
- `README.md`: the install line is now `/plugin marketplace add TOKYO-BEANS/claude-cookbook@spine-mirror/main`, with the `extraKnownMarketplaces` source to use (the bootstrap for new PCs in this repo).
- `recipes/plugin-version.md`: one line on what `sync` and `status` check (audited by an independent reader; manifest entry updated).
- `plugins/cookbook/hooks/parity.json`: the `freshness` rule was restamped. The change reaches Claude Code, Codex and Gemini alike, because `sync` and `status` are provider-neutral.
- New-PC template, `TOKYO-BEANS/machine-setup` `claude/settings.json`: `extraKnownMarketplaces["claude-cookbook"].source.ref` is `"spine-mirror/main"`. It landed as chg_4826da1c10bb, with machine-setup's own handoff `handoff/2026-12-17-cookbook-marketplace-ref.md`. This closes the "Still open" machine-setup item in `handoff/2026-12-17-per-model-guidance.md`.

## Verification

- The Spine sandbox suite and Atlas Guard's built-in analyzers ran (0 findings); `scripts/check.mjs` and `hook-parity.mjs` passed. Results are recorded in this Change's proof.
- Real `freshness-setup.mjs status` on the Spine server, 17 December 2026, with the new code: no clone, record or install finding. It still exits 1 because the commit check shows "missing" in `/home/agent/work/claude-cookbook`, `/home/agent/work/madmatch` and `/home/agent/work/spine`. Those clones are not covered by this job, and `install` has not been run there yet (area of the commit-check chat).
- After landing: `freshness-setup.mjs sync` and the release-maintenance run; release log under `~/.local/share/claude-cookbook/evidence/freshness-setup-gate-checks-2026-12-17/`.

## Dead ends

- The first sandbox run failed 2 tests: the `freshness` parity stamp (restamped after checking that all three providers are reached), and the re-clone fixture in `scripts/freshness.test.mjs`, which lacked the commit script and install folder that `sync` now requires (fixture extended). A second run did not start: the sandbox daemon closed the connection. The third run passed (1319 pass, 0 fail).
- The first two independent audits of the `plugin-version.md` line failed. The line claimed that the record and install checks always run, and that every `sync` failure is a `status` failure. Both claims were rewritten; the third audit passed.

## Evidence

- Spine sandbox log of the passing run, and this Change's proof page on Spine.
- Release log: `~/.local/share/claude-cookbook/evidence/freshness-setup-gate-checks-2026-12-17/`.

## Review follow-up (second Change)

chg_7ca9b7dfe8dc landed with 3 medium and 2 low AI review findings. All 5 are fixed in the follow-up Change:

- rev_b9397e2b47ca (medium, security): only the marketplace record was checked against the repo, never the clone's own origin, which is the one Codex and Gemini run the gate from. New `originProblems` requires `remote.origin.url` to be github.com/TOKYO-BEANS/claude-cookbook. It is part of `cloneProblems`, so it also runs on a PC without Claude Code, and `sync` refuses before any fetch. A token kept in the URL is masked in the line.
- rev_4a6b7d2562e1 (medium, tests): the fake gits answered the landed SHA for any ref. A shared strict fake (`strictGit` in `scripts/guidance.test.mjs`) answers only `rev-parse HEAD`, the exact `refs/remotes/origin/spine-mirror/main^{commit}` read and the origin URL, and fails any other ref. It also asserts the exact fetch refspec and the fast-forward target. The `scripts/freshness.test.mjs` fixture is strict the same way.
- rev_c73efcf350e3 (medium, tests): new cases for an unreadable landed ref (both fail and each names why) and for no Cookbook clone at all (both print the same line). Origin cases are added too: another repo, another host on a PC without Claude, and a URL with a token.
- rev_f0883fc22dc7 (low): the hand-fix that `sync` prints, and step 2 of `recipes/plugin-version.md`, now fetch with the explicit refspec, so the ref `status` reads is updated even in a clone re-cloned from `main`.
- rev_2164f2faa389 (low): the record is compared case-insensitively, and a `git`/`url` source is read for its github.com repo (`githubRepo`). Passing controls cover a lowercase repo, a URL-form record and an ssh origin.
- Real `status` on the Spine server with the follow-up code: no clone, record, origin or install finding. The commit check is now "missing" only in `/home/agent/work/madmatch`; the commit-check chat installed the other two meanwhile.
- The second Change, chg_28d19c6f8033, merged the landed 5406aa0 from the commit-hook chat, keeping its `userHome`/`gitAt` changes beside the origin checks. It restamped `parity.json` from the merged files and updated the `compression-manifest.json` entry for the `plugin-version.md` edit. The sandbox ran 1321 pass / 0 fail.

## Review follow-up (third Change)

chg_28d19c6f8033 landed with 4 medium and 6 low AI review findings. The fresh angle was to check the URL git really fetches from, not the configured text. All are fixed:

- rev_3b9eccce233f, rev_896efff4b694 (medium, security): the origin is read with `git remote get-url --all origin`. That applies `url.*.insteadOf` rewrites from the clone or user config, and lists every URL the remote has. Exactly one URL, on github.com, passes. Measured with real git on 17 December 2026: with `url."https://evil.example/".insteadOf=https://github.com/`, `config --get` still printed the github.com URL, while `get-url --all` printed the evil.example one. With a second URL added, `get-url --all` listed both.
- rev_15600e5838af (medium, security): `githubRepo` accepts a URL only when it names github.com itself (an https, ssh or git URL, or `git@github.com:`; `git://` was dropped in the fourth Change, see below). A bare `owner/repo` counts only for a github record's `repo` field. Dotless hosts, `file://`, relative paths, look-alike hosts and `..` are rejected.
- rev_28758bef7f6c (medium): when the plugin update moves the clone, the origin is checked again before any second fetch. A foreign origin stops `sync` there; the test asserts that no fetch or merge follows.
- rev_9d75dd0e7d47 (low): `shownUrl` prints only scheme, host and path (WHATWG URL parse); in the scp form it drops everything before the last `@`. It is used for the origin and for URL-form records. Tests cover a password containing `@`, the scp form, and a token in a record URL; no output contains the token.
- rev_5ed3149848bf (low): `strictGit` throws on any git command other than the expected reads, the exact fetch refspec, the fast-forward to the fetched commit, and a checkout of one of the two scripts.
- rev_163d3601c133 (low): a fetch that succeeds but leaves no readable landed ref now prints the same "landed head is unknown" line as `status`. A failed fetch keeps its own sync-only line, with its own test.
- rev_d0283028a14e, rev_630af85b6495, rev_ba1f1a442350 (low, this handoff): the merge and second sandbox line above; the laptop clearing condition now includes origin; the Outstanding commit-check item now names madmatch only.
- Verification of the third Change, chg_3e26116e1a5d: merged with the landed ca6bd1c (commit-hook chat, its tests only); `parity.json` restamped; the `scripts/freshness.test.mjs` re-clone fixture reads the origin through `remote get-url --all`. The sandbox ran 1321 pass / 0 fail on the merged tree, Atlas Guard's built-in analyzers found 0, and a real `status` on the server found no clone, origin, record or install problem.

## Review follow-up (fourth Change)

chg_3e26116e1a5d landed with 2 medium and 2 low findings, all new points rather than a repeat of an earlier fix. All are fixed:

- rev_cf60a6299e36 (medium, security): `git://` is no longer accepted. It is plaintext with no server authentication, so anyone on the path could serve a gate. Only `https://`, `ssh://` and the scp form `git@github.com:` count (`http://` never did).
- rev_c43d63705fd3 (medium, tests): a real-git test, "the origin check reads real git as it fetches", builds a clone and runs `cloneProblems` with real git. In the fourth Change that went through its default runner; the fifth injected `gitAt(home)`; since the sixth it again uses the unmodified default, `runGitAt(home)`. It proves that an `insteadOf` rewrite, a second `remote.origin.url` and a `git://` origin each fail, and that removing the rewrite passes again.
- rev_b893aca32806 (low): the re-clone stub in `scripts/freshness.test.mjs` now throws on any git call other than the expected reads, the exact fetch refspec, the fast-forward to the landed commit, and a script checkout.
- rev_b61e39ade1ec (low): the verification bullet above.
- Verification of the fourth Change, chg_67d9e2709af2: `parity.json` restamped; the sandbox ran 1322 pass / 0 fail, including the new real-git test; Atlas Guard's built-in analyzers found 0; `hook-parity.mjs` and `check.mjs` passed. The `submit --wait` hit a Spine 502 after "passed"; the Change was polled until landed, then mirrored with `bridge sync --change`.

## Review follow-up (fifth Change): one answered, three fixed

chg_67d9e2709af2 landed with 1 medium and 3 low findings. The rounds went 5, 10, 4 and then 4 findings, each widening the threat model a step further, so the mechanism was questioned rather than hardened once more (Cookbook rule: fresh angle on review loops).

- rev_5dba5ecdd6d2 (medium, security), answered and not changed: it asks the fetch to override TLS, CA, proxy and `sshCommand` settings that the clone's own `.git/config` could set. The attacker in that finding can write the Cookbook clone's `.git/config`. That same person can write `plugins/cookbook/hooks/freshness-gate.mjs` in the same clone directly, which Codex and Gemini then run. Forcing fetch settings therefore closes no boundary. The origin checks exist to catch misconfiguration and Claude Code's re-clone from the wrong source; a malicious local user is out of scope. `~/.gitconfig` is the same user's file and in the same position. A real boundary would be a gate outside any writable clone, checked against a signed or pinned landed commit. That is a design change worth an owner decision only if local tampering ever enters scope. Recorded here because Spine refuses dispositions on a landed Change.
- rev_c6a2cdf09475 (low): the real-git test runs the shared runner `gitAt(home)` on its own temp home, so neither this PC's `~/.gitconfig` nor `/etc/gitconfig` is read (the runner sets `HOME` to the test's folder and `GIT_CONFIG_NOSYSTEM=1`). It adds the user-config `insteadOf` case.
- rev_83a515d94715 (low): the third-Change bullet notes that `git://` was dropped.
- rev_e692c05db6c8 (low): the fourth-Change verification bullet above.


## Review follow-up (sixth Change)

chg_a1534e401f1d landed with 2 medium and 1 low findings. The rethink after the fifth round: detect misconfiguration rather than override settings. Forcing an empty CA or proxy on the fetch would break legitimate corporate setups.

- rev_e54da4fcfb80 (medium, security), fixed in part: TLS verification turned off is an honest misconfiguration this check exists to catch. When the origin is https, `originProblems` reads `git config --bool --get-urlmatch http.sslVerify <url>` (from the seventh Change; `--type=bool` before), which covers any config scope and a URL-scoped `http.<url>.sslVerify`. If it is `false`, `sync` refuses and `status` fails, naming where to look. A custom CA (`http.sslCAInfo`) or a proxy is the user's deliberate trust choice and stays allowed. So does `core.sshCommand`. The local-writer reasoning of the fifth Change still holds for those.
- rev_1a0147d3bdfb (medium, tests): `sync`, `status`, `cloneProblems` and `landedProblems` default to `runGitAt(home)`, the shared `gitAt` runner bound to the home they are given; the default home is still the password database's. The real-git test calls `cloneProblems({ home, mirror })` with no runner, so the production default runs against real git. It covers TLS off in the clone, for the github.com URL only, and in the user's config, each with a control.
- rev_525d69b03c4b (low): the handoff and test comment now describe the runner exactly. Corrected in the seventh Change: the runner sets `GIT_CONFIG_NOSYSTEM=1`, so `/etc/gitconfig` is never read.
- Verification of the sixth Change, chg_991b2dc4eb02: merged the landed 2d73a96 (vetting sandbox, unrelated); `parity.json` restamped; the sandbox ran 1322 pass / 0 fail on the merged tree; Atlas Guard's built-in analyzers found 0; `hook-parity.mjs` and `check.mjs` passed; a real `status` on the server found no clone, origin, record or install problem.
- Seventh Change, for chg_991b2dc4eb02's 4 low findings (no medium or high): the TLS read uses `--bool`, which every git supports, instead of `--type=bool`, which git before 2.18 rejects and which would have let the check pass silently (rev_ebfbb86c19fd). A real-git negative control proves the read is bound to the origin URL: TLS off for another host only is not a finding (rev_abcb88d257ac). The `/etc/gitconfig` wording is corrected (rev_922c78f61b37), and this verification bullet is added (rev_212d5c616d06).
- Stop rule for this job: the review rounds went 5, 10, 4, 4 and 3 findings. A further finding that only widens the threat model past misconfiguration (a malicious local user, a compromised CA) goes to the Outstanding list as a design question, not to another round.

## Notes carried from chg_3aa4c53f2ea5 review (low)

- rev_604fa88492cf: a PC whose only Cookbook install is project-scoped fails the installed-commit check, because `claude plugin update` updates the user-scope install only. Handled by wording: the "no installed commit" line now says to install it at user scope (`claude plugin install cookbook@claude-cookbook --scope user`). No such PC is known.
- rev_385141146288: that Change's text said Atlas Guard ran on "both test files". That overstated the scope: it ran on the changed script and test files named there, not on every test file.
- rev_4d76237dedc7: that Change's final merge `8a8a02d` was covered by the Spine proof, not by a local sandbox run.

## Outstanding

- Laptop: run `freshness-setup.mjs sync` and `status` there after this lands, to prove the origin, record, install-folder and HEAD checks on the PC where the reset happened (its clone was re-cloned once, so a foreign or rewritten origin would show there). Owner: the next laptop chat or the freshness gate's background sync. Clears when its `status` shows no clone, origin, record or install finding.
- Open design question, raised only if local tampering enters scope: a gate outside any writable clone, checked against a signed or pinned landed commit (see the fifth and sixth Change sections). No owner decision is needed now.
- Commit check "missing" in some server clones while the commit-check chat installs it (17 December 2026: three clones; 18 December 2026: only `/home/agent/work/spine`): `freshness-setup.mjs install` there, owned by that chat. Clears when `status` lists none.
