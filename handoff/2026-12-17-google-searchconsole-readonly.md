# 17 December 2026: both Google logins read Search Console only; consent goes through a Helium link; SEO search data stays in a file

**Why.** Owner decision, 15 December 2026 08:40 UTC, chat `mcp:launch:e6e48363c62ace4c1472058c5a030304c1a10727d7ad3195d7f294c149495a98` "Cookbook: retire OpenSEO, build free SEO route on Search Console" (Spine): asked "Our Google logins can change Search Console settings, but SEO research only needs to read them. Should a later job narrow both logins to read-only? That means one new Google sign-in click from you on the laptop.", the owner answered "Yes, narrow to read-only (Recommended)".

The job ran in the chat "Google Search Console logins: read-only" (laptop thread `mcp:1926477e-5613-4731-aec8-9ccb5c2bfb5d`, moved to Spine as `thread:import:b6af7eaf5815c087c9f488e61e001dcc`).

**Result.**
- TOKYO-BEANS/sign-in-tools: the short scope name `searchconsole` now asks Google for `https://www.googleapis.com/auth/webmasters.readonly`. Landed through Spine on 17 December 2026: Change `chg_53c93b163df4`, proof pass, Spine AI review (Claude Opus) with 0 findings, `spine-mirror/main` at `788bb354d465da463dcbb4f12819dd1027ae71b7`. Spine sandbox: 198 of 198 tests pass. Release check (`after-merge.sh sign-in-tools sign-in-tools 788bb35…`): verified by the release verifier, execution 2777. The sign-in-tools `HANDOFF.md` entry of 17 December 2026 has the details.
- Both accounts were re-consented on the laptop on 17 December 2026 with all their scopes. `google status` afterwards: `owner` = analytics.readonly, documents, spreadsheets, drive, userinfo.email, webmasters.readonly, calendar; `camilla` = analytics.readonly, userinfo.email, webmasters.readonly. `google api camilla GET https://www.googleapis.com/webmasters/v3/sites` answered 200 with 1 site, and a Search Console read on `owner` answered 200.
- Codex and Gemini have no Google access of their own; they use the same `google` command and the same two logins, so they are read-only for Search Console too.

**What changed (this Change).**
- `recipes/google.md`: the line saying both grants are full `webmasters` now states the read-only fact (since 17 December 2026; full access only by the full `…/auth/webmasters` address after a new owner yes). The consent steps now follow what worked on 17 December 2026 (owner preference): start `google login` only when the owner is at the laptop; send the consent address plus `&login_hint=` as a chat link the owner opens in Helium on the laptop, because the owner could not see the chat's built-in browser panel and a phone fails (the redirect goes to `127.0.0.1` on the laptop); the owner clicks "Go to Claude tools (unsafe)", ticks every box, then Allow; Camilla's login needs her Google password, which is not in the vault.
- `recipes/google-setup.md`: `google login` (new consent) is now proven on Linux (17 December 2026).
- `recipes/seo.md`, "Search data" bullet: fixes the low AI-review finding left on Cookbook PR #389. The example printed up to 200,000 characters of private search data into the chat; it now redirects the output to `~/.local/share/claude-cookbook/evidence/seo-search-console/<date>/<name>.json`, and only a short summary (row counts and the rows meeting the thresholds) is read back into chat.
- Spec v2 steps from `recipes/context-compression.md` run for `google.md`, `google-setup.md` and `seo.md` (mechanical check, independent audit, manifest entries refreshed).

**Owner words during the job (17 December 2026, this chat).** "we run fullly on spine now." and "no gh no depot and so on". So GitHub draft PR #46 in sign-in-tools (opened 15 December 2026, before the Spine cutover) was not closed with `gh`; it stays open and is superseded by Spine Change `chg_53c93b163df4`.

**Laptop install (17 December 2026).** A bounded laptop chat (`mcp:launch:442bb1315d0ed1e1b9de4f55e698d758bc64d32326719aec621b927feb8e676b`, Claude Opus high) fast-forwarded `/home/mk/Desktop/sign-in-tools` `main` to `788bb35`, ran `node install.mjs install` (exit 0), and checked `google status` (exit 0; both accounts `works: true`, scopes as above) and `~/.local/share/google-auth/lib.mjs` line 22: `searchconsole: SCOPE + "webmasters.readonly",`. The installer asked for `npm ci --ignore-scripts` in `~/.local/share/google-auth` and `~/.local/share/site-login`; not needed: google-auth has no dependencies and site-login's dependencies are unchanged (only its test script changed). The first two launches from Spine were refused by the Cookbook start gate because the call carried `notifyOnCompletion`, which `codex-start-gate-lib.mjs` `LAUNCH_KEYS` does not list; without it the plainly-Claude cross-machine launch passed.

