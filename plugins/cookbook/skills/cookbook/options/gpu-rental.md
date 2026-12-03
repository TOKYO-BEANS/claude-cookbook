# Options weighed: renting a GPU for creative work

**Decision (27 November 2026): rent no GPU now** (measured/read same day). No current job is blocked by missing GPU: generative work already runs on provider GPUs, masks tool cannot use NVIDIA, nothing renders/transcribes often enough for a machine. Order when needed: **Cloudflare Workers AI** first (our account, free daily allowance, no new service), then **Modal** (per-sec, USD 30/mo free compute; new sign-up -> owner's yes first).

## Jobs vs rented GPU

Laptop: AMD Ryzen 5 5500U, 12 threads, 13 GB, AMD Radeon (no CUDA).

| Job | Now | Rented GPU |
| --- | --- | --- |
| ArtCraft Studio & MCP (images, video, 3D, voice) | ArtCraft cloud models (Nano Banana, FLUX, Kling, Veo...), credits | No gain: already on their GPUs; own GPU runs open models only, not ones it sells |
| LightCraft masks (SAM 3) | CPU: 84-160 s, 3.3-4.3 GB/mask | No gain as built: no CUDA in build; remote SAM 3 hits Mac (Metal) via SSH only. Other SAM 3 needs own vetting + masks test; photos of people are upload stop |
| Blender, Cycles | CPU | Faster (measured: 1920x1080, 128 samples, plain scene = 84.6 s here). Proof only -> no load to rent for |
| Watching video (yt-dlp, ffmpeg) | Network + CPU: 19 contact sheets of 33-min video in 37 s | No gain worth machine |
| Speech to text (Whisper) | None (uncaptioned video has no route) | Gain, but Workers AI Whisper runs per audio min w/o machine |
| Local LLMs | None (Claude on plan) | None planned |

## Rentals (official pages, prices USD)

| Provider | Entry GPU | Large GPU | Billing; start | Free |
| --- | --- | --- | --- | --- |
| **Cloudflare Workers AI** | Per call (no machine): Whisper 0.0005/audio min; FLUX.1 schnell ~0.00005 / 512x512 tile | FLUX.2 dev & klein, Lucid Origin (~0.007/tile) | 0.011 / 1,000 neurons; no machine start | 10,000 neurons/day (~0.11) |
| **Modal** | L4 0.80/h (0.000222/s), A10 1.10/h | A100 80 GB 2.50/h, H100 3.95/h | Per sec, idle unbilled; container start (seconds w/ memory snapshots) | USD 30/mo Starter (0 plan) |
| **RunPod** | Pods: L4 0.69/h, RTX 4090 0.89/h; Serverless 24 GB 0.75/h | Pods: A100 80 GB 1.19 (Community)-2.19/h (Secure), H100 SXM 2.69-4.39/h; Serverless H100 PRO 5.89/h | Per sec rounded up; Serverless bills cold start + 5 s idle (def) | None found |
| **Vast.ai** | Marketplace: L4 from 0.19/h (med 0.32), RTX 4090 med 0.48/h | A100 SXM4 med 0.84/h, H100 SXM from 1.73/h | Per sec, no min; prices change hourly | None found |
| **Lambda** | A10 1.29/h, A6000 1.09/h | A100 40 GB 1.99/h, H100 PCIe 3.79/h, SXM 4.89/h + VAT | Whole instances; "in minutes" | None |
| **boat** | No GPU: 4 CPU sizes (`boat new --type`, CLI 1.0.106) | — | — | — |
| **Depot** | No GPU for sandboxes/Depot CI. GPU runners Business plan only (price not published) | — | — | — |

Workers AI live model list (key-store token, 27 November 2026): text-to-image (FLUX.1 schnell, FLUX.2 klein 4B & 9B, FLUX.2 dev, Leonardo Phoenix, Lucid Origin); speech-to-text (Whisper, Whisper large-v3-turbo, Deepgram Nova-3 & Flux); no segmentation model.

## Keys & data

- **Keys (env vars via `with-key.mjs` at run time, [keys](../recipes/keys.md)):** Workers AI: Cloudflare token (`cloudflare-wrangler` reads model list; running a model may need a token w/ Workers AI permission); Modal: `MODAL_TOKEN_ID` & `MODAL_TOKEN_SECRET` (2 nested `with-key.mjs` calls); RunPod: `RUNPOD_API_KEY`; Vast.ai: `VAST_API_KEY`; Lambda: API bearer key.
- **NEVER run setup commands** (`modal token set`, `runpodctl doctor`, `vastai set api-key`) because they write keys in plain text (`~/.modal.toml`, `~/.runpod/config.toml`, `~/.config/vastai/vast_api_key`).
- **Data:** Workers AI: Cloudflare does not train on processed data & keeps no inputs/outputs of plain call. Modal: inputs/outputs kept <=7 days then deleted, encrypted at rest; region pinnable. Vast.ai: community hosts = other people's machines (Docker isolation); Secure Cloud (data centres) for private data. RunPod: storage may be deleted when balance runs out.
- **Photo stop:** any upload of a photo of a person stays under photo rules ([photos](../recipes/photos.md)), regardless of host.

## Why this order

- **Workers AI:** no new service or machine start/stop. Free allowance covers ~220 min Whisper or ~2,000 FLUX.1 schnell tiles/day. No segmentation model. Runs own models only.
- **Modal:** machine rental for real GPU job (Blender render, model Workers AI lacks): per-sec, idle unbilled, free USD 30 = ~37 h L4/mo. Sign-up (even free) requires owner's yes.
- **Not first:** RunPod (cheaper large GPUs, but Serverless bills cold start); Vast.ai (cheapest, but other people's hosts -> public data only); Lambda (whole instances, long jobs); boat & Depot (no GPU).

**Weigh again** when a job runs often enough to wait on: weekly Blender renders, Whisper on long videos, or a model Workers AI lacks.

Sources (read 27 November 2026): developers.cloudflare.com/workers-ai/platform/pricing & /data-usage, modal.com/pricing & /docs/guide/security, runpod.io/pricing, docs.runpod.io/serverless/pricing, vast.ai/pricing & /compliance, lambda.ai/pricing, depot.dev/pricing, docs.boat.dev/pricing. Evidence: `~/.local/share/claude-cookbook/evidence/2026-11-27-gpu-rental/`.
