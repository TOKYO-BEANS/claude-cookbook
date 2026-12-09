// Tests for codex-pool: Codex through the local CLIProxyAPI with the client key from the key
// store, given only as a variable that the model provider's `env_key` names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEY_VARIABLE, OVERRIDES, codexArgs, codexEnv, main as codexPoolMain, refused, startCodex } from "../plugins/cookbook/skills/cookbook/scripts/codex-pool.mjs";

const SCRIPT = fileURLToPath(new URL("../plugins/cookbook/skills/cookbook/scripts/codex-pool.mjs", import.meta.url));
const notLinux = process.platform !== "linux" && "needs Linux";

test("the provider points at the local proxy and names the key's variable, never a key", () => {
  assert.ok(OVERRIDES.includes('model_provider="cliproxyapi"'));
  assert.ok(OVERRIDES.includes('model_providers.cliproxyapi.base_url="http://127.0.0.1:8317/v1"'));
  assert.ok(OVERRIDES.includes(`model_providers.cliproxyapi.env_key="${KEY_VARIABLE}"`));
  assert.ok(OVERRIDES.includes('model_providers.cliproxyapi.wire_api="responses"'));
  assert.ok(!OVERRIDES.some((o) => /bearer|api_key|http_headers|auth/i.test(o.replace("env_key", ""))), "no key in an override");
});

test("codexArgs: the overrides go first, as -c pairs, then the caller's arguments unchanged", () => {
  const args = codexArgs(["app-server", "--listen", "stdio://"]);
  assert.deepEqual(args.slice(-3), ["app-server", "--listen", "stdio://"]);
  assert.deepEqual(args.slice(0, OVERRIDES.length * 2), OVERRIDES.flatMap((o) => ["-c", o]));
});

test("codexEnv: other keys and addresses go, the client key is in its one variable", () => {
  const env = codexEnv({ PATH: "/bin", OPENAI_API_KEY: "x", CODEX_API_KEY: "y", OPENAI_BASE_URL: "https://elsewhere.example", [KEY_VARIABLE]: "stale", CODEX_HOME: "/h" }, "k", "linux");
  assert.deepEqual(env, { PATH: "/bin", CODEX_HOME: "/h", [KEY_VARIABLE]: "k" });
});

test("refused: login and logout belong to the plain codex; login status only reads", () => {
  for (const args of [["logout"], ["login"], ["login", "--device-auth"], ["login", "--with-api-key"]]) assert.equal(refused(args), true, args.join(" "));
  for (const args of [[], ["login", "status"], ["exec", "login"], ["app-server"], ["--version"]]) assert.equal(refused(args), false, args.join(" "));
});

test("refused: global options and their values before the subcommand are skipped", () => {
  for (const args of [["-c", "foo=1", "logout"], ["--profile", "x", "login"], ["-m", "gpt", "--oss", "logout"], ["--config=foo=1", "login", "--device-auth"], ["-C", "/tmp", "-s", "read-only", "logout"]]) {
    assert.equal(refused(args), true, args.join(" "));
  }
  for (const args of [["-c", "foo=1", "login", "status"], ["-m", "logout", "exec", "hi"], ["--", "logout"], ["-c", "logout"]]) {
    assert.equal(refused(args), false, args.join(" "));
  }
});

test("codex-pool: Codex gets the overrides, the stored key in its variable and the caller's home", { skip: notLinux }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "codex-pool-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const expectedCodex = join(home, ".local", "bin", "codex");
  const err = [];
  let child = null;
  const env = { PATH: process.env.PATH, HOME: home, OPENAI_API_KEY: "must-not-pass", CODEX_HOME: "/elsewhere" };
  const probe = `const e = process.env; process.stdout.write(\`key=\${e[${JSON.stringify(KEY_VARIABLE)}] ?? ""} openai=\${e.OPENAI_API_KEY || "none"} home=\${e.CODEX_HOME || "none"} args=\${process.argv.slice(1).join(" ")}\\n\`); process.exit(7);`;
  const status = await codexPoolMain(["exec", "hi"], {
    home,
    env,
    credStoreDir: null,
    runSecretTool: (args) => {
      assert.deepEqual(args, ["lookup", "service", "claude-keys", "name", "cliproxyapi-client"]);
      return "synthetic-client-key\n";
    },
    say: (line) => err.push(line),
    start: (codex, args, childEnv) => {
      assert.equal(codex, expectedCodex);
      child = spawnSync(process.execPath, ["-e", probe, "--", ...args], { env: childEnv, encoding: "utf8", timeout: 30_000 });
      return child.status;
    },
  });
  assert.equal(err.join("") + (child?.stderr ?? ""), "");
  assert.equal(child?.stdout, `key=synthetic-client-key openai=none home=/elsewhere args=${codexArgs(["exec", "hi"]).join(" ")}\n`);
  assert.equal(status, 7, "Codex's own exit code");
});

test("codex-pool: without a stored client key it says so and starts nothing, and default startCodex forwards exit code and reports ENOENT as 127", { skip: notLinux }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "codex-pool-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const err = [];
  let started = false;
  const status = await codexPoolMain([], {
    home,
    env: { PATH: "", HOME: home },
    credStoreDir: null,
    runSecretTool: () => { throw Object.assign(new Error("no such item"), { status: 1 }); },
    say: (line) => err.push(line),
    start: () => { started = true; return 0; },
  });
  assert.equal(status, 1);
  assert.equal(started, false);
  assert.match(err.join(""), /^codex-pool: no client key \(no key is saved as "cliproxyapi-client"\); is the proxy running\? `systemctl --user status cliproxyapi`\n$/);
  // Default startCodex spawns a real process, forwards env and exit code, and maps ENOENT to 127.
  const spawnErr = [];
  const childCode = await startCodex(process.execPath, ["-e", `process.exit(process.env[${JSON.stringify(KEY_VARIABLE)}] === 'synthetic-client-key' ? 7 : 9)`], { [KEY_VARIABLE]: "synthetic-client-key" }, (line) => spawnErr.push(line));
  assert.equal(childCode, 7);
  assert.equal(spawnErr.join(""), "");
  const missingErr = [];
  const missingCode = await codexPoolMain([], {
    home,
    env: { PATH: "", HOME: home },
    credStoreDir: null,
    runSecretTool: () => "synthetic-client-key\n",
    say: (line) => missingErr.push(line),
  });
  assert.equal(missingCode, 127);
  assert.equal(missingErr.join(""), "codex-pool: could not start Codex (ENOENT)\n");
});

test("codex-pool: a sign-in is refused before the key is read", { skip: notLinux }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "codex-pool-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const err = [];
  const status = await codexPoolMain(["logout"], {
    home,
    env: { PATH: "", HOME: home },
    credStoreDir: null,
    runSecretTool: () => { throw new Error("key must not be read"); },
    say: (line) => err.push(line),
    start: () => { throw new Error("Codex must not start"); },
  });
  assert.equal(status, 2);
  assert.match(err.join(""), /^codex-pool: sign-ins belong to the plain `codex`/);
  const r = spawnSync(process.execPath, [SCRIPT, "logout"], { env: { PATH: "", HOME: home }, encoding: "utf8", timeout: 30_000 });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^codex-pool: sign-ins belong to the plain `codex`/);
});
