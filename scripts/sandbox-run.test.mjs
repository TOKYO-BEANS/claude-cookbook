// sandbox-run.mjs: the one route to a cloud sandbox (a Depot sandbox) for a job
// (skills/cookbook/scripts). The limits are numbers in the script, not a model's judgement,
// an upload holds only committed files that passed a secret scan, and every sandbox is stopped.
// boat-run.mjs is its old name and must go on working.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gitleaksForTests } from "./gitleaks-for-tests.mjs";
import { AS_CHECKOUT, CALL_SECONDS, CLAUDE_KEY, CLAUDE_VAR, MASK, masker, LIFETIME_MARGIN_MINUTES, NAME_LOOKUPS, SIGNALS, SPINE_VET_CONTAINER_USER, SPINE_VET_IMAGE, SPINE_VET_KILL_GRACE_MS, SPINE_VET_MARGIN_SECONDS, SPINE_VET_MAX_TIMEOUT, SPINE_VET_PROBE_SCRIPT, heldCost, vetFolder, DATA_SHAPED, INTERRUPTED, LIMITS, NOT_STARTED, RATE_USD, SIZES, TIMED_OUT, WORK, billed, buildSanitizedSpineEnv, buildSpineVetArgs, client, commandArgs, dataFiles, detectSpineShadowVettingConfig, envelope, frames, gate, listEntry, main, monthOf, normalKey, notStopped, onList, pack, parseArgs, parseVetProbeCommand, repoKey, resolveSpineVetScript, scan, spentIn, stage, takeSlot, unnamed, validateSpineVetReport, valueHash } from "../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs";

const args = (...a) => parseArgs(a);
// What the gate reads: nothing running, nothing under way, nothing spent this month.
const seen = (over = {}) => ({ running: 0, waiting: 0, reserved: 0, spent: 0, ...over });

test("arguments: a timeout and a command are required; default (4 vCPU) is the default size", async () => {
  assert.deepEqual(args("--timeout", "300", "--", "npm", "test"), { mode: "run", type: "default", timeout: 300, push: null, vet: null, claude: false, command: ["npm", "test"] });
  assert.equal(args("--type", "large", "--timeout", "60", "--push", ".", "--", "make").type, "large");
  assert.match(args("--", "npm", "test").error, /--timeout/);
  assert.match(args("--timeout", "300").error, /command/);
  assert.match(args("--timeout", "300", "--").error, /command/);
  assert.deepEqual(SIZES, { small: { vcpus: 2, memoryMb: 4096 }, default: { vcpus: 4, memoryMb: 8192 }, large: { vcpus: 8, memoryMb: 16384 } });
});

test("arguments: only whole seconds, a known size and known options", async () => {
  for (const bad of ["0", "-5", "1.5", "abc", "", "1e3", " 30"]) assert.match(args("--timeout", bad, "--", "x").error, /--timeout/, bad);
  assert.match(args("--type", "xlarge", "--timeout", "60", "--", "x").error, /--type/);
  assert.match(args("--no-auto-stop", "--timeout", "60", "--", "x").error, /--no-auto-stop/);
  // A kept sandbox would run on outside the limits: the script has no way to keep one.
  assert.match(args("--keep", "--timeout", "60", "--", "x").error, /--keep/);
  assert.match(args("--env", "A=b", "--timeout", "60", "--", "x").error, /--env/);
  assert.match(args("--timeout", "60", "--push", "--", "x").error, /--push/);
  assert.match(args("--timeout", "60", "--push", ".", "--vet", "v", "--", "bash", "sandbox-probe.sh").error, /do not go together/);
});

test("--vet runs only the vetting probe", async () => {
  assert.equal(args("--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").vet, "sandbox");
  for (const command of [["npm", "test"], ["bash", "-c", "x"], ["bash", "other.sh"], ["sh", "sandbox-probe.sh"]]) {
    assert.match(args("--timeout", "900", "--vet", "sandbox", "--", ...command).error, /only the vetting probe/, command.join(" "));
  }
});

test("--list and --stop are the only other forms; --stop takes one plain id", async () => {
  assert.deepEqual(args("--list"), { mode: "list" });
  assert.deepEqual(args("--stop", "xg463gql23vmc5g"), { mode: "stop", id: "xg463gql23vmc5g" });
  for (const bad of [["--stop"], ["--stop", "a b"], ["--stop", "../x"], ["--stop", "abc", "def"]]) assert.match(parseArgs(bad).error, /--stop/);
  assert.match(args("--list", "--timeout", "5", "--", "x").error, /--list/);
});

test("everything after -- is the command, also when it looks like an option", async () => {
  assert.deepEqual(args("--timeout", "60", "--", "node", "--vet", "--type", "large").command, ["node", "--vet", "--type", "large"]);
});

test("a run takes at most 14,400 vCPU-seconds: two hours small, one default, half an hour large", async () => {
  assert.equal(gate(args("--type", "small", "--timeout", "7200", "--", "x"), seen()), null);
  assert.match(gate(args("--type", "small", "--timeout", "7201", "--", "x"), seen()), /owner/);
  assert.equal(gate(args("--timeout", "3600", "--", "x"), seen()), null);
  assert.match(gate(args("--timeout", "3601", "--", "x"), seen()), /owner/);
  assert.equal(gate(args("--type", "large", "--timeout", "1800", "--", "x"), seen()), null);
  assert.match(gate(args("--type", "large", "--timeout", "1801", "--", "x"), seen()), /a timeout of 1800/);
});

