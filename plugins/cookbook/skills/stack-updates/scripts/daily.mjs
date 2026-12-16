#!/usr/bin/env node
// The launcher the systemd user timer "stack-updates-daily" runs. No model takes part
// in the check itself. After a clean run (exit 0), if today's `result.json` has vetted
// routine updates (`apply.routine`) or broken connections (`broken`), it auto-dispatches
// one deduplicated T3 Code thread (Claude Opus 5.5 High when Claude has quota, else
// Gemini 4 Neon High failover; never Codex) to vet/install routine updates under all
// Stop #5 gates (owner decision 16 December 2026).
//
// A copy of this file lives at ~/.local/bin/stack-updates-daily.mjs, a path that does
// not change when the plugin updates. It imports nothing from the plugin: it finds the
// Cookbook plugin installed for this user, refuses a folder outside ~/.claude/plugins,
// and runs that copy's `updates.mjs run --unattended`. It writes daily.json (when it
// ran and how it ended) and daily.log (the error lines of the last run) in the state
// folder. The report stays in runs/<date>/; the session-start notice announces it.
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const PLUGIN_ID = "cookbook@claude-cookbook";
export const RUN_TIMEOUT_MS = 90 * 60_000; // a backstop: every call the check makes has its own, shorter limit
const LOG_LIMIT = 200_000;
const DISPATCH_FILE = "auto-dispatch.json";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const safeLine = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001F\u007F-\u009F\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The installed plugin's updates.mjs. Throws when the plugin is missing, or when its folder or the script itself (through a link) is not inside ~/.claude/plugins. */
export function resolveScript(home) {
  const base = join(home, ".claude", "plugins");
  const registry = JSON.parse(readFileSync(join(base, "installed_plugins.json"), "utf8"));
  const entries = registry?.plugins?.[PLUGIN_ID];
  const entry = Array.isArray(entries) ? entries.find((e) => e && e.scope === "user") : null;
  if (!entry || typeof entry.installPath !== "string" || !entry.installPath) throw new Error(`${PLUGIN_ID} is not installed for this user`);
  const root = realpathSync(base);
  const inside = (p) => {
    const rel = relative(root, p);
    return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
  };
  const folder = realpathSync(entry.installPath);
  if (!inside(folder)) throw new Error(`the folder of ${PLUGIN_ID} is outside ${root}`);
  // The script and its lib folder, after every link on the way is resolved.
  const scripts = realpathSync(join(folder, "skills", "stack-updates", "scripts"));
  const script = realpathSync(join(scripts, "updates.mjs"));
  const lib = realpathSync(join(scripts, "lib"));
  if (![scripts, script, lib].every(inside)) throw new Error(`the update check of ${PLUGIN_ID} is outside ${root}`);
  return script;
}

// Stops a process and everything it started. On Windows a plain kill ends only the
// process itself and leaves its children (gh, claude -p) running. Under the systemd
// timer the service's control group ends whatever is left when this launcher exits.
function stopTree(child) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else child.kill("SIGKILL");
}

/**
 * Runs this Node (`command` must be `process.execPath`; anything else is an `error`) and
 * waits for it: `{ status, stderr, pid, timedOut, error }`.
 * Only stderr is kept. After `timeoutMs` the whole process tree is stopped.
 */
export function runChild(command, args, { cwd, timeoutMs }) {
  return new Promise((done) => {
    let child, stderr = "", timedOut = false, settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done({ stderr, pid: child?.pid ?? null, timedOut, ...r });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        stopTree(child);
      } catch {
        // the close event still ends the wait
      }
    }, timeoutMs);
    try {
      // The daily run starts this Node and nothing else.
      if (command !== process.execPath) throw new Error(`not this Node: ${command}`);
      child = spawn(process.execPath, args, { cwd, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) {
      finish({ status: null, error: e });
      return;
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => {
      if (stderr.length < LOG_LIMIT) stderr += d;
    });
    child.on("error", (e) => finish({ status: null, error: e }));
    child.on("close", (code) => finish({ status: code }));
  });
}

function defaultSpawnTool(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout: opts.timeoutMs ?? 25_000, cwd: opts.cwd, windowsHide: true });
}

/** Builds a signature of actionable routine updates and broken services for daily deduplication. */
export function actionableItems(result) {
  if (!isObject(result)) return { routine: [], broken: [], signature: "" };
  const routine = (Array.isArray(result.apply?.routine) ? result.apply.routine : [])
    .filter((r) => isObject(r) && typeof r.key === "string" && r.key.trim())
    .map((r) => ({ key: safeLine(r.key, 80), from: safeLine(r.from, 60), to: safeLine(r.to, 60), kind: safeLine(r.kind, 30) }));
  const broken = (Array.isArray(result.broken) ? result.broken : [])
    .filter((b) => isObject(b) && typeof b.service === "string" && b.service.trim())
    .map((b) => ({ service: safeLine(b.service, 80) }));
  if (!routine.length && !broken.length) return { routine, broken, signature: "" };
  const payload = {
    routine: routine.map((r) => `${r.key}:${r.from}->${r.to}`).sort(),
    broken: broken.map((b) => b.service).sort(),
  };
  const signature = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
  return { routine, broken, signature };
}

