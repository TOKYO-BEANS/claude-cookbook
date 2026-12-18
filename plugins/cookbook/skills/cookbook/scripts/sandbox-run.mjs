#!/usr/bin/env node
// Hardened untrusted-code vetting sandbox runner for Cookbook jobs (recipes/sandboxes.md,
// recipes/vetting-sandbox.md):
// - Untrusted third-party vetting (`--vet`, Spine only): routes exclusively to Spine's
//   hardened local rootless vetting sandbox (`TOKYO-BEANS/spine`: `scripts/spine-vet-sandbox.mjs`
//   -> `packages/runner/src/vetting-sandbox.ts`), enforcing `--network none`, `--read-only`,
//   `--user 65534:65534`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `:ro /workspace`,
//   FD-pinned staging, pre-run manifest/Gitleaks/OSV checks, and zero host secrets at USD 0/run.
// - Depot Sandboxes (`--backend depot`, `--push`, `--claude`, `--list`, `--stop`) were retired
//   on 17 December 2026 (owner Stop #1 cutover) and are refused fail-closed with zero fallback.
//   For own `TOKYO-BEANS/*` repo tests, use `node /home/agent/work/spine/bin/spine-sandbox.mjs --push <repo>`.
//
//   node sandbox-run.mjs [--type small|default|large] --timeout <seconds>
//                        --vet <folder> [--backend spine]
//                        [--published-at <iso8601> [--pkg-name <n>] [--pkg-version <v>]]
//                        [--include-trivy] [--allow-install-scripts] [--evidence-lock-dir] [--report <file>]
//                        -- bash sandbox-probe.sh (<package> | --cmd <install> <start>)
//
// - `--report <file>` keeps Spine's JSON report (its pre-run Gitleaks and OSV results, the one
//   scan of each file) for the vetting scripts to print from; the file must lie outside the
//   `--vet` folder, and an earlier report there is removed before the run.
// - The Spine checker runs from a private read-only copy of one commit of its checkout (`git archive`),
//   so a fast-forward mid-run cannot mix revisions, even for modules it imports late. That commit is
//   printed ("SANDBOX checker: Spine <commit> ...") and written into the report as `checker`; a checker
//   whose commit cannot be established never runs, so it can never pass.
// - `--vet` validates that `<folder>` lies under `~/.local/share/vetting` and holds
//   `sandbox-probe.sh`; it never sends host or org secrets and never enables container network.
// - "SANDBOX-RUN: not started: <why>" and exit 75 mean the command did not run; exit 1 means
//   a finding, hardening contradiction, or failed probe; 124 timeout; 130 interrupted.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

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
export const LIFETIME_MARGIN_MINUTES = 6;
const SAY = "SANDBOX-RUN";

