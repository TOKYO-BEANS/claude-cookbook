#!/usr/bin/env node
// Sandbox runner for Cookbook jobs (recipes/sandboxes.md, recipes/vetting-sandbox.md):
// - Untrusted third-party vetting (`--vet`, default `--backend spine`): routes to Spine's
//   hardened local rootless vetting sandbox (`TOKYO-BEANS/spine`: `scripts/spine-vet-sandbox.mjs`
//   -> `packages/runner/src/vetting-sandbox.ts`), enforcing `--network none`, `--read-only`,
//   `--user 65534:65534`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `:ro /workspace`,
//   FD-pinned staging, pre-run manifest/Gitleaks/OSV checks, and zero host secrets at USD 0/run.
// - Depot Sandboxes (`--push`, plain runs, `--claude`, or explicit `--vet --backend depot`):
//   kept strictly as warm backup until owner Stop #1 cancellation sign-off (review 17 Dec 2026),
//   started through Depot's Connect API with the key-store key `depot-org`.
//
//   node sandbox-run.mjs [--type small|default|large] --timeout <seconds>
//                        [--push <folder> | --vet <folder> [--backend spine|depot]] [--claude]
//                        [--published-at <iso8601> [--pkg-name <n>] [--pkg-version <v>]]
//                        [--include-trivy] [--allow-install-scripts]
//                        -- <command> [arguments]
//   node sandbox-run.mjs --list            the org's Depot sandboxes that are not stopped
//   node sandbox-run.mjs --stop <id>       stops one Depot sandbox
//
// - Every run gets its size, a timeout and none of the org's secrets: no CI secret, no
//   variable, off the org's tailnet and without Depot Cache's credentials. The key stays in
//   this process; the sandbox never sees it.
// - --claude (owner's yes, 27 November 2026) gives the command one more variable: the
//   Claude plan token from the key-store key `claude-depot`, a token made for Depot alone so
//   it can be revoked alone, as CLAUDE_CODE_OAUTH_TOKEN. It goes with the command only, never
//   with the sandbox or the unpack step, and never to --vet's outside code. Code in the
//   sandbox can read it: run only our own jobs there (sandbox-claude.mjs). The token is
//   masked in the output that comes back.
// - --push sends a copy made here, never the folder itself: the files git tracks, with their
//   uncommitted edits, and no untracked file. Gitleaks reads the copy first; a finding, or a
//   scan with no result, stops the run. The copy is removed afterwards. In the sandbox the
//   copy becomes a git checkout of one commit, and the command runs in it.
// - --push needs the repository on the upload list, a file on this PC outside every
//   repository: the script cannot tell code from customer data, so a repository is listed
//   once, on purpose, and only when it tracks none. A list goes stale, so every upload is
//   also read for files shaped like data (a spreadsheet, a database, a dump, a mail export,
//   an archive): one that the list does not name for that repository stops the run.
// - A Gitleaks finding stops an upload unless the list allows its rule and its exact matched
//   value (by SHA-256) for that repository (owner's yes, 28 November 2026, for one value):
//   never a pattern, a path or a whole rule. Each such value needs the owner's own yes.
// - --vet sends a folder of outside code as it is, for the vetting step only: the folder
//   lies under ~/.local/share/vetting, where only outside code is staged, holds
//   sandbox-probe.sh, and the command is `bash sandbox-probe.sh ...`
//   (recipes/vetting-sandbox.md). It needs no list: it is public code, never ours.
// - The sandbox is always stopped when the command ends: also on a timeout, an error or
//   Ctrl-C. The org's sandboxes are read after; one this run left is stopped again or named.
// - Depot bills a sandbox per vCPU-second from its start to its stop. A run's most (its
//   timeout times its vCPUs) and the month's runs from this PC (a ledger here, filled from
//   Depot's own record of each sandbox) are held under the limits; a fifth of the month is
//   kept back for the vetting step.
// - "SANDBOX-RUN: not started: <why>" and exit 75, a code commands rarely use, mean the
//   command did not run; otherwise the exit code is the command's own, 124 for a timeout.
// - Runs take their place among this PC's runs first and ask Depot after, so runs that
//   arrive together cannot each see room.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The owner's allowance: Claude sizes each job inside these. The run and the count are the
// boat figures of 16 November 2026; the month is half of what boat's plan cost (USD 20).
export const LIMITS = {
  active: 10, // sandboxes at once
  runVcpuSeconds: 14400, // one run's most: its timeout times its vCPUs (an hour at `default`)
  monthVcpuSeconds: 200000, // this PC's runs in a calendar month (UTC): USD 10
  reserve: 0.2, // of the month, kept back for the vetting step
};
// Depot's rate: USD a vCPU-second, the one that reproduced October 2026's invoice.
export const RATE_USD = 0.00005;
// The exit code of a run that did not start (EX_TEMPFAIL): a command's own 1 or 2 is not it.
export const NOT_STARTED = 75;
// The exit code of a command stopped at its timeout, as `timeout` gives.
export const TIMED_OUT = 124;
// The exit code of a run stopped by Ctrl-C or a stop signal, as a shell reports SIGINT.
export const INTERRUPTED = 130;
export const SIZES = Object.freeze({
  small: { vcpus: 2, memoryMb: 4096 },
  default: { vcpus: 4, memoryMb: 8192 },
  large: { vcpus: 8, memoryMb: 16384 },
});
// Minutes the sandbox may live past the command's timeout (in whole minutes): its start and
// the upload, each bounded below (ready 2, upload 2, unpack 1), with one to spare.
export const LIFETIME_MARGIN_MINUTES = 6;
export const READY_SECONDS = 120;
export const UPLOAD_SECONDS = 120;
// Where the upload goes in the sandbox (the sandbox user's home).
export const WORK = "/home/runner/work";
const SAY = "SANDBOX-RUN";

// Primary untrusted `--vet` backend: Spine's hardened vetting sandbox (`vetting-sandbox.ts`).
export const SPINE_VET_IMAGE =
  "node:26.15.0-trixie@sha256:dbb2466ce9312874d6fb2e7424c0b85a11ba3da17d1c322d0760c78c47d031ff";
export const SPINE_VET_MAX_TIMEOUT = 3600;
export const SPINE_VET_MARGIN_SECONDS = LIFETIME_MARGIN_MINUTES * 60;
export const SPINE_VET_KILL_GRACE_MS = 6000;
export const SPINE_VET_CONTAINER_USER = "65534:65534";
export const SPINE_VET_LIMITS = Object.freeze({
  small: Object.freeze({ cpus: "2", memory: "1g", pidsLimit: 256, tmpfsSize: "256m" }),
  default: Object.freeze({ cpus: "4", memory: "2g", pidsLimit: 512, tmpfsSize: "256m" }),
  large: Object.freeze({ cpus: "8", memory: "4g", pidsLimit: 1024, tmpfsSize: "512m" }),
});
export const SPINE_VET_SCRIPTS = Object.freeze([
  join(homedir(), "work", "spine", "scripts", "spine-vet-sandbox.mjs"),
  join(homedir(), "Desktop", "spine", "scripts", "spine-vet-sandbox.mjs"),
]);
export const SPINE_SHADOW_SOCKET = "/run/spine-shadow-runner/runner.sock";
export const SPINE_SHADOW_SNAPSHOT_DIR = "/var/lib/spine-shadow-runner/snapshots";
export const SPINE_SHADOW_POLICY = "/etc/spine/command-runner-shadow-policy.json";
export const SPINE_SHADOW_VET_PROFILE = "vetting-sandbox";
export const SPINE_ENV_ALLOWLIST = Object.freeze([
  "PATH",
  "HOME",
  "XDG_RUNTIME_DIR",
  "DOCKER_HOST",
  "SPINE_COMMAND_RUNNER_SOCKET",
  "SPINE_COMMAND_RUNNER_SNAPSHOT_DIR",
  "SPINE_COMMAND_RUNNER_WORKSPACE_ROOT",
  "SPINE_COMMAND_RUNNER_PROFILE",
]);
const SAFE_PKG_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const SAFE_VERSION_RE = /^[A-Za-z0-9._+-]{1,120}$/;
const ISO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_VET_CMD_BYTES = 2048;

