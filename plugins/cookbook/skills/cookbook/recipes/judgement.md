# Classification and judgment (Jev)

- **When:** text or image judgment rules cannot make over **local/private state** (`jev-1.14.0`, USD 0.042/M input tok, PNG/JPEG inputs + `Box` image coordinates, 64k def / 262k via `TypeSafe-Danger-Zone-Long-Context: true`): routing, tagging, ranking, matching, extraction choices, "is this the same thing", gating actions. For **live-web** typed verdicts needing current public facts & citations, use **Parallel Decisions** ([research](research.md); NEVER send private data there).
- **Contract:** typed outputs, explicit "no match / uncertain", cache by input fingerprint, eval on labelled examples NEVER sent as inputs.
- **Hard limits:** keep exact calculations, permissions & fixed business rules in code. Confidence alone NEVER authorizes writes or clears security findings. Literal fallback NEVER gets validated-classification authority.
- **Data people use:** judgment changing it needs summary, changes & undo ([agent-changes](agent-changes.md)).
- **Community demos:** Jev hook, compaction pkg, approval demo = ref design ONLY. NEVER reason for transcript uploads, approval bypass, or weaker cred handling.
- **Baseline first:** measure fixed rule & write bar pre-call. Local test (Oct 2026, small sets, 1 labeller/set): Jev cleared bar 5/19 tries, NEVER where fixed rule scored >=0.925.
- **List match (projects/files/tools):** 1 Choice over list + 2 Nouls in 1 request: `"does it point to any of these?"` & `"could it mean more than one?"` (0.917 on 24 held-out, 7 answered `"which one?"`, vs 0.417 word overlap).
- **TypeSafe demos (MEGA livestream, 8 Oct 2026):**
  - **Menu is the product:** Jev always picks an option -> missing choice wins as nearest neighbour -> add `"none of these"`. Narrow growing lists in code (search) first; max 255 options/pick.
  - **Gate & pin:** gate Choice on lead over even split (`1/n`), NOT raw top score. Set per-action bar by mistake cost. Keep bar clear of everyday inputs because same text scores slightly differently each time. Pin tested model. NEVER `jev-latest`.
  - **Batch:** ask every question that may apply in 1 request; read only those that do.
  - **Graduate:** log picks & scores. Unvarying picks -> plain code rules (stop calling model); Jev stays for unseen text.