/**
 * Auto-dispatches at most one morning T3 Code thread per day/signature when `runs/<day>/result.json`
 * has vetted routine updates (`apply.routine`) or broken connections (`broken`).
 * Uses `intake.mjs plan --fit standard --no-codex` (Opus 5.5 High primary, Gemini 4 Neon High failover;
 * never Codex) and runs `codex-start-check.mjs` before any non-Claude launch.
 */
export function maybeAutoDispatch({ home, stateDir, day, scriptPath, repoDir, spawnTool = defaultSpawnTool } = {}) {
  const resultPath = join(stateDir, "runs", day, "result.json");
  if (!existsSync(resultPath)) return { action: "none" };
  let result;
  try {
    result = JSON.parse(readFileSync(resultPath, "utf8"));
  } catch {
    return { action: "none" };
  }
  const { routine, broken, signature } = actionableItems(result);
  if (!signature) return { action: "none" };

  const stampPath = join(stateDir, DISPATCH_FILE);
  try {
    const prev = JSON.parse(readFileSync(stampPath, "utf8"));
    if (isObject(prev) && prev.day === day && prev.signature === signature) {
      return { action: "deduped", threadId: prev.threadId ?? null };
    }
  } catch {
    // no prior stamp
  }

  const checkout = repoDir ?? [join(home, "work", "claude-cookbook"), join(home, "Desktop", "claude-cookbook")].find((d) => existsSync(d));
  if (!checkout) return { action: "skipped", reason: "claude-cookbook repo checkout not found" };

  const pluginRoot = dirname(dirname(dirname(dirname(scriptPath))));
  const cookbookScripts = join(pluginRoot, "skills", "cookbook", "scripts");
  const intakeScript = join(cookbookScripts, "intake.mjs");
  const startCheckScript = join(cookbookScripts, "codex-start-check.mjs");

  let plan = null;
  if (existsSync(intakeScript)) {
    const p = spawnTool(process.execPath, [intakeScript, "plan", "--fit", "standard", "--no-codex", "--repo", "TOKYO-BEANS/claude-cookbook", "--provider", "other"], { cwd: checkout, timeoutMs: 15_000 });
    try {
      const parsed = JSON.parse(String(p?.stdout ?? ""));
      if (isObject(parsed) && typeof parsed.action === "string") plan = parsed;
    } catch {
      // fall through
    }
  }
  if (plan?.action === "wait") {
    return { action: "waiting", reason: safeLine(plan.why || "all eligible providers drained", 160) };
  }
  if (plan?.action === "error") {
    return { action: "skipped", reason: safeLine(plan.why || "intake plan error", 160) };
  }

  const modelSelection = isObject(plan?.modelSelection) ? plan.modelSelection : null;
  const isClaude = !modelSelection || modelSelection.provider === "claudeAgent" || modelSelection.instanceId === "claudeAgent";
  if (!isClaude && existsSync(startCheckScript)) {
    const chk = spawnTool(process.execPath, [startCheckScript, "claude-cookbook", checkout], { cwd: checkout, timeoutMs: 15_000 });
    if (chk?.status !== 0 && chk?.status !== 3) {
      return { action: "blocked", reason: `codex-start-check refused (exit ${chk?.status ?? "unknown"})` };
    }
  }

  const baseRef = safeLine(plan?.workspaceStrategy?.baseRef || "origin/spine-mirror/main", 80);
  const fitLine = modelSelection
    ? `standard -> ${safeLine(modelSelection.model, 40)} (${safeLine(modelSelection.instanceId ?? modelSelection.provider, 30)})`
    : "standard -> default project flagship high";
  const lines = [
    "Repository: TOKYO-BEANS/claude-cookbook",
    `Intake: dispatched from stack-updates-daily (${day}); do not re-dispatch`,
    `Fit: ${fitLine}`,
    ...(!isClaude ? [`First action: run \`node ${startCheckScript} claude-cookbook <this folder>\`; stop on exit code 1.`] : []),
    "Landing: Spine Change (`spine bridge submit --wait` + `spine bridge sync --push-mirror --mirror-branch spine-mirror/main`); never `gh pr create` or push to GitHub `main` unless the owner explicitly requests a backup PR.",
    "",
    "## Outcome",
    `Handle today's (${day}) morning stack-updates maintenance from \`${join(stateDir, "runs", day, "result.json")}\` (NEVER open \`runs/${day}/texts/\`):`,
    ...(routine.length
      ? [
          "1. Install vetted routine updates from `apply.routine` one at a time via `pinned-vet.sh` / `binary-vet.sh` / `pinned-install.sh` / `updates.mjs verify` keeping ALL scanner, sandbox, >24h age, and Stop #5 gates (STOP and ask owner via `ask_question` on any new advisory, high/critical finding, major/breaking bump, or non-routine/new tool):",
          ...routine.map((r) => `   - \`${r.key}\`: ${r.from} -> ${r.to} (${r.kind})`),
        ]
      : []),
    ...(broken.length
      ? [
          `${routine.length ? "2" : "1"}. Triage broken service check(s) without cancelling any warm-backup account before owner Stop #1:`,
          ...broken.map((b) => `   - ${b.service}`),
        ]
      : []),
    "",
    "## Owner's words",
    "> (Recommended) Auto-run morning updates unattended with Gemini failover",
    "",
    "## Close",
    "Run `updates.mjs verify <part>` for each installed routine update, land any recipe/catalog changes via Spine Change, clear board claim (`board.mjs done`), and settle when verified (or pin `❓ ` and ask via `ask_question` if any item stops for owner).",
  ];

  const args = ["thread", "start", "--worktree", baseRef, "--title", `Stack updates: morning routine (${day})`];
  if (modelSelection?.model && (modelSelection.instanceId || modelSelection.provider)) {
    args.push("--provider", String(modelSelection.instanceId ?? modelSelection.provider), "--model", String(modelSelection.model));
    if (isObject(modelSelection.options)) {
      for (const [k, v] of Object.entries(modelSelection.options)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          args.push("--option", `${k}=${v}`);
        }
      }
    }
  }
  args.push(checkout, lines.join("\n"));

  const launched = spawnTool("t3", args, { cwd: checkout, timeoutMs: 25_000 });
  if (launched?.status !== 0) {
    const err = safeLine(launched?.stderr || launched?.stdout || `exit ${launched?.status ?? "unknown"}`, 180);
    return { action: "failed", reason: `t3 thread start failed: ${err}` };
  }
  const threadId = safeLine(launched?.stdout, 120) || null;
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(stampPath, `${JSON.stringify({ day, signature, threadId, dispatchedAt: new Date().toISOString(), model: modelSelection?.model ?? null })}\n`);
  } catch {
    // best effort stamp
  }
  return { action: "dispatched", threadId };
}

