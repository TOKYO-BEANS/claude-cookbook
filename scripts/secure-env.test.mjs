// Unit and adversarial tests for plugins/cookbook/skills/cookbook/scripts/secure-env.mjs.
// Synthetic values only; zero host keyring calls and zero executable /tmp shims (noexec /tmp safe).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import {
  DEFAULT_STAND_IN,
  MAX_ENV_BYTES,
  checkWorkspace,
  ensureSecretStored,
  holdsMappedSecrets,
  isEnvCandidateName,
  isSafeTemplateName,
  loadConfig,
  main,
  migrateWorkspace,
  parseEnvStrict,
  parseMapArg,
  scrubEnvBuffer,
  secretToolStoreArgs,
  storeKeyLinux,
} from "../plugins/cookbook/skills/cookbook/scripts/secure-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, "..", "plugins", "cookbook", "skills", "cookbook", "scripts", "secure-env.mjs");

const SYNTH_SECRET_A = "synthetic-client-secret-alpha-9001";
const SYNTH_SECRET_B = "synthetic-service-token-beta-9002";

function makeTempDir(prefix = "secure-env-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

function withTempDir(fn) {
  const dir = makeTempDir();
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try { chmodSync(dir, 0o700); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    });
}

// In-memory fake GNOME Keyring wired directly through with-key.mjs readKey & secure-env storeKeyLinux deps.
function makeFakeKeyring(initial = {}) {
  const items = new Map(Object.entries(initial));
  const storeCalls = [];
  const deps = {
    platform: "linux",
    credStoreDir: null,
    env: { PATH: "/usr/bin" },
    sessionBus: { uid: 1000, stat: () => ({ isSocket: () => true, uid: 1000 }) },
    runSecretTool: (args) => {
      if (args[0] === "lookup" && args[1] === "service" && args[2] === "claude-keys" && args[3] === "name") {
        const keyName = args[4];
        if (items.has(keyName)) return `${items.get(keyName)}\n`;
        throw Object.assign(new Error("not found"), { status: 1 });
      }
      throw Object.assign(new Error("unexpected secret-tool args"), { status: 2 });
    },
    runSecretToolStore: (args, timeoutMs, opts) => {
      storeCalls.push({ args, timeoutMs, env: opts.env, input: opts.input });
      const nameIdx = args.indexOf("name");
      const keyName = nameIdx >= 0 ? args[nameIdx + 1] : null;
      items.set(keyName, opts.input);
      return "";
    },
  };
  return { items, storeCalls, deps };
}

test("filename classification catches standard and adversarial edge .env* / .dev.vars* names", () => {
  for (const name of [
    ".env",
    ".env.local",
    ".env.production",
    ".env.development",
    ".env.test",
    ".env.bak",
    ".env~",
    ".envrc",
    ".ENV",
    ".Env.Local",
    ".env ",
    " .env",
    "\t.env.local",
    ".env..local",
    ".env.example.local",
    ".env.example ",
    ".env.migrating",
    "..env.swp",
    "..env.local.secure-env.123.deadbeef.tmp",
    "..dev.vars.swp",
    ".dev.vars",
    ".dev.vars.local",
    ".DEV.VARS",
  ]) {
    assert.equal(isEnvCandidateName(name), true, `expected candidate: ${JSON.stringify(name)}`);
  }
  for (const safe of ["env.mjs", "secure-env.mjs", "README.md", ".gitignore", "package.json", "dotenv.json"]) {
    assert.equal(isEnvCandidateName(safe), false, `unexpected candidate: ${safe}`);
  }
  assert.equal(isSafeTemplateName(".env.example"), true);
  assert.equal(isSafeTemplateName(".env.sample"), true);
  assert.equal(isSafeTemplateName(".env.template"), true);
  for (const notTemplate of [".env.example.local", ".env.example ", ".ENV.EXAMPLE", ".env.sample.bak", ".env"]) {
    assert.equal(isSafeTemplateName(notTemplate), false, `must not be treated as safe template: ${JSON.stringify(notTemplate)}`);
  }
});

test("parseEnvStrict parses valid env syntax including multiline non-secrets, comments, export, and CRLF", () => {
  const raw = Buffer.concat([
    Buffer.from("# header \x97 non-utf8 comment byte\r\n", "latin1"),
    Buffer.from("APP_DOMAIN=example.test\r\n"),
    Buffer.from('APP_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\r\nAAAABBBB\r\n-----END PUBLIC KEY-----"\r\n'),
    Buffer.from(`  export API_SECRET = "${SYNTH_SECRET_A}" # inline note\r\n`),
    Buffer.from(`service-token=${SYNTH_SECRET_B}\r\n`),
  ]);
  const parsed = parseEnvStrict(raw, ".env");
  assert.equal(parsed.eol, "\r\n");
  assert.equal(parsed.map.APP_DOMAIN, "example.test");
  assert.equal(parsed.map.APP_PUBLIC_KEY, "-----BEGIN PUBLIC KEY-----\nAAAABBBB\n-----END PUBLIC KEY-----");
  assert.equal(parsed.map.API_SECRET, SYNTH_SECRET_A);
  assert.equal(parsed.map["service-token"], SYNTH_SECRET_B);
  assert.equal(parsed.entries.length, 4);
});

