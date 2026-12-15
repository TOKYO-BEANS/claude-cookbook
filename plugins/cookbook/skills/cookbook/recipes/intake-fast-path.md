# Intake: fast path in a project

Owner starts a chat inside a project, w/o picking project or model ([intake](intake.md): owner decision 10 December 2026). Plugin hook says this once, at an owner-started T3 chat's first message; NEVER applies to a chat another chat launched (id `mcp:…`) or dispatched.

- Project owns job & model fits -> work here: 0 extra hop.
- Other repo owns it -> name owning repo, [intake](intake.md) steps 1–8 from this chat (launch into owning project), settle this chat.
- Model clearly misfits ONLY (hard job on Opus/Neon; hard refactor/long own-repo job fitting Astra; routine job on Fable; everyday `TOKYO-BEANS/*` job on Claude while Neon/Astra has room; Claude-only, security, or untrusted-content job on Gemini/Codex): `node <skill folder>/scripts/intake.mjs plan --fit <standard|hard|neon|astra> --here --model <this chat's model id>` (+ `--claude-only` for a job Gemini/Codex must NOT run: Claude-only tool, general security audit, untrusted repo/fork/dep/download, or `texts/`; for scripted `stack-updates` vetting via `pinned-vet.sh`/`binary-vet.sh`/`pinned-install.sh`/`updates.mjs verify` pass `--no-codex` & omit `--claude-only` so it fails over to Gemini flagship high when Claude is spent & NEVER routes vetting to Codex, owner 15 Dec 2026):
  - `stay`: work here (also when budget unknown or names no model; except `--claude-only` cases listed under `wait`).
  - `configure` (same provider): `t3_thread_configure` w/ printed `modelSelection`. Hard job -> queue job to this chat (`t3_thread_send`, `mode: "queue"`) & end turn (why: switch applies next turn); other jobs keep working (why: need not wait for it). No new chat, no settle.
  - `takeover` (other provider): cross-provider takeover on this checkout ([model-budget](model-budget.md)), settle.
  - `wait` (exit 1; `--claude-only` & budget naming no Claude model for the fit: non-Claude chat, budget unknown incl.; Claude chat, budget known): do NOT start job here; say what waits & `why`, then do printed `next` (why: [model-budget](model-budget.md) "Wait"): `until` set -> snooze + one-time wake, NO pin, NO settle; no `until` -> as printed (redeem question; budget unknown: needs a Claude chat; else ask owner).
  - `error` (exit 1): wrong input -> fix per `why`.
- Borderline fit, trivial ask, or 1-step fix -> stay (why: a hop costs more than a near-fit model).
