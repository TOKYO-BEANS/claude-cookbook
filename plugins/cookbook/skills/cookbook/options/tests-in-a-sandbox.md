# Options weighed: tests before push, sandbox vs laptop

Owner choice (20 November 2026; **updated 15 December 2026 Spine-primary switch + Option 1 gap closure**): run `TOKYO-BEANS/*` pre-push tests in **Spine's local rootless sandbox (`bin/spine-sandbox.mjs`)** (`USD 0/run`, `<3 s` local rootless Docker overhead, unconditional `--network none`, `noexec /tmp` + `/out`, `:ro /workspace`, zero host secrets) and untrusted third-party vetting in **Spine's vetting sandbox (`sandbox-run.mjs --vet` -> `scripts/spine-vet-sandbox.mjs`)**. **Depot sandboxes** stay strictly as **warm backup until owner Stop #1 cancellation sign-off (review 17 December 2026)** (`--backend depot` for `--vet`, or `--push` where a repo Spine profile lacks required locked dependency `:ro` volumes). Stay on laptop ONLY when run needs laptop itself (key store, display, or local app; per [the hook](../recipes/sandboxes-setup.md)) or repo tracks customer data (no sandbox gets it).

**Measured** 19-20 November 2026 (Ubuntu 26.04 laptop, Ryzen 5 5500U, 12 threads, mains power, each repo at `main`, install included, 5 runs each, medians):

| Suite | Laptop | boat `small` | boat `default` |
|---|---|---|---|
| claude-cookbook (734 tests) | 9.0 s | 30.1 s | 14.2 s |
| Stack-Atlas (check, lint, 782 tests) | 17.4 s | 23.3 s | 21.6 s |
| release-maintenance (CI's 68 tests) | 1.6 s | 7.1 s | not run |

`boat` overhead ~4.7 s pre-test (Gitleaks ~1, start ~2, upload ~1.5); ~USD 0.0001/run (price non-decisive). Hook names `default` for all suites: halves cookbook time for ~same plan-seconds (14.2 vs 15.1, because `small` counts half); Stack-Atlas saves 1.7 s for ~2x plan-seconds (21.6 vs 11.7). One size keeps hook simple; runs use a few seconds of 2,000,000/month.

**Weighed:**
- **Speed:** Laptop 1.3-4x faster (45-50 CPU-seconds, 0.4-0.6 GB peak; 3 concurrent cookbook runs: 15.9 s each). Hook began 17 November for a low-memory Windows PC (150 s); laptop has neither limit.
- **Isolation (decisive):** Laptop runs test code & npm packages beside unlocked key store (readable by any owner process), w/o Safe Chain. Sandbox holds no secrets.
- **CI parity:** Sandbox matches CI (Ubuntu 24.04, Node 24); laptop has Node 26. Upload omits `.git`. Since 20 November 2026, script makes upload a git checkout in sandbox pre-cmd so git-calling tests (Stack-Atlas: "own tree holds no scanner ignore file") run as in CI. CI decides either way.
- **Cost:** Near zero either way; Depot run of this suite ~USD 0.003.
- **Depot over boat:** Chosen 26 November 2026; upload scan & spend guard moved into script ([measured](sandboxes.md)).

Evidence: `~/.local/share/claude-cookbook/evidence/2026-11-20-boat-vs-local/`.
