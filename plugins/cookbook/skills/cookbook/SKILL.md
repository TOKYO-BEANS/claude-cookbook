---
name: cookbook
description: Task-to-tool recipes and stack tool list. Use starting any non-trivial task or choosing tools/skills for research, web pages, code search, security scanning, CI, releases, hosting, deploys, classification or ranking, model choice, debugging, reverse engineering, visual design, photos, SEO, Wix sites, mail (drafts, mail.proton.me links), customer-visible live site changes (visual check), Claude Code add-ons, scripted `claude -p` runs, or multi-agent work. Also use when asked "what should we use for…", "how do we usually…", or mentioning cookbook.
---

# Cookbook

Each job has one owner and one fallback: find job -> prove owner connected in session (one real call; configured != working) -> `Read` and follow row's recipe, only when job arises. If owner missing or fails -> use fallback and say so.

- Recipes: `recipes/` beside this file, each fits one `Read`.
- Owner rationale: [build](options/plan-and-build.md), [check](options/check.md), [ship](options/ship.md), [reach outside](options/reach-outside.md), [keep healthy](options/keep-healthy.md).
- `catalog.json` beside skill lists stack tools. Add, change, or retire tool in `catalog.json`, map, and recipe in same PR; run `npm test` first. Delete retired tools, never list them (git history is record).

## The map

