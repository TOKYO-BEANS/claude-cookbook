# Options weighed: check

Chosen by fit: 15 November 2026; **cut over to Spine-only 17 December 2026** (owner Stop #1 approval: Depot CI/Sandboxes, GHAS Code Security/Secret Protection, Graphify Pro, Semgrep Supply Chain, Dependabot, Aikido Safe Chain, and Stack Atlas retired). Security: 1 owner/job.

| Job | Owner & rationale | Weighed / retired |
| --- | --- | --- |
| CI | **Spine Smart Change Runner**: local rootless Docker + immutable `:ro` volumes, content-hash `step_cache`, TAP/JUnit/SARIF parsing, `USD 0/run` | Depot CI (retired 17 Dec 2026); CircleCI, Buildkite (2nd vendor); Blacksmith |
| Every change review | **Spine AI Change Reviewer**: subscription-only Claude Opus `high` + automatic locked-down Gemini 4 Neon `high` failover, `graphifyy` impact + Atlas Guard hints, SARIF 2.1.0 | Depot `ai-review` (retired 17 Dec 2026); CodeRabbit (ruled out by owner); Greptile, Macroscope (private-diff exposure); tstack `sol-loop` & `council` ("ship"); `sa-review` (commit range w/o Change) |
| Our code (SAST) | **Spine Atlas Guard Change-Gate**: deterministic YAML + JS/Python/Liquid/regex analyzers + raise-only AI Security Auditor (`56/56` CodeQL recall, `<3 s` cached median) | CodeQL / GHAS (retired 17 Dec 2026); Semgrep Code (missed CodeQL catches); Snyk Code (2nd vendor) |
| Dependencies | **Spine Dep Watch**: live OSV batch + static reachability + `>24h` npm age | Semgrep Supply Chain (retired 17 Dec 2026); Dependabot alerts; OSV-Scanner standalone (outside code vetting); Snyk, Socket |
| Keys at push | **Spine Atlas Guard Push-Gate**: suppression-resistant fail-closed Gitleaks + org rules, SARIF 2.1.0 | GitHub Secret Protection (retired 17 Dec 2026); post-push CI scans |
| Packages at install | **Spine Dep Watch direct Aikido malware feed** (`malware_predictions.json`, 24h age hold, offline `:ro` CI) | Aikido Safe Chain (retired 17 Dec 2026); Socket; `npm ci --ignore-scripts` alone (stops scripts, NOT malicious imports) |
| Dependency updates | **Spine Dep Watch** (`dep-watch` Changes + `<24h` CVE owner decisions) | Dependabot (retired 17 Dec 2026); Renovate |
| Outside code before install | **3 scanners, then Spine vetting sandbox (`sandbox-run.mjs --vet`)**: scanners read code, Spine rootless container (`--network none`, `:ro /workspace`, `65534:65534`, `USD 0/run`) isolates execution away from host secrets (`bin/spine-sandbox.mjs` still refuses `--vet`) | Depot sandboxes (retired 17 Dec 2026); scanners alone (cannot see behaviour); unsandboxed host PC / raw host Docker |
| Live-site visual check | **Site's recorded check script** (or **Spine Site Inspector** where recorded & approved in project `CLAUDE.md`): repo Playwright + Chromium desktop/phone screenshots, deterministic pixel diff, non-author judge | `browse` CLI & Stagehand (cloud browser cannot reach local build, no phone emulation); built-in browser (model call/step, visible window only); TypeSafe / Jev (probabilities cannot name page faults) |
| Agent cfg | **AgentShield**: security scan of permissions, hooks, MCP servers on sanitized copy | reading settings by hand (no baseline) |
| Claude setup & instructions | **doctor-plus**: audits instruction files vs current context-engineering practice & reports before fixing | `/doctor` alone (installation health only; fallback) |
