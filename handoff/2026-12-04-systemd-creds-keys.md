# Headless systemd-creds backend for with-key and key-header (4 December 2026)

Branch `feat/systemd-creds-keys`. Adds zero-plaintext headless Linux key storage via `systemd-creds --user` so `with-key.mjs` and `key-header.mjs` work on headless servers (such as the Spine VPS) alongside desktop GNOME Keyring.

## What changed
- **`plugins/cookbook/skills/cookbook/scripts/with-key.mjs`**:
  - Added `CRED_STORE_REL` (`.config/credstore.encrypted`), `credName(name)` (`claude-keys-<name>`, self-validating), `runSystemdCreds()`, and `systemdUserEnv()` (ensures `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS` point to the user's own `/run/user/<uid>` when omitted in minimal launcher environments).
  - `readKey()` on Linux checks `~/.config/credstore.encrypted/claude-keys-<name>` first when present: validates absolute credstore path, regular directory (`0700`, owned by current UID, no special bits), opens the credential with `O_NOFOLLOW` + `fstatSync` (regular file, `0600` or `0400`, owned by current UID, <= 64 KiB) to prevent TOCTOU/symlink races, and pipes ciphertext over stdin to `systemd-creds --user decrypt --name=claude-keys-<name> - -` with zero stderr/secret leakage.
  - Falls back to GNOME Keyring (`secret-tool`) when the encrypted credential file is absent; if the encrypted credstore directory exists on a headless host where `secret-tool` is absent or unreachable, cleanly reports `no key is saved as "<name>"`.
- **`plugins/cookbook/skills/cookbook/scripts/key-header.mjs`**: inherits the `systemd-creds --user` backend automatically via `readKey()` while keeping `HEADER_KEYS` allowlist and non-TTY guard unchanged.
- **`plugins/cookbook/skills/cookbook/recipes/keys.md`** & **`plugins/cookbook/compression-manifest.json`**: documented the headless `systemd-creds --user` store and updated the manifest entry.
- **`scripts/with-key.test.mjs`** & **`scripts/key-header.test.mjs`**: isolated `secret-tool` unit tests from host credstore (`credStoreDir: null`) and added unit and subprocess tests for `systemd-creds` decryption, `O_NOFOLLOW` symlink rejection, `0600`/`0400` and special-bit mode checks, relative/empty `HOME`, `systemdUserEnv` edge cases, error sanitization, headless fallback, and `key-header.mjs` headless operation.

## Verification
- `node scripts/check.mjs && node scripts/agents.mjs && node scripts/context-density-check.mjs --root plugins/cookbook --manifest plugins/cookbook/compression-manifest.json`: passed (0 errors, 0 warnings).
- `node --test scripts/with-key.test.mjs scripts/key-header.test.mjs scripts/posthog-exec.test.mjs`: all tests passed.
- Independent read-only security review (`research` subagent fallback for `cookbook:review`): 1 High (missing handoff sections), 3 Medium (empty/relative `HOME` + argv option injection, file-level TOCTOU, `0400`/special-bit mode check), and 5 Low findings — all fixed with regression tests.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) + `ai-review` on PR.
- Post-merge rollout and release check: copy updated `with-key.mjs`, `key-header.mjs`, `firecrawl-secure.mjs`, `parallel-secure.mjs`, `posthog-exec.mjs` to `~/.local/bin/` on laptop and `/home/agent/.local/bin/` on `spine`, prove real calls through copies on both hosts (no `with-key:` error on stderr), and record release log in `~/.local/share/release-maintenance/` and the PR.

## Outstanding
- None after post-merge copy rollout to laptop `~/.local/bin/` and `spine` `/home/agent/.local/bin/`.

## Dead ends
- `sandbox-run.mjs --push .` from a linked git worktree exited 75 (`git archive failed`); verified full suite locally and via GitHub Actions CI (`test`, `codeql`, `semgrep`).

## Evidence
- Test runs and release verification log recorded in this PR and `~/.local/share/release-maintenance/`.
