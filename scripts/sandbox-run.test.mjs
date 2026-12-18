// sandbox-run.mjs: Spine-only hardened untrusted `--vet` sandbox runner (skills/cookbook/scripts).
// Depot sandboxes were retired on 17 December 2026 (owner Stop #1 cutover) with zero fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHECKER_COPY_ROOT,
  CHECKER_COPY_STALE_MS,
  checkerCopyRoot,
  privateChainProblem,
  INTERRUPTED,
  MASK,
  NOT_STARTED,
  SPINE_VET_CONTAINER_USER,
  SPINE_VET_IMAGE,
  SPINE_VET_KILL_GRACE_MS,
  SPINE_VET_MARGIN_SECONDS,
  SPINE_VET_MAX_TIMEOUT,
  SPINE_VET_PROBE_SCRIPT,
  SPINE_VET_SCRIPTS,
  TIMED_OUT,
  UPLOAD_LIST,
  VETTING_ROOT,
  buildSanitizedSpineEnv,
  buildSpineVetArgs,
  detectSpineShadowVettingConfig,
  listEntry,
  main,
  masker,
  normalKey,
  parseArgs,
  parseVetProbeCommand,
  pinCheckerSnapshot,
  reportPath,
  resolveSpineVetScript,
  scan,
  spawnSpineVet,
  sweepStaleCheckerCopies,
  validateSpineVetReport,
  valueHash,
  vetFolder,
  writeReport,
} from "../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs";

const args = (...a) => parseArgs(a);

function makeSpineReport(over = {}) {
  const base = {
    schemaVersion: 1,
    verdict: "pass",
    exitCode: 0,
    reasons: [],
    staging: { readOnlyMount: true },
    preRun: {
      status: "pass",
      age: { status: "waived" },
      manifest: { status: "pass" },
      gitleaks: { status: "pass", findingsCount: 0 },
      osv: { status: "pass", packagesScanned: 12, vulnerabilitiesCount: 0 },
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
      stdout: "SANDBOX left-pad | Spine rootless (network=none, uid=65534) | node v26.15.0 | install exit 0 | start exit 0 (left-pad --version)\nSANDBOX start output: 1.0.0\n",
    },
  };
  return {
    ...base,
    ...over,
    staging: { ...base.staging, ...(over.staging ?? {}) },
    preRun: { ...base.preRun, ...(over.preRun ?? {}) },
    sandbox: { ...base.sandbox, ...(over.sandbox ?? {}) },
  };
}

function world(over = {}) {
  const out = [];
  let now = 1_700_000_000_000;
  const deps = {
    vetFolder: (f) => `/vetting/${f}`,
    resolveSpineVetScript: () => "/spine/scripts/spine-vet-sandbox.mjs",
    pinChecker: (script) => ({ repo: "/spine", commit: "a".repeat(40), script, cleanup: () => {} }),
    detectSpineShadowVettingConfig: () => null,
    spineVet: async () => ({ exitCode: 0, stdout: JSON.stringify(makeSpineReport()), stderr: "" }),
    out: (_stream, bytes) => out.push(Buffer.from(bytes).toString("utf8").trimEnd()),
    say: (line) => out.push(line),
    now: () => (now += 1000),
    onSignal: () => () => {},
    ...over,
  };
  return { deps, out };
}

