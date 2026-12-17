# Options weighed: tests before push, sandbox vs laptop

Owner choice (20 November 2026; **cut over to Spine-only 17 December 2026 under Stop #1**): run `TOKYO-BEANS/*` pre-push tests in **Spine's local rootless sandbox (`bin/spine-sandbox.mjs`)** (`USD 0/run`, `<3 s` local rootless Docker overhead, unconditional `--network none`, `noexec /tmp` + `/out`, `:ro /workspace`, zero host secrets) and untrusted third-party vetting in **Spine's vetting sandbox (`sandbox-run.mjs --vet` -> `scripts/spine-vet-sandbox.mjs`)**. Depot sandboxes were retired on 17 December 2026. Stay on laptop ONLY when a run needs the laptop itself (key store, display, or local app; per [the hook](../recipes/sandboxes-setup.md)) or a repo tracks customer data (no shared sandbox gets it).

**Why isolation wins over laptop runs:**
- **Isolation (decisive):** Laptop runs test code & npm packages beside the unlocked OS key store (readable by any owner process). Spine's local rootless sandbox holds zero host secrets, mounts `/workspace:ro`, disables networking (`--network none`), and drops all capabilities.
- **Speed & cost:** Spine local rootless sandboxes (`~0.33–0.96 s` container overhead, `USD 0/run`) eliminated both the `8–32 s` upload/boot tax and per-vCPU-second billing of retired cloud sandboxes (historical boat/Depot comparison in [sandboxes](sandboxes.md); evidence `~/.local/share/claude-cookbook/evidence/2026-11-20-boat-vs-local/`).
- **CI parity:** Spine sandboxes share the same rootless Docker image and immutable `:ro` `spine-ro-<name>` dependency volumes as Spine Smart Change Runner.
