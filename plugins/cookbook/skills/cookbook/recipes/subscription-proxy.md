# Several subscriptions through one proxy (CLIProxyAPI)

Pools Claude & Codex sign-ins behind 1 local address w/ per-account limits console. Always-on since 20 Nov 2026, this laptop only, close to Theo Browne's setup (owner's choice; no Tailscale because iPhone T3 Connect chats run here).

- **Owner's risk:** poses as Claude Code to Anthropic; bans take owner's own Claude Code too. Sign-in is owner's step, NEVER Claude's: `cliproxyapi login claude` (or `codex`, `codex-device`) in terminal, 1 account at a time. Beside running service, login uses its proxy cfg & proxy picks up new account w/o restart.
- **Theo's rules:** Claude subs only in Claude Code via proxy. NEVER route others' traffic. Home connection only — NOT VPN, exit node, or datacenter IP (checked 20 Nov 2026: Wi-Fi, no exit node). Away from home, laptop sends from where it is.
- **Antigravity (owner's yes, 22 Nov 2026; not in Theo's guide):** Gemini only; Claude models excluded (`oauth-excluded-models`). Google's terms name proxy use as grounds for suspension.
- **Always-on:** systemd user service `cliproxyapi` (`systemctl --user status|restart cliproxyapi`, log: `journalctl --user -u cliproxyapi`) runs `cliproxyapi start` while owner is signed into desktop (why: key store locked otherwise). Restarts on crash. `cliproxyapi status` checks if serving. Open console via "CLIProxyAPI Console" app or `cliproxyapi panel` (management secret: Proton Pass, vault "Claude", item `key/cliproxyapi-management` — pasted in, NEVER on clipboard or shown).
- **Routing (Theo's):** `round-robin`, `session-affinity` TTL `1h` (why: prompt caches are per account), `request-retry: 3`.
- **T3 Code:** "Claude (pool)" (`claudePool`) runs `claude-pool` w/ normal Claude home (so threads switch to/from "Claude"). Client key comes from key store at runtime, NEVER from T3. In pooled sessions, claude.ai connectors are off.
- **Codex:** `codex-pool` is Codex via proxy; T3's "Codex (pool)" (`codexPool`, existing CLI) runs it w/ normal Codex home. Client key in 1 env var named by `env_key`, provider in `-c` overrides -> `config.toml` unchanged so plain `codex` keeps sign-in. Refuses `login` & `logout`. Model unlisted by `cliproxyapi status` fails: "unknown provider for model".
- **Keys & 2 exceptions (owner 18 & 20 Nov 2026; 2nd is T3 hub below):**
  - Exception 1: proxy reads client key only from `config.yaml` & keeps sign-ins as JSON files -> both may be plain files in private dir (0700) & nowhere else.
  - Each start makes new client key, saved in key store as `cliproxyapi-client`. `config.yaml` deleted on stop. Restart makes open pooled threads (Claude or Codex) fail w/ 401 until session restarts.
- **T3 pooled limits (Usage providers, hub `cliproxy-127.0.0.1-8317`):** owner's yes 20 Nov 2026 (Exception 2): T3 keeps management secret in its secret store (0600). **Stop:** several machines, Tailscale, or linger changes access -> owner first.

Paths, hardening, updates & open findings: [setup and evidence](subscription-proxy-setup.md).
