# 1 December 2026: PostHog joins the stack, through its MCP server

**Why.** The owner asked whether PostHog should serve all our products, then had one app
piloted on the free plan with every product tried. This pull request turns the pilot's
findings into the stack: products only, PostHog Cloud EU, free plan, no card, no
self-hosting, and PostHog's self-driving agents off our merge path.

**What changed.**
- `recipes/posthog.md`: when to use it, Claude's account and key, the route, the free
  limits per product, what needs the owner. `recipes/posthog-privacy.md`: the browser setup
  every product must have (the replay-compression lesson, masking, the pinned no-external
  bundle with SRI, CSP, the `sendBeacon` trap) and consent with cookieless mode.
- `catalog.json`: the `posthog` entry (hosted MCP part `posthog`; CLI part not installed;
  the key's expiry date). SKILL.md: a map row; three rows lost descriptive text that their
  pages already hold, to stay under the 14,000-byte limit.
- `key-header.mjs` prints `posthog-personal` as well as `firecrawl`; its test and
  `recipes/keys.md` say so.
- Route: the maker's MCP server, not its CLI. `@posthog/cli` 0.20.2 is not installed:
  OSV-Scanner found advisories in 20 crates of its `Cargo.lock` (the pilot's scan read only
  the npm wrapper), and it sends usage telemetry with no opt-out.

**Verification.** `node scripts/check.mjs` passed; `scripts/key-header.test.mjs` 13 of 13;
the suite in a Depot sandbox (see the pull request). The MCP route answered for real
through the changed helper: initialize, tools/list (one tool, `exec`), resources/list (305)
and an `execute-sql` count of the pilot project. Release log: the `sa-release` run of this
pull request.

**Outstanding.**
- After the merge: copy `key-header.mjs` to `~/.local/bin`, give
  `~/.local/share/stack-updates` the `.mcp.json` and settings pair, and prove `claude mcp
  list` there shows `posthog` connected (Claude, this job).
- A `mail-code` command beside `mail-link` that reads a mailed sign-in code (the first site
  that needs one was PostHog's sign-up). Not built in this job.
- The PostHog CLI: weigh again when a release's `Cargo.lock` scans clean.
- A second product on PostHog needs a second organisation or a card (the card is the owner's).

**Dead ends.** The CLI as a pinned npm copy: `--ignore-scripts` leaves no binary, and the
binary's own dependencies carry the advisories above; the route went to the MCP server.

**Evidence.** `~/.local/share/claude-cookbook/evidence/2026-12-01-posthog-stack/README.md`
(the release hash check, Gitleaks, Trivy and OSV results, the telemetry reading, the MCP probe).
