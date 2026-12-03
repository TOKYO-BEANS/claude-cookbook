# Options weighed: one security platform

Owner asked 17 Nov 2026 if 1 tool beats split in [check](check.md). Researched same day (4 `sa-research` runs, vendor pricing pages) for 1 committer, 8 repos. Result: none.

- **Push-time key block (private repo):** only GitHub Secret Protection (USD 19/committer/mo): <https://docs.github.com/en/code-security/secret-scanning/introduction/about-push-protection>. All other tools find keys after push.
- **Aikido:** free = 2 users, 10 repos (code, dependency, secret scan), w/o PR gating, malware detection, or review. Paid = USD 350/mo for 10 users (<https://www.aikido.dev/pricing>). Free plan was in use, removed 3 Nov 2026.
- **Semgrep** (already used for dependencies): free <= 10 contributors, 10 private repos, w/ code rules. Secrets not included. Replacing CodeQL would save USD 30/mo, but found 0 of CodeQL's 78 alerts on our code (5 not fully analysed): [semgrep-code-vs-codeql](semgrep-code-vs-codeql.md).
- **GitHub for all** (Dependabot alerts replacing Semgrep): same USD 49, loses reachability filter.
- **Snyk:** free = 100 code tests/mo (too few for our PRs). Team = USD 25/dev/mo (<https://snyk.io/plans/>). No push block.
- **Socket:** packages only (<https://socket.dev/pricing>).
- **SonarQube Cloud:** free gating only after merge (<https://docs.sonarsource.com/sonarqube-cloud/improving/pull-request-analysis/>).
- **Arnica:** free scans weekly and cannot block merge. USD 30/identity/mo blocks merge (<https://www.arnica.io/pricing>).
- **Platform PR review:** GitHub Copilot needs paid Copilot seat + billed by use on top (<https://docs.github.com/copilot/concepts/agents/code-review>). Aikido = paid plan only. Semgrep, Snyk, Sonar review security/quality rules only. Macroscope ~5x our review/PR (measured 17 Nov 2026). None cheaper than 1 review on Claude plan.
- **Depot larger plan:** USD 200/mo, 20,000 runner min; CodeQL needs < 2,000.
- **Not found:** independent 2025/2026 finding-quality comparison of CodeQL, Semgrep, Snyk Code, Aikido -> measured on our code (Semgrep only).
- **Prices/sources:** list prices read 17 Nov 2026. Unlinked claims came from research-run sources, not checked against vendor page.