**Verification.**
- sign-in-tools: Spine sandbox 198 of 198 tests pass (including the new test "searchconsole is read-only; full Search Console access needs its full scope address"); Spine proof 364 verdict pass on `788bb354…`; Spine AI review 0 findings; release check verified (release verifier execution 2777).
- Laptop: `google status` and the installed `lib.mjs` line, as above.
- This Change: `context-density-check.mjs` clean; independent Spec v2 audit (a `cookbook:reader` that did not write the edits) first FAILED on one medium item (the `seo.md` file description left out the cut-trailer and tool-error forms of `google api` output, `google.mjs` lines 203 and 293-295) and four low items; all were fixed and the re-check PASSED; manifest entries refreshed with `--update-entry` for the three recipes.

**Dead ends.**
- Consent in the chat's built-in browser panel: the owner could not see the panel (15 December 2026). Consent from the phone: fails, because the redirect goes to `127.0.0.1` on the laptop. What worked: a chat link opened in Helium on the laptop (now in `recipes/google.md`).
- `t3_thread_launch` to the laptop with `notifyOnCompletion: true`: refused twice by the start gate (see Laptop install). Clearing condition: none needed; leave `notifyOnCompletion` out of cross-machine launches, or add it to `LAUNCH_KEYS` in a later Cookbook Change.

**Evidence.**
- Spine Change `chg_53c93b163df4` in TOKYO-BEANS/sign-in-tools (proof 364, AI review story and findings) and `spine-mirror/main` commit `788bb354d465da463dcbb4f12819dd1027ae71b7`.
- Release check collection on Spine: `~/.codex/release-maintenance/runtime/collection-1797509330912.json`; verifier key `release-maintenance-v1|tokyo-beans/sign-in-tools|788bb354d465da463dcbb4f12819dd1027ae71b7|merge`, execution 2777, status verified.
- Laptop chat `mcp:launch:442bb1315d0ed1e1b9de4f55e698d758bc64d32326719aec621b927feb8e676b` (install output and `google status`).

**Outstanding.**
- GitHub draft PR #46 in sign-in-tools stays open (see owner words above). The sign-in-tools `HANDOFF.md` entry of 17 December 2026 says "PR #46 is closed once Spine lands"; that line is superseded by the owner's words above.
- The laptop keeps local branches with commits on no remote (`fix/searchconsole-readonly-scopes` and its `-rt-1` worktree `/home/mk/.t3/worktrees/sign-in-tools/t3-2d3751e4-f0fb0d9c647aad42`, `adopt-keeps-note`, `linux-port`, `adopt-damaged-note`). The first is fully contained in Spine Change `chg_53c93b163df4`; the others predate this job. Left untouched; no owner action.

## Follow-up Change, 17 December 2026: Spine AI review findings on `chg_545b58372644`

The first Cookbook Change of this job (`chg_545b58372644`, `spine-mirror/main` 42d779a) landed with proof 370 pass, but its Spine AI review (Claude Opus) listed one medium security finding and two low findings. A security finding is fixed, never answered, so this follow-up Change fixes all three:
- `rev_b98a51dd840e` (medium, security), `recipes/google.md`: the consent steps had dropped the owner's check of account and scopes on Google's consent page before Allow, and said "ticks every box". Because the agent builds the consent link, that would let any scope (for example full `webmasters`, which needs a new owner yes) be granted unseen. Now the agent names the scopes in plain words in chat with the link; the owner compares them on the consent page, cancels if anything differs, ticks only those boxes, then clicks Allow; `google status` stays as a second check afterwards.
- `rev_ac7f6c490455` (low), `recipes/google.md`: wrong scopes are fixed by re-running `google login` with the full scope list (it replaces the grant); `google logout` (which revokes the whole grant, and is not yet tried on Linux) for a wrong account, and first for a too-broad grant (re-running `google login` only overwrites the local key and never revokes at Google; the auditor's third pass found this).
- `rev_3e6b37cae493` (low), `recipes/seo.md`: the exit code of `google api … > "$f"` is captured with `echo "exit=$?"` so the summary script can check it.

Verification for this follow-up: `context-density-check.mjs` clean; the same independent `cookbook:reader` auditor re-checked the two recipes (Spec v2); Spine sandbox and Spine proof on this Change.