// Fixed static offline probe command executed inside Spine's rootless vetting container
// (`--network none`, `--read-only`, `--user 65534:65534`, `--cap-drop ALL`, `/workspace:ro`).
// Untrusted inputs arrive strictly via validated non-secret env vars (`VET_MODE`, `VET_PACKAGE`,
// `VET_INSTALL_CMD`, `VET_START_CMD`), never shell-interpolated into this script.
export const SPINE_VET_PROBE_SCRIPT = [
  "node -e '",
  'const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");',
  'const clean=(s,n=160)=>String(s||"").replace(/\\x1b\\[[0-9;?]*[ -/]*[@-~]/g,"").replace(/[^\\x20-\\x7e]+/g," ").trim().slice(0,n);',
  'const mode=process.env.VET_MODE||"",pkg=process.env.VET_PACKAGE||"(command)",inst=process.env.VET_INSTALL_CMD||"",start=process.env.VET_START_CMD||"";',
  'fs.mkdirSync("/tmp/vet-home",{recursive:true});',
  'const env={PATH:process.env.PATH||"/usr/local/bin:/usr/bin:/bin",HOME:"/tmp/vet-home",NPM_CONFIG_CACHE:"/tmp/vet-home/.npm",LC_ALL:"C"};',
  'const pids=()=>{try{return fs.readdirSync("/proc").filter((x)=>/^\\d+$/.test(x));}catch{return null;}};',
  'const before=pids(),beforeSet=new Set(before||[]);',
  'const copyDir=(src,dst)=>{fs.mkdirSync(dst,{recursive:true});for(const e of fs.readdirSync(src,{withFileTypes:true})){if(e.name==="sandbox-probe.sh")continue;const s=path.join(src,e.name),d=path.join(dst,e.name);if(e.isDirectory())copyDir(s,d);else if(e.isSymbolicLink())fs.symlinkSync(fs.readlinkSync(s),d);else if(e.isFile()){fs.copyFileSync(s,d);fs.chmodSync(d,fs.statSync(s).mode&0o777);}}};',
  'let ci=0,st="none",label="no command",out="";',
  'if(mode==="pkg"){',
  '  const pj=path.join("/workspace/node_modules",pkg,"package.json");',
  '  if(!fs.existsSync(pj)){ci=1;label="no unpacked node_modules";}else{',
  '    let bin="";try{const p=JSON.parse(fs.readFileSync(pj,"utf8"));const b=p.bin;const raw=typeof b==="string"?String(p.name||"").replace(/^@[^/]+\\//,""):b&&typeof b==="object"?Object.keys(b)[0]||"":"";if(/^[A-Za-z0-9._@+-]+$/.test(raw))bin=raw;}catch{}',
  '    if(bin&&fs.existsSync(path.join("/workspace/node_modules/.bin",bin))){label=bin+" --version";const r=cp.spawnSync(path.join("/workspace/node_modules/.bin",bin),["--version"],{cwd:"/workspace",env,encoding:"utf8",timeout:30000});st=r.status===null?1:r.status;out=(r.stdout||"")+" "+(r.stderr||"");}else{label="no result: no runnable bin";}',
  '  }',
  '}else if(mode==="cmd"){',
  '  const work=inst==="true"?"/workspace":"/tmp/vet-work";',
  '  if(work!=="/workspace")copyDir("/workspace",work);',
  '  if(inst&&inst!=="true"){const r=cp.spawnSync("/bin/sh",["-c",inst],{cwd:work,env,encoding:"utf8",timeout:600000});ci=r.status===null?1:r.status;if(ci!==0)out=(r.stdout||"")+" "+(r.stderr||"");}',
  '  if(ci===0&&start){label="start command";const r=cp.spawnSync("/bin/sh",["-c",start],{cwd:work,env,encoding:"utf8",timeout:60000});st=r.status===null?1:r.status;out=(r.stdout||"")+" "+(r.stderr||"");}else if(ci===0){label="no result: no start command";}',
  '}else{process.exit(2);}',
  'const after=pids(),left=after&&before?after.filter((p)=>!beforeSet.has(p)&&p!==String(process.pid)).map((p)=>{try{return clean(fs.readFileSync("/proc/"+p+"/cmdline","utf8").replace(/\\0+/g," ")||("pid "+p));}catch{return "pid "+p;}}):null;',
  'console.log(clean("SANDBOX "+clean(pkg,52)+" | Spine rootless (network=none, uid=65534) | node "+process.version+" | install exit "+ci+" | start exit "+st+" ("+clean(label,38)+")",200));',
  'console.log("SANDBOX network: none (enforced by Spine --network none; packet capture not measured)");',
  'console.log("SANDBOX files outside /tmp: not measured (enforced read-only rootfs and /workspace:ro)");',
  'console.log("SANDBOX processes left running: "+(left===null?"not measured":String(left.length)));',
  'if(left)for(const l of left.slice(0,6))console.log("  "+l);',
  'console.log(clean("SANDBOX start output: "+out.split(/\\r?\\n/).slice(0,2).join(" ")));',
  'process.exit(ci!==0?1:st==="none"?3:typeof st==="number"&&st!==0?st:0);',
  "'",
].join("");

export function buildSanitizedSpineEnv(sourceEnv = process.env) {
  const clean = Object.create(null);
  if (!sourceEnv || typeof sourceEnv !== "object") return clean;
  for (const key of SPINE_ENV_ALLOWLIST) {
    const val = sourceEnv[key];
    if (typeof val === "string" && val.trim() !== "" && !/[\r\n\0]/.test(val)) {
      clean[key] = val;
    }
  }
  if (!clean.PATH) clean.PATH = "/usr/local/bin:/usr/bin:/bin";
  if (!clean.HOME) clean.HOME = homedir();
  clean.LC_ALL = "C";
  return clean;
}

export function parseVetProbeCommand(command) {
  if (!Array.isArray(command) || command[0] !== "bash" || command[1] !== "sandbox-probe.sh") {
    return { error: "--vet runs only the vetting probe: -- bash sandbox-probe.sh ..." };
  }
  const rest = command.slice(2);
  if (rest.length === 0) return { error: "--vet probe requires a package name or --cmd <install> <start>" };
  if (rest[0] === "--cmd") {
    if (rest.length !== 3) return { error: "--vet probe --cmd requires both <install command> and non-empty <start command>" };
    const installCmd = String(rest[1] ?? "");
    const startCmd = String(rest[2] ?? "");
    if (!installCmd.trim() || /[\r\n\0]/.test(installCmd) || Buffer.byteLength(installCmd, "utf8") > MAX_VET_CMD_BYTES) {
      return { error: "--vet probe --cmd install command must be a non-empty single-line string (<= 2048 bytes)" };
    }
    if (!startCmd.trim() || /[\r\n\0]/.test(startCmd) || Buffer.byteLength(startCmd, "utf8") > MAX_VET_CMD_BYTES) {
      return { error: "--vet probe --cmd start command must be a non-empty single-line string (<= 2048 bytes)" };
    }
    return { kind: "cmd", installCmd, startCmd };
  }
  if (rest.length !== 1) return { error: "--vet probe takes one package name or --cmd <install> <start>" };
  const pkg = String(rest[0] ?? "");
  if (!SAFE_PKG_NAME_RE.test(pkg) || pkg.includes("..") || pkg.length > 214) {
    return { error: `--vet probe package name '${oneLine(pkg)}' is invalid` };
  }
  return { kind: "pkg", pkg };
}

export function buildSpineVetArgs(run, dir, probe, opts = {}) {
  const lim = SPINE_VET_LIMITS[run.type] ?? SPINE_VET_LIMITS.small;
  const image = opts.image ?? SPINE_VET_IMAGE;
  if (typeof image !== "string" || !/^[^\s@]+@sha256:[0-9a-f]{64}$/.test(image)) {
    throw new Error("Spine vetting image must be digest-pinned (@sha256:<64 hex>)");
  }
  const args = [
    "--target", dir,
    "--image", image,
    "--mode", opts.mode ?? "auto",
    "--timeout", String(run.timeout),
    "--memory", lim.memory,
    "--cpus", lim.cpus,
    "--pids-limit", String(lim.pidsLimit),
    "--tmpfs-size", lim.tmpfsSize,
  ];
  if (opts.socketPath) {
    args.push("--socket", opts.socketPath);
    if (opts.snapshotDir) args.push("--snapshot-dir", opts.snapshotDir);
    if (opts.profile) args.push("--profile", opts.profile);
  }
  if (probe.kind === "pkg") {
    args.push("--env", "VET_MODE=pkg", "--env", `VET_PACKAGE=${probe.pkg}`);
  } else {
    args.push("--env", "VET_MODE=cmd", "--env", `VET_INSTALL_CMD=${probe.installCmd}`);
    if (probe.startCmd) args.push("--env", `VET_START_CMD=${probe.startCmd}`);
  }
  if (run.publishedAt) {
    args.push("--published-at", run.publishedAt);
    if (run.pkgName) args.push("--pkg-name", run.pkgName);
    else if (probe.kind === "pkg") args.push("--pkg-name", probe.pkg);
    if (run.pkgVersion) args.push("--pkg-version", run.pkgVersion);
  } else {
    args.push("--no-publish-age");
  }
  if (run.includeTrivy) args.push("--include-trivy");
  if (run.allowInstallScripts) args.push("--allow-install-scripts");
  args.push("--json", "--", SPINE_VET_PROBE_SCRIPT);
  return args;
}

