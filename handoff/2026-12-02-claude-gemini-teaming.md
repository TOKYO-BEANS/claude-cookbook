# Add Claude + Gemini teaming recipe and cross-provider switch limit

**What changed.**
- Added `plugins/cookbook/skills/cookbook/recipes/gemini-teaming.md` documenting how Claude Code and Gemini 4 Neon (High) divide specialist work when both budgets are available (native video/audio/PDF reading for owner-made `TOKYO-BEANS/*` media only, fallback `image-generator` when ArtCraft is unavailable, cross-model visual judging and `run_workflow` fan-out to Gemini; `sa-*` workflows, `/goal`, Superpowers, Claude Design, auto-memory and untrusted-code isolation to Claude; Codex kept narrow as a third-voice consult) and how to hand work mid-thread via `delegate_task` in the shared checkout.
- Linked `gemini-teaming.md` from `plugins/cookbook/skills/cookbook/SKILL.md` (Gemini map row), `recipes/gemini.md`, `recipes/video.md` (owner-made screen recordings and bug-repro clips in own repos; downloaded videos never go to Gemini), `recipes/visual-check.md` (cross-model judge only after the site's check script and `CLAUDE.md` record are updated with the owner's yes) and `recipes/model-budget-setup.md` (verified cross-provider `t3_thread_configure` idle-only limit).

**Verification.**
- Tested cross-provider `t3_thread_configure` (`antigravity` to `claudeAgent`) during an active turn in T3 Code: confirmed T3 Code rejects it with `invalid_request` (`has an active turn`). Checked `model-budget.mjs --json` first (`week.used: 99`, `decision.model: "wait"`), so no Claude turn was started.
- Ran `node scripts/check.mjs --room` locally and the full test suite (`npm ci --ignore-scripts && npm test`) in a Depot sandbox via `sandbox-run.mjs`.
- Release check log after merge: `~/.local/share/claude-cookbook/evidence/2026-12-02-claude-gemini-teaming/release-<sha>.log`.

**Outstanding.**
- Refresh the local Claude plugin marketplace clone after merge (`claude plugin marketplace update claude-cookbook` and `claude plugin update cookbook@claude-cookbook`) so Claude and Codex sessions load `recipes/gemini-teaming.md`.

**Dead ends.**
- Calling `t3_thread_configure` mid-turn to switch a running thread across providers (`antigravity` to `claudeAgent`) fails with `invalid_request` ("has an active turn"), unlike same-provider Fable-to-Opus switches inside `claudeAgent`. Mid-thread cross-provider handoffs therefore use `delegate_task` in the shared checkout, or a checkpoint followed by switching providers once the thread is idle.

**Evidence.**
- `~/.local/share/claude-cookbook/evidence/2026-12-02-claude-gemini-teaming/verification.md`
- Release log: `~/.local/share/claude-cookbook/evidence/2026-12-02-claude-gemini-teaming/release-<sha>.log`
