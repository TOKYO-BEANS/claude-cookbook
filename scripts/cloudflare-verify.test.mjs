import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyToken } from "../plugins/cookbook/skills/stack-updates/scripts/lib/cloudflare-verify.mjs";

const SCRIPT = fileURLToPath(new URL("../plugins/cookbook/skills/stack-updates/scripts/lib/cloudflare-verify.mjs", import.meta.url));

test("cloudflare-verify: missing token, active, inactive/scrubbed error, non-JSON, and timeout against local HTTP server", async (t) => {
  const secretToken = "cf_secret_tok_9876543210_never_print";
  let mode = "active";
  let seenAuth = "";

  const server = createServer((req, res) => {
    seenAuth = String(req.headers.authorization ?? "");
    if (mode === "active") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: true, result: { id: "acct-id-hidden", status: "active" } }));
    } else if (mode === "inactive") {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: false, result: { status: "expired!@#$_long_suffix_should_be_cut_off" }, errors: [{ message: "private account detail" }] }));
    } else if (mode === "nonjson") {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end("<html>Bad Gateway secret</html>");
    } else if (mode === "timeout") {
      // Never reply so AbortSignal.timeout triggers.
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/verify`;

  // Missing token fails closed with no network call.
  const missing = await verifyToken({ token: "", url });
  assert.deepEqual(missing, { ok: false, stderr: "no token in the environment" });

  // Active token prints only "active" and sends Bearer header.
  mode = "active";
  const ok = await verifyToken({ token: secretToken, url });
  assert.deepEqual(ok, { ok: true, stdout: "active" });
  assert.equal(seenAuth, `Bearer ${secretToken}`);

  // Inactive/403 scrubs non-alpha status chars, clips to 20 chars, and leaks neither token nor account details.
  mode = "inactive";
  const bad = await verifyToken({ token: secretToken, url });
  assert.equal(bad.ok, false);
  assert.equal(bad.stderr, "HTTP 403 expired_long_suffix_");
  assert.ok(!bad.stderr.includes(secretToken));
  assert.ok(!bad.stderr.includes("private"));

  // Non-JSON response reports only HTTP status.
  mode = "nonjson";
  const html = await verifyToken({ token: secretToken, url });
  assert.deepEqual(html, { ok: false, stderr: "HTTP 502" });

  // Timeout reports "no answer".
  mode = "timeout";
  const slow = await verifyToken({ token: secretToken, url, timeoutMs: 80 });
  assert.deepEqual(slow, { ok: false, stderr: "no answer" });

  // CLI entrypoint exits 1 when CLOUDFLARE_API_TOKEN is absent.
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  const cli = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8", timeout: 5_000 });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /no token in the environment/);
});