export function validateSpineVetReport(report, exitCode) {
  const code = typeof exitCode === "number" && Number.isInteger(exitCode) ? exitCode : null;
  if (!report || typeof report !== "object" || Array.isArray(report)) {
    if (code === TIMED_OUT) return { ok: false, exitCode: TIMED_OUT, reason: "timed out" };
    if (code === INTERRUPTED) return { ok: false, exitCode: INTERRUPTED, reason: "interrupted" };
    return { ok: false, exitCode: NOT_STARTED, reason: "no result (Spine vetting sandbox produced no valid JSON report)" };
  }
  if (report.schemaVersion !== 1 || typeof report.verdict !== "string" || typeof report.exitCode !== "number") {
    return { ok: false, exitCode: NOT_STARTED, reason: "no result (Spine vetting report has invalid schema)" };
  }
  const reasons = Array.isArray(report.reasons) ? report.reasons.map((r) => oneLine(r)).filter(Boolean) : [];
  const detail = reasons.length > 0 ? reasons.slice(0, 5).join("; ") : oneLine(report.sandbox?.reason ?? "");

  // Defense-in-depth isolation check whenever a container actually executed (`status !== "not-run"` and `backend !== "none"`):
  // an isolation violation means untrusted code ran without required isolation, even if it later timed out or returned no-result.
  const checkIsolation = (sb, stg) => {
    const issues = [];
    if (sb?.network !== false) issues.push("network was not disabled");
    if (sb?.containerUser !== SPINE_VET_CONTAINER_USER) issues.push(`containerUser=${oneLine(sb?.containerUser)}`);
    if (stg?.readOnlyMount !== true) issues.push("workspace was not mounted read-only");
    if (sb?.image !== SPINE_VET_IMAGE) issues.push(`image=${oneLine(sb?.image)}`);
    if (sb?.backend === "docker") {
      if (sb?.hardeningVerified !== true) issues.push("hardeningVerified was not true for docker backend");
    } else if (sb?.backend === "remote") {
      if (sb?.hardeningBoundary !== "remote-daemon-policy") issues.push(`hardeningBoundary=${oneLine(sb?.hardeningBoundary)}`);
    } else {
      issues.push(`backend=${oneLine(sb?.backend)}`);
    }
    return issues;
  };
  const containerRan = Boolean(
    report.sandbox &&
    report.sandbox.status !== "not-run" &&
    report.sandbox.backend !== "none" &&
    (
      report.sandbox.hardeningBoundary !== "none" ||
      report.sandbox.exitCode !== null ||
      report.sandbox.timedOut === true ||
      report.sandbox.aborted === true
    ),
  );
  if (containerRan) {
    const isolationBad = checkIsolation(report.sandbox, report.staging);
    if (isolationBad.length > 0) {
      return { ok: false, exitCode: 1, hardeningViolation: true, reason: `hardening contradiction (${isolationBad.join(", ")})` };
    }
  }

  // Confirmed failures always take precedence and stop install (exit 1).
  if (report.verdict === "fail" || code === 1 || report.exitCode === 1) {
    return { ok: false, exitCode: 1, reason: detail || "Spine vetting failed" };
  }
  if (code === TIMED_OUT || report.exitCode === TIMED_OUT || report.sandbox?.timedOut === true) {
    return { ok: false, exitCode: TIMED_OUT, reason: detail || "timed out" };
  }
  if (code === INTERRUPTED || report.exitCode === INTERRUPTED || report.sandbox?.aborted === true) {
    return { ok: false, exitCode: INTERRUPTED, reason: detail || "interrupted" };
  }
  if (report.verdict === "no-result" || code === NOT_STARTED || report.exitCode === NOT_STARTED) {
    return { ok: false, exitCode: NOT_STARTED, reason: detail || "no result (Spine vetting sandbox returned no-result)" };
  }
  if (report.verdict !== "pass") {
    return { ok: false, exitCode: NOT_STARTED, reason: `no result (unexpected Spine vetting verdict '${oneLine(report.verdict)}')` };
  }

  // Defense-in-depth fail-closed checks on a claimed "pass" report.
  const isolationBad = checkIsolation(report.sandbox, report.staging);
  if (isolationBad.length > 0) {
    return { ok: false, exitCode: 1, hardeningViolation: true, reason: `hardening contradiction (${isolationBad.join(", ")})` };
  }
  const bad = [];
  if (code !== 0 || report.exitCode !== 0) bad.push(`exit mismatch (proc=${String(code)}, report=${String(report.exitCode)})`);
  if (report.preRun?.status !== "pass") bad.push(`preRun.status=${oneLine(report.preRun?.status)}`);
  if (report.sandbox?.status !== "pass") bad.push(`sandbox.status=${oneLine(report.sandbox?.status)}`);
  if (report.sandbox?.exitCode !== 0) bad.push(`sandbox.exitCode=${String(report.sandbox?.exitCode)}`);
  if (report.sandbox?.timedOut !== false || report.sandbox?.aborted !== false) bad.push("run was timed out or aborted");
  if (bad.length > 0) {
    return { ok: false, exitCode: NOT_STARTED, reason: `no result (Spine vetting report contradiction: ${bad.join(", ")})` };
  }
  return { ok: true, exitCode: 0, reason: "" };
}

export function resolveSpineVetScript(candidates = SPINE_VET_SCRIPTS) {
  for (const candidate of candidates) {
    try {
      const st = lstatSync(candidate);
      if (st.isFile() && !st.isSymbolicLink()) return realpathSync(candidate);
    } catch { /* try next candidate */ }
  }
  return null;
}

export function detectSpineShadowVettingConfig({
  socketPath = SPINE_SHADOW_SOCKET,
  snapshotDir = SPINE_SHADOW_SNAPSHOT_DIR,
  policyPath = SPINE_SHADOW_POLICY,
  profile = SPINE_SHADOW_VET_PROFILE,
} = {}) {
  try {
    const sockSt = lstatSync(socketPath);
    if (sockSt.isSymbolicLink() || !sockSt.isSocket()) return null;
    if (!statSync(snapshotDir).isDirectory()) return null;
    let fd;
    let rawPolicy;
    try {
      const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
      fd = openSync(policyPath, flags);
      const polSt = fstatSync(fd);
      if (!polSt.isFile()) return null;
      rawPolicy = readFileSync(fd, "utf8");
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    const parsed = JSON.parse(rawPolicy);
    if (!parsed?.profiles || !Object.hasOwn(parsed.profiles, profile)) return null;
    return { socketPath, snapshotDir, profile };
  } catch {
    return null;
  }
}

const oneLine = (text) => String(text).replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, 300);
// The run's own cap is on its timeout; what it can take in all, its start and upload
// included, is what a place holds, what the month's check counts and what the ledger writes
// when Depot's record cannot be read.
export const maxCost = (run) => run.timeout * SIZES[run.type].vcpus;
export const lifetimeMinutes = (run) => Math.ceil(run.timeout / 60) + LIFETIME_MARGIN_MINUTES;
export const heldCost = (run) => lifetimeMinutes(run) * 60 * SIZES[run.type].vcpus;

export function parseArgs(argv) {
  if (argv[0] === "--list" && argv.length === 1) return { mode: "list" };
  if (argv[0] === "--stop") {
    if (argv.length !== 2 || !/^[a-z0-9]{6,40}$/.test(argv[1])) return { error: "--stop takes one sandbox id" };
    return { mode: "stop", id: argv[1] };
  }
  const out = { mode: "run", type: "default", timeout: null, push: null, vet: null, claude: false, command: [] };
  let backend = null;
  let publishedAt = null;
  let pkgName = null;
  let pkgVersion = null;
  let includeTrivy = false;
  let allowInstallScripts = false;
  const cut = argv.indexOf("--");
  const own = cut < 0 ? argv : argv.slice(0, cut);
  out.command = cut < 0 ? [] : argv.slice(cut + 1);
  for (let i = 0; i < own.length; i += 1) {
    const a = own[i];
    const value = () => (i + 1 < own.length ? own[(i += 1)] : null);
    if (a === "--type") {
      out.type = value();
      if (!Object.hasOwn(SIZES, out.type ?? "")) return { error: "--type is small, default or large" };
    } else if (a === "--timeout") {
      const v = value();
      if (v === null || !/^[1-9][0-9]{0,6}$/.test(v)) return { error: "--timeout takes whole seconds, 1 or more" };
      out.timeout = Number(v);
    } else if (a === "--claude") {
      out.claude = true;
    } else if (a === "--backend") {
      const v = value();
      if (v !== "spine" && v !== "depot") return { error: "--backend is spine or depot" };
      backend = v;
    } else if (a === "--published-at") {
      const v = value();
      if (!v || !ISO_TZ_RE.test(v)) return { error: "--published-at requires an ISO-8601 timestamp with timezone (e.g. 2026-12-01T00:00:00Z)" };
      publishedAt = v;
    } else if (a === "--pkg-name") {
      const v = value();
      if (!v || !SAFE_PKG_NAME_RE.test(v) || v.includes("..")) return { error: "--pkg-name must be a valid package name" };
      pkgName = v;
    } else if (a === "--pkg-version") {
      const v = value();
      if (!v || !SAFE_VERSION_RE.test(v) || v.includes("..")) return { error: "--pkg-version must be a plain version string" };
      pkgVersion = v;
    } else if (a === "--include-trivy") {
      includeTrivy = true;
    } else if (a === "--allow-install-scripts") {
      allowInstallScripts = true;
    } else if (a === "--push" || a === "--vet") {
      const v = value();
      if (!v) return { error: `${a} takes a folder` };
      out[a.slice(2)] = v;
    } else return { error: `${oneLine(a)} is not an option of sandbox-run: size, timeout, upload, --backend and --claude are the only ones` };
  }
  if (out.push !== null && out.vet !== null) return { error: "--push and --vet do not go together" };
  if (out.claude && out.vet !== null) return { error: "--claude never goes with --vet: outside code gets no token" };
  if (backend === "spine" && out.vet === null) {
    return { error: "--backend spine is for --vet only; for own TOKYO-BEANS/* repos use Spine bin/spine-sandbox.mjs" };
  }
  const hasSpineVetFlag = publishedAt !== null || pkgName !== null || pkgVersion !== null || includeTrivy || allowInstallScripts;
  if (hasSpineVetFlag && (out.vet === null || backend === "depot")) {
    return { error: "--published-at, --pkg-name, --pkg-version, --include-trivy and --allow-install-scripts require --vet on the Spine backend" };
  }
  if ((pkgName !== null || pkgVersion !== null) && publishedAt === null) {
    return { error: "--pkg-name and --pkg-version require --published-at" };
  }
  if (out.timeout === null) return { error: "--timeout <seconds> is required" };
  if (out.command.length === 0) return { error: "a command is required after --" };
  if (out.vet !== null) {
    const resolvedBackend = backend ?? "spine";
    if (out.command[0] !== "bash" || out.command[1] !== "sandbox-probe.sh") {
      return { error: "--vet runs only the vetting probe: -- bash sandbox-probe.sh ..." };
    }
    if (resolvedBackend === "spine") {
      if (out.timeout > SPINE_VET_MAX_TIMEOUT) {
        return { error: `--vet on Spine takes a timeout of at most ${SPINE_VET_MAX_TIMEOUT} seconds` };
      }
      const probe = parseVetProbeCommand(out.command);
      if (probe.error) return { error: probe.error };
    }
    out.backend = resolvedBackend;
    if (publishedAt !== null) out.publishedAt = publishedAt;
    if (pkgName !== null) out.pkgName = pkgName;
    if (pkgVersion !== null) out.pkgVersion = pkgVersion;
    if (includeTrivy) out.includeTrivy = true;
    if (allowInstallScripts) out.allowInstallScripts = true;
  } else if (backend !== null) {
    out.backend = backend;
  }
  return out;
}

