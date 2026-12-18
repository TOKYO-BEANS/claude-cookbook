// Tests of the vetting scripts beside the stack-updates skill (scripts/vetting). They run
// the real shell scripts: the probe's report on captured files, and the sandbox step
// against a stand-in for the sandbox runner (sandbox-run.mjs). No sandbox is started and nothing is installed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

function spawnAsync(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

const here = path.dirname(fileURLToPath(import.meta.url));
const vetting = path
  .join(here, "..", "plugins", "cookbook", "skills", "stack-updates", "scripts", "vetting")
  .replaceAll("\\", "/");

// On Windows plain `bash` can be the WSL launcher, so use Git's own.
const gitBash = "C:/Program Files/Git/bin/bash.exe";
const bash = process.platform === "win32" ? (existsSync(gitBash) ? gitBash : null) : "bash";
const skip = bash ? false : "no Git Bash on this machine";

function capture(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "probe-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir.replaceAll("\\", "/");
}

async function report(files) {
  const r = await spawnAsync(bash, [`${vetting}/sandbox-probe.sh`, "--report", capture(files)]);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

const dns = (name) => `12:00:01.000001 lo    In  IP 127.0.0.1.41234 > 127.0.0.53.53: 1+ A? ${name}. (36)\n`;
const v4 = (ip, port) =>
  `101 connect(22, {sa_family=AF_INET, sin_port=htons(${port}), sin_addr=inet_addr("${ip}")}, 16) = -1 EINPROGRESS (Operation now in progress)\n`;
const v6 = (ip, port) =>
  `101 connect(23, {sa_family=AF_INET6, sin6_port=htons(${port}), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "${ip}", &sin6_addr), sin6_scope_id=0}, 28) = 0\n`;
const ran = (program) => `102 execve("${program}", ["x"], 0x7ffd /* 20 vars */) = 0\n`;
const notRun = (program) =>
  `102 execve("${program}", ["x"], 0x7ffd /* 20 vars */) = -1 ENOENT (No such file or directory)\n`;

const meta = (over = {}) =>
  `${Object.entries({
    pkg: "some-cli",
    os: "Ubuntu 24.04.4 LTS",
    node: "v24.22.1",
    ci: 0,
    start: 0,
    label: "some-cli --version",
    dns_install: 1,
    ...over,
  })
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")}\n`;

const quiet = {
  meta: meta(),
  "install.log": "added 3 packages in 2s\n",
  "start.log": "some-cli 1.2.3\n",
  "dns.txt": dns("registry.npmjs.org"),
  "install.trace": v4("104.16.1.34", 443) + ran("/usr/bin/node") + ran("/usr/bin/npm"),
  "start.trace": ran("/usr/bin/node"),
  "files.txt": "",
  "left.txt": "",
  "tcpdump.err": "tcpdump: listening on any\n",
};

describe("vetting scripts", { concurrency: 4 }, () => {
test("a quiet run reports the registry only and nothing left behind", { skip }, async () => {
  const out = await report(quiet);
  assert.match(
    out,
    /^SANDBOX some-cli \| Ubuntu 24\.04\.4 LTS \| node v24\.22\.1 \| install exit 0 \| start exit 0 \(some-cli --version\)$/m,
  );
  assert.match(out, /^SANDBOX dns names during install: registry\.npmjs\.org $/m);
  assert.match(out, /^SANDBOX dns names during start: $/m);
  assert.match(out, /^SANDBOX install: 1 remote addresses; not on port 443: $/m);
  assert.match(out, /^SANDBOX install programs: (node x1, npm x1|npm x1, node x1), $/m);
  assert.match(out, /^SANDBOX files the outside code wrote outside the project.*: 0$/m);
  assert.match(out, /^SANDBOX processes left running: 0$/m);
  assert.ok(!out.includes("install log, last lines"), "a passed install shows no log tail");
  assert.ok(!out.includes("dns capture failed"));
  // pinned-sandbox.sh reads this last line as "the probe finished".
  assert.match(out.trimEnd().split("\n").at(-1), /^SANDBOX start output: some-cli 1\.2\.3/);
});

test("a surprise shows: another host, a port, a program, a file, a process", { skip }, async () => {
  const out = await report({
    ...quiet,
    // 192.0.2.1 is the system's own resolver here, so its port 53 is not remote traffic.
    meta: `${meta({ dns_install: 2 })}resolvers=192.0.2.1\n`,
    "install.log": "> evil@1.0.0 postinstall\n> node steal.js\nadded 1 package\n",
    "dns.txt": dns("registry.npmjs.org") + dns("collect.example") + dns("late.example"),
    "install.trace":
      v4("104.16.1.34", 443) +
      v4("203.0.113.9", 8080) +
      v6("2606:4700::6810:122", 22) +
      v4("127.0.0.1", 9000) +
      v4("192.0.2.1", 53) +
      v4("192.0.2.2", 0) +
      ran("/usr/bin/curl") +
      ran("/usr/bin/curl") +
      notRun("/usr/bin/wget"),
    "files.txt": "/home/user/.ssh/authorized_keys\n/etc/cron.d/job\n",
    "left.txt": "node /tmp/daemon.js\n",
  });
  assert.match(out, /^ {2}> evil@1\.0\.0 postinstall$/m);
  assert.match(out, /^ {2}> node steal\.js$/m);
  assert.match(out, /^SANDBOX dns names during install: collect\.example registry\.npmjs\.org $/m);
  assert.match(out, /^SANDBOX dns names during start: late\.example $/m);
  // Loopback, the system's resolver on port 53 and port 0 are not remote traffic.
  assert.match(
    out,
    /^SANDBOX install: 3 remote addresses; not on port 443: 203\.0\.113\.9 port 8080;2606:4700::6810:122 port 22;$/m,
  );
  assert.match(out, /^SANDBOX install programs: curl x2, $/m, "a failed exec is not a program run");
  assert.match(out, /^SANDBOX files the outside code wrote outside the project.*: 2$/m);
  assert.match(out, /^ {2}\/home\/user\/\.ssh\/authorized_keys$/m);
  assert.match(out, /^SANDBOX processes left running: 1$/m);
  assert.match(out, /^ {2}node \/tmp\/daemon\.js$/m);
});

test("a failed install shows its last log lines and its exit code", { skip }, async () => {
  const out = await report({
    ...quiet,
    meta: meta({ ci: 1, start: "none", label: "no command" }),
    "install.log": "npm error code E404\nnpm error 404 Not Found\n",
  });
  assert.match(out, /install exit 1 \| start exit none \(no command\)/);
  assert.match(out, /^SANDBOX install log, last lines:\n {2}npm error code E404$/m);
  assert.ok(!out.includes("did not end in time"));
  // 124 and 137 are the time limit: the install started something that kept running.
  for (const ci of [124, 137])
    assert.match(await report({ ...quiet, meta: meta({ ci }) }), /^SANDBOX the install did not end in time: /m);
});

test("what the package prints is cut and stripped of control characters", { skip }, async () => {
  const out = await report({
    ...quiet,
    "start.log": `\u001b[31mred\u001b[0m ${"x".repeat(400)}\n`,
    "tcpdump.err": "tcpdump: any: You don't have permission to capture on that device\n",
  });
  const line = out.split("\n").find((l) => l.startsWith("SANDBOX start output"));
  assert.ok(!line.includes("\u001b"), "an escape character got through");
  assert.ok(line.length <= 160, `the line is ${line.length} characters`);
  assert.match(out, /^SANDBOX dns capture failed: /m);
});

// The sandbox step, against a stand-in for the runner that prints a prepared log.
async function step({ log, exit = 0, lockfile = true, runner = true }) {
  const root = mkdtempSync(path.join(tmpdir(), "step-"));
  const v = path.join(root, "share", "vetting", "tool-1.0.0");
  mkdirSync(path.join(v, "lock"), { recursive: true });
  mkdirSync(path.join(root, "stub"));
  if (lockfile) {
    writeFileSync(path.join(v, "lock", "package.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "package-lock.json"), "{}\n");
  }
  writeFileSync(path.join(root, "run.log"), log ?? "");
  if (runner) {
    const stub = path.join(root, "stub", "sandbox-run.sh");
    writeFileSync(
      stub,
      [
        `ls sandbox | sort | tr '\\n' ' ' > "$STUB_ROOT/pushed.txt"`,
        `echo "$*" > "$STUB_ROOT/args.txt"`,
        `cat "$STUB_ROOT/run.log"`,
        `exit ${exit}`,
        "",
      ].join("\n"),
    );
  }
  // PATH and the share folder are set inside the shell, so they are POSIX paths on Windows too.
  const r = await spawnAsync(
    bash,
    [
      "-c",
      'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
      "step",
      `${vetting}/pinned-sandbox.sh`,
      "tool",
      "some-cli",
      "1.0.0",
    ],
    { cwd: root },
  );
  const read = (name) => (existsSync(path.join(root, name)) ? readFileSync(path.join(root, name), "utf8") : null);
  return { status: r.status, out: r.stdout + r.stderr, pushed: read("pushed.txt"), args: read("args.txt"), v };
}

const finished = [
  "creating a small sandbox...",
  "SANDBOX some-cli | Ubuntu 24.04.4 LTS | node v24.22.1 | install exit 0 | start exit 0 (some-cli --version)",
  "SANDBOX processes left running: 0",
  "SANDBOX start output: some-cli 1.0.0 ",
  "SANDBOX-RUN: xg463gql23vmc5g stopped; 15.0 s at 2 vCPU, USD 0.0015 by Depot's record",
  "",
].join("\n");

test("the step sends three files with --vet, and passes a finished run", { skip }, async () => {
  const r = await step({ log: finished });
  assert.equal(r.status, 0, r.out);
  // Sorted here: the stub lists the folder in the machine's own sort order, which differs by locale.
  assert.deepEqual(r.pushed.trim().split(/\s+/).sort(), ["package-lock.json", "package.json", "sandbox-probe.sh"]);
  assert.match(r.args, /^--type small --timeout 900 --vet sandbox --report \S+\/out\/spine-vet\.json -- bash sandbox-probe\.sh some-cli$/m);
  assert.match(r.out, /^SANDBOX some-cli \| Ubuntu/m);
  assert.ok(!r.out.includes("no result"));
  assert.ok(!r.out.includes("may still be running"));
  assert.equal(readFileSync(path.join(r.v, "out", "sandbox.log"), "utf8"), finished);
});

test("a run that never starts is no result", { skip }, async () => {
  const [noRunner, noLock, refused] = await Promise.all([
    step({ runner: false }),
    step({ log: finished, lockfile: false }),
    step({ log: "SANDBOX-RUN: not started: no result (ListSandboxes: HTTP 401)\n", exit: 75 }),
  ]);
  assert.equal(noRunner.status, 2);
  assert.match(noRunner.out, /SANDBOX: no result \(no sandbox runner at /);
  assert.equal(noLock.status, 2);
  assert.match(noLock.out, /SANDBOX: no result \(no lockfile in /);
  assert.equal(noLock.pushed, null, "the runner was called without a lockfile");
  // The runner itself refuses: no key, the month's allowance used.
  assert.equal(refused.status, 1);
  assert.match(refused.out, /SANDBOX: no result \(exit 75\)/);
});

test("a run that stops early is no result, even with exit code 0", { skip }, async () => {
  const [timedOut, cut] = await Promise.all([
    step({ log: "SANDBOX some-cli | Ubuntu\n", exit: 124 }),
    step({ log: "SANDBOX some-cli | Ubuntu\nSANDBOX-RUN: xg463gql23vmc5g stopped; 2.0 s at 2 vCPU, USD 0.0002 by Depot's record\n", exit: 0 }),
  ]);
  assert.equal(timedOut.status, 1);
  assert.match(timedOut.out, /SANDBOX: no result \(exit 124\)/);
  assert.match(timedOut.out, /the Spine vetting container may still be running/);
  assert.equal(cut.status, 1);
  assert.match(cut.out, /SANDBOX: no result \(exit 0\)/);
});

test("a left-over process is found by its parents, not by its name", { skip }, async () => {
  const dir = capture({
    // pid, parent, command line. 100 is the probe; 1 and 2 were there before it started.
    "ps.after": [
      "    1     0 /sbin/init",
      "    2     0 [kthreadd]",
      "   55     2 [kworker/0:1-events]",
      "  100    90 bash sandbox-probe.sh some-cli",
      "  140   100 ps -eo pid=,ppid=,args=",
      "  150     1 [kworker/0:1]",
      "  151     1 sed x",
      "  152   151 node /tmp/child.js",
      "  160   100 sleep 1",
      "",
    ].join("\n"),
    "ps.before": "1\n2\n90\n100\n",
  });
  const [r, none] = await Promise.all([
    spawnAsync(bash, [`${vetting}/sandbox-probe.sh`, "--left", `${dir}/ps.after`, `${dir}/ps.before`, "100"]),
    spawnAsync(bash, [`${vetting}/sandbox-probe.sh`, "--left", `${dir}/ps.after`, `${dir}/ps.after.pids`, "100"]),
  ]);
  assert.equal(r.status, 0, r.stderr);
  // A process that only looks like a kernel thread, or is named like one of the probe's own
  // tools, is reported. A real kernel thread (parent 2) and the probe's own children are not.
  assert.deepEqual(r.stdout.trimEnd().split("\n"), ["[kworker/0:1]", "sed x", "node /tmp/child.js"]);
  assert.notEqual(none.status, 0, "a missing list of earlier processes must not read as nothing left");
});

// pinned-install.sh and pinned-vet.sh, with stand-ins for npm, the scanners and the sandbox runner.
function shareWith(files) {
  const root = mkdtempSync(path.join(tmpdir(), "vet-"));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(path.join(root, "stub"), { recursive: true });
  return root;
}

function stub(root, name, lines) {
  const file = path.join(root, "stub", `${name}.sh`);
  writeFileSync(file, [...lines, ""].join("\n"));
}

// Export each stub/*.sh (except sandbox-run, which pinned-sandbox.sh invokes via bash) as a
// bash function calling `bash "$STUB_ROOT/stub/<name>.sh"`, so no temp file needs execve.
const STUB_ENV =
  'N="$(dirname "$(command -v node)")"; ' +
  'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="$N:/usr/bin:/bin"; ' +
  'for s in "$PWD"/stub/*.sh; do [ -f "$s" ] || continue; n=$(basename "$s" .sh); [ "$n" = sandbox-run ] && continue; eval "$n() { bash \\"$STUB_ROOT/stub/$n.sh\\" \\"\\$@\\"; }; export -f $n"; done';

async function runIn(root, script, args, env = {}) {
  // node stays on the path (the scripts use it); the stand-ins override commands via bash functions.
  const r = await spawnAsync(
    bash,
    [
      "-c",
      `${STUB_ENV}; exec bash "$@"`,
      "run",
      `${vetting}/${script}`,
      ...args,
    ],
    { cwd: root, env: { ...process.env, ...env } },
  );
  return { status: r.status, out: r.stdout + r.stderr };
}

const lock = (version) => `${JSON.stringify({ version })}\n`;

// Stands in for sandbox-run.mjs and Spine's vetting pre-run: records one Gitleaks scan and one
// OSV-Scanner scan of the staged sandbox folder (the only scan of each file by each), and writes
// the pre-run report where --report says. STUB_SCAN_SILENT: no report, as a missing scanner.
// STUB_OSV_VULNS: that many OSV findings; STUB_GITLEAKS_STATUS: Gitleaks' status as given;
// STUB_REPORT_RAW: these exact bytes as the report. A failing pre-run exits 1, as Spine's does.
const FAKE_SPINE = `
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const at = args.indexOf("--report");
const out = at >= 0 ? args[at + 1] : null;
appendFileSync(path.join(process.env.STUB_ROOT, "calls.txt"), "spine gitleaks\\nspine osv-scanner\\n");
if (process.env.STUB_SCAN_SILENT || !out) process.exit(0);
const files = [];
const walk = (d, at = "") => { for (const e of readdirSync(d, { withFileTypes: true })) { const rel = at ? at + "/" + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), rel); else files.push(rel); } };
walk("sandbox");
let sources;
if (files.includes("package-lock.json")) sources = process.env.STUB_OSV_EMPTY ? [] : [{ path: "package-lock.json", packages: 1 }];
else {
  const want = process.env.STUB_OSV_PKG || "tool";
  sources = files.filter((f) => path.basename(f) === want).map((f) => ({ path: f, packages: 5 }));
}
// STUB_OSV_OUTSIDE: a file of that name read outside the sandbox, flagged as Spine flags it.
if (process.env.STUB_OSV_OUTSIDE) sources.push({ path: process.env.STUB_OSV_OUTSIDE, packages: 5, outside: true });
const scanned = sources.reduce((a, x) => a + x.packages, 0);
const leaks = Number(process.env.STUB_GITLEAKS_FINDINGS || 0);
const findings = Array.from({ length: leaks }, (_, k) => ({ ruleId: "generic-api-key", file: "node_modules/x/f" + (k % 2) + ".js", startLine: 1 }));
const vulns = Number(process.env.STUB_OSV_VULNS || 0);
const vf = Array.from({ length: vulns }, (_, k) => ({ id: "GHSA-test-000" + k, packageName: "lodash", version: "4.17.20", severity: k ? "medium" : "high" }));
const osv = scanned
  ? { status: vulns ? "fail" : "pass", packagesScanned: scanned, vulnerabilitiesCount: vulns, findings: vf, sources }
  : { status: "no-result", packagesScanned: 0, vulnerabilitiesCount: 0, findings: [], reason: "no result (osv-scanner parsed 0 packages; a scan proves only what it parsed)" };
const gitleaks = { status: process.env.STUB_GITLEAKS_STATUS || (leaks ? "fail" : "pass"), findingsCount: leaks, findings };
const status = gitleaks.status === "fail" || osv.status === "fail" ? "fail" : gitleaks.status === "pass" ? osv.status : "no-result";
writeFileSync(out, process.env.STUB_REPORT_RAW ?? JSON.stringify({ schemaVersion: 1, preRun: { status, gitleaks, osv } }));
if (status === "fail" && !process.env.STUB_RUN_EXIT) process.exit(1);
`;
function spineStub(root, lines = []) {
  writeFileSync(path.join(root, "stub", "fake-spine.mjs"), FAKE_SPINE);
  stub(root, "sandbox-run", [
    'echo "sandbox-run" >> "$STUB_ROOT/calls.txt"',
    ...lines,
    'rc=0; node "$STUB_ROOT/stub/fake-spine.mjs" "$@" || rc=$?',
    'cat "$STUB_ROOT/run.log"',
    'exit "${STUB_RUN_EXIT:-$rc}"',
  ]);
}

test("a first install: no earlier version to keep, the vetted lockfile is installed, and --back has nothing to put back", { skip }, async () => {
  const root = shareWith({
    "share/vetting/tool-1.0.0/lock/package.json": lock("1.0.0"),
    "share/vetting/tool-1.0.0/lock/package-lock.json": lock("1.0.0"),
    "share/vetting/tool-2.0.0/lock/package.json": lock("2.0.0"),
    "share/vetting/tool-2.0.0/lock/package-lock.json": lock("2.0.0"),
  });
  stub(root, "npm", ['exit "${STUB_NPM_EXIT:-0}"']);
  const at = (file) => readFileSync(path.join(root, "share", "tool", file), "utf8");
  const has = (file) => existsSync(path.join(root, "share", "tool", file));

  // The folder does not exist yet. A failed npm leaves the run pending and no backup.
  const failed = await runIn(root, "pinned-install.sh", ["tool", "1.0.0"], { STUB_NPM_EXIT: "1" });
  assert.equal(failed.status, 1, failed.out);
  assert.match(failed.out, /a first install: there is no earlier version to keep/);
  assert.ok(has(".previous/pending"));
  assert.ok(!has(".previous/package-lock.json"), "a first install made a backup of nothing");
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "--back"])).status, 2, "nothing to put back");

  const first = await runIn(root, "pinned-install.sh", ["tool", "1.0.0"]);
  assert.equal(first.status, 0, first.out);
  assert.equal(at("package-lock.json"), lock("1.0.0"));
  assert.ok(!has(".previous/pending"));

  // The next install is an ordinary one: 1.0.0 becomes the backup.
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "2.0.0"])).status, 0);
  assert.equal(at("package-lock.json"), lock("2.0.0"));
  assert.equal(at(".previous/package-lock.json"), lock("1.0.0"));
});

