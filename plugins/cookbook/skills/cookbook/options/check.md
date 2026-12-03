# Options weighed: check

Chosen by fit: 15 November 2026. Security: 1 owner/job since 3-5 November 2026; 1 platform for all: [security-platforms](security-platforms.md).

| Job | Owner & rationale | Weighed |
| --- | --- | --- |
| CI | **Depot CI**: fast cached runners, run diagnostics, 1 place for tests & container builds | GitHub Actions (kept only for Probiz Windows job on Depot runner & CodeQL default setup until repo moves); CircleCI, Buildkite (2nd vendor); Blacksmith (runners only: [measured](ci-depot-vs-blacksmith.md)) |
| Every PR review | **`ai-review` job**: runs once on same-repo PR when marked ready for review, fixed rubric, no tools; head-commit comment is part of merge condition | CodeRabbit (ruled out by owner: do not use); Greptile & hosted reviewers (extra service reading every private diff); Macroscope (same private-diff exposure, paid/review, GitHub app asks write access to code & workflows; installed & removed 16 November 2026); tstack `sol-loop` & `council` (not in use though Codex is on — reasons in "ship"; consult is advice, never the review); `sa-review` (owns commit range w/o PR; fallback in ai-review recipe) |
| Our code | **CodeQL** (Depot `codeql` job): alerts in GitHub, required by ruleset | default setup (GitHub Actions); Semgrep Code (1 scanner owns job); Snyk Code (2nd vendor) |
| Dependencies | **Semgrep Supply Chain**: blocks high/critical not classed unreachable | Dependabot alerts (off in org cfg: 1 owner); OSV-Scanner CI job (outside code only); Snyk, Socket (2nd vendor) |
| Keys at push | **GitHub Secret Protection**: blocks before key lands & checks validity | Gitleaks CI scans (find key after push) |
| Packages at install | **Aikido Safe Chain**: checks package before install script runs | Socket (2nd vendor); `npm ci --ignore-scripts` alone (stops scripts, NOT malicious package imported later) |
| Dependency updates | **Dependabot version updates** | Renovate (more control than weekly grouped updates need) |
| Outside code before install | **3 scanners, then 1 sandbox run**: scanners read code, sandbox shows behaviour | scanners alone (cannot see behaviour); run on this PC or Docker (because that is the machine being protected) |
| Live-site visual check | **Site's own script**: repo Playwright (own dep) + plain Chromium take pictures; plan-token `claude -p` on model != builder's judges | Pictures (same 4 screenshots): `browse` CLI & Stagehand (cloud browser cannot reach local build, neither emulates phone); built-in browser (model call/step, visible window only). Judge: TypeSafe / Jev (typed probability cannot express faults in words w/ page location) |
| Agent cfg | **AgentShield**: security scan of permissions, hooks, MCP servers on sanitized copy | reading settings by hand (no baseline to compare w/) |
| Claude setup & instructions | **doctor-plus**: audits instruction files vs current context-engineering practice & reports before fixing | `/doctor` alone (installation health only; fallback) |
