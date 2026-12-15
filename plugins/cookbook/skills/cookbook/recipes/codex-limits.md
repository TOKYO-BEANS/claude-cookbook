# Codex: what may be sent, refused models, cost

Part of [codex](codex.md) & [codex-consult](codex-consult.md).

## What leaves this PC

Everything Codex reads goes to OpenAI under owner's ChatGPT sign-in.

- **Every run:** start-up reading ([codex-setup](codex-setup.md)): global rules file, Cookbook pages, repo instruction files, memory files.
- **Per question:** brief + files child reads to answer it.
- **Nothing fences reading:** Child can read any file owner's account can: unattended has full access; supervised sandbox is read-only, not fenced (only 1st command seen to wait for a click, 16 November 2026). Rules below rely on session & checks, not a wall.

## Before a read-only consult: no check, no consult

Applies to read-only [codex-consult](codex-consult.md) runs (full own-repo peer threads follow `codex-start-check.mjs` + `TOKYO-BEANS/*` rules per [codex](codex.md) & [codex-decisions](codex-decisions.md)):

- **Scan:** Run `gitleaks dir --no-banner --redact <path>` over checkout. A finding stops consult & is its own security finding. Gitleaks unable to run also stops consult.
- **Ignored files:** Run `git status --short --ignored`. Any ignored file that can hold a secret (`.env`, key/token file) -> ask owner first, even after clean scan.
- **Narrow brief:** Name paths the question concerns & include verbatim: "Read only what this question needs, and nothing outside the repository."

## The audit, before and after

In either mode, record before & compare after: `git status --short`, `git rev-parse HEAD`, and remote branch. Start unattended runs ONLY from a clean checkout (`git status --short` empty), because otherwise further edits to a changed file show nothing. Audit does NOT see: Git's own dir (hook/setting written there runs with next Git command), files in ignored dirs like `node_modules`, other branches/tags/PRs pushed with owner's sign-in, or anything outside repo. Owner accepted these as known unattended limits ([codex-decisions](codex-decisions.md)).

## The owner's decisions

Dates & wording: [codex-decisions](codex-decisions.md).

- **Never point at:** secrets, keys, tokens; customer data; personal data; files outside repo (beyond Codex start-up reading).
- **Ask first:** anything else (non-owner repo, client private material, data exports, logs with real users). Question names provider, model, what would be sent (by path), and why. No yes, no consult.

## Models

- Answering models: newest flagship Astra (`gpt-6.3-astra`, `reasoningEffort: "high"` / `"xhigh"`, or explicit `"persistent"` for goal-driven long runs; NEVER `sol`, `terra`, `luna`, `mini`, `nano`, or `low`/`medium` effort). Refused on ChatGPT sign-in (16 Nov 2026): `gpt-6-luna` & `gpt-6.1-sol` ("model is not supported when using Codex with a ChatGPT account").
- On refusal: stop that consult and report ONLY two things: model tried & exact refusal text. NEVER paste config file contents into chat, report, or evidence. NEVER switch model unasked.

## Cost and no Codex

- Draws on owner's ChatGPT plan allowance. API key, bought credits, faster tier, or other plan = spending -> ask owner.
- Codex off or refusing: state no second opinion was had. Fallback (`cookbook:review` subagent) is a Claude second look: name it as that, never as a consult.