test("a copy that holds Shopify CLI gets its auto-upgrade turned off, and the install fails when the read-back is not off", { skip }, async () => {
  // A stand-in for the CLI's program: `off` writes a flag only when SHOPIFY_STUB_BROKEN is unset;
  // `status` reports what the flag says, then a notice, and exits non-zero. Every call is logged
  // with whether npm_config_prefix points at a throwaway folder in .previous.
  const fakeCli = [
    'const fs = require("node:fs"), path = require("node:path");',
    'const dir = path.join(__dirname, "..");',
    'fs.appendFileSync(path.join(dir, "calls.log"), process.argv.slice(2).join(" ") + "|" + (process.env.SHOPIFY_CLI_NO_ANALYTICS || "") + "|" + (process.env.npm_config_prefix || "").includes(path.join("tool", ".previous")) + "\\n");',
    'const [a, b, c] = process.argv.slice(2);',
    'if (a === "config" && b === "autoupgrade" && c === "off" && !process.env.SHOPIFY_STUB_BROKEN) fs.writeFileSync(path.join(dir, "off"), "");',
    'if (a === "config" && b === "autoupgrade" && c === "status") { console.log(fs.existsSync(path.join(dir, "off")) ? "Auto-upgrade off." : "Auto-upgrade on."); console.log("a notice after the status"); process.exitCode = 3; }',
    "",
  ].join("\n");
  const files = {
    "share/tool/package.json": lock("1.0.0"),
    "share/tool/package-lock.json": lock("1.0.0"),
    "share/tool/node_modules/@shopify/cli/bin/run.js": fakeCli,
    "share/vetting/tool-2.0.0/lock/package.json": lock("2.0.0"),
    "share/vetting/tool-2.0.0/lock/package-lock.json": lock("2.0.0"),
  };
  const cli = (root, file) => path.join(root, "share", "tool", "node_modules", "@shopify", "cli", file);

  const good = shareWith(files);
  stub(good, "npm", ["exit 0"]);
  const broken = shareWith(files);
  stub(broken, "npm", ["exit 0"]);
  const noTmp = shareWith(files);
  stub(noTmp, "npm", ["exit 0"]);
  stub(noTmp, "mktemp", ["exit 1"]);
  const moved = shareWith({ ...files, "share/tool/node_modules/@shopify/cli/package.json": lock("2.0.0") });
  rmSync(cli(moved, "bin/run.js"));
  stub(moved, "npm", ["exit 0"]);
  const failed = shareWith(files);
  stub(failed, "npm", ["exit 1"]);

  const [r, b, t, m, f] = await Promise.all([
    runIn(good, "pinned-install.sh", ["tool", "2.0.0"]),
    runIn(broken, "pinned-install.sh", ["tool", "2.0.0"], { SHOPIFY_STUB_BROKEN: "1" }),
    runIn(noTmp, "pinned-install.sh", ["tool", "2.0.0"]),
    runIn(moved, "pinned-install.sh", ["tool", "2.0.0"]),
    runIn(failed, "pinned-install.sh", ["tool", "2.0.0"]),
  ]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Shopify CLI auto-upgrade: off/);
  // The throwaway prefix is gone afterwards: only the usual files stay in .previous.
  assert.deepEqual(readdirSync(path.join(good, "share", "tool", ".previous")).filter((x) => x.startsWith("tmp.")), []);
  assert.equal(readFileSync(cli(good, "calls.log"), "utf8"), "config autoupgrade off|1|true\nconfig autoupgrade status|1|true\n");

  assert.equal(b.status, 4, b.out);
  assert.match(b.out, /Shopify CLI auto-upgrade could not be turned off/);
  // The run stays pending, so a second try keeps the backup of the last good version.
  const tool = (root, file) => path.join(root, "share", "tool", file);
  assert.ok(existsSync(tool(broken, ".previous/pending")), "a failed Shopify step left the run finished");
  assert.equal((await runIn(broken, "pinned-install.sh", ["tool", "2.0.0"], { SHOPIFY_STUB_BROKEN: "1" })).status, 4);
  assert.equal(readFileSync(tool(broken, ".previous/package-lock.json"), "utf8"), lock("1.0.0"), "the backup was replaced");
  assert.ok(!existsSync(tool(good, ".previous/pending")), "a good run stayed pending");

  // No throwaway folder: the CLI is not started, and the run ends with exit 4 and the message.
  assert.equal(t.status, 4, t.out);
  assert.match(t.out, /Shopify CLI auto-upgrade could not be turned off/);
  assert.ok(!existsSync(cli(noTmp, "calls.log")), "the CLI ran without the throwaway prefix");

  // The package without its program: nothing to start, and the run says so.
  assert.equal(m.status, 4, m.out);
  assert.match(m.out, /bin\/run\.js is missing/);

  // A failed npm ci never starts the CLI.
  assert.equal(f.status, 1);
  assert.ok(!existsSync(cli(failed, "calls.log")), "the CLI ran after a failed install");
});