const count = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

// null when the run may start, else the reason it may not.
// seen: { running: the org's sandboxes not stopped, waiting: this PC's other runs with no
// sandbox yet, reserved: the most the other runs under way here can take (vCPU-seconds),
// spent: this month's runs from this PC (vCPU-seconds) }.
export function gate(run, seen) {
  const { running, waiting, reserved, spent } = seen ?? {};
  if (![running, waiting, reserved, spent].every(count)) return "no result (the runs under way or the month's use could not be read)";
  const cost = maxCost(run);
  if (cost > LIMITS.runVcpuSeconds) {
    return `one run takes at most ${LIMITS.runVcpuSeconds} vCPU-seconds (${run.type}: a timeout of ${Math.floor(LIMITS.runVcpuSeconds / SIZES[run.type].vcpus)}); more needs the owner's yes`;
  }
  // Depot counts a sandbox once it exists. A run here that holds a place and has none yet
  // is not in that figure, so the two are counted together.
  if (running + waiting >= LIMITS.active) {
    return `${running} sandboxes are running and ${waiting} more ${waiting === 1 ? "is" : "are"} about to start from this PC: ${LIMITS.active} at once is the most; more needs the owner's yes`;
  }
  const held = heldCost(run);
  const room = LIMITS.monthVcpuSeconds * (run.vet !== null ? 1 : 1 - LIMITS.reserve);
  if (spent + reserved + held > room) {
    const usd = (s) => (s * RATE_USD).toFixed(2);
    return run.vet !== null
      ? `the month's allowance (USD ${usd(LIMITS.monthVcpuSeconds)}) would be passed: used USD ${usd(spent)}, under way USD ${usd(reserved)}, this run at most USD ${usd(held)}; the owner's yes first`
      : `a fifth of the month's allowance (USD ${usd(LIMITS.monthVcpuSeconds)}) is kept back for the vetting step, and this run would go into it (used USD ${usd(spent)}, under way USD ${usd(reserved)}, this run at most USD ${usd(held)}): a shorter timeout or a smaller size, or the owner's yes`;
  }
  return null;
}

// The bash script the command runs under, with the command as its own arguments ("$@"),
// never pasted into it. Node 24 goes first on the PATH, as CI has it: the image puts
// Node 22 first. An upload from --push becomes a git checkout of one commit, as a CI checkout
// has its files at HEAD: --force adds a tracked file that a .gitignore names, --allow-empty
// gives an empty copy a HEAD too. A step that fails means the command never ran: exit 75.
export const NODE_FIRST = `d=$(ls -d /opt/hostedtoolcache/node/24.*/x64/bin 2>/dev/null | sort -V | tail -1); [ -n "$d" ] && export PATH="$d:$PATH"`;
export const AS_CHECKOUT = `{ ${[
  "git -c init.defaultBranch=main init -q",
  "git add --all --force .",
  "git -c user.name=sandbox-run -c user.email=sandbox-run@localhost -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --no-verify --allow-empty -m 'sandbox-run: the uploaded copy'",
].join(" && ")}; } || { echo '${SAY}: not started: the upload could not be made a git checkout' >&2; exit ${NOT_STARTED}; }`;

export function commandArgs(run) {
  const script = [NODE_FIRST, ...(run.push !== null ? [AS_CHECKOUT] : []), 'exec "$@"'].join("; ");
  return ["-c", script, "sandbox-run", ...run.command];
}

function links(dir, at = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = at ? `${at}/${e.name}` : e.name;
    if (e.isSymbolicLink()) return rel;
    if (e.isDirectory()) {
      const inner = links(join(dir, e.name), rel);
      if (inner) return inner;
    }
  }
  return null;
}

// A copy of the folder's tracked files in a new temporary folder: { dir, tmp, remove,
// prefix }. The prefix is where the folder sits in its repository ("" at the top, else
// "src/"): the upload list names files from the repository's top.
// `git stash create` writes a commit of the tracked files as they are now and changes
// nothing in the working folder; with no edits it prints nothing and HEAD is used.
export function stage(folder) {
  const from = resolve(folder);
  const git = (...a) => spawnSync("git", ["-C", from, "-c", "user.name=sandbox-run", "-c", "user.email=sandbox-run@localhost", ...a], { encoding: "utf8" });
  if (git("rev-parse", "--show-toplevel").status !== 0) throw new Error("the folder to upload is not in a git repository: only tracked files are uploaded");
  if (git("rev-parse", "--verify", "-q", "HEAD^{commit}").status !== 0) throw new Error("the repository has no commit yet: commit first, only tracked files are uploaded");
  const where = git("rev-parse", "--show-prefix");
  if (where.status !== 0) throw new Error("git could not say where the folder sits in its repository");
  const prefix = where.stdout.trim();
  const stash = git("stash", "create");
  if (stash.status !== 0) throw new Error("git could not read the tracked files (stash create failed)");
  const tree = /^[0-9a-f]{40,64}$/.test(stash.stdout.trim()) ? stash.stdout.trim() : "HEAD";
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-run-"));
  const remove = () => rmSync(tmp, { recursive: true, force: true });
  try {
    const dir = join(tmp, basename(from));
    mkdirSync(dir);
    // The repository's own bytes, with LF line endings whatever this machine's git says.
    if (git("-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", "--format=tar", "-o", join(tmp, "src.tar"), tree).status !== 0) throw new Error("git archive failed");
    if (spawnSync("tar", ["-xf", "../src.tar"], { cwd: dir, encoding: "utf8" }).status !== 0) throw new Error("tar could not unpack the copy");
    rmSync(join(tmp, "src.tar"), { force: true });
    const link = links(dir);
    if (link) throw new Error(`the upload holds a symbolic link (${oneLine(link)}), which could lead outside the copy`);
    return { dir, tmp, remove, prefix };
  } catch (e) {
    remove();
    throw e;
  }
}

