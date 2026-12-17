# 17 December 2026: Hold Shopify CLI 5.2.5, uv 0.13.16, and mise 2026.12.9 on vetting findings

## Owner decisions recorded

Chat: `mcp:launch:6cca3ffbfdec368c267a8e0299d2d16909763912c00dfd5ef9ba89cc264250f5` ("Cookbook: today's routine updates, stale board cleanup & auto-run fixes").

1. **Initial approval to vet (16 December 2026, ~08:22 UTC):**
   - **Question as asked:** "Today's report flagged 3 updates that still need your approval under Stop #5: Shopify CLI (5.2.1 to 5.2.5 — notes mention a breaking change or deprecation), mise (2026.12.4 to 2026.12.9 — non-routine binary with breaking/risky notes), and uv (0.13.13 to 0.13.16 — non-routine binary). Option 1 wins because we run full Gitleaks, OSV-Scanner, Trivy, and sandbox vetting on all three right now via Gemini failover and stop immediately if any scan finds a new advisory. Option 2 updates only uv (no breaking-note flag) and holds Shopify CLI and mise back. (Depot CLI stays skipped until tomorrow's 17 Dec review.)"
   - **Owner's verbatim answer:** `"(Recommended) Vet and install all 3 (Shopify CLI 5.2.5, uv 0.13.16, mise 2026.12.9)"`
   - All three releases were still under the 24-hour publish-age minimum at `2026-12-16T08:22:44Z`, so vetting was snoozed until `2026-12-17T04:00:00Z` after all three cleared 24 hours.

2. **Stop #5 / Stop #6 vetting holds (17 December 2026, ~07:09 UTC):**
   - **Shopify CLI 5.2.1 -> 5.2.5 — Question as asked:** "Shopify CLI 5.2.5 failed Spine's vetting pre-run (exit 1) due to 18 package lifecycle install hooks and 6 Gitleaks generic-api-key hits (same 6 bundled-code patterns as 5.2.1; 0 OSV/Trivy vulnerabilities; Depot sandbox ran with 0 surprises but cannot clear Spine's failure). Option 1 wins because Shopify CLI 5.2.1 already works and staying avoids overriding a failed Spine pre-run gate. Option 2 explicitly accepts the 6 Gitleaks hits and lifecycle hooks for 5.2.5 and installs with --ignore-scripts (so none of those hooks run locally)."
     - **Owner's verbatim answer:** `"(Recommended) Stay on Shopify CLI 5.2.1 until Spine pre-run handles known hooks and hits"`
   - **uv 0.13.13 -> 0.13.16 — Question as asked:** "uv 0.13.16 (checksum OK, 0 high/critical, 0 Gitleaks) has 4 new unrated RustSec advisories compared to 0.13.13 (serde_json@1.0.154 RUSTSEC-2026-0649, 0650, 0659 and unmaintained pin-utils@0.1.0 RUSTSEC-2026-0441; 11 older advisories fixed) plus Spine sandbox no-result (exit 75, no binary-OSV yet). Option 1 wins because uv 0.13.13 works cleanly and holding avoids accepting newly surfaced serde_json advisories before a patched release lands. Option 2 explicitly accepts those 4 unrated advisories for 0.13.16 and runs the Depot backup sandbox before installing."
     - **Owner's verbatim answer:** `"(Recommended) Stay on uv 0.13.13 until the 4 new advisories clear"`
   - **mise 2026.12.4 -> 2026.12.9 — Question as asked:** "mise 2026.12.9 (checksum OK, 0 Gitleaks, 0 Trivy, 0 new advisories vs 2026.12.4) still carries 1 HIGH vulnerability (gix@0.89.0 GHSA-q54r-jf2p-rfr2: untrusted .git/config can bypass .git path protection) plus 1 medium (rsa timing) and Spine sandbox no-result (exit 75). Option 1 wins because high-severity findings never auto-carry forward and mise 2026.12.4 already works. Option 2 explicitly accepts GHSA-q54r-jf2p-rfr2 for 2026.12.9 and runs the Depot backup sandbox before installing."
     - **Owner's verbatim answer:** `"(Recommended) Stay on mise 2026.12.4 until gix GHSA-q54r-jf2p-rfr2 is fixed"`

## What changed

- **Zero tool installs performed:** Shopify CLI remains on `5.2.1` (`~/.local/share/shopify-cli`), `uv` / `uvx` remain on `0.13.13` (`~/.local/bin/uv`, `~/.local/bin/uvx`), and `mise` remains on `2026.12.4` (`~/.local/bin/mise`).
- **Completed one-time wake task deleted:** `scheduled-task:8129246c-7eac-4760-be6a-fa6230aff692`.
- **Handoff record added:** This post-merge owner-answer handoff entry (`handoff/2026-12-17-hold-shopify-uv-mise-vetting-findings.md`).