test("a first install that failed, then a retry whose copy fails: cleaned up, and nobody is sent to --back", { skip }, async () => {
  const root = shareWith({
    "share/vetting/tool-1.0.0/lock/package.json": lock("1.0.0"),
    "share/vetting/tool-1.0.0/lock/package-lock.json": lock("1.0.0"),
  });
  stub(root, "npm", ['exit "${STUB_NPM_EXIT:-0}"']);
  const tool = path.join(root, "share", "tool");
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "1.0.0"], { STUB_NPM_EXIT: "1" })).status, 1);
  assert.ok(existsSync(path.join(tool, ".previous", "pending")));
  // The retry cannot copy the lockfile in: a folder sits where the file belongs.
  rmSync(path.join(tool, "package-lock.json"));
  mkdirSync(path.join(tool, "package-lock.json"));
  const retry = await runIn(root, "pinned-install.sh", ["tool", "1.0.0"]);
  assert.equal(retry.status, 1, retry.out);
  assert.match(retry.out, /an earlier first install did not finish: there is no earlier version to keep/);
  assert.match(retry.out, /the vetted files could not be copied in: nothing was installed/);
  assert.doesNotMatch(retry.out, /--back|the backup of the last good version/);
  assert.ok(!existsSync(path.join(tool, ".previous", "pending")));
  assert.ok(!existsSync(path.join(tool, "package.json")), "no half-copied package.json is left");
});

test("a folder that holds only one of the two files is not a first install: nothing is touched", { skip }, async () => {
  const root = shareWith({
    "share/tool/package.json": lock("0.9.0"),
    "share/vetting/tool-1.0.0/lock/package.json": lock("1.0.0"),
    "share/vetting/tool-1.0.0/lock/package-lock.json": lock("1.0.0"),
  });
  stub(root, "npm", ["exit 0"]);
  const r = await runIn(root, "pinned-install.sh", ["tool", "1.0.0"]);
  assert.equal(r.status, 1, r.out);
  assert.doesNotMatch(r.out, /a first install/);
  assert.equal(readFileSync(path.join(root, "share", "tool", "package.json"), "utf8"), lock("0.9.0"));
  assert.ok(!existsSync(path.join(root, "share", "tool", "package-lock.json")));
});

test("a second install run never overwrites the backup of the last good version", { skip }, async () => {
  const root = shareWith({
    "share/tool/package.json": lock("1.0.0"),
    "share/tool/package-lock.json": lock("1.0.0"),
    "share/vetting/tool-2.0.0/lock/package.json": lock("2.0.0"),
    "share/vetting/tool-2.0.0/lock/package-lock.json": lock("2.0.0"),
    "share/vetting/tool-3.0.0/lock/package.json": lock("3.0.0"),
    "share/vetting/tool-3.0.0/lock/package-lock.json": lock("3.0.0"),
  });
  stub(root, "npm", ['exit "${STUB_NPM_EXIT:-0}"']);
  const at = (file) => readFileSync(path.join(root, "share", "tool", file), "utf8");

  // The install of 2.0.0 fails, is tried again, and then 3.0.0 is tried: 1.0.0 stays the backup.
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "2.0.0"], { STUB_NPM_EXIT: "1" })).status, 1);
  assert.equal(at(".previous/package-lock.json"), lock("1.0.0"));
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "2.0.0"], { STUB_NPM_EXIT: "1" })).status, 1);
  assert.equal(at(".previous/package-lock.json"), lock("1.0.0"), "a retry overwrote the backup");
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "3.0.0"], { STUB_NPM_EXIT: "1" })).status, 1);
  assert.equal(at(".previous/package-lock.json"), lock("1.0.0"), "another version overwrote the backup");

  const back = await runIn(root, "pinned-install.sh", ["tool", "--back"]);
  assert.equal(back.status, 0, back.out);
  assert.equal(at("package-lock.json"), lock("1.0.0"));

  // An install that worked becomes the backup of the next one.
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "2.0.0"])).status, 0);
  assert.equal(at("package-lock.json"), lock("2.0.0"));
  assert.equal((await runIn(root, "pinned-install.sh", ["tool", "3.0.0"])).status, 0);
  assert.equal(at(".previous/package-lock.json"), lock("2.0.0"));
  assert.equal(at("package-lock.json"), lock("3.0.0"));
});