test("parseEnvStrict fails closed on parse errors, NUL, BOM, malformed lines, and parser differentials without leaking values", () => {
  const badCases = [
    ["NUL byte", `API_SECRET=${SYNTH_SECRET_A}\0\n`],
    ["UTF-8 BOM", `\uFEFFAPI_SECRET=${SYNTH_SECRET_A}\n`],
    ["bare CR", `A=1\rAPI_SECRET=${SYNTH_SECRET_A}\r`],
    ["missing equals", `A=1\n${SYNTH_SECRET_A}\n`],
    ["invalid variable name", `123BAD=${SYNTH_SECRET_A}\n`],
    ["unterminated double quote", `FOO="unclosed\nAPI_SECRET=${SYNTH_SECRET_A}\n`],
    ["unterminated single quote", `FOO='unclosed\nAPI_SECRET=${SYNTH_SECRET_A}\n`],
    ["unterminated backtick quote", `FOO=\`unclosed\nAPI_SECRET=${SYNTH_SECRET_A}\n`],
    ["trailing junk after quote / escaped-quote differential", `API_SECRET="${SYNTH_SECRET_A}\\"extra"\n`],
    ["escaped quote followed by # differential", `API_SECRET="${SYNTH_SECRET_A}\\" # hidden"\n`],
    ["unquoted leading # differential", `API_SECRET=#${SYNTH_SECRET_A}\n`],
    ["unquoted mid-value # differential", `API_SECRET=set-at-release#${SYNTH_SECRET_A}\n`],
    ["unquoted inline # comment differential", `API_SECRET=set-at-release # ${SYNTH_SECRET_A}\n`],
    ["adjacent # after double quote differential", `API_SECRET="set-at-release"#${SYNTH_SECRET_A}\n`],
    ["adjacent # after single quote differential", `API_SECRET='set-at-release'#${SYNTH_SECRET_A}\n`],
    ["invalid UTF-8 in assignment", Buffer.concat([Buffer.from("API_SECRET="), Buffer.from([0xff, 0xfe]), Buffer.from("\n")])],
  ];
  for (const [label, input] of badCases) {
    assert.throws(
      () => parseEnvStrict(input, ".env.local"),
      (e) => {
        assert.equal(e.name, "SecureEnvError", label);
        assert.ok(!e.message.includes(SYNTH_SECRET_A), `error leaked secret in case "${label}": ${e.message}`);
        return true;
      },
      `expected parse error for ${label}`
    );
    assert.equal(
      holdsMappedSecrets(input, [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }]),
      true,
      `holdsMappedSecrets must fail closed on ${label}`
    );
  }
});

test("scrubEnvBuffer replaces stand-in and commented secrets byte-preservingly and rejects duplicates/multiline secrets", () => {
  const secrets = [
    { variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN },
    { variable: "service-token", key: "app-service-token", standIn: null },
  ];
  const raw = Buffer.concat([
    Buffer.from("# keep \x97 comment byte\r\n", "latin1"),
    Buffer.from("APP_URL=https://example.test\r\n"),
    Buffer.from('PUBLIC_KEY="line1\r\nAPI_SECRET=inside-public-key\r\nline3"\r\n'),
    Buffer.from(`export API_SECRET="${SYNTH_SECRET_A}"\r\n`),
    Buffer.from(`service-token=${SYNTH_SECRET_B}\r\n`),
    Buffer.from("TAIL=ok\r\n"),
  ]);

  const scrubbed = scrubEnvBuffer(raw, secrets, ".env.local");
  assert.equal(scrubbed.changed, true);
  assert.deepEqual(
    scrubbed.found.map((f) => [f.variable, f.key, f.value]),
    [
      ["API_SECRET", "app-api-secret", SYNTH_SECRET_A],
      ["service-token", "app-service-token", SYNTH_SECRET_B],
    ]
  );
  assert.equal(scrubbed.buffer.includes(Buffer.from(SYNTH_SECRET_A)), false);
  assert.equal(scrubbed.buffer.includes(Buffer.from(SYNTH_SECRET_B)), false);
  // Non-UTF-8 byte in comment line survives untouched.
  assert.equal(scrubbed.buffer.includes(Buffer.from([0x97])), true);
  // CRLF line endings preserved.
  const lines = scrubbed.buffer.toString("latin1").split("\r\n");
  assert.equal(lines[0], "# keep \x97 comment byte");
  assert.equal(lines[1], "APP_URL=https://example.test");
  assert.equal(lines[5], `export API_SECRET='${DEFAULT_STAND_IN}'`);
  assert.equal(lines[6], "# service-token is stored in the OS key store (key app-service-token)");
  assert.equal(lines[7], "TAIL=ok");
  // Non-secret values (including multiline public key containing API_SECRET= text) unchanged.
  assert.equal(parseEnv(scrubbed.buffer.toString("utf8")).PUBLIC_KEY, "line1\nAPI_SECRET=inside-public-key\nline3");
  assert.equal(holdsMappedSecrets(scrubbed.buffer, secrets), false);

  // Second pass is idempotent.
  const again = scrubEnvBuffer(scrubbed.buffer, secrets, ".env.local");
  assert.equal(again.changed, false);
  assert.deepEqual(again.found, []);
  assert.ok(again.buffer.equals(scrubbed.buffer));

  // Duplicate secret definitions are refused (and detected as holding secrets).
  const dup = `API_SECRET=${SYNTH_SECRET_A}\nAPI_SECRET=${DEFAULT_STAND_IN}\n`;
  assert.equal(holdsMappedSecrets(dup, secrets), true);
  assert.throws(() => scrubEnvBuffer(dup, secrets), /defined 2 times/);

  // Multi-line secret is refused whole.
  const multi = `A=1\nservice-token="part1\npart2"\nB=2\n`;
  assert.equal(holdsMappedSecrets(multi, secrets), true);
  assert.throws(() => scrubEnvBuffer(multi, secrets), /multiple lines|line break/);
});

