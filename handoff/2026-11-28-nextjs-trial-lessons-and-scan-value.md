# 28 November 2026: Next.js trial lessons, and one allowed value in the sandbox upload scan

**Why.** A Next.js trial of an existing server-rendered app (preview only) found Vercel API,
Pro and protection facts and measured what Next.js costs. Its upload to a Depot sandbox
stopped on a Gitleaks `generic-api-key` match on a database key name, not a secret; the owner
said yes (question dialog, 28 November 2026, in the trial's chat) to allowing that exact
value in the sandbox upload scan only.

**What changed.**
- New `recipes/vercel-api-and-pro.md`: Git-less API deploys turn production until a production
  deployment exists; the free Pro trial by `POST /v1/teams`; budgets dashboard only; Pro's
  default `ssoProtection`; the bypass secret by API; who can open a protected deployment on Pro
  (no identity provider sign-in below Enterprise, so Cloudflare Access apps stay on Workers);
  per-instance `/tmp`; Next.js 16's measured weight; loading plain Node code at run time.
  Linked from `vercel.md` and `vercel-with-workers.md`.
- `scripts/sandbox-run.mjs`: an upload-list line may carry `allow-value:` and
  `<rule>:<sha256>` pairs; a Gitleaks finding of that rule whose exact value hashes to that
  passes, every other finding still stops the run, and a report that contradicts Gitleaks'
  exit code is no result. Never a pattern, a path or a whole rule. Gitleaks' report is no longer
  redacted (the value must be hashed); it lies beside the copy and is removed with it. A pass
  is said on one line, without the value. `recipes/sandboxes-setup.md` and `sandboxes.md` say
  how and that each value needs the owner's yes. A change to a check, approved for this one
  value only.

**Verification.** `npm test` in a Depot sandbox with Gitleaks 8.30.1 (the laptop's version)
fetched there: 842 tests, 839 pass, 0 fail, 3 skipped (they need Node 25). The new scan tests pass: an exact value passes for its rule; the same
value under another rule, a bare hash, a near value, the whole line or the value with a space
does not; a private key beside it still stops; a stand-in Gitleaks whose report contradicts
its exit code gives no result. `node scripts/check.mjs` passes.

**Evidence.** The trial project's `evidence/2026-11-28-nextjs-trial/summary.md` on the laptop.
Release log: the `sa-release` run of this pull request.

**Failures and dead ends.**
- The suite's Gitleaks tests skip in a Depot sandbox (no Gitleaks there), and the laptop's
  memory hook refused a local run (swap over 90 %): the suite ran in a sandbox
  with the Gitleaks release fetched in it.
- `gh event listen` to wait for #300: event subscriptions are not enabled for the account
  (HTTP 403); a plain wait on `gh pr view` did it.
- `vercel.md` had 32 bytes of room: the lessons went on a page of their own, and the link fit
  after shortening two lines (2 bytes left).
- The first AI review (medium): exit 3 with an empty report passed the upload once the filter
  came first; and (low) an allowed value passed under any rule. Both fixed in the second commit.

**Outstanding.** After the merge: add the one value's hash, with the owner's yes, to the trial
bundle's line in `~/.local/share/sandbox-run/upload-allowed.txt` and prove an upload of it.
