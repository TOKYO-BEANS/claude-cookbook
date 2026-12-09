#!/usr/bin/env node
// Claude Code through the local CLIProxyAPI (the `cliproxyapi` user service keeps it up).
// The proxy's client key comes from the OS key store at run time and is never printed; the
// sign-in stored in the Claude home is not used while the key is set, and is not changed.
// The Claude home is the one the caller gives (CLAUDE_CONFIG_DIR, else ~/.claude): T3 Code reads
// a thread's history from the home it set for the instance, and threads switch only between
// instances with the same home, so a home of the launcher's own would break both.
// Owner's choices of 18 and 20 November 2026; the account ban risk is the owner's.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { dropVariable, exitCode, isMain, readKey as readStored } from "./with-key.mjs";

export function startClaude(claude, argv, env, say = (line) => process.stderr.write(line)) {
  const child = spawn(claude, argv, { stdio: "inherit", env });
  const onSigint = () => {};
  process.on("SIGINT", onSigint);
  const cleanup = () => process.off("SIGINT", onSigint);
  return new Promise((done) => {
    child.on("error", (e) => { cleanup(); say(`claude-pool: could not start Claude Code (${e.code ?? e})\n`); done(127); });
    child.on("exit", (code, signal) => { cleanup(); done(exitCode(code, signal)); });
  });
}

export async function main(argv, deps = {}) {
  const { env: base = process.env, platform = process.platform, home = homedir(), readKey = readStored, say = (line) => process.stderr.write(line), start = startClaude } = deps;
  const claude = join(home, ".local", "bin", "claude");
  const env = { ...base };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"]) dropVariable(env, name, platform);

  let key;
  try { ({ key } = await readKey("cliproxyapi-client", deps)); }
  catch (e) { say(`claude-pool: no client key (${e.message ?? e}); is the proxy running? \`systemctl --user status cliproxyapi\`\n`); return 1; }

  Object.assign(env, { ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_AUTH_TOKEN: key });
  return start(claude, argv, env, say);
}

if (isMain(import.meta.url)) process.exit(await main(process.argv.slice(2)));