test("storeKeyLinux sends secret on stdin only, injects D-Bus, and never leaks secret in errors", () => {
  const calls = [];
  storeKeyLinux("app-api-secret", SYNTH_SECRET_A, {
    platform: "linux",
    env: { PATH: "/usr/bin" },
    sessionBus: { uid: 2001, stat: () => ({ isSocket: () => true, uid: 2001 }) },
    runSecretToolStore: (args, timeoutMs, opts) => {
      calls.push({ args, timeoutMs, opts });
      return "";
    },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, secretToolStoreArgs("app-api-secret"));
  assert.deepEqual(calls[0].args, ["store", "--label=key/app-api-secret", "service", "claude-keys", "name", "app-api-secret"]);
  assert.equal(calls[0].opts.input, SYNTH_SECRET_A);
  assert.equal(calls[0].opts.env.DBUS_SESSION_BUS_ADDRESS, "unix:path=/run/user/2001/bus");
  assert.ok(!calls[0].args.some((a) => a.includes(SYNTH_SECRET_A)), "secret must never be in argv");

  // Invalid inputs refused before calling secret-tool.
  let invoked = false;
  const never = () => { invoked = true; };
  assert.throws(() => storeKeyLinux("Bad_Name", SYNTH_SECRET_A, { platform: "linux", runSecretToolStore: never }), /lower-case/);
  assert.throws(() => storeKeyLinux("app-api-secret", "a\nb", { platform: "linux", runSecretToolStore: never }), /line break/);
  assert.throws(() => storeKeyLinux("app-api-secret", "   ", { platform: "linux", runSecretToolStore: never }), /non-empty/);
  assert.throws(() => storeKeyLinux("app-api-secret", SYNTH_SECRET_A, { platform: "darwin", runSecretToolStore: never }), /Linux only/);
  assert.equal(invoked, false);

  // secret-tool errors are sanitized and never leak secret values or tool stderr.
  for (const [errObj, want] of [
    [Object.assign(new Error(SYNTH_SECRET_A), { code: "ENOENT" }), /secret-tool is not installed/],
    [Object.assign(new Error(SYNTH_SECRET_A), { code: "ETIMEDOUT" }), /did not answer in 15 seconds/],
    [Object.assign(new Error(SYNTH_SECRET_A), { status: 1, stderr: `leak ${SYNTH_SECRET_A}` }), /could not store key "app-api-secret" \(exit 1\)/],
  ]) {
    assert.throws(
      () => storeKeyLinux("app-api-secret", SYNTH_SECRET_A, {
        platform: "linux",
        runSecretToolStore: () => { throw errObj; },
      }),
      (e) => want.test(e.message) && !e.message.includes(SYNTH_SECRET_A)
    );
  }
});

test("ensureSecretStored verifies read-back and refuses overwriting a different existing secret unless --overwrite", async () => {
  const { items, deps } = makeFakeKeyring({ "app-api-secret": "existing-different-synthetic-val" });
  const secret = { variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN, value: SYNTH_SECRET_A };

  // Default: refuses overwrite.
  await assert.rejects(
    ensureSecretStored(secret, { execute: true, overwrite: false }, deps),
    (e) => /already holds a different value/.test(e.message) && !e.message.includes(SYNTH_SECRET_A) && !e.message.includes("existing-different")
  );
  assert.equal(items.get("app-api-secret"), "existing-different-synthetic-val");

  // With overwrite: true -> updates and verifies read-back.
  const res = await ensureSecretStored(secret, { execute: true, overwrite: true }, deps);
  assert.equal(res.action, "overwritten");
  assert.equal(items.get("app-api-secret"), SYNTH_SECRET_A);

  // Lossy store fails read-back verification.
  const lossy = makeFakeKeyring();
  lossy.deps.runSecretToolStore = (args, _t, opts) => {
    const keyName = args[args.indexOf("name") + 1];
    lossy.items.set(keyName, opts.input.slice(0, -1));
  };
  await assert.rejects(
    ensureSecretStored(secret, { execute: true }, lossy.deps),
    /read-back did not match/
  );
});

test("--check passes on clean repo and safe templates, fails closed on any plaintext .env* / .dev.vars* or edge filename", async () => {
  await withTempDir(async (dir) => {
    writeFileSync(join(dir, "README.md"), "# clean\n");
    writeFileSync(join(dir, ".env.example"), "APP_URL=https://example.test\nAPI_SECRET=set-at-release\n");
    writeFileSync(join(dir, ".env.sample"), "APP_URL=https://example.test\n");
    writeFileSync(join(dir, ".env.template"), "APP_URL=\n");
    // .git and node_modules are ignored by default scan.
    mkdirSync(join(dir, ".git"), { recursive: true });
    writeFileSync(join(dir, ".git", ".env"), "IGNORED=1\n");

    const ok = checkWorkspace({ root: dir });
    assert.equal(ok.ok, true, JSON.stringify(ok.findings));
    assert.equal(ok.checked.length, 3);

    // Every plaintext / edge filename fails closed.
    const edgeNames = [
      ".env",
      ".env.local",
      ".env.production",
      ".env.bak",
      ".env~",
      ".envrc",
      ".ENV",
      ".Env.Local",
      ".env ",
      " .env",
      ".env.example.local",
      ".env.example ",
      ".dev.vars",
      "dist/server/.dev.vars",
      "nested/sub/.env.staging",
    ];
    for (const rel of edgeNames) {
      const target = join(dir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `API_SECRET=${SYNTH_SECRET_A}\n`);
      const res = checkWorkspace({ root: dir });
      assert.equal(res.ok, false, `must fail closed on ${JSON.stringify(rel)}`);
      assert.ok(res.findings.some((f) => f.path === rel), `expected finding for ${JSON.stringify(rel)}: ${JSON.stringify(res.findings)}`);
      assert.ok(!JSON.stringify(res).includes(SYNTH_SECRET_A), "check result must never contain secret value");
      rmSync(target);
    }
  });
});

test("--check fails closed on symlinks (regular, dangling, template, directory, parent dir) and env-named directories", async () => {
  await withTempDir(async (dir) => {
    const outside = makeTempDir("secure-env-outside-");
    try {
      const outsideFile = join(outside, "real-secrets.txt");
      writeFileSync(outsideFile, `API_SECRET=${SYNTH_SECRET_A}\n`);

      // 1. Symlink .env -> outside file
      symlinkSync(outsideFile, join(dir, ".env"));
      let res = checkWorkspace({ root: dir });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /symbolic link/);
      rmSync(join(dir, ".env"));

      // 2. Dangling symlink .env.local -> nonexistent target
      symlinkSync(join(outside, "does-not-exist"), join(dir, ".env.local"));
      res = checkWorkspace({ root: dir });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /symbolic link/);
      rmSync(join(dir, ".env.local"));

      // 3. Symlink .env.example -> outside file (template must NOT be a symlink)
      symlinkSync(outsideFile, join(dir, ".env.example"));
      res = checkWorkspace({ root: dir });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /symbolic link/);
      rmSync(join(dir, ".env.example"));

      // 4. Directory named .env
      mkdirSync(join(dir, ".env"));
      res = checkWorkspace({ root: dir });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /env-named directory/);
      rmSync(join(dir, ".env"), { recursive: true });

      // 5. Configured file behind a symlinked parent directory
      symlinkSync(outside, join(dir, "linked-dir"));
      writeFileSync(join(outside, ".env.local"), "APP_URL=https://example.test\n");
      res = checkWorkspace({
        root: dir,
        files: ["linked-dir/.env.local"],
        secrets: [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }],
      });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /symbolic link/);
      rmSync(join(dir, "linked-dir"));

      // 6. Symlinked config file is refused
      const realCfg = join(outside, "cfg.json");
      writeFileSync(realCfg, JSON.stringify({ files: [".env.local"], secrets: [] }));
      symlinkSync(realCfg, join(dir, "secure-env.json"));
      assert.throws(() => loadConfig("secure-env.json", dir), /symbolic link/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("--check fails closed on FIFO (without hanging), oversized env file, parse errors, and unreadable paths", { skip: process.platform !== "linux" && "needs Linux" }, async () => {
  await withTempDir(async (dir) => {
    const secrets = [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }];

    // 1. FIFO at configured .env.local must fail immediately without blocking.
    const fifoPath = join(dir, ".env.local");
    const mk = spawnSync("mkfifo", ["-m", "600", fifoPath], { encoding: "utf8" });
    assert.equal(mk.status, 0, mk.stderr);
    let res = checkWorkspace({ root: dir, files: [".env.local"], secrets });
    assert.equal(res.ok, false);
    assert.match(res.findings[0].reason, /regular file/);
    rmSync(fifoPath);

    // 2. Oversized configured .env.local (> MAX_ENV_BYTES).
    writeFileSync(fifoPath, `APP_PAD=${"a".repeat(MAX_ENV_BYTES + 16)}\n`);
    res = checkWorkspace({ root: dir, files: [".env.local"], secrets });
    assert.equal(res.ok, false);
    assert.match(res.findings[0].reason, /exceeds maximum size/);

    // 3. Parse error in configured .env.local (unterminated quote).
    writeFileSync(fifoPath, `FOO="unclosed\nAPI_SECRET=${SYNTH_SECRET_A}\n`);
    res = checkWorkspace({ root: dir, files: [".env.local"], secrets });
    assert.equal(res.ok, false);
    assert.match(res.findings[0].reason, /unterminated quoted value/);
    assert.ok(!JSON.stringify(res).includes(SYNTH_SECRET_A));

    // 4. Duplicate key hiding real secret before stand-in.
    writeFileSync(fifoPath, `API_SECRET=${SYNTH_SECRET_A}\nAPI_SECRET=${DEFAULT_STAND_IN}\n`);
    res = checkWorkspace({ root: dir, files: [".env.local"], secrets });
    assert.equal(res.ok, false);
    assert.match(res.findings[0].reason, /holds plaintext secret\(s\): API_SECRET/);
    assert.ok(!JSON.stringify(res).includes(SYNTH_SECRET_A));

    // 5. Template with parse error fails closed; --strict-templates catches real secret-named values.
    rmSync(fifoPath);
    writeFileSync(join(dir, ".env.example"), 'BROKEN="unterminated\n');
    res = checkWorkspace({ root: dir });
    assert.equal(res.ok, false);
    assert.match(res.findings[0].reason, /unterminated quoted value/);

    writeFileSync(join(dir, ".env.example"), `PUBLIC_KEY=-----BEGIN PUBLIC KEY-----\nAPI_SECRET=${SYNTH_SECRET_A}\n`);
    assert.equal(checkWorkspace({ root: dir, strictTemplates: false }).ok, true);
    const strictRes = checkWorkspace({ root: dir, strictTemplates: true });
    assert.equal(strictRes.ok, false);
    assert.match(strictRes.findings[0].reason, /non-placeholder value for secret-named key\(s\): API_SECRET/);
    assert.ok(!JSON.stringify(strictRes).includes(SYNTH_SECRET_A));
    rmSync(join(dir, ".env.example"));

    // 6. Unreadable file and directory fail closed (non-root only).
    if (process.getuid?.() !== 0) {
      writeFileSync(fifoPath, "APP_URL=https://example.test\n", { mode: 0o600 });
      chmodSync(fifoPath, 0o000);
      res = checkWorkspace({ root: dir, files: [".env.local"], secrets });
      chmodSync(fifoPath, 0o600);
      rmSync(fifoPath);
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /EACCES/);

      const lockedDir = join(dir, "locked");
      mkdirSync(lockedDir);
      chmodSync(lockedDir, 0o000);
      res = checkWorkspace({ root: dir });
      chmodSync(lockedDir, 0o700);
      rmSync(lockedDir, { recursive: true });
      assert.equal(res.ok, false);
      assert.match(res.findings[0].reason, /EACCES/);
    }
  });
});

