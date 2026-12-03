# Vercel by API, on Pro, and what Next.js weighs

Proved 28 November 2026 in Next.js trial of existing server-rendered app, preview only (evidence: trial project's `evidence/2026-11-28-nextjs-trial/`). Calls per [vercel](vercel.md): key-store token `vercel` passed to `curl` on stdin.

## Deploys without Git

- `POST /v13/deployments` w/ uploaded files: while project has no production deployment, every deploy becomes production whether `target` is omitted, `"preview"`, or `"staging"` (`null` refused). Make 1 placeholder production deploy first; later deploys w/o `target` are previews.

## Pro: the trial and its settings

- `POST /v1/teams` creates team on free 14-day Pro trial: no card, nothing can be charged, reverts to Hobby at end. Keeping Pro after trial is a spend -> NEEDS owner's yes first.
- Budgets & spend management: dashboard-only (REST API has no endpoint except AI Gateway budgets).
- New Pro project starts w/ `ssoProtection: all_except_custom_domains`: `<project>.vercel.app` production alias sits behind Vercel sign-in too (Hobby returns 200).
- Script bypass secret: `PATCH /v1/projects/<id>/protection-bypass` w/ `{"generate":{"note":"..."}}`. Pipe response via `jq` straight into `secret-tool store` ([keys](keys.md)). NEVER print the secret.

## Who can open a protected deployment

- Pro: 1 Vercel account/person, or 1 shared pw at USD 20/mo per project. Identity-provider sign-in (Passport) & Trusted IPs are Enterprise-only.
- App behind Cloudflare Access sharing screen links w/ non-Vercel users does NOT fit Vercel. Next.js on Cloudflare Workers keeps Access ([vercel-with-workers](vercel-with-workers.md#a-nextjs-preview-without-vercel)).

## State

- Each Vercel function instance keeps its own `/tmp`: 2 windows on 1 preview disagreed after a write; new instance rebuilt data on cold start (first byte 1.4 s, ~350 ms warm).
- Shared/live state stays outside Vercel in a Durable Object, per split in [vercel](vercel.md).

## What Next.js 16 cost an existing server-rendered app

Same data, like for like, both gzip, Lighthouse median of 3:

- JS: 15 -> 135 KB on wire; mobile Total Blocking Time ~0 -> ~0.2 s; LCP ~same; mobile score 100 -> 96.
- HTML: 2.2x larger gzipped (page sent twice: HTML & React Server Components payload inside it).
- Interactions (Event Timing): ~same; server time 64 -> 71 ms on 1 page.

## Plain Node code inside Next.js

- Code Next must not bundle (`node:sqlite`, files read from beside its modules): load at runtime w/ `await import(/* turbopackIgnore: true */ url)` & ship its files w/ function via `outputFileTracingIncludes`.
- Turbopack does NOT follow a `node_modules` symlink pointing outside project root.
