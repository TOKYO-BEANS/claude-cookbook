# 12 December 2026: clear the 26 high Atlas Guard findings on `main`

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic file-handling and test fixes only).
- **Queue slice:** `cookbook-atlas-guard-findings` in `TOKYO-BEANS/spine` `docs/work-queue.json` (owner-approved 11 December 2026 cutover-prep batch). It is marked `done` there by a Spine PR after this fix is live on `spine.nofix.dev`, not in this repository's queue.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-12-atlas-guard-findings.log` (written by post-merge `release-maintenance`).
- **Started by:** work-queue slice dispatch (12 December 2026). No new owner decision in this job. No finding was accepted, dismissed or suppressed, and no scanner rule or ignore file changed.

## Why

Spine's Atlas Guard change gate (full repository, push gate on) held `claude-cookbook` back from going live on Spine: on `main` it found 26 high, 1 medium and 16 low findings. The same count was reproduced locally on `main` `dd3d5ad` with Spine's `runAtlasGuardChangeGate` run on a `git archive` of the commit.

## What changed

- **Check, then use by name (CWE-367), 18 findings.** Each place now opens the file once and takes its type, size, mode or time from that one handle (`fstat`), or creates it exclusively:
  - `hooks/owner-answers-store.mjs`: `.git` is opened once, and its type and text come from that handle. The stale-lock age comes from the open lock (`fstat`), not from `statSync` by name.
  - `agent-log/archive.mjs`: size, time and text of each transcript come from one handle.
  - `agentshield/sanitize.mjs` (copy and second look), `agentshield/scan.mjs` (`treeHash`) and `codex-start-check.mjs` (reviewed ignore files): they use the shared `lib/atomic-io.mjs` `safeReadRegularFileNoFollow`, which opens once with no link follow and does not block, then checks size and type on that handle. A FIFO in the pinned tree now fails the hash instead of hanging it.
  - `model-budget.mjs` (`readOwnFile`) and `build-budget.mjs` (`statRegularFileNoFollow`): they open with `O_NOFOLLOW | O_NONBLOCK`, and nothing is looked at by name before the open. Where there is no `O_NOFOLLOW` (Windows), `lstat` refuses a link before the open, and a second `lstat` after it must see no link and the same 64-bit `dev`/`ino` (`{ bigint: true }`). Before, there was only the `lstat` before the open, and it compared float64 ids.
  - `work-queue.mjs`: both lock files were already created exclusively (`O_CREAT | O_EXCL | O_NOFOLLOW`), but through a shared `lockFlags` variable. The flags are now written out at each `openSync`, so each call shows it creates exclusively. No behaviour change.
  - `scripts/measure/servers.mjs` (`removeTemp`): each file is emptied through one `O_WRONLY | O_NOFOLLOW` handle with `ftruncateSync`, not with `existsSync` followed by `writeFileSync`.
  - Tests (`agent-log`, `agentshield`, `cliproxyapi`, `stack-updates-notice`): they read mode and bytes from one handle, check a size on the text written, or recreate files with `{ flag: "wx" }`. Recreating with `wx` also asserts that the step before removed the file.
- **Predictable temp files (CWE-377), 2 findings.** `scripts/owner-questions.test.mjs` makes its state folder and its plain file inside `mkdtempSync` folders, and no longer under guessable names in the shared temp folder.
- **Escape without backslash, 1 finding.** `approved-copy-check.mjs` `quote()` escapes `\` and `"` in one pass, so `a\"b` can no longer close the quoted string early.
- **Bad tag filter, 2 findings.** `stack-updates/scripts/lib/feeds.mjs` `pageText` now ends a comment where a browser does (`-->`, `--!>`, `<!-->`, `<!--->`), and also strips `</script foo="bar">` end tags.
- **Host substring check, 2 findings.** `scripts/stack-updates-connect.test.mjs` compares the parsed `URL` host.
- **Token-shaped literal, 1 finding.** The `bb_live_` test sample was a fake key, not a real one. It is now built at runtime, as the file already does for the `ghp_` sample.
- **Prototype pollution (medium), 1 finding.** `agent-log/archive.mjs` `cleanValue` builds its copy with `Object.fromEntries`. A `__proto__` key in a transcript used to become the copy's prototype, which dropped the key and its value. It now stays an own key and is masked like any other.