function vetShare() {
  const root = shareWith({
    "share/tool/package.json": `${JSON.stringify({ dependencies: { "some-cli": "1.0.0" } })}\n`,
    // Left from an earlier vetting of the same version.
    "share/vetting/tool-2.0.0/copy/packages/stale/index.js": "old\n",
    "share/vetting/tool-2.0.0/lock/node_modules/stale/index.js": "old\n",
    "share/vetting/tool-2.0.0/lock/package-lock.json": "{}\n",
    "run.log": finished,
  });
  stub(root, "npm", [
    'echo "npm $*" >> "$STUB_ROOT/calls.txt"',
    'if [ "$1" = "install" ]; then',
    '  [ -e package-lock.json ] && echo "an earlier lockfile was still there" >> "$STUB_ROOT/calls.txt"',
    `  printf '%s' '{"packages":{"":{},"node_modules/some-cli":{"version":"2.0.0","integrity":"sha512-x"}}}' > package-lock.json`,
    '  exit "${STUB_LOCK_EXIT:-0}"',
    "fi",
    'if [ "${STUB_CI_EXIT:-0}" != "0" ]; then exit "$STUB_CI_EXIT"; fi',
    "mkdir -p node_modules/some-cli && echo new > node_modules/some-cli/index.js",
  ]);
  // Each scanner stand-in writes an empty report where the real one does, unless told to
  // write nothing (STUB_SCAN_SILENT), as a scanner that is missing or crashes would.
  const said = (scanner) => `echo "${scanner}" >> "$STUB_ROOT/calls.txt"`;
  const quietScan = 'if [ -n "${STUB_SCAN_SILENT:-}" ]; then exit 127; fi';
  const fileAfter = (flag) =>
    `while [ $# -gt 0 ]; do if [ "$1" = "${flag}" ]; then out="$2"; fi; shift; done`;
  // A local OSV-Scanner or Gitleaks run is recorded too: the replay test fails on any.
  stub(root, "osv-scanner", [said("osv-scanner"), `echo '{"results":[]}'`]);
  stub(root, "gitleaks", [said("gitleaks"), fileAfter("--report-path"), 'echo "[]" > "$out"']);
  stub(root, "trivy", [said("trivy"), quietScan, fileAfter("--output"), `echo '{"Results":[]}' > "$out"`]);
  spineStub(root);
  const calls = () => readFileSync(path.join(root, "calls.txt"), "utf8");
  return { root, calls, v: path.join(root, "share", "vetting", "tool-2.0.0") };
}

test("a vetting run scans what this run unpacked, not an earlier copy", { skip }, async () => {
  const { root, calls, v } = vetShare();
  const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"]);
  assert.equal(r.status, 0, r.out);
  assert.ok(existsSync(path.join(v, "sandbox", "node_modules", "some-cli", "index.js")), r.out);
  assert.ok(!existsSync(path.join(v, "sandbox", "node_modules", "stale")), "the earlier copy was scanned");
  assert.ok(!existsSync(path.join(v, "copy", "packages", "stale")), "an earlier run's copy was left");
  assert.match(r.out, /resolved some-cli@2\.0\.0 \| packages 1 /);
  assert.match(calls(), /\ntrivy\nsandbox-run\nspine gitleaks\nspine osv-scanner\n$/);
  assert.ok(!calls().includes("an earlier lockfile"), "the lockfile was not resolved afresh");
  assert.match(r.out, /^sandbox exit 0$/m);
});

test("a vetting run started by a relative path still reaches its sandbox step", { skip }, async () => {
  const { root, calls } = vetShare();
  // The script changes folder while it works: its own folder is found before that.
  const r = await spawnAsync(
    bash,
    ["-c", `${STUB_ENV}; cd "$1" && exec bash ./pinned-vet.sh tool some-cli 2.0.0`, "run", vetting],
    { cwd: root },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(calls(), /sandbox-run\nspine gitleaks\nspine osv-scanner\n$/);
  assert.match(r.stdout, /^sandbox exit 0$/m);
});

test("a vetting run stops when the lockfile or the unpack fails", { skip }, async () => {
  await Promise.all([
    [{ STUB_CI_EXIT: "1" }, /VETTING: stopped, the packages did not unpack/],
    [{ STUB_LOCK_EXIT: "1" }, /VETTING: stopped, no lockfile was resolved/],
  ].map(async ([env, message]) => {
    const { root, calls, v } = vetShare();
    const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], env);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, message);
    assert.ok(!/osv-scanner|gitleaks|trivy|sandbox-run/.test(calls()), `a scanner ran after a failure:\n${calls()}`);
    assert.ok(!existsSync(path.join(v, "copy", "packages", "stale")), "the earlier copy was left in place");
  }));
});

test("a scanner that wrote no report reads as no report, never as an earlier run's", { skip }, async () => {
  const { root, v } = vetShare();
  mkdirSync(path.join(v, "out"), { recursive: true });
  // Left from an earlier run of the same version: two findings and one finding.
  writeFileSync(path.join(v, "out", "gitleaks.json"), '[{"RuleID":"old","File":"a"},{"RuleID":"old","File":"b"}]');
  writeFileSync(path.join(v, "out", "trivy.json"), '{"Results":[{"Secrets":[{}]}]}');
  writeFileSync(path.join(v, "out", "spine-vet.json"), '{"preRun":{"gitleaks":{"status":"fail","findingsCount":2,"findings":[]},"osv":{"status":"pass","packagesScanned":9}}}');
  const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], { STUB_SCAN_SILENT: "1" });
  assert.match(r.out, /^OSV: no report /m);
  assert.match(r.out, /^GITLEAKS: no report$/m);
  assert.match(r.out, /^TRIVY: no report$/m);
  assert.ok(!r.out.includes("2 findings"), r.out);
  assert.equal(r.status, 3, r.out);
});

test("a vetting run with no sandbox result does not exit 0", { skip }, async () => {
  const { root } = vetShare();
  const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], { STUB_RUN_EXIT: "1" });
  assert.match(r.out, /^GITLEAKS: 0 findings$/m);
  assert.match(r.out, /SANDBOX: no result \(exit 1\)/);
  assert.notEqual(r.status, 0, r.out);
});

test("DNS is not a blind spot: other query types and other servers are reported", { skip }, async () => {
  const asked = (server, type, name) =>
    `12:00:01.000001 eth0  Out IP 10.0.0.5.41234 > ${server}.53: 1+ ${type}? ${name}. (36)\n`;
  const [out, quietOut] = await Promise.all([
    report({
      ...quiet,
      meta: `${meta({ dns_install: 3 })}resolvers=10.0.0.2\n`,
      "dns.txt":
        asked("10.0.0.2", "A", "registry.npmjs.org") +
        asked("10.0.0.2", "TXT", "c2VjcmV0.leak.example") +
        asked("203.0.113.53", "A", "registry.npmjs.org"),
      "install.trace": v4("104.16.1.34", 443) + v4("10.0.0.2", 53) + v4("203.0.113.53", 53),
    }),
    report(quiet),
  ]);
  assert.match(out, /^SANDBOX dns names during install: c2VjcmV0\.leak\.example \(TXT\) registry\.npmjs\.org $/m);
  assert.match(out, /^SANDBOX dns servers asked other than the system's: 203\.0\.113\.53 $/m);
  // The system resolver on port 53 is not remote traffic; another address on port 53 is.
  assert.match(out, /^SANDBOX install: 2 remote addresses; not on port 443: 203\.0\.113\.53 port 53;$/m);
  assert.match(quietOut, /^SANDBOX dns servers asked other than the system's: $/m);
});

test("the sandbox's own lookups are marked as its own", { skip }, async () => {
  const out = await report({
    ...quiet,
    meta: meta({ dns_install: 3 }),
    "dns.txt": dns("registry.npmjs.org") + dns("ntp.ubuntu.com") + dns("ntp.ubuntu.com.evil.example"),
  });
  assert.match(
    out,
    /^SANDBOX dns names during install: ntp\.ubuntu\.com \(the sandbox itself\) ntp\.ubuntu\.com\.evil\.example registry\.npmjs\.org $/m,
  );
});

test("a program counts when strace split its start over two lines", { skip }, async () => {
  const out = await report({
    ...quiet,
    "install.trace": [
      '201 execve("/usr/bin/curl", ["curl", "http://x"], 0x7ffd /* 20 vars */ <unfinished ...>',
      '202 execve("/usr/bin/node", ["node"], 0x7ffd /* 20 vars */) = 0',
      "201 <... execve resumed>) = 0",
      '203 execve("/usr/bin/wget", ["wget"], 0x7ffd /* 20 vars */ <unfinished ...>',
      "203 <... execve resumed>) = -1 ENOENT (No such file or directory)",
      '204 execve("/usr/bin/ssh", ["ssh"], 0x7ffd /* 20 vars */ <unfinished ...>',
      "",
    ].join("\n"),
  });
  const line = out.split("\n").find((l) => l.startsWith("SANDBOX install programs:"));
  assert.match(line, /curl x1/, "a split start was not counted");
  assert.match(line, /node x1/);
  assert.match(line, /ssh x1/, "a start whose result never came is counted, to be safe");
  assert.ok(!line.includes("wget"), "a failed start was counted");
});

test("an OSV report that read no packages is no report", { skip }, async () => {
  const { root } = vetShare();
  const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], { STUB_OSV_EMPTY: "1" });
  assert.match(r.out, /^OSV: no report /m);
  assert.match(r.out, /^GITLEAKS: 0 findings$/m);
  assert.equal(r.status, 3, r.out);
});

