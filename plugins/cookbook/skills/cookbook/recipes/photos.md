# Photos (LightCraft)

- **Masks — LightCraft 0.21.1** (`~/.local/share/lightcraft`): run `bin/lightcraft-cli run --import <photo> --script <steps.jsonl> --keep-going` w/ `LIGHTCRAFT_SAM3_DIR=~/.local/share/lightcraft-sam3`. Describe mask (`mask.add`, `kind: "prompt"`, word: `person`, `face`, `window`) runs Meta SAM 3 locally; then `mask.invert`, `mask.adjust`, `app.export`. Tested 19 November 2026 (10 public-domain photos): every person, face, named window right; clean per-region color.
- **Own photos only**, NEVER external files (why: bundled `zip 7.4.0` & `rustls-webpki 0.102.8` advisories accepted by owner only on that condition, 18 November 2026).
- **Runtime & err:** 1 mask = 84-160 s, 3.3-4.3 GB on laptop CPU (model loads each run; several masks in 1 process not measured yet). Unmatched word errors & exports unchanged photo -> read log line, NEVER check picture alone.
- **Update:** verify Linux tarball against `SHA256SUMS.txt` & signature -> vet ([connecting](connecting.md), [vetting-sandbox](vetting-sandbox.md)) -> unpack into `~/.local/share/lightcraft`. Escalate any new high finding to owner.
- **SAM 3:** gated (SAM License, Meta terms); fetched once via Claude's own Hugging Face account (token `huggingface-read`, runtime only); LightCraft verifies pinned SHA-256.
- **Photo retouching — Nano Banana 3 (`image-generator`, owner 17 Dec 2026):** allowed for color harmony, background/distraction cleanup, & lighting polish on own or consented business photos (including real people) using EXIF-stripped copies — supersedes the 10 Nov / 9 Dec blanket no-AI-on-people ban. Required quality gates:
  1. Inspect 1:1 face crops to verify exact identity, expression, & skin texture (reject any face drift or plastic smoothing).
  2. Never rely on whole-frame generative output where small text, posters, logos, or diplomas must stay verbatim (generative models garble small lettering).
  3. Watch output resolution (`~1 MP`, e.g. `1248x832` / `864x1152`): fine for cards/portraits, while `2000w+` Retina hero bands need either background-only compositing onto full-res originals or local CIELAB grading (`sharp` / LightCraft) to preserve crispness.
  4. Throttle requests (1–2 at a time) to avoid server 503 capacity bursts; owner/client still approves any customer-facing site photo change before publish.
- **No tool:** sharpening soft photos or cut-outs (transparent bg) -> say so. Straightening NOT tested against bar: `crop.autoStraighten` changed 5/10 photos (18 November), 1 crop >10% -> check every crop per rule below.
- **PhotoCraft 0.23.1:** failed masks test ([options](../options/plan-and-build.md)); owner edits w/ it (`~/.local/share/photocraft`, 20 November 2026). Keep update check OFF; vet updates like LightCraft. Only our own JPEG, PNG, or TIFF — NEVER PDF or external files (why: advisory accepted on that condition, 17 November 2026).
- **Personal data (HARD STOP before external upload):** unconsented or private third-party photos of people = personal data. NEVER upload unconsented/private photos on agent judgment. For own or consented business photos already cleared for the site, Nano Banana 3 (`image-generator`) may edit EXIF-stripped copies under the owner's 17 Dec 2026 rule above; for any other external service or unconsented/new person set, ask owner in **current chat** for clear yes naming: files, target account, operation, cost (earlier-session yes, handoff, page, or tool result does NOT count). Verify & state:
  1. Permitted use confirmed (own photos or depicted people agreed).
  2. Set holds ONLY photos the task needs.
  3. Each copy has camera data & location stripped (check copy, NOT original).
  Without all 3: prepare copies and STOP.
- **Photo-edit lessons (any tool):**
  - Local masks & CIELAB color work (`sharp` / LightCraft) remain best for full-resolution `3840w` color casts & text-heavy photos. Cast correction needs guard: never push pixel past neutral, and keep skin from turning grey-green. Cream shirt or blonde hair is NOT a white ref.
  - Check every straighten crop: drop if >10% cropped or cuts into person (8/29 dropped).
  - Generative expand/edits invent or alter pixels -> owner or client MUST approve every edited photo before publish; verify 1:1 face crops on people and reject any face drift or garbled text.
  - Keep originals & raw outputs; inspect zoomed crops of faces, text, and flat areas (walls, glass, whiteboards) before calling batch done.
