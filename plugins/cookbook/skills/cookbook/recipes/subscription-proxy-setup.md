# Several subscriptions through one proxy: setup and evidence

The install behind [the proxy's recipe](subscription-proxy.md), on Linux since 19 November 2026,
always on since 20 November.

- **Where things are:** in `~/.local/share/cliproxyapi`: the binary in `bin` (the
  `linux_amd64_no-plugin` build), the template `config.template.yaml` (edit that, not the copy;
  `routing` is Theo's), and `private` (0700, files 0600): `config.yaml` while it runs,
  sign-ins in `auths`, the console in `static`, `logs`. The launchers are this skill's
  `scripts/cliproxyapi.mjs`, `claude-pool.mjs` and `codex-pool.mjs`, copied to `~/.local/bin` beside
  `#!/bin/sh` files of the same names; `cliproxyapi-console.desktop` (the app) to
  `~/.local/share/applications`; the unit `scripts/cliproxyapi.service` to `~/.config/systemd/user`,
  enabled under `graphical-session.target` (no linger).
- **Hardened** (the 8.0.76 source): it listens on 127.0.0.1:8317 only, which alone
  keeps other machines from the management API. Both APIs refuse a call without their key; no
  plugin loader; the built-in model list. The console is a pinned copy, never fetched. The
  launcher starts the proxy without the variables it acts on; the unit adds `UMask=0077` and an
  `ExecStopPost` (`cliproxyapi cleanup`) that deletes `config.yaml` after a launcher that was
  killed, unless a live manual start or login holds the lock.
- **What it still does:** it reads two version files every 3 hours (Antigravity's on Google
  Cloud, xAI's on npm): no switch. A request that ends in an upstream error is written with its
  body to `private/logs` (the newest 10 kept). The journal gets one line per request (status,
  path), no key. **A sign-in listens on every interface** while it waits (54545 Claude, 1455
  Codex).
- **T3's pooled limits:** T3 keeps a hub's management secret as a plain file in its secret
  store or as a 1Password reference; no GNOME Keyring or command source. The owner allowed the
  file (20 November 2026): `secrets/usage-limit-source-<base64url id>.bin` (0600), written from
  the key store, never shown; `settings.json` holds `"••••••"`. The secret also reads the
  sign-in files. A new management secret means writing that file again.
- **Codex:** Theo's `experimental_bearer_token` would put the key in `config.toml`; `env_key`
  does not. Proven 20 November 2026: `codex-pool exec` and a T3 turn on "Codex (pool)" answered
  through the proxy; websockets on and off both work; `auth.json`, `config.toml` unchanged.
- **An update** is a full vetting ([connecting](connecting.md)); then `systemctl --user stop
  cliproxyapi`, unpack the new archive into `bin`, `systemctl --user start cliproxyapi`,
  `cliproxyapi status`. The console the same way when the proxy's notes ask for it.
- **Open findings:** five dependency advisories, all accepted by the owner: four of the six from 19 and 20 November 2026
  (one high, `klauspost/compress` GHSA-259r-337f-4rfw; 8.1.8 fixes the two `golang.org/x/net` ones) and
  `gorilla/websocket` GO-2026-6278 (medium, 28 November 2026).
- **On this PC:** 8.1.8 (28 November 2026), console v1.28.3; `PROVENANCE.txt` beside `bin`; vetting record
  `~/.local/share/vetting/cliproxyapi-8.1.8/VETTING.md`. The template pins `server-id` (else new each start). Proven on
  8.0.80 as a service: 127.0.0.1:8317 only; 401 without or with a wrong key, 200 with it; the routing read back from the
  management API; a manual start refused, and the service refused beside a manual start with its config kept; a new key per
  start; `config.yaml` gone after a stop and after the launcher was killed; T3 listed "Claude (pool)" with its models.