// Sole untrusted `--vet` backend: Spine's hardened vetting sandbox (`vetting-sandbox.ts`).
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
// Landed Spine code first: shadow-main is kept within 30 min of spine-mirror/main by the Spine Doctor;
// ~/work/spine is a hand-kept checkout that can lag (17 Dec 2026: two landed vetting fixes behind).
export const SPINE_VET_SCRIPTS = Object.freeze([
  join(homedir(), ".local", "share", "spine", "shadow-main", "scripts", "spine-vet-sandbox.mjs"),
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
  'const copyDir=(src,dst)=>{fs.mkdirSync(dst,{recursive:true});for(const e of fs.readdirSync(src,{withFileTypes:true})){if(e.name==="sandbox-probe.sh"||e.name===".vet-lock")continue;const s=path.join(src,e.name),d=path.join(dst,e.name);if(e.isDirectory())copyDir(s,d);else if(e.isSymbolicLink())fs.symlinkSync(fs.readlinkSync(s),d);else if(e.isFile()){fs.copyFileSync(s,d);fs.chmodSync(d,fs.statSync(s).mode&0o777);}}};',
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
  // pinned-sandbox.sh --cmd staged the tag's lockfiles in .vet-lock/ as OSV-only evidence: Spine honours
  // them (non-JS kinds, only if OSV read packages from them) only when the caller says so.
  if (run.evidenceLockDir) args.push("--evidence-lock-dir");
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

// Where --report may write: outside the --vet folder (that folder is the untrusted upload), into
// an existing folder, and never through a link.
export function reportPath(file, vetDir) {
  const at = resolve(file);
  const dir = realpathSync(vetDir);
  let parent;
  try {
    parent = realpathSync(resolve(at, ".."));
  } catch {
    throw new Error("--report must name a file in an existing folder");
  }
  const real = join(parent, basename(at));
  if (real === dir || real.startsWith(dir + "/") || parent === dir || parent.startsWith(dir + "/")) {
    throw new Error("--report must lie outside the --vet folder");
  }
  let st = null;
  try {
    st = lstatSync(real);
  } catch {
    st = null;
  }
  if (st && !st.isFile()) throw new Error("--report must name a plain file");
  return real;
}

export function writeReport(file, report, name = randomUUID) {
  // A new file of our own: never through a link, never over one already there. Only a temp file
  // this call created is removed on failure: one planted at that name is left as it was.
  const tmp = `${file}.${name()}.tmp`;
  let fd = null;
  let created = false;
  try {
    fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
    created = true;
    writeFileSync(fd, `${JSON.stringify(report, null, 2)}\n`);
    closeSync(fd);
    fd = null;
    renameSync(tmp, file);
  } catch (e) {
    if (fd !== null) closeSync(fd);
    if (created) rmSync(tmp, { force: true });
    throw e;
  }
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

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function gitOut(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME: homedir(), LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1" },
    maxBuffer: 1024 * 1024,
  });
  return r.status === 0 ? String(r.stdout).trim() : null;
}

// chmod each entry below `root`, never through a link (an archived link may point anywhere).
function chmodTree(root, fileMode, dirMode) {
  const walk = (p) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      if (dirMode(st.mode) !== (st.mode & 0o777)) chmodSync(p, dirMode(st.mode));
      for (const name of readdirSync(p)) walk(join(p, name));
      chmodSync(p, dirMode(st.mode));
    } else chmodSync(p, fileMode(st.mode));
  };
  walk(root);
}

// A copy older than the longest possible run (timeout cap + margin + 10 min) belongs to a run that
// was killed before its own cleanup: remove it (only this user's, never through a link).
// Copies live in a private folder, never in shared /tmp: Node looks up a bare import in every
// ancestor's node_modules (of the real path), and /tmp/node_modules is anyone's. So every real
// ancestor must belong to root or this user and be writable by no one else.
export const CHECKER_COPY_ROOT = join(homedir(), ".local", "state", "spine-checker-copies");
export function privateChainProblem(realPath, statFn = statSync, uid = process.getuid?.()) {
  let p = realPath;
  for (;;) {
    let st;
    try { st = statFn(p); } catch { return `${p} cannot be read`; }
    if (uid !== undefined && st.uid !== 0 && st.uid !== uid) return `${p} belongs to another user`;
    if ((st.mode & 0o022) !== 0) return `${p} can be written by other users`;
    const up = dirname(p);
    if (up === p) return null;
    p = up;
  }
}
export function checkerCopyRoot(root = CHECKER_COPY_ROOT, chain = privateChainProblem) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const st = lstatSync(root);
  if (!st.isDirectory() || st.isSymbolicLink() || (process.getuid && st.uid !== process.getuid())) {
    throw new Error(`unknown checker provenance (${root} is not a private folder of this user)`);
  }
  if ((st.mode & 0o077) !== 0) chmodSync(root, 0o700);
  const problem = chain(realpathSync(root));
  if (problem) throw new Error(`unknown checker provenance (${root} is not private: ${problem})`);
  return root;
}
export const CHECKER_COPY_STALE_MS = (SPINE_VET_MAX_TIMEOUT + SPINE_VET_MARGIN_SECONDS + 600) * 1000;
export function sweepStaleCheckerCopies(tmp = CHECKER_COPY_ROOT, now = Date.now()) {
  let names;
  try { names = readdirSync(tmp); } catch { return; }
  for (const name of names) {
    if (!/^spine-checker-[A-Za-z0-9]+$/.test(name)) continue;
    const p = join(tmp, name);
    try {
      const st = lstatSync(p);
      if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()) || now - st.mtimeMs < CHECKER_COPY_STALE_MS) continue;
      chmodTree(p, () => 0o600, () => 0o700);
      rmSync(p, { recursive: true, force: true });
    } catch { /* another run's cleanup won the race, or not ours to remove */ }
  }
}

