# What scanning and review cost

Measured on 17 November 2026: one committer, seven private repositories and one public.

- **Public-repository CI runs on free GitHub Actions (`TOKYO-BEANS/claude-cookbook`, owner,
  2 December 2026).** Public GitHub-hosted `ubuntu-latest` runners cost USD 0, whereas running
  `claude-cookbook` on Depot CI cost about USD 25 a month inc-VAT. Its `test`, `codeql` and
  `semgrep` jobs live in `.github/workflows/ci.yml` (documented exception in
  [ci-releases](ci-releases.md)), with `Stack Atlas checks` requiring GitHub Actions
  (integration id `15368`) instead of Depot CI (`219785`). Private repositories stay on Depot CI.
- **Default setup runs CodeQL on Depot runners in the private repositories** (owner,
  17 November 2026), until onboarding moves a repository to the Depot `codeql` job ([codeql](codeql.md)):
  `gh api -X PATCH repos/<owner>/<repo>/code-scanning/default-setup -f runner_type=labeled -f runner_label=depot-ubuntu-24.04`.
  The public repository stays on GitHub's runners: its minutes are free, and the Depot runner
  group does not serve a public repository. The Stack Atlas standard writes and checks it
  (Stack-Atlas #217): the onboarding sets it for the repository it brings on, `org --apply`
  for every repository, and `org --check` and the daily audit read it. Measured on one repository first: 46 seconds
  against 86, and the code-scanning rule was satisfied.
- **Why.** GitHub Team includes 3,000 Actions minutes a month for private repositories. CodeQL
  (69%) and AI Scan (24%) had used 2,672 by 17 November, and the Actions budget is USD 0 with a
  hard stop: CodeQL would have stopped and the ruleset blocked every merge. Depot bills its
  runner minutes at USD 0.004 (October 2026: 5,265 minutes, USD 21.06), before 25% VAT.
- **Read the use** with
  `gh api "organizations/<org>/settings/billing/usage?year=<y>&month=<m>"` (per day,
  repository and SKU) and `.../settings/billing/budgets`. Depot's: `node ~/.local/bin/with-key.mjs
  depot-org DEPOT_TOKEN depot org invoices list` (then `line-items <id>`), finalized months only.
- **GitHub's AI scanning is off** (owner, 17 November 2026), proven on 19 November: no "Code
  Security AI Credits" on 18 November (17 November: USD 12.17, all before the switch-off) and
  no AI scanning session after it. Three switches, at USD 0.01 a credit: `pr_scan` and
  `repository_scan` through `gh api -X PATCH orgs/<org>/code-scanning/ai-scan`, and "Scan for
  AI applications", which wrote the review threads, only on the organisation's Settings,
  Advanced Security, Global settings. That click detached the standard's configuration;
  `org --apply` attaches it again. Before: USD 136 in 17 days. Proof is behaviour, never a
  setting: no run of `dynamic/agents/github-advanced-security` after a push, no AI rows in
  the usage read. A USD 0 hard-stop budget on `code_security_ai_unit` is kept, never tested.
- **The `ai-review` job costs no cash: it runs only on the Claude plan token** (standard v27;
  owner, 20 November 2026: no API usage, only the subscription). The API credit it used before
  ran out on 16 November (a floor of USD 17 to 27 for that day's 40 reviews); the API keys are
  retired. The plan's limit is the cap ([ai-review](ai-review.md)).
- **Code Security and Secret Protection are bought** (owner, 30 November 2026), billed by use:
  USD 30 and USD 19 for each active committer a month (one). The trial ended on 29 November;
  from then GitHub refused the `codeql` upload in the private repositories, so the required
  check failed and nothing merged, and secret scanning stopped. Semgrep's code rules found
  none of CodeQL's 78 alerts on 17 November ([measured](../options/semgrep-code-vs-codeql.md))
  and 5 of its 56 fixed ones on 26 November; nothing else blocks a key at push. Buying alone left the security configuration detached:
  Stack Atlas `node standard/cli.mjs org --apply`, then `org --check` reads `in-place`, then one
  `codeql` job that uploads proves it. Weighed: [security-platforms](../options/security-platforms.md).
- A number of pull requests is the multiplier: every push runs the tests, CodeQL and Semgrep,
  and every pull request is reviewed. Fewer, larger pull requests cost less.
- A budget change, a purchase and a plan change are the owner's, each time.
