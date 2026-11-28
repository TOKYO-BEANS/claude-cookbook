# 28 November 2026: CLIProxyAPI 8.1.0 -> 8.1.8 on the laptop

**Why.** The daily update report of 28 November listed CLIProxyAPI 8.1.0 -> 8.1.8; the owner
said "Update it" the same day.

**What changed.**
- The laptop's proxy runs 8.1.8 (tag v8.1.8, commit dbe641f2), the `linux_amd64_no-plugin` build,
  installed at 15:05 UTC, after the 24-hour age (published 2026-11-27T14:57:22Z).
- `recipes/subscription-proxy-setup.md`: "On this PC" and "Open findings" name 8.1.8 and the five
  open advisories.

**Verification.** Full vetting first: checksums (archive, `checksums.txt`, GitHub digests);
OSV-Scanner, Trivy and Gitleaks on the source at the tag; a code read of the 8.1.0..8.1.8 diff
by four readers that ran nothing, plus patch-wide greps (no new host, env read, process,
listener, telemetry or self-update); the Depot sandbox run (the same two DNS names as 8.1.0).
After the swap: 48 models as before, no `claude-*` from Antigravity, 127.0.0.1:8317 only, 401
without a key, the server id unchanged through a restart, `config.yaml` gone after a stop, T3's
hub calls answer, one tiny request each through Claude, Codex and Antigravity answered.
`updates.mjs verify cliproxyapi/cli --owner-yes 8.1.8` exit 0.

**Owner's answer.** OSV-Scanner found one advisory beyond the six accepted ones:
GO-2026-6278 (GHSA-w67g-5rqw-f597, medium), weak random WebSocket mask keys in
`gorilla/websocket` 1.5.3. The dependency did not change; the Go database added 1.5.3 to the
range on 23 November, so 8.1.0 had it too. The owner accepted it (question dialog, 28 November
2026, about 10:00 UTC). 8.1.8 fixes two of the six (`golang.org/x/net`), so five stay open.

**Evidence.** `~/.local/share/vetting/cliproxyapi-8.1.8/` (`VETTING.md`, `out/` with the scans,
patches, `code-read.md` and `sandbox.log`); `PROVENANCE.txt` beside `bin`; 8.1.0 kept in
`~/.local/share/backups/cliproxyapi-8.1.0`. Release log: the `sa-release` run of this pull request.

**Failures and dead ends.**
- A local clone of the 8.1.0 vetting repository could not read old objects; a fresh clone from
  GitHub was used (the broken copy moved to `~/.local/share/backups/trash-cliproxyapi-8.1.8`).
- Two of the four readers searched most of their part by pattern rather than reading it line by
  line (the record says which); the same coverage as the 8.1.0 vetting.

**Outstanding.** None.
