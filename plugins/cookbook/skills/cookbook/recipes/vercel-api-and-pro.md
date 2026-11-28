# Vercel by API, on Pro, and what Next.js weighs

Proved on 28 November 2026 in a Next.js trial of an existing server-rendered app, preview only
(evidence: the trial project's `evidence/2026-11-28-nextjs-trial/`). Calls go as in
[vercel](vercel.md): the key-store token `vercel`, given to curl on standard input.

## Deploys without Git

- `POST /v13/deployments` with uploaded files: while the project has no production
  deployment, every deploy becomes production, whether `target` is left out, `"preview"` or
  `"staging"` (`null` is refused). Make one placeholder production deployment first; deploys
  after it without `target` are previews.

## Pro: the trial and its settings

- `POST /v1/teams` makes a team on a free 14-day Pro trial: no card, nothing can be charged,
  and it goes back to Hobby at the end. Keeping Pro after it is a spend, asked first.
- Budgets and spend management are dashboard only: the REST API has no endpoint for them,
  except AI Gateway budgets.
- A new Pro project starts with `ssoProtection: all_except_custom_domains`: the production
  alias `<project>.vercel.app` is behind Vercel's sign-in too (on Hobby it answers 200).
- A bypass secret for a script: `PATCH /v1/projects/<id>/protection-bypass` with
  `{"generate":{"note":"..."}}`. Pipe the answer through `jq` straight into `secret-tool store`
  ([keys](keys.md)); the secret is never printed.

## Who can open a protected deployment

- On Pro: a Vercel account per person, or one shared password at USD 20 a month per project.
  Sign-in through an identity provider (Passport) and Trusted IPs are Enterprise only.
- So an app behind Cloudflare Access, whose screen links are shared with people who have no
  Vercel account, does not fit Vercel. Next.js on Cloudflare Workers keeps Access
  ([vercel-with-workers](vercel-with-workers.md#a-nextjs-preview-without-vercel)).

## State

- Each Vercel function instance keeps its own `/tmp`: two windows on one preview disagreed
  after a write, and a new instance rebuilt its data on a cold start (first byte 1.4 s, about
  350 ms warm). Shared or live state stays outside Vercel, in a Durable Object, as the split in
  [vercel](vercel.md) says.

## What Next.js 16 cost an existing server-rendered app

Same data, like for like, both gzip, Lighthouse median of 3:

- JavaScript 15 → 135 KB on the wire; Total Blocking Time on mobile about 0 → about 0.2 s;
  LCP about the same, mobile score 100 → 96.
- HTML 2.2 times larger gzipped: the page is sent twice, as HTML and as the React Server
  Components payload inside it.
- Interactions (Event Timing) about the same; server time 64 → 71 ms on one page.

## Plain Node code inside Next.js

- Code Next must not bundle (`node:sqlite`, files read from beside its modules) loads at run
  time with `await import(/* turbopackIgnore: true */ url)`, and `outputFileTracingIncludes`
  ships its files with the function.
- Turbopack does not follow a `node_modules` symbolic link that points outside the project
  root.
