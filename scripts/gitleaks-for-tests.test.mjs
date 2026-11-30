// gitleaks-for-tests.mjs: the real Gitleaks for the suite's upload-scan tests
// (scripts/sandbox-run.test.mjs). A Depot sandbox has none, so those tests skipped where the
// suite runs before a push. Every test here is offline: the download and the unpacking are
// stand-ins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { GITLEAKS, gitleaksForTests } from "./gitleaks-for-tests.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
// A run with no Gitleaks on PATH, and a record of what it fetched and unpacked.
function machine(over = {}) {
  const calls = { download: [], unpack: [] };
  const bytes = Buffer.from("a stand-in tarball");
  const pin = { version: "9.9.9", assets: { "linux-x64": { name: "gitleaks_9.9.9_linux_x64.tar.gz", sha256: sha256(bytes) } } };
  const opts = {
    env: { PATH: "/usr/bin" },
    platform: "linux",
    arch: "x64",
    pin,
    onPath: () => false,
    download: async (url) => (calls.download.push(url), bytes),
    unpack: (got, name, version) => (calls.unpack.push({ got, name, version }), "/tmp/unpacked"),
    ...over,
  };
  return { calls, opts, bytes };
}

test("the pin is one release: a version, and a SHA-256 for each Linux asset", () => {
  assert.match(GITLEAKS.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(GITLEAKS.assets).sort(), ["linux-arm64", "linux-x64"]);
  for (const [key, a] of Object.entries(GITLEAKS.assets)) {
    assert.equal(a.name, `gitleaks_${GITLEAKS.version}_${key.replace("-", "_")}.tar.gz`);
    assert.match(a.sha256, /^[0-9a-f]{64}$/, key);
  }
});

test("Gitleaks on PATH is used as it is: nothing is fetched", async () => {
  const m = machine({ onPath: () => true });
  assert.deepEqual(await gitleaksForTests(m.opts), { run: true, dir: null });
  assert.deepEqual(m.calls, { download: [], unpack: [] });
  assert.equal(m.opts.env.PATH, "/usr/bin");
});

test("in CI nothing is fetched and the tests skip with the reason: Gitleaks is never part of CI", async () => {
  const m = machine({ env: { PATH: "/usr/bin", CI: "true" } });
  const r = await gitleaksForTests(m.opts);
  assert.equal(r.run, false);
  assert.match(r.reason, /never part of CI/);
  assert.deepEqual(m.calls, { download: [], unpack: [] });
});

test("a platform with no pinned asset skips with its name", async () => {
  const m = machine({ platform: "win32" });
  const r = await gitleaksForTests(m.opts);
  assert.equal(r.run, false);
  assert.match(r.reason, /win32-x64/);
  assert.deepEqual(m.calls, { download: [], unpack: [] });
});

test("without Gitleaks the pinned release is fetched, checked and put first on PATH", async () => {
  const m = machine();
  assert.deepEqual(await gitleaksForTests(m.opts), { run: true, dir: "/tmp/unpacked" });
  assert.deepEqual(m.calls.download, ["https://github.com/gitleaks/gitleaks/releases/download/v9.9.9/gitleaks_9.9.9_linux_x64.tar.gz"]);
  assert.deepEqual(m.calls.unpack, [{ got: m.bytes, name: "gitleaks_9.9.9_linux_x64.tar.gz", version: "9.9.9" }]);
  assert.equal(m.opts.env.PATH, "/tmp/unpacked:/usr/bin");
});

test("bytes that do not match the pinned SHA-256 are never unpacked: the run fails, it does not skip", async () => {
  const m = machine({ download: async () => Buffer.from("something else") });
  await assert.rejects(gitleaksForTests(m.opts), /SHA-256.*gitleaks_9\.9\.9_linux_x64\.tar\.gz/);
  assert.deepEqual(m.calls.unpack, []);
  assert.equal(m.opts.env.PATH, "/usr/bin");
});

test("a failed download fails the run: no silent skip", async () => {
  const m = machine({ download: async () => { throw new Error("HTTP 503"); } });
  await assert.rejects(gitleaksForTests(m.opts), /HTTP 503/);
  assert.equal(m.opts.env.PATH, "/usr/bin");
});
