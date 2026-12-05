# The model for a thread (the model budget)

Plan has 1 weekly limit across all models + a Fable limit inside it: Fable may take half the week, and Fable usage also consumes Opus capacity. Usage credits are off & stay off (why: buying usage is owner's decision). Standing rule (owner, 5 Dec 2026): ONLY Gemini 4 Neon (`thought_level: "high"`), Claude Opus 5.5 (`effort: high`), or Claude Fable 5.2 (`effort: high`) everywhere (threads, project defaults, scheduled tasks, delegations, subagents, workflows) — NEVER Sonnet, Haiku, or below-high effort. Claude threads run Fable 5.2 high or Opus 5.5 high; script chooses.

- **The line:** `node <skill folder>/scripts/model-budget.mjs` (`--json` for numbers) prints week, Fable share, pace, weekly reset, model to use, & banked resets.
  - Plugin hook sends every session advice ONLY (model or reset to request, NO figures) at start & as "Model budget changed" on change (post-tool, checked at most every 5 min).
  - ONLY session start reads usage over network (once/10 min across all sessions) & saves it signed w/ sign-in (so a changed file is ignored).
  - While T3 Code runs, network read is mostly refused: last signed reading stands in for 1h, then T3 Code's saved one. With no reading <1h old, session says "unknown" once.
  - Before long work, run script for figures. Follow advice (arithmetic, not opinion). Model named by owner in a msg overrides it.
- **Rules (`RULES` in script):**
  - **Fable:** while Fable share is <=10 pts ahead of week's pace (spent evenly -> used up at weekly reset, none lost).
  - **Opus:** when Fable is >10 pts ahead, when whole week is ahead of pace, & always from >=90% Fable share (so no turn is held on Fable limit).
  - **"Wait":** when week or session window is spent -> nothing runs before named time.
- **Switching this thread (T3 Code):** call `t3_thread_configure` w/ `modelSelection` (instance `claudeAgent`, model id, option `effort` `high`). Current turn keeps its model; switch applies next turn. Finish step, queue rest to this thread (`t3_thread_send`, `mode: "queue"`, msg stating what's left), end turn. State switch in 1 line & do NOT ask. Outside T3 Code only owner can switch (`/model`): say the line.
- **Pieces:** dispatch profiles all run Opus 5.5 high (since 5 Dec 2026). Untyped subagent or fork inherits thread's: on Opus advice, pass `model: "opus"` (`effort: high`; NEVER Sonnet, Haiku, or below-high effort).
- **Banked reset:** Anthropic grants expiring limit resets occasionally.
  - Optimal thresholds: Fable reset at 95% Fable share; weekly/full reset at 95% whole week; session reset at 95% session window.
  - NEVER redeem one leaving week or session window spent (why: nothing could run).
  - With banked weekly reset & spent Fable share -> run Opus first (why: redeeming now throws away Opus half of week).
  - Hold reset when weekly reset is <12h away; redeem at half spent when reset expires within 12h.
  - Redeeming = owner's click: T3 Code -> Usage -> Limits -> "Use reset". On "Redeem" line, ask via question dialog naming reset & why now, and run Opus until done.
  - List comes from T3 Code's file when present; hook holds advice otherwise: [source](model-budget-resets.md).
- **Unknown:** on `unknown`, keep thread's model & say so. `unknown` is NEVER "enough left".
- New/stopped threads use T3 Code settings; proofs & dead ends: [model-budget-setup](model-budget-setup.md).
