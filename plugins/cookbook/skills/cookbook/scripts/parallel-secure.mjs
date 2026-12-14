// Launcher behind the `parallel-cli` command: runs the pinned Parallel CLI with the key
// named "parallel" from the OS key store in its environment only (PARALLEL_API_KEY), with
// the same arguments. No OAuth login file is kept on disk. The key is read by with-key.mjs,
// in this process.
//
// The CLI is the pinned copy in ~/.local/share/parallel-cli (its lockfile is there). A copy
// of this file lives at ~/.local/bin/parallel-secure.mjs, beside with-key.mjs, which it
// imports; the `#!/bin/sh` launcher `parallel-cli` there calls it (recipes/keys.md).
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isMain, main } from "./with-key.mjs";

// Record a non-sensitive proof-of-life stamp on exit 0 so stack-updates skips paid health probes.
function recordParallelOk(home) {
  try {
    const dir = join(home, ".local", "share", "stack-updates");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, "parallel-last-ok.json");
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ at: Date.now(), ok: true })}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // best-effort telemetry stamp only: never affect CLI exit code
  }
}

export async function run(argv = process.argv.slice(2), deps = {}) {
  const { home = homedir(), platform = process.platform } = deps;
  // The package's install script unpacks parallel-cli.exe on Windows and parallel-cli elsewhere.
  const exe = join(home, ".local", "share", "parallel-cli", "node_modules", "parallel-web-cli", "vendor", "parallel-cli", platform === "win32" ? "parallel-cli.exe" : "parallel-cli");
  const code = await main(["parallel", "PARALLEL_API_KEY", exe, ...argv], { ...deps, home, platform });
  if (code === 0) recordParallelOk(home);
  return code;
}

if (isMain(import.meta.url)) process.exit(await run());
