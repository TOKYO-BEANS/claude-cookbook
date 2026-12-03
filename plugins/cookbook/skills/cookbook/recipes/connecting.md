# Connecting a new app or service

- **Check Cookbook first:** stack may already do the job.
- **Route order (lightest that works):** maker's official connector/CLI -> community CLI -> API (encrypted-store key via small script) -> community MCP server last (why: CLI = 1 short cmd & answer; API longer; MCP adds tool names to every session in scope). State which case applied.
- **Find candidates:** Parallel Search + Firecrawl developer search; verify each exists today, is maintained & has fitting licence. NEVER guess one.
- **Pre-install gate:** before ANY install: read code -> scan locally (OSV-Scanner, Gitleaks w/ `--config`, Trivy) -> run once in sandbox ([sandboxes.md](sandboxes.md), [vetting-sandbox.md](vetting-sandbox.md)) -> get owner's yes. Then add tool here in same PR.
  - These 3 scanners run ONLY here on outside code, NEVER in repo CI.
  - Sandbox run is mandatory, not optional. Sole exemption: Claude Code plugin/skill copy ([vetting-sandbox-report.md](vetting-sandbox-report.md)); record when applied in vetting notes & report to owner w/ scan results.
- **Owner's yes:** answers "shall we add this", asked in those words. Answering "which do you like better" means only 1 beat the other in that comparison — NOT general liking, NEVER a yes to add (26 November 2026: skill added on such an answer, removed same day).
- **Ad-hoc Gitleaks** (download, copied dir, deploy pre-flight): pass `--config` w/ config you control, `--gitleaks-ignore-path` set to dir w/o `.gitleaksignore`, unset `GITLEAKS_CONFIG` & `GITLEAKS_CONFIG_TOML` (why: else loads `.gitleaks.toml` & `.gitleaksignore` from scanned dir -> planted file turns real finding into pass). Exception: 1 rule + 1 exact value pattern ONLY, NEVER `paths` allowlist.
- **Non-root installs & 24h age rule:**
  - Runtime / release-binary CLI: `mise` (`mise use -g <tool>@<version>`, NEVER `mise upgrade`). Python: `uv tool` w/ `--exclude-newer`. Rust: `rustup`. npm CLI: pinned copy from vetted lockfile, NEVER `npm install -g`. apt package needs owner's pw.
  - **24h rule:** picks version, NEVER day — install immediately newest release >24h old (by publish time, not calendar day).
  - **Standing exception (owner, 20 November 2026, per machine rules):** Ubuntu's own updates, snap apps, apt apps from added sources & self-updating apps (T3 Code, Claude Code) update w/o wait or age rule. npm, uv, mise & GitHub releases take newest >24h old.
  - **Standing exception (owner, 2 December 2026):** stable release of official coding-agent CLI (`@openai/codex`) may install on publish day. For Codex, ONLY lockfile entries resolving to official npm tarball for that stable release or its declared platform builds qualify (check each resolved URL per [pinned-copies.md](pinned-copies.md)). Every other dep keeps 24h rule.
- **Scans & ad-hoc OSV-Scanner:** a scan proves only what it parsed. Pass `--no-ignore` & `--config` w/ file you control (why: else skips git-ignored files & reads planted `osv-scanner.toml`). 0 packages parsed OR exit code 128 ("No package sources found") = NO result, NOT clean.
- **Trivy:** install ONLY from immutable releases, NEVER `trivy-action` or `setup-trivy` (CVE-2026-33634).
- **MCP scope & load:** MCP server needed by only some projects -> `.mcp.json` (project scope), NOT user scope. Session-start cost per server & 3 ways to keep one out: [connecting-load.md](connecting-load.md).
- **Skill-serving MCP server:** replaces our skill for same job once its skills load in T3 Code; disable plugin's duplicate copy: [mcp-features](../options/mcp-features.md).
- **New owned recipes & skills:** compress & semantically audit any new owned skill or Cookbook page via [context-compression.md](context-compression.md) before merging.