test("migrateWorkspace dry-run, --execute, derivedFiles, requireFiles, deleteCaches, idempotency, and post-migration --check", async () => {
  await withTempDir(async (dir) => {
    const envContent = [
      "# project settings",
      "APP_HOST=example.test",
      `API_SECRET=${SYNTH_SECRET_A}`,
      `service-token=${SYNTH_SECRET_B}`,
      "",
    ].join("\n");
    writeFileSync(join(dir, ".env.local"), envContent, { mode: 0o644 });
    mkdirSync(join(dir, "dist", "server"), { recursive: true });
    writeFileSync(join(dir, "dist", "server", ".dev.vars"), envContent);
    writeFileSync(join(dir, ".token_cache.json"), '{"token":"synthetic-cached"}');
    writeFileSync(join(dir, "client.mjs"), 'import { readKey } from "./with-key.mjs";\n');

    const secrets = [
      { variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN },
      { variable: "service-token", key: "app-service-token", standIn: null },
    ];
    const baseOpts = {
      root: dir,
      files: [".env.local"],
      derivedFiles: ["dist/server/.dev.vars"],
      deleteCaches: [".token_cache.json"],
      requireFiles: [{ path: "client.mjs", contains: "with-key.mjs" }],
      secrets,
    };

    // Before migration, --check fails closed.
    assert.equal(checkWorkspace(baseOpts).ok, false);

    // 1. Dry-run touches neither keyring nor files.
    const { items, storeCalls, deps } = makeFakeKeyring();
    const dry = await migrateWorkspace({ ...baseOpts, execute: false }, deps);
    assert.equal(dry.ok, true);
    assert.equal(items.size, 0);
    assert.equal(storeCalls.length, 0);
    assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), envContent);
    assert.equal(existsSync(join(dir, ".token_cache.json")), true);
    assert.ok(!JSON.stringify(dry).includes(SYNTH_SECRET_A));
    assert.ok(!JSON.stringify(dry).includes(SYNTH_SECRET_B));

    // 2. --keep-plaintext copies to keyring only, leaves files intact.
    const keep = await migrateWorkspace({ ...baseOpts, execute: true, keepPlaintext: true }, deps);
    assert.equal(keep.ok, true);
    assert.equal(items.get("app-api-secret"), SYNTH_SECRET_A);
    assert.equal(items.get("app-service-token"), SYNTH_SECRET_B);
    assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), envContent);
    assert.equal(existsSync(join(dir, ".token_cache.json")), true);

    // 3. Readiness gate stops before scrubbing when required reference is missing.
    writeFileSync(join(dir, "client.mjs"), "console.log('still reads env');\n");
    await assert.rejects(
      migrateWorkspace({ ...baseOpts, execute: true }, deps),
      /readiness check failed/
    );
    assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), envContent);
    assert.equal(existsSync(join(dir, ".token_cache.json")), true);
    writeFileSync(join(dir, "client.mjs"), 'import { readKey } from "./with-key.mjs";\n');

    // 4. Derived file with a DIFFERENT value than store stops BEFORE touching primary OR derived file.
    writeFileSync(join(dir, "dist", "server", ".dev.vars"), "API_SECRET=different-build-copy-secret\n");
    await assert.rejects(
      migrateWorkspace({ ...baseOpts, execute: true }, deps),
      /differs from the key store/
    );
    assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), envContent, "primary file must remain untouched when derived validation fails");
    assert.equal(readFileSync(join(dir, "dist", "server", ".dev.vars"), "utf8"), "API_SECRET=different-build-copy-secret\n");
    writeFileSync(join(dir, "dist", "server", ".dev.vars"), envContent);

    // 5. Full --execute migrates, atomically scrubs with mode 0600, cleans derived file and cache, leaves zero temp files.
    const run = await migrateWorkspace({ ...baseOpts, execute: true }, deps);
    assert.equal(run.ok, true);
    assert.equal(existsSync(join(dir, ".token_cache.json")), false);
    const cleanedPrimary = readFileSync(join(dir, ".env.local"), "utf8");
    const cleanedDerived = readFileSync(join(dir, "dist", "server", ".dev.vars"), "utf8");
    assert.ok(!cleanedPrimary.includes(SYNTH_SECRET_A));
    assert.ok(!cleanedPrimary.includes(SYNTH_SECRET_B));
    assert.ok(!cleanedDerived.includes(SYNTH_SECRET_A));
    assert.ok(!cleanedDerived.includes(SYNTH_SECRET_B));
    assert.equal(parseEnv(cleanedPrimary).API_SECRET, DEFAULT_STAND_IN);
    assert.equal(parseEnv(cleanedPrimary).APP_HOST, "example.test");
    if (process.platform === "linux") {
      assert.equal(lstatSync(join(dir, ".env.local")).mode & 0o777, 0o600, "scrubbed env file must be mode 0600");
    }
    assert.ok(!readdirSync(dir).some((n) => n.includes(".secure-env.")), "no temp files left behind");

    // 6. After migration, --check passes!
    const afterCheck = checkWorkspace(baseOpts);
    assert.equal(afterCheck.ok, true, JSON.stringify(afterCheck.findings));

    // 7. Second --execute run is idempotent.
    const second = await migrateWorkspace({ ...baseOpts, execute: true }, deps);
    assert.equal(second.ok, true);
    assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), cleanedPrimary);
  });
});

