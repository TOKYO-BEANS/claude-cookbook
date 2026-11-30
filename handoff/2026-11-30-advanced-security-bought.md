# 30 November 2026: GitHub Code Security and Secret Protection bought

**Why.** The Advanced Security trial ended on 29 November 2026 with nothing bought (the owner's
"not now" of 26 November). From then GitHub refused the `codeql` upload in every private
repository, so the required `Depot CI / codeql` check failed and no new commit merged, and
secret scanning and push protection stopped. Asked again on 30 November (question dialog,
this chat), the owner chose "Buy both, USD 49/mo" and bought both on the organisation's
licensing page.

**What changed.**
- `recipes/security-costs.md`: the "purchase when the trial ends" bullet is now the purchase,
  its price, why, and the steps after a purchase (the configuration has to be attached again).
- `recipes/security.md`: the link line names the purchase instead of the trial date.
- `catalog.json`: GitHub's note says what is bought; the passed trial date is removed.

**Carried out on GitHub (not in this repository).** The Stack Atlas `org --apply` attached the
standard's configuration to all nine private repositories again; `org --check` reads
`in-place`. One failed `codeql` job was retried: it uploaded and passed. Secret scanning
answers again. The billing API reads one committer and nine repositories for each product.
Alert states came back as they were. AI scanning stays off. The five open chats on private
repositories were told to hold merges, then that merges work again.

**Verification.** `node scripts/check.mjs` passed; the suite in a Depot sandbox
(`sandbox-run.mjs`). The GitHub side: the record in the Stack Atlas handoff entry
`2026-11-30-ghas-trial-ended.md` (Stack-Atlas #324).

**Outstanding.** None.

**Dead ends.** None.

**Evidence.** `~/.local/share/stack-atlas/evidence/2026-11-30-ghas-trial-ended/`
(`after-purchase-billing.json`, `org-check-after.json`, `alerts-after.tsv`, the merge logs).
This pull request's merge log: `~/.local/share/claude-cookbook/evidence/2026-11-30-advanced-security-bought/merge.log`.
