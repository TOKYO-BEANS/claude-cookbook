#!/usr/bin/env node
// PreToolUse hook of the Cookbook plugin: the sandbox route (sandbox-route-lib.mjs, recipes/sandboxes.md).
// A local test run or Semgrep scan in a repository on sandbox-run's upload list is denied, with
// the sandbox-run.mjs command to use instead; in any folder, while the laptop is short of memory. First, in the same Node start, the shell guard
// (shell-guard-lib.mjs) stops a `pkill -f` that would kill its own shell and an `rm -rf`, with
// the next step. Both are routes, not security gates: whatever goes wrong here lets the call run.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const windows = process.platform === "win32";
// The desktop app starts hooks with a short PATH: Git for Windows' own place first.
const GIT = windows && existsSync("C:/Program Files/Git/cmd/git.exe") ? "C:/Program Files/Git/cmd/git.exe" : "git";

const text = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

let out = null;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const { guard, GUARD_HINT } = await import("./shell-guard-lib.mjs");
  out = typeof input?.tool_input?.command === "string" && GUARD_HINT.test(input.tool_input.command) ? guard(input) : null;
  const { decide, find, HINT } = await import("./sandbox-route-lib.mjs");
  // Most commands name no test runner (or only mention one in echo/commit text): skip loading
  // sandbox-run.mjs and /proc unless find() actually locates a heavy test/scan run.
  const command = input?.tool_input?.command;
  const tool = input?.tool_name;
  if (!out && (tool === "Bash" || tool === "PowerShell") && typeof command === "string" && HINT.test(command)) {
    const cwd = typeof input?.cwd === "string" && input.cwd ? input.cwd : process.cwd();
    const home = homedir().replace(/\\/g, "/");
    const shell = tool === "PowerShell" ? "powershell" : "bash";
    if (find(command, { shell, cwd, home, windows }).runs.length > 0) {
      out = decide({
        input,
        deps: {
          cwd: () => cwd,
          home,
          windows,
          script: resolve(here, "../skills/cookbook/scripts/sandbox-run.mjs").replace(/\\/g, "/"),
          spineScript: [
            process.env.SPINE_SANDBOX_SCRIPT,
            join(home, "work", "spine", "bin", "spine-sandbox.mjs"),
            join(home, "Desktop", "spine", "bin", "spine-sandbox.mjs"),
            "/home/agent/work/spine/bin/spine-sandbox.mjs",
          ].find((p) => p && existsSync(p))?.replace(/\\/g, "/") ?? "/home/agent/work/spine/bin/spine-sandbox.mjs",
          repo: await repoReader(),
          load: await loadReader(),
        },
      });
    }
  }
} catch {
  out = null;
}
if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
process.exitCode = 0;

// The memory reasons of this laptop now (laptop-load-lib.mjs). COOKBOOK_LAPTOP_PROC names a
// folder that stands in for /proc, for the tests.
async function loadReader() {
  const { laptopLoad, memoryReasons } = await import("./laptop-load-lib.mjs");
  const proc = process.env.COOKBOOK_LAPTOP_PROC;
  const read = proc ? (path, enc) => readFileSync(join(proc, path.replace(/^\/proc\//, "")), enc) : readFileSync;
  return () => memoryReasons(laptopLoad({ read }));
}

async function repoReader() {
  const { listEntry, normalKey, UPLOAD_LIST } = await import("../skills/cookbook/scripts/sandbox-run.mjs");
  const { semgrepPin } = await import("./sandbox-route-lib.mjs");
  const list = text(UPLOAD_LIST) ?? "";
  const seen = new Map();
  return (dir) => {
    if (seen.has(dir)) return seen.get(dir);
    let repo = null;
    if (existsSync(dir)) {
      const git = (...a) => spawnSync(GIT, ["-C", dir, ...a], { encoding: "utf8", timeout: 5000 });
      const where = git("rev-parse", "--show-toplevel", "--show-prefix");
      if (where.status === 0) {
        const [top, prefix = ""] = where.stdout.split(/\r?\n/);
        const origin = git("config", "--get", "remote.origin.url");
        const key = normalKey(origin.status === 0 && origin.stdout.trim() ? origin.stdout.trim() : top);
        const pkg = JSON.parse(text(join(top, prefix, "package.json")) ?? "{}");
        const pin = semgrepPin(text(join(top, ".depot", "semgrep-requirements.txt")));
        repo = {
          listed: listEntry(key, list) !== null,
          key,
          top: top.replace(/\\/g, "/"),
          prefix,
          deps: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0,
          lock: existsSync(join(top, prefix, "package-lock.json")),
          requirements: existsSync(join(top, prefix, "requirements.txt")),
          semgrep: pin,
        };
      }
    }
    seen.set(dir, repo);
    return repo;
  };
}