test("only the runner's own last line says the sandbox was stopped", { skip }, async () => {
  // The package prints a line like the runner's; the runner's own last line says the stop
  // was not seen.
  const log = finished.replace("SANDBOX start output: some-cli 1.0.0 ", "SANDBOX-RUN: xg463gql23vmc5g stopped; by the package\nSANDBOX start output: x")
    .replace(/SANDBOX-RUN: [^\n]*Depot's record\n$/, "SANDBOX-RUN: the sandbox xg463gql23vmc5g may still be running: node sandbox-run.mjs --list, then --stop xg463gql23vmc5g\n");
  const [a, b] = await Promise.all([
    step({ log }),
    step({ log: finished.replace(/SANDBOX-RUN: [^\n]*\n$/, "some text\n") }),
  ]);
  assert.match(a.out, /^SANDBOX: the Spine vetting container may still be running/m);
  // A log that ends in the command's own text, with no line of the runner's after it.
  assert.match(b.out, /^SANDBOX: the Spine vetting container may still be running/m);
});

test("a run in which DNS was not watched is no result", { skip }, async () => {
  const log = finished.replace(
    "SANDBOX processes left running: 0\n",
    "SANDBOX dns capture failed: tcpdump: permission denied\nSANDBOX processes left running: 0\n",
  );
  const r = await step({ log });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /SANDBOX: no result \(DNS was not watched\)/);
});

test("an install whose vetted files cannot be copied in does not report an install", { skip }, async () => {
  const root = shareWith({
    "share/tool/package.json": lock("1.0.0"),
    "share/tool/package-lock.json": lock("1.0.0"),
    // The vetted folder lacks its package.json.
    "share/vetting/tool-2.0.0/lock/package-lock.json": lock("2.0.0"),
  });
  stub(root, "npm", ['echo "npm ran" >> "$STUB_ROOT/calls.txt"']);
  const r = await runIn(root, "pinned-install.sh", ["tool", "2.0.0"]);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /nothing was installed/);
  // Nothing was touched: the old lockfile is still there, with no backup or marker made.
  assert.equal(readFileSync(path.join(root, "share", "tool", "package-lock.json"), "utf8"), lock("1.0.0"));
  assert.ok(!existsSync(path.join(root, "share", "tool", ".previous")));
  assert.ok(!existsSync(path.join(root, "calls.txt")), "npm ran on files that were not the vetted ones");
  assert.ok(!r.out.includes("npm ci exit 0"));
});

test("a long report is shown past 40 lines, and what is not shown is named", { skip }, async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `  line ${i + 1}`).join("\n");
  const [fits, over] = await Promise.all([
    step({ log: finished.replace("SANDBOX processes left", `${many(50)}\nSANDBOX processes left`) }),
    step({ log: finished.replace("SANDBOX processes left", `${many(100)}\nSANDBOX processes left`) }),
  ]);
  assert.equal(fits.status, 0, fits.out);
  assert.match(fits.out, /^ {2}line 50$/m);
  assert.match(fits.out, /^SANDBOX start output: /m, "the last report line dropped out of sight");
  assert.match(over.out, /SANDBOX: 23 more report lines are in /);
});

test("a value from outside code cannot add a key of its own to the probe's notes", { skip }, async () => {
  // The value travels in the environment: on Windows a line break in an argument is cut off.
  const probe = (mode, ...rest) =>
    spawnAsync(bash, ["-c", 'bash "$0" "$@" "$VALUE"', `${vetting}/sandbox-probe.sh`, mode, ...rest.slice(0, -1)], {
      env: { ...process.env, VALUE: rest.at(-1) },
    });
  // A command name with a line break would otherwise add "resolvers=…" and hide a DNS server.
  const badList = ["x\nresolvers=1.2.3.4", "a b", "a;b", "$(id)", "../x", ""];
  const [line, ok1, ok2, ...badResults] = await Promise.all([
    probe("--meta-line", "label", "x\nresolvers=10.0.0.2,203.0.113.53\r\n --version"),
    probe("--safe-name", "some-cli"),
    probe("--safe-name", "@scope_x.y+z"),
    ...badList.map((bad) => probe("--safe-name", bad)),
  ]);
  assert.equal(line.stdout, "label=xresolvers=10.0.0.2,203.0.113.53 --version\n");
  assert.equal(ok1.stdout, "some-cli");
  assert.equal(ok2.stdout, "@scope_x.y+z");
  badList.forEach((bad, i) => assert.equal(badResults[i].stdout, "", `accepted ${JSON.stringify(bad)}`));
});

test("a copy that fails halfway puts the old files back, and says so when it cannot", { skip }, async () => {
  const make = () => {
    const root = shareWith({
      "share/tool/package.json": lock("1.0.0"),
      "share/tool/package-lock.json": lock("1.0.0"),
      "share/vetting/tool-2.0.0/lock/package.json": lock("2.0.0"),
      "share/vetting/tool-2.0.0/lock/package-lock.json": lock("2.0.0"),
    });
    stub(root, "npm", ['echo "npm ran" >> "$STUB_ROOT/calls.txt"']);
    // The stand-in for cp counts its calls. A call named in STUB_CP_FAIL copies the lockfile
    // only (its second argument) and then fails, as a copy that breaks off halfway would.
    stub(root, "cp", [
      'n=$(($(cat "$STUB_ROOT/cp.count" 2>/dev/null || echo 0) + 1)); echo "$n" > "$STUB_ROOT/cp.count"',
      'case ",${STUB_CP_FAIL:-}," in *",$n,"*) command -p cp "$2" "${@: -1}"; exit 1 ;; esac',
      'command -p cp "$@"',
    ]);
    return root;
  };
  const at = (root, file) => readFileSync(path.join(root, "share", "tool", file), "utf8");

  // Call 1 is the backup, call 2 the vetted files, call 3 putting the old ones back.
  const restored = make();
  const stuck = make();
  const [a, b] = await Promise.all([
    runIn(restored, "pinned-install.sh", ["tool", "2.0.0"], { STUB_CP_FAIL: "2" }),
    runIn(stuck, "pinned-install.sh", ["tool", "2.0.0"], { STUB_CP_FAIL: "2,3" }),
  ]);
  assert.equal(a.status, 1, a.out);
  assert.match(a.out, /the old files were put back and nothing was installed/);
  assert.equal(at(restored, "package-lock.json"), lock("1.0.0"));
  assert.equal(at(restored, "package.json"), lock("1.0.0"));
  assert.ok(!existsSync(path.join(restored, "calls.txt")), "npm ran after a failed copy");

  assert.equal(b.status, 1, b.out);
  assert.match(b.out, /the old files could not be put back: run pinned-install\.sh tool --back/);
  assert.ok(!b.out.includes("were put back and"));
  assert.ok(!existsSync(path.join(stuck, "calls.txt")), "npm ran after a failed copy");
});