test("at most ten sandboxes at once: Depot's running ones and this PC's runs with none yet, together", async () => {
  assert.equal(LIMITS.active, 10);
  const run = args("--timeout", "60", "--", "x");
  assert.equal(gate(run, seen({ running: 9 })), null);
  assert.match(gate(run, seen({ running: 10 })), /^10 sandboxes are running and 0 more are about to start/);
  assert.match(gate(run, seen({ running: 9, waiting: 1 })), /^9 sandboxes are running and 1 more is about to start from this PC: 10 at once is the most; more needs the owner's yes$/);
  assert.equal(gate(run, seen({ running: 4, waiting: 5 })), null);
  // A count that is not a count is no result, never "nobody else".
  for (const broken of [null, NaN, -1, "2", undefined]) {
    for (const field of ["running", "waiting", "reserved", "spent"]) assert.match(gate(run, seen({ [field]: broken })), /no result/, `${field} ${broken}`);
  }
  assert.match(gate(run, null), /no result/);
});

test("the month: USD 10 of vCPU-seconds from this PC, a fifth kept back for the vetting step", async () => {
  assert.equal(LIMITS.monthVcpuSeconds * RATE_USD, 10);
  // A run holds its timeout and the sandbox's margin for its start and upload.
  assert.equal(LIFETIME_MARGIN_MINUTES, 6);
  const run = args("--timeout", "1000", "--", "x");
  // The sandbox lives the timeout in whole minutes plus the margin: 17 + 6 minutes here.
  assert.equal(heldCost(run), 23 * 60 * 4);
  // 160,000 may go to other runs: spent, under way and this one together.
  assert.equal(gate(run, seen({ spent: 150000, reserved: 4480 })), null);
  assert.match(gate(run, seen({ spent: 150000, reserved: 4481 })), /kept back for the vetting step/);
  const vet = args("--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x"); // 2,520
  assert.equal(gate(vet, seen({ spent: 197480 })), null);
  assert.match(gate(vet, seen({ spent: 197481 })), /month's allowance \(USD 10\.00\) would be passed/);
});

test("the ledger: this month's lines are summed; a broken line is no result, never nothing spent", async () => {
  const text = [
    JSON.stringify({ month: "2026-11", id: "a", vcpuSeconds: 63, usd: 0.0032, from: "depot" }),
    JSON.stringify({ month: "2026-10", id: "b", vcpuSeconds: 1000 }),
    "",
    JSON.stringify({ month: "2026-11", id: "c", vcpuSeconds: 4000, from: "most" }),
  ].join("\n");
  assert.equal(spentIn("2026-11", text), 4063);
  assert.equal(spentIn("2026-12", text), 0);
  assert.equal(spentIn("2026-11", ""), 0);
  assert.throws(() => spentIn("2026-11", "{not json"), /not JSON/);
  assert.throws(() => spentIn("2026-11", JSON.stringify({ month: "2026-11", id: "x" })), /without vCPU-seconds/);
  // A sandbox's held line, then its record: only the last counts. A held line alone (a run
  // killed before its stop) counts in full.
  const held = [
    JSON.stringify({ month: "2026-11", id: "a", vcpuSeconds: 1920, from: "held" }),
    JSON.stringify({ month: "2026-11", id: "b", vcpuSeconds: 2520, from: "held" }),
    JSON.stringify({ month: "2026-11", id: "a", vcpuSeconds: 50, from: "depot" }),
  ].join("\n");
  assert.equal(spentIn("2026-11", held), 2570);
  assert.equal(monthOf(Date.parse("2026-11-30T23:59:59Z")), "2026-11");
  assert.equal(monthOf(Date.parse("2026-12-01T00:00:00Z")), "2026-12");
});

test("what a sandbox took is Depot's record: created to stopped, times its vCPUs", async () => {
  const sb = { createdAt: "2026-11-26T09:50:08.830Z", stoppedAt: "2026-11-26T09:50:24.530Z", resources: { vcpus: 4 } };
  const b = billed(sb, 2);
  assert.ok(Math.abs(b.seconds - 15.7) < 1e-9);
  assert.equal(b.vcpuSeconds, 63);
  assert.ok(Math.abs(b.usd - 15.7 * 4 * RATE_USD) < 1e-12);
  assert.equal(billed({ ...sb, stoppedAt: undefined }, 4), null);
  assert.equal(billed({ ...sb, stoppedAt: "2026-11-26T09:00:00Z" }, 4), null);
  assert.equal(billed(null, 4), null);
  assert.deepEqual(notStopped({ sandboxes: [{ sandboxId: "a", status: "SANDBOX_STATUS_RUNNING" }, { sandboxId: "b", status: "SANDBOX_STATUS_FINISHED" }, { sandboxId: "c", status: "SANDBOX_STATUS_CANCELLED" }, { sandboxId: "d", status: "SANDBOX_STATUS_FAILED" }, { sandboxId: "e" }] }).map((s) => s.sandboxId), ["a", "e"]);
  assert.deepEqual(notStopped({}), []);
});

test("the command goes as its own arguments after a fixed script: Node 24 first, a checkout only for --push", async () => {
  const plain = commandArgs(args("--timeout", "60", "--", "npm", "test"));
  assert.deepEqual(plain.slice(2), ["sandbox-run", "npm", "test"]);
  assert.equal(plain[0], "-c");
  assert.match(plain[1], /hostedtoolcache\/node\/24\./);
  assert.ok(!plain[1].includes(AS_CHECKOUT));
  assert.match(plain[1], /exec "\$@"$/);
  const pushed = commandArgs(args("--timeout", "60", "--push", ".", "--", "make", "-j8"));
  assert.ok(pushed[1].includes(AS_CHECKOUT));
  assert.deepEqual(pushed.slice(2), ["sandbox-run", "make", "-j8"]);
  assert.equal(WORK, "/home/runner/work");
});

// A real repository in a temporary folder: git is on every machine that runs these tests.
function repo() {
  const root = mkdtempSync(join(tmpdir(), "sandbox-run-test-"));
  const dir = join(root, "shop");
  const git = (...a) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  spawnSync("git", ["init", "-q", dir], { encoding: "utf8" });
  writeFileSync(join(dir, "app.js"), "one\n");
  writeFileSync(join(dir, ".gitignore"), "ignored.txt\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  return { root, dir, git };
}
const listed = (dir) => readdirSync(dir).sort();

test("an upload holds the tracked files with their uncommitted edits, never an untracked file", async () => {
  const { root, dir, git } = repo();
  try {
    writeFileSync(join(dir, "app.js"), "two\n"); // an edit to a tracked file, not committed
    writeFileSync(join(dir, "customers.csv"), "a,b\n"); // untracked and not ignored
    writeFileSync(join(dir, "ignored.txt"), "x\n");
    const staged = stage(dir);
    try {
      assert.equal(basename(staged.dir), "shop");
      assert.deepEqual(listed(staged.dir), [".gitignore", "app.js"]);
      assert.equal(readFileSync(join(staged.dir, "app.js"), "utf8"), "two\n");
      assert.ok(!existsSync(join(staged.dir, ".git")));
      // The working folder is as it was: nothing stashed, nothing committed.
      assert.equal(readFileSync(join(dir, "app.js"), "utf8"), "two\n");
      assert.equal(git("stash", "list"), "");
      assert.ok(existsSync(join(dir, "customers.csv")));
    } finally {
      staged.remove();
    }
    assert.ok(!existsSync(staged.dir));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


// The sandbox is Linux: the step runs under bash there, as here.
test("a pushed copy is a git checkout before the command runs, and the command's arguments arrive as they were", { skip: process.platform === "win32" && "the sandbox's bash is Linux's" }, () => {
  const { root, dir } = repo();
  try {
    writeFileSync(join(dir, "ignored.txt"), "x\n");
    spawnSync("git", ["add", "--force", "ignored.txt"], { cwd: dir }); // tracked although ignored
    const staged = stage(dir);
    try {
      assert.ok(!existsSync(join(staged.dir, ".git")));
      const argv = commandArgs(args("--timeout", "60", "--push", ".", "--", "node", "-e", "console.log(process.argv.slice(1).join('|'))", "a b", "$HOME", "'q'"));
      // A machine's own git settings stay out: the sandbox has none of this PC's.
      const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      const ran = spawnSync("bash", argv, { cwd: staged.dir, encoding: "utf8", env });
      assert.equal(ran.status, 0, ran.stderr);
      assert.equal(ran.stdout, "a b|$HOME|'q'\n");
      const git = (...a) => spawnSync("git", a, { cwd: staged.dir, encoding: "utf8", env }).stdout.trim();
      assert.deepEqual(git("ls-files").split("\n"), [".gitignore", "app.js", "ignored.txt"]);
      assert.equal(git("status", "--porcelain"), "");
      assert.match(git("rev-parse", "HEAD"), /^[0-9a-f]{40}$/);
      // A command that fails keeps its own exit code.
      rmSync(join(staged.dir, ".git"), { recursive: true, force: true });
      const r = spawnSync("bash", commandArgs(args("--timeout", "60", "--push", ".", "--", "node", "-e", "process.exit(7)")), { cwd: staged.dir, encoding: "utf8", env });
      assert.equal(r.status, 7, r.stderr);
    } finally {
      staged.remove();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an empty upload still gets a HEAD, and a git step that fails is exit 75 with the command never run", { skip: process.platform === "win32" && "the sandbox's bash is Linux's" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-run-test-"));
  try {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const wrapped = (command) => commandArgs(args("--timeout", "60", "--push", ".", "--", ...command));
    // A folder with no file: the commit is empty, the command runs and HEAD exists.
    const empty = join(root, "empty");
    mkdirSync(empty);
    const ran = spawnSync("bash", wrapped(["git", "rev-parse", "HEAD"]), { cwd: empty, encoding: "utf8", env });
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout.trim(), /^[0-9a-f]{40}$/);
    // A git that fails (a broken .git file stops git init): the command never runs and the exit is NOT_STARTED, with the reason.
    const copy = join(root, "copy");
    mkdirSync(copy);
    writeFileSync(join(copy, ".git"), "not a gitdir\n");
    const marker = join(root, "ran");
    const r = spawnSync("bash", wrapped(["node", "-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "")`]), { cwd: copy, encoding: "utf8", env });
    assert.equal(r.status, NOT_STARTED);
    assert.match(r.stderr, /SANDBOX-RUN: not started: the upload could not be made a git checkout/);
    assert.ok(!existsSync(marker), "the command did not run");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the upload is one gzip tar of the folder's contents, links kept as links", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-run-pack-"));
  try {
    const from = join(root, "from");
    mkdirSync(join(from, "sub"), { recursive: true });
    writeFileSync(join(from, "a.txt"), "a\n");
    writeFileSync(join(from, "sub", "b.txt"), "b\n");
    symlinkSync("/etc/hostname", join(from, "link"));
    const tgz = pack(from);
    assert.equal(tgz[0], 0x1f);
    assert.equal(tgz[1], 0x8b);
    const to = join(root, "to");
    mkdirSync(to);
    writeFileSync(join(root, "u.tgz"), tgz);
    assert.equal(spawnSync("tar", ["-xzf", join(root, "u.tgz"), "-C", to]).status, 0);
    assert.equal(readFileSync(join(to, "sub", "b.txt"), "utf8"), "b\n");
    assert.equal(spawnSync("readlink", [join(to, "link")], { encoding: "utf8" }).stdout.trim(), "/etc/hostname");
    assert.throws(() => pack(join(root, "missing")), /tar could not pack/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Git's settings for one call, as a machine's own configuration would give them: the
// environment form, which every git that `stage` starts reads.
function withGitConfig(pairs, run) {
  const names = ["GIT_CONFIG_COUNT", ...pairs.flatMap((_, i) => [`GIT_CONFIG_KEY_${i}`, `GIT_CONFIG_VALUE_${i}`])];
  const before = names.map((n) => process.env[n]);
  process.env.GIT_CONFIG_COUNT = String(pairs.length);
  pairs.forEach(([key, value], i) => Object.assign(process.env, { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value }));
  try {
    return run();
  } finally {
    names.forEach((n, i) => (before[i] === undefined ? delete process.env[n] : (process.env[n] = before[i])));
  }
}

// Git for Windows ships core.autocrlf=true, and `git archive` then writes CRLF (seen on the
// first Windows CI run). The copy goes to a Linux sandbox: it holds the repository's bytes.
test("the copy holds the repository's line endings, whatever this machine's Git converts on checkout", async () => {
  for (const [pairs, attributes] of [
    [[["core.autocrlf", "true"]], null],
    [[["core.autocrlf", "false"], ["core.eol", "crlf"]], "* text=auto\n"],
  ]) {
    const { root, dir, git } = repo();
    try {
      if (attributes) {
        writeFileSync(join(dir, ".gitattributes"), attributes);
        git("add", "-A");
        git("commit", "-q", "-m", "attributes");
      }
      const staged = withGitConfig(pairs, () => stage(dir));
      try {
        assert.equal(readFileSync(join(staged.dir, "app.js"), "utf8"), "one\n", JSON.stringify(pairs));
      } finally {
        staged.remove();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("an upload of a clean repository is its last commit; a subfolder sends only itself", async () => {
  const { root, dir, git } = repo();
  try {
    spawnSync("git", ["-C", dir, "mv", "app.js", "moved.js"]);
    git("commit", "-q", "-m", "second");
    const whole = stage(dir);
    assert.deepEqual(listed(whole.dir), [".gitignore", "moved.js"]);
    assert.equal(whole.prefix, "");
    whole.remove();
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "inner.js"), "x\n");
    git("add", "-A");
    git("commit", "-q", "-m", "third");
    const part = stage(join(dir, "sub"));
    assert.equal(basename(part.dir), "sub");
    assert.equal(part.prefix, "sub/");
    assert.deepEqual(listed(part.dir), ["inner.js"]);
    part.remove();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a folder that is not in a git repository, or has no commit, is not uploaded", async () => {
  const plain = mkdtempSync(join(tmpdir(), "sandbox-run-plain-"));
  try {
    assert.throws(() => stage(plain), /git repository/);
    spawnSync("git", ["init", "-q", plain]);
    assert.throws(() => stage(plain), /commit/);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

test("a tracked symbolic link stops the upload: it could lead outside the copy", { skip: process.platform === "win32" }, async () => {
  const { root, dir, git } = repo();
  try {
    symlinkSync("/etc", join(dir, "way-out"));
    git("add", "-A");
    git("commit", "-q", "-m", "link");
    assert.throws(() => stage(dir), /symbolic link \(way-out\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The real Gitleaks: the one on PATH, or the pinned release fetched for this run where there
// is none (a Depot sandbox). A fetch that fails makes the two tests fail, never skip.
const gitleaks = await gitleaksForTests().catch((error) => ({ run: true, error }));
const noGitleaks = gitleaks.run ? false : gitleaks.reason;

test("the scan passes a plain copy and stops on a key, naming the rule and file and never the key", { skip: noGitleaks }, async () => {
  assert.ifError(gitleaks.error);
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-run-scan-"));
  try {
    const dir = join(tmp, "shop");
    mkdirSync(dir);
    writeFileSync(join(dir, "app.js"), "console.log(1);\n");
    assert.deepEqual(scan(dir, tmp), { ok: true });
    // A key made for this run and thrown away with the folder: the source holds none.
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    const body = key.split("\n")[1];
    writeFileSync(join(dir, "deploy.pem"), key);
    const first = scan(dir, tmp);
    assert.equal(first.ok, false);
    // A repository's own ignore file does not quiet the scan: the finding's real fingerprint,
    // as Gitleaks reported it, is written there, and the scan still stops. The file goes up
    // with the copy as it was.
    const ignore = JSON.parse(readFileSync(join(tmp, "gitleaks.json"), "utf8")).map((f) => f.Fingerprint).join("\n") + "\n";
    assert.match(ignore, /private-key/);
    writeFileSync(join(dir, ".gitleaksignore"), ignore);
    const r = scan(dir, tmp);
    assert.equal(readFileSync(join(dir, ".gitleaksignore"), "utf8"), ignore);
    assert.equal(r.ok, false);
    assert.match(r.reason, /^1 finding \(private-key in shop\/deploy\.pem\): a security finding goes to the owner$/);
    assert.ok(!r.reason.includes(body));
    // Nor does a comment in the file that asks the scanner to look away.
    rmSync(join(dir, "deploy.pem"));
    rmSync(join(dir, ".gitleaksignore"));
    writeFileSync(join(dir, "commented.pem"), key.trimEnd() + " # gitleaks:allow\n");
    const quiet = scan(dir, tmp);
    assert.equal(quiet.ok, false);
    assert.match(quiet.reason, /^1 finding \(private-key in shop\/commented\.pem\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("an allowed value passes only for its rule and the hash of its exact text, never a near one, and other findings still stop", { skip: noGitleaks }, async () => {
  assert.ifError(gitleaks.error);
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-run-scan-"));
  try {
    const dir = join(tmp, "shop");
    mkdirSync(dir);
    // A database key name that Gitleaks' generic-api-key rule takes for a key.
    const value = "kiwi_band_jolt_mesh_v2";
    writeFileSync(join(dir, "quota.js"), `const QUOTA_KEY = '${value}';\n`);
    const plain = scan(dir, tmp);
    assert.equal(plain.ok, false);
    assert.match(plain.reason, /^1 finding \(generic-api-key in shop\/quota\.js\)/);
    assert.ok(!plain.reason.includes(value));
    assert.deepEqual(scan(dir, tmp, [`generic-api-key:${valueHash(value)}`]), { ok: true, allowed: 1 });
    // The same value under another rule, a bare hash, or a hash of another value, of the line
    // or of the value with a space allows nothing.
    const nears = [`private-key:${valueHash(value)}`, valueHash(value)];
    for (const near of [`${value} `, `const QUOTA_KEY = '${value}';`, "kiwi_band_jolt_mesh_v3"]) nears.push(`generic-api-key:${valueHash(near)}`);
    for (const near of nears) assert.equal(scan(dir, tmp, [near]).ok, false, near);
    // The allowed value passes; a key beside it still stops the upload, and only it is named.
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    writeFileSync(join(dir, "deploy.pem"), key);
    const both = scan(dir, tmp, [`generic-api-key:${valueHash(value)}`]);
    assert.equal(both.ok, false);
    assert.match(both.reason, /^1 finding \(private-key in shop\/deploy\.pem\): a security finding goes to the owner$/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a report that contradicts gitleaks' exit code is no result, with or without allowed values", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-run-scan-"));
  try {
    const dir = join(tmp, "shop");
    mkdirSync(dir);
    const value = "kiwi_band_jolt_mesh_v2";
    const finding = JSON.stringify([{ RuleID: "generic-api-key", Secret: value, File: join(dir, "quota.js") }]);
    const allow = [`generic-api-key:${valueHash(value)}`];
    // A stand-in runner that writes the report it is given and returns the exit code it is given.
    const fakeGitleaks = (code, report) => (gArgs) => {
      const out = gArgs[gArgs.indexOf("--report-path") + 1];
      writeFileSync(out, report);
      return { status: Number(code) };
    };
    for (const [code, report, reason] of [["3", "[]", /^no result \(gitleaks exit 3, 0 findings in the report\)$/], ["0", finding, /^no result \(gitleaks exit 0, 1 finding in the report\)$/]]) {
      const runGitleaks = fakeGitleaks(code, report);
      for (const allowed of [[], allow]) {
        const r = scan(dir, tmp, allowed, { runGitleaks });
        assert.equal(r.ok, false, `exit ${code}`);
        assert.match(r.reason, reason);
      }
    }
    // The stand-in itself works: exit 3 with the finding is a finding, and the pair passes it.
    const runFound = fakeGitleaks("3", finding);
    assert.match(scan(dir, tmp, [], { runGitleaks: runFound }).reason, /^1 finding \(generic-api-key in shop\/quota\.js\)/);
    assert.deepEqual(scan(dir, tmp, allow, { runGitleaks: runFound }), { ok: true, allowed: 1 });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("without gitleaks the scan has no result", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-run-scan-"));
  const path = process.env.PATH;
  try {
    process.env.PATH = tmp;
    assert.match(scan(tmp, tmp).reason, /^no result/);
  } finally {
    process.env.PATH = path;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the upload list, the ledger and the count of runs are in one fixed place: no environment variable moves them", async () => {
  const fresh = await import(`../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs?state=${Date.now()}`);
  const state = join(homedir(), ".local", "share", "sandbox-run");
  assert.equal(fresh.STATE, state);
  assert.equal(fresh.UPLOAD_LIST, join(state, "upload-allowed.txt"));
  assert.equal(fresh.LEDGER, join(state, "ledger.jsonl"));
  const source = readFileSync(new URL("../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs", import.meta.url), "utf8");
  assert.ok(!/process\.env\.[A-Z_]*(STATE|LIST|LEDGER|SANDBOX)/.test(source));
});

test("boat-run.mjs, the old name, is the same script: same exports, and run by its own path", async () => {
  const old = await import("../plugins/cookbook/skills/cookbook/scripts/boat-run.mjs");
  assert.equal(old.main, main);
  assert.equal(old.UPLOAD_LIST, (await import("../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs")).UPLOAD_LIST);
  const script = fileURLToPath(new URL("../plugins/cookbook/skills/cookbook/scripts/boat-run.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [script, "--", "npm", "test"], { encoding: "utf8" });
  assert.equal(r.status, NOT_STARTED);
  assert.match(r.stderr, /^SANDBOX-RUN: not started: --timeout <seconds> is required$/m);
});

test("ten runs at once from this PC: the eleventh is refused; a dead run's place is free again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const live = new Set();
    const take = (pid) => { live.add(pid); return takeSlot(dir, { pid, alive: (p) => live.has(p) }); };
    const held = [];
    for (let pid = 101; pid <= 110; pid += 1) held.push(take(pid));
    assert.ok(held.every(Boolean));
    assert.equal(take(111), null);
    assert.equal(readdirSync(dir).length, 10, "a refused run leaves no file");
    held[3].release();
    assert.ok(take(112));
    assert.equal(take(113), null);
    live.delete(105); // that run died without releasing
    assert.ok(take(114));
    assert.ok(!readdirSync(dir).some((n) => n.startsWith("run-105-")), "the dead run's file is cleared");
    // Files that are not a run's are neither counted nor removed.
    writeFileSync(join(dir, "notes.txt"), "x");
    writeFileSync(join(dir, "run-abc-1"), "x");
    assert.equal(take(115), null);
    assert.ok(existsSync(join(dir, "notes.txt")) && existsSync(join(dir, "run-abc-1")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a place holds the most its run can take; the others' places add up to what is under way", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const alive = () => true;
    const a = takeSlot(dir, { pid: 501, alive, cost: 4000 });
    assert.equal(a.reserved, 0);
    const b = takeSlot(dir, { pid: 502, alive, cost: 1800 });
    assert.equal(b.reserved, 4000);
    // A place whose figure cannot be read counts as a full run: the safe side.
    writeFileSync(join(dir, "run-503-broken"), "lots");
    assert.equal(takeSlot(dir, { pid: 504, alive, cost: 10 }).reserved, 4000 + 1800 + LIMITS.runVcpuSeconds);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("two runs that arrive together at the last place: never both pass", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const alive = () => true;
    for (let pid = 201; pid <= 209; pid += 1) assert.ok(takeSlot(dir, { pid, alive }));
    // The other arrival has written its file and not yet counted: this one sees ten others.
    writeFileSync(join(dir, "run-210-other"), "");
    assert.equal(takeSlot(dir, { pid: 211, alive }), null);
    // And one process can hold several places: the file's name is its own each time.
    rmSync(join(dir, "run-210-other"));
    assert.ok(takeSlot(dir, { pid: 201, alive }));
    assert.equal(takeSlot(dir, { pid: 201, alive }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a place tells how many other runs have no sandbox yet; one whose sandbox exists is in Depot's count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const live = new Set([301, 302, 303, 304]);
    const take = (pid, max) => takeSlot(dir, { pid, alive: (p) => live.has(p), max });
    const a = take(301);
    assert.equal(a.waiting, 0);
    const b = take(302);
    assert.equal(b.waiting, 1);
    a.up();
    a.up(); // a second time changes nothing
    assert.equal(listed(dir).filter((n) => n.startsWith("run-301-")).length, 1);
    const c = take(303);
    assert.equal(c.waiting, 1, "only the run without a sandbox");
    // It still holds its place: the count of runs from this PC is unchanged.
    assert.equal(take(304, 3), null);
    a.release();
    assert.ok(!listed(dir).some((n) => n.startsWith("run-301-")), "released after its sandbox was ready");
    // A run that died with its sandbox ready leaves nothing behind either.
    b.up();
    live.delete(302);
    assert.equal(take(304).waiting, 1);
    assert.ok(!listed(dir).some((n) => n.startsWith("run-302-")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the upload list names a repository by its origin, in one spelling", async () => {
  for (const url of ["https://github.com/Some-Org/Shop.git", "git@github.com:Some-Org/Shop.git", "ssh://git@github.com/some-org/shop", "https://user:pass@github.com/some-org/shop/", " github.com/some-org/shop "]) {
    assert.equal(normalKey(url), "github.com/some-org/shop", url);
  }
  assert.equal(normalKey("C:\\Users\\me\\Shop"), "c:/users/me/shop");
  assert.equal(normalKey("/home/me/shop/"), "/home/me/shop");
});

test("only a whole line of the list allows a repository: no patterns, no prefixes, comments ignored", async () => {
  const list = "# allowed for upload\r\ngithub.com/some-org/shop  # code only\n\nhttps://github.com/Some-Org/Tools.git\n";
  assert.ok(onList("github.com/some-org/shop", list));
  assert.ok(onList("github.com/some-org/tools", list));
  for (const no of ["github.com/some-org/shop-data", "github.com/some-org", "github.com/other/shop", "", null]) assert.ok(!onList(no, list), String(no));
  assert.ok(!onList("github.com/some-org/shop", ""));
  assert.ok(!onList("github.com/some-org/shop", "github.com/some-org/*\n*\n"));
});

test("a list line may name the data-shaped files that were looked at, by path or by folder", async () => {
  const list = "github.com/some-org/shop  data: fixtures/prices.csv db/migrations/ .\\docs\\export.xlsx  # looked at 16 Nov\ngithub.com/some-org/tools\ngithub.com/some-org/site data:\n";
  assert.deepEqual(listEntry("github.com/some-org/shop", list), { data: ["fixtures/prices.csv", "db/migrations/", "docs/export.xlsx"], allow: [] });
  assert.deepEqual(listEntry("github.com/some-org/tools", list), { data: [], allow: [] });
  assert.deepEqual(listEntry("github.com/some-org/site", list), { data: [], allow: [] });
  assert.equal(listEntry("github.com/some-org/other", list), null);
  // "data:" is not part of a name, and a name that merely ends like one is another repository.
  assert.equal(listEntry("github.com/some-org/shop data: fixtures/prices.csv", list), null);
  assert.ok(!onList("github.com/some-org/shopdata:", list));
});

test("a list line may allow a rule and an exact value's SHA-256, in either order with data:, and nothing that is not one", async () => {
  const h = valueHash("kiwi_band_jolt_mesh_v2");
  const list = [
    "# owner's yes, 28 Nov: a database key name",
    `/home/u/bundle data: sample-data/ allow-value: generic-api-key:${h.toUpperCase()}`,
    `github.com/some-org/shop allow-value: generic-api-key:${h} ${h} kiwi_band_* generic-api-key:${h.slice(1)} *:${h} :${h} data: fixtures/prices.csv`,
    "github.com/some-org/tools allow-value:",
  ].join("\n");
  assert.deepEqual(listEntry("/home/u/bundle", list), { data: ["sample-data/"], allow: [`generic-api-key:${h}`] });
  assert.deepEqual(listEntry("github.com/some-org/shop", list), { data: ["fixtures/prices.csv"], allow: [`generic-api-key:${h}`] });
  assert.deepEqual(listEntry("github.com/some-org/tools", list), { data: [], allow: [] });
  assert.equal(listEntry(`github.com/some-org/tools allow-value: generic-api-key:${h}`, list), null);
});

test("a named file is that file, a named folder is everything under it, and nothing else", async () => {
  const files = ["db/migrations/001.sql", "db/migrations/old/000.sql", "db/dump.sql", "fixtures/prices.csv", "fixtures/prices.csv.bak", "fixtures2/prices.csv"];
  assert.deepEqual(unnamed(files, ["fixtures/prices.csv", "db/migrations/"]), ["db/dump.sql", "fixtures/prices.csv.bak", "fixtures2/prices.csv"]);
  assert.deepEqual(unnamed(files, ["fixtures", "db"]), files, "a folder without its slash names nothing under it");
  assert.deepEqual(unnamed(files, []), files);
  assert.deepEqual(unnamed([], ["x/"]), []);
});

test("data-shaped files are found at any depth by their name, in any case; code and text are not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-data-"));
  try {
    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    for (const f of ["app.js", "README.md", "package.json", "data.json", "src/list.txt", "src/Customers.CSV", "src/deep/orders.sqlite", "backup.tar.gz", "export.xlsx", "schema.sql"]) writeFileSync(join(dir, f), "x");
    assert.deepEqual(dataFiles(dir), ["backup.tar.gz", "export.xlsx", "schema.sql", "src/Customers.CSV", "src/deep/orders.sqlite"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const yes of ["a.csv", "a.TSV", "a.xls", "a.parquet", "mail.pst", "people.vcf", "a.jsonl", "a.dump", "a.zip", "a.db"]) assert.ok(DATA_SHAPED.test(yes), yes);
  for (const no of ["a.js", "a.json", "a.yaml", "a.md", "csv.js", "a.csv.md", "sql", "a.svg", "a.png", "a.lock"]) assert.ok(!DATA_SHAPED.test(no), no);
});

test("a repository's name on the list: its origin, or its folder when it has none; none outside git", async () => {
  const { root, dir } = repo();
  try {
    assert.equal(repoKey(dir), normalKey(spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout));
    spawnSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:Some-Org/Shop.git"]);
    assert.equal(repoKey(dir), "github.com/some-org/shop");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const plain = mkdtempSync(join(tmpdir(), "sandbox-run-plain-"));
  try {
    assert.equal(repoKey(plain), null);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

// main with Depot and every outside program replaced: what runs, in which order, and what
// stops it. The fake API keeps the sandboxes it made, so a test sees one left running.
const ID = "xg463gql23vmc5g";
function world(over = {}, apiOver = {}) {
  const calls = [];
  const out = [];
  const removed = [];
  const released = [];
  const ledger = [];
  const sandboxes = new Map();
  let clock = Date.parse("2026-11-26T10:00:00Z");
  const api = {
    list: async () => { calls.push(["list"]); return { sandboxes: [...sandboxes.values()] }; },
    create: async (opts) => { calls.push(["create", opts]); sandboxes.set(ID, { sandboxId: ID, status: "SANDBOX_STATUS_RUNNING", createdAt: "2026-11-26T10:00:00.000Z", resources: { vcpus: opts.resources.vcpus } }); return { sandbox: { sandboxId: ID } }; },
    run: async (id, cmd, a, o = {}) => {
      if (cmd === "/bin/true") return { started: true, code: 0 };
      calls.push(["run", id, cmd, ...a.slice(0, 1), ...(o.cwd ? [o.cwd] : [])]);
      if (a[1]?.startsWith("mkdir")) return { started: true, code: 0 };
      o.out?.("stdout", Buffer.from("output\n"));
      return { started: true, code: 0 };
    },
    write: async (id, path, data) => { calls.push(["write", id, path, data.length]); },
    stop: async (id) => { calls.push(["stop", id]); const s = sandboxes.get(id); if (s) Object.assign(s, { status: "SANDBOX_STATUS_FINISHED", stoppedAt: "2026-11-26T10:00:15.700Z" }); return {}; },
    get: async (id) => { calls.push(["get", id]); return { sandbox: sandboxes.get(id) ?? null }; },
    ...apiOver,
  };
  const deps = {
    key: async () => "token-value",
    api: (token) => { calls.push(["api", token === "token-value"]); return api; },
    slot: (cost) => { calls.push(["slot", cost]); return { waiting: 0, reserved: 0, up: (inLedger) => calls.push(inLedger ? ["up"] : ["up", "not in the ledger"]), release: () => released.push("slot") }; },
    spent: () => 0,
    record: (entry) => ledger.push(entry),
    permit: (folder) => { calls.push(["permit", folder]); return { ok: true, key: "github.com/some-org/shop", list: "/state/upload-allowed.txt", data: ["fixtures/prices.csv"] }; },
    dataFiles: (dir) => { calls.push(["data", dir]); return ["fixtures/prices.csv"]; },
    stage: (folder) => { calls.push(["stage", folder]); return { dir: "/tmp/s/shop", tmp: "/tmp/s", prefix: "", remove: () => removed.push("/tmp/s/shop") }; },
    scan: (dir) => { calls.push(["scan", dir]); return { ok: true }; },
    pack: (dir) => { calls.push(["pack", dir]); return Buffer.from("tgz"); },
    vetFolder: (folder) => { calls.push(["vet", folder]); return "/v/sandbox"; },
    out: (stream, bytes) => out.push(`${stream}: ${bytes.toString().trim()}`),
    say: (line) => out.push(line),
    now: () => clock,
    wait: async () => { clock += 500; },
    onSignal: () => () => {},
    ...over,
  };
  return { calls, out, removed, released, ledger, sandboxes, api, deps };
}
const kinds = (w) => w.calls.map((c) => c[0]);

test("a run without an upload: the gate, one sandbox off the tailnet and Depot Cache, the command, the stop and the ledger", async () => {
  const w = world();
  assert.equal(await main(["--timeout", "120", "--", "node", "-v"], w.deps), 0);
  assert.deepEqual(kinds(w), ["api", "slot", "list", "create", "up", "run", "stop", "get", "list"]);
  assert.deepEqual(w.calls[0], ["api", true]);
  assert.deepEqual(w.calls[1], ["slot", (120 + 360) * 4]);
  const opts = w.calls[3][1];
  assert.match(opts.name, /^sandbox-run-\d+-[0-9a-f]{8}$/);
  assert.deepEqual({ ...opts, name: undefined }, { name: undefined, resources: { vcpus: 4, memoryMb: 8192 }, timeoutMinutes: 8, disableTailnet: true, disableDepotCache: true });
  assert.ok(!("env" in opts) && !("configuration" in opts), "no variable and no CI secret reaches the sandbox");
  assert.deepEqual(w.calls[5], ["run", ID, "/bin/bash", "-c", WORK]);
  assert.deepEqual(w.out, [`SANDBOX-RUN: ${ID} started (default, 4 vCPU)`, "stdout: output", `SANDBOX-RUN: ${ID} stopped; 15.7 s at 4 vCPU, USD 0.0031 by Depot's record`]);
  // A line with the most as soon as the sandbox exists, then Depot's record: the last counts.
  assert.deepEqual(w.ledger, [{ month: "2026-11", id: ID, vcpuSeconds: 1920, usd: 0.096, from: "held" }, { month: "2026-11", id: ID, vcpuSeconds: 63, usd: 0.0031, from: "depot" }]);
  assert.equal(spentIn("2026-11", w.ledger.map((e) => JSON.stringify(e)).join("\n")), 63);
  assert.deepEqual(w.released, ["slot"]);
});

test("the command's own exit code comes back, a 2 included; 75 is only a run that did not start", async () => {
  assert.equal(NOT_STARTED, 75);
  for (const code of [2, 7, 137]) {
    const w = world({}, { run: async (id, cmd) => (cmd === "/bin/true" ? { started: true, code: 0 } : { started: true, code }) });
    assert.equal(await main(["--timeout", "120", "--", "false"], w.deps), code);
  }
  const silent = world({}, { run: async (id, cmd) => (cmd === "/bin/true" ? { started: true, code: 0 } : { started: true, code: null }) });
  assert.equal(await main(["--timeout", "120", "--", "x"], silent.deps), 1);
  assert.match(silent.out.join("\n"), /the command's end was not reported/);
  assert.ok(kinds(silent).includes("stop"));
});

test("a run with an upload: listed, staged, data-checked, scanned, packed, sent and unpacked, and the copy removed", async () => {
  const w = world();
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), 0);
  assert.deepEqual(kinds(w), ["api", "slot", "list", "permit", "stage", "data", "scan", "pack", "create", "up", "write", "run", "run", "stop", "get", "list"]);
  assert.deepEqual(w.calls[10], ["write", ID, "/tmp/sandbox-run-upload.tgz", 3]);
  assert.deepEqual(w.calls[11], ["run", ID, "/bin/bash", "-c"]);
  // The folder reaches the unpack step as an argument, never inside the script.
  const unpack = world({}, { run: async (id, cmd, a) => { if (cmd === "/bin/true") return { started: true, code: 0 }; unpack.calls.push(["argv", ...a]); return { started: true, code: 0 }; } });
  unpack.deps.stage = () => ({ dir: "/tmp/s/it's", tmp: "/tmp/s", prefix: "", remove: () => {} });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "x"], unpack.deps), 0);
  const first = unpack.calls.find((c) => c[0] === "argv");
  assert.equal(first[2], 'mkdir -p "$1" && tar -xzf /tmp/sandbox-run-upload.tgz -C "$1" && rm -f /tmp/sandbox-run-upload.tgz');
  assert.deepEqual(first.slice(3), ["sandbox-run", `${WORK}/it's`]);
  assert.deepEqual(w.calls[12], ["run", ID, "/bin/bash", "-c", `${WORK}/shop`]);
  assert.deepEqual(w.removed, ["/tmp/s/shop"]);
});

test("an upload that cannot be unpacked: the command never runs, exit 75, and the sandbox is stopped", async () => {
  const w = world({}, { run: async (id, cmd, a) => { if (cmd === "/bin/true") return { started: true, code: 0 }; w.calls.push(["run", a[1].slice(0, 5)]); return { started: true, code: 2 }; } });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), NOT_STARTED);
  assert.match(w.out.join("\n"), /not started: the upload could not be unpacked in the sandbox \(exit 2\)/);
  assert.deepEqual(w.calls.filter((c) => c[0] === "run").map((c) => c[1]), ["mkdir"]);
  assert.ok(kinds(w).includes("stop"));
});

test("--vet with explicit --backend depot warm backup: the folder as it is, no list, no copy and no scan, and the probe runs in it", async () => {
  const w = world({ permit: () => { throw new Error("not asked"); }, stage: () => { throw new Error("not asked"); }, scan: () => { throw new Error("not asked"); } });
  assert.equal(await main(["--backend", "depot", "--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], w.deps), 0);
  assert.deepEqual(kinds(w), ["api", "slot", "list", "vet", "pack", "create", "up", "write", "run", "run", "stop", "get", "list"]);
  assert.deepEqual(w.calls[4], ["pack", "/v/sandbox"]);
  assert.equal(w.calls[5][1].resources.vcpus, 2);
  assert.deepEqual(w.calls[9], ["run", ID, "/bin/bash", "-c", `${WORK}/sandbox`]);
});

test("a secret in the upload, or a scan with no result, stops the run before Depot and removes the copy", async () => {
  for (const scanned of [{ ok: false, reason: "2 findings" }, { ok: false, reason: "no result (gitleaks did not run)" }]) {
    const w = world({ scan: () => scanned });
    assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), NOT_STARTED);
    assert.ok(!kinds(w).includes("create"));
    assert.deepEqual(w.removed, ["/tmp/s/shop"]);
    assert.match(w.out.join("\n"), /SANDBOX-RUN: not started: the secret scan of the upload/);
  }
});

test("the scan gets the values the list allows for that repository, and a pass on one is said", async () => {
  const h = `generic-api-key:${valueHash("kiwi_band_jolt_mesh_v2")}`;
  const seen = [];
  const w = world({
    permit: () => ({ ok: true, key: "github.com/some-org/shop", list: "/state/upload-allowed.txt", data: ["fixtures/prices.csv"], allow: [h] }),
    scan: (dir, tmp, allowed) => { seen.push(allowed); return { ok: true, allowed: 1 }; },
  });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), 0);
  assert.deepEqual(seen, [[h]]);
  assert.ok(w.out.includes("SANDBOX-RUN: the secret scan passed 1 finding on values the upload list allows"));
  assert.ok(!w.out.join("\n").includes("kiwi_band"));
});

test("a refused gate, bad arguments or a key that cannot be read start nothing, and say why on one line", async () => {
  const full = world();
  full.sandboxes.set("other", { sandboxId: "other", status: "SANDBOX_STATUS_RUNNING" });
  const run = ["--timeout", "120", "--push", ".", "--", "npm", "test"];
  for (let i = 0; i < 9; i += 1) full.sandboxes.set(`o${i}`, { sandboxId: `o${i}`, status: "SANDBOX_STATUS_STARTING" });
  assert.equal(await main(run, full.deps), NOT_STARTED);
  assert.deepEqual(kinds(full), ["api", "slot", "list"]);
  assert.match(full.out.join("\n"), /^SANDBOX-RUN: not started: 10 sandboxes are running/);
  assert.deepEqual(full.released, ["slot"]);
  const bad = world();
  assert.equal(await main(["--", "npm", "test"], bad.deps), NOT_STARTED);
  assert.deepEqual(bad.calls, []);
  assert.deepEqual(bad.released, [], "bad arguments take no place");
  const nokey = world({ key: async () => { throw new Error("the key store is locked"); } });
  assert.equal(await main(run, nokey.deps), NOT_STARTED);
  assert.deepEqual(nokey.out, ["SANDBOX-RUN: not started: no result (the key depot-org could not be read: the key store is locked)"]);
  assert.deepEqual(nokey.calls, []);
  const unread = world({}, { list: async () => { throw new Error("ListSandboxes: HTTP 401 unauthenticated"); } });
  assert.equal(await main(run, unread.deps), NOT_STARTED);
  assert.match(unread.out.join("\n"), /no result \(ListSandboxes: HTTP 401/);
  assert.deepEqual(unread.released, ["slot"]);
  const ledger = world({ spent: () => { throw new Error("the ledger has a line that is not JSON"); } });
  assert.equal(await main(run, ledger.deps), NOT_STARTED);
  assert.match(ledger.out.join("\n"), /no result \(the ledger has a line that is not JSON\)/);
  const month = world({ spent: () => 159600 });
  assert.equal(await main(run, month.deps), NOT_STARTED);
  assert.match(month.out.join("\n"), /kept back for the vetting step/);
});

test("the place is taken first and Depot is asked after: the others' figures go to the gate", async () => {
  const order = [];
  const w = world({ slot: () => { order.push("slot"); return { waiting: 3, reserved: 0, up: () => order.push("up"), release: () => order.push("release") }; } },
    { list: async () => { order.push("list"); return { sandboxes: Array.from({ length: 7 }, (_, i) => ({ sandboxId: `s${i}`, status: "SANDBOX_STATUS_RUNNING" })) }; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), NOT_STARTED);
  assert.deepEqual(order, ["slot", "list", "release"]);
  assert.deepEqual(w.out, ["SANDBOX-RUN: not started: 7 sandboxes are running and 3 more are about to start from this PC: 10 at once is the most; more needs the owner's yes"]);
  // With no place free, Depot is not asked at all.
  const none = world({ slot: () => null }, { list: async () => { throw new Error("not asked"); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], none.deps), NOT_STARTED);
  assert.match(none.out.join("\n"), /10 runs from this PC/);
  // A place that cannot be kept starts nothing either.
  const broken = world({ slot: () => { throw Object.assign(new Error("EACCES: permission denied, open '/state/slots/run-1-x'"), { code: "EACCES" }); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], broken.deps), NOT_STARTED);
  assert.match(broken.out.join("\n"), /^SANDBOX-RUN: not started: no result \(the count of runs under way could not be kept: EACCES\)$/);
});

test("nine sandboxes from elsewhere and two runs that arrive together: never both start", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const argv = ["--timeout", "120", "--", "x"];
    const started = [];
    // Nine from elsewhere, and Depot's count grows with each sandbox a run here makes.
    const made = [];
    const nine = () => ({ sandboxes: [...Array.from({ length: 9 }, (_, i) => ({ sandboxId: `s${i}`, status: "SANDBOX_STATUS_RUNNING" })), ...made] });
    const arrival = (pid, apiOver = {}) => {
      const w = world({ slot: (cost) => takeSlot(dir, { pid, alive: () => true, cost }) }, { list: async () => nine(), ...apiOver });
      const create = w.api.create;
      w.api.create = async (opts) => { started.push(pid); made.push({ sandboxId: `m${pid}`, status: "SANDBOX_STATUS_RUNNING" }); return create(opts); };
      return w;
    };
    // The second run arrives while the first is asking Depot: each has read "9" before
    // either has a sandbox.
    const second = arrival(402);
    let other;
    const first = arrival(401, { list: async () => { other ??= main(argv, second.deps); return nine(); } });
    const codes = [await main(argv, first.deps), await other];
    assert.deepEqual(started, [401]);
    assert.deepEqual(codes, [0, NOT_STARTED]);
    assert.equal(second.out.length, 1);
    assert.match(second.out[0], /^SANDBOX-RUN: not started: (9 sandboxes are running and 1 more is|10 sandboxes are running and 0 more are) about to start from this PC: 10 at once is the most; more needs the owner's yes$/);
    assert.deepEqual(readdirSync(dir), [], "both places are free again");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a timeout stops the command and the sandbox: exit 124", async (t) => {
  assert.equal(TIMED_OUT, 124);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = world({}, {
    run: (id, cmd, a, o = {}) => (cmd === "/bin/true" ? Promise.resolve({ started: true, code: 0 }) : new Promise((_, failed) => {
      o.signal.addEventListener("abort", () => failed(new Error("This operation was aborted")));
      setImmediate(() => t.mock.timers.tick(1000));
    })),
  });
  assert.equal(await main(["--timeout", "1", "--", "sleep", "100"], w.deps), TIMED_OUT);
  assert.match(w.out.join("\n"), /ran past its timeout of 1 seconds and was stopped/);
  assert.ok(kinds(w).includes("stop"));
  assert.equal(w.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  assert.deepEqual(w.released, ["slot"]);
});

test("Ctrl-C stops the sandbox: exit 130 once the command runs, 75 before it", async () => {
  assert.equal(INTERRUPTED, 130);
  let interrupt;
  const w = world({ onSignal: (end) => { interrupt = end; return () => {}; } }, {
    run: (id, cmd, a, o = {}) => (cmd === "/bin/true" ? Promise.resolve({ started: true, code: 0 }) : new Promise((_, failed) => { o.signal.addEventListener("abort", () => failed(new Error("aborted"))); setImmediate(() => interrupt("interrupted")); })),
  });
  assert.equal(await main(["--timeout", "120", "--", "sleep", "100"], w.deps), INTERRUPTED);
  assert.equal(w.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  const early = world({ onSignal: (end) => { interrupt = end; return () => {}; } }, { list: async () => { interrupt("interrupted"); return { sandboxes: [] }; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], early.deps), NOT_STARTED);
  assert.ok(!kinds(early).includes("create"), "no sandbox is made after Ctrl-C");
});

test("Ctrl-C while the sandbox has not answered yet ends the wait: exit 75, the sandbox stopped and the ledger written", async () => {
  let interrupt;
  const w = world({ onSignal: (end) => { interrupt = end; return () => {}; } }, {
    run: (id, cmd, a, o = {}) => new Promise((_, failed) => {
      o.signal.addEventListener("abort", () => failed(new Error("aborted")));
      if (cmd === "/bin/true") setImmediate(() => interrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), NOT_STARTED);
  assert.match(w.out.join("\n"), /not started: interrupted/);
  assert.equal(w.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  assert.deepEqual(w.ledger.map((e) => e.from), ["held", "depot"]);
  assert.deepEqual(w.released, ["slot"]);
});

test("a sandbox that does not answer, or a failed start, is stopped and the run did not start", async () => {
  const w = world({}, { run: async () => { throw new Error("RunCommand: HTTP 503"); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), NOT_STARTED);
  assert.match(w.out.join("\n"), /not started: the sandbox did not answer in 120 seconds/);
  assert.ok(kinds(w).includes("stop"));
  const noid = world({}, { create: async () => ({ sandbox: {} }) });
  assert.equal(await main(["--timeout", "120", "--", "x"], noid.deps), NOT_STARTED);
  assert.match(noid.out.join("\n"), /Depot gave no sandbox id/);
  assert.ok(!kinds(noid).includes("stop"));
  const failed = world({}, { create: async () => { throw new Error("CreateSandbox: HTTP 403"); } });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "x"], failed.deps), NOT_STARTED);
  assert.deepEqual(failed.removed, ["/tmp/s/shop"]);
  assert.deepEqual(failed.released, ["slot"]);
});

test("a create that fails after Depot made the sandbox: found by its name, stopped and in the ledger", async () => {
  const keep = (w, opts) => w.sandboxes.set(ID, { sandboxId: ID, name: opts.name, status: "SANDBOX_STATUS_RUNNING", createdAt: "2026-11-26T10:00:00.000Z", resources: { vcpus: opts.resources.vcpus } });
  const lost = world({}, { create: async (opts) => { keep(lost, opts); throw new Error("CreateSandbox: The operation was aborted due to timeout"); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], lost.deps), NOT_STARTED);
  assert.match(lost.out.join("\n"), /not started: CreateSandbox: The operation was aborted due to timeout/);
  assert.equal(lost.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  assert.deepEqual(lost.ledger.at(-1), { month: "2026-11", id: ID, vcpuSeconds: 63, usd: 0.0031, from: "depot" });
  assert.equal(lost.ledger[0].from, "held");
  assert.equal(lost.out.at(-1), `SANDBOX-RUN: ${ID} stopped; 15.7 s at 4 vCPU, USD 0.0031 by Depot's record`);
  assert.deepEqual(lost.released, ["slot"]);
  // An id that is not one, from a sandbox Depot made: found by its name all the same.
  const odd = world({}, { create: async (opts) => { keep(odd, opts); return { sandbox: { sandboxId: "not an id" } }; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], odd.deps), NOT_STARTED);
  assert.match(odd.out.join("\n"), /Depot gave no sandbox id/);
  assert.equal(odd.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  assert.deepEqual(odd.ledger.map((e) => e.from), ["held", "depot"]);
  // The list cannot be read after the failed create: the run says one may still be running.
  let reads = 0;
  const blind = world({}, { create: async () => { throw new Error("CreateSandbox: HTTP 502"); }, list: async () => { reads += 1; if (reads > 1) throw new Error("down"); return { sandboxes: [] }; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], blind.deps), NOT_STARTED);
  assert.match(blind.out.join("\n"), /not started: CreateSandbox: HTTP 502/);
  assert.match(blind.out.at(-1), /^SANDBOX-RUN: a sandbox named sandbox-run-\d+-[0-9a-f]{8} may still be running: node sandbox-run\.mjs --list/);
  assert.deepEqual(blind.released, ["slot"]);
});

test("a stop that fails is tried again; a sandbox still running after that is named, never passed over", async () => {
  let stops = 0;
  const once = world({}, { stop: async (id) => { stops += 1; if (stops === 1) throw new Error("StopSandbox: HTTP 500"); once.sandboxes.get(id).status = "SANDBOX_STATUS_FINISHED"; return {}; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], once.deps), 0);
  assert.equal(stops, 2);
  assert.match(once.out.at(-1), new RegExp(`^SANDBOX-RUN: ${ID} stopped; Depot's record could not be read`));
  assert.equal(once.ledger.at(-1).from, "most");
  assert.equal(once.ledger.at(-1).vcpuSeconds, (2 + 6) * 60 * 4);
  const stuck = world({}, { stop: async () => { throw new Error("StopSandbox: HTTP 500"); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], stuck.deps), 0);
  assert.equal(stuck.out.at(-1), `SANDBOX-RUN: the sandbox ${ID} may still be running: node sandbox-run.mjs --list, then --stop ${ID}`);
  const blind = world({}, { stop: async () => { throw new Error("down"); }, get: async () => { throw new Error("down"); }, list: async () => { throw new Error("down"); } });
  let reads = 0; // the gate's read works, the ones after do not
  blind.api.list = async () => { reads += 1; if (reads > 1) throw new Error("down"); return { sandboxes: [] }; };
  assert.equal(await main(["--timeout", "120", "--", "x"], blind.deps), 0);
  assert.match(blind.out.at(-1), /may still be running/);
});

test("--list names the sandboxes not stopped; --stop stops one", async () => {
  const w = world();
  w.sandboxes.set("aaaaaa1", { sandboxId: "aaaaaa1", name: "sandbox-run-1", status: "SANDBOX_STATUS_RUNNING", createdAt: "2026-11-26T10:00:00Z", resources: { vcpus: 2 } });
  w.sandboxes.set("bbbbbb2", { sandboxId: "bbbbbb2", status: "SANDBOX_STATUS_FINISHED" });
  assert.equal(await main(["--list"], w.deps), 0);
  assert.deepEqual(w.out, ["aaaaaa1 sandbox-run-1 SANDBOX_STATUS_RUNNING 2026-11-26T10:00:00Z 2 vCPU", "SANDBOX-RUN: 1 sandbox not stopped"]);
  assert.equal(await main(["--stop", "aaaaaa1"], w.deps), 0);
  assert.equal(w.sandboxes.get("aaaaaa1").status, "SANDBOX_STATUS_FINISHED");
  const failing = world({}, { stop: async () => { throw new Error("StopSandbox: HTTP 404"); } });
  assert.equal(await main(["--stop", "aaaaaa1"], failing.deps), 1);
});

test("a repository that is not on the upload list is not copied, scanned or sent", async () => {
  const w = world({ permit: () => ({ ok: false, key: "github.com/some-org/shop-data", list: "/state/upload-allowed.txt" }) });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), NOT_STARTED);
  assert.deepEqual(kinds(w), ["api", "slot", "list"]);
  assert.match(w.out.join("\n"), /^SANDBOX-RUN: not started: github\.com\/some-org\/shop-data is not on the upload list \(\/state\/upload-allowed\.txt\)/);
  assert.deepEqual(w.released, ["slot"]);
  // A run with no upload needs no place on the list.
  const none = world({ permit: () => { throw new Error("not asked"); } });
  assert.equal(await main(["--timeout", "120", "--", "node", "-v"], none.deps), 0);
});

test("a data-shaped file the list does not name stops the upload before the scan, and the copy is removed", async () => {
  const w = world({ dataFiles: () => ["fixtures/prices.csv", "exports/customers.xlsx", "db/dump.sql"] });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "npm", "test"], w.deps), NOT_STARTED);
  assert.ok(!kinds(w).some((k) => k === "scan" || k === "create"));
  assert.deepEqual(w.removed, ["/tmp/s/shop"]);
  assert.match(w.out.join("\n"), /^SANDBOX-RUN: not started: the upload holds 2 data-shaped files the upload list does not name \(exports\/customers\.xlsx; db\/dump\.sql\)/);
  // Six of them: five are shown and the rest is marked.
  const many = world({ dataFiles: () => ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv", "f.csv"] });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "x"], many.deps), NOT_STARTED);
  assert.match(many.out.join("\n"), /holds 6 data-shaped files .*\(a\.csv; b\.csv; c\.csv; d\.csv; e\.csv; \.\.\.\)/);
});

test("an upload of a subfolder: its data-shaped files are named from the repository's top", async () => {
  const sub = { stage: () => ({ dir: "/tmp/s/src", prefix: "src/", remove: () => {} }), dataFiles: () => ["data/customers.csv"] };
  const list = (data) => ({ permit: () => ({ ok: true, key: "github.com/some-org/shop", list: "/state/upload-allowed.txt", data }) });
  // A folder "data/" at the top of the repository is another folder than "src/data/".
  const other = world({ ...sub, ...list(["data/"]) });
  assert.equal(await main(["--timeout", "120", "--push", "src", "--", "x"], other.deps), NOT_STARTED);
  assert.ok(!kinds(other).includes("create"));
  assert.match(other.out.join("\n"), /holds 1 data-shaped file the upload list does not name \(src\/data\/customers\.csv\)/);
  for (const named of [["src/data/"], ["src/data/customers.csv"], ["src/"]]) {
    const w = world({ ...sub, ...list(named) });
    assert.equal(await main(["--timeout", "120", "--push", "src", "--", "x"], w.deps), 0, named[0]);
  }
  // The same file with the whole repository uploaded.
  const top = world({ stage: () => ({ dir: "/tmp/s/shop", prefix: "", remove: () => {} }), dataFiles: () => ["src/data/customers.csv"], ...list(["src/data/"]) });
  assert.equal(await main(["--timeout", "120", "--push", ".", "--", "x"], top.deps), 0);
});

test("a real subfolder with a data file: stopped under its real path, passed when that path is named", async () => {
  const { root, dir, git } = repo();
  try {
    mkdirSync(join(dir, "src", "data"), { recursive: true });
    mkdirSync(join(dir, "data"));
    writeFileSync(join(dir, "src", "data", "customers.csv"), "a,b\n");
    writeFileSync(join(dir, "data", "prices.csv"), "a,b\n");
    git("add", "-A");
    git("commit", "-q", "-m", "data");
    const run = async (data) => {
      const w = world({ stage, dataFiles, permit: () => ({ ok: true, key: "k", list: "/state/upload-allowed.txt", data }) });
      return { code: await main(["--timeout", "120", "--push", join(dir, "src"), "--", "x"], w.deps), w };
    };
    const stopped = await run(["data/"]);
    assert.equal(stopped.code, NOT_STARTED);
    assert.match(stopped.w.out.join("\n"), /\(src\/data\/customers\.csv\)/);
    assert.equal((await run(["src/data/"])).code, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The Connect wire: what goes to Depot and how its answers are read, with fetch replaced.
test("the API client: the key only in the header, Connect frames in and out, an error frame is an error", async () => {
  assert.equal(CALL_SECONDS, 60);
  const sent = [];
  const frame = (obj, flag = 0) => { const e = envelope(obj); e[0] = flag; return e; };
  const answers = {
    ListSandboxes: () => new Response(JSON.stringify({ sandboxes: [] }), { status: 200 }),
    RunCommand: () => new Response(Buffer.concat([frame({ started: { cmdId: "c" } }), frame({ stdout: { data: Buffer.from("hi\n").toString("base64") } }), frame({ stderr: { data: Buffer.from("warn\n").toString("base64") } }), frame({ finished: {} }), frame({}, 2)]), { status: 200 }),
    WriteFile: () => new Response(frame({ error: { code: "permission_denied", message: "no" } }, 2), { status: 200 }),
    StopSandbox: () => new Response('{"code":"not_found","message":"no such sandbox"}', { status: 404 }),
  };
  const f = async (url, init) => { const method = url.slice(url.lastIndexOf("/") + 1); sent.push({ url, method, init }); return answers[method](); };
  const api = client("sekrit", f);
  assert.deepEqual(await api.list(), { sandboxes: [] });
  const got = [];
  assert.deepEqual(await api.run("abcdef1", "/bin/bash", ["-c", "x"], { cwd: "/w", out: (s, b) => got.push(`${s}:${b}`) }), { started: true, code: 0 });
  assert.deepEqual(got, ["stdout:hi\n", "stderr:warn\n"]);
  await assert.rejects(api.write("abcdef1", "/tmp/x", Buffer.alloc(3 << 20)), /WriteFile: permission_denied no/);
  await assert.rejects(api.stop("abcdef1"), /StopSandbox: HTTP 404/);
  for (const s of sent) {
    assert.equal(s.init.headers.Authorization, "Bearer sekrit");
    assert.ok(!String(s.init.body).includes("sekrit"), "the key is never in a body");
    assert.match(s.url, /^https:\/\/api\.depot\.dev\/depot\.sandbox\.v1\.SandboxService\//);
  }
  // The command's frame: id, program, arguments and folder, and nothing else.
  const body = sent.find((s) => s.method === "RunCommand").init.body;
  assert.deepEqual(frames()(body)[0].msg, { sandbox: { id: "abcdef1" }, cmd: "/bin/bash", args: ["-c", "x"], cwd: "/w" });
  // A 3 MiB upload goes as an init frame and three data frames of 1 MiB.
  const parts = frames()(sent.find((s) => s.method === "WriteFile").init.body);
  assert.deepEqual(parts[0].msg, { init: { sandbox: { id: "abcdef1" }, path: "/tmp/x", createDirectories: true } });
  assert.equal(parts.length, 4);
});

test("frames split anywhere are read whole", async () => {
  const bytes = Buffer.concat([envelope({ a: 1 }), envelope({ b: "two" })]);
  const read = frames();
  const got = [];
  for (const b of bytes) got.push(...read(Buffer.from([b])));
  assert.deepEqual(got.map((g) => g.msg), [{ a: 1 }, { b: "two" }]);
});

test("a --vet folder lies under the vetting folder and holds the probe; anything else is refused", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-run-vet-"));
  try {
    const vetting = join(root, "vetting");
    const good = join(vetting, "tool-1.0.0", "sandbox");
    mkdirSync(good, { recursive: true });
    writeFileSync(join(good, "sandbox-probe.sh"), "#!/bin/bash\n");
    assert.equal(vetFolder(good, vetting), good);
    // A repository of ours, the vetting folder itself, a sibling with a lookalike name, a
    // link out of it and a missing folder.
    const repoDir = join(root, "shop");
    mkdirSync(repoDir);
    writeFileSync(join(repoDir, "sandbox-probe.sh"), "#!/bin/bash\n");
    assert.throws(() => vetFolder(repoDir, vetting), /must lie under/);
    writeFileSync(join(vetting, "sandbox-probe.sh"), "#!/bin/bash\n");
    assert.throws(() => vetFolder(vetting, vetting), /must lie under/);
    mkdirSync(join(root, "vetting-other"));
    writeFileSync(join(root, "vetting-other", "sandbox-probe.sh"), "#!/bin/bash\n");
    assert.throws(() => vetFolder(join(root, "vetting-other"), vetting), /must lie under/);
    symlinkSync(repoDir, join(vetting, "link"));
    assert.throws(() => vetFolder(join(vetting, "link"), vetting), /must lie under/);
    assert.throws(() => vetFolder(join(vetting, "missing"), vetting), /must exist under/);
    const noProbe = join(vetting, "empty");
    mkdirSync(noProbe);
    assert.throws(() => vetFolder(noProbe, vetting), /must hold sandbox-probe\.sh/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the stop handlers stay until the sandbox is stopped and in the ledger; SIGHUP is one of them", async () => {
  assert.deepEqual([...SIGNALS], ["SIGINT", "SIGTERM", "SIGHUP"]);
  const order = [];
  const w = world({ onSignal: () => () => order.push("unhook"), record: (e) => order.push(`record:${e.from}`) }, {});
  const stop = w.api.stop;
  w.api.stop = async (id) => { order.push("stop"); return stop(id); };
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), 0);
  assert.deepEqual(order, ["record:held", "stop", "record:depot", "unhook"]);
});

test("the wait for a new sandbox checks its limit before each try: none starts after it", async () => {
  const tries = [];
  const w = world({ now: () => w.clock, wait: async () => { w.clock += 50000; } }, {
    run: async (id, cmd, a, o = {}) => { if (cmd === "/bin/true") { tries.push(w.clock); return { started: true, code: 1 }; } return { started: true, code: 0 }; },
  });
  w.clock = 0;
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), NOT_STARTED);
  assert.match(w.out.join("\n"), /did not answer in 120 seconds/);
  assert.deepEqual(tries, [0, 50000, 100000], "no try starts after the limit");
});

test("a create that fails and whose sandbox is not listed: asked three times, then named, and its most held in the ledger", async () => {
  assert.equal(NAME_LOOKUPS, 3);
  let lists = 0;
  const w = world({}, { create: async () => { throw new Error("CreateSandbox: The operation was aborted due to timeout"); }, list: async () => { lists += 1; return { sandboxes: [] }; } });
  assert.equal(await main(["--timeout", "120", "--", "x"], w.deps), NOT_STARTED);
  assert.equal(lists, 1 + 3, "the gate's read, then three lookups by name");
  assert.match(w.out.join("\n"), /not started: CreateSandbox: The operation was aborted due to timeout/);
  assert.match(w.out.at(-1), /^SANDBOX-RUN: a sandbox named sandbox-run-\d+-[0-9a-f]{8} may still be running/);
  assert.equal(w.ledger.length, 1);
  assert.match(w.ledger[0].id, /^name:sandbox-run-\d+-[0-9a-f]{8}$/);
  assert.equal(w.ledger[0].from, "held");
  assert.equal(w.ledger[0].vcpuSeconds, (2 + 6) * 60 * 4);
  // Listed at the second lookup: found, stopped, and Depot's record replaces the held line.
  let n = 0;
  const late = world({}, { create: async (opts) => { late.pending = opts; throw new Error("CreateSandbox: HTTP 502"); } });
  const list = late.api.list;
  late.api.list = async () => { n += 1; if (n === 3) late.sandboxes.set(ID, { sandboxId: ID, name: late.pending.name, status: "SANDBOX_STATUS_RUNNING", createdAt: "2026-11-26T10:00:00.000Z", resources: { vcpus: 4 } }); return list(); };
  assert.equal(await main(["--timeout", "120", "--", "x"], late.deps), NOT_STARTED);
  assert.equal(late.sandboxes.get(ID).status, "SANDBOX_STATUS_FINISHED");
  assert.deepEqual(late.ledger.map((e) => [e.id, e.from]), [[ID, "held"], [ID, "depot"]]);
});

test("once the ledger holds a run's most, its place holds nothing: the month's check counts it once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-run-slots-"));
  try {
    const alive = () => true;
    const a = takeSlot(dir, { pid: 601, alive, cost: 1920 });
    assert.equal(takeSlot(dir, { pid: 602, alive, cost: 10 }).reserved, 1920);
    a.up(true);
    assert.equal(takeSlot(dir, { pid: 603, alive, cost: 10 }).reserved, 10, "only 602's place");
    // A run whose ledger line could not be written keeps its figure in its place.
    const b = takeSlot(dir, { pid: 604, alive, cost: 2520 });
    b.up(false);
    assert.equal(takeSlot(dir, { pid: 605, alive, cost: 10 }).reserved, 10 + 10 + 2520);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // main marks its place as in the ledger only when the held line was written.
  const failing = world({ record: () => { throw new Error("EACCES"); } });
  assert.equal(await main(["--timeout", "120", "--", "x"], failing.deps), 0);
  assert.deepEqual(failing.calls.find((c) => c[0] === "up"), ["up", "not in the ledger"]);
});

test("under its old name a run with no --type stays small, as boat-run's was", async () => {
  const { oldDefaults } = await import("../plugins/cookbook/skills/cookbook/scripts/boat-run.mjs");
  assert.deepEqual(oldDefaults(["--timeout", "7200", "--", "npm", "test"]), ["--type", "small", "--timeout", "7200", "--", "npm", "test"]);
  assert.equal(gate(parseArgs(oldDefaults(["--timeout", "7200", "--", "x"])), seen()), null);
  for (const kept of [["--type", "large", "--timeout", "60", "--", "x"], ["--list"], ["--stop", "abcdef1"]]) assert.deepEqual(oldDefaults(kept), kept);
  // A --type after -- belongs to the command, not to the run.
  assert.deepEqual(oldDefaults(["--timeout", "60", "--", "node", "--type", "x"]).slice(0, 2), ["--type", "small"]);
});

test("--claude: a flag of a run, never with --vet", async () => {
  assert.equal(args("--timeout", "60", "--claude", "--", "claude", "-p").claude, true);
  assert.equal(args("--timeout", "60", "--claude", "--push", ".", "--", "x").push, ".");
  assert.match(args("--timeout", "60", "--claude", "--vet", "/v", "--", "bash", "sandbox-probe.sh").error, /never goes with --vet/);
  assert.equal(CLAUDE_KEY, "claude-depot");
  assert.equal(CLAUDE_VAR, "CLAUDE_CODE_OAUTH_TOKEN");
});

test("the token is masked in output that comes in pieces, split anywhere", async () => {
  const secret = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz";
  const text = `start ${secret} middle ${secret}${secret} end`;
  for (let size = 1; size <= text.length; size += 3) {
    const got = [];
    const m = masker(secret, (b) => got.push(b));
    for (let i = 0; i < text.length; i += size) m.push(Buffer.from(text.slice(i, i + size)));
    m.flush();
    const all = Buffer.concat(got).toString();
    assert.equal(all, `start ${MASK} middle ${MASK}${MASK} end`, `pieces of ${size}`);
  }
  const plain = [];
  const none = masker(null, (s, b) => plain.push(b ?? s));
  none.push(Buffer.from("x"));
  assert.equal(plain.length, 1);
  // Bytes that are not UTF-8 pass as they came.
  const raw = [];
  const m = masker(secret, (b) => raw.push(b));
  m.push(Buffer.from([0xff, 0xfe, 0x41]));
  m.flush();
  assert.deepEqual([...Buffer.concat(raw)], [0xff, 0xfe, 0x41]);
});

test("--claude: the token goes with the command only, masked on the way back; without the key nothing starts", async () => {
  const secret = "sk-ant-oat01-token-for-depot-0123456789";
  const runs = [];
  const w = world({ claudeKey: async () => secret }, {
    run: async (id, cmd, a, o = {}) => {
      if (cmd === "/bin/true") return { started: true, code: 0 };
      runs.push({ a1: a[1], env: o.env });
      if (a[1]?.startsWith("mkdir")) return { started: true, code: 0 };
      o.out?.("stdout", Buffer.from(`said ${secret.slice(0, 10)}`));
      o.out?.("stdout", Buffer.from(`${secret.slice(10)} done\n`));
      return { started: true, code: 0 };
    },
  });
  assert.equal(await main(["--timeout", "120", "--claude", "--push", ".", "--", "claude", "-p"], w.deps), 0);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].env, undefined, "the unpack step gets no token");
  assert.deepEqual(runs[1].env, { CLAUDE_CODE_OAUTH_TOKEN: secret });
  assert.ok(w.out.includes(`stdout: said ${MASK} done`), w.out.join("|"));
  assert.ok(!w.out.join("\n").includes(secret));
  assert.ok(!("env" in w.calls.find((c) => c[0] === "create")[1]), "the sandbox itself gets no variable");

  const plain = world({ claudeKey: async () => { throw new Error("must not be read"); } });
  assert.equal(await main(["--timeout", "120", "--", "node", "-v"], plain.deps), 0);

  for (const claudeKey of [async () => { throw new Error("locked"); }, async () => "", async () => undefined]) {
    const none = world({ claudeKey });
    assert.equal(await main(["--timeout", "120", "--claude", "--", "claude", "-p"], none.deps), NOT_STARTED);
    assert.match(none.out.join("\n"), /the key claude-depot could not be read/);
    assert.ok(!kinds(none).includes("create"));
  }
});

test("takeSlot treats an empty peer slot file as LIMITS.runVcpuSeconds instead of 0 and cleans orphaned .tmp-run files", () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-slot-empty-"));
  try {
    writeFileSync(join(dir, "run-999999-empty"), "");
    writeFileSync(join(dir, ".tmp-run-888888-dead"), "100");
    writeFileSync(join(dir, ".tmp-run-999999-live"), "100");
    const slot = takeSlot(dir, { pid: 12345, alive: (pid) => pid === 999999, cost: 100 });
    assert.ok(slot);
    assert.equal(slot.reserved, LIMITS.runVcpuSeconds);
    const files = readdirSync(dir);
    assert.ok(!files.includes(".tmp-run-888888-dead"), "orphaned temp file of dead pid is removed");
    assert.ok(files.includes(".tmp-run-999999-live"), "live pid temp file is untouched");
    slot.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeSpineReport(over = {}) {
  const base = {
    schemaVersion: 1,
    verdict: "pass",
    exitCode: 0,
    startedAt: "2026-12-15T11:00:00.000Z",
    finishedAt: "2026-12-15T11:00:01.000Z",
    durationMs: 1000,
    targetDir: "/v/sandbox",
    staging: { entriesCopied: 4, bytesCopied: 512, skippedVcsDirs: [], readOnlyMount: true },
    preRun: {
      status: "pass",
      age: { status: "skipped", minAgeHours: 24, checkedAt: "2026-12-15T11:00:00.000Z", packages: [] },
      manifest: { status: "pass", manifests: ["package.json"], lockfiles: ["package-lock.json"], uninspectedLockfiles: [], lifecycleScripts: [], lockfilePackagesCount: 1, lockfileMissingIntegrity: [], lockfileInstallScriptPackages: [], suspiciousResolvedUrls: [], dataShapedFiles: [], errors: [] },
      gitleaks: { status: "pass", findingsCount: 0, allowedCount: 0, filesScanned: 3, scannedNodeModulesCopy: true, findings: [] },
      osv: { status: "pass", packagesScanned: 1, vulnerabilitiesCount: 0, findings: [] },
    },
    sandbox: {
      status: "pass",
      backend: "docker",
      image: SPINE_VET_IMAGE,
      network: false,
      containerUser: SPINE_VET_CONTAINER_USER,
      hardeningVerified: true,
      hardeningBoundary: "direct-docker-verified",
      exitCode: 0,
      timedOut: false,
      aborted: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 400,
      stdout: "SANDBOX left-pad | Spine rootless (network=none, uid=65534) | node v26.15.0 | install exit 0 | start exit 0 (left-pad --version)\nSANDBOX start output: left-pad 1.0.0\n",
      stderr: "",
      artifacts: {},
    },
    reasons: [],
  };
  return {
    ...base,
    ...over,
    staging: { ...base.staging, ...(over.staging ?? {}) },
    preRun: { ...base.preRun, ...(over.preRun ?? {}) },
    sandbox: { ...base.sandbox, ...(over.sandbox ?? {}) },
  };
}

test("--vet defaults to Spine primary backend, validates Spine-vet flags, and rejects mis-scoped backend flags", () => {
  const def = args("--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad");
  assert.equal(def.backend, "spine");
  const depot = args("--backend", "depot", "--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad");
  assert.equal(depot.backend, "depot");
  const full = args(
    "--type", "small", "--timeout", "900", "--vet", "sandbox",
    "--published-at", "2026-12-01T00:00:00Z", "--pkg-name", "@scope/demo", "--pkg-version", "1.2.3",
    "--include-trivy", "--allow-install-scripts",
    "--", "bash", "sandbox-probe.sh", "@scope/demo",
  );
  assert.equal(full.backend, "spine");
  assert.equal(full.publishedAt, "2026-12-01T00:00:00Z");
  assert.equal(full.pkgName, "@scope/demo");
  assert.equal(full.pkgVersion, "1.2.3");
  assert.equal(full.includeTrivy, true);
  assert.equal(full.allowInstallScripts, true);

  assert.match(args("--backend", "bogus", "--timeout", "60", "--", "x").error, /--backend is spine or depot/);
  assert.match(args("--backend", "spine", "--timeout", "60", "--push", ".", "--", "npm", "test").error, /--backend spine is for --vet only/);
  assert.match(args("--published-at", "2026-12-01T00:00:00Z", "--timeout", "60", "--", "x").error, /require --vet on the Spine backend/);
  assert.match(args("--backend", "depot", "--include-trivy", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /require --vet on the Spine backend/);
  assert.match(args("--pkg-name", "left-pad", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /require --published-at/);
  assert.match(args("--pkg-version", "1.0.0", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /require --published-at/);
  assert.match(args("--published-at", "not-a-date", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /ISO-8601/);
  assert.match(args("--timeout", String(SPINE_VET_MAX_TIMEOUT + 1), "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /at most 3600 seconds/);
});

test("parseVetProbeCommand, buildSanitizedSpineEnv, and buildSpineVetArgs enforce strict offline non-secret invariants", () => {
  assert.deepEqual(parseVetProbeCommand(["bash", "sandbox-probe.sh", "@scope/pkg-1.0"]), { kind: "pkg", pkg: "@scope/pkg-1.0" });
  assert.deepEqual(parseVetProbeCommand(["bash", "sandbox-probe.sh", "--cmd", "true", "./jj --version"]), { kind: "cmd", installCmd: "true", startCmd: "./jj --version" });
  for (const bad of [
    ["bash", "sandbox-probe.sh"],
    ["bash", "sandbox-probe.sh", "pkg;rm -rf /"],
    ["bash", "sandbox-probe.sh", "../escape"],
    ["bash", "sandbox-probe.sh", "--cmd"],
    ["bash", "sandbox-probe.sh", "--cmd", "true"],
    ["bash", "sandbox-probe.sh", "--cmd", "true", "   "],
    ["bash", "sandbox-probe.sh", "--cmd", "echo a\nb", "echo ok"],
    ["bash", "sandbox-probe.sh", "--cmd", "true", "a\0b"],
    ["bash", "sandbox-probe.sh", "a", "b"],
  ]) {
    assert.ok(parseVetProbeCommand(bad).error, JSON.stringify(bad));
  }

  const sanitized = buildSanitizedSpineEnv({
    PATH: "/usr/bin:/bin",
    HOME: "/home/agent",
    XDG_RUNTIME_DIR: "/run/user/1002",
    DEPOT_TOKEN: "secret1",
    GITHUB_TOKEN: "secret2",
    CLAUDE_CODE_OAUTH_TOKEN: "secret3",
    AWS_SECRET_ACCESS_KEY: "secret4",
    ANTHROPIC_API_KEY: "secret5",
    OPENAI_API_KEY: "secret6",
    GEMINI_API_KEY: "secret7",
  });
  assert.equal(sanitized.PATH, "/usr/bin:/bin");
  assert.equal(sanitized.XDG_RUNTIME_DIR, "/run/user/1002");
  for (const leaked of ["DEPOT_TOKEN", "GITHUB_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "AWS_SECRET_ACCESS_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"]) {
    assert.equal(Object.hasOwn(sanitized, leaked), false, `${leaked} must never reach Spine vetting subprocess`);
  }

  const run = args("--type", "small", "--timeout", "900", "--vet", "sandbox", "--published-at", "2026-12-01T00:00:00Z", "--include-trivy", "--", "bash", "sandbox-probe.sh", "left-pad");
  const spineArgs = buildSpineVetArgs(run, "/v/sandbox", parseVetProbeCommand(run.command));
  assert.ok(!spineArgs.includes("--network"), "Spine vetting args must NEVER enable --network");
  assert.ok(spineArgs.includes("--json"));
  assert.ok(spineArgs.includes("--published-at"));
  assert.ok(!spineArgs.includes("--no-publish-age"));
  assert.ok(spineArgs.includes("--include-trivy"));
  assert.equal(spineArgs[spineArgs.indexOf("--image") + 1], SPINE_VET_IMAGE);
  assert.equal(spineArgs.at(-1), SPINE_VET_PROBE_SCRIPT);
  assert.ok(Buffer.byteLength(SPINE_VET_PROBE_SCRIPT, "utf8") < 4096, "probe command must stay under Spine MAX_VETTING_COMMAND_BYTES");

  // Verify the inline JS inside SPINE_VET_PROBE_SCRIPT parses cleanly under node --check.
  const body = SPINE_VET_PROBE_SCRIPT.replace(/^node -e '/, "").replace(/'$/, "");
  const check = spawnSync(process.execPath, ["--input-type=commonjs", "--check"], { input: body, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("validateSpineVetReport enforces fail-closed invariants on every verdict and hardening field", () => {
  assert.deepEqual(validateSpineVetReport(makeSpineReport(), 0), { ok: true, exitCode: 0, reason: "" });
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "fail", exitCode: 1, reasons: ["gitleaks: 1 secret"] }), 1).exitCode, 1);
  // Confirmed fail overrides a bogus exit 0.
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "fail", exitCode: 1 }), 0).exitCode, 1);
  // Remote backend with remote-daemon-policy passes cleanly.
  assert.deepEqual(
    validateSpineVetReport(makeSpineReport({ sandbox: { backend: "remote", hardeningVerified: false, hardeningBoundary: "remote-daemon-policy" } }), 0),
    { ok: true, exitCode: 0, reason: "" },
  );
  // Any broken isolation invariant on a claimed pass fails closed with exit 1 + hardeningViolation (needs owner review, never retryable NOT_STARTED).
  for (const broken of [
    makeSpineReport({ sandbox: { network: true } }),
    makeSpineReport({ sandbox: { containerUser: "0:0" } }),
    makeSpineReport({ staging: { readOnlyMount: false } }),
    makeSpineReport({ sandbox: { image: "node:latest" } }),
    makeSpineReport({ sandbox: { backend: "custom" } }),
    makeSpineReport({ sandbox: { backend: "docker", hardeningVerified: false } }),
    makeSpineReport({ sandbox: { backend: "remote", hardeningBoundary: "custom-executor" } }),
  ]) {
    const v = validateSpineVetReport(broken, 0);
    assert.equal(v.ok, false);
    assert.equal(v.exitCode, 1, JSON.stringify(v));
    assert.equal(v.hardeningViolation, true, JSON.stringify(v));
    assert.match(v.reason, /hardening contradiction/);
  }
  // Isolation violations take precedence even when the container timed out or returned no-result.
  const timedOutUnhardened = validateSpineVetReport(
    makeSpineReport({ verdict: "no-result", exitCode: TIMED_OUT, sandbox: { status: "no-result", backend: "docker", network: true, timedOut: true } }),
    TIMED_OUT,
  );
  assert.equal(timedOutUnhardened.ok, false);
  assert.equal(timedOutUnhardened.exitCode, 1);
  assert.equal(timedOutUnhardened.hardeningViolation, true);
  // Pre-launch setup failure (container never ran: hardeningBoundary="none", exitCode=null) is retryable NOT_STARTED (75), not a hardening contradiction.
  const noSocket = validateSpineVetReport(
    makeSpineReport({
      verdict: "no-result",
      exitCode: NOT_STARTED,
      sandbox: { status: "no-result", backend: "docker", hardeningVerified: false, hardeningBoundary: "none", exitCode: null },
      reasons: ["sandbox: rootless Docker socket not configured"],
    }),
    NOT_STARTED,
  );
  assert.equal(noSocket.ok, false);
  assert.equal(noSocket.exitCode, NOT_STARTED);
  assert.equal(noSocket.hardeningViolation, undefined);
  // Non-isolation report contradictions fail closed with NOT_STARTED (75).
  for (const broken of [
    makeSpineReport({ preRun: { status: "no-result" } }),
    makeSpineReport({ sandbox: { status: "no-result" } }),
    makeSpineReport({ sandbox: { exitCode: 1 } }),
    makeSpineReport({ exitCode: 75 }),
  ]) {
    const v = validateSpineVetReport(broken, 0);
    assert.equal(v.ok, false);
    assert.equal(v.exitCode, NOT_STARTED, JSON.stringify(v));
  }
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "no-result", exitCode: 124, sandbox: { timedOut: true } }), 124).exitCode, TIMED_OUT);
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "no-result", exitCode: 130, sandbox: { aborted: true } }), 130).exitCode, INTERRUPTED);
  assert.equal(validateSpineVetReport(null, 0).exitCode, NOT_STARTED);
  assert.equal(validateSpineVetReport(null, 124).exitCode, TIMED_OUT);
});

test("--vet primary Spine path: zero Depot calls, propagates pass/fail/no-result/timeout cleanly without silent Depot fallback", async () => {
  const noDepot = {
    key: async () => { throw new Error("depot-org key must not be read for Spine --vet"); },
    api: () => { throw new Error("Depot API must not be called for Spine --vet"); },
    slot: () => { throw new Error("Depot slot must not be taken for Spine --vet"); },
    record: () => { throw new Error("Depot ledger must not be written for Spine --vet"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
  };

  // Pass path: emits sanitized SANDBOX lines + SANDBOX-RUN: spinevet... stopped; matching pinned-sandbox.sh.
  const seenInvocations = [];
  const passWorld = world({
    ...noDepot,
    spineVet: async (scriptPath, spineArgs, opts) => {
      seenInvocations.push({ scriptPath, spineArgs, opts });
      return { exitCode: 0, stdout: JSON.stringify(makeSpineReport()), stderr: "" };
    },
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], passWorld.deps), 0);
  assert.equal(seenInvocations.length, 1);
  assert.equal(seenInvocations[0].scriptPath, "/spine/scripts/spine-vet-sandbox.mjs");
  assert.ok(!seenInvocations[0].spineArgs.includes("--network"));
  assert.match(passWorld.out.join("\n"), /SANDBOX left-pad \| Spine rootless/);
  assert.match(passWorld.out.join("\n"), /SANDBOX spine pre-run \(pass\)/);
  assert.match(passWorld.out.at(-1), /^SANDBOX-RUN: spinevet[0-9a-f]{8} stopped; .* USD 0\.0000$/);

  // Fail path (finding): stops install with exit 1 and never calls Depot.
  const failWorld = world({
    ...noDepot,
    spineVet: async () => ({ exitCode: 1, stdout: JSON.stringify(makeSpineReport({ verdict: "fail", exitCode: 1, reasons: ["gitleaks: 1 secret finding(s)"] })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], failWorld.deps), 1);
  assert.match(failWorld.out.at(-1), /verdict=fail.*gitleaks/);

  // Missing Spine CLI: fails closed with exit 75 and names explicit --backend depot warm backup.
  const missingWorld = world({ ...noDepot, resolveSpineVetScript: () => null });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], missingWorld.deps), NOT_STARTED);
  assert.match(missingWorld.out.join("\n"), /not started: no result.*--backend depot/);

  // Unhardened claimed pass (network=true): fails closed with exit 1 + needs owner review (never NOT_STARTED / --backend depot).
  const unhardenedWorld = world({
    ...noDepot,
    spineVet: async () => ({ exitCode: 0, stdout: JSON.stringify(makeSpineReport({ sandbox: { network: true } })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], unhardenedWorld.deps), 1);
  assert.match(unhardenedWorld.out.join("\n"), /hardening contradiction \(network was not disabled\): needs owner review/);
  assert.doesNotMatch(unhardenedWorld.out.join("\n"), /--backend depot/);

  // Timeout: returns 124.
  const timeoutWorld = world({
    ...noDepot,
    spineVet: async () => ({ exitCode: TIMED_OUT, stdout: JSON.stringify(makeSpineReport({ verdict: "no-result", exitCode: TIMED_OUT, sandbox: { status: "no-result", timedOut: true } })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], timeoutWorld.deps), TIMED_OUT);

  // Interrupt: returns 130 even if the child exits with code 1 after SIGTERM.
  let triggerInterrupt;
  const interruptWorld = world({
    ...noDepot,
    onSignal: (end) => { triggerInterrupt = end; return () => {}; },
    spineVet: async (_script, _args, opts) => new Promise((resolve) => {
      opts.signal.addEventListener("abort", () => resolve({ exitCode: 1, stdout: "", stderr: "" }));
      setImmediate(() => triggerInterrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], interruptWorld.deps), INTERRUPTED);
  assert.match(interruptWorld.out.join("\n"), /SANDBOX-RUN: interrupted/);
  assert.match(interruptWorld.out.at(-1), /^SANDBOX-RUN: spinevet[0-9a-f]{8} stopped; interrupted$/);

  // Interrupt escalated to SIGKILL warns that the container may still be running and returns 130.
  let triggerSigkillInterrupt;
  const sigkillInterruptWorld = world({
    ...noDepot,
    onSignal: (end) => { triggerSigkillInterrupt = end; return () => {}; },
    spineVet: async (_script, _args, opts) => new Promise((resolve) => {
      opts.signal.addEventListener("abort", () => resolve({ exitCode: null, signal: "SIGKILL", forceKilled: true, stdout: "", stderr: "" }));
      setImmediate(() => triggerSigkillInterrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], sigkillInterruptWorld.deps), INTERRUPTED);
  assert.match(sigkillInterruptWorld.out.join("\n"), /interrupted; the Spine vetting container may still be running/);

  // Interrupt after a hardening violation report surfaces exit 1 (needs owner review) instead of masking it as 130.
  let triggerHardeningInterrupt;
  const hardeningInterruptWorld = world({
    ...noDepot,
    onSignal: (end) => { triggerHardeningInterrupt = end; return () => {}; },
    spineVet: async (_script, _args, opts) => new Promise((resolve) => {
      opts.signal.addEventListener("abort", () => resolve({
        exitCode: 130,
        stdout: JSON.stringify(makeSpineReport({ verdict: "no-result", exitCode: 130, sandbox: { status: "no-result", network: true, aborted: true } })),
        stderr: "",
      }));
      setImmediate(() => triggerHardeningInterrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], hardeningInterruptWorld.deps), 1);
  assert.match(hardeningInterruptWorld.out.join("\n"), /hardening contradiction \(network was not disabled\): needs owner review/);
});

test("resolveSpineVetScript ignores symlinks and missing paths; detectSpineShadowVettingConfig requires matching profile", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-spine-resolve-"));
  try {
    const real = join(dir, "real.mjs");
    const link = join(dir, "link.mjs");
    writeFileSync(real, "// ok\n");
    symlinkSync(real, link);
    assert.equal(resolveSpineVetScript([join(dir, "missing.mjs"), link]), null, "symlinks must not be accepted as Spine vetting CLI");
    assert.equal(resolveSpineVetScript([link, real]), real);
    assert.equal(detectSpineShadowVettingConfig({ socketPath: join(dir, "none.sock"), snapshotDir: dir, policyPath: real }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SPINE_VET_PROBE_SCRIPT fails closed (exit 3) when a package has no runnable bin or --cmd has no start command", { skip: process.platform === "win32" }, () => {
  const ws = mkdtempSync(join(tmpdir(), "spine-probe-nobin-"));
  try {
    mkdirSync(join(ws, "node_modules", "no-bin-pkg"), { recursive: true });
    writeFileSync(join(ws, "node_modules", "no-bin-pkg", "package.json"), JSON.stringify({ name: "no-bin-pkg", version: "1.0.0" }));
    const body = SPINE_VET_PROBE_SCRIPT.replace(/^node -e '/, "").replace(/'$/, "").replaceAll("/workspace", ws);
    const noBin = spawnSync(process.execPath, ["-e", body], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, VET_MODE: "pkg", VET_PACKAGE: "no-bin-pkg" },
    });
    assert.equal(noBin.status, 3, noBin.stdout + noBin.stderr);
    assert.match(noBin.stdout, /start exit none \(no result: no runnable bin\)/);
    assert.ok(SPINE_VET_PROBE_SCRIPT.includes("SANDBOX files outside /tmp: not measured (enforced read-only rootfs and /workspace:ro)"));
    assert.match(noBin.stdout, /SANDBOX files outside \/tmp: not measured \(enforced read-only rootfs/);
    assert.match(noBin.stdout, /SANDBOX processes left running: (?:not measured|\d+)/);

    const noStart = spawnSync(process.execPath, ["-e", body], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, VET_MODE: "cmd", VET_INSTALL_CMD: "true", VET_START_CMD: "" },
    });
    assert.equal(noStart.status, 3, noStart.stdout + noStart.stderr);
    assert.match(noStart.stdout, /start exit none \(no result: no start command\)/);

    // Long scoped package names must not truncate `| install exit ... | start exit ...` on the header line.
    const longPkg = "@very-long-scope-name-for-testing/typescript-language-server-super-long-package-name";
    mkdirSync(join(ws, "node_modules", longPkg), { recursive: true });
    writeFileSync(join(ws, "node_modules", longPkg, "package.json"), JSON.stringify({ name: longPkg, version: "1.0.0" }));
    const longRes = spawnSync(process.execPath, ["-e", body], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, VET_MODE: "pkg", VET_PACKAGE: longPkg },
    });
    assert.equal(longRes.status, 3, longRes.stdout + longRes.stderr);
    const header = longRes.stdout.split("\n")[0];
    assert.ok(header.length <= 200, `header exceeded 200 chars: ${header.length}`);
    assert.match(header, /\| install exit 0 \| start exit none \(no result: no runnable bin\)$/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("runSpineVet enforces a host-side deadline timer and waits for teardown before reporting stopped (exit 124)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Case 1: Child exits after abort -> waits and reports stopped.
  let abortedClean = false;
  const cleanWorld = world({
    key: async () => { throw new Error("depot-org key must not be read"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
    spineVet: (_script, _args, { signal }) => new Promise((resolveRun) => {
      signal.addEventListener("abort", () => {
        abortedClean = true;
        resolveRun({ exitCode: null, stdout: "", stderr: "" });
      }, { once: true });
    }),
  });
  const pendingClean = main(["--type", "small", "--timeout", "10", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], cleanWorld.deps);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick((10 + SPINE_VET_MARGIN_SECONDS) * 1000);
  assert.equal(await pendingClean, TIMED_OUT);
  assert.equal(abortedClean, true);
  assert.match(cleanWorld.out.join("\n"), /ran past its timeout of 10 seconds and was stopped/);
  assert.match(cleanWorld.out.at(-1), /^SANDBOX-RUN: spinevet[0-9a-f]{8} stopped; timed out after 10 seconds$/);

  // Case 2: Child never settles even after abort -> waits through kill grace, then warns container may still be running.
  let abortedHung = false;
  const hungWorld = world({
    key: async () => { throw new Error("depot-org key must not be read"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
    spineVet: (_script, _args, { signal }) => new Promise(() => {
      signal.addEventListener("abort", () => { abortedHung = true; }, { once: true });
    }),
  });
  const pendingHung = main(["--type", "small", "--timeout", "10", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], hungWorld.deps);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick((10 + SPINE_VET_MARGIN_SECONDS) * 1000);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(SPINE_VET_KILL_GRACE_MS);
  assert.equal(await pendingHung, TIMED_OUT);
  assert.equal(abortedHung, true);
  assert.match(hungWorld.out.join("\n"), /may still be running: check rootless docker ps -f label=spine\.runner=1/);

  // Case 3: Child exits only via SIGKILL (forceKilled) -> warns container may still be running.
  const killedWorld = world({
    key: async () => { throw new Error("depot-org key must not be read"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
    spineVet: (_script, _args, { signal }) => new Promise((resolveRun) => {
      signal.addEventListener("abort", () => {
        resolveRun({ exitCode: null, signal: "SIGKILL", forceKilled: true, stdout: "", stderr: "" });
      }, { once: true });
    }),
  });
  const pendingKilled = main(["--type", "small", "--timeout", "10", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], killedWorld.deps);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick((10 + SPINE_VET_MARGIN_SECONDS) * 1000);
  assert.equal(await pendingKilled, TIMED_OUT);
  assert.match(killedWorld.out.join("\n"), /may still be running: check rootless docker ps -f label=spine\.runner=1/);

  // Case 4: Host-side deadline timeout where child emits a hardening contradiction report during SIGTERM teardown -> exit 1 (needs owner review), not 124.
  const timedOutBreachWorld = world({
    key: async () => { throw new Error("depot-org key must not be read"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
    spineVet: (_script, _args, { signal }) => new Promise((resolveRun) => {
      signal.addEventListener("abort", () => {
        resolveRun({
          exitCode: TIMED_OUT,
          stdout: JSON.stringify(makeSpineReport({ verdict: "no-result", exitCode: TIMED_OUT, sandbox: { status: "no-result", network: true, timedOut: true } })),
          stderr: "",
        });
      }, { once: true });
    }),
  });
  const pendingBreach = main(["--type", "small", "--timeout", "10", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], timedOutBreachWorld.deps);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick((10 + SPINE_VET_MARGIN_SECONDS) * 1000);
  assert.equal(await pendingBreach, 1);
  assert.match(timedOutBreachWorld.out.at(-1), /hardening contradiction \(network was not disabled\): needs owner review/);

  // Case 5: Hung child during SIGINT/SIGTERM interrupt settles after SPINE_VET_KILL_GRACE_MS (not waiting for run.timeout + margin).
  let triggerHungInterrupt;
  const hungInterruptWorld = world({
    key: async () => { throw new Error("depot-org key must not be read"); },
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    detectSpineShadowVettingConfig: () => null,
    onSignal: (end) => { triggerHungInterrupt = end; return () => {}; },
    spineVet: () => new Promise(() => {}),
  });
  const pendingHungInterrupt = main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], hungInterruptWorld.deps);
  await new Promise((r) => setImmediate(r));
  triggerHungInterrupt("interrupted");
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(SPINE_VET_KILL_GRACE_MS);
  assert.equal(await pendingHungInterrupt, INTERRUPTED);
  assert.match(hungInterruptWorld.out.at(-1), /interrupted; the Spine vetting container may still be running/);
});
