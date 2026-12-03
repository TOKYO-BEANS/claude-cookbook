# What scanning and review cost

Measured 17 Nov 2026: 1 committer, 7 private repos, 1 public.

- **Public-repo CI -> free GitHub Actions** (`TOKYO-BEANS/claude-cookbook`, owner, 2 Dec 2026). Why: public `ubuntu-latest` runners cost USD 0 vs ~USD 25/mo inc-VAT on Depot CI. Its `test`, `codeql`, `semgrep` jobs live in `.github/workflows/ci.yml` (exception in [ci-releases](ci-releases.md)); `Stack Atlas checks` requires GitHub Actions (integration id `15368`) instead of Depot CI (`219785`). Private repos stay on Depot CI.
- **Private-repo default setup -> CodeQL on Depot runners** (owner, 17 Nov 2026), until onboarding moves repo to Depot `codeql` job ([codeql](codeql.md)):
  `gh api -X PATCH repos/<owner>/<repo>/code-scanning/default-setup -f runner_type=labeled -f runner_label=depot-ubuntu-24.04`
  - Public repo stays on GitHub runners (why: free minutes, & Depot runner group does not serve public repos).
  - Stack Atlas standard writes & checks it (Stack-Atlas #217): onboarding sets for onboarded repo, `org --apply` for all repos, `org --check` & daily audit read it. Measured on 1 repo first: 46s vs 86s, code-scanning rule satisfied.
- **Why move off GitHub Actions for private repos:** GitHub Team gives 3,000 private-repo Actions min/mo; CodeQL (69%) & AI Scan (24%) hit 2,672 by 17 Nov, and Actions budget is USD 0 w/ hard stop -> CodeQL would have stopped & ruleset blocked every merge. Depot bills USD 0.004/min before 25% VAT (Oct 2026: 5,265 min, USD 21.06).
- **Read usage:**
  - GitHub: `gh api "organizations/<org>/settings/billing/usage?year=<y>&month=<m>"` (by day, repo, SKU) & `.../settings/billing/budgets`.
  - Depot (finalized months only): `node ~/.local/bin/with-key.mjs depot-org DEPOT_TOKEN depot org invoices list`, then `line-items <id>`.
- **GitHub AI scanning is OFF** (owner, 17 Nov 2026), proven 19 Nov (0 "Code Security AI Credits" on 18 Nov & no AI scan session after. 17 Nov's USD 12.17 was pre-switch-off). Before: USD 136 in 17 days.
  - 3 switches (USD 0.01/credit): `pr_scan` & `repository_scan` via `gh api -X PATCH orgs/<org>/code-scanning/ai-scan`, plus "Scan for AI applications" (wrote review threads) ONLY in org Settings -> Advanced Security -> Global settings. That UI click detached standard's cfg -> `org --apply` reattaches it.
  - Proof is behaviour, NEVER a setting: no `dynamic/agents/github-advanced-security` run after push, no AI rows in usage read. USD 0 hard-stop budget on `code_security_ai_unit` is kept, never tested.
- **`ai-review` costs no cash:** runs ONLY on Claude plan token (standard v27; owner, 20 Nov 2026: no API usage, subscription only). Prior API credit ran out 16 Nov (floor USD 17-27 for 40 reviews that day); API keys retired. Plan limit is cap ([ai-review](ai-review.md)).
- **Code Security & Secret Protection are bought** (owner, 30 Nov 2026): billed by use at USD 30 & USD 19 per active committer/mo (1).
  - Why: trial ended 29 Nov -> GitHub refused private-repo `codeql` upload -> required check failed & nothing merged, and secret scanning stopped. Semgrep code rules found 0 of CodeQL's 78 alerts on 17 Nov ([measured](../options/semgrep-code-vs-codeql.md)) & 5 of 56 fixed on 26 Nov. Nothing else blocks a key at push.
  - Buying alone left security cfg detached -> run Stack Atlas `node standard/cli.mjs org --apply`, verify `org --check` reads `in-place`, then prove w/ 1 uploading `codeql` job. Weighed: [security-platforms](../options/security-platforms.md).
- **Cost multiplier:** PR count (every push runs tests, CodeQL, Semgrep; every PR is reviewed) -> fewer, larger PRs cost less.
- **Stop:** every budget change, purchase, or plan change needs owner approval each time.
