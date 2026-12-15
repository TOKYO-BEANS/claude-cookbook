---
name: cookbook
description: Task-to-tool recipes and stack tool list. Use starting any non-trivial task or choosing tools/skills for research, web pages, code search, security scanning, CI, releases, hosting, deploys, classification or ranking, model choice, debugging, reverse engineering, visual design, photos, SEO, Wix sites, mail (drafts, mail.proton.me links), customer-visible live site changes (visual check), Claude Code add-ons, scripted `claude -p` runs, or multi-agent work. Also use when asked "what should we use for…", "how do we usually…", or mentioning cookbook.
---

# Cookbook

Each job has 1 owner & 1 fallback: find job -> prove owner connected (1 real call; configured != working) -> `Read` & follow recipe when job arises. Owner missing/fails -> fallback & say so.

- Recipes: `recipes/` beside this file (1 `Read` each). Rationale: [build](options/plan-and-build.md), [check](options/check.md), [ship](options/ship.md), [reach outside](options/reach-outside.md), [keep healthy](options/keep-healthy.md).
- `catalog.json` lists stack tools: add/change/retire in `catalog.json`, map & recipe in 1 PR; run `npm test`. Delete retired tools (git history is record).
- **Spine-primary (owner 15 Dec 2026):** Spine (`spine.nofix.dev`) + local `graphifyy` own `TOKYO-BEANS/*`; GitHub, Depot & Graphify Pro = **2-day warm backup until 17 Dec 2026** ("backup" below; zero new GitHub/Depot tooling/polish; zero cancellations until owner Stop #1 yes).

## The map

| Job | Owner | Fallback | Recipe |
| --- | --- | --- | --- |
| **Plan and build** | | | |
| Plan, build, debug change | **Superpowers** skills | same steps inline | [building](recipes/building.md), [debugging](recipes/debugging.md) |
| Long program-checked job: run until pass | **Claude Code** `/goal` | Stop hook w/ script check | [goal-runs](recipes/goal-runs.md) |
| Several agents on 1 job | named **`sa-*`** workflows, in budgets | plain parallel subagents | [workflows](recipes/workflows.md) |
| Bounded side piece: edit, cited answer, read-only review/step | Cookbook dispatch (`cookbook:*`) | T3 `delegate_task` (own checkout only) | [dispatch](recipes/dispatch.md) |
| Teaming beside Claude (`TOKYO-BEANS/*`) | **Gemini** (4 Neon High), start check | **Claude Code** or **Codex** | [gemini](recipes/gemini.md), [teaming](recipes/gemini-teaming.md) |
| Non-Claude 2nd opinion (consult), our work | **Codex** (`delegate_task`: unattended post-checks or supervised; NEVER outside text) | `cookbook:review` | [codex](recipes/codex.md), [codex-consult](recipes/codex-consult.md) |
| Code structure: defs, callers, impact, AST graph (`TOKYO-BEANS/*`) | **graphifyy** (`--code-only`) | `rg` & reading (Graphify Pro backup) | [code-navigation](recipes/code-navigation.md) |
| Literal string, comment, config value | `rg` | — | — |
| Product code judgement: classify, route, rank, match, extract | **TypeSafe / Jev** | plan-token `claude -p` w/ typed answer | [judgement](recipes/judgement.md) |
| Look of anything visual | **Claude Design** | plain HTML mockup | [visual-design](recipes/visual-design.md) |
| Photo masks by word, region colour. Sharpen/cut-out/straighten: none | **LightCraft**, own photos | none: say so | [photos](recipes/photos.md) |
| Images, 3D, videos; new PDFs, notebooks; generative images | **ImageMagick**, **Typst** & kit; **yt-dlp**, **ffmpeg**; **ArtCraft Studio** | — | [creative-kit](recipes/creative-kit.md), [video](recipes/video.md), [documents-kit](recipes/documents-kit.md), [artcraft](recipes/artcraft.md) |
| Long English prose | **stop-slop** skill | — | — |
| How shipped software works w/o source | **REA** | `rea` CLI | [rea](recipes/rea.md) |
| Write or edit skill | **Superpowers** `writing-skills` | bundled `skill-creator` | — |
| Inbox -> project & model; Fable, Opus, banked resets | intake & model-budget scripts/hooks in **T3 Code**; dispatch profiles | current thread model, say aloud | [intake](recipes/intake.md), [model-budget](recipes/model-budget.md) |
| Multiple Claude/Codex subscriptions, 1 local address | **CLIProxyAPI** | 1 subscription as is | [subscription-proxy](recipes/subscription-proxy.md) |
| **Check** | | | |
| Tests, builds, container images (`TOKYO-BEANS/*`) | **Spine** Smart Change Runner | Depot CI (backup); GHA exception | [ci-releases](recipes/ci-releases.md) |
| Rule holding for every input (small pure decision code) | **fast-check** property test | example tests | [property-tests](recipes/property-tests.md) |
| Proof rule holds for every input (post property tests; Spine build, Depot backup) | **Lean** model + proofs | property tests | [lean](recipes/lean.md) |
| Every change / PR review | **Spine** AI Change Reviewer (Claude Opus + Gemini 4 Neon failover) | Depot `ai-review` (backup); non-author fallback | [ai-review](recipes/ai-review.md) |
| Commit range review, no PR | **sa-review** | `cookbook:review` subagent | [workflows](recipes/workflows.md) |
| Whole repo structure: where to deepen | **architecture-review** | `cookbook:review` walk | [architecture-review](recipes/architecture-review.md) |
| Scan our code (SAST) | **Spine** Atlas Guard Change-Gate | Depot `codeql` (backup) | [codeql](recipes/codeql.md) |
| Vulnerable dependencies | **Spine** Dep Watch (OSV + direct **Aikido** feed) | Semgrep Supply Chain (backup) | [security](recipes/security.md) |
| Leaked keys at push | **Spine** Atlas Guard Push-Gate | GitHub Secret Protection (backup) | [security](recipes/security.md) |
| Malicious packages at install | **Spine** Dep Watch direct **Aikido** feed | Safe Chain CI backup | [security](recipes/security.md) |
| Dependency updates | **Spine** Dep Watch | Dependabot (backup) | [security](recipes/security.md) |
| Open CodeQL alerts & Semgrep findings | **sa-triage** | — | [workflows](recipes/workflows.md) |
| Vet outside code before install | vetting scripts: **Gitleaks**, **OSV-Scanner**, **Trivy** -> **Depot** sandbox (`--vet` only) | none: "no result" stops install | [connecting](recipes/connecting.md), [vetting-sandbox](recipes/vetting-sandbox.md) |
| Live site visual check (customer-visible change) | **Spine** Site Inspector / site check script | none: no recorded/approved check or pass -> ask owner | [visual-check](recipes/visual-check.md) |
| Agent config: permissions, hooks, MCP servers | **AgentShield** on sanitized copy | — | [agent-audit](recipes/agent-audit.md) |
| Claude setup & instruction file health | **doctor-plus** | Claude Code `/doctor` | [add-ons](recipes/add-ons.md) |
| **Ship** | | | |
| Source control, changes, sync/deploy bridge | **Spine** Change Engine (`spine-live-bridge.mjs`), **Git** | GitHub via `gh` (backup) | [ci-releases](recipes/ci-releases.md) |
| Stacked / conflict-first local VCS (colocated Git) | **jj** | **Git** | [jj](recipes/jj.md) |
| PR text | **pr-text** | plain prose | — |
| Finished change -> merged PR | **sa-release** (`merge: true`) | `gh pr merge`, once merge condition holds | [ci-releases](recipes/ci-releases.md) |
| After merge / deploy | **Release Maintenance** via **sa-release** | `release-maintenance` skill inline | [ci-releases](recipes/ci-releases.md) |
| Hosting, edge, storage, access | **Cloudflare** (Wrangler / `cf`); **Vercel** (Next.js) | — | [cloudflare](recipes/cloudflare.md), [vercel](recipes/vercel.md) |
| Wix site | **Wix** MCP | built-in browser on Wix dashboard | [wix](recipes/wix.md) |
| Shopify store / theme | **Shopify CLI** & **Shopify theme skills** | built-in browser on Shopify admin | — |
| Product analytics, replays, flags, surveys, errors | **PostHog**, `posthog-exec.mjs` | — | [posthog](recipes/posthog.md) |
| Onboard repo onto standard | **sa-onboard** | — | [workflows](recipes/workflows.md) |
| **Reach outside** | | | |
| Current fact, docs lookup, comparison | **Parallel** Search | native web search, say aloud | [research](recipes/research.md) |
| Read 1 known page, PDF, JS-heavy site | **Firecrawl** scrape / parse | Parallel `web_fetch` | [firecrawl](recipes/firecrawl.md) |
| Local offline-first public scrape/crawl (zero credits) | **firecrawl-local** (`FIRECRAWL_CLOUD=off`) | **Firecrawl** | [firecrawl](recipes/firecrawl.md) |
| Site URLs / crawl | **Firecrawl** map / crawl w/ real `limit` | — | [firecrawl](recipes/firecrawl.md) |
| Solved technical problem; public repo code | **Firecrawl** developer search | `gh search` | [research](recipes/research.md) |
| Papers & studies | **Firecrawl** research index | Parallel Search | [research](recipes/research.md) |
| Typed records: companies, people, jobs, filings, places | **Firecrawl** Alexandria | Parallel FindAll | [firecrawl](recipes/firecrawl.md) |
| 1 question across 10-50 pages | web batch script | Parallel Search excerpts | [web-batch](recipes/web-batch.md) |
| Multi-source cited answer | **sa-research** | Parallel `web_research` | [workflows](recipes/workflows.md) |
| Multi-step public page: click, fill, screenshot | **Stagehand**, child session | `browse` CLI, cmd/step | [stagehand](recipes/stagehand.md) |
| Public page via script / 1 step | **Browserbase**, `browse` CLI | Firecrawl, if reading suffices | [cloud-browser](recipes/cloud-browser.md) |
| Site needing sign-in | **agent-browser** w/ vault login | built-in browser, owner signs in | [sign-ins](recipes/sign-ins.md) |
| Web logins | **Proton Pass CLI**, vault "Claude" | owner signs in | [sign-ins](recipes/sign-ins.md) |
| Keys & tokens | OS key store via `with-key.mjs` & `key-header.mjs` | — | [keys](recipes/keys.md) |
| Owner's Proton mail | **Proton Mail Bridge** | web app | [proton-mail](recipes/proton-mail.md) |
| Google Drive/Sheets/Docs/Calendar/Search Console/Analytics | **Google Workspace CLI** via `google` | — | [google](recipes/google.md) |
| Own-repo pre-push tests & runs (`TOKYO-BEANS/*`) | **Spine** local rootless sandbox (`bin/spine-sandbox.mjs`) | Depot sandboxes (backup while profile rolls out) | [sandboxes](recipes/sandboxes.md) |
| Website SEO research | Search Console via **Google Workspace CLI** + **Firecrawl** | Firecrawl scrape, 1 page | [seo](recipes/seo.md) |
| Connect new app / service | **Cookbook** first -> lightest route | — | [connecting](recipes/connecting.md) |
| Office files; editing PDFs | bundled `docx`, `pdf`, `pptx`, `xlsx` skills | — | — |
| **Keep healthy** | | | |
| Keep big output out of chat | **context-mode** | ranged `Read` & `rg` | [context-mode](recipes/context-mode.md) |
| Compaction | Jev compaction (`fast-jev-compaction-atlas` plugin) | built-in compactor | [compaction](recipes/compaction.md) |
| Open owner questions & settling chats | Cookbook `owner-questions` Stop hook (**TypeSafe / Jev**) | hook phrase list, say aloud | [owner-questions](recipes/owner-questions.md) |
| Owner replies: clear, low-fatigue, context-sized | global `CLAUDE.md` & weekly-lessons length check | — | [owner-replies](recipes/owner-replies.md) |
| Parallel chats: other chat's question or held area/files | `owner-answers` hooks & `board.mjs`; **T3 Code** thread list/read | manual checks pre-ask/edit | [parallel-chats](recipes/parallel-chats.md), [board](recipes/board.md) |
| Memory; lessons | repo handoff (`HANDOFF.md` / `handoff/`); auto-memory (owner prefs) | — | [parallel-chats](recipes/parallel-chats.md), [learning-loop](recipes/learning-loop.md) |
| Scheduled plain script | systemd user timer | — | [scheduled-runs](recipes/scheduled-runs.md) |
| Scheduled agent run | **T3 Code** scheduled task | — | [scheduled-runs](recipes/scheduled-runs.md) |
| Scripted Claude Code (`claude -p`) | scripted-runs rules | — | [scripted-runs](recipes/scripted-runs.md) |
| Updates, broken connections, close dates | Cookbook `stack-updates` skill | — | [update-check](recipes/update-check.md) |
| Where session runs | **T3 Code** | Claude Code in terminal | [boat](recipes/sandboxes-boat-chat.md), [spine round-trip](recipes/spine-roundtrip.md) |

## Ground rules (every recipe)

- Owner sets outcome; agent plans, builds, merges, deploys, verifies w/o asking. Checks decide ([ci-releases](recipes/ci-releases.md)).
- Stop & ask owner for:
  - Spend (new paid service, plan change, paid batch >limit); unrecoverable data deletion (disposable regenerable scratch >1h in `/tmp`, `~/.cache/*-tmp`, or known test/rehearsal temp prefixes exempted; never `rm -rf` or real data/repos/DBs/creds/backups).
  - Customer-visible live site change (Wix/Shopify/any host) w/o visual check pass (ALWAYS ask until in project `CLAUDE.md` & owner approved once).
  - Owner-only access / access change; 1st publication; message to others; uninstall; new tool, new advisory, or major/breaking update (vetted >24h minor/patch/0.x & CI-only bumps w/ 0 new advisories, 0 high/critical & no breaking/hook/perm change are routine in interactive sessions).
  - Manual CI/secret edits (`.depot/**`, `.github/workflows/**`) EXCEPT strictly CI-tightening PRs (add checks/scans, raise flaky timeouts, 0 weakening, 0 secret-scope change, 0 Stack Atlas-managed file edits); any stop/rule/check/ruleset/CI weakening.
- Fix security findings; dismissing/accepting/suppressing -> owner (sole exception: skipping CodeQL-exclusion re-ask for new synthetic vulnerable fixtures in benchmark dirs pre-approved in repo `CLAUDE.md`; real code ALWAYS stops). Model judgement NEVER clears one.
- Recipes may add stricter job stops (live write, publish, upload); those hold too (min, not max).
- NEVER put literal creds in chat, files, or cmds; programs fetch keys at runtime from encrypted store.
- Paid calls: pre-batch ~10+, check 1 w/ exact settings (skip capped unattended jobs). Batch keeps caps & asks. Unreported-cost calls: read balance before/after (count diff only if nothing else spent; unchanged = unsettled, NOT zero).
- Keep bulk out of chat: scripts write large output to file + short summary; pass media by path unless inspecting it is the check.
- Report actual outcomes: include failed check output, name skipped steps, NEVER show "unknown" as healthy.