// Pins the checker for one run: reads its checkout's commit once, then copies exactly that commit
// (tracked files only) into a private folder and makes it read-only. The run starts the copy, so all
// its modules, those imported late included, come from that one commit whatever the checkout does.
// Throws "unknown checker provenance (...)" when the commit or the copy cannot be established.
export function pinCheckerSnapshot(scriptPath, { tmp = null, copyRoot = CHECKER_COPY_ROOT, chain = privateChainProblem, legacyTmp = tmpdir(), tarCmd = "tar" } = {}) {
  if (tmp === null) {
    sweepStaleCheckerCopies(legacyTmp); // copies left in /tmp by killed runs of the 18 Dec 2026 version
    tmp = checkerCopyRoot(copyRoot, chain);
  }
  sweepStaleCheckerCopies(tmp);
  const unknown = (why) => new Error(`unknown checker provenance (${why})`);
  let script;
  try {
    script = realpathSync(scriptPath);
  } catch {
    throw unknown("checker script missing");
  }
  const top = gitOut(dirname(script), ["rev-parse", "--show-toplevel"]);
  if (!top) throw unknown("checker is not in a git repository");
  const repo = realpathSync(top);
  const rel = relative(repo, script);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw unknown("checker lies outside its repository");
  const commit = gitOut(repo, ["rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"]);
  if (!commit || !COMMIT_RE.test(commit)) throw unknown("no commit checked out");
  const relPosix = rel.split(sep).join("/");
  if (gitOut(repo, ["cat-file", "-t", `${commit}:${relPosix}`]) !== "blob") throw unknown(`${relPosix} is not tracked at ${commit}`);
  const dir = mkdtempSync(join(tmp, "spine-checker-"));
  const tree = join(dir, "tree");
  const cleanup = () => {
    try { chmodTree(dir, () => 0o600, () => 0o700); } catch { /* removed below if it can be */ }
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    mkdirSync(tree);
    const tar = join(dir, "checker.tar");
    if (gitOut(repo, ["archive", "--format=tar", "-o", tar, commit]) === null) throw unknown(`git archive of ${commit} failed`);
    const x = spawnSync(tarCmd, ["-xf", tar, "-C", tree, "--no-same-owner", "--no-same-permissions"], { encoding: "utf8" });
    if (x.status !== 0) throw unknown(`the copy of ${commit} could not be unpacked`);
    rmSync(tar);
    const pinned = join(tree, rel);
    const st = lstatSync(pinned);
    if (!st.isFile()) throw unknown(`${relPosix} is not a file at ${commit}`);
    chmodTree(tree, (m) => m & 0o555, (m) => (m & 0o555) | 0o500);
    return { repo, commit, script: pinned, cleanup };
  } catch (e) {
    cleanup();
    throw String(e?.message ?? "").startsWith("unknown checker provenance") ? e : unknown(oneLine(e?.message ?? e));
  }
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

export function parseArgs(argv) {
  if (argv[0] === "--list" || argv[0] === "--stop") {
    return { error: "Depot sandboxes were retired on 17 December 2026 (Stop #1): --list and --stop are gone; inspect Spine vetting containers with rootless docker ps -f label=spine.runner=1" };
  }
  const out = { mode: "run", type: "default", timeout: null, vet: null, backend: "spine", command: [] };
  let publishedAt = null;
  let pkgName = null;
  let pkgVersion = null;
  let includeTrivy = false;
  let allowInstallScripts = false;
  let evidenceLockDir = false;
  let report = null;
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
    } else if (a === "--push") {
      return { error: "Depot sandboxes were retired on 17 December 2026 (Stop #1): for TOKYO-BEANS/* own-repo tests use node /home/agent/work/spine/bin/spine-sandbox.mjs --push <repo>" };
    } else if (a === "--claude") {
      return { error: "Depot sandboxes were retired on 17 December 2026 (Stop #1): run Claude jobs in T3 Code on Spine or boat (recipes/sandboxes-boat-chat.md)" };
    } else if (a === "--backend") {
      const v = value();
      if (v === "depot") return { error: "Depot sandboxes were retired on 17 December 2026 (Stop #1): --vet runs on Spine only (scripts/spine-vet-sandbox.mjs)" };
      if (v !== "spine") return { error: "--backend must be spine" };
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
    } else if (a === "--evidence-lock-dir") {
      evidenceLockDir = true;
    } else if (a === "--report") {
      const v = value();
      // A missing value, or another option in its place, is refused by name: never taken as the file.
      if (!v || v.startsWith("-") || /[\x00-\x1f\x7f]/.test(v)) return { error: "--report needs a file path" };
      report = v;
    } else if (a === "--vet") {
      const v = value();
      if (!v) return { error: "--vet takes a folder" };
      out.vet = v;
    } else return { error: `${oneLine(a)} is not an option of sandbox-run: --type, --timeout, --vet, --backend spine, --published-at, --pkg-name, --pkg-version, --include-trivy, --allow-install-scripts, --evidence-lock-dir and --report are the only ones` };
  }
  if (out.vet === null) {
    return { error: "--vet <folder> is required: sandbox-run.mjs runs untrusted Spine vetting only (for TOKYO-BEANS/* repos use bin/spine-sandbox.mjs --push <repo>)" };
  }
  if ((pkgName !== null || pkgVersion !== null) && publishedAt === null) {
    return { error: "--pkg-name and --pkg-version require --published-at" };
  }
  if (out.timeout === null) return { error: "--timeout <seconds> is required" };
  if (out.timeout > SPINE_VET_MAX_TIMEOUT) {
    return { error: `--vet on Spine takes a timeout of at most ${SPINE_VET_MAX_TIMEOUT} seconds` };
  }
  if (out.command.length === 0) return { error: "a command is required after --" };
  const probe = parseVetProbeCommand(out.command);
  if (probe.error) return { error: probe.error };
  if (publishedAt !== null) out.publishedAt = publishedAt;
  if (pkgName !== null) out.pkgName = pkgName;
  if (pkgVersion !== null) out.pkgVersion = pkgVersion;
  if (includeTrivy) out.includeTrivy = true;
  if (allowInstallScripts) out.allowInstallScripts = true;
  if (evidenceLockDir) out.evidenceLockDir = true;
  if (report !== null) out.report = report;
  return out;
}

