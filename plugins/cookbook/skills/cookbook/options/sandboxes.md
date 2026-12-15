# Options weighed: sandboxes (Spine local rootless, Depot, boat)

- **Decision (15 Dec 2026, Spine-primary switch + Option 1 gap closure):** **Spine** owns BOTH own-repo pre-push tests (`bin/spine-sandbox.mjs`, `TOKYO-BEANS/*`, `USD 0/run`, measured `~0.33–0.96 s` local rootless Docker overhead vs `8.96–32.4 s` Depot cloud VM upload+boot, unconditional `--network none`, `noexec /tmp` + `/out`, `:ro /workspace`, `TOKYO-BEANS/*` origin check) AND untrusted third-party pre-install vetting (`sandbox-run.mjs --vet`, default `--backend spine` -> Spine `scripts/spine-vet-sandbox.mjs` / `packages/runner/src/vetting-sandbox.ts`, `USD 0/run`, `--network none`, `65534:65534`, `:ro /workspace`, zero host secrets; `bin/spine-sandbox.mjs` still refuses `--vet` fail-closed w/ exit `75`). **Depot Sandboxes** stay strictly as **warm backup until owner Stop #1 cancellation sign-off (review 17 Dec 2026)** (`--backend depot` for `--vet`, or `--push`/`--claude` where a repo Spine profile lacks required `:ro` volumes; zero new Depot tooling/polish; zero cancellations before Stop #1).
- **Prior decision (26 Nov 2026): Depot sandboxes; boat cancelled** (owner yes, "Reduce Costs and Improve Workflows" chat). boat: USD 20/month (+ USD 30/month AI cred proxy, switched off that day); used 1.6% of plan (10,725/2,000,000 s in 10 days). Depot already paid per use for CI.
- **Measured (20 Nov 2026):** repo suite at `main` (745 tests incl. install), Node 24, 5 runs each, medians:

| Sandbox | Wall | Boot | Upload | Tests | Cost/run |
| --- | --- | --- | --- | --- | --- |
| boat `default` (`boat-run.mjs`) | 15.4 s | 2.0 s | in wall | 7.8 s | USD 0.0001 |
| Depot 4 vCPU | 19.8 s | 2.4 s | 8.1 s | 6.6 s | USD 0.0039 |
| Depot 2 vCPU | 31.3 s | 2.9 s | 8.0 s | 18.8 s | USD 0.0031 |

  At ~30 runs/day, Depot is well under USD 1/month vs boat USD 20. Gzip cut Depot upload (26 Nov `sandbox-run.mjs` runs in that day's handoff). Cost = Depot record (created->stopped) * vCPUs * USD 0.00005/vCPU-s (reproduced October invoice, [CI page](ci-depot-vs-blacksmith.md)).
- **Kept from boat in `sandbox-run.mjs`:** upload scan, upload list, data-shaped file stop, spend guard (Depot-record ledger, USD 10/month), timeout, 10 concurrent, stop every sandbox. Created off org tailnet, no Depot Cache creds, no CI secret.
- **Claude job (moved 27 Nov 2026):** boat AI cred proxy kept plan sign-in out of sandbox. Depot Managed Agents for Claude Code needs Team/Enterprise + self-hosted envs (owner has Max); host-bound secrets (gateway fills value; sandbox never holds it) exist only there. Its Claude Managed Agents route bills API key -> NEVER (plan-only rule). Plain sandbox runs `claude -p` with plan token as readable var: owner chose against 20 Nov, approved 27 Nov ("we put the claude subscription token on Depot then, and use opus 5.5 high") to spare laptop memory. Depot-only token, sent with job cmd only ([sandboxes-claude](../recipes/sandboxes-claude.md)).
- **Weigh again** if owner moves to Claude Team/Enterprise or Depot offers host-bound secrets to plain sandboxes (token can stay out).
- **Whole chats: boat (trial & kept 27 Nov 2026)** — owner yes on boat plan & wallet ([the page](../recipes/sandboxes-boat-chat.md)). Measured 27 Nov (22 workdays/month, 3 h model work/day):

| Setup | Machine | Claude | Token in sandbox | Idle |
| --- | --- | --- | --- | --- |
| boat `small`, T3 linked | in USD 20 plan | proxy: USD 1/day + USD 1/1000 req (~USD 51) | no, placeholders | stopped (1 s resume), free |
| Depot `small`, long-lived | USD 0.36/h (8 h: ~USD 63) | plan, no fee | yes, readable | billed while running; no stop with memory measured |

  boat ~USD 71/month (keeps plan) vs Depot ~USD 63 (token in sandbox); both spare same laptop memory. Owner kept boat 27 Nov 2026 ("option 2"): renews monthly (USD 20, next 16 Dec) for suitable chats & when laptop nears limits.
- **Chat sandbox snapshots: weighed, not built** (owner, question dialog, 27 Nov 2026). `up` resumes stopped in ~10 s, makes new in ~30 s; snapshot helps only new ones (failed, 14-day hold expired, 2nd sandbox): ~20 s saved, few times/month. Against: post-`up` snapshot carries T3 server identity & link (must take before linking) & goes stale after every T3 update. 17 Nov test-run data (0.6–0.8 s/run): `handoff/2026-11-17-boat-snapshots.md`. Weigh again if new-sandbox `up` passes 1 min.
- **Evidence:** `~/.local/share/claude-cookbook/evidence/2026-11-20-depot-vs-boat/`, `~/.local/share/claude-cookbook/evidence/2026-11-26-depot-sandboxes/`.