// The folder as one gzip tar, its contents at the top ("./..."), symbolic links as links.
export function pack(dir) {
  const r = spawnSync("tar", ["-czf", "-", "-C", dir, "."], { maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new Error(`tar could not pack the upload (${r.error ? "did not run" : `exit ${r.status}`})`);
  return r.stdout;
}

// Gitleaks on the copy, with its default rules: no ignore file of the repository's own, and
// a "gitleaks:allow" comment in a file does not quiet it. Gitleaks also reads a
// .gitleaksignore at the top of the folder it scans, so the copy's is moved out for the scan
// and put back for the upload. `allowed` holds "<rule>:<sha256 hex>" pairs the upload list
// allows for this repository: a finding of that rule whose matched value hashes to that is
// passed, and every other finding stops the run. A report that contradicts the exit code is
// no result. The report is not redacted, so the value can
// be hashed; it lies beside the copy, which holds the same text, and is removed with it.
export const valueHash = (value) => createHash("sha256").update(String(value), "utf8").digest("hex");

export function scan(dir, tmp, allowed = [], deps = {}) {
  const own = join(dir, ".gitleaksignore");
  const aside = join(tmp, "gitleaksignore-of-the-copy");
  const had = existsSync(own);
  if (had) renameSync(own, aside);
  try {
    return scanCopy(dir, tmp, allowed, deps);
  } finally {
    if (had) renameSync(aside, own);
  }
}

function scanCopy(dir, tmp, allowed, { runGitleaks } = {}) {
  const cfg = join(tmp, "gitleaks.toml");
  const none = join(tmp, "gitleaks-ignore");
  const report = join(tmp, "gitleaks.json");
  writeFileSync(cfg, "[extend]\nuseDefault = true\n");
  writeFileSync(none, "");
  const env = { ...process.env };
  delete env.GITLEAKS_CONFIG;
  delete env.GITLEAKS_CONFIG_TOML;
  const args = ["dir", dir, "--config", cfg, "--gitleaks-ignore-path", none, "--ignore-gitleaks-allow", "--no-banner", "--exit-code", "3", "--report-format", "json", "--report-path", report];
  const r = runGitleaks ? runGitleaks(args, { encoding: "utf8", env }) : spawnSync("gitleaks", args, { encoding: "utf8", env });
  if (r.error) return { ok: false, reason: "no result (gitleaks did not run)" };
  let found;
  try {
    found = JSON.parse(readFileSync(report, "utf8"));
  } catch {
    return { ok: false, reason: `no result (gitleaks exit ${r.status}, no report)` };
  }
  if (!Array.isArray(found) || (r.status !== 0 && r.status !== 3)) return { ok: false, reason: `no result (gitleaks exit ${r.status})` };
  if ((r.status === 3) !== (found.length > 0)) return { ok: false, reason: `no result (gitleaks exit ${r.status}, ${found.length} finding${found.length === 1 ? "" : "s"} in the report)` };
  if (found.length === 0) return { ok: true };
  const pass = new Set(allowed);
  const left = found.filter((f) => !(typeof f?.RuleID === "string" && typeof f?.Secret === "string" && f.Secret !== "" && pass.has(`${f.RuleID}:${valueHash(f.Secret)}`)));
  if (left.length === 0) return { ok: true, allowed: found.length };
  // Rule and file only: never the matched text.
  const where = left.slice(0, 5).map((f) => `${oneLine(f.RuleID)} in ${oneLine(String(f.File).replace(/\\/g, "/").split("/").slice(-2).join("/"))}`);
  return { ok: false, reason: `${left.length} finding${left.length === 1 ? "" : "s"} (${where.join("; ")}): a security finding goes to the owner` };
}

// A file of its own for each run, held while the process lives, so that runs started in
// the same second cannot all read "nothing is running" and pass. Each run writes its file
// (holding the most it can take, in vCPU-seconds) first and counts the others after: two
// that arrive together at the last place may both be refused, and never both pass. Names
// are never reused, so clearing a dead run's file cannot remove a live one's.
// `waiting` is how many of the others have no sandbox yet: Depot's own count does not hold
// them. A run calls `up` once its sandbox exists. `reserved` is what the others can take.
const UP = ".up";
export function takeSlot(dir, { pid = process.pid, alive = isAlive, max = LIMITS.active, token = randomUUID(), cost = 0 } = {}) {
  mkdirSync(dir, { recursive: true });
  const mine = `run-${pid}-${token}`;
  const file = join(dir, mine);
  // Write atomically via sibling temp + rename so concurrent readers never observe an empty 0-byte slot file.
  const tmpFile = join(dir, `.tmp-${mine}`);
  writeFileSync(tmpFile, String(cost), { flag: "wx" });
  try {
    renameSync(tmpFile, file);
  } catch (e) {
    rmSync(tmpFile, { force: true });
    throw e;
  }
  let others = 0;
  let waiting = 0;
  let reserved = 0;
  for (const name of readdirSync(dir)) {
    const orphanTmp = /^\.tmp-run-([1-9][0-9]*)-/.exec(name);
    if (orphanTmp) {
      if (name !== `.tmp-${mine}` && !alive(Number(orphanTmp[1]))) {
        rmSync(join(dir, name), { force: true });
      }
      continue;
    }
    const holder = /^run-([1-9][0-9]*)-/.exec(name);
    if (!holder || name === mine) continue;
    if (!alive(Number(holder[1]))) {
      rmSync(join(dir, name), { force: true });
      continue;
    }
    others += 1;
    if (!name.endsWith(UP)) waiting += 1;
    let held = Number.NaN;
    try {
      const raw = readFileSync(join(dir, name), "utf8").trim();
      held = raw === "" ? Number.NaN : Number(raw);
    } catch { /* gone between the listing and the read: counted at the full run below */ }
    reserved += Number.isFinite(held) && held >= 0 ? held : LIMITS.runVcpuSeconds;
  }
  const release = () => {
    rmSync(file, { force: true });
    rmSync(file + UP, { force: true });
  };
  if (others >= max) {
    release();
    return null;
  }
  // `inLedger`: the ledger now holds this run's most, so the place keeps none of it.
  const up = (inLedger = false) => {
    try {
      if (inLedger) {
        const upTmp = join(dir, `.tmp-${mine}${UP}`);
        writeFileSync(upTmp, "0", { flag: "wx" });
        renameSync(upTmp, file + UP);
        rmSync(file, { force: true });
      } else {
        renameSync(file, file + UP);
      }
    } catch { /* not renamed: the run stays counted as waiting, the safe side */ }
  };
  return { file, waiting, reserved, others, up, release };
}

// The ledger: JSON lines { month: "2026-11", id, vcpuSeconds, usd, from }. A run writes a
// line as soon as its sandbox exists, with the most it can take (`from: "held"`), so a process
// killed before its stop still leaves the spend counted; the stop writes a second line for
// the same sandbox with Depot's record (`"depot"`), or the most when that cannot be read
// (`"most"`). The last line for a sandbox counts.
export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
export function spentIn(month, text) {
  const last = new Map();
  let n = 0;
  for (const line of String(text).split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      throw new Error("the ledger has a line that is not JSON");
    }
    if (!count(e?.vcpuSeconds)) throw new Error("the ledger has a line without vCPU-seconds");
    last.set(typeof e.id === "string" && e.id ? `id:${e.id}` : `line:${(n += 1)}`, e);
  }
  let sum = 0;
  for (const e of last.values()) if (e.month === month) sum += e.vcpuSeconds;
  return sum;
}

// How much a stopped sandbox took, from Depot's record: created to stopped, times its vCPUs.
// null when the record does not say.
export function billed(sandbox, vcpus) {
  const from = Date.parse(sandbox?.createdAt ?? "");
  const to = Date.parse(sandbox?.stoppedAt ?? "");
  const v = Number(sandbox?.resources?.vcpus ?? vcpus);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || !(v > 0)) return null;
  const seconds = (to - from) / 1000;
  return { seconds, vcpuSeconds: Math.ceil(seconds * v), usd: seconds * v * RATE_USD };
}

const STOPPED = /FINISHED|CANCELLED|FAILED/;
export const notStopped = (list) => (list?.sandboxes ?? []).filter((s) => !STOPPED.test(String(s?.status ?? "")));

// How a repository is named on the upload list: its origin without the scheme, the user
// and ".git", in lower case (github.com/owner/name), or its folder when it has no origin.
export function repoKey(folder) {
  const from = resolve(folder);
  const git = (...a) => spawnSync("git", ["-C", from, ...a], { encoding: "utf8" });
  const top = git("rev-parse", "--show-toplevel");
  if (top.status !== 0) return null;
  const origin = git("config", "--get", "remote.origin.url");
  return normalKey(origin.status === 0 && origin.stdout.trim() ? origin.stdout.trim() : top.stdout.trim());
}

export function normalKey(text) {
  return String(text).trim().replace(/\\/g, "/").replace(/^[a-z+]+:\/\//i, "").replace(/^[^@/]+@/, "").replace(/^([^/:]+):(?!\/)/, "$1/").replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();
}

// One repository on a line; "#" starts a comment. The whole name must match: no patterns.
// After the name, in either order:
// - "data:" and the data-shaped files that were looked at and may go, each a path in the
//   repository or a folder ending in "/" (no spaces in a path);
// - "allow-value:" and "<gitleaks rule>:<sha256>" pairs (the SHA-256 of an exact value, 64 hex
//   characters): a secret-scan finding of that rule on that value may go. Each needs the
//   owner's yes, in a comment on the line above. Any other word there allows nothing.
// null when the repository is not listed, else { data: [paths], allow: ["rule:hash"] }.
const SECTION = /^(data|allow-value):$/;
export function listEntry(key, listText) {
  if (!key) return null;
  for (const raw of String(listText).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const cut = line.search(/\s(data|allow-value):(\s|$)/);
    const name = normalKey(cut < 0 ? line : line.slice(0, cut));
    if (name !== key) continue;
    const data = [];
    const allow = [];
    let into = null;
    for (const word of cut < 0 ? [] : line.slice(cut).trim().split(/\s+/)) {
      if (SECTION.test(word)) into = word;
      else if (into === "data:") data.push(word.replace(/\\/g, "/").replace(/^\.\//, ""));
      else if (into === "allow-value:") {
        const pair = /^([a-z0-9][a-z0-9-]*):([0-9a-f]{64})$/i.exec(word);
        if (pair) allow.push(`${pair[1]}:${pair[2].toLowerCase()}`);
      }
    }
    return { data, allow };
  }
  return null;
}

export const onList = (key, listText) => listEntry(key, listText) !== null;

// File names that hold records more often than code.
export const DATA_SHAPED = /\.(csv|tsv|xls|xlsx|xlsm|xlsb|ods|numbers|sqlite|sqlite3|db|mdb|accdb|sql|dump|bak|parquet|avro|orc|ndjson|jsonl|pst|ost|mbox|eml|msg|vcf|zip|7z|rar|tar|gz|tgz|bz2|xz)$/i;

// The data-shaped files in a folder, as paths with "/" from its top.
export function dataFiles(dir, at = "") {
  const found = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...dataFiles(join(dir, e.name), rel));
    else if (DATA_SHAPED.test(e.name)) found.push(rel);
  }
  return found.sort();
}

// A file is named by its whole path, or by a folder above it that ends in "/".
export function unnamed(files, named) {
  return files.filter((f) => !named.some((n) => (n.endsWith("/") ? f.startsWith(n) : f === n)));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

export const SIGNALS = Object.freeze(["SIGINT", "SIGTERM", "SIGHUP"]);
// How often a failed create looks for its sandbox by name.
export const NAME_LOOKUPS = 3;

// Depot's Connect API (depot.sandbox.v1.SandboxService), by fetch: no SDK to install.
export const API = "https://api.depot.dev/depot.sandbox.v1.SandboxService/";
// A call that only asks, starts or stops answers in seconds; one that hangs is ended.
export const CALL_SECONDS = 60;

export function envelope(obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

// A reader of Connect stream frames: feed it bytes as they come, it returns the whole
// frames so far as { end, msg }.
export function frames() {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const out = [];
    while (buf.length >= 5) {
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      out.push({ end: (buf[0] & 2) !== 0, msg: JSON.parse(buf.subarray(5, 5 + len).toString("utf8")) });
      buf = buf.subarray(5 + len);
    }
    return out;
  };
}

export function client(token, f = fetch) {
  const headers = (type) => ({ Authorization: `Bearer ${token}`, "Content-Type": type, "Connect-Protocol-Version": "1" });
  const failed = (method, status, text) => new Error(`${method}: HTTP ${status} ${oneLine(text).slice(0, 200)}`);
  async function unary(method, body) {
    const r = await f(API + method, { method: "POST", headers: headers("application/json"), body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_SECONDS * 1000) });
    const text = await r.text();
    if (!r.ok) throw failed(method, r.status, text);
    return JSON.parse(text);
  }
  // A streaming call; each message goes to `each` as it comes. Throws on an end frame
  // that carries an error.
  async function stream(method, body, each, signal) {
    const r = await f(API + method, { method: "POST", headers: headers("application/connect+json"), body, signal });
    if (!r.ok) throw failed(method, r.status, await r.text());
    const read = frames();
    const take = (bytes) => {
      for (const { end, msg } of read(Buffer.from(bytes))) {
        if (end) {
          if (msg?.error) throw new Error(`${method}: ${oneLine(msg.error.code ?? "")} ${oneLine(msg.error.message ?? "")}`.trim());
        } else each(msg);
      }
    };
    if (r.body?.getReader) {
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        take(value);
      }
    } else take(await r.arrayBuffer());
  }
  return {
    create: (opts) => unary("CreateSandbox", opts),
    get: (id) => unary("GetSandbox", { id }),
    list: () => unary("ListSandboxes", {}),
    stop: (id) => unary("StopSandbox", { sandbox: { id }, blocking: true }),
    // Runs one command: { started, code } (code null when no end was reported). Output
    // goes to out(stream, bytes) as it comes.
    // env: variables for this command only (Depot's RunCommand `env`, a map of strings).
    async run(id, cmd, args, { cwd, env, out = () => {}, signal } = {}) {
      const result = { started: false, code: null };
      await stream("RunCommand", envelope({ sandbox: { id }, cmd, args, ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) }), (msg) => {
        if (msg.started) result.started = true;
        if (msg.stdout) out("stdout", Buffer.from(msg.stdout.data ?? "", "base64"));
        if (msg.stderr) out("stderr", Buffer.from(msg.stderr.data ?? "", "base64"));
        if (msg.finished) result.code = msg.finished.exitCode ?? 0;
      }, signal);
      return result;
    },
    async write(id, path, data, { signal } = {}) {
      const parts = [envelope({ init: { sandbox: { id }, path, createDirectories: true } })];
      for (let i = 0; i < data.length; i += 1 << 20) parts.push(envelope({ data: data.subarray(i, i + (1 << 20)).toString("base64") }));
      const limit = AbortSignal.timeout(UPLOAD_SECONDS * 1000);
      await stream("WriteFile", Buffer.concat(parts), () => {}, signal ? AbortSignal.any([signal, limit]) : limit);
    },
  };
}

