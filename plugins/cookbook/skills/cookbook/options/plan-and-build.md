# Options weighed: plan and build

Chosen by fit, 15 Nov 2026. Usage counts show only what is dead after fair trial; they never pick an owner.

- **Plan, build, debug: Superpowers** — intent to verified change (brainstorm, written plan, test-first, root-cause debug, fresh evidence); `sa-*` workflows build on it. Alt: GitHub Spec Kit (per-stage spec review; owner sets outcomes, approves no specs); Claude Code plan mode (plan only, no test-first/debug discipline); tstack (starts post-code, see "ship").
- **Several agents: `sa-*` workflows** — 1 implementer + 1 reviewer/task, agent budget, evidence over opinions, built-in stops. Alt: ad hoc Workflow scripts (no budget); T3 `delegate_task` (fits own checkout, heavier in same).
- **One side piece: Cookbook dispatch profiles** — fixed model, effort & tool list per kind. Alt: untyped subagent (inherits all tools & session model); T3 delegate (whole thread for small piece).
- **Peer agent beside Claude: Gemini 4 Neon High (Antigravity)** — runs directly in T3 Code on owner's Antigravity sign-in, loads same global rules & Cookbook skills via `~/.gemini/config/`, carries full threads when Claude weekly budget is spent ([gemini](../recipes/gemini.md)).
- **Second opinion: Codex** — other vendor, already in T3 Code (paid account), reads same rules. Alt: 2nd Claude model (shares Claude blind spots); hosted reviewer ("check"); tstack `sol-loop` & `council` ("ship").
- **Code structure: Graphify** — indexed callers, impact & linked tests; `sa-*` workflows & standard already call it. Alt: Sourcegraph (hosted for many repos; ours few); Serena/LSP MCP (precise/language, extra server every session); ast-grep (syntax only, no call graph); `rg` alone (fallback: text, not structure).
- **Judgement in product code: TypeSafe / Jev** — typed answers with probabilities & explicit no-match. Alt: locked-down `claude -p` on plan token with typed answer (fallback when no primitive fits — slower & dearer/item, NEVER API since 20 Nov 2026); embeddings + threshold (no reasons, store to maintain); fixed rules (measure first: keep if >=0.925).
- **Visual design: Claude Design** — side-by-side canvas options with project design system in open tool. Alt: Figma + MCP (2nd tool, hand-off); v0/similar generators (emit own stack's code); Adobe Express (posters/social, not product screens).
- **Photo masks: LightCraft with SAM 3** — Adobe left 17 Nov 2026. PhotoCraft 0.23.1 failed 10 public-domain photos (Select Subject 1/5 people, drawn box 3/5; no learned model). LightCraft 0.21.1 (19 Nov, same photos): local SAM 3 word masks right on every person, face & window. Subject & People masks are heuristics, not used. No cut-out. Sharpening weighed: Nero AI Unblur, Upscayl, Topaz Photo AI (paid). ArtCraft Studio (generative only): NEVER on photos of real people.
- **Rented GPU: none for now** (27 Nov 2026) — Workers AI first when needed, then Modal on owner's yes ([gpu-rental](gpu-rental.md)).
- **Skills: Superpowers `writing-skills`** — tests skills like code. Alt: bundled `skill-creator` (fallback, ships with app).
- **Model/turn: model budget** — Alt: T3 Code router, both apps' fallbacks ([model-budget-setup](../recipes/model-budget-setup.md)).
- **Several subscriptions: CLIProxyAPI** ([subscription-proxy](../recipes/subscription-proxy.md)).
