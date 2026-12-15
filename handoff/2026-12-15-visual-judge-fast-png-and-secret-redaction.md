# 15 December 2026: fast bit-exact PNG codec/diff and secret-redaction regex hardening

- **Repo:** `TOKYO-BEANS/claude-cookbook` (public: generic reusable scripts only).
- **Queue slice:** `visual-judge-fast-png-and-secret-redaction`, marked `done` in `docs/work-queue.json` in this PR.
- **Release log:** `~/.local/share/claude-cookbook/evidence/release-2026-12-15-visual-judge-fast-png-and-secret-redaction.log` (written by post-merge `release-maintenance`).
- **Started by:** work-queue slice auto-refill (15 December 2026). No new owner decision in this job.

## What changed

- `plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs`:
  - **Native `zlib.crc32`:** replaced the hand-rolled JS `CRC_TABLE` loop with Node 24+ built-in `zlib.crc32` (zero dependencies).
  - **Hoisted PNG scanline unfiltering (`decodePng`):** hoisted `filterType` (0 None via `subarray` copy, 1 Sub, 2 Up, 3 Average, 4 Paeth with inlined edge cases) out of the inner pixel loop.
  - **Bit-exact fast `diffRgbaTwoScale` & `comparePngTwoScale`:** precomputed `blockArea` per overlap block in O(blocks), added zero-copy `Buffer.from(...).equals(...)` fast path for byte-identical same-size RGBA buffers, added 4-byte-aligned `Uint32Array` identical-pixel fast-skip with exact byte-level fallback for odd/misaligned `Uint8Array` views and negative/NaN thresholds, skipped `strongMask`/`moved` allocations when `withImage` is false, and deferred `renderDiffImageRgba` inside `comparePngTwoScale` until `differs && withImage`. Visual-check gate semantics, tile counts, and evidence formats are completely unchanged.
  - **Secret-redaction regex hardening:** widened `depot-token` to `\bdepot_(?:org|user|proj|project)_[A-Za-z0-9_-]{20,}` and `openai-key` to `\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,}` (linear-time, `anthropic-key` precedence preserved).
- `plugins/cookbook/skills/cookbook/scripts/agentshield/sanitize.mjs`:
  - Added `depot-token` (`\bdepot_(?:org|user|proj|project)_[A-Za-z0-9_-]{20,}`) to `TOKEN_PATTERNS` and `TOKEN_HINT`, and composed `SECRET_PATTERNS` directly from `[...TOKEN_PATTERNS, ...HEADER_URL_PATTERNS, FLAG_VALUE_PATTERN]` to eliminate hardcoded slice indices.
- `scripts/visual-judge.test.mjs` & `scripts/agentshield.test.mjs`:
  - Added seeded randomized bit-exact parity tests covering all 5 PNG filter types, all 5 color types, odd/misaligned `Uint8Array` `byteOffset` views (`0..7`), thresholds (`-1, 0, 12, 48, 255`), and `withImage` parity against textbook reference implementations.
  - Added synthetic `depot_project_*` and `sk-proj-*` redaction and linear-time ReDoS regression tests (plus `hasNamedSecretShape` and `checkCopy` coverage in `agentshield.test.mjs`).
- `docs/work-queue.json`: marked `visual-judge-fast-png-and-secret-redaction` as `done`.

## Verification

- Local benchmark on `1440x2400` (3.46 MP) RGBA screenshots before vs after:
  - `decodePng` filter=0: `155.57 ms` -> `34.61 ms` (`4.5x` faster)
  - `decodePng` mixed filters 0..4: `184.34 ms` -> `89.91 ms` (`2.1x` faster)
  - `diffRgbaTwoScale` identical copies (no image): `140.43 ms` -> `2.44 ms` (`57.5x` faster)
  - `diffRgbaTwoScale` 5% band (no image): `153.01 ms` -> `23.13 ms` (`6.6x` faster)
  - `comparePngTwoScale` identical (filtered): `511.39 ms` -> `188.23 ms` (`2.7x` faster)
  - `comparePngTwoScale` 5% band (`withImage: true`): `1152.54 ms` -> `737.76 ms` (`1.6x` faster)
- Local checks (`node scripts/check.mjs --room`, `node scripts/agents.mjs`, `work-queue.mjs validate`) and Depot sandbox full suite (`sandbox-run.mjs --timeout 600 --push . -- bash -c 'npm ci --ignore-scripts && npm test'`) recorded on the PR.
- GitHub Actions CI (`test`, `codeql`, `semgrep`) and head-commit AI review to pass before merge; post-merge `release-maintenance` writes `~/.local/share/claude-cookbook/evidence/release-2026-12-15-visual-judge-fast-png-and-secret-redaction.log`.

## Outstanding / dead ends

- None.

## Evidence

- Tests: `scripts/visual-judge.test.mjs`, `scripts/agentshield.test.mjs`.
- Release log: `~/.local/share/claude-cookbook/evidence/release-2026-12-15-visual-judge-fast-png-and-secret-redaction.log`.