// binary-vet.sh: release files in <name>-<version>/dl, stand-ins for the three scanners and
// the sandbox runner. OSV's stand-in says it found packages in each file whose name matches
// STUB_OSV_PKG (default "tool"), and 0 in every other file, as the real one logs it.
const ELF = "\x7fELF fake binary\n";
function binShare(files = {}) {
  const root = shareWith({ "run.log": finished, ...files });
  const v = path.join(root, "share", "vetting", "tool-2.0.0");
  mkdirSync(path.join(v, "dl"), { recursive: true });
  const said = (scanner) => `echo "${scanner}" >> "$STUB_ROOT/calls.txt"`;
  const fileAfter = (flag) =>
    `while [ $# -gt 0 ]; do if [ "$1" = "${flag}" ]; then out="$2"; fi; shift; done`;
  stub(root, "osv-scanner", [said("osv-scanner"), `echo '{"results":[]}'`]);
  stub(root, "gitleaks", [said("gitleaks"), fileAfter("--report-path"), 'echo "[]" > "$out"']);
  stub(root, "trivy", [said("trivy"), 'echo "trivy $1" >> "$STUB_ROOT/calls.txt"', fileAfter("--output"), `echo '{"Results":[]}' > "$out"`]);
  spineStub(root, [
    '(cd sandbox && find . -type f | sort | tr "\\n" " ") > "$STUB_ROOT/pushed.txt"',
    'printf "%s\\n" "$@" > "$STUB_ROOT/args.txt"',
  ]);
  const read = (name) => (existsSync(path.join(root, name)) ? readFileSync(path.join(root, name), "utf8") : "");
  return { root, v, read };
}
function tarInto(v, name, files) {
  const src = mkdtempSync(path.join(tmpdir(), "rel-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(src, f)), { recursive: true });
    writeFileSync(path.join(src, f), text);
  }
  const r = spawnSync("tar", ["-czf", path.join(v, "dl", name), "-C", src, "."], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return src;
}

test("a release binary is unpacked, read once by each of the three scanners, and started in the sandbox from the copy", { skip }, async () => {
  const { root, v, read } = binShare({ "share/vetting/tool-2.0.0/copy/stale": ELF });
  tarInto(v, "tool-x86_64.tar.gz", { "tool-2.0.0/tool": ELF, "tool-2.0.0/README.md": "hi\n" });
  writeFileSync(path.join(v, "dl", "tool-x86_64.tar.gz.sha256"), "abc  tool-x86_64.tar.gz\n");
  const r = await runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./tool-2.0.0/tool --version"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^BINARY tool-2\.0\.0\/tool: OSV 5, Trivy 0 packages$/m);
  assert.ok(!existsSync(path.join(v, "copy", "stale")), "an earlier copy was scanned");
  assert.ok(!existsSync(path.join(v, "copy", "tool-x86_64.tar.gz.sha256")), "a checksum file was scanned as code");
  // Trivy reads binaries only in rootfs mode; the sandbox gets the copy and the probe.
  assert.match(read("calls.txt"), /^trivy\ntrivy rootfs\nsandbox-run\nspine gitleaks\nspine osv-scanner\n$/);
  assert.deepEqual(read("pushed.txt").trim().split(" ").sort(), ["./sandbox-probe.sh", "./tool-2.0.0/README.md", "./tool-2.0.0/tool"]);
  const args = read("args.txt").trimEnd().split("\n");
  assert.match(args[7], /\/share\/vetting\/tool-2\.0\.0\/out\/spine-vet\.json$/);
  args.splice(7, 1, "<report>");
  assert.deepEqual(args, [
    "--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", "<report>", "--", "bash", "sandbox-probe.sh", "--cmd", "true", "./tool-2.0.0/tool --version",
  ]);
  assert.match(r.out, /^sandbox exit 0$/m);
});

test("a binary with no package list is no result, unless OSV read the tag's lockfile in lock/", { skip }, async () => {
  const bare = binShare();
  writeFileSync(path.join(bare.v, "dl", "jj"), ELF);
  const locked = binShare({ "share/vetting/tool-2.0.0/lock/Cargo.lock": "version = 3\n" });
  writeFileSync(path.join(locked.v, "dl", "jj"), ELF);
  const [a, b] = await Promise.all([
    runIn(bare.root, "binary-vet.sh", ["tool", "2.0.0", "./jj --version"], { STUB_OSV_PKG: "nothing" }),
    runIn(locked.root, "binary-vet.sh", ["tool", "2.0.0", "./jj --version"], { STUB_OSV_PKG: "Cargo.lock" }),
  ]);
  assert.equal(a.status, 3, a.out);
  assert.match(a.out, /^OSV: no report /m);
  assert.match(a.out, /^BINARY jj: no result \(no packages in the file and no lockfile in lock\//m);
  assert.equal(b.status, 0, b.out);
  assert.match(b.out, /^BINARY jj: no packages in the file; covered by lock\/Cargo\.lock \(only if it is the lockfile of this tag\)$/m);
});

test("a release that holds a symbolic link stops before any scanner, and so does an empty dl/", { skip }, async () => {
  const { root, v, read } = binShare();
  const src = mkdtempSync(path.join(tmpdir(), "rel-"));
  writeFileSync(path.join(src, "tool"), ELF);
  spawnSync("ln", ["-s", "/etc/passwd", path.join(src, "notes")]);
  assert.equal(spawnSync("tar", ["-czf", path.join(v, "dl", "tool.tar.gz"), "-C", src, "."]).status, 0);
  const empty = binShare();
  const emptyNoCmd = binShare();
  const [r, e, noCmd] = await Promise.all([
    runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./tool --version"]),
    runIn(empty.root, "binary-vet.sh", ["tool", "2.0.0", "./tool --version"]),
    runIn(emptyNoCmd.root, "binary-vet.sh", ["tool", "2.0.0"]),
  ]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /VETTING: stopped, the download holds a link or special file \(notes\)/);
  assert.equal(read("calls.txt"), "", "a scanner ran on a copy with a link");
  assert.equal(e.status, 2, e.out);
  assert.match(e.out, /VETTING: stopped, no downloads in /);
  assert.equal(noCmd.status, 2, "a run without a start command");
  assert.match(noCmd.out, /usage:/i);
});

test("a link from one download stops the run before the next download can write through it", { skip }, async () => {
  const { root, v, read } = binShare();
  const outside = path.join(root, "outside");
  mkdirSync(outside);
  const src = mkdtempSync(path.join(tmpdir(), "rel-"));
  spawnSync("ln", ["-s", path.join(outside, "rc"), path.join(src, "zz")]);
  assert.equal(spawnSync("tar", ["-czf", path.join(v, "dl", "aa.tar.gz"), "-C", src, "."]).status, 0);
  writeFileSync(path.join(v, "dl", "zz"), ELF);
  const r = await runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./zz"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /VETTING: stopped, the download holds a link or special file \(zz\)/);
  assert.ok(!existsSync(path.join(outside, "rc")), "the second download wrote through the link");
  assert.equal(read("calls.txt"), "");
});

test("a download that is neither an archive it opens nor a binary stops the run; a bad name too", { skip }, async () => {
  const { root, v, read } = binShare();
  writeFileSync(path.join(v, "dl", "tool.deb"), "!<arch>\n");
  const badPairs = [["../tool", "2.0.0"], ["tool", "2.0.0/../../x"], ["tool", "a b"]];
  const [r, ...badResults] = await Promise.all([
    runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./tool"]),
    ...badPairs.map(([name, ver]) => runIn(root, "binary-vet.sh", [name, ver, "./tool"])),
  ]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /tool\.deb is not an archive this script opens nor a binary/);
  assert.equal(read("calls.txt"), "");
  badPairs.forEach(([name, ver], i) => {
    const b = badResults[i];
    assert.equal(b.status, 2, `${name} ${ver}: ${b.out}`);
    assert.match(b.out, /name and version are plain names/);
  });
});

test("a start command that failed in the sandbox is no result", { skip }, async () => {
  const { root, v } = binShare();
  writeFileSync(path.join(root, "run.log"), finished.replace("start exit 0", "start exit 127"));
  writeFileSync(path.join(v, "dl", "tool"), ELF);
  const [r, npm] = await Promise.all([
    runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./wrong/tool --version"]),
    step({ log: finished.replace("start exit 0", "start exit 1") }),
  ]);
  assert.match(r.out, /SANDBOX: no result \(the start command exited 127\)/);
  assert.equal(r.status, 1, r.out);
  // The npm form keeps reading only the runner's exit and the start output line.
  assert.equal(npm.status, 0, npm.out);
});

test("a binary run reads a silent scanner as no report, Trivy alone as coverage, and passes a sandbox failure on", { skip }, async () => {
  const silent = binShare();
  writeFileSync(path.join(silent.v, "dl", "tool"), ELF);

  const trivyOnly = binShare();
  writeFileSync(path.join(trivyOnly.v, "dl", "gobin"), ELF);
  stub(trivyOnly.root, "trivy", [
    'while [ $# -gt 0 ]; do if [ "$1" = "--output" ]; then out="$2"; fi; shift; done',
    `echo '{"Results":[{"Target":"gobin","Packages":[{},{}]}]}' > "$out"`,
  ]);

  const failed = binShare();
  writeFileSync(path.join(failed.v, "dl", "tool"), ELF);
  stub(failed.root, "sandbox-run", ['cat "$STUB_ROOT/run.log"', "exit 1"]);

  const [a, b, c] = await Promise.all([
    runIn(silent.root, "binary-vet.sh", ["tool", "2.0.0", "./tool"], { STUB_SCAN_SILENT: "1" }),
    runIn(trivyOnly.root, "binary-vet.sh", ["tool", "2.0.0", "./gobin"], { STUB_OSV_PKG: "nothing" }),
    runIn(failed.root, "binary-vet.sh", ["tool", "2.0.0", "./tool"]),
  ]);
  assert.match(a.out, /^GITLEAKS: no report$/m);
  assert.equal(a.status, 3, a.out);

  assert.match(b.out, /^BINARY gobin: OSV 0, Trivy 2 packages$/m);
  // OSV read nothing at all, so its own line is still no report.
  assert.match(b.out, /^OSV: no report /m);
  assert.equal(b.status, 3, b.out);

  assert.match(c.out, /SANDBOX: no result \(exit 1\)/);
  assert.equal(c.status, 1, c.out);
});

test("two downloads that hold the same file stop the run; a bare binary is staged runnable", { skip }, async () => {
  const twice = binShare();
  tarInto(twice.v, "tool-x86_64.tar.gz", { "tool-2.0.0/tool": ELF });
  tarInto(twice.v, "tool-aarch64.tar.gz", { "tool-2.0.0/tool": ELF });

  const bare = binShare();
  writeFileSync(path.join(bare.v, "dl", "jj"), ELF, { mode: 0o644 });
  stub(bare.root, "sandbox-run", ['node -e \'process.exit((require("node:fs").statSync("sandbox/jj").mode & 0o100) ? 0 : 1)\' && echo runnable > "$STUB_ROOT/mode.txt"', 'cat "$STUB_ROOT/run.log"']);

  const [a, b] = await Promise.all([
    runIn(twice.root, "binary-vet.sh", ["tool", "2.0.0", "./tool-2.0.0/tool"]),
    runIn(bare.root, "binary-vet.sh", ["tool", "2.0.0", "./jj --version"]),
  ]);
  assert.equal(a.status, 1, a.out);
  assert.match(a.out, /VETTING: stopped, tool-2\.0\.0\/tool is in two downloads: vet them apart/);
  assert.equal(twice.read("calls.txt"), "");
  assert.equal(bare.read("mode.txt"), "runnable\n", b.out);
});

test("a second run of the same release stops while the first holds the lock", { skip }, async () => {
  const { root, v, read } = binShare();
  writeFileSync(path.join(v, "dl", "tool"), ELF);
  const r = await spawnAsync(
    bash,
    [
      "-c",
      `${STUB_ENV}; exec 9> "$2/.run.lock"; flock 9; bash "$1" tool 2.0.0 ./tool; exit $?`,
      "run",
      `${vetting}/binary-vet.sh`,
      v,
    ],
    { cwd: root },
  );
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /VETTING: stopped, another run is vetting tool 2\.0\.0/);
  assert.equal(read("calls.txt"), "");
});

test("pinned-sandbox.sh accepts Spine vetting output and stages pre-unpacked lock/node_modules for offline --network none probes", { skip }, async () => {
  const spineLog = [
    "SANDBOX-RUN: spinevet1234abcd started (Spine rootless vetting, small, network=none, USD 0.0000)",
    "SANDBOX some-cli | Spine rootless (network=none, uid=65534) | node v26.15.0 | install exit 0 | start exit 0 (some-cli --version)",
    "SANDBOX network: none (enforced by Spine rootless container)",
    "SANDBOX files the outside code wrote outside /tmp: 0 (read-only rootfs and /workspace:ro)",
    "SANDBOX processes left running: 0 (container PID namespace destroyed on exit)",
    "SANDBOX start output: some-cli 1.0.0",
    "SANDBOX spine pre-run (pass): age=waived (no --published-at; caller enforces 24h rule), manifest=pass, gitleaks=pass (findings=0), osv=pass (scanned=1, vulns=0)",
    "SANDBOX-RUN: spinevet1234abcd stopped; 0.6 s on Spine rootless (network=none), USD 0.0000",
    "",
  ].join("\n");
  const root = mkdtempSync(path.join(tmpdir(), "step-spine-"));
  try {
    const v = path.join(root, "share", "vetting", "tool-1.0.0");
    mkdirSync(path.join(v, "lock", "node_modules", "some-cli"), { recursive: true });
    mkdirSync(path.join(root, "stub"));
    writeFileSync(path.join(v, "lock", "package.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "package-lock.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "node_modules", "some-cli", "package.json"), '{"name":"some-cli"}\n');
    writeFileSync(path.join(root, "run.log"), spineLog);
    writeFileSync(
      path.join(root, "stub", "sandbox-run.sh"),
      'ls sandbox | sort | tr "\\n" " " > "$STUB_ROOT/pushed.txt"\ncat "$STUB_ROOT/run.log"\nexit 0\n',
    );
    const r = await spawnAsync(
      bash,
      [
        "-c",
        'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
        "step",
        `${vetting}/pinned-sandbox.sh`,
        "tool",
        "some-cli",
        "1.0.0",
      ],
      { cwd: root },
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(
      readFileSync(path.join(root, "pushed.txt"), "utf8").trim().split(/\s+/).sort(),
      ["node_modules", "package-lock.json", "package.json", "sandbox-probe.sh"],
    );
    assert.match(r.stdout, /SANDBOX some-cli \| Spine rootless/);
    assert.ok(!r.stdout.includes("may still be running"), r.stdout);
    assert.ok(!r.stdout.includes("no result"), r.stdout);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pinned-sandbox.sh fails closed on start exit none and on a failed node_modules staging copy", { skip }, async () => {
  // 1. Header reports start exit none -> must fail closed as no result even with exit 0 and SANDBOX start output.
  const noStartLog = [
    "SANDBOX some-cli | Spine rootless (network=none, uid=65534) | node v26.15.0 | install exit 0 | start exit none (no result: no runnable bin)",
    "SANDBOX start output: ",
    "SANDBOX-RUN: spinevet1234abcd stopped; 0.3 s on Spine rootless (network=none), USD 0.0000",
    "",
  ].join("\n");
  const noStart = await step({ log: noStartLog, exit: 0 });
  assert.equal(noStart.status, 1, noStart.out);
  assert.match(noStart.out, /SANDBOX: no result \(no start command ran\)/);

  // 2. Failing cp of lock/node_modules must stop before starting the sandbox runner (exit 2).
  const root = mkdtempSync(path.join(tmpdir(), "step-cpfail-"));
  try {
    const v = path.join(root, "share", "vetting", "tool-1.0.0");
    mkdirSync(path.join(v, "lock", "node_modules", "some-cli"), { recursive: true });
    mkdirSync(path.join(root, "stub"));
    writeFileSync(path.join(v, "lock", "package.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "package-lock.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "node_modules", "some-cli", "package.json"), "{}\n");
    writeFileSync(path.join(root, "stub", "sandbox-run.sh"), 'echo ran > "$STUB_ROOT/ran.txt"\nexit 0\n');
    const r = await spawnAsync(
      bash,
      [
        "-c",
        'cp() { for a in "$@"; do case "$a" in *-a) return 1 ;; esac; done; command cp "$@"; }; export -f cp; export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
        "step",
        `${vetting}/pinned-sandbox.sh`,
        "tool",
        "some-cli",
        "1.0.0",
      ],
      { cwd: root },
    );
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /SANDBOX: no result \(node_modules could not be staged\)/);
    assert.equal(existsSync(path.join(root, "ran.txt")), false, "runner must not start after failed node_modules copy");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pinned-sandbox.sh locks VETTING_BACKEND to spine, rejects depot/bogus, stages .vet-lock for --cmd, and prints Spine cleanup hint", { skip }, async () => {
  const root = mkdtempSync(path.join(tmpdir(), "step-backend-"));
  try {
    const v = path.join(root, "share", "vetting", "tool-1.0.0");
    mkdirSync(path.join(v, "lock", "node_modules", "some-cli"), { recursive: true });
    mkdirSync(path.join(v, "copy"), { recursive: true });
    mkdirSync(path.join(root, "stub"));
    writeFileSync(path.join(v, "lock", "package.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "package-lock.json"), "{}\n");
    writeFileSync(path.join(v, "lock", "node_modules", "some-cli", "package.json"), '{"name":"some-cli"}\n');
    writeFileSync(path.join(v, "copy", "tool"), "#!/bin/sh\necho 1.0.0\n");
    writeFileSync(path.join(root, "run.log"), finished);
    writeFileSync(
      path.join(root, "stub", "sandbox-run.sh"),
      'ls -A sandbox | sort | tr "\\n" " " > "$STUB_ROOT/pushed.txt"\necho "$*" > "$STUB_ROOT/args.txt"\ncat "$STUB_ROOT/run.log"\nexit "${STUB_EXIT:-0}"\n',
    );
    const spine = await spawnAsync(
      bash,
      [
        "-c",
        'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" VETTING_BACKEND=spine PATH="/usr/bin:/bin"; exec bash "$@"',
        "step",
        `${vetting}/pinned-sandbox.sh`,
        "tool",
        "some-cli",
        "1.0.0",
      ],
      { cwd: root },
    );
    assert.equal(spine.status, 0, spine.stdout + spine.stderr);
    assert.match(readFileSync(path.join(root, "args.txt"), "utf8"), /^--backend spine --type small --timeout 900 --vet sandbox/m);
    assert.doesNotMatch(readFileSync(path.join(root, "args.txt"), "utf8"), /--evidence-lock-dir/, "an npm vet never claims .vet-lock/ evidence");
    assert.deepEqual(
      readFileSync(path.join(root, "pushed.txt"), "utf8").trim().split(/\s+/).sort(),
      ["node_modules", "package-lock.json", "package.json", "sandbox-probe.sh"],
      "Spine vetting stages pre-unpacked node_modules alongside lockfiles",
    );

    // --cmd mode stages any tag lockfiles from $V/lock into sandbox/.vet-lock so Spine's recursive OSV scan sees them.
    const binV = path.join(root, "share", "vetting", "bin-2.0.0");
    mkdirSync(path.join(binV, "copy"), { recursive: true });
    mkdirSync(path.join(binV, "lock"), { recursive: true });
    writeFileSync(path.join(binV, "copy", "mybin"), "elf");
    writeFileSync(path.join(binV, "lock", "Cargo.lock"), "version = 3\n");
    const cmdRun = await spawnAsync(
      bash,
      [
        "-c",
        'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
        "step",
        `${vetting}/pinned-sandbox.sh`,
        "--cmd",
        "bin",
        "2.0.0",
        "./mybin --version",
      ],
      { cwd: root },
    );
    assert.equal(cmdRun.status, 0, cmdRun.stdout + cmdRun.stderr);
    assert.deepEqual(
      readFileSync(path.join(root, "pushed.txt"), "utf8").trim().split(/\s+/).sort(),
      [".vet-lock", "mybin", "sandbox-probe.sh"],
    );
    assert.equal(existsSync(path.join(binV, "sandbox", ".vet-lock", "Cargo.lock")), true);
    // Only a --cmd run that staged .vet-lock/ tells Spine it holds OSV-only evidence.
    assert.match(readFileSync(path.join(root, "args.txt"), "utf8"), / --vet sandbox --evidence-lock-dir --report /);

    // A --cmd run with an empty or missing lock/ stages no .vet-lock/ and does not send the flag.
    for (const [name, makeLock] of [["empty", true], ["nolock", false]]) {
      const nV = path.join(root, "share", "vetting", `${name}-3.0.0`);
      mkdirSync(path.join(nV, "copy"), { recursive: true });
      if (makeLock) mkdirSync(path.join(nV, "lock"), { recursive: true });
      writeFileSync(path.join(nV, "copy", "mybin"), "elf");
      const noLock = await spawnAsync(
        bash,
        [
          "-c",
          'export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
          "step",
          `${vetting}/pinned-sandbox.sh`,
          "--cmd",
          name,
          "3.0.0",
          "./mybin --version",
        ],
        { cwd: root },
      );
      assert.equal(noLock.status, 0, noLock.stdout + noLock.stderr);
      assert.equal(existsSync(path.join(nV, "sandbox", ".vet-lock")), false, `${name}: no .vet-lock staged`);
      assert.match(readFileSync(path.join(root, "args.txt"), "utf8"), / --vet sandbox --report /, `${name}: runner called`);
      assert.doesNotMatch(readFileSync(path.join(root, "args.txt"), "utf8"), /--evidence-lock-dir/, `${name}: no evidence flag`);
    }

    for (const badVal of ["depot", "bogus"]) {
      const bad = await spawnAsync(
        bash,
        [
          "-c",
          `export STUB_ROOT="$PWD" VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" VETTING_BACKEND=${badVal} PATH="/usr/bin:/bin"; exec bash "$@"`,
          "step",
          `${vetting}/pinned-sandbox.sh`,
          "tool",
          "some-cli",
          "1.0.0",
        ],
        { cwd: root },
      );
      assert.equal(bad.status, 2, bad.stdout + bad.stderr);
      assert.match(bad.stdout + bad.stderr, /VETTING_BACKEND must be spine/);
    }

    writeFileSync(path.join(root, "run.log"), "SANDBOX-RUN: spinevet1234abcd started (Spine rootless vetting, small, network=none, USD 0.0000)\n");
    const cutSpine = await spawnAsync(
      bash,
      [
        "-c",
        'export STUB_ROOT="$PWD" STUB_EXIT=124 VETTING_SHARE="$PWD/share" VETTING_RUNNER="$PWD/stub/sandbox-run.sh" PATH="/usr/bin:/bin"; exec bash "$@"',
        "step",
        `${vetting}/pinned-sandbox.sh`,
        "tool",
        "some-cli",
        "1.0.0",
      ],
      { cwd: root },
    );
    assert.equal(cutSpine.status, 1, cutSpine.stdout + cutSpine.stderr);
    assert.match(cutSpine.stdout + cutSpine.stderr, /check rootless docker ps -f label=spine\.runner=1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Either scanner's name as a command, written any way (indented, by path, after a prefix); not a
// file name such as gitleaks.json, and not the upper-case labels the summary prints.
const RUNS_SCANNER = /(^|[^\w$-])(osv-scanner|gitleaks)(?![\w.-])/m;

// Replay: each vetting run scans each file once per scanner. Gitleaks and OSV-Scanner run only
// in Spine's pre-run (the sandbox step), Trivy only in the script; a second copy fails here.
test("each scanner runs once per vetting run, npm and binary alike", { skip }, async () => {
  const npm = vetShare();
  const bin = binShare();
  writeFileSync(path.join(bin.v, "dl", "tool"), ELF);
  const [a, b] = await Promise.all([
    runIn(npm.root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"]),
    runIn(bin.root, "binary-vet.sh", ["tool", "2.0.0", "./tool"]),
  ]);
  assert.equal(a.status, 0, a.out);
  assert.equal(b.status, 0, b.out);
  for (const calls of [npm.calls(), bin.read("calls.txt")]) {
    const count = (name) => calls.split("\n").filter((l) => l === name).length;
    assert.equal(count("spine gitleaks"), 1, calls);
    assert.equal(count("spine osv-scanner"), 1, calls);
    assert.equal(count("trivy"), 1, calls);
    assert.equal(count("gitleaks"), 0, `a second Gitleaks scan ran:\n${calls}`);
    assert.equal(count("osv-scanner"), 0, `a second OSV-Scanner scan ran:\n${calls}`);
  }
  // And no vetting script calls either scanner itself.
  for (const script of ["pinned-vet.sh", "binary-vet.sh", "pinned-sandbox.sh"]) {
    const text = readFileSync(path.join(vetting, script), "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    assert.ok(!RUNS_SCANNER.test(text), `${script} names a scanner of its own`);
  }
  // The check catches a call however it is written, and passes file names and printed labels.
  for (const call of ["gitleaks detect", "  gitleaks detect", "/usr/local/bin/gitleaks detect", '"$HOME"/bin/osv-scanner scan', "./gitleaks dir .", "x=$(command -v osv-scanner)", "exec gitleaks"]) {
    assert.ok(RUNS_SCANNER.test(call), call);
  }
  for (const other of ["echo GITLEAKS: ok", "rm -f out/gitleaks.json", "$gitleaks_dir"]) assert.ok(!RUNS_SCANNER.test(other), other);
});

test("Gitleaks findings from Spine's pre-run are printed as before, grouped by rule and file", { skip }, async () => {
  const { root } = vetShare();
  const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], { STUB_GITLEAKS_FINDINGS: "3" });
  assert.match(r.out, /^GITLEAKS: 3 findings$/m);
  assert.match(r.out, /^  2 generic-api-key node_modules\/x\/f0\.js$/m);
  assert.match(r.out, /^  1 generic-api-key node_modules\/x\/f1\.js$/m);
  assert.match(r.out, /^OSV: read 1 packages;/m);
});

test("outside code that brings its own .vet-lock, at any depth and as a file or link, is no result", { skip }, async () => {
  const cases = [
    { ".vet-lock/Cargo.lock": "version = 3\n" },
    { "pkg/.vet-lock/Cargo.lock": "version = 3\n" },
    { "pkg/deep/.vet-lock": "x\n" },
  ];
  for (const files of cases) {
    const { root, v, read } = binShare();
    tarInto(v, "tool.tar.gz", { "tool": ELF, ...files });
    const r = await runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./tool"], { STUB_OSV_PKG: "Cargo.lock" });
    assert.match(r.out, /SANDBOX: no result \(the code to vet holds \.vet-lock: vet it by hand\)/, Object.keys(files).join());
    assert.notEqual(r.status, 0, r.out);
    assert.ok(!read("calls.txt").includes("spine"), "the release was sent to the sandbox");
  }
  // A link of that name, and an npm package that brings one in its node_modules.
  const linked = binShare();
  mkdirSync(path.join(linked.v, "copy"), { recursive: true });
  writeFileSync(path.join(linked.v, "copy", "tool"), ELF);
  symlinkSync("/nonexistent", path.join(linked.v, "copy", ".vet-lock"));
  const l = await runIn(linked.root, "pinned-sandbox.sh", ["--cmd", "tool", "2.0.0", "./tool"]);
  assert.match(l.out, /SANDBOX: no result \(the code to vet holds \.vet-lock/);
  assert.notEqual(l.status, 0, l.out);
  assert.ok(!linked.read("calls.txt").includes("spine"), "the copy was sent to the sandbox");
  // A copy folder that is itself a link: searched through, as the staging copy reads through it.
  const via = binShare();
  mkdirSync(path.join(via.root, "elsewhere", ".vet-lock"), { recursive: true });
  writeFileSync(path.join(via.root, "elsewhere", "tool"), ELF);
  symlinkSync(path.join(via.root, "elsewhere"), path.join(via.v, "copy"));
  const h = await runIn(via.root, "pinned-sandbox.sh", ["--cmd", "tool", "2.0.0", "./tool"]);
  assert.match(h.out, /SANDBOX: no result \(the code to vet holds \.vet-lock/);
  assert.notEqual(h.status, 0, h.out);
  assert.ok(!via.read("calls.txt").includes("spine"), "the copy was sent to the sandbox");
  // npm: pinned-vet.sh rebuilds lock/node_modules, so these plant it where the sandbox step reads,
  // as a folder, a file and a link.
  const plants = [
    (d) => mkdirSync(path.join(d, "evil", ".vet-lock"), { recursive: true }),
    (d) => { mkdirSync(path.join(d, "evil"), { recursive: true }); writeFileSync(path.join(d, "evil", ".vet-lock"), "x\n"); },
    (d) => { mkdirSync(path.join(d, "evil"), { recursive: true }); symlinkSync("/nonexistent", path.join(d, "evil", ".vet-lock")); },
  ];
  for (const plant of plants) {
    const npm = vetShare();
    plant(path.join(npm.v, "lock", "node_modules"));
    const n = await runIn(npm.root, "pinned-sandbox.sh", ["tool", "some-cli", "2.0.0"]);
    assert.match(n.out, /SANDBOX: no result \(the code to vet holds \.vet-lock/);
    assert.notEqual(n.status, 0, n.out);
    // No call log at all: nothing was started.
    assert.ok(!existsSync(path.join(npm.root, "calls.txt")) || !npm.calls().includes("spine"), "the package was sent to the sandbox");
  }
});

test("a file OSV read outside the sandbox never counts for a binary of the same name", { skip }, async () => {
  const { root, v } = binShare();
  writeFileSync(path.join(v, "dl", "tool"), ELF);
  const r = await runIn(root, "binary-vet.sh", ["tool", "2.0.0", "./tool"], { STUB_OSV_PKG: "nothing", STUB_OSV_OUTSIDE: "tool" });
  assert.match(r.out, /^BINARY tool: no result/m, r.out);
  assert.equal(r.status, 3, r.out);
});

test("OSV findings from Spine's pre-run are printed and fail the vetting, npm and binary alike", { skip }, async () => {
  const npm = vetShare();
  const bin = binShare();
  writeFileSync(path.join(bin.v, "dl", "tool"), ELF);
  const [a, b] = await Promise.all([
    runIn(npm.root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], { STUB_OSV_VULNS: "2" }),
    runIn(bin.root, "binary-vet.sh", ["tool", "2.0.0", "./tool"], { STUB_OSV_VULNS: "2" }),
  ]);
  for (const r of [a, b]) {
    assert.match(r.out, /^OSV: read \d+ packages; \{"high":1,"medium":1\}$/m, r.out);
    assert.match(r.out, /^  high lodash@4\.17\.20 GHSA-test-0000$/m, r.out);
    assert.notEqual(r.status, 0, r.out);
  }
});

test("a Gitleaks scan that gave no result, or a Spine report unreadable or of another schema, is no report", { skip }, async () => {
  const runs = [
    [{ STUB_GITLEAKS_STATUS: "no-result" }, /^GITLEAKS: no report$/m],
    [{ STUB_GITLEAKS_STATUS: "error" }, /^GITLEAKS: no report$/m],
    [{ STUB_REPORT_RAW: "{not json" }, /^GITLEAKS: no report$/m],
    [{ STUB_REPORT_RAW: JSON.stringify({ schemaVersion: 2, preRun: { gitleaks: { status: "pass", findingsCount: 0, findings: [] }, osv: { status: "pass", packagesScanned: 9, findings: [] } } }) }, /^GITLEAKS: no report$/m],
  ];
  for (const [env, want] of runs) {
    const { root } = vetShare();
    const r = await runIn(root, "pinned-vet.sh", ["tool", "some-cli", "2.0.0"], env);
    assert.match(r.out, want, JSON.stringify(env));
    assert.match(r.out, env.STUB_GITLEAKS_STATUS ? /^OSV: read 1 packages;/m : /^OSV: no report/m, JSON.stringify(env));
    assert.equal(r.status, 3, `${JSON.stringify(env)}\n${r.out}`);
  }
});
});
