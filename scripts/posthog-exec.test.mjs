// Tests of skills/cookbook/scripts/posthog-exec.mjs: one `exec` command to PostHog's MCP
// server. The key store and the network are stand-ins; every value is synthetic.
import assert from "node:assert/strict";
import test from "node:test";
import { ENDPOINT, KEY_NAME, main, parseReply } from "../plugins/cookbook/skills/cookbook/scripts/posthog-exec.mjs";

const KEY = "phx_synthetic_key_value";
const readKey = async (name) => { assert.equal(name, KEY_NAME); return { key: KEY }; };
const notRead = () => { throw new Error("no key must be read"); };

function reply(status, body, { session = null, stream = false } = {}) {
  const text = body === null ? "" : stream ? `event: message\ndata: ${JSON.stringify(body)}\n\n` : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: { get: (h) => (h === "mcp-session-id" ? session : null) }, text: async () => text };
}

// A server that answers initialize, the notification and one tools/call; it records each request.
function server({ call = { result: { content: [{ type: "text", text: "count()\n1159" }] } }, stream = true, status = 200 } = {}) {
  const seen = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, headers: init.headers, body });
    if (status !== 200) return reply(status, null);
    if (body.method === "initialize") return reply(200, { jsonrpc: "2.0", id: body.id, result: { serverInfo: { name: "PostHog" } } }, { session: "s-1", stream });
    if (body.method === "notifications/initialized") return reply(202, null);
    return reply(200, { jsonrpc: "2.0", id: body.id, ...call }, { stream });
  };
  return { fetch, seen };
}

async function run(argv, deps) {
  let out = "", err = "";
  const code = await main(argv, { say: (l) => { err += l; }, write: (t) => { out += t; }, ...deps });
  return { code, out, err };
}

test("posthog-exec: no command prints the usage and reads no key", async () => {
  const got = await run([], { readKey: notRead, fetch: notRead });
  assert.equal(got.code, 2);
  assert.match(got.err, /^usage: node posthog-exec\.mjs/);
  assert.equal(got.out, "");
});

test("posthog-exec: a key that cannot be read stops before any request", async () => {
  const { fetch, seen } = server();
  const got = await run(["help"], { readKey: async () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); }, fetch });
  assert.equal(got.code, 1);
  assert.match(got.err, /^posthog-exec: could not read key "posthog-personal"/);
  assert.equal(seen.length, 0);
});

test("posthog-exec: one command goes to the fixed endpoint as exec, with the session carried, and its text is printed", async () => {
  const { fetch, seen } = server();
  const got = await run(["call", "execute-sql", '{"query":"select count() from events"}'], { readKey, fetch });
  assert.deepEqual(got, { code: 0, out: "count()\n1159\n", err: "" });
  assert.deepEqual(seen.map((s) => s.body.method), ["initialize", "notifications/initialized", "tools/call"]);
  assert.ok(seen.every((s) => s.url === ENDPOINT && s.headers.authorization === `Bearer ${KEY}`));
  assert.equal(seen[0].headers["mcp-session-id"], undefined);
  assert.ok(seen.slice(1).every((s) => s.headers["mcp-session-id"] === "s-1"));
  assert.deepEqual(seen[2].body.params, { name: "exec", arguments: { command: 'call execute-sql {"query":"select count() from events"}' } });
});

test("posthog-exec: a plain JSON answer works as well as an event stream", async () => {
  const { fetch } = server({ stream: false });
  assert.equal((await run(["help"], { readKey, fetch })).out, "count()\n1159\n");
});

test("posthog-exec: an HTTP error, a JSON-RPC error and a tool error end with 1 and never show the key", async () => {
  for (const [deps, want] of [
    [server({ status: 401 }), /HTTP 401/],
    [server({ call: { error: { code: -32000, message: "bad command" } } }), /exec: bad command/],
    [server({ call: { result: { isError: true, content: [{ type: "text", text: "unknown tool" }] } } }), null],
  ]) {
    const got = await run(["call", "x", "{}"], { readKey, fetch: deps.fetch });
    assert.equal(got.code, 1);
    if (want) assert.match(got.err, want);
    assert.ok(!(got.out + got.err).includes(KEY));
  }
});

test("posthog-exec: a network failure says so without the request", async () => {
  const fetch = async () => { throw Object.assign(new Error(`failed ${KEY}`), { name: "TypeError" }); };
  const got = await run(["help"], { readKey, fetch });
  assert.equal(got.code, 1);
  assert.equal(got.err, `posthog-exec: no answer from ${ENDPOINT} (TypeError)\n`);
});

test("posthog-exec: parseReply reads the last data line of a stream, and refuses what is not JSON", () => {
  assert.deepEqual(parseReply('event: message\ndata: {"a":1}\n\ndata: {"a":2}\n'), { a: 2 });
  assert.deepEqual(parseReply('{"b":1}'), { b: 1 });
  assert.throws(() => parseReply("<html>"), /not JSON/);
});
