# Sign-ins: setup and evidence

## Browser
- Playwright Chromium in `~/.local/share/ms-playwright`, profile in `~/.local/share/site-login/profile`.
- Headless unless started w/ `agent-browser start --headed`. Persists between cmds; stops after 30 min idle.
- Listens on local port needing token (both in `~/.local/state/site-login/agent-browser.json`, `0600`; its dir & profile `0700`). Opens NO debugging port.
- Profile holds live sessions: treat dir as cred and NEVER copy it.

## On this PC (`pass-cli`)
- Pinned `pass-cli` 2.7.1 (Linux) in `~/.local/share/proton-pass-cli`; session dir beside it, update checks off (both set by `#!/bin/sh` launcher). `PROVENANCE.txt` there holds source, checksum, update steps.
- NEVER run Proton's `install.sh` or `pass-cli update`.
- Agent `claude-linux`; token in key-store key `proton-pass` (expires ~19 February 2027).
- Session lasts 2h (Proton's limit): launcher runs `info` first, signing in w/ that key on failure (not for `login`, `logout`, help, version).
- New token NEEDS owner:
  1. `pass-cli login` prints a Proton address owner opens & confirms (Proton Pass web app sign-in is NOT enough).
  2. `pass-cli agent create <name> --expiration 3m --vault Claude` -> save token straight to key store.
  3. Log out owner's own session again.

## Code
- `~/.local/share/site-login`: `playwright-core` 1.65.1 + `postal-mime` 4.2.0 from lockfile.
- Source: `TOKYO-BEANS/sign-in-tools` (runs `npm test`). `node install.mjs install` copies code here and writes `agent-browser` & `google` in `~/.local/bin`; `node install.mjs check` compares both.

## Chromium revision bumps (`playwright-core` updates)
- Revision in `browsers.json` (1.65.1 moved 1254 -> 1255, Chrome for Testing 159.0.8154.6). Browser does NOT start until new build downloads.
- Download is a program vetting did NOT cover -> NEEDS owner's yes each time, even if script marks update routine (19 November 2026 yes covered 1255 for `linux64` only).
- Before `pinned-install.sh`: compare vetted vs installed revision. If moved w/o yes -> stop and keep old copy.
- With yes, in `~/.local/share/site-login` after `pinned-install.sh`:
  1. `PLAYWRIGHT_BROWSERS_PATH=~/.local/share/ms-playwright PLAYWRIGHT_SKIP_BROWSER_GC=1 node node_modules/playwright-core/cli.js install chromium`
  2. Run 1 `agent-browser goto` call.
  3. ONLY after it passes AND `updates.mjs verify` exits 0 -> move old `chromium-*` and `chromium_headless_shell-*` dirs to `~/.local/share/backups/` (because rollback needs them).

## Vetting & evidence
- **Vetted 19 November 2026:** Linux `pass-cli` matched checksum in Proton's version list. NO signature check or scan recorded (closed binary: Trivy & OSV-Scanner could not parse PC's copy). Lockfile w/ `playwright-core` 1.65.1 (2 pkgs): Trivy & OSV-Scanner found no issue. Gitleaks flagged 2 lines (see 19 November handoff).
- **Proven (laptop, 19 November 2026):** `agent-browser goto`, `status`, `stop`; vault login read via `pass-cli`.
- **NOT tried on Linux:** `login` on real site, `mail-link`, `access` (proven on PC, 13 & 14 November).
- **NEVER tried:** one-time code on real site, two-step sign-in, forward from owner's mailbox.
