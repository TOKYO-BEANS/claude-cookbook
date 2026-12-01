# PostHog: the privacy setup for any product

The rule for every product that sends to PostHog ([posthog](posthog.md)), from the pilot of
1 December 2026. By default the browser SDK sends page addresses and titles, and replays
carry every element attribute. A setup counts only once a test has captured every request
the page made and read it, decompressed, with nothing private in it.

## The big lesson

`posthog-js` compresses full replay snapshots **before** `before_send` runs, so a scrub in
`before_send` never sees them. The pilot caught a leak that way and deleted the recording.
Masking has to happen where the replay is recorded, and compression has to be off so the
test can read what is sent.

## The setup (all of it, in every product)

- **Page addresses:** `get_current_url` returns a page name, never `location.href`.
- **`before_send`:** scrubs addresses, titles, referrers and any free text from every
  event it sees (it does not see compressed replays, above).
- **Text and attributes:** `mask_all_text: true`, `mask_all_element_attributes: true`.
- **Replay:** `session_recording` with `maskAllInputs: true`, `maskTextSelector: '*'`, a
  `maskAttributeFn` that keeps only layout attributes and blanks the rest, and
  `compress_events: false`.
- **Logs and metrics:** `logs: { beforeSend: () => null }` and
  `metrics: { beforeSend: () => null }`. The project's remote config can switch console-log
  capture on, and that path reads `location.href`.
- **Flags on first load:** `advanced_disable_feature_flags_on_first_load: true`, with the
  initial person properties overwritten, so the first flag request carries no address.
- **The script:** the `array.full.no-external.js` bundle, at a pinned version, served from
  our own folder with an SRI hash. No loader that fetches more code from PostHog.
- **CSP:** `script-src` names only the pinned folder; `connect-src` only PostHog EU's hosts.
  Nothing else.

## Proving it

- Capture every request the page sends (the harness's network log or a local proxy),
  decompress each body and search it for addresses, titles, names, emails and form input.
  A finding is a leak: stop sending at once (turn capture or replay off in the project),
  ask the owner straight away before deleting anything, fix, capture again.
- Playwright's request blocking does not catch `navigator.sendBeacon`: a harness meant to
  send nothing still sends on unload. Block at the network (a proxy or a CSP), not only in
  the browser driver.
- Every SDK update and every new PostHog product switched on in a project (replay, logs,
  surveys, flags) is captured and read again before it ships.

## Consent on customer sites

- A site for customers asks before anything that follows one visitor. With no banner, use
  `cookieless_mode: "always"`: no cookies or browser storage, visitors counted by a hash
  made on PostHog's servers. With a banner, `cookieless_mode: "on_reject"`, and the
  banner's choice calls `posthog.opt_in_capturing()` or `opt_out_capturing()`. Until one
  runs, nothing is sent. Never combine it with `opt_out_capturing_by_default: true`: a
  visitor with no choice then sends cookieless events at once.
- Cookieless mode also has to be switched on in the project's settings, or PostHog drops
  those events.
- Replays, surveys and per-person flags follow one visitor: only after the yes.
- Which mode a site uses, and the banner's text, is a change customers see: the site's
  visual check or the owner, as [visual-check](visual-check.md) says.