// Where the vetting scripts stage outside code (pinned-vet.sh, and a checkout or a download
// for the other vetting runs). A --vet folder must lie under it: anywhere else it could be a
// repository of ours, which goes only through --push and its checks. No variable moves it.
export const VETTING_ROOT = join(homedir(), ".local", "share", "vetting");
export function vetFolder(folder, root = VETTING_ROOT) {
  let dir;
  let top;
  try {
    dir = realpathSync(resolve(folder));
    top = realpathSync(root);
  } catch {
    throw new Error(`the --vet folder must exist under ${root}`);
  }
  if (!dir.startsWith(top + "/") || !statSync(dir).isDirectory()) throw new Error(`the --vet folder must lie under ${root}, where the vetting step stages outside code`);
  if (!existsSync(join(dir, "sandbox-probe.sh"))) throw new Error("the --vet folder must hold sandbox-probe.sh");
  return dir;
}

// One fixed place on the PC. No environment variable moves it: whoever starts the script
// could otherwise bring a list and an empty ledger of their own.
export const STATE = join(homedir(), ".local", "share", "sandbox-run");
export const UPLOAD_LIST = join(STATE, "upload-allowed.txt");
export const LEDGER = join(STATE, "ledger.jsonl");

// The key-store key of the Claude plan token for Depot (--claude), and the variable it goes in.
export const CLAUDE_KEY = "claude-depot";
export const CLAUDE_VAR = "CLAUDE_CODE_OAUTH_TOKEN";
export const MASK = "[the Claude token]";

// Masks one secret in a stream that comes in pieces: the end of each piece that could be the
// start of the secret is held until the next piece, and flush() gives the rest. Bytes are
// taken one for one (latin1), so text in any encoding passes as it came.
export function masker(secret, emit) {
  if (!secret) return { push: emit, flush: () => {} };
  let held = "";
  return {
    push(bytes) {
      const text = (held + Buffer.from(bytes).toString("latin1")).split(secret).join(MASK);
      const keep = Math.min(text.length, secret.length - 1);
      held = text.slice(text.length - keep);
      if (text.length > keep) emit(Buffer.from(text.slice(0, text.length - keep), "latin1"));
    },
    flush() {
      if (held) emit(Buffer.from(held, "latin1"));
      held = "";
    },
  };
}

const REAL = {
  key: async () => (await import("./with-key.mjs")).readKey("depot-org").then((k) => k.key),
  claudeKey: async () => (await import("./with-key.mjs")).readKey(CLAUDE_KEY).then((k) => k.key),
  api: (token) => client(token),
  slot: (cost) => takeSlot(join(STATE, "slots"), { cost }),
  spent: (month) => spentIn(month, existsSync(LEDGER) ? readFileSync(LEDGER, "utf8") : ""),
  record: (entry) => {
    mkdirSync(STATE, { recursive: true });
    appendFileSync(LEDGER, `${JSON.stringify(entry)}\n`);
  },
  permit: (folder) => {
    const key = repoKey(folder);
    let list = "";
    try {
      list = readFileSync(UPLOAD_LIST, "utf8");
    } catch { /* no list yet: nothing is allowed */ }
    const entry = listEntry(key, list);
    return { ok: entry !== null, key, list: UPLOAD_LIST, data: entry ? entry.data : [], allow: entry ? entry.allow : [] };
  },
  stage,
  dataFiles,
  scan,
  pack,
  vetFolder: (folder) => vetFolder(folder),
  resolveSpineVetScript: () => resolveSpineVetScript(),
  detectSpineShadowVettingConfig: () => detectSpineShadowVettingConfig(),
  spineVet: (scriptPath, args, { env, signal } = {}) => new Promise((resolveRun) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    const outChunks = [];
    const errChunks = [];
    let totalOut = 0;
    let totalErr = 0;
    const cap = 4 * 1024 * 1024;
    child.stdout.on("data", (d) => {
      if (totalOut < cap) {
        const take = d.subarray(0, cap - totalOut);
        outChunks.push(take);
        totalOut += take.length;
      }
    });
    child.stderr.on("data", (d) => {
      if (totalErr < cap) {
        const take = d.subarray(0, cap - totalErr);
        errChunks.push(take);
        totalErr += take.length;
      }
    });
    let killTimer = null;
    let settleTimer = null;
    let forceKilled = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (signal) signal.removeEventListener("abort", onAbort);
      resolveRun(result);
    };
    const onAbort = () => {
      try { child.kill("SIGTERM"); } catch { /* already exited */ }
      if (!killTimer) {
        killTimer = setTimeout(() => {
          forceKilled = true;
          try { child.kill("SIGKILL"); } catch { /* already exited */ }
          // Destroy pipes and unref so an orphaned grandchild holding stdout/stderr open
          // cannot hang the Node event loop after SIGKILL.
          try { child.stdout?.destroy(); } catch { /* ignore */ }
          try { child.stderr?.destroy(); } catch { /* ignore */ }
          try { child.unref(); } catch { /* ignore */ }
          if (!settleTimer) {
            settleTimer = setTimeout(() => {
              finish({
                exitCode: null,
                signal: "SIGKILL",
                forceKilled: true,
                stdout: Buffer.concat(outChunks).toString("utf8"),
                stderr: Buffer.concat(errChunks).toString("utf8"),
              });
            }, 500);
            settleTimer.unref?.();
          }
        }, 5000);
        killTimer.unref?.();
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    child.on("error", (err) => {
      finish({ exitCode: null, signal: null, forceKilled, stdout: "", stderr: "", error: err });
    });
    child.on("close", (code, closeSignal) => {
      finish({
        exitCode: code,
        signal: closeSignal ?? null,
        forceKilled,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    });
  }),
  out: (stream, bytes) => (stream === "stdout" ? process.stdout : process.stderr).write(bytes),
  say: (line) => console.error(line),
  now: () => Date.now(),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  // Held until the sandbox is stopped and in the ledger: a second Ctrl-C, a SIGTERM or a
  // closed terminal (SIGHUP) asks for the same stop and cannot end the process first.
  onSignal: (stop) => {
    const handler = () => stop("interrupted");
    for (const s of SIGNALS) process.on(s, handler);
    return () => {
      for (const s of SIGNALS) process.off(s, handler);
    };
  },
};

// The two small commands for a sandbox a run left: list and stop.
async function admin(run, deps, api) {
  if (run.mode === "list") {
    const left = notStopped(await api.list());
    for (const s of left) deps.say(`${oneLine(s.sandboxId)} ${oneLine(s.name ?? "")} ${oneLine(s.status ?? "")} ${oneLine(s.createdAt ?? "")} ${oneLine(s.resources?.vcpus ?? "")} vCPU`);
    deps.say(`${SAY}: ${left.length} sandbox${left.length === 1 ? "" : "es"} not stopped`);
    return 0;
  }
  await api.stop(run.id);
  deps.say(`${SAY}: ${run.id} stopped`);
  return 0;
}

// Ready when a trivial command answers; a new sandbox answers in about two seconds.
// Each try is bounded, and a Ctrl-C or a timeout (`signal`) ends the wait.
async function ready(api, id, deps, signal, limitMs = READY_SECONDS * 1000) {
  const from = deps.now();
  for (;;) {
    if (signal.aborted) throw new Error("interrupted");
    const left = limitMs - (deps.now() - from);
    if (left <= 0) throw new Error(`the sandbox did not answer in ${limitMs / 1000} seconds`);
    const r = await api.run(id, "/bin/true", [], { signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(CALL_SECONDS * 1000, left))]) }).catch(() => null);
    if (signal.aborted) throw new Error("interrupted");
    if (r?.code === 0) return;
    await deps.wait(500);
  }
}

