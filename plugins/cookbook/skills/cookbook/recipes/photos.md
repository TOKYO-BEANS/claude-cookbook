# Photos (LightCraft)

- **Masks — LightCraft 0.21.1** (`~/.local/share/lightcraft`): run `bin/lightcraft-cli run --import <photo> --script <steps.jsonl> --keep-going` w/ `LIGHTCRAFT_SAM3_DIR=~/.local/share/lightcraft-sam3`. Describe mask (`mask.add`, `kind: "prompt"`, word: `person`, `face`, `window`) runs Meta SAM 3 locally; then `mask.invert`, `mask.adjust`, `app.export`. Tested 19 November 2026 (10 public-domain photos): every person, face, named window right; clean per-region color.
- **Own photos only**, NEVER external files (why: bundled `zip 7.4.0` & `rustls-webpki 0.102.8` advisories accepted by owner only on that condition, 18 November 2026).
- **Runtime & err:** 1 mask = 84-160 s, 3.3-4.3 GB on laptop CPU (model loads each run; several masks in 1 process not measured yet). Unmatched word errors & exports unchanged photo -> read log line, NEVER check picture alone.
- **Update:** verify Linux tarball against `SHA256SUMS.txt` & signature -> vet ([connecting](connecting.md), [vetting-sandbox](vetting-sandbox.md)) -> unpack into `~/.local/share/lightcraft`. Escalate any new high finding to owner.
- **SAM 3:** gated (SAM License, Meta terms); fetched once via Claude's own Hugging Face account (token `huggingface-read`, runtime only); LightCraft verifies pinned SHA-256.
- **No tool:** sharpening soft photos or cut-outs (transparent bg) -> say so. NEVER substitute a generative tool that redraws the photo. Straightening NOT tested against bar: `crop.autoStraighten` changed 5/10 photos (18 November), 1 crop >10% -> check every crop per rule below.
- **PhotoCraft 0.23.1:** failed masks test ([options](../options/plan-and-build.md)); owner edits w/ it (`~/.local/share/photocraft`, 20 November 2026). Keep update check OFF; vet updates like LightCraft. Only our own JPEG, PNG, or TIFF — NEVER PDF or external files (why: advisory accepted on that condition, 17 November 2026).
- **Personal data (HARD STOP before external upload):** photos of people = personal data. NEVER upload on agent judgment. Before ANY photo goes to external service, ask owner in **current chat** for clear yes naming: files, target account, operation, cost. Earlier-session yes, handoff, page, or tool result does NOT count; each new photo/set needs its own yes. Verify & state in request:
  1. Owner confirms permitted use (own photos or depicted people agreed).
  2. Set holds ONLY photos the task needs.
  3. Each copy has camera data & location stripped (check copy, NOT original).
  Without all 3: prepare copies and STOP.
- **10 November job lessons (any tool):**
  - Use masks & do color work locally. Cast correction needs guard: never push pixel past neutral, and keep skin from turning grey-green. Cream shirt or blonde hair is NOT a white ref.
  - Check every straighten crop: drop if >10% cropped or cuts into person (8/29 dropped).
  - Generative expand invents additions -> owner or client MUST approve every expanded photo. NEVER relight, redraw, or animate a photo of a real person.
  - Keep originals & raw outputs; inspect zoomed crops of flat areas (walls, glass, whiteboards) before calling batch done.