// Gitleaks helper kept for shared secret-scan reuse by tests/callers.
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
  const where = left.slice(0, 5).map((f) => `${oneLine(f.RuleID)} in ${oneLine(String(f.File).replace(/\\/g, "/").split("/").slice(-2).join("/"))}`);
  return { ok: false, reason: `${left.length} finding${left.length === 1 ? "" : "s"} (${where.join("; ")}): a security finding goes to the owner` };
}

export function normalKey(text) {
  return String(text).trim().replace(/\\/g, "/").replace(/^[a-z+]+:\/\//i, "").replace(/^[^@/]+@/, "").replace(/^([^/:]+):(?!\/)/, "$1/").replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();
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

// Pure local repo staging & data-file helpers shared with boat-chat.mjs.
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

export function repoKey(folder) {
  const from = resolve(folder);
  const git = (...a) => spawnSync("git", ["-C", from, ...a], { encoding: "utf8" });
  const top = git("rev-parse", "--show-toplevel");
  if (top.status !== 0) return null;
  const origin = git("config", "--get", "remote.origin.url");
  return normalKey(origin.status === 0 && origin.stdout.trim() ? origin.stdout.trim() : top.stdout.trim());
}

export const DATA_SHAPED = /\.(csv|tsv|xls|xlsx|xlsm|xlsb|ods|numbers|sqlite|sqlite3|db|mdb|accdb|sql|dump|bak|parquet|avro|orc|ndjson|jsonl|pst|ost|mbox|eml|msg|vcf|zip|7z|rar|tar|gz|tgz|bz2|xz)$/i;

export function dataFiles(dir, at = "") {
  const found = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...dataFiles(join(dir, e.name), rel));
    else if (DATA_SHAPED.test(e.name)) found.push(rel);
  }
  return found.sort();
}

export function unnamed(files, named) {
  return files.filter((f) => !named.some((n) => (n.endsWith("/") ? f.startsWith(n) : f === n)));
}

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

export const SIGNALS = Object.freeze(["SIGINT", "SIGTERM", "SIGHUP"]);

// Where the vetting scripts stage outside code. A --vet folder must lie under it: anywhere
// else it could be a repository of ours, which goes only through Spine bin/spine-sandbox.mjs.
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

// Fixed state paths kept for sandbox-route upload-list reads (never written by Spine vetting).
export const STATE = join(homedir(), ".local", "share", "sandbox-run");
export const UPLOAD_LIST = join(STATE, "upload-allowed.txt");

export const MASK = "[secret]";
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

export function spawnSpineVet(scriptPath, args, { env, signal } = {}) {
  return new Promise((resolveRun) => {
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
  });
}