## Verification

- Atlas Guard change gate (Spine `runAtlasGuardChangeGate`, push gate on, AI off, cache off) on a `git archive` of the branch: `passed: true`, 0 high, 0 medium, 16 low. On `main` `dd3d5ad`: 26 high, 1 medium, 16 low.
- New regression tests: `approved-copy-check` (quote round-trips through `JSON.parse`), `stack-updates-feeds` (`--!>`, `<!-->` and `</script foo>`), `agent-log` (`__proto__` key kept and masked, `Object.prototype` untouched), `agentshield` (second look names a file over 1 MB; `treeHash` refuses a FIFO), `model-budget` (a FIFO is no reading and does not hang).
- Depot sandbox full suite (`sandbox-run.mjs --timeout 600 --push . -- bash -c 'npm ci --ignore-scripts && npm test'`): 1058 tests, 1055 pass, 0 fail, 3 skipped. `node scripts/check.mjs --room` passed.
- AI review of `d53486d` (advisory, 1 medium): `gitFolders` opened `.git` with a blocking `openSync`, so a FIFO named `.git` hung the hook. The fix (`22f8211`) opens `.git` and the stale lock with `O_NONBLOCK`. New test: `a pipe named .git is no checkout and never makes the hook wait`. Checked by hand: on a FIFO `.git`, the code from `d53486d` timed out (exit 124) and the fix returns `""`. Sandbox suite after the fix: 1059 tests, 1056 pass, 0 fail, 3 skipped. Gate still `passed: true` (evidence `after-review-fix.sarif`, `sandbox-suite-review-fix.txt`).
- Graphify review of `d53486d` (8 items). Fixed: `</script-x>` ended a script block early (the end-tag name now ends at a space, `/` or `>`, and the feeds test covers it), and a `closeSync` that throws no longer escapes `removeTemp`. Already fixed: the FIFO `.git`. Answered as not changed by this PR: the stale-lock windows in `owner-answers-store` (that lock is best effort by design) and `work-queue` recovery, the lock-loop deadline, the work folder in `removeTemp`, and the `build-budget` ELOOP message (on Linux there was never a pre-check). Sandbox suite after the fix: 1059 tests, 0 fail (`sandbox-suite-graphify-fix.txt`). Gate still `passed: true`.
- AI review of `6132f0e` (2 low, both fixed). (1) Where there is no `O_NOFOLLOW` (Windows), `build-budget` and `model-budget` refuse a link with `lstat` before opening it. Opening it first could follow it to a `\\host\share` path and start a network logon. The `dev`/`ino` check after the open still closes the race. (2) `gitFolders` walks on to the parent only when `.git` is missing (`ENOENT`/`ENOTDIR`). A `.git` that cannot be opened returns null, so an enclosing repository's origin is never read instead. New test: `a .git that is there but cannot be opened is no reason to read an enclosing repository's`. Checked by hand: the code from `6132f0e` read the outer origin, and the fix returns `""`. Sandbox suite (non-root): 1060 tests, 0 fail (`sandbox-suite-review2-fix.txt`). Gate still `passed: true`. The Windows pre-check runs only in Windows CI.
- GitHub Actions CI (Linux and Windows), CodeQL, Semgrep, Graphify, and the head-commit AI review must pass before merge.

## After the merge (`b315798`): release check and a fix-forward

- **Release check (merge):** `verified`. Hosted verifier `cloudflare`, execution `2663`, acknowledged; `test`, `semgrep` and `codeql` succeeded on `b315798`; ruleset drift `none`. Log: `~/.local/share/claude-cookbook/evidence/release-2026-12-12-atlas-guard-findings.log`.
- **Defect found before the Spine landing:** both Spine steps were run on `b315798` with the live runner's exact container flags (pinned `node:26.15.0-trixie`, `--user 65534:65534 --network none --read-only --cpus 2`, `noexec` `/tmp`). `cookbook-check` passed 3/3. `cookbook-unit` failed 1 of 1060 tests: `scan.sh and install.sh: the installed copy runs, and refuses an unknown argument`. Cause: this PR made `agentshield/sanitize.mjs` and `scan.mjs` import `../lib/atomic-io.mjs`, but `install.sh` copies only the scan's five files, so the installed copy could not load. GitHub CI and the Depot suite run Node 24, which skips that test (`needs Node 25 or newer`). The copy installed now still holds the old code, so nothing broke in use. No rollback: the release check passed, and the fix goes forward.
- **Fix-forward PR:** AgentShield reads through its own `readPlainFile` in `sanitize.mjs` (the same one-handle, no-follow, non-blocking read; `scan.mjs` imports it from `./sanitize.mjs`), and imports nothing outside the five installed files. New test, run on every Node version: `install.sh copies every file the installed scan imports: no import leaves the five files`. It fails on `b315798`, which imports `../lib/atomic-io.mjs`. After the fix, with the same container flags: `cookbook-check` 3/3, `cookbook-unit` 1061 tests, 0 fail, 22.8 s. Pinned to 2 CPUs like the live server (`--cpuset-cpus 0,1`, `nproc` 2, so `node --test` runs one file at a time): 1061 tests, 0 fail, 22.7 s, well inside the 120 s step limit (`container-steps-fix-2cpu.txt`). Depot suite: 1061 tests, 0 fail. The Atlas Guard gate still passes (0 high, 0 medium).
- **Dead end:** the merge gates (CI on Node 24, AI review, Graphify) could not catch this defect. Only running the Spine steps on Node 26 found it. Run the live steps' exact container on a fixed `main` before the import, as this job did.

## Outstanding

- **Graphify items this PR did not cause (stay open):** in `owner-answers-store`, a stale-lock cleanup can remove a lock another chat has just taken. In `work-queue`, stale-lock recovery has the same window, and the lock loop can run past its deadline. `removeTemp` does not empty `work/`. Each is the same before and after this PR. Fix them in their own job.
- **16 low notes stay open, not dismissed:** `js-url-host-substring-in-assertion` in test assertions (`scripts/speed-budget.test.mjs` ×14, `scripts/check.test.mjs` ×1, `scripts/stack-updates-connect.test.mjs` ×1). The gate decides on high findings only, and these notes say the assertion guards nothing. Fix them if a later job tightens those assertions.
- **Spine landing (same slice, next steps):** through the laptop `ops` relay, add the `claude-cookbook-check` and `claude-cookbook-unit` profiles to the live runner policy, import a credential-free bundle of the fixed `main`, set `builtin:claude-cookbook-node` in `/opt/spine/.env`, and land one Change. A Spine PR records the result and marks the slice `done`.

## Dead ends

- A first fix for the prototype finding kept `__proto__` keys with `Object.defineProperty` behind a `PROTO_KEYS.has(k)` guard. Atlas Guard still reported it, because its guard check counts only an `if` whose body starts with `return`, `continue`, `throw` or `break`. `Object.fromEntries` is simpler, and it keeps the key order and the data.
- Running `node --test` on this machine is blocked by the Cookbook hook (this repository is on `sandbox-run`'s upload list). Every test run went through the Depot sandbox.

## Evidence

- Spine host: `~/.local/share/claude-cookbook/evidence/atlas-guard-findings-2026-12-12/`:
  - `before-main-dd3d5ad.{json,sarif}` and `after-branch.{json,sarif}`, with `before-findings.txt` and `after-findings.txt`.
  - `gate.mjs`: the harness, which runs Spine's gate on a `git archive` of a ref.
  - `sandbox-suite.txt`, plus later `sandbox-suite-*.txt` runs.
  - `container-steps.sh` (the live runner's flags), `container-steps-b315798.txt` (1 fail) and `container-steps-fix.txt` (0 fail).
- Original report: `~/.local/share/spine/evidence/live-onboard-5-repos-2026-12-11/03-atlas-guard-claude-cookbook.{json,sarif}`.