test("migrateWorkspace refuses conflicting secret values across multiple primary files even in dry-run", async () => {
  await withTempDir(async (dir) => {
    writeFileSync(join(dir, ".env.a"), `API_SECRET=${SYNTH_SECRET_A}\n`);
    writeFileSync(join(dir, ".env.b"), `API_SECRET=${SYNTH_SECRET_B}\n`);
    const { deps } = makeFakeKeyring();
    await assert.rejects(
      migrateWorkspace({
        root: dir,
        files: [".env.a", ".env.b"],
        secrets: [{ variable: "API_SECRET", key: "app-api-secret" }],
        execute: false,
      }, deps),
      (e) => /conflicting values/.test(e.message) && !e.message.includes(SYNTH_SECRET_A) && !e.message.includes(SYNTH_SECRET_B)
    );
  });
});

test("CLI main and real subprocess exit codes, config loading, usage errors, and zero secret leaks", async () => {
  await withTempDir(async (dir) => {
    // parseMapArg validation
    assert.deepEqual(parseMapArg("API_SECRET=app-secret:set-at-release"), {
      variable: "API_SECRET",
      key: "app-secret",
      standIn: "set-at-release",
    });
    assert.deepEqual(parseMapArg("TOKEN=app-token"), {
      variable: "TOKEN",
      key: "app-token",
      standIn: null,
    });
    assert.throws(() => parseMapArg("NO_EQUALS"), /expected VAR=key-name/);
    assert.throws(() => parseMapArg("API_SECRET=app-secret:"), /empty stand-in/);

    // Missing mode / conflicting modes / --no-scan without files -> exit 2
    const capture = async (argv, extraDeps = {}) => {
      const stdout = [];
      const stderr = [];
      const code = await main(argv, {
        out: (s) => stdout.push(s),
        err: (s) => stderr.push(s),
        ...extraDeps,
      });
      return { code, stdout: stdout.join(""), stderr: stderr.join("") };
    };

    assert.equal((await capture([])).code, 2);
    assert.equal((await capture(["--check", "--migrate"])).code, 2);
    assert.equal((await capture(["--check", "--execute"])).code, 2);
    assert.equal((await capture(["--check", "--no-scan", "--root", dir])).code, 2);
    assert.equal((await capture(["--migrate", "--no-scan", "--root", dir])).code, 2);
    assert.equal((await capture(["--migrate", "--strict-templates", "--root", dir])).code, 2);
    assert.equal((await capture(["--help"])).code, 0);

    // Config-driven --migrate --execute + --check --json
    writeFileSync(join(dir, ".env.local"), `APP_MODE=prod\nAPI_SECRET=${SYNTH_SECRET_A}\n`);
    writeFileSync(
      join(dir, "secure-env.config.json"),
      JSON.stringify({
        files: [".env.local"],
        secrets: [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }],
      })
    );
    const { deps } = makeFakeKeyring();

    const preCheck = await capture(["--check", "--root", dir, "--config", "secure-env.config.json", "--json"]);
    assert.equal(preCheck.code, 1);
    assert.ok(!preCheck.stdout.includes(SYNTH_SECRET_A));
    assert.ok(!preCheck.stderr.includes(SYNTH_SECRET_A));

    const migrated = await capture(
      ["--migrate", "--execute", "--root", dir, "--config", "secure-env.config.json", "--json"],
      deps
    );
    assert.equal(migrated.code, 0, migrated.stderr);
    assert.ok(!migrated.stdout.includes(SYNTH_SECRET_A));
    assert.ok(!migrated.stderr.includes(SYNTH_SECRET_A));

    // Real subprocess check (noexec /tmp safe: executes node directly on repo script).
    const procOk = spawnSync(
      process.execPath,
      [scriptPath, "--check", "--root", dir, "--config", "secure-env.config.json"],
      { encoding: "utf8", timeout: 15000 }
    );
    assert.equal(procOk.status, 0, procOk.stderr);
    assert.match(procOk.stdout, /secure-env: OK/);

    // Drop a stray plaintext .env next to configured .env.local -> subprocess fails closed (exit 1).
    writeFileSync(join(dir, ".env.backup"), `STRAY=${SYNTH_SECRET_B}\n`);
    const procFail = spawnSync(
      process.execPath,
      [scriptPath, "--check", "--root", dir, "--config", "secure-env.config.json"],
      { encoding: "utf8", timeout: 15000 }
    );
    assert.equal(procFail.status, 1);
    assert.match(procFail.stderr, /\.env\.backup: plaintext env file is not allowed/);
    assert.ok(!procFail.stdout.includes(SYNTH_SECRET_B));
    assert.ok(!procFail.stderr.includes(SYNTH_SECRET_B));
  });
});