async function runSpineVet(run, deps, stop) {
  let dir;
  try {
    dir = deps.vetFolder(run.vet);
  } catch (e) {
    return stop(oneLine(e?.message ?? e));
  }
  const probe = parseVetProbeCommand(run.command);
  if (probe.error) return stop(probe.error);

  const resolver = deps.resolveSpineVetScript ?? resolveSpineVetScript;
  const scriptPath = resolver();
  if (!scriptPath) {
    return stop("no result (Spine vetting sandbox CLI scripts/spine-vet-sandbox.mjs not found; warm backup until Stop #1: rerun with --backend depot)");
  }

  const shadowDetector = deps.detectSpineShadowVettingConfig ?? detectSpineShadowVettingConfig;
  const env = buildSanitizedSpineEnv();
  const shadow = !env.SPINE_COMMAND_RUNNER_SOCKET ? shadowDetector() : null;
  let spineArgs;
  try {
    spineArgs = buildSpineVetArgs(run, dir, probe, shadow ?? {});
  } catch (e) {
    return stop(oneLine(e?.message ?? e));
  }

  const runId = `spinevet${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const cut = new AbortController();
  let why = null;
  let timer = null;
  let graceTimer = null;
  let interruptGraceTimer = null;
  let resolveInterruptGrace = null;
  const interruptGracePromise = new Promise((resolve) => {
    resolveInterruptGrace = resolve;
  });
  const end = (reason) => {
    why ??= reason;
    cut.abort();
    if (why === "interrupted" && !interruptGraceTimer) {
      interruptGraceTimer = setTimeout(() => {
        resolveInterruptGrace({ exitCode: INTERRUPTED, stdout: "", stderr: "", interruptGraceExceeded: true });
      }, SPINE_VET_KILL_GRACE_MS);
    }
  };
  const unhook = deps.onSignal(() => end("interrupted"));
  const deadlineMs = (run.timeout + SPINE_VET_MARGIN_SECONDS) * 1000;
  const startedAt = deps.now();
  const parseAndValidate = (rawRes) => {
    let parsed = null;
    try {
      parsed = JSON.parse(String(rawRes?.stdout ?? ""));
    } catch {
      parsed = null;
    }
    return { report: parsed, verdict: validateSpineVetReport(parsed, rawRes?.exitCode) };
  };
  try {
    if (cut.signal.aborted) return stop("interrupted");
    deps.say(`${SAY}: ${runId} started (Spine rootless vetting, ${run.type}, network=none, USD 0.0000)`);
    const invoke = deps.spineVet ?? REAL.spineVet;
    const invokePromise = Promise.resolve(invoke(scriptPath, spineArgs, { env, signal: cut.signal }));
    const deadlinePromise = new Promise((resolveDeadline) => {
      timer = setTimeout(() => {
        end("timeout");
        resolveDeadline({ exitCode: TIMED_OUT, stdout: "", stderr: "", deadlineExceeded: true });
      }, deadlineMs);
    });
    const res = await Promise.race([invokePromise, deadlinePromise, interruptGracePromise]);
    if (why === "timeout" || (why !== "interrupted" && res?.deadlineExceeded)) {
      // Wait up to SPINE_VET_KILL_GRACE_MS for clean SIGTERM teardown; a SIGKILL-terminated CLI
      // could not run container cleanup, so warn that the container may still be running.
      const settled = await Promise.race([
        invokePromise.then(
          (r) => ({ exited: true, clean: !r?.forceKilled && r?.signal !== "SIGKILL", res: r }),
          () => ({ exited: true, clean: false, res: null }),
        ),
        new Promise((resolveGrace) => {
          graceTimer = setTimeout(() => resolveGrace({ exited: false, clean: false, res: null }), SPINE_VET_KILL_GRACE_MS);
        }),
      ]);
      if (settled.exited && settled.res) {
        const { report: settledReport, verdict: settledVerdict } = parseAndValidate(settled.res);
        if (settledVerdict.hardeningViolation) {
          deps.say(`${SAY}: ${runId} stopped; ${oneLine(settledVerdict.reason)}: needs owner review`);
          return 1;
        }
        if (settledReport && settledReport.verdict === "fail") {
          deps.say(`${SAY}: ${runId} stopped; verdict=fail (${oneLine(settledVerdict.reason)})`);
          return 1;
        }
      }
      if (settled.exited && settled.clean) {
        deps.say(`${SAY}: the command ran past its timeout of ${run.timeout} seconds and was stopped`);
        deps.say(`${SAY}: ${runId} stopped; timed out after ${run.timeout} seconds`);
      } else {
        deps.say(`${SAY}: the command ran past its timeout of ${run.timeout} seconds and may still be running: check rootless docker ps -f label=spine.runner=1`);
      }
      return TIMED_OUT;
    }
    if (res?.error) {
      return stop(`no result (Spine vetting sandbox did not start: ${oneLine(res.error?.message ?? res.error)})`);
    }
    const { report, verdict } = parseAndValidate(res);
    if (why === "interrupted") {
      if (!res?.interruptGraceExceeded) {
        if (verdict.hardeningViolation) {
          deps.say(`${SAY}: ${runId} stopped; ${oneLine(verdict.reason)}: needs owner review`);
          return 1;
        }
        if (report && report.verdict === "fail") {
          deps.say(`${SAY}: ${runId} stopped; verdict=fail (${oneLine(verdict.reason)})`);
          return 1;
        }
      }
      if (res?.forceKilled || res?.signal === "SIGKILL" || res?.deadlineExceeded || res?.interruptGraceExceeded) {
        deps.say(`${SAY}: interrupted; the Spine vetting container may still be running: check rootless docker ps -f label=spine.runner=1`);
      } else {
        deps.say(`${SAY}: interrupted`);
        deps.say(`${SAY}: ${runId} stopped; interrupted`);
      }
      return INTERRUPTED;
    }
    const secs = ((deps.now() - startedAt) / 1000).toFixed(1);

    if (report && typeof report.sandbox?.stdout === "string" && report.sandbox.stdout.length > 0) {
      const safeOut = report.sandbox.stdout
        .split(/\r?\n/)
        .map((line) => line.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[^\x09\x20-\x7e]+/g, " "))
        .join("\n");
      deps.out("stdout", Buffer.from(safeOut.endsWith("\n") ? safeOut : `${safeOut}\n`, "utf8"));
    }
    if (report?.preRun) {
      const pre = report.preRun;
      const ageNote = run.publishedAt ? `age=${oneLine(pre.age?.status)}` : "age=waived (no --published-at; caller enforces 24h rule)";
      deps.out(
        "stdout",
        Buffer.from(
          `SANDBOX spine pre-run (${oneLine(pre.status)}): ${ageNote}, manifest=${oneLine(pre.manifest?.status)}, gitleaks=${oneLine(pre.gitleaks?.status)} (findings=${Number(pre.gitleaks?.findingsCount ?? 0)}), osv=${oneLine(pre.osv?.status)} (scanned=${Number(pre.osv?.packagesScanned ?? 0)}, vulns=${Number(pre.osv?.vulnerabilitiesCount ?? 0)})${pre.trivy ? `, trivy=${oneLine(pre.trivy.status)}` : ""}\n`,
          "utf8",
        ),
      );
    }

    if (verdict.ok) {
      deps.say(`${SAY}: ${runId} stopped; ${secs} s on Spine rootless (network=none), USD 0.0000`);
      return 0;
    }
    if (verdict.exitCode === TIMED_OUT) {
      deps.say(`${SAY}: the command ran past its timeout of ${run.timeout} seconds and was stopped`);
      deps.say(`${SAY}: ${runId} stopped; timed out after ${run.timeout} seconds`);
      return TIMED_OUT;
    }
    if (verdict.exitCode === INTERRUPTED) {
      deps.say(`${SAY}: interrupted`);
      deps.say(`${SAY}: ${runId} stopped; interrupted`);
      return INTERRUPTED;
    }
    if (verdict.hardeningViolation) {
      deps.say(`${SAY}: ${runId} stopped; ${oneLine(verdict.reason)}: needs owner review`);
      return 1;
    }
    if (verdict.exitCode === NOT_STARTED) {
      const errHint = !report && res.stderr ? `; ${oneLine(res.stderr)}` : "";
      return stop(`${verdict.reason}${errHint} (warm backup until Stop #1: rerun with --backend depot)`);
    }
    deps.say(`${SAY}: ${runId} stopped; verdict=fail (${oneLine(verdict.reason)})`);
    return verdict.exitCode;
  } finally {
    if (timer) clearTimeout(timer);
    if (graceTimer) clearTimeout(graceTimer);
    if (interruptGraceTimer) clearTimeout(interruptGraceTimer);
    unhook();
  }
}

