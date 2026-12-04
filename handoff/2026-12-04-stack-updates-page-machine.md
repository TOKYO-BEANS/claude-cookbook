# Daily update check: `page` ignores machine.json; #331 release (4 December 2026)

Branch `t3/stack-updates-page-machine`. Follows #331 (daily check scoped per machine, merged as
`0c9498d9711bcf842f1c347830f2f9e8b3cbb97a`).

## What changed
- `updates.mjs` `main`: `page` (prints a saved report) no longer reads
  `~/.local/share/stack-updates/machine.json`, so a typo there stops runs but never the printing
  of a report. Fixes the low finding of #331's AI review (`updates.mjs:1039`).
- Test `machine scope: a bad machine.json stops a run but never the printing of a saved report`
  in `scripts/stack-updates-run.test.mjs`.

## Verification
- #331 release check (laptop, `claude/after-merge.sh claude-cookbook claude-cookbook <sha>`):
  `codeql: success`, `semgrep: success`, `test: success`, `{"rulesetDrift":{"project":"claude-cookbook","result":"none"}}`,
  `release-maintenance-v1|tokyo-beans/claude-cookbook|0c9498d9711bcf842f1c347830f2f9e8b3cbb97a|merge verified []`.
- After #331: Cookbook plugin `0c9498d9711b` on spine and laptop. Laptop `stack-updates-daily.timer`
  re-enabled 4 Dec 2026 (next run Sat 5 Dec 07:00 CET; units from 19 Nov; `daily.mjs` copy
  unchanged). Spine timer unchanged (06:00 UTC), spine `machine.json` = spine.
- Trials (`updates.mjs run --no-read --state <scratch>`, installed plugin):
  - spine: `Updates, 4 Dec, spine: 8 still behind, 3 broken, 11 not in the Cookbook`;
    broken Graphify, Cloudflare, OpenSEO; could not check 0; missing 0.
  - laptop: machine `laptop`; broken OpenSEO (`openseo: ! Needs authentication`); could not
    check 0; missing 0; 19 not in the Cookbook. Laptop-only tools are checked again.

- #332 release check (laptop, after merge as `46822c6c37dc2af1ee7ed44dad7ebd8046f13405`):
  `{"rulesetDrift":{"project":"claude-cookbook","result":"none"}}`,
  `release-maintenance-v1|tokyo-beans/claude-cookbook|46822c6c37dc2af1ee7ed44dad7ebd8046f13405|merge verified []`;
  Cookbook plugin `46822c6c37dc` on spine and laptop.

## Outstanding
- Spine sign-ins done: owner signed in Graphify, OpenSEO, Cloudflare 4 Dec 2026 22:30-22:34 UTC
  (after the spine trials above, which still listed them broken). Still open: OpenSEO on the
  laptop (`openseo: ! Needs authentication` in the laptop trial), see next line.
- Laptop OpenSEO sign-in lapsed (Needs authentication). Owner said not now on 4 Dec 2026. Clears
  when the owner approves a re-sign-in on the laptop (same phone method as spine: claude mcp
  login plugin:openseo:openseo --no-browser in a pseudo-terminal, callback through
  request_secret). Spine OpenSEO works meanwhile.
- T3 Code on spine has no GitHub credential: `pull_request_create` and `watch_pull_request`
  fail there ("No GitHub credential for github.com"), while the `gh` CLI works. PRs from spine
  chats are opened with `gh pr create` and waited on with a background `gh pr checks --watch`
  until T3's source-control account on spine is set (raised to the owner 4 Dec 2026).
- `sa-release` cannot run on spine: its script names `/home/mk/...` paths and
  `~/.codex/release-maintenance/` is not installed there; release checks run on the laptop.

## Dead ends
None.

## Evidence
`~/.local/share/claude-cookbook/evidence/machine-scoped-stack-checks/2026-12-04/` on spine
(`spine-trial-prerelease-*`, `spine-trial-postmerge-*`) and on the laptop (`laptop-trial-*`,
`release-check.txt`).
