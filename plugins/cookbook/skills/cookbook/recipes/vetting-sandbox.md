# Vetting outside code: the sandbox step

Mandatory in every vetting: run outside code once in Depot sandbox before install, after the 3 scanners (`connecting.md`). Not a choice (why: use left to judgement did not happen). Applies to all install/update recipes here & in `stack-updates`, even if omitted (REA).

Scripts: `stack-updates` skill's `scripts/vetting` dir (tests: repo `scripts/vetting.test.mjs`). Same-named files in `~/.local/share/vetting/_tools` only invoke installed plugin's copy.

- **npm pkg:** `bash <stack-updates skill folder>/scripts/vetting/pinned-vet.sh <install folder> <package> <version>` ends w/ sandbox run (`pinned-sandbox.sh`, same args, runs sandbox alone). Sends new `package.json`, `package-lock.json`, & probe script; installs w/ install scripts ON; starts pkg cmd once w/ `--version`. 1st copy (no install dir yet): [pinned-copies.md](pinned-copies.md).
- **Release binary (uv, jj, mise, Trivy...):** checksum-checked release files -> `~/.local/share/vetting/<name>-<version>/dl/`; binary w/o own package list (jj, mise) needs that tag's own `Cargo.lock`/`go.sum` in `.../lock/`. `bash <stack-updates skill folder>/scripts/vetting/binary-vet.sh <name> <version> "<start command>"` (path relative to unpacked copy, incl. archive's top folder) unpacks, runs OSV-Scanner w/ binary plugins, Trivy `rootfs`, Gitleaks on copy, then sandbox (`pinned-sandbox.sh --cmd`; start exit != 0 = no result). Exit 1: link/special file, unknown format, failed unpack. Exit 3: no binary found, or binary w/o packages read & no lockfile read (why: plain OSV & `trivy fs` read no binary -> silent no result, 5 December 2026). Install exactly vetted file (same SHA-256).
- **Other:** put code in a `<folder>` under `~/.local/share/vetting` (script refuses elsewhere), copy `sandbox-probe.sh` into `<folder>`, run `node <cookbook skill folder>/scripts/sandbox-run.mjs --type small --timeout 900 --vet <folder> -- bash sandbox-probe.sh --cmd "<install command>" "<start command>"`. `--vet` sends `<folder>` as-is (outside code, no upload list) & runs probe only. Sandbox gets NO org secrets.
- **Exit:** `pinned-vet.sh` & `binary-vet.sh` exit 0 only w/ sandbox result + report from each scanner: any scanner writing none prints `"no report"` & run exits 3.
- **Scripts/log:** runs w/ install scripts ON (PC uses `--ignore-scripts`) -> shows what pkg does, NOT what local install will do. Full output: `<vetting folder>/out/sandbox.log`.
- **Quota:** no key or monthly allowance spent -> `"no result"`, all pinned npm & release-binary updates wait for owner. Moved from boat to Depot 26 November 2026 (same change as scripts).

Reading report, surprises, 1 exemption: [vetting-sandbox-report.md](vetting-sandbox-report.md). Sandbox: [sandboxes.md](sandboxes.md).