export async function main(argv, deps = REAL) {
  const stop = (why) => {
    deps.say(`${SAY}: not started: ${why}`);
    return NOT_STARTED;
  };
  const run = parseArgs(argv);
  if (run.error) return stop(run.error);
  if (run.mode === "run" && run.vet !== null && (run.backend ?? "spine") === "spine") {
    return runSpineVet(run, deps, stop);
  }
  let api;
  try {
    api = deps.api(await deps.key());
  } catch (e) {
    return stop(`no result (the key depot-org could not be read: ${oneLine(e?.message ?? e)})`);
  }
  let claude = null;
  if (run.claude) {
    try {
      claude = await deps.claudeKey();
    } catch (e) {
      claude = null;
    }
    if (typeof claude !== "string" || claude.length < 20) return stop(`no result (the key ${CLAUDE_KEY} could not be read)`);
  }
  if (run.mode !== "run") {
    try {
      return await admin(run, deps, api);
    } catch (e) {
      deps.say(`${SAY}: ${oneLine(e?.message)}`);
      return 1;
    }
  }
  const vcpus = SIZES[run.type].vcpus;
  // The place first, Depot's count after: a run that asked Depot before it held a place
  // could pass beside others that had asked at the same moment.
  let slot;
  try {
    slot = deps.slot(heldCost(run));
  } catch (e) {
    return stop(`no result (the count of runs under way could not be kept: ${oneLine(e?.code || e?.message)})`);
  }
  if (!slot) return stop(`${LIMITS.active} runs from this PC are under way; more at once needs the owner's yes`);
  let staged = null;
  let id = null;
  let started = false;
  let why = null; // set when the run is cut short: "timeout" or "interrupted"
  const cut = new AbortController();
  const end = (reason) => {
    why ??= reason;
    cut.abort();
  };
  const unhook = deps.onSignal(end);
  let timer = null;
  try {
    let seen;
    try {
      seen = { running: notStopped(await api.list()).length, waiting: slot.waiting, reserved: slot.reserved, spent: deps.spent(monthOf(deps.now())) };
    } catch (e) {
      return stop(`no result (${oneLine(e?.message)})`);
    }
    const refusal = gate(run, seen);
    if (refusal) return stop(refusal);
    let upload = null;
    let cwd = WORK;
    if (run.push !== null) {
      const permit = deps.permit(run.push);
      if (!permit.ok) {
        return stop(`${permit.key ? oneLine(permit.key) : "this folder"} is not on the upload list (${oneLine(permit.list)}): a repository is listed once, when it tracks code and no customer data; one that tracks customer data needs the owner's yes`);
      }
      staged = deps.stage(run.push);
      // From the repository's top, as the list names them: an upload of a subfolder would
      // otherwise be compared under the wrong folder.
      const data = unnamed(deps.dataFiles(staged.dir).map((f) => `${staged.prefix || ""}${f}`), permit.data || []);
      if (data.length > 0) {
        const some = data.slice(0, 5).map(oneLine).join("; ");
        return stop(`the upload holds ${data.length} data-shaped file${data.length === 1 ? "" : "s"} the upload list does not name (${some}${data.length > 5 ? "; ..." : ""}): look at each; name it on the list only when it holds no customer data, and take one that does to the owner`);
      }
      const result = deps.scan(staged.dir, staged.tmp, permit.allow || []);
      if (!result.ok) return stop(`the secret scan of the upload: ${result.reason}`);
      if (result.allowed) deps.say(`SANDBOX-RUN: the secret scan passed ${result.allowed} finding${result.allowed === 1 ? "" : "s"} on values the upload list allows`);
      upload = deps.pack(staged.dir);
      cwd = `${WORK}/${basename(staged.dir)}`;
    } else if (run.vet !== null) {
      const dir = deps.vetFolder(run.vet);
      upload = deps.pack(dir);
      cwd = `${WORK}/${basename(dir)}`;
    }
    if (cut.signal.aborted) return stop("interrupted");
    const name = `sandbox-run-${deps.now()}-${randomUUID().slice(0, 8)}`;
    let created = null;
    let failure = null;
    try {
      created = await api.create({
        name,
        resources: { vcpus, memoryMb: SIZES[run.type].memoryMb },
        timeoutMinutes: lifetimeMinutes(run),
        disableTailnet: true,
        disableDepotCache: true,
      });
    } catch (e) {
      failure = e;
    }
    id = created?.sandbox?.sandboxId ?? null;
    if (!id || !/^[a-z0-9]{6,40}$/.test(id)) {
      id = null;
      // Depot may have made the sandbox all the same: found by its name (asked a few times,
      // as a new one can take a moment to be listed), it is stopped and written to the
      // ledger below. One that is not found is named, and the ledger holds the run's most
      // under that name: it may be running unseen.
      let found = null;
      for (let i = 0; i < NAME_LOOKUPS && found === null; i += 1) {
        if (i > 0) await deps.wait(2000);
        try {
          const made = (await api.list())?.sandboxes?.find((s) => s?.name === name) ?? null;
          if (made) found = String(made.sandboxId ?? "");
        } catch { /* asked again, then named */ }
      }
      const lost = found === null || !/^[a-z0-9]{6,40}$/.test(found);
      if (lost) hold(`name:${name}`, run, deps);
      else {
        id = found;
        hold(id, run, deps);
      }
      const code = stop(failure ? (why ?? oneLine(failure?.message)) : "no result (Depot gave no sandbox id)");
      if (lost) deps.say(`${SAY}: a sandbox named ${name} may still be running: node sandbox-run.mjs --list, then --stop <id>`);
      return code;
    }
    // The ledger holds the run's most from here on; its place then holds nothing, so the
    // month's check does not count it twice.
    slot.up(hold(id, run, deps));
    deps.say(`${SAY}: ${id} started (${run.type}, ${vcpus} vCPU)`);
    await ready(api, id, deps, cut.signal);
    if (upload) {
      await api.write(id, "/tmp/sandbox-run-upload.tgz", upload, { signal: cut.signal });
      // The folder goes as an argument ("$1"), never pasted into the script.
      const unpack = await api.run(id, "/bin/bash", ["-c", 'mkdir -p "$1" && tar -xzf /tmp/sandbox-run-upload.tgz -C "$1" && rm -f /tmp/sandbox-run-upload.tgz', "sandbox-run", cwd], { signal: AbortSignal.any([cut.signal, AbortSignal.timeout(CALL_SECONDS * 1000)]) });
      if (unpack.code !== 0) return stop(`the upload could not be unpacked in the sandbox (exit ${unpack.code})`);
    }
    if (cut.signal.aborted) return stop("interrupted");
    timer = setTimeout(() => end("timeout"), run.timeout * 1000);
    started = true;
    const masks = { stdout: masker(claude, (b) => deps.out("stdout", b)), stderr: masker(claude, (b) => deps.out("stderr", b)) };
    let r;
    try {
      r = await api.run(id, "/bin/bash", commandArgs(run), { cwd, out: (stream, bytes) => masks[stream].push(bytes), signal: cut.signal, ...(claude ? { env: { [CLAUDE_VAR]: claude } } : {}) });
    } finally {
      masks.stdout.flush();
      masks.stderr.flush();
    }
    if (why === "timeout") throw new Error("timeout");
    if (r.code === null) {
      deps.say(`${SAY}: the command's end was not reported`);
      return 1;
    }
    return r.code;
  } catch (e) {
    if (why === "timeout") {
      deps.say(`${SAY}: the command ran past its timeout of ${run.timeout} seconds and was stopped`);
      return TIMED_OUT;
    }
    if (!started) return stop(why ?? oneLine(e?.message));
    deps.say(`${SAY}: ${why ?? oneLine(e?.message)}`);
    return why === "interrupted" ? INTERRUPTED : 1;
  } finally {
    if (timer) clearTimeout(timer);
    if (id) await settle(api, id, run, deps);
    unhook();
    if (staged) staged.remove();
    slot.release();
  }
}

// The ledger line written when a sandbox exists: the most the run can take.
// True when the line was written.
function hold(id, run, deps) {
  const most = heldCost(run);
  try {
    deps.record({ month: monthOf(deps.now()), id, vcpuSeconds: most, usd: Number((most * RATE_USD).toFixed(4)), from: "held" });
    return true;
  } catch {
    deps.say(`${SAY}: the ledger could not be written (${LEDGER})`);
    return false;
  }
}

// After every run that made a sandbox: stop it, read Depot's record of it, write the
// ledger, and look that it is gone. The last line says what it took.
async function settle(api, id, run, deps) {
  const vcpus = SIZES[run.type].vcpus;
  let stopped = await api.stop(id).then(() => true, () => false);
  const info = (await api.get(id).catch(() => null))?.sandbox ?? null;
  if (!stopped && STOPPED.test(String(info?.status ?? ""))) stopped = true;
  const took = billed(info, vcpus);
  const worst = heldCost(run);
  try {
    deps.record({ month: monthOf(deps.now()), id, vcpuSeconds: took ? took.vcpuSeconds : worst, usd: Number((took ? took.usd : worst * RATE_USD).toFixed(4)), from: took ? "depot" : "most" });
  } catch {
    deps.say(`${SAY}: the ledger could not be written (${LEDGER})`);
  }
  let left = null;
  try {
    left = notStopped(await api.list()).some((s) => s.sandboxId === id);
    if (left) {
      stopped = await api.stop(id).then(() => true, () => false);
      left = notStopped(await api.list()).some((s) => s.sandboxId === id);
    }
  } catch { /* not read: said below */ }
  if (left === true || (!stopped && left !== false)) {
    deps.say(`${SAY}: the sandbox ${id} may still be running: node sandbox-run.mjs --list, then --stop ${id}`);
    return;
  }
  const cost = took ? `${took.seconds.toFixed(1)} s at ${vcpus} vCPU, USD ${took.usd.toFixed(4)} by Depot's record` : "Depot's record could not be read: the run's most went into the ledger";
  deps.say(`${SAY}: ${id} stopped; ${cost}`);
}

// realpath on both sides, so a run through a symlink still starts.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