const REAL = {
  vetFolder: (folder) => vetFolder(folder),
  resolveSpineVetScript: () => resolveSpineVetScript(),
  pinChecker: (scriptPath) => pinCheckerSnapshot(scriptPath),
  detectSpineShadowVettingConfig: () => detectSpineShadowVettingConfig(),
  spineVet: spawnSpineVet,
  out: (stream, bytes) => (stream === "stdout" ? process.stdout : process.stderr).write(bytes),
  say: (line) => console.error(line),
  now: () => Date.now(),
  onSignal: (stop) => {
    const handler = () => stop("interrupted");
    for (const s of SIGNALS) process.on(s, handler);
    return () => {
      for (const s of SIGNALS) process.off(s, handler);
    };
  },
};

async function runSpineVet(run, deps, stop) {
  let dir;
  try {
    dir = deps.vetFolder(run.vet);
  } catch (e) {
    return stop(oneLine(e?.message ?? e));
  }
  const probe = parseVetProbeCommand(run.command);
  if (probe.error) return stop(probe.error);
  let keepAt = null;
  if (run.report) {
    try {
      keepAt = reportPath(run.report, dir);
      rmSync(keepAt, { force: true });
    } catch (e) {
      return stop(oneLine(e?.message ?? e));
    }
  }
  let checker = null;
  // The report is kept whatever its verdict: a failed pre-run still lists what it found. It names
  // the checker commit that produced it.
  const keep = (report) => {
    if (!keepAt || !report || typeof report !== "object" || Array.isArray(report)) return;
    try {
      (deps.writeReport ?? writeReport)(keepAt, { ...report, checker });
    } catch (e) {
      deps.say(`${SAY}: the report could not be kept at ${oneLine(keepAt)}: ${oneLine(e?.message ?? e)}`);
    }
  };

  const resolver = deps.resolveSpineVetScript ?? resolveSpineVetScript;
  const scriptPath = resolver();
  if (!scriptPath) {
    return stop("no result (Spine vetting sandbox CLI scripts/spine-vet-sandbox.mjs not found)");
  }
  let pin;
  try {
    pin = (deps.pinChecker ?? REAL.pinChecker)(scriptPath);
  } catch (e) {
    const why = oneLine(e?.message ?? e);
    return stop(why.startsWith("unknown checker provenance") ? `no result (${why})` : `no result (unknown checker provenance: ${why})`);
  }
  try {
    if (!pin || typeof pin.commit !== "string" || !COMMIT_RE.test(pin.commit) || typeof pin.script !== "string") {
      return stop("no result (unknown checker provenance: no commit recorded for the checker)");
    }
    checker = { repo: oneLine(pin.repo ?? ""), commit: pin.commit, snapshot: "git-archive, read-only" };
    deps.out("stdout", Buffer.from(`SANDBOX checker: Spine ${pin.commit} from ${checker.repo} (read-only copy of that commit)\n`, "utf8"));
    return await runPinnedSpineVet(run, deps, stop, { dir, probe, keep, scriptPath: pin.script, checker });
  } finally {
    try { pin?.cleanup?.(); } catch (e) { deps.say(`${SAY}: the checker copy could not be removed: ${oneLine(e?.message ?? e)}`); }
  }
}

async function runPinnedSpineVet(run, deps, stop, { dir, probe, keep, scriptPath, checker }) {

  const shadowDetector = deps.detectSpineShadowVettingConfig ?? detectSpineShadowVettingConfig;
  const env = buildSanitizedSpineEnv();
  const shadow = !env.SPINE_COMMAND_RUNNER_SOCKET ? shadowDetector() : null;
  // Through a command-runner socket the container step runs in Spine's long-lived daemon, whose
  // commit is not pinned or recorded here: that run's provenance is unknown, so it does not start.
  if (env.SPINE_COMMAND_RUNNER_SOCKET || shadow) {
    return stop("no result (unknown checker provenance: the Spine command-runner daemon would run the container step and its commit is not recorded)");
  }
  let spineArgs;
  try {
    // No socket options: socket runs were refused above (buildSpineVetArgs keeps them for the day
    // the daemon's commit is recorded).
    spineArgs = buildSpineVetArgs(run, dir, probe);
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
        keep(settledReport);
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
    keep(report);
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
      return stop(`${verdict.reason}${errHint}`);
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
  return runSpineVet(run, deps, stop);
}

// realpath on both sides, so a run through a symlink still starts.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