## Verification

- **Publish age (>24h verified at `2026-12-17T04:00:24Z`):** `mise 2026.12.9` (`2026-12-15T11:30:45Z`), `Shopify CLI 5.2.5` (`2026-12-15T14:52:58.260Z`), `uv 0.13.16` (`2026-12-16T03:51:36Z`).
- **Shopify CLI 5.2.5 (`pinned-vet.sh shopify-cli @shopify/cli 5.2.5`):** OSV read 82 packages (0 advisories); Trivy 0 vulnerabilities, 0 secrets; Gitleaks 6 `generic-api-key` hits (same 6 bundled-code patterns as 5.2.1); Spine `--vet` pre-run exited `1` (`verdict=fail`: `manifest=fail` on 18 lifecycle hooks, `gitleaks=fail (findings=6)`). Depot warm-backup sandbox (`7h90nh35f392n5t`) exited `0` (`@shopify/cli/5.2.5`, 0 unexpected network/file writes), preserved as diagnostic data only and not used to override Spine's pre-run failure.
- **uv 0.13.16 (`binary-vet.sh uv 0.13.16 "./uv-x86_64-unknown-linux-gnu/uv --version"`):** SHA-256 verified against `uv-x86_64-unknown-linux-gnu.tar.gz.sha256`; tag `0.13.16` `Cargo.lock` fetched; OSV read 1,806 packages (43 unique advisories: 1 existing medium `rsa@0.9.10 RUSTSEC-2023-0071`/`GHSA-c38w-74pg-36hr`, 42 unrated including 4 new vs 0.13.13: `serde_json@1.0.154 RUSTSEC-2026-0649/0650/0659` and `pin-utils@0.1.0 RUSTSEC-2026-0441`; 11 older fixed); Gitleaks 0 findings; Trivy 2 MEDIUM, 0 secrets; Spine `--vet` exited `75` (`osv=no-result`, binary plugins absent).
- **mise 2026.12.9 (`binary-vet.sh mise 2026.12.9 "./mise/bin/mise --version"`):** SHA-256 verified against `SHASUMS256.txt`; tag `v2026.12.9` `Cargo.lock` fetched; OSV read 1,228 packages (22 unique advisories, 0 new vs 2026.12.4: 1 HIGH `gix@0.89.0 GHSA-q54r-jf2p-rfr2`, 1 medium `rsa@0.9.10`, 20 unrated); Gitleaks 0 findings; Trivy 0 vulnerabilities, 0 secrets; Spine `--vet` exited `75` (`osv=no-result`, binary plugins absent).
- **Cookbook structural & density checks:** `node scripts/check.mjs --room` and `node /home/agent/work/spine/bin/spine-sandbox.mjs --push .` pass prior to Spine Change submission.

## Dead ends

- Spine `--vet` returned `exit 75` (`osv=no-result`, `scanned=0`) for both Rust release binaries (`uv 0.13.16`, `mise 2026.12.9`) even with `Cargo.lock` placed in `lock/`, because Spine's vetting pre-run does not yet include binary OSV plugins or `lock/` scanning.
- Spine `--vet` failed (`exit 1`) on `Shopify CLI 5.2.5` due to 18 transitive npm lifecycle hooks (`prepare`/`postinstall`) and 6 Gitleaks hits; running Depot warm backup (`7h90nh35f392n5t`) does not override a failed Spine pre-run gate.

## Evidence

- Preserved vetting artifacts on Spine: `~/.local/share/vetting/shopify-cli-5.2.5/out/`, `~/.local/share/vetting/uv-0.13.16/out/`, `~/.local/share/vetting/mise-2026.12.9/out/`.
- Spine Change CI, Atlas Guard, AI review, and mirror sync recorded on Spine (`spine.nofix.dev`) for this handoff entry.

## Outstanding

- **Shopify CLI (`5.2.1` held):** Re-test on a future release or once Spine `--vet` pre-run supports known lifecycle-hook / accepted-finding handling without bypassing the gate.
- **uv (`0.13.13` held):** Re-vet when a release clears `serde_json` `RUSTSEC-2026-0649/0650/0659` and `pin-utils` `RUSTSEC-2026-0441` (and once Spine `--vet` supports binary/Cargo.lock OSV scanning).
- **mise (`2026.12.4` held):** Re-vet when a release upgrades `gix` to clear HIGH `GHSA-q54r-jf2p-rfr2`.