test("source contains zero Depot API endpoints, depot-org/claude-depot keys, or ledger writes", () => {
  const source = readFileSync(new URL("../plugins/cookbook/skills/cookbook/scripts/sandbox-run.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /api\.depot\.dev/);
  assert.doesNotMatch(source, /depot-org|claude-depot/);
  assert.doesNotMatch(source, /ledger\.jsonl/);
  assert.ok(UPLOAD_LIST.endsWith("upload-allowed.txt"));
  assert.ok(VETTING_ROOT.endsWith("vetting"));
});

test("parseArgs locks --vet onto Spine only and fails closed on retired Depot flags (--backend depot, --push, --claude, --list, --stop)", () => {
  const def = args("--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad");
  assert.equal(def.error, undefined);
  assert.equal(def.backend, "spine");
  assert.equal(def.type, "small");
  assert.equal(def.timeout, 900);

  const explicitSpine = args("--backend", "spine", "--type", "default", "--timeout", "600", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad");
  assert.equal(explicitSpine.error, undefined);
  assert.equal(explicitSpine.backend, "spine");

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
  assert.equal(full.evidenceLockDir, undefined);
  const evid = args("--timeout", "900", "--vet", "sandbox", "--evidence-lock-dir", "--", "bash", "sandbox-probe.sh", "--cmd", "true", "./t --version");
  assert.equal(evid.error, undefined);
  assert.equal(evid.evidenceLockDir, true);
  assert.ok(buildSpineVetArgs(evid, "/v/sandbox", parseVetProbeCommand(evid.command)).includes("--evidence-lock-dir"));

  assert.match(args("--backend", "depot", "--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /Depot sandboxes were retired/);
  assert.match(args("--backend", "bogus", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x").error, /--backend must be spine/);
  assert.match(args("--push", ".", "--timeout", "60", "--", "npm", "test").error, /Depot sandboxes were retired.*spine-sandbox\.mjs/);
  assert.match(args("--claude", "--timeout", "60", "--", "echo", "hi").error, /Depot sandboxes were retired/);
  assert.match(args("--list").error, /Depot sandboxes were retired/);
  assert.match(args("--stop", "abc12345").error, /Depot sandboxes were retired/);
  assert.match(args("--timeout", "60", "--", "echo", "hi").error, /--vet <folder> is required/);
  assert.match(args("--pkg-name", "left-pad", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /require --published-at/);
  assert.match(args("--pkg-version", "1.0.0", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /require --published-at/);
  assert.match(args("--published-at", "not-a-date", "--timeout", "60", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /ISO-8601/);
  assert.match(args("--timeout", String(SPINE_VET_MAX_TIMEOUT + 1), "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad").error, /at most 3600 seconds/);
});

test("vetFolder accepts only folders under vetting root containing sandbox-probe.sh", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-vet-root-"));
  const outside = mkdtempSync(join(tmpdir(), "sandbox-vet-out-"));
  try {
    const inside = join(root, "pkg-1.0", "sandbox");
    mkdirSync(inside, { recursive: true });
    assert.throws(() => vetFolder(inside, root), /must hold sandbox-probe\.sh/);
    writeFileSync(join(inside, "sandbox-probe.sh"), "#!/bin/sh\n");
    assert.equal(vetFolder(inside, root), inside);
    writeFileSync(join(outside, "sandbox-probe.sh"), "#!/bin/sh\n");
    assert.throws(() => vetFolder(outside, root), /must lie under/);
    const link = join(root, "escape");
    symlinkSync(outside, link);
    assert.throws(() => vetFolder(link, root), /must lie under/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("listEntry, normalKey, masker, and scan helpers keep existing safety contracts", () => {
  assert.equal(normalKey("https://github.com/TOKYO-BEANS/claude-cookbook.git"), "github.com/tokyo-beans/claude-cookbook");
  assert.equal(normalKey("git@github.com:TOKYO-BEANS/spine.git"), "github.com/tokyo-beans/spine");
  const hash = valueHash("dummy-secret");
  const text = `# comment\ngithub.com/tokyo-beans/demo data: fixtures/a.csv allow-value: generic-api-key:${hash}\n`;
  assert.deepEqual(listEntry("github.com/tokyo-beans/demo", text), { data: ["fixtures/a.csv"], allow: [`generic-api-key:${hash}`] });
  assert.equal(listEntry("github.com/tokyo-beans/other", text), null);

  const chunks = [];
  const m = masker("SECRET123456", (b) => chunks.push(Buffer.from(b).toString("latin1")));
  m.push(Buffer.from("pre SEC", "latin1"));
  m.push(Buffer.from("RET123456 post", "latin1"));
  m.flush();
  assert.equal(chunks.join(""), `pre ${MASK} post`);

  const tmp = mkdtempSync(join(tmpdir(), "sandbox-scan-"));
  try {
    const dir = join(tmp, "copy");
    mkdirSync(dir);
    writeFileSync(join(dir, ".gitleaksignore"), "ignored\n");
    const clean = scan(dir, tmp, [], {
      runGitleaks: (a) => {
        assert.equal(existsSync(join(dir, ".gitleaksignore")), false, ".gitleaksignore must be hidden during scan");
        writeFileSync(a[a.indexOf("--report-path") + 1], "[]");
        return { status: 0 };
      },
    });
    assert.deepEqual(clean, { ok: true });
    assert.equal(existsSync(join(dir, ".gitleaksignore")), true);

    const finding = scan(dir, tmp, [], {
      runGitleaks: (a) => {
        writeFileSync(a[a.indexOf("--report-path") + 1], JSON.stringify([{ RuleID: "generic-api-key", File: `${dir}/a.txt`, Secret: "supersecret" }]));
        return { status: 3 };
      },
    });
    assert.equal(finding.ok, false);
    assert.doesNotMatch(finding.reason, /supersecret/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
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
  assert.ok(!spineArgs.includes("--evidence-lock-dir"), "Spine honours .vet-lock/ evidence only on the caller's opt-in");
  assert.match(SPINE_VET_SCRIPTS[0], /\/\.local\/share\/spine\/shadow-main\/scripts\/spine-vet-sandbox\.mjs$/, "landed Spine code is tried first");
  assert.match(SPINE_VET_SCRIPTS[1], /\/work\/spine\/scripts\/spine-vet-sandbox\.mjs$/);
  assert.equal(spineArgs[spineArgs.indexOf("--image") + 1], SPINE_VET_IMAGE);
  assert.equal(spineArgs.at(-1), SPINE_VET_PROBE_SCRIPT);
  assert.ok(Buffer.byteLength(SPINE_VET_PROBE_SCRIPT, "utf8") < 4096, "probe command must stay under Spine MAX_VETTING_COMMAND_BYTES");

  const body = SPINE_VET_PROBE_SCRIPT.replace(/^node -e '/, "").replace(/'$/, "");
  const check = spawnSync(process.execPath, ["--input-type=commonjs", "--check"], { input: body, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("validateSpineVetReport enforces fail-closed invariants on every verdict and hardening field", () => {
  assert.deepEqual(validateSpineVetReport(makeSpineReport(), 0), { ok: true, exitCode: 0, reason: "" });
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "fail", exitCode: 1, reasons: ["gitleaks: 1 secret"] }), 1).exitCode, 1);
  assert.equal(validateSpineVetReport(makeSpineReport({ verdict: "fail", exitCode: 1 }), 0).exitCode, 1);
  assert.deepEqual(
    validateSpineVetReport(makeSpineReport({ sandbox: { backend: "remote", hardeningVerified: false, hardeningBoundary: "remote-daemon-policy" } }), 0),
    { ok: true, exitCode: 0, reason: "" },
  );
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
  const timedOutUnhardened = validateSpineVetReport(
    makeSpineReport({ verdict: "no-result", exitCode: TIMED_OUT, sandbox: { status: "no-result", backend: "docker", network: true, timedOut: true } }),
    TIMED_OUT,
  );
  assert.equal(timedOutUnhardened.ok, false);
  assert.equal(timedOutUnhardened.exitCode, 1);
  assert.equal(timedOutUnhardened.hardeningViolation, true);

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

test("main Spine-only --vet path: zero Depot fallback on pass, fail, missing CLI, hardening breach, timeout, and interrupt", async () => {
  const seenInvocations = [];
  const passWorld = world({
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

  const failWorld = world({
    spineVet: async () => ({ exitCode: 1, stdout: JSON.stringify(makeSpineReport({ verdict: "fail", exitCode: 1, reasons: ["gitleaks: 1 secret finding(s)"] })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], failWorld.deps), 1);
  assert.match(failWorld.out.at(-1), /verdict=fail.*gitleaks/);

  const missingWorld = world({ resolveSpineVetScript: () => null });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], missingWorld.deps), NOT_STARTED);
  assert.match(missingWorld.out.join("\n"), /not started: no result.*spine-vet-sandbox\.mjs not found/);
  assert.doesNotMatch(missingWorld.out.join("\n"), /--backend depot|Depot/);

  const noResultWorld = world({
    spineVet: async () => ({ exitCode: NOT_STARTED, stdout: JSON.stringify(makeSpineReport({ verdict: "no-result", exitCode: NOT_STARTED, reasons: ["osv: no result"] })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], noResultWorld.deps), NOT_STARTED);
  assert.doesNotMatch(noResultWorld.out.join("\n"), /--backend depot|Depot/);

  const unhardenedWorld = world({
    spineVet: async () => ({ exitCode: 0, stdout: JSON.stringify(makeSpineReport({ sandbox: { network: true } })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], unhardenedWorld.deps), 1);
  assert.match(unhardenedWorld.out.join("\n"), /hardening contradiction \(network was not disabled\): needs owner review/);

  const timeoutWorld = world({
    spineVet: async () => ({ exitCode: TIMED_OUT, stdout: JSON.stringify(makeSpineReport({ verdict: "no-result", exitCode: TIMED_OUT, sandbox: { status: "no-result", timedOut: true } })), stderr: "" }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], timeoutWorld.deps), TIMED_OUT);

  let triggerInterrupt;
  const interruptWorld = world({
    onSignal: (end) => { triggerInterrupt = end; return () => {}; },
    spineVet: async (_script, _args, opts) => new Promise((resolve) => {
      opts.signal.addEventListener("abort", () => resolve({ exitCode: 1, stdout: "", stderr: "" }));
      setImmediate(() => triggerInterrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], interruptWorld.deps), INTERRUPTED);
  assert.match(interruptWorld.out.at(-1), /^SANDBOX-RUN: spinevet[0-9a-f]{8} stopped; interrupted$/);

  let triggerSigkillInterrupt;
  const sigkillInterruptWorld = world({
    onSignal: (end) => { triggerSigkillInterrupt = end; return () => {}; },
    spineVet: async (_script, _args, opts) => new Promise((resolve) => {
      opts.signal.addEventListener("abort", () => resolve({ exitCode: null, signal: "SIGKILL", forceKilled: true, stdout: "", stderr: "" }));
      setImmediate(() => triggerSigkillInterrupt("interrupted"));
    }),
  });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "left-pad"], sigkillInterruptWorld.deps), INTERRUPTED);
  assert.match(sigkillInterruptWorld.out.join("\n"), /interrupted; the Spine vetting container may still be running/);

  let triggerHardeningInterrupt;
  const hardeningInterruptWorld = world({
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

test("resolveSpineVetScript ignores symlinks; detectSpineShadowVettingConfig requires matching profile", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-spine-resolve-"));
  try {
    const real = join(dir, "real.mjs");
    const link = join(dir, "link.mjs");
    writeFileSync(real, "// ok\n");
    symlinkSync(real, link);
    assert.equal(resolveSpineVetScript([join(dir, "missing.mjs"), link]), null);
    assert.equal(resolveSpineVetScript([link, real]), real);
    assert.equal(detectSpineShadowVettingConfig({ socketPath: join(dir, "none.sock"), snapshotDir: dir, policyPath: real }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SPINE_VET_PROBE_SCRIPT fails closed (exit 3) when no runnable bin or start command, and skips .vet-lock on copyDir", { skip: process.platform === "win32" }, () => {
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

    const noStart = spawnSync(process.execPath, ["-e", body], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, VET_MODE: "cmd", VET_INSTALL_CMD: "true", VET_START_CMD: "" },
    });
    assert.equal(noStart.status, 3, noStart.stdout + noStart.stderr);
    assert.match(noStart.stdout, /start exit none \(no result: no start command\)/);

    assert.ok(SPINE_VET_PROBE_SCRIPT.includes('e.name===".vet-lock"'));
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("runSpineVet enforces host-side deadline timer and waits for teardown (exit 124 / 1 / 130)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let abortedClean = false;
  const cleanWorld = world({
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
  assert.match(cleanWorld.out.at(-1), /^SANDBOX-RUN: spinevet[0-9a-f]{8} stopped; timed out after 10 seconds$/);

  let abortedHung = false;
  const hungWorld = world({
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

  const timedOutBreachWorld = world({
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

  let triggerHungInterrupt;
  const hungInterruptWorld = world({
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

test("writeReport never writes through a link or over a file at its temp path, and leaves the target as it was", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sr-write-"));
  try {
    const at = join(root, "spine-vet.json");
    const target = join(root, "target.txt");
    writeFileSync(target, "keep\n");
    // A link planted at the temp name: refused, the target untouched, no report written.
    symlinkSync(target, `${at}.fixed.tmp`);
    assert.throws(() => writeReport(at, { a: 1 }, () => "fixed"), /EEXIST/);
    assert.equal(readFileSync(target, "utf8"), "keep\n");
    assert.equal(existsSync(at), false);
    // A plain file planted there: refused alike, and left as it was.
    writeFileSync(`${at}.plain.tmp`, "theirs\n");
    assert.throws(() => writeReport(at, { a: 1 }, () => "plain"), /EEXIST/);
    assert.equal(readFileSync(`${at}.plain.tmp`, "utf8"), "theirs\n");
    assert.equal(existsSync(at), false);
    // A fresh name: the report is written, with no temp file left behind.
    writeReport(at, { a: 2 });
    assert.deepEqual(JSON.parse(readFileSync(at, "utf8")), { a: 2 });
    assert.deepEqual(readdirSync(root).filter((f) => f.startsWith("spine-vet.json.") && !f.includes("fixed") && !f.includes("plain")), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--report keeps Spine's report (pass or fail) outside the --vet folder, and removes an earlier one first", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "sr-report-"));
  try {
    const v = join(root, "tool-1.0.0");
    const sb = join(v, "sandbox");
    mkdirSync(join(v, "out"), { recursive: true });
    mkdirSync(sb);
    const at = join(v, "out", "spine-vet.json");
    assert.equal(args("--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", at, "--", "bash", "sandbox-probe.sh", "x").report, at);
    for (const bad of [["--report", "--", "bash", "sandbox-probe.sh", "x"], ["--report", "--include-trivy", "--", "bash", "x"], ["--report"]]) {
      const r = args("--timeout", "9", "--vet", "sandbox", ...bad);
      assert.equal(r.error, "--report needs a file path", bad.join(" "));
      assert.equal(r.report, undefined);
    }

    // A passing pre-run keeps its report, for vet-summary.mjs to read.
    writeFileSync(at, "stale\n");
    const passing = world({ vetFolder: () => sb });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", at, "--", "bash", "sandbox-probe.sh", "x"], passing.deps), 0);
    assert.equal(JSON.parse(readFileSync(at, "utf8")).preRun.osv.packagesScanned, 12);

    // A failed pre-run still keeps its report: what it found is printed from it.
    const failing = makeSpineReport({ verdict: "fail", exitCode: 1, preRun: { status: "fail", gitleaks: { status: "fail", findingsCount: 2, findings: [] } } });
    writeFileSync(at, "stale\n");
    const w = world({ vetFolder: () => sb, spineVet: async () => ({ exitCode: 1, stdout: JSON.stringify(failing), stderr: "" }) });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", at, "--", "bash", "sandbox-probe.sh", "x"], w.deps), 1);
    assert.equal(JSON.parse(readFileSync(at, "utf8")).preRun.gitleaks.findingsCount, 2);

    // No report from Spine: the earlier file is gone, never read as this run's.
    writeFileSync(at, "stale\n");
    const none = world({ vetFolder: () => sb, spineVet: async () => ({ exitCode: NOT_STARTED, stdout: "", stderr: "boom" }) });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", at, "--", "bash", "sandbox-probe.sh", "x"], none.deps), NOT_STARTED);
    assert.equal(existsSync(at), false);

    // Inside the uploaded folder, or through a link, it is refused before anything runs.
    let ran = false;
    const inside = world({ vetFolder: () => sb, spineVet: async () => { ran = true; return { exitCode: 0, stdout: "", stderr: "" }; } });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--report", join(sb, "r.json"), "--", "bash", "sandbox-probe.sh", "x"], inside.deps), NOT_STARTED);
    assert.match(inside.out.join("\n"), /--report must lie outside the --vet folder/);
    assert.equal(ran, false);
    symlinkSync(sb, join(v, "link"));
    assert.throws(() => reportPath(join(v, "link", "r.json"), sb), /outside the --vet folder/);
    symlinkSync(join(root, "elsewhere.json"), join(v, "out", "linked.json"));
    assert.throws(() => reportPath(join(v, "out", "linked.json"), sb), /plain file/);
    assert.throws(() => reportPath(join(root, "missing", "r.json"), sb), /existing folder/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


// A fixture checker in its own git repository: the entry point imports one helper at start, waits
// for the test to say go, then imports a second helper late, as Spine's CLI does with snapshot-copy.ts.
function fixtureChecker(root) {
  const repo = join(root, "spine");
  mkdirSync(join(repo, "scripts", "lib"), { recursive: true });
  const git = (...a) => {
    const r = spawnSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const report = makeSpineReport();
  const commit = (rev, late = "./lib/late.mjs") => {
    writeFileSync(join(repo, "scripts", "lib", "top.mjs"), `export const REV = ${JSON.stringify(rev)};\n`);
    writeFileSync(join(repo, "scripts", "lib", "late.mjs"), `export const REV = ${JSON.stringify(rev)};\n`);
    writeFileSync(join(repo, "scripts", "spine-vet-sandbox.mjs"), [
      'import { existsSync, writeFileSync } from "node:fs";',
      'import { REV as TOP } from "./lib/top.mjs";',
      'const target = process.argv[process.argv.indexOf("--target") + 1];',
      'writeFileSync(`${target}/started`, "");',
      'while (!existsSync(`${target}/go`)) await new Promise((r) => setTimeout(r, 10));',
      `const { REV: LATE } = await import(${JSON.stringify(late)});`,
      `const report = ${JSON.stringify(report)};`,
      "report.fixtureRevs = [TOP, LATE];",
      "console.log(JSON.stringify(report));",
      "",
    ].join("\n"));
    git("add", "-A");
    git("commit", "-q", "-m", `rev ${rev}`);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  return { repo, script: join(repo, "scripts", "spine-vet-sandbox.mjs"), commit, git };
}

async function vetWhileCheckoutMoves({ root, checker, pinChecker, moveTo }) {
  const sb = join(root, "sandbox");
  rmSync(sb, { recursive: true, force: true });
  mkdirSync(sb);
  const at = join(root, "spine-vet.json");
  const w = world({ vetFolder: () => sb, resolveSpineVetScript: () => checker.script, spineVet: spawnSpineVet, pinChecker: pinChecker ?? ((script) => pinCheckerSnapshot(script, { tmp: root })) });
  const run = main(["--type", "small", "--timeout", "60", "--vet", "sandbox", "--report", at, "--", "bash", "sandbox-probe.sh", "x"], w.deps);
  let settled = false;
  run.finally(() => { settled = true; });
  if (moveTo) {
    const until = Date.now() + 30_000;
    while (!existsSync(join(sb, "started"))) {
      if (settled || Date.now() > until) assert.fail(`the fixture checker never started:\n${w.out.join("\n")}`);
      await new Promise((r) => setTimeout(r, 10));
    }
    checker.commit(moveTo);
  }
  writeFileSync(join(sb, "go"), "");
  const code = await run;
  return { code, out: w.out.join("\n"), report: existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : null };
}

test("a checker checkout that moves mid-run: the whole run uses one pinned commit, recorded in the report", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "sr-pin-"));
  try {
    const checker = fixtureChecker(root);
    const a = checker.commit("A");

    // The hazard, reproduced: run in place, the late import reads the commit that landed mid-run.
    const inPlace = (script) => ({ repo: checker.repo, commit: a, script, cleanup: () => {} });
    const mixed = await vetWhileCheckoutMoves({ root, checker, pinChecker: inPlace, moveTo: "B" });
    assert.deepEqual(mixed.report.fixtureRevs, ["A", "B"]);

    // Pinned: the same move leaves every module of the run on the first commit, and the report says which.
    const b0 = checker.commit("A2");
    const pinned = await vetWhileCheckoutMoves({ root, checker, moveTo: "C" });
    assert.equal(pinned.code, 0, pinned.out);
    assert.deepEqual(pinned.report.fixtureRevs, ["A2", "A2"]);
    assert.equal(pinned.report.checker.commit, b0);
    assert.equal(pinned.report.checker.repo, checker.repo);
    assert.match(pinned.out, new RegExp(`^SANDBOX checker: Spine ${b0} `, "m"));
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith("spine-checker-")), []);

    // The next run sees the update.
    const c = spawnSync("git", ["-C", checker.repo, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
    const next = await vetWhileCheckoutMoves({ root, checker });
    assert.equal(next.code, 0, next.out);
    assert.deepEqual(next.report.fixtureRevs, ["C", "C"]);
    assert.equal(next.report.checker.commit, c);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pinCheckerSnapshot copies one commit read-only and refuses a checker of unknown provenance", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "sr-pin-"));
  try {
    const checker = fixtureChecker(root);
    const a = checker.commit("A");
    writeFileSync(join(checker.repo, "scripts", "lib", "late.mjs"), 'export const REV = "dirty";\n');
    const pin = pinCheckerSnapshot(checker.script, { tmp: root });
    try {
      assert.equal(pin.commit, a);
      assert.match(pin.script, /^.+\/spine-checker-[^/]+\/tree\/scripts\/spine-vet-sandbox\.mjs$/);
      assert.equal(readFileSync(join(pin.script, "..", "lib", "late.mjs"), "utf8"), 'export const REV = "A";\n');
      if (process.getuid?.() !== 0) assert.throws(() => writeFileSync(join(pin.script, "..", "lib", "late.mjs"), "x"), /EACCES|EPERM/);
    } finally {
      pin.cleanup();
    }
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith("spine-checker-")), []);

    // Not in git, untracked, or outside the repository: no pin, so no run.
    const loose = join(root, "loose");
    mkdirSync(loose);
    writeFileSync(join(loose, "spine-vet-sandbox.mjs"), "");
    assert.throws(() => pinCheckerSnapshot(join(loose, "spine-vet-sandbox.mjs"), { tmp: root }), /unknown checker provenance/);
    writeFileSync(join(checker.repo, "scripts", "untracked.mjs"), "");
    assert.throws(() => pinCheckerSnapshot(join(checker.repo, "scripts", "untracked.mjs"), { tmp: root }), /unknown checker provenance/);
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith("spine-checker-")), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("no pass without a known checker commit: the run never starts", async () => {
  for (const pinChecker of [
    () => { throw new Error("unknown checker provenance (not in a git repository)"); },
    (script) => ({ repo: "/spine", commit: "", script, cleanup: () => {} }),
    (script) => ({ repo: "/spine", commit: "HEAD", script, cleanup: () => {} }),
    () => null,
  ]) {
    let ran = false;
    let cleaned = false;
    const wrapped = (script) => {
      const p = pinChecker(script);
      return p && { ...p, cleanup: () => { cleaned = true; } };
    };
    const w = world({ pinChecker: wrapped, spineVet: async () => { ran = true; return { exitCode: 0, stdout: JSON.stringify(makeSpineReport()), stderr: "" }; } });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x"], w.deps), NOT_STARTED, w.out.join("\n"));
    assert.match(w.out.join("\n"), /SANDBOX-RUN: not started: no result \(unknown checker provenance/);
    assert.equal(ran, false);
    if (pinChecker.length > 0 && pinChecker("/s")) assert.equal(cleaned, true);
  }
});

test("pinCheckerSnapshot: a failed archive or unpack leaves no copy; stale copies of killed runs are swept", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "sr-pin-"));
  try {
    const checker = fixtureChecker(root);
    checker.commit("A");
    assert.throws(() => pinCheckerSnapshot(checker.script, { tmp: root, tarCmd: "false" }), /unknown checker provenance \(the copy of [0-9a-f]{40} could not be unpacked\)/);
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith("spine-checker-")), []);
    // A blob of the commit is gone: git archive fails, so no copy and no run.
    const blob = checker.git("rev-parse", "HEAD:scripts/lib/late.mjs");
    rmSync(join(checker.repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
    assert.throws(() => pinCheckerSnapshot(checker.script, { tmp: root }), /unknown checker provenance \(git archive of [0-9a-f]{40} failed\)/);
    assert.deepEqual(readdirSync(root).filter((n) => n.startsWith("spine-checker-")), []);

    // A read-only copy left by a killed run is removed once older than any run can last; a fresh one stays.
    const old = join(root, "spine-checker-old1");
    const fresh = join(root, "spine-checker-new1");
    for (const d of [old, fresh]) {
      mkdirSync(join(d, "tree", "lib"), { recursive: true });
      writeFileSync(join(d, "tree", "lib", "a.mjs"), "");
    }
    const now = Date.now();
    const then = new Date(now - CHECKER_COPY_STALE_MS - 60_000);
    utimesSync(old, then, then);
    spawnSync("chmod", ["-R", "a-w", join(old, "tree"), join(fresh, "tree")]);
    sweepStaleCheckerCopies(root, now);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(fresh), true);
    spawnSync("chmod", ["-R", "u+w", fresh]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a pinned checker that needs an untracked dependency fails closed instead of reading it from the checkout", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "sr-pin-"));
  try {
    const checker = fixtureChecker(root);
    mkdirSync(join(checker.repo, "node_modules", "fixture-dep"), { recursive: true });
    writeFileSync(join(checker.repo, "node_modules", "fixture-dep", "package.json"), JSON.stringify({ name: "fixture-dep", type: "module", exports: "./index.js" }));
    writeFileSync(join(checker.repo, "node_modules", "fixture-dep", "index.js"), 'export const REV = "dep";\n');
    writeFileSync(join(checker.repo, ".gitignore"), "node_modules/\n");
    checker.commit("A", "fixture-dep");
    const inPlace = await vetWhileCheckoutMoves({ root, checker, pinChecker: (script) => ({ repo: checker.repo, commit: "a".repeat(40), script, cleanup: () => {} }) });
    assert.equal(inPlace.code, 0, inPlace.out);
    assert.deepEqual(inPlace.report.fixtureRevs, ["A", "dep"]);
    const pinned = await vetWhileCheckoutMoves({ root, checker });
    assert.equal(pinned.code, NOT_STARTED, pinned.out);
    assert.match(pinned.out, /no result \(Spine vetting sandbox produced no valid JSON report\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a command-runner socket run does not start: the daemon's commit is not recorded", async () => {
  const saved = process.env.SPINE_COMMAND_RUNNER_SOCKET;
  try {
    process.env.SPINE_COMMAND_RUNNER_SOCKET = "/run/spine/runner.sock";
    let started = false;
    const viaEnv = world({ spineVet: async () => { started = true; return { exitCode: 0, stdout: JSON.stringify(makeSpineReport()), stderr: "" }; } });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x"], viaEnv.deps), NOT_STARTED);
    assert.match(viaEnv.out.join("\n"), /unknown checker provenance: the Spine command-runner daemon/);
    assert.equal(started, false);
  } finally {
    if (saved === undefined) delete process.env.SPINE_COMMAND_RUNNER_SOCKET;
    else process.env.SPINE_COMMAND_RUNNER_SOCKET = saved;
  }
  let ran = false;
  const w = world({ detectSpineShadowVettingConfig: () => ({ socketPath: "/run/x.sock", snapshotDir: "/var/x", profile: "vetting-sandbox" }), spineVet: async () => { ran = true; return { exitCode: 0, stdout: JSON.stringify(makeSpineReport()), stderr: "" }; } });
  assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x"], w.deps), NOT_STARTED);
  assert.match(w.out.join("\n"), /unknown checker provenance: the Spine command-runner daemon/);
  assert.equal(ran, false);
});

test("checker copies go to a private folder of this user, never shared /tmp", { skip: process.platform === "win32" }, async () => {
  assert.equal(CHECKER_COPY_ROOT, join(homedir(), ".local", "state", "spine-checker-copies"));
  const root = mkdtempSync(join(tmpdir(), "sr-pin-"));
  try {
    const anyChain = () => null;
    const open = join(root, "copies");
    mkdirSync(open, { mode: 0o777 });
    spawnSync("chmod", ["0777", open]);
    assert.equal(checkerCopyRoot(open, anyChain), open);
    assert.equal(lstatSync(open).mode & 0o777, 0o700);
    const made = checkerCopyRoot(join(root, "new", "copies"), anyChain);
    assert.equal(lstatSync(made).mode & 0o077, 0);
    symlinkSync(open, join(root, "link"));
    assert.throws(() => checkerCopyRoot(join(root, "link"), anyChain), /not a private folder of this user/);

    // Every real ancestor counts: a shared sticky /tmp above the folder is refused.
    const tmpMode = statSync(tmpdir()).mode;
    if ((tmpMode & 0o022) !== 0) assert.throws(() => checkerCopyRoot(open), /is not private: .* can be written by other users/);
    const fake = { "/": [0, 0o40755], "/home": [0, 0o40755], "/home/me": [1000, 0o40750], "/home/me/c": [1000, 0o40700], "/tmp": [0, 0o41777], "/tmp/c": [1000, 0o40700], "/srv": [1001, 0o40755], "/srv/c": [1000, 0o40700] };
    const st = (p) => { if (!fake[p]) throw new Error("ENOENT"); return { uid: fake[p][0], mode: fake[p][1] }; };
    assert.equal(privateChainProblem("/home/me/c", st, 1000), null);
    assert.equal(privateChainProblem("/tmp/c", st, 1000), "/tmp can be written by other users");
    assert.equal(privateChainProblem("/srv/c", st, 1000), "/srv belongs to another user");

    // The pin itself uses the private folder, and a run with a linked folder does not start.
    const checker = fixtureChecker(root);
    checker.commit("A");
    // A stale copy an earlier version left in the old temp folder is swept by the next pin.
    const legacy = join(root, "legacy-tmp");
    const stale = join(legacy, "spine-checker-old2");
    mkdirSync(join(stale, "tree"), { recursive: true });
    const long = new Date(Date.now() - CHECKER_COPY_STALE_MS - 60_000);
    utimesSync(stale, long, long);
    const pin = pinCheckerSnapshot(checker.script, { copyRoot: open, chain: anyChain, legacyTmp: legacy });
    assert.ok(pin.script.startsWith(`${open}/spine-checker-`), pin.script);
    pin.cleanup();
    assert.equal(existsSync(stale), false);
    let ran = false;
    const w = world({ pinChecker: (script) => pinCheckerSnapshot(script, { copyRoot: join(root, "link"), legacyTmp: legacy }), spineVet: async () => { ran = true; return { exitCode: 0, stdout: "", stderr: "" }; } });
    assert.equal(await main(["--type", "small", "--timeout", "900", "--vet", "sandbox", "--", "bash", "sandbox-probe.sh", "x"], w.deps), NOT_STARTED);
    assert.match(w.out.join("\n"), /unknown checker provenance \(.*link is not a private folder of this user\)/);
    assert.equal(ran, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
