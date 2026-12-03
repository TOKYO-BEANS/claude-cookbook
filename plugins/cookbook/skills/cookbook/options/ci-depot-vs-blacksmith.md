# Measured: Depot against Blacksmith for CI

Compared 19 November 2026: Depot invoices & usage (`depot org invoices`, `depot usage current`, `breakdown`, key `depot-org`) vs Blacksmith published prices. No sign-up, no trial. USD, before VAT.

- **Depot (Developer plan, invoiced):** USD 20/mo incl. 2,000 runner min + 2,000 Depot CI min (at 2 vCPU = 240,000 vCPU-s). Overage: runner min 0.004/min (pricing page: 0.006; Windows counts 2x at 2 vCPU, 4x at 4 vCPU); Depot CI 0.00005/vCPU-s (0.006 per 2-vCPU min). October invoice exact: 20 + 21.06 (7,266 Windows min - 2,000) + 11.63 (472,522 vCPU-s - 240,000) = 52.69.
- **Blacksmith (published, read 19 November 2026):** <https://www.blacksmith.sh/pricing>, <https://docs.blacksmith.sh/blacksmith-runners/overview>. Plan fee: none. 3,000 free 2-vCPU Linux min/mo (worth 12). Rates/min: Ubuntu x64 0.004 at 2 vCPU (doubling/size); Windows x64 (public beta) 0.008 at 2 vCPU, 0.016 at 4 vCPU; macOS M4 0.08. Job time rounding: not published.
- **Our seconds at both prices** (Blacksmith low: per-second; high: each job rounded up to min):

| Month | Depot | Blacksmith |
| --- | --- | --- |
| October (invoiced) | 52.69 | 33-40 |
| November (19 days × 30/19) | 90 | 65-85 |
| November w/o Windows jobs | 48 | 19-35 |

  Windows min costs same on both; gap is plan fee + Depot CI rate (0.006 vs 0.004 per 2-vCPU min).
- **Move cost:** Blacksmith runs GitHub Actions jobs only (no own workflow runner). Every repo's `.depot/workflows` -> `.github/workflows` (standard CI, Safe Chain & Semgrep jobs, `ai-review` job, ruleset required checks, Depot CI secrets -> GitHub secrets); each is a hand CI change, which goes to owner. Also lost: `depot ci diagnose` & Depot MCP tools used by recipes. Depot container builds unused (0 build min October & November). GitHub's 0.002/min charge on non-GitHub-hosted runners (postponed 17 December 2025, no new date) would add ~14/mo to Blacksmith, 0 to Depot CI.
- **Probiz Windows job (measured 20 November 2026, `depot jobs`, key `depot-org`):** GitHub `windows-latest` (2 vCPU, 7-22 September, 34 passing): median 713 s, ~0.12/job at 0.010/min. Depot `depot-windows-2025-4` (4 vCPU, since 23 September, 416 passing): median 268 s, no queue, ~0.07/job. Depot CI has no Windows sandboxes. November through 20th runner min: Probiz 2,571 (~15/mo), Stack-Atlas 3,519, release-maintenance 2,030 (last two retired 20 November; "~42" below is all three).
- **Recommendation: stay on Depot.** W/o Windows jobs, saving is 13-29/mo (~0-15 if GitHub charge returns) vs moving every repo's CI & standard. Cheaper on Depot first: retire Windows jobs (~42 of November's 90) & keep Depot CI jobs at 2 vCPU (November avg 2.2). Re-weigh if pre-VAT bill passes 100 two months running or a price changes.