test("adversarial config, path traversal, symlinked cache deletion, and locked-keyring fail-closed behavior", async () => {
  await withTempDir(async (dir) => {
    const outside = makeTempDir("secure-env-escape-");
    try {
      // 1. Path traversal in --file, --derived-file, and --delete-cache is refused.
      writeFileSync(join(outside, ".env"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      for (const badPath of ["../.env", "/etc/passwd", "sub/../../.env", "./.env", " .env"]) {
        const res = checkWorkspace({
          root: dir,
          files: [badPath],
          secrets: [{ variable: "API_SECRET", key: "app-api-secret" }],
        });
        assert.equal(res.ok, false, `expected failure for bad path ${JSON.stringify(badPath)}`);
      }

      // 2. Invalid config fields and env-named ignoreDirs are rejected.
      const cfgPath = join(dir, "bad.json");
      for (const badCfg of [
        { unknownKey: true },
        { ignoreDirs: [".env"] },
        { ignoreDirs: [".."] },
        { ignoreDirs: ["a/b"] },
        { secrets: [{ variable: "API_SECRET", key: "BAD_KEY" }] },
        { secrets: [{ variable: "API_SECRET", key: "app-secret", standIn: "line1\nline2" }] },
      ]) {
        writeFileSync(cfgPath, JSON.stringify(badCfg));
        assert.throws(() => loadConfig("bad.json", dir), /SecureEnvError|unknown|plain non-env|lower-case|standIn/);
      }
      rmSync(cfgPath);

      // 3. Symlinked deleteCache target is refused before unlinking.
      const target = join(outside, "keep-me.json");
      writeFileSync(target, '{"keep":true}');
      symlinkSync(target, join(dir, ".token_cache.json"));
      writeFileSync(join(dir, ".env.local"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      const { items, storeCalls, deps } = makeFakeKeyring({ "app-api-secret": SYNTH_SECRET_A });
      await assert.rejects(
        migrateWorkspace({
          root: dir,
          files: [".env.local"],
          deleteCaches: [".token_cache.json"],
          secrets: [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }],
          execute: true,
        }, deps),
        /symbolic link/
      );
      assert.equal(existsSync(target), true, "external symlink target must never be deleted");
      assert.equal(storeCalls.length, 0, "already-stored identical key must not call secret-tool store");
      assert.equal(items.get("app-api-secret"), SYNTH_SECRET_A);
      rmSync(join(dir, ".token_cache.json"));

      // 4. Locked / unreachable keyring aborts before modifying .env.local.
      const raw = `API_SECRET=${SYNTH_SECRET_A}\n`;
      writeFileSync(join(dir, ".env.local"), raw);
      const lockedDeps = {
        platform: "linux",
        credStoreDir: null,
        env: { PATH: "/usr/bin" },
        sessionBus: { uid: 1000, stat: () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); } },
        runSecretTool: () => {
          throw Object.assign(new Error(`leak ${SYNTH_SECRET_A}`), { status: 1, stderr: "Cannot autolaunch D-Bus" });
        },
      };
      await assert.rejects(
        migrateWorkspace({
          root: dir,
          files: [".env.local"],
          secrets: [{ variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN }],
          execute: true,
        }, lockedDeps),
        (e) => /could not be reached/.test(e.message) && !e.message.includes(SYNTH_SECRET_A)
      );
      assert.equal(readFileSync(join(dir, ".env.local"), "utf8"), raw, "file must stay untouched when keyring fails");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("review regressions: deleteCaches in --check, symlinked --root, duplicate stand-ins, TOCTOU, systemd-creds guard, and strict-template stand-in", async () => {
  await withTempDir(async (dir) => {
    const secrets = [{ variable: "API_SECRET", key: "app-api-secret", standIn: "custom-release-token" }];

    // 1. deleteCaches still on disk fails --check.
    writeFileSync(join(dir, ".env.local"), "API_SECRET='custom-release-token'\n");
    writeFileSync(join(dir, ".token_cache.json"), '{"token":"synthetic"}');
    const cacheCheck = checkWorkspace({
      root: dir,
      files: [".env.local"],
      deleteCaches: [".token_cache.json"],
      secrets,
    });
    assert.equal(cacheCheck.ok, false);
    assert.match(cacheCheck.findings[0].reason, /plaintext cache file must be removed/);
    rmSync(join(dir, ".token_cache.json"));

    // 2. Duplicate secret keys fail --check even when both are stand-ins or empty.
    writeFileSync(join(dir, ".env.local"), "API_SECRET='custom-release-token'\nAPI_SECRET='custom-release-token'\n");
    const dupCheck = checkWorkspace({ root: dir, files: [".env.local"], secrets });
    assert.equal(dupCheck.ok, false);
    assert.match(dupCheck.findings[0].reason, /duplicate definition/);
    rmSync(join(dir, ".env.local"));

    // 3. --strict-templates allows configured custom standIn and PUBLIC_KEY, but rejects PUBLIC_SECRET.
    writeFileSync(join(dir, ".env.example"), "API_SECRET='custom-release-token'\nAPP_PUBLIC_KEY=-----BEGIN PUBLIC KEY-----\n");
    assert.equal(checkWorkspace({ root: dir, secrets, strictTemplates: true }).ok, true);
    writeFileSync(join(dir, ".env.example"), `PUBLIC_SECRET=${SYNTH_SECRET_A}\n`);
    const pubSec = checkWorkspace({ root: dir, secrets, strictTemplates: true });
    assert.equal(pubSec.ok, false);
    assert.match(pubSec.findings[0].reason, /PUBLIC_SECRET/);
    rmSync(join(dir, ".env.example"));

    // 4. Symlinked --root is refused by checkWorkspace, migrateWorkspace, and relative loadConfig.
    const outside = makeTempDir("secure-env-symlink-root-");
    try {
      const linkRoot = join(outside, "root-link");
      symlinkSync(dir, linkRoot);
      writeFileSync(join(dir, ".env.local"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      writeFileSync(join(dir, "cfg.json"), JSON.stringify({ files: [".env.local"], secrets }));
      assert.throws(() => checkWorkspace({ root: linkRoot }), /real directory \(not a symlink\)/);
      assert.throws(() => loadConfig("cfg.json", linkRoot), /real directory \(not a symlink\)/);
      const { deps } = makeFakeKeyring();
      await assert.rejects(
        migrateWorkspace({ root: linkRoot, files: [".env.local"], secrets, execute: true }, deps),
        /real directory \(not a symlink\)/
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }

    // 5. systemd-creds managed key with different value refuses overwrite before touching GNOME Keyring.
    let wroteKeyring = false;
    await assert.rejects(
      ensureSecretStored(
        { variable: "API_SECRET", key: "app-api-secret", standIn: DEFAULT_STAND_IN, value: SYNTH_SECRET_A },
        { execute: true, overwrite: true },
        {
          readKey: async () => ({ key: "other-systemd-cred-value", route: "systemd-creds" }),
          runSecretToolStore: () => { wroteKeyring = true; return ""; },
        }
      ),
      /managed by systemd-creds credstore/
    );
    assert.equal(wroteKeyring, false);

    // 6. Concurrent edit between Phase 1 read and Phase 4 write (TOCTOU) aborts atomic overwrite.
    writeFileSync(join(dir, ".env.local"), `APP_MODE=dev\nAPI_SECRET=${SYNTH_SECRET_A}\n`);
    const toctouDeps = {
      platform: "linux",
      credStoreDir: null,
      readKey: async () => {
        // Mutate .env.local while keyring read is in flight.
        writeFileSync(join(dir, ".env.local"), `APP_MODE=prod-updated\nAPI_SECRET=${SYNTH_SECRET_A}\n`);
        return { key: SYNTH_SECRET_A, route: "secret-tool" };
      },
    };
    await assert.rejects(
      migrateWorkspace({ root: dir, files: [".env.local"], secrets, execute: true }, toctouDeps),
      /target file changed since read/
    );
    assert.match(readFileSync(join(dir, ".env.local"), "utf8"), /APP_MODE=prod-updated/);

    // 7. Prototype keys like constructor / toString do not collide in parseEnvStrict / scrubEnvBuffer.
    const protoEnv = `constructor=value1\ntoString=value2\nAPI_SECRET=${SYNTH_SECRET_A}\n`;
    const scrubbed = scrubEnvBuffer(protoEnv, secrets, ".env.local");
    assert.equal(scrubbed.changed, true);
    assert.equal(parseEnv(scrubbed.buffer.toString("utf8")).constructor, "value1");
    assert.equal(parseEnv(scrubbed.buffer.toString("utf8")).toString, "value2");

    // 8. Secret copied inside another variable (e.g. connection URL) fails closed during scrub without leaking value.
    const copiedEnv = `DATABASE_URL=https://user:${SYNTH_SECRET_A}@example.test/db\nAPI_SECRET=${SYNTH_SECRET_A}\n`;
    assert.throws(
      () => scrubEnvBuffer(copiedEnv, secrets, ".env.local"),
      (e) => /still appears elsewhere in the file/.test(e.message) && !e.message.includes(SYNTH_SECRET_A)
    );

    // 9. Missing intermediate parent directories for derivedFiles / deleteCaches pass --check and --migrate cleanly.
    const cleanDir = makeTempDir("secure-env-missing-parent-");
    try {
      writeFileSync(join(cleanDir, ".env.local"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      const { deps: cleanDeps } = makeFakeKeyring();
      const migRes = await migrateWorkspace({
        root: cleanDir,
        files: [".env.local"],
        derivedFiles: ["dist/server/.dev.vars"],
        deleteCaches: [".cache/token.json"],
        secrets,
        execute: true,
      }, cleanDeps);
      assert.equal(migRes.ok, true);
      const chkRes = checkWorkspace({
        root: cleanDir,
        files: [".env.local"],
        derivedFiles: ["dist/server/.dev.vars"],
        deleteCaches: [".cache/token.json"],
        secrets,
      });
      assert.equal(chkRes.ok, true, JSON.stringify(chkRes.findings));

      // 10. Normalized path deduplication & overlap rejection in migrateWorkspace.
      writeFileSync(join(cleanDir, ".env.local"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      mkdirSync(join(cleanDir, "sub"), { recursive: true });
      writeFileSync(join(cleanDir, "sub", ".env.sub"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      const dupPathRes = await migrateWorkspace({
        root: cleanDir,
        files: ["sub/.env.sub", "sub//.env.sub"],
        secrets,
        execute: true,
      }, cleanDeps);
      assert.equal(dupPathRes.ok, true);
      await assert.rejects(
        migrateWorkspace({
          root: cleanDir,
          files: [".env.local"],
          derivedFiles: [".env.local"],
          secrets,
          execute: false,
        }, cleanDeps),
        /both files and derivedFiles/
      );

      // 11. Conflicting secret mappings rejected by exported module functions directly.
      const conflicting = [
        { variable: "API_SECRET", key: "app-key-one" },
        { variable: "API_SECRET", key: "app-key-two" },
      ];
      assert.throws(() => scrubEnvBuffer(`API_SECRET=${SYNTH_SECRET_A}\n`, conflicting), /conflicting mappings/);
      assert.throws(() => checkWorkspace({ root: cleanDir, files: [".env.local"], secrets: conflicting }), /conflicting mappings/);

      // 12. Preflight stops BEFORE writing any keyring item on readiness failure or later secret conflict,
      // and string / object-without-contains requireFiles work for direct module callers.
      writeFileSync(join(cleanDir, ".env.local"), `API_SECRET=${SYNTH_SECRET_A}\nSECOND_SECRET=${SYNTH_SECRET_B}\n`);
      const multiSecrets = [
        { variable: "API_SECRET", key: "app-first-secret", standIn: DEFAULT_STAND_IN },
        { variable: "SECOND_SECRET", key: "app-second-secret" },
      ];
      const preflightStore = makeFakeKeyring({ "app-second-secret": "existing-different-second" });
      await assert.rejects(
        migrateWorkspace({
          root: cleanDir,
          files: [".env.local"],
          secrets: multiSecrets,
          execute: true,
        }, preflightStore.deps),
        /already holds a different value/
      );
      assert.equal(preflightStore.storeCalls.length, 0, "earlier secret must not be written when a later secret conflicts");
      assert.equal(preflightStore.items.has("app-first-secret"), false);

      const readinessStore = makeFakeKeyring();
      await assert.rejects(
        migrateWorkspace({
          root: cleanDir,
          files: [".env.local"],
          requireFiles: ["missing-client.mjs"],
          secrets: multiSecrets,
          execute: true,
        }, readinessStore.deps),
        /readiness check failed/
      );
      assert.equal(readinessStore.storeCalls.length, 0, "keyring must stay untouched when readiness check fails");

      writeFileSync(join(cleanDir, "ready-client.mjs"), "// ready\n");
      const strReqRes = await migrateWorkspace({
        root: cleanDir,
        files: [".env.local"],
        requireFiles: ["ready-client.mjs", { path: "ready-client.mjs" }],
        secrets: multiSecrets,
        execute: true,
      }, readinessStore.deps);
      assert.equal(strReqRes.ok, true);

      // 13. --overwrite with stale derivedFile (holding V_OLD while primary holds V_NEW) aborts
      // in Phase 2 BEFORE overwriting keyring or modifying disk.
      writeFileSync(join(cleanDir, ".env.local"), `API_SECRET=${SYNTH_SECRET_B}\n`);
      mkdirSync(join(cleanDir, "dist", "server"), { recursive: true });
      writeFileSync(join(cleanDir, "dist", "server", ".dev.vars"), `API_SECRET=${SYNTH_SECRET_A}\n`);
      const overwriteStore = makeFakeKeyring({ "app-first-secret": SYNTH_SECRET_A });
      await assert.rejects(
        migrateWorkspace({
          root: cleanDir,
          files: [".env.local"],
          derivedFiles: ["dist/server/.dev.vars"],
          secrets: [{ variable: "API_SECRET", key: "app-first-secret", standIn: DEFAULT_STAND_IN }],
          overwrite: true,
          execute: true,
        }, overwriteStore.deps),
        /differs from the key store/
      );
      assert.equal(overwriteStore.storeCalls.length, 0, "keyring must not be overwritten when derivedFile diverges");
      assert.equal(overwriteStore.items.get("app-first-secret"), SYNTH_SECRET_A);
    } finally {
      rmSync(cleanDir, { recursive: true, force: true });
    }
  });
});
