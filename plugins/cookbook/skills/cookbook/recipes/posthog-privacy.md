# PostHog: the privacy setup for any product

Rule for every product sending to PostHog ([posthog](posthog.md)), from 1 December 2026 pilot. Default browser SDK sends page URLs & titles, and replays carry all element attributes. Setup counts ONLY after a test captures every page request, decompresses it, and verifies zero private data.

## The big lesson

`posthog-js` compresses full replay snapshots **before** `before_send` runs, so `before_send` NEVER sees them (pilot caught a leak this way & deleted the recording). Mask where replay is recorded AND turn compression off so tests can read payloads.

## The setup (all of it, in every product)

- **Page URLs:** `get_current_url` returns page name, NEVER `location.href`.
- **`before_send`:** scrubs URLs/addresses, titles, referrers, and free text from every event it sees (does NOT see compressed replays).
- **Text & attributes:** `mask_all_text: true`, `mask_all_element_attributes: true`.
- **Replay:** `session_recording` w/ `maskAllInputs: true`, `maskTextSelector: '*'`, `maskAttributeFn` keeping ONLY layout attributes (blanking rest), and `compress_events: false`.
- **Logs & metrics:** `logs: { beforeSend: () => null }`, `metrics: { beforeSend: () => null }` (why: remote project cfg can switch console-log capture on, which reads `location.href`).
- **Flags on first load:** `advanced_disable_feature_flags_on_first_load: true` + overwrite initial person properties (why: keeps URL out of first flag request).
- **Script:** pinned `array.full.no-external.js` bundle served from our own dir w/ SRI hash. NO loader fetching more code from PostHog.
- **CSP:** `script-src` = ONLY pinned dir; `connect-src` = ONLY PostHog EU hosts. Nothing else.

## Proving it

- Capture every request (harness network log or local proxy), decompress every body, and search for URLs/addresses, titles, names, emails, form input.
- **Leak found -> STOP:** stop sending immediately (disable capture/replay in project), ask owner straight away BEFORE deleting anything, fix, then re-capture.
- Playwright request blocking does NOT catch `navigator.sendBeacon` (why: send-nothing harness still sends on unload) -> block at network (proxy or CSP), NOT only browser driver.
- Re-capture & inspect before shipping EVERY SDK update and EVERY newly enabled PostHog product (replay, logs, surveys, flags).

## Consent on customer sites

- Customer site MUST ask before anything tracking 1 visitor:
  - No banner: `cookieless_mode: "always"` (no cookies or browser storage; visitors counted by PostHog server-side hash).
  - With banner: `cookieless_mode: "on_reject"`, banner calls `posthog.opt_in_capturing()` or `opt_out_capturing()`. Nothing is sent until one runs. NEVER combine w/ `opt_out_capturing_by_default: true` (why: visitor w/ no choice then sends cookieless events immediately).
- Also enable cookieless mode in project settings (why: otherwise PostHog drops those events).
- Replays, surveys, per-person flags follow 1 visitor -> ONLY after yes.
- Mode choice & banner text = customer-visible change -> site visual check or owner per [visual-check](visual-check.md).