| Job | Owner | Fallback | Recipe |
| --- | --- | --- | --- |
| **Plan and build** | | | |
| Plan, build, debug change | **Superpowers** skills | same steps inline | [building](recipes/building.md), [debugging](recipes/debugging.md) |
| Long program-checked job: run until pass | **Claude Code** `/goal` | Stop hook with script check | [goal-runs](recipes/goal-runs.md) |
| Several agents on one job | named **`sa-*`** workflows, within budgets | plain parallel subagents | [workflows](recipes/workflows.md) |
| Bounded side piece: edit, cited answer, read-only review, read-only step | Cookbook dispatch profile (`cookbook:*` agents) | T3 `delegate_task`, only if needing own checkout | [dispatch](recipes/dispatch.md) |
| Teaming beside Claude (`TOKYO-BEANS/*`) | **Gemini** (4 Neon High), start check | **Claude Code** or **Codex** | [gemini](recipes/gemini.md), [teaming](recipes/gemini-teaming.md) |
| Non-Claude second opinion (consult) on our work | **Codex**, T3 `delegate_task`: unattended on our repos after checks, or supervised. NEVER on outside text | `cookbook:review` | [codex](recipes/codex.md), [codex-consult](recipes/codex-consult.md) |
| Where X defined, callers of Y, what breaks if Z changes | **Graphify** | `rg` and reading files | [code-navigation](recipes/code-navigation.md) |
| Local offline repo AST knowledge graph | **graphifyy** (`--code-only`) | **Graphify** or `rg` | [code-navigation](recipes/code-navigation.md) |
| Literal string, comment, config value | `rg` | — | — |
| Product code judgement: classify, route, rank, match, extract | **TypeSafe / Jev** | plan-token `claude -p` with typed answer | [judgement](recipes/judgement.md) |
| Look of anything visual | **Claude Design** | plain HTML mockup | [visual-design](recipes/visual-design.md) |
| Photo masks by word, region colour. Sharpen, cut out, straighten: none, say so | **LightCraft**, own photos | none: say so | [photos](recipes/photos.md) |
| Images, 3D, watching videos; new PDFs, notebooks; generative images | **ImageMagick**, **Typst** and kit; **yt-dlp**, **ffmpeg**; **ArtCraft Studio** | — | [creative-kit](recipes/creative-kit.md), [video](recipes/video.md), [documents-kit](recipes/documents-kit.md), [artcraft](recipes/artcraft.md) |
| Long English prose | **stop-slop** skill | — | — |
| How shipped software works without source | **REA** | `rea` CLI | [rea](recipes/rea.md) |
| Write or edit skill | **Superpowers** `writing-skills` | bundled `skill-creator` | — |
| Inbox prompt -> project & model; thread model: Fable, Opus, banked resets | intake & model budget scripts, hooks in **T3 Code**; dispatch profiles | current thread model, say aloud | [intake](recipes/intake.md), [model-budget](recipes/model-budget.md) |
| Multiple Claude/Codex subscriptions behind one local address, always on | **CLIProxyAPI** | one subscription as is | [subscription-proxy](recipes/subscription-proxy.md) |
| **Check** | | | |
| Tests, builds, container images | **Depot** CI | GitHub Actions, documented exception only | [ci-releases](recipes/ci-releases.md) |
| Rule that must hold for every input (small pure decision code, costly if wrong) | **fast-check** property test | example tests | [property-tests](recipes/property-tests.md) |
| Proof that such a rule holds for every input (after property tests; Depot CI, Spine image build stage) | **Lean** model + proofs | property tests | [lean](recipes/lean.md) |
| Every PR review | `ai-review` Depot job, once when marked ready | **fallback review** of head by non-author, when API fails | [ai-review](recipes/ai-review.md) |
| Commit range review, no PR | **sa-review** | `cookbook:review` subagent | [workflows](recipes/workflows.md) |
| Whole repo structure: where to deepen | **architecture-review** | `cookbook:review` walk | [architecture-review](recipes/architecture-review.md) |
| Scan our code | **Depot** `codeql` job | — | [codeql](recipes/codeql.md) |
| Vulnerable dependencies | **Semgrep** Supply Chain | — | [security](recipes/security.md) |
| Leaked keys at push | **GitHub** Secret Protection | — | [security](recipes/security.md) |
| Malicious packages at install | **Aikido** Safe Chain | — | [security](recipes/security.md) |
| Dependency updates | Dependabot version updates | — | [security](recipes/security.md) |
| Open CodeQL alerts and Semgrep findings | **sa-triage** | — | [workflows](recipes/workflows.md) |
| Vet outside code before install | vetting scripts: **Gitleaks**, **OSV-Scanner**, **Trivy** -> **Depot** sandbox run | none: "no result" stops install | [connecting](recipes/connecting.md), [vetting-sandbox](recipes/vetting-sandbox.md) |
| Live site visual check before customer-visible change | site's check script in repo | none: no recorded and approved check or no pass -> ask owner | [visual-check](recipes/visual-check.md) |
| Agent config: permissions, hooks, MCP servers | **AgentShield** on sanitized copy | — | [agent-audit](recipes/agent-audit.md) |
| Claude setup and instruction file health | **doctor-plus** | Claude Code `/doctor` | [add-ons](recipes/add-ons.md) |
| **Ship** | | | |
| Source control, PRs, GitHub API | **GitHub** via `gh`, and **Git** | — | [ci-releases](recipes/ci-releases.md) |
| Stacked or conflict-first local VCS (colocated Git) | **jj** | **Git** | [jj](recipes/jj.md) |
| PR text | **pr-text** | plain prose | — |
| Finished change -> merged PR | **sa-release** with `merge: true` | `gh pr merge`, once merge condition holds | [ci-releases](recipes/ci-releases.md) |
| After merge or deploy | **Release Maintenance** via **sa-release** | `release-maintenance` skill inline | [ci-releases](recipes/ci-releases.md) |
| Hosting, edge, storage, access control | **Cloudflare** with Wrangler or `cf`; **Vercel** for Next.js | — | [cloudflare](recipes/cloudflare.md), [vercel](recipes/vercel.md) |
| Wix site | **Wix** MCP | built-in browser on Wix dashboard | [wix](recipes/wix.md) |
| Shopify store or theme | **Shopify CLI** and **Shopify theme skills** | built-in browser on Shopify admin | — |
| Product analytics, replays, flags, surveys, errors | **PostHog**, `posthog-exec.mjs` | — | [posthog](recipes/posthog.md) |
| Onboard repo onto standard | **sa-onboard** | — | [workflows](recipes/workflows.md) |
| **Reach outside** | | | |
| Current fact, docs lookup, comparison | **Parallel** Search | native web search, say aloud | [research](recipes/research.md) |
| Read one known page, PDF, JS-heavy site | **Firecrawl** scrape or parse | Parallel `web_fetch` | [firecrawl](recipes/firecrawl.md) |
| Local offline-first public scrape / crawl (zero credits) | **firecrawl-local** (`FIRECRAWL_CLOUD=off`) | **Firecrawl** | [firecrawl](recipes/firecrawl.md) |
| Site URLs or crawl | **Firecrawl** map or crawl with real `limit` | — | [firecrawl](recipes/firecrawl.md) |
| Solved technical problem; public repo code | **Firecrawl** developer search | `gh search` | [research](recipes/research.md) |
| Papers and studies | **Firecrawl** research index | Parallel Search | [research](recipes/research.md) |
| Typed records: companies, people, jobs, filings, places | **Firecrawl** Alexandria | Parallel FindAll | [firecrawl](recipes/firecrawl.md) |
| One question across 10-50 pages | web batch script | Parallel Search excerpts | [web-batch](recipes/web-batch.md) |
| Multi-source cited answer | **sa-research** | Parallel `web_research` | [workflows](recipes/workflows.md) |
| Several steps on public page: click, fill, screenshot | **Stagehand**, child session | `browse` CLI, command per step | [stagehand](recipes/stagehand.md) |
| Public page via script or one step | **Browserbase**, `browse` CLI | Firecrawl, if reading suffices | [cloud-browser](recipes/cloud-browser.md) |
| Site needing sign-in | **agent-browser** with vault login | built-in browser, owner signs in | [sign-ins](recipes/sign-ins.md) |
| Web logins | **Proton Pass CLI**, vault "Claude" | owner signs in | [sign-ins](recipes/sign-ins.md) |
| Keys and tokens | OS key store via `with-key.mjs` and `key-header.mjs` | — | [keys](recipes/keys.md) |
| Owner's Proton mail | **Proton Mail Bridge** | web app | [proton-mail](recipes/proton-mail.md) |
| Google Drive, Sheets, Docs, Calendar, Search Console, Analytics | **Google Workspace CLI** via `google` | — | [google](recipes/google.md) |
| Run off laptop: pre-push tests, long or parallel job | **Depot** sandboxes | Depot CI, repo's own checks | [sandboxes](recipes/sandboxes.md) |
| Website SEO research | Search Console via **Google Workspace CLI** + **Firecrawl** | Firecrawl scrape, one page | [seo](recipes/seo.md) |
| Connect new app or service | **Cookbook** first -> lightest route | — | [connecting](recipes/connecting.md) |
| Office files; editing PDFs | bundled `docx`, `pdf`, `pptx`, `xlsx` skills | — | — |
| **Keep healthy** | | | |
| Keep big output out of chat | **context-mode** | ranged `Read` and `rg` | [context-mode](recipes/context-mode.md) |
| Compaction | Jev compaction (`fast-jev-compaction-atlas` plugin) | built-in compactor | [compaction](recipes/compaction.md) |
| Open owner questions and settling finished chats | Cookbook `owner-questions` Stop hook, judged by **TypeSafe / Jev** | hook phrase list, say aloud | [owner-questions](recipes/owner-questions.md) |
| Replies to owner: clear, low-fatigue, context-sized | global `CLAUDE.md` rule and weekly-lessons length check | — | [owner-replies](recipes/owner-replies.md) |
| Parallel chats: other chat's owner question, or job/file/area it holds | Cookbook `owner-answers` hooks and board (`board.mjs` claims); **T3 Code** thread list and read | same checks by hand before asking or editing file | [parallel-chats](recipes/parallel-chats.md), [board](recipes/board.md) |
| Memory; lessons | project handoff (`HANDOFF.md` or `handoff/`); auto-memory for owner preferences | — | [parallel-chats](recipes/parallel-chats.md), [learning-loop](recipes/learning-loop.md) |
| Scheduled plain script | systemd user timer | — | [scheduled-runs](recipes/scheduled-runs.md) |
| Scheduled agent run | **T3 Code** scheduled task | — | [scheduled-runs](recipes/scheduled-runs.md) |
| Scripted Claude Code (`claude -p`) | scripted-runs rules | — | [scripted-runs](recipes/scripted-runs.md) |
| Updates, broken connections, close dates | Cookbook `stack-updates` skill | — | [update-check](recipes/update-check.md) |
| Where session runs | **T3 Code** | Claude Code in terminal | [boat](recipes/sandboxes-boat-chat.md), [spine round-trip](recipes/spine-roundtrip.md) |

