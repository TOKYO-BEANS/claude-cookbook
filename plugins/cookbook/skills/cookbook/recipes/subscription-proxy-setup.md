# Several subscriptions through one proxy: setup and evidence

Install behind [the proxy's recipe](subscription-proxy.md): Linux since 19 Nov 2026, always-on since 20 Nov.

- **Paths:**
  - `~/.local/share/cliproxyapi`: `bin` (`linux_amd64_no-plugin` build), `config.template.yaml` (edit this, NOT copy. Uses Theo's `routing`), `private` (0700, files 0600: runtime `config.yaml`, `auths` sign-ins, `static` console, `logs`).
  - Launchers: skill's `scripts/cliproxyapi.mjs`, `claude-pool.mjs`, `codex-pool.mjs` -> `~/.local/bin` beside same-named `#!/bin/sh` files.
  - App & unit: `cliproxyapi-console.desktop` -> `~/.local/share/applications`; `scripts/cliproxyapi.service` -> `~/.config/systemd/user`, enabled under `graphical-session.target` (no linger).
- **Hardened (8.0.76 source):**
  - Listens on 127.0.0.1:8317 only (sole barrier keeping other machines off management API).
  - Both APIs refuse calls w/o their key. No plugin loader. Uses built-in model list. Console is pinned copy, never fetched.
  - Launcher starts proxy w/o env vars it acts on. Unit adds `UMask=0077` & `ExecStopPost` (`cliproxyapi cleanup`) deleting `config.yaml` after killed launcher unless live manual start/login holds lock.
- **Residual behavior:**
  - Reads 2 version files every 3h (Antigravity on Google Cloud, xAI on npm): no switch.
  - Upstream-error requests logged w/ body to `private/logs` (newest 10 kept). Journal gets 1 line/request (status, path), no key.
  - **Sign-in listens on every interface** while waiting (54545 Claude, 1455 Codex).
- **T3 pooled limits:** T3 keeps hub management secret as plain file in its secret store or 1Password ref (no GNOME Keyring or cmd source). Owner allowed file (20 Nov 2026): `secrets/usage-limit-source-<base64url id>.bin` (0600), written from key store, never shown (`settings.json` holds `"••••••"`). Secret also reads sign-in files. New management secret needs rewriting that file.
- **Codex:** Theo's `experimental_bearer_token` would put key in `config.toml`; `env_key` does NOT. Proven 20 Nov 2026: `codex-pool exec` & T3 turn on "Codex (pool)" answered via proxy; websockets on/off both work; `auth.json` & `config.toml` unchanged.
- **Update:** full vetting ([connecting](connecting.md)) -> `systemctl --user stop cliproxyapi` -> unpack new archive into `bin` -> `systemctl --user start cliproxyapi` -> `cliproxyapi status`. Console same way when proxy notes ask.
- **Open findings (5 dep advisories, all accepted by owner):** 4 of 6 from 19 & 20 Nov 2026 (1 high: `klauspost/compress` GHSA-259r-337f-4rfw; 8.1.8 fixed 2 `golang.org/x/net` ones) + `gorilla/websocket` GO-2026-6278 (medium, 28 Nov 2026).
- **On this PC:** 8.1.8 (28 Nov 2026), console v1.28.3, `PROVENANCE.txt` beside `bin`, vetting `~/.local/share/vetting/cliproxyapi-8.1.8/VETTING.md`. Template pins `server-id` (else new each start). Proven on 8.0.80 service: 127.0.0.1:8317 only; 401 w/o or w/ wrong key, 200 w/ key; routing read back from management API; manual start refused, & service refused beside manual start w/ its config kept; new key each start; `config.yaml` gone after stop & killed launcher; T3 listed "Claude (pool)" w/ its models.
