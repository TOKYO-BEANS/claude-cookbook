// Launcher behind the `parallel-cli` command: runs the pinned Parallel CLI with the key
// named "parallel" from the OS key store in its environment only (PARALLEL_API_KEY), with
// the same arguments. No OAuth login file is kept on disk. The key is read by with-key.mjs,
// in this process.
//
// The CLI is the pinned copy in ~/.local/share/parallel-cli (its lockfile is there). A copy
// of this file lives at ~/.local/bin/parallel-secure.mjs, beside with-key.mjs, which it
// imports; the `#!/bin/sh` launcher `parallel-cli` there calls it (recipes/keys.md).
import { homedir } from "node:os";
import { join } from "node:path";
import { isMain, main } from "./with-key.mjs";

export async function run(argv = process.argv.slice(2), deps = {}) {
  const { home = homedir(), platform = process.platform } = deps;
  // The package's install script unpacks parallel-cli.exe on Windows and parallel-cli elsewhere.
  const exe = join(home, ".local", "share", "parallel-cli", "node_modules", "parallel-web-cli", "vendor", "parallel-cli", platform === "win32" ? "parallel-cli.exe" : "parallel-cli");
  return main(["parallel", "PARALLEL_API_KEY", exe, ...argv], { ...deps, home, platform });
}

if (isMain(import.meta.url)) process.exit(await run());