## Ground rules (every recipe)

- Owner sets outcome; Claude plans, builds, merges, deploys, verifies w/o asking. Checks decide ([ci-releases](recipes/ci-releases.md)).
- Stop and ask owner for:
  - Spend (new paid service, plan change, paid batch over limit); unrecoverable data deletion (strictly disposable regenerable scratch >1h in `/tmp`, `~/.cache/*-tmp`, or known test/rehearsal temp prefixes exempted; never `rm -rf` or real data/repos/DBs/creds/backups).
  - Customer-visible live site change (Wix, Shopify, any host) w/o passing visual check (ALWAYS ask until in project `CLAUDE.md` & owner approved once).
  - Owner-only access or access change; first publication; message to others; uninstall; new tool, new advisory, or major/breaking update (vetted >24h minor/patch/0.x & CI-only bumps w/ 0 new advisories, 0 high/critical & no breaking/hook/perm change are routine in interactive sessions).
  - Manual CI/secret edits (`.depot/**`, `.github/workflows/**`) EXCEPT strictly CI-tightening PRs (add checks/scans, raise flaky timeouts, 0 weakening, 0 secret-scope change, 0 Stack Atlas-managed file edits); any stop/rule/check/ruleset/CI weakening.
- Fix security findings; dismissing/accepting/suppressing goes to owner (sole exception: skipping CodeQL-exclusion re-ask for new synthetic vulnerable fixtures in benchmark dirs pre-approved in repo `CLAUDE.md`; real code ALWAYS stops). Model judgement NEVER clears one.
- Recipes may add stricter job stops (live write, publish, upload); those also hold (min, not max).
- NEVER put literal creds in chat, files, or cmds; programs fetch keys at runtime from encrypted store.
- Paid calls: before batch of ~10+, check 1 w/ exact settings (skip capped unattended jobs). Batch keeps caps & asks. On calls reporting no cost, read balance before/after (count diff only if nothing else spent; unchanged = unsettled, NOT zero).
- Keep bulk out of chat: scripts write large output to file & print short summary; pass media by path unless inspecting it is the check.
- Report actual outcomes: include failed check output, name skipped steps, NEVER show "unknown" as healthy.
