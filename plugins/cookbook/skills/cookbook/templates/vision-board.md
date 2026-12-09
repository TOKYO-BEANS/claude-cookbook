# <Project Name> · Modular Vision Board

> Repository: `<org>/<repo>` · Order: Top → Bottom (Start Here → Cutover) · No dates or timelines · Every slot is modular and swappable.
> Visual version: [vision-board.html](vision-board.html)

## North Star Pillars

- **<Pillar 1 — e.g. Core Architecture>:** <One-sentence outcome that guides every trade-off.>
- **<Pillar 2 — e.g. Operator Simplicity>:** <One-sentence simplicity or UX invariant.>
- **<Pillar 3 — e.g. Ownership & Portability>:** <One-sentence vendor-independence or security invariant.>
- **<Pillar 4 — e.g. Predictable Cost>:** <One-sentence cost or resource boundary.>

## Status Legend

- `[DONE]` / `[LIVE]` — Built, verified, or running in production
- `[BUILT]` — Built & tested; pending live rollout or cutover
- `[CURRENT PICK]` — Decided design, ready to build
- `[PROOF GATE]` — Must pass real-work proof before retiring the prior tool/path
- `[KEEP EXTERNAL]` — Intentionally kept on managed/cloud service (best ROI)
- `[DEFERRED]` — Planned for a later milestone or hardware/scale step

---

## Step 1 · Start Here · Local Proof & Zero-Cost Validation
*Prove quality and fit on real workloads before committing spend or cancelling existing tools.*

- **1A · <First Proof Slot>** `[CURRENT PICK]`
  - **Pick / Built:** <Concrete artifact, benchmark, or tool being proven.>
  - **Replaces:** <Prior tool, manual step, or vendor workflow.>
  - **Proof Gate / Swap:** <Exact measurable pass bar; fallback swap option if it misses.>
- **1B · <Second Proof Slot>** `[CURRENT PICK]`
  - **Pick / Built:** <Concrete artifact or trial scope.>
  - **Replaces:** <Prior tool or workflow.>
  - **Swap:** <Drop-in alternative if requirements shift.>

---

## Step 2 · Foundation · Runtime, Access & Storage
*Establish the repeatable runtime, least-privilege access boundary, and verified backups.*

- **2A · <Compute / Host Split>** `[CURRENT PICK]`
  - **Setup:** <Primary execution environment + operator/admin boundary.>
  - **Later Swap:** <Future scaling or hardware swap path.>
- **2B · <Access, Secrets & Backups>** `[CURRENT PICK]`
  - **Setup:** <Network boundary, secret storage, encrypted backups, and restore check.>
  - **Swap:** <Alternative storage or edge provider.>
- **2C · <Optional Deferred Capability>** `[DEFERRED]`
  - **Current:** <What handles this job today without extra cost.>
  - **Later Swap:** <Trigger condition and replacement.>

---

## Step 3 · Core System · Primary Workflow
*The minimal cohesive core that delivers the main outcome without unnecessary glue.*

- **3A · <Core Data / State Layer>** `[CURRENT PICK]`
  - **Pick / Built:** <Storage engine, schema, and key invariants.>
  - **Replaces:** <Previous fragmented state or manual tracking.>
  - **Swap:** <Fallback engine if scale/needs change.>
- **3B · <Integration / Bridge Layer>** `[CURRENT PICK]`
  - **Pick / Built:** <How existing tools and contributors interact with the core.>
  - **Later Swap:** <Longer-term simplification.>

---

## Step 4 · Verification · Checks, Security & Automation
*Deterministic gates and bounded checks that prove every change before release.*

- **4A · <Automated Test & Build Runner>** `[CURRENT PICK]`
  - **Pick / Built:** <Isolated execution environment, pinned images, caching rules.>
  - **Replaces:** <Previous CI or manual test path.>
  - **Swap:** <Alternative runner.>
- **4B · <Security & Quality Gates>** `[CURRENT PICK]`
  - **Pick / Built:** <Static analysis, secret scanning, visual/copy checks, review rubric.>
  - **Rule / Swaps:** <Non-negotiable gate invariant (e.g. AI never waives deterministic findings) + swappable engines.>

---

## Step 5 · Operator View, Keepers & Cutover
*One clear surface for decisions and rollbacks; retire old systems only after real-work proof.*

- **5A · <Operator Surface / Dashboard>** `[CURRENT PICK]`
  - **Pick / Built:** <Single screen or CLI for open decisions, diffs, status, and one-step rollback.>
  - **Replaces:** <Checking multiple separate dashboards.>
- **5B · <Keep External (Best ROI)>** `[KEEP EXTERNAL]`
  - **Keep:** <Services intentionally retained because building in-house is worse ROI.>
- **5C · <Cutover & Retirement Gate>** `[PROOF GATE]`
  - **Proof Criteria:** <Objective metrics and real-run count required before switching traffic or cancelling vendors.>
  - **Rule:** Never cancel or disable an existing safety gate before its replacement passes on real work and gets explicit owner sign-off.