/** Runs the check once. `deps` (for tests): `home`, `now`, `run` (runChild's shape), `spawnTool`, `repoDir`. Returns the exit code. */
export async function daily(deps = {}) {
  const home = deps.home ?? homedir();
  const now = deps.now ?? new Date();
  const run = deps.run ?? runChild;
  const stateDir = join(home, ".local", "share", "stack-updates");
  const day = localDate(now);
  let exit = 1, log = "", script = null;
  try {
    script = resolveScript(home);
    const r = await run(process.execPath, [script, "run", "--unattended"], { cwd: home, timeoutMs: RUN_TIMEOUT_MS });
    if (r.error) log = `updates.mjs did not start: ${r.error.message}\n`;
    exit = Number.isInteger(r.status) ? r.status : 1;
    // Only the error lines are kept: what the run printed is the report, and that is in runs/<date>/.
    log += typeof r.stderr === "string" ? r.stderr : "";
    if (r.timedOut) {
      exit = exit === 0 ? 1 : exit;
      log += `updates.mjs was stopped after ${Math.round(RUN_TIMEOUT_MS / 60_000)} minutes\n`;
      // A stopped run cannot remove its own lock: remove it here, and only when it is that run's.
      try {
        const lock = join(stateDir, "run.lock");
        if (Number.isInteger(r.pid) && JSON.parse(readFileSync(lock, "utf8")).pid === r.pid) unlinkSync(lock);
      } catch {
        // no lock, or another run's
      }
    }
  } catch (e) {
    log = `${e instanceof Error ? e.message : String(e)}\n`;
  }
  let dispatch = null;
  if (exit === 0 && script) {
    try {
      dispatch = maybeAutoDispatch({ home, stateDir, day, scriptPath: script, repoDir: deps.repoDir, spawnTool: deps.spawnTool });
      if (dispatch.action === "failed" || dispatch.action === "blocked" || dispatch.action === "waiting") {
        log += `auto-dispatch ${dispatch.action}: ${dispatch.reason}\n`;
      }
    } catch (e) {
      log += `auto-dispatch error: ${e instanceof Error ? e.message : String(e)}\n`;
    }
  }
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "daily.log"), log.slice(0, LOG_LIMIT));
    const rec = { day, started: now.toISOString(), finished: new Date().toISOString(), exit };
    if (dispatch && dispatch.action !== "none") rec.dispatch = dispatch;
    writeFileSync(join(stateDir, "daily.json"), `${JSON.stringify(rec)}\n`);
  } catch {
    // the exit code still says how the run ended
  }
  return exit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await daily();
