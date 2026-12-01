// Send one command to PostHog's MCP server and print its answer (recipes/posthog.md):
//   node posthog-exec.mjs '<command>'      e.g.  'search insights'   'info execute-sql'
//                                                'call execute-sql {"query":"select 1"}'
//
// PostHog's server has one tool, `exec`, over its whole catalog of commands. This script
// is that tool as a shell command: no MCP entry, so no session pays for it and no
// workspace trust is needed. The personal key (`posthog-personal`) is read from the key
// store in this process, as with-key.mjs reads it, and goes only to the fixed address
// below. It prints the server's text and never the key. A copy lives at
// ~/.local/bin/posthog-exec.mjs, beside with-key.mjs, which it imports.
import { isMain, readKey as readStored, reason } from "./with-key.mjs";

export const ENDPOINT = "https://mcp.posthog.com/mcp";
export const KEY_NAME = "posthog-personal";
const PROTOCOL = "2025-06-18";
const TIMEOUT_MS = 120000;
const USAGE = "usage: node posthog-exec.mjs '<command>'   (start with 'help' or 'search <words>')\n";

class ExecError extends Error {}

// A reply is JSON, or an event stream whose last `data:` line holds the JSON.
export function parseReply(text) {
  const data = String(text).split(/\r?\n/).filter((l) => l.startsWith("data:")).pop();
  try { return JSON.parse(data ? data.slice(5) : text); } catch { throw new ExecError("the server's answer was not JSON"); }
}

export async function main(argv, deps = {}) {
  const { say = (line) => process.stderr.write(line), write = (text) => process.stdout.write(text), readKey = readStored, fetch: send = fetch, timeoutMs = TIMEOUT_MS } = deps;
  const command = argv.join(" ").trim();
  if (!command) { say(USAGE); return 2; }
  let key;
  try { key = (await readKey(KEY_NAME, deps)).key; } catch (e) {
    say(`posthog-exec: could not read key "${KEY_NAME}" (${reason(e)})\n`);
    return 1;
  }
  let session;
  const post = async (body) => {
    const headers = { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL };
    if (session) headers["mcp-session-id"] = session;
    let res;
    try { res = await send(ENDPOINT, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); } catch (e) {
      throw new ExecError(`no answer from ${ENDPOINT} (${e?.name ?? "error"})`);
    }
    session = res.headers.get("mcp-session-id") ?? session;
    if (!res.ok) throw new ExecError(`${ENDPOINT} answered HTTP ${res.status}`);
    return body.id === undefined ? null : parseReply(await res.text());
  };
  try {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "posthog-exec", version: "1" } } });
    if (init?.error) throw new ExecError(`initialize: ${init.error.message ?? "error"}`);
    await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    const reply = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "exec", arguments: { command } } });
    if (reply?.error) throw new ExecError(`exec: ${reply.error.message ?? "error"}`);
    const text = (reply?.result?.content ?? []).filter((c) => c?.type === "text").map((c) => c.text).join("\n");
    write(text.endsWith("\n") ? text : `${text}\n`);
    return reply?.result?.isError ? 1 : 0;
  } catch (e) {
    // Only this script's own messages are shown: nothing that could hold the request.
    say(`posthog-exec: ${e instanceof ExecError ? e.message : "failed"}\n`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
