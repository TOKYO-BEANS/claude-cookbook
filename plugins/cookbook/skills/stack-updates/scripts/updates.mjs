#!/usr/bin/env node
// The daily update check: `node updates.mjs <command> [options]`.
//
//   run [--out <dir>] [--no-read]    inventory, compare, connect, read and report
//   inventory | compare | connect | read | report [--out <dir>]
//                                    one stage on one run folder
//   record <part key> <commit>       after an update: the commit now installed
//   verify <part key> [--owner-yes <version>]
//                                    after an install: was this version marked routine (or
//                                    did the owner agree to exactly it: --owner-yes), is
//                                    the part at exactly that release, and does its service
//                                    answer; the outcome is kept for the next report
//                                    (applied.json)
//   page <n> [<date>]                page n of report.md of today's run, or of the run of
//                                    <date> (see below); it marks that report seen
//
// Options: --home <dir> (the profile to read, for tests), --state <dir> (state and
// runs somewhere other than ~/.local/share/stack-updates, for a trial run that must
// not create the real baseline), --out <dir> (the run folder, default
// <state>/runs/<today>), --today YYYY-MM-DD (only with --state, never earlier than
// the last run; default: this PC's local date), --no-read (no release notes are
// fetched or read), --unattended (with run: nobody reads what it prints, so the report
// stays unseen until a session prints it; the daily timer's launcher, daily.mjs,
// passes it).
//
// The run folder holds inventory.json, latest.json, result.json, next-state.json
// (the state this run keeps once it has reported), report.md and
// texts/<part key with / as ->.txt. result.json lists the stages that ran. The state
// is loaded at the start and saved only by `report`, after result.json and report.md
// are written and the report is paged, and only for today's folder once compare and connect ran; it is merged
// with the state on disk at that moment (a later run is never overwritten, a commit
// recorded meanwhile is kept). A run that fails before that saves nothing, so the
// next run reports again. Run folders older than 30 days are removed at the start of
// `run`. `run` and every stage hold run.lock in the state folder: one run at a time.
// The paid connection check runs at most once per real local day (paid-check.json).
//
// On a quiet day it prints exactly one line; otherwise the path of report.md and its
// text, or, when that is longer than PAGE_BYTES, page 1 headed "Page 1 of N: <path>";
// `page 2` to `page N` print the rest. Exit code 0, or 1 when the script itself
// failed, 2 for a usage error.
//
// Safety: nothing is installed, updated or committed. Release text is written to
// texts/ and passed to one thing only, readChange's request with no tools; every
// outside string in the report goes through report.mjs's `inert`. No credential is
// read, stored or printed: tools that need a key run through their shims.
// Every stage that touches the disk, the network or a process gets `{ home, fetcher,
// gh, run }` from `main`, so tests pass a fixture profile and fakes.
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTES, decide, decideAll, warnsOf } from "./lib/apply.mjs";
import { READ_LIMIT, compare, compareVersions, isQuiet, isRisky, loadState, saveState } from "./lib/compare.mjs";
import { checkSkillServers, dueDates, parallelAnswered, runChecks } from "./lib/connect.mjs";
import { RESPONSE_LIMIT, readLatest, releaseNotes } from "./lib/feeds.mjs";
import { defaultRun, findUnlisted, projectRepository, readInstalled } from "./lib/inventory.mjs";
import { ANSWER_KEYS, READ_CACHE_VERSION, buildRequest, readChange, validateAnswers } from "./lib/read.mjs";
import { quietLine, renderReport } from "./lib/report.mjs";
import { markSeen, readSeen } from "./lib/notice.mjs";
import { CONNECTION_CHECKS, DEFAULT_MACHINE, MACHINES, SELF_UPDATING_TOOLS } from "./lib/tables.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// The catalog and the Cookbook's recipe pages of the plugin version this script belongs to.
export const CATALOG_PATH = join(HERE, "..", "..", "..", "catalog.json");
export const COOKBOOK_RECIPES_DIR = join(HERE, "..", "..", "cookbook", "recipes");
export const KEEP_DAYS = 30; // run folders older than this are removed
export const LOCK_FILE = "run.lock";
export const LOCK_MAX_AGE_MS = 3 * 60 * 60_000; // an older lock was left by a run that died; no run lasts this long
export const PAID_MARKER = "paid-check.json";
const FEED_WORKERS = 6; // feeds read at the same time
const GH_TIMEOUT_MS = 30_000;
const ERROR_LIMIT = 200;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const NPM_NAME = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^\d+(?:\.\d+)+$/;
const DAY_MS = 86_400_000;
const STAGES = ["inventory", "compare", "connect", "read", "report"];
const USAGE = "usage: updates.mjs run [--out <dir>] [--no-read] | inventory|compare|connect|read|report [--out <dir>] | record <part key> <commit> | verify <part key> [--owner-yes <version>] | page <n> [<date>]; options --unattended (with run: nobody reads the output), --home <dir>, --state <dir>, --today YYYY-MM-DD (with --state)";

class UsageError extends Error {}
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const cmpText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
const own = (o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined);

// ---- dates ---------------------------------------------------------------------

const isDay = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** This PC's local date as YYYY-MM-DD. */
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---- one run at a time -------------------------------------------------------------

// Milliseconds since a lock's start time (its file time when that cannot be read). A
// start in the future, or a lock that is already gone, counts as old.
function lockAge(path) {
  let started = Number.NaN;
  try {
    started = Date.parse(JSON.parse(readFileSync(path, "utf8")).started);
  } catch {
    // not readable yet or not JSON: the file time decides
  }
  if (!Number.isFinite(started)) {
    try {
      started = statSync(path).mtimeMs;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }
  const age = Date.now() - started;
  return age < 0 ? Number.POSITIVE_INFINITY : age;
}

/**
 * Takes `<stateDir>/run.lock`, created exclusively and holding this process's pid
 * and start time. A lock younger than three hours means another run is going: this
 * one stops. An older lock is replaced. Returns the function that removes the lock
 * again, and only while it is still this run's.
 */
export function takeLock(stateDir) {
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, LOCK_FILE);
  const token = JSON.stringify({ pid: process.pid, started: new Date().toISOString(), id: randomBytes(8).toString("hex") });
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd;
    try {
      fd = openSync(path, "wx");
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      if (lockAge(path) < LOCK_MAX_AGE_MS) break;
      try {
        unlinkSync(path);
      } catch {
        // already removed by its owner or another run
      }
      continue;
    }
    try {
      writeSync(fd, token);
    } finally {
      closeSync(fd);
    }
    return () => {
      try {
        if (readFileSync(path, "utf8") === token) unlinkSync(path);
      } catch {
        // already gone
      }
    };
  }
  throw new Error(`another run is in progress (${LOCK_FILE} in ${stateDir})`);
}

// ---- run folders -----------------------------------------------------------------

// Removes a folder the script built under runs/. A link (a symbolic link or a
// junction) is removed itself and never followed; nothing deeper than 4 levels.
function removeTree(path, depth) {
  const st = lstatSync(path);
  if (st.isDirectory() && !st.isSymbolicLink()) {
    if (depth > 4) throw new Error("the folder is deeper than a run folder");
    for (const name of readdirSync(path)) removeTree(join(path, name), depth + 1);
    rmdirSync(path);
  } else {
    unlinkSync(path);
  }
}

/** Removes `<stateDir>/runs/<date>` folders older than 30 days; returns the dates removed. A runs folder that is a link is left alone. */
export function pruneRuns(stateDir, today) {
  const runs = join(stateDir, "runs");
  let st;
  try {
    st = lstatSync(runs);
  } catch {
    return [];
  }
  if (!st.isDirectory() || st.isSymbolicLink()) return [];
  const removed = [];
  for (const name of readdirSync(runs)) {
    if (!isDay(name) || daysBetween(name, today) <= KEEP_DAYS) continue;
    try {
      removeTree(join(runs, name), 0);
      removed.push(name);
    } catch {
      // left for the next run; a folder that cannot be removed never fails the check
    }
  }
  return removed;
}

const runFile = (ctx, name) => join(ctx.out, name);
function writeJson(ctx, name, value) {
  mkdirSync(ctx.out, { recursive: true });
  writeFileSync(runFile(ctx, name), `${JSON.stringify(value, null, 2)}\n`);
  return runFile(ctx, name);
}
function readJson(ctx, name) {
  let text;
  try {
    text = readFileSync(runFile(ctx, name), "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") throw new Error(`${name} is missing in ${ctx.out}: run the stage before this one first`);
    throw e;
  }
  return JSON.parse(text);
}
// result.json of today's run; a folder from another day is refused.
function readResult(ctx) {
  const result = readJson(ctx, "result.json");
  if (!isObject(result) || result.date !== ctx.today) {
    throw new Error(`result.json in ${ctx.out} is for ${String(result?.date).slice(0, 20)}, not ${ctx.today}: run the stages for ${ctx.today} first; nothing was saved`);
  }
  return result;
}
// Records that a stage finished (once, at the end).
const addStage = (result, name) => {
  result.stages = [...(Array.isArray(result.stages) ? result.stages : []).filter((s) => s !== name), name];
};

// ---- the catalog -------------------------------------------------------------------

// The machine this check runs on: ~/.local/share/stack-updates/machine.json
// ({ "machine": "spine" }), or the laptop when there is no file. A file that does not
// parse or names no known machine stops the run, so a typo never checks the wrong tools.
export function readMachine(home) {
  const file = join(home, ".local", "share", "stack-updates", "machine.json");
  if (!existsSync(file)) return DEFAULT_MACHINE;
  let name;
  try {
    name = JSON.parse(readFileSync(file, "utf8"))?.machine;
  } catch (e) {
    throw new Error(`${file} does not parse: ${firstLine(e)}`);
  }
  if (!MACHINES.includes(name)) throw new Error(`${file}: "machine" must be one of ${MACHINES.join(", ")}`);
  return name;
}

// The catalog as one machine checks it: a tool or part whose `machines` leaves this
// machine out is dropped, and so is a tool left with none of its parts.
export function forMachine(catalog, machine) {
  const here = (x) => !Array.isArray(x?.machines) || x.machines.includes(machine);
  const tools = [];
  for (const t of Array.isArray(catalog?.tools) ? catalog.tools : []) {
    if (!isObject(t) || !here(t)) continue;
    if (!Array.isArray(t.parts)) { tools.push(t); continue; }
    const parts = t.parts.filter((p) => !isObject(p) || here(p));
    if (parts.length || !t.parts.length) tools.push(parts.length === t.parts.length ? t : { ...t, parts });
  }
  return { ...catalog, tools };
}

function partsOf(catalog) {
  const out = [];
  for (const tool of Array.isArray(catalog?.tools) ? catalog.tools : []) {
    if (!isObject(tool)) continue;
    for (const part of Array.isArray(tool.parts) ? tool.parts : []) if (isObject(part)) out.push({ key: `${tool.id}/${part.name}`, tool, part });
  }
  return out;
}

// How a part is named in the report: the tool's name, plus the part's when the tool has several.
// A tool with several parts reads "<tool> <part>"; a single part named after the package
// it tracks, which is not the tool itself (agent-browser's playwright-core), reads
// "<tool> / <package>"; any other single part reads as the tool.
export const labelOf = ({ tool, part }) => {
  const name = String(tool.name ?? tool.id);
  if (Array.isArray(tool.parts) && tool.parts.length > 1) return `${name} ${part.name}`;
  const pkg = part?.installed?.package;
  return typeof pkg === "string" && pkg === part.name && pkg !== tool.id && pkg !== tool.name ? `${name} / ${pkg}` : name;
};

// ---- pages: what one call prints stays under context-mode's cut ---------------------

// The owner's sessions run the context-mode plugin, whose PostToolUse hook replaces
// any tool output over CTX_REPLACE_TRIGGER_BYTES (8,600 on the owner's machine since
// 26 Nov 2026; context-mode's default 4,096; README "Run, then
// replace" and hook.mjs) with a few chunks and a search pointer. PAGE_BYTES stays
// under the default, so `run` and `page` never print more than PAGE_BYTES: a report that does not fit
// is printed in pages, page 1 by `run` and the others by `page <n>`.
export const PAGE_BYTES = 3_500;
export const MAX_PAGES = 99;
const utf8Bytes = (s) => Buffer.byteLength(s, "utf8");

// One line in pieces of at most `limit` UTF-8 bytes, cut between characters.
function cutLine(line, limit) {
  if (utf8Bytes(line) <= limit) return [line];
  const pieces = [];
  let piece = "";
  for (const ch of line) {
    if (piece && utf8Bytes(piece) + utf8Bytes(ch) > limit) {
      pieces.push(piece);
      piece = "";
    }
    piece += ch;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/**
 * What `run` and `page` print for a report: `[<file>\n<text>]` when that fits in
 * PAGE_BYTES, as before; otherwise pages cut at line ends, the first headed
 * "Page 1 of N: <file>" and the others "Page k of N", each at most PAGE_BYTES.
 * The page bodies joined in order are the report. With `pageable: false` (a run
 * folder given with --out, which `page` never reads) the first head says so.
 */
export const NOT_PAGEABLE = ' (the other pages are in this file only: "page" reads the state folder\'s run)';
export function reportPages(file, text, { pageable = true } = {}) {
  const whole = `${file}\n${text}`;
  if (utf8Bytes(whole) <= PAGE_BYTES) return [whole];
  const note = pageable ? "" : NOT_PAGEABLE;
  const firstHead = utf8Bytes(`Page ${MAX_PAGES} of ${MAX_PAGES}: ${file}${note}\n`);
  const head = utf8Bytes(`Page ${MAX_PAGES} of ${MAX_PAGES}\n`);
  const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
  const bodies = [];
  let page = [], size = 0;
  for (const raw of lines) {
    for (const line of cutLine(raw, PAGE_BYTES - firstHead - 1)) {
      const add = utf8Bytes(line) + 1; // the line and its line end
      if (page.length && size + add > PAGE_BYTES - (bodies.length === 0 ? firstHead : head)) {
        bodies.push(page);
        page = [];
        size = 0;
      }
      page.push(line);
      size += add;
    }
  }
  if (page.length) bodies.push(page);
  if (bodies.length > MAX_PAGES) throw new Error(`the report needs more than ${MAX_PAGES} pages`);
  return bodies.map((b, i) => `${i === 0 ? `Page 1 of ${bodies.length}: ${file}${note}` : `Page ${i + 1} of ${bodies.length}`}\n${b.join("\n")}\n`);
}

// `page <n> [<date>]`: page n of report.md of today's run, or of the run of <date>, in
// the state folder. It reads that one file, never texts/ and never a folder named on
// the command line. Printing a page marks that day's report seen (lib/notice.mjs).
function pageOf(ctx, n, day = ctx.today) {
  const file = join(ctx.stateDir, "runs", day, "report.md");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") throw new Error(`no report.md for ${day} in the state folder: run the check first`);
    throw e;
  }
  const pages = reportPages(file, text);
  if (n > pages.length) throw new UsageError(`the report for ${day} has ${pages.length} page${pages.length === 1 ? "" : "s"}`);
  markSeen(ctx.stateDir, day);
  markTold(ctx, day);
  return pages[n - 1];
}

/**
 * The Cookbook recipe titled `heading`, from `pages` (`[{ name: "sandboxes.md", text }]`, the
 * files of the Cookbook skill's `recipes/` folder): the one page whose first line is
 * `# <heading>`. "" when there is none. Only that page goes into the read request: it says
 * how the stack uses the tool. A recipe's further pages (`sandboxes-setup.md` for `sandboxes.md`)
 * hold this PC's paths, key names and evidence, which the request does not need.
 */
export function recipeText(pages, heading) {
  if (!Array.isArray(pages) || typeof heading !== "string" || !heading.trim()) return "";
  const usable = pages.filter((p) => isObject(p) && typeof p.name === "string" && typeof p.text === "string");
  const title = (text) => /^#\s+(.*?)\s*$/.exec(text.split(/\r?\n/, 1)[0])?.[1];
  return usable.find((p) => title(p.text) === heading.trim())?.text.trim() ?? "";
}

// The page of release `to` for a change already installed: the feed's newest source
// when it names `to`, otherwise the version's own page, or "" when there is none.
function linkFor(feed, change) {
  const source = typeof change.source === "string" ? change.source : "";
  const tail = source.split("/").pop();
  if (source && [change.to, `v${change.to}`, change.toRef].some((v) => typeof v === "string" && v === tail)) return source;
  const to = String(change.to ?? "");
  switch (feed?.kind) {
    case "npm": return NPM_NAME.test(String(feed.package)) && VERSION.test(to) ? `https://www.npmjs.com/package/${feed.package}/v/${to}` : "";
    case "nodeDist": return VERSION.test(to) ? `https://nodejs.org/en/blog/release/v${to}` : "";
    case "github": return REPO.test(String(feed.repository)) ? `https://github.com/${feed.repository}/releases` : "";
    case "gitForWindows": return "https://github.com/git-for-windows/git/releases";
    case "marketplace":
    case "commit": {
      const repo = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/commit\/[0-9a-f]{40}$/.exec(source)?.[1];
      return repo && COMMIT.test(String(change.toRef)) ? `https://github.com/${repo}/commit/${change.toRef}` : "";
    }
    default: return source; // a changelog page or the models page: the same page
  }
}

// ---- state -------------------------------------------------------------------------

function loadStateInfo(ctx) {
  const existed = existsSync(join(ctx.stateDir, "state.json"));
  const { state, fresh } = loadState(ctx.home, { folder: ctx.stateDir });
  return { state, fresh, existed };
}

// The state on disk now. Refuses when it already holds a run later than `next`;
// null when there is no readable state.
function storedNow(ctx, next) {
  const { state, fresh } = loadStateInfo(ctx);
  if (fresh) return null;
  if (state.lastRun !== null && state.lastRun > next.lastRun) {
    throw new Error(`state.json already holds a later run (${state.lastRun}); this run is for ${next.lastRun}: nothing was saved`);
  }
  return state;
}

// ---- the paid check: at most once per real local day --------------------------------

// paid-check.json in the state folder: `{ on: <real local date>, results: { <tool id>:
// { service, outcome: "working" } | { service, outcome: "broken", error } } }`. It is
// written right after each paid call and keyed by the PC's real date, never --today.
// A trial folder (--state) with no marker of its own for the day reuses the real
// state folder's, read only, so a trial after the day's real run pays nothing.
const markerPath = (ctx) => join(ctx.stateDir, PAID_MARKER);
const realMarkerPath = (ctx) => join(ctx.home, ".local", "share", "stack-updates", PAID_MARKER);
function markerResults(path, day) {
  let m;
  try {
    m = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  return isObject(m) && m.on === day && isObject(m.results) ? m.results : null;
}
function readPaidMarker(ctx) {
  return markerResults(markerPath(ctx), ctx.realDay) ?? markerResults(realMarkerPath(ctx), ctx.realDay);
}
function writePaidMarker(ctx, results) {
  mkdirSync(ctx.stateDir, { recursive: true });
  writeFileSync(markerPath(ctx), `${JSON.stringify({ on: ctx.realDay, results }, null, 2)}\n`);
}
// A stored outcome as `{ error: string | null }`, or null when none is stored.
function storedOutcome(entry) {
  if (!isObject(entry)) return null;
  if (entry.outcome === "working") return { error: null };
  if (entry.outcome === "broken") return { error: (typeof entry.error === "string" && entry.error ? entry.error : "no error text").slice(0, ERROR_LIMIT) };
  return null;
}

// A paid check's outcome folded into the free results for its service: an error is
// broken (added to a server error, if any); a pass counts as working unless a server
// failed; with no stored outcome the service is unchecked (unless a server failed).
function mergePaid(checks, name, outcome) {
  const drop = (listName) => { checks[listName] = checks[listName].filter((n) => n !== name); };
  const isBroken = checks.broken.some((x) => x.service === name);
  if (outcome === null) {
    if (isBroken) return;
    drop("working");
    if (!checks.unchecked.includes(name)) checks.unchecked.push(name);
  } else if (typeof outcome.error === "string") {
    const b = checks.broken.find((x) => x.service === name);
    if (b) b.error = `${outcome.error}; ${b.error}`.slice(0, ERROR_LIMIT);
    else checks.broken.push({ service: name, error: outcome.error.slice(0, ERROR_LIMIT) });
    drop("working");
    drop("unchecked");
  } else if (!isBroken) {
    if (!checks.working.includes(name)) checks.working.push(name);
    drop("unchecked");
  }
}

// ---- stages ------------------------------------------------------------------------

async function pool(items, workers, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, worker));
}

async function stageInventory(ctx) {
  const installed = {};
  for (const e of ctx.entries) installed[e.key] = await readInstalled(e.part.installed, e.key, { home: ctx.home, run: ctx.run, gh: ctx.gh });
  const unlisted = await findUnlisted(ctx.fullCatalog ?? ctx.catalog, { home: ctx.home, run: ctx.run });
  const inventory = { date: ctx.today, installed, unlisted };
  return { inventory, file: writeJson(ctx, "inventory.json", inventory) };
}

async function stageCompare(ctx, loaded = loadStateInfo(ctx)) {
  const inventory = readJson(ctx, "inventory.json");
  if (!isObject(inventory) || inventory.date !== ctx.today) {
    throw new Error(`inventory.json in ${ctx.out} is for ${String(inventory?.date).slice(0, 20)}, not ${ctx.today}: run inventory first`);
  }
  const latest = {};
  await pool(ctx.entries, FEED_WORKERS, async (e) => {
    latest[e.key] = await readLatest(e.part.feed, { fetcher: ctx.fetcher, gh: ctx.gh });
  });
  writeJson(ctx, "latest.json", { date: ctx.today, latest });
  const { result, state } = compare({
    catalog: ctx.catalog, installed: inventory.installed, latest, unlisted: inventory.unlisted, state: loaded.state, today: ctx.today,
  });
  // What the report needs and the catalog alone knows.
  // Installs verified since the last report: told once, in this report.
  result.applied = readApplied(ctx).filter((a) => a.reported !== true)
    .map((a) => ({ key: a.key, from: a.from ?? null, to: a.to ?? null, ok: a.ok === true, day: a.day ?? null, why: a.why ?? null, basis: a.basis ?? null, id: typeof a.id === "string" ? a.id : null }));
  const keys = new Set([...result.changes, ...result.stillBehind, ...result.couldNotCheck, ...result.missing, ...result.applied].map((x) => x.key));
  result.names = Object.fromEntries(ctx.entries.filter((e) => keys.has(e.key)).map((e) => [e.key, labelOf(e)]));
  for (const c of result.changes) {
    const e = ctx.byKey.get(c.key);
    c.name = e ? labelOf(e) : c.key;
    c.watching = e?.tool.lifecycle === "watching";
    if (e?.part.installed?.kind === "project") c.repository = await projectRepository(e.part.installed, ctx.home);
    if (c.kind === "installed-changed") c.source = linkFor(e?.part.feed, c);
  }
  result.stateReset = loaded.fresh && loaded.existed;
  result.unreadableSources = Array.isArray(inventory.unlisted?.unreadable) ? inventory.unlisted.unreadable : [];
  result.working = [];
  result.paidChecks = [];
  result.reads = null;
  result.stages = ["inventory", "compare"];
  writeJson(ctx, "next-state.json", state);
  return { file: writeJson(ctx, "result.json", result) };
}

async function stageConnect(ctx) {
  const result = readResult(ctx);
  const deps = { run: ctx.run, home: ctx.home, now: ctx.now };
  const free = Object.fromEntries(Object.entries(CONNECTION_CHECKS).filter(([, c]) => !c.paid));
  const checks = await runChecks(ctx.catalog, { ...deps, checks: free });
  // The paid check: at most once per real local day; later runs that day reuse its outcome.
  const marker = readPaidMarker(ctx);
  const ran = {}, paidNames = [], stampedNames = [];
  const tools = (Array.isArray(ctx.catalog?.tools) ? ctx.catalog.tools : []).filter((t) => isObject(t) && (t.lifecycle === "active" || t.lifecycle === "trial"));
  for (const [id, entry] of Object.entries(CONNECTION_CHECKS).filter(([, c]) => c.paid)) {
    const tool = tools.find((t) => t.id === id);
    if (!tool) continue;
    let outcome;
    if (marker) {
      outcome = storedOutcome(own(marker, id));
    } else if (id === "parallel" && await parallelAnswered(ctx.home, ctx.now)) {
      // Recent (<24h) real authenticated Parallel CLI success skips today's paid probe.
      outcome = { error: null };
      stampedNames.push(tool.name);
    } else {
      // The tool alone, with no parts, so only its table entry runs.
      const one = await runChecks({ tools: [{ id, name: tool.name, lifecycle: tool.lifecycle, parts: [] }] }, { ...deps, checks: { [id]: entry } });
      const error = one.broken[0]?.error ?? null;
      ran[id] = error === null ? { service: tool.name, outcome: "working" } : { service: tool.name, outcome: "broken", error };
      writePaidMarker(ctx, ran); // right after the paid call, before anything else can fail
      outcome = { error };
      paidNames.push(tool.name);
    }
    mergePaid(checks, tool.name, outcome);
  }
  result.broken = checks.broken;
  result.unchecked = checks.unchecked;
  result.working = checks.working;
  result.dates = dueDates(ctx.catalog, ctx.today);
  result.machine = ctx.machine ?? DEFAULT_MACHINE;
  const skills = await checkSkillServers(deps);
  // A server serving skills is news only when its count differs from the one last reported
  // (the saved state's, so a second connect in one folder reports the same). A server that
  // answered 0 is forgotten; one that failed keeps its count.
  const reported = loadStateInfo(ctx).state.mcpSkills;
  result.mcpSkills = skills.serving.filter((s) => own(reported, s.service) !== s.skills);
  const next = readJson(ctx, "next-state.json");
  if (isObject(next)) {
    const kept = { ...reported };
    for (const s of skills.serving) kept[s.service] = s.skills;
    for (const service of skills.none) delete kept[service];
    next.mcpSkills = kept;
    writeJson(ctx, "next-state.json", next);
  }
  // Replaced, not added to, so running the connect stage again does not repeat a line.
  const sources = (Array.isArray(result.unreadableSources) ? result.unreadableSources : []).filter((x) => !/^[^:]* MCP skills: /.test(String(x)));
  result.unreadableSources = [...sources, ...skills.failed];
  result.paidChecks = paidNames;
  if (stampedNames.length) result.stampedChecks = stampedNames;
  else delete result.stampedChecks;
  result.quiet = isQuiet(result);
  addStage(result, "connect");
  return { file: writeJson(ctx, "result.json", result) };
}

const textFileName = (key) => `${String(key).replaceAll("/", "-").replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\./, "_")}.txt`;

function recipePages(ctx) {
  if (ctx.recipePages === undefined) {
    try {
      ctx.recipePages = readdirSync(COOKBOOK_RECIPES_DIR).filter((f) => f.endsWith(".md")).sort()
        .map((name) => ({ name, text: readFileSync(join(COOKBOOK_RECIPES_DIR, name), "utf8") }));
    } catch {
      ctx.recipePages = []; // the request then says the Cookbook has no recipe
    }
  }
  return ctx.recipePages;
}

// owner/name, or exactly https://github.com/<owner>/<name> with an optional trailing
// slash or ".git": that repository's owner/name; anything else null.
const GITHUB_ADDRESS = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git|\/)?$/;
function repositoryName(value) {
  if (typeof value !== "string") return null;
  const address = GITHUB_ADDRESS.exec(value)?.[1];
  const name = REPO.test(value) ? value : address && !address.endsWith(".git") ? address : null; // not ".git/"
  return name && REPO.test(name) && !name.split("/").some((s) => /^\.+$/.test(s)) ? name : null;
}

/**
 * The GitHub repository whose releases hold a part's notes when its feed has none:
 * the part's own `notes` source when it names one, otherwise the tool's
 * `repository` (owner/name or its github.com address). null when there is none.
 */
export function notesRepository(tool, part) {
  if (isObject(part) && Object.hasOwn(part, "notes")) return part.notes?.kind === "github" ? repositoryName(part.notes.repository) : null;
  return repositoryName(tool?.repository);
}

// A change's release notes: from its feed, else (when the feed gave none) from the
// repository `notesRepository` names. `{ text }`, or `{ text: "", error }` when a
// source that was tried failed and no text was found.
async function notesFor(ctx, c) {
  const e = ctx.byKey.get(c.key);
  const deps = { fetcher: ctx.fetcher, gh: ctx.gh };
  const notes = await releaseNotes(e?.part.feed, c.fromRef ?? c.from, c.toRef ?? c.to, deps);
  if (notes.text.trim()) return notes;
  const repo = e ? notesRepository(e.tool, e.part) : null;
  if (!repo || (e.part.feed?.kind === "github" && e.part.feed.repository === repo)) return notes;
  // Releases are bounded by version numbers. Between two commits (a plugin installed by
  // commit, a skill copy) they bound nothing: every release on the page would be read as
  // this update's notes. So a commit-shaped change has its feed's text or none.
  if (COMMIT.test(String(c.from)) || COMMIT.test(String(c.to))) return notes;
  const fallback = await releaseNotes({ kind: "github", repository: repo }, c.from, c.to, deps);
  if (fallback.text.trim()) return fallback;
  const error = notes.error ?? fallback.error;
  return error ? { text: "", error } : { text: "" };
}

async function stageRead(ctx) {
  const result = readResult(ctx);
  const changes = Array.isArray(result.changes) ? result.changes : [];
  if (ctx.noRead) {
    for (const c of changes) if (!isObject(c.answers)) c.notRead = "read skipped";
    await decideUpdates(ctx, result);
    addStage(result, "read");
    return { file: writeJson(ctx, "result.json", result) };
  }
  // Fetch the notes of every change not yet answered first: they decide the order (risky first).
  const texts = new Map();
  const checkedNow = new Map(); // "<part key>|<to>" -> the word check of notes fetched in this run
  for (const c of changes) {
    if (isObject(c.answers)) continue; // read before (the stage run again): kept as it is
    const notes = await notesFor(ctx, c);
    checkedNow.set(`${c.key}|${c.to}`, verdictOf(c.from, c.to, notes));
    c.textFile = null;
    c.notesError = null;
    if (notes.text.trim()) {
      const file = `texts/${textFileName(c.key)}`;
      mkdirSync(join(ctx.out, "texts"), { recursive: true });
      writeFileSync(join(ctx.out, file), notes.text);
      c.textFile = file;
      texts.set(c, notes.text);
    } else if (notes.error) {
      c.notesError = String(notes.error).slice(0, 180);
    }
    c.risky = isRisky(c.from, c.to, notes.text);
  }
  const nameOf = (c) => String(ctx.toolById.get(c.tool)?.name ?? c.tool).toLowerCase();
  changes.sort((a, b) => Number(b.risky) - Number(a.risky) || cmpText(nameOf(a), nameOf(b)) || cmpText(String(a.part), String(b.part)));
  // Persistent content-addressed Opus read cache: re-runs or retries on identical release notes
  // reuse cached answers at 0 Claude Opus High quota.
  const readCacheFile = join(ctx.stateDir, "read-cache.json");
  let readCache = {};
  try {
    const raw = JSON.parse(readFileSync(readCacheFile, "utf8"));
    if (isObject(raw)) readCache = raw;
  } catch {
    readCache = {};
  }
  let cacheDirty = false;
  const sha = (s) => createHash("sha256").update(String(s ?? ""), "utf8").digest("hex");

  // Reads made in this run folder so far: a second read stage adds to them.
  const prev = isObject(result.reads) ? result.reads : {};
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const reads = {
    count: n(prev.count),
    failed: n(prev.failed),
    input: n(prev.input),
    output: n(prev.output),
    missingUsage: n(prev.missingUsage),
    ...(n(prev.gemini) > 0 ? { gemini: n(prev.gemini) } : {}),
  };
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    if (isObject(c.answers)) continue;
    if (!texts.has(c)) {
      c.answers = null;
      c.notRead = c.notesError ? `release notes could not be fetched (${c.notesError})` : "no release notes found";
      continue;
    }
    const tool = ctx.toolById.get(c.tool) ?? { id: c.tool };
    const recipe = typeof tool.recipe === "string" ? recipeText(recipePages(ctx), tool.recipe) : "";
    const noteText = texts.get(c);
    // Hash the exact prompt stdin + READ_CACHE_VERSION so any change to kind, part, tool metadata,
    // recipe, notes, model, effort, or system prompt invalidates the cache entry cleanly.
    const req = buildRequest(c, tool, recipe, noteText);
    const cacheKey = sha(`${READ_CACHE_VERSION}\n${req.stdin}`).slice(0, 32);
    const hit = own(readCache, cacheKey);
    const cleanCached = isObject(hit) && hit.v === READ_CACHE_VERSION ? validateAnswers(hit.answers) : null;
    if (cleanCached) {
      hit.at = Date.now();
      cacheDirty = true;
      const out = { ...c, answers: cleanCached, notRead: null, readCached: true };
      delete out.readUsage;
      changes[i] = out;
      continue;
    }
    if (reads.count + reads.failed >= READ_LIMIT) {
      c.answers = null;
      c.notRead = "cap";
      continue;
    }
    const done = await readChange(c, tool, recipe, noteText, { run: ctx.run, home: ctx.home, failover: ctx.failover !== false });
    if (isObject(done.answers)) {
      reads.count += 1;
      if (done.readProvider === "gemini") reads.gemini = n(reads.gemini) + 1;
      if (isObject(done.readUsage)) {
        reads.input += n(done.readUsage.input);
        reads.output += n(done.readUsage.output);
      } else reads.missingUsage += 1;
      readCache[cacheKey] = { v: READ_CACHE_VERSION, at: Date.now(), answers: done.answers };
      cacheDirty = true;
    } else reads.failed += 1;
    changes[i] = done;
  }
  if (cacheDirty) {
    try {
      const entries = Object.entries(readCache)
        .filter(([, v]) => isObject(v) && v.v === READ_CACHE_VERSION && isObject(v.answers))
        .sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))
        .slice(0, 200);
      mkdirSync(ctx.stateDir, { recursive: true });
      const tmp = `${readCacheFile}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(Object.fromEntries(entries))}\n`, { mode: 0o600 });
      renameSync(tmp, readCacheFile);
    } catch {
      // cache persistence is best-effort
    }
  }
  result.changes = changes;
  result.reads = reads;
  await decideUpdates(ctx, result, checkedNow);
  addStage(result, "read");
  return { file: writeJson(ctx, "result.json", result) };
}

// ---- routine updates: which behind parts a session may install without asking ----------

const SELF_UPDATING = new Set(SELF_UPDATING_TOOLS);
const factsOf = (ctx, key) => {
  const e = ctx.byKey.get(key);
  if (!e) return null;
  const inst = isObject(e.part.installed) ? e.part.installed : {};
  // A plugin of the local marketplace is ported by hand from its upstream.
  const localPort = inst.kind === "plugin" && typeof inst.id === "string" && inst.id.endsWith("@claude-local");
  return { kind: inst.kind, lifecycle: e.tool.lifecycle, selfUpdating: SELF_UPDATING.has(e.tool.id), localPort };
};

/**
 * Sets `result.apply` (`{ routine, waiting, ask }`, lib/apply.mjs) for every behind part.
 * The word check of a part's release notes comes from today's read, else from the
 * state (`notes`, kept per newest version in next-state.json), else the notes are
 * fetched here for that check alone: the text is tested and dropped, never stored,
 * printed or given to a model. With --no-read nothing is fetched.
 */
async function decideUpdates(ctx, result, checkedNow = new Map()) {
  const next = readJson(ctx, "next-state.json");
  const parts = isObject(next?.parts) ? next.parts : {};
  const behind = Array.isArray(result.behind) ? result.behind.filter(isObject) : [];
  const verdicts = new Map();
  for (const b of behind) {
    const facts = factsOf(ctx, b.key);
    if (!facts) continue;
    const ps = isObject(own(parts, b.key)) ? parts[b.key] : null;
    // A stored check counts only for exactly this newest version.
    const stored = typeof ps?.notes === "string" && ps.notes.startsWith(`${b.latest} `) ? ps.notes.slice(String(b.latest).length + 1) : null;
    let notes = NOTES.includes(stored) ? stored : null;
    // Notes this run really fetched for this very release (the read stage's map).
    const now = checkedNow.get(`${b.key}|${b.latest}`);
    let fresh = NOTES.includes(now);
    if (fresh) notes = now;
    const fetchNow = async () => {
      fresh = true;
      return verdictOf(b.installed, b.latest, await notesFor(ctx, { key: b.key, from: b.installed, to: b.latest }));
    };
    // Fetch only when the notes can still decide: everything else already needs a yes.
    if (notes === null && !ctx.noRead && ["routine", "waiting"].includes(decide(b, { ...facts, notes: "clean", today: ctx.today }).decision)) {
      notes = await fetchNow();
    }
    // A stored check may be days old: notes are often published or edited after a release
    // first appears. The run that would make the part routine reads them again, and
    // without a check made in this run nothing is routine.
    if (!fresh && decide(b, { ...facts, notes, today: ctx.today }).decision === "routine") {
      notes = ctx.noRead ? null : await fetchNow();
      if (notes === null && ps) ps.notes = null;
    }
    if (notes !== null && ps) ps.notes = `${b.latest} ${notes}`;
    verdicts.set(b.key, notes);
  }
  // Installs already attempted today count against today's limit.
  const used = readApplied(ctx).filter((a) => a.day === ctx.today).length;
  result.apply = decideAll(behind, (key) => {
    const facts = factsOf(ctx, key);
    return facts ? { ...facts, notes: verdicts.get(key) ?? null } : null;
  }, ctx.today, { used });
  const keys = [...result.apply.routine, ...result.apply.waiting, ...result.apply.ask].map((x) => x.key);
  result.names = { ...(isObject(result.names) ? result.names : {}), ...Object.fromEntries(keys.map((k) => [k, labelOf(ctx.byKey.get(k))])) };
  if (isObject(next)) writeJson(ctx, "next-state.json", next);
}

/**
 * The word check of one release's notes, from what `notesFor` returned: "risky",
 * "clean", "none", "partial", or null when the notes could not be fetched (the check
 * is then made again on the next run). The text is tested here and goes nowhere else.
 * Notes that were cut, or that may not reach back to the installed version, are never
 * "clean"; commit subject lines are not release notes and count as "none".
 */
export function verdictOf(from, to, notes) {
  if (!isObject(notes)) return null;
  const text = typeof notes.text === "string" ? notes.text : "";
  if (!text.trim()) return notes.error ? null : "none";
  // Real notes get the wide word list. Commit subject lines get only the report's own
  // three words: "Remove an unused import" is how commits are written, not a warning.
  if (isRisky(from, to, text) || (notes.subjects !== true && warnsOf(text))) return "risky";
  if (notes.whole !== true) return "partial";
  // Between two commits only commit subjects are bounded by the two ends. Any other text
  // cannot be known to be this update's notes, so it is never "clean".
  if (notes.subjects !== true && (COMMIT.test(String(from)) || COMMIT.test(String(to)))) return "partial";
  return notes.subjects === true ? "none" : "clean";
}

// applied.json in the state folder: what `verify` found after each install, newest last.
const APPLIED_FILE = "applied.json";
function readApplied(ctx) {
  try {
    const a = JSON.parse(readFileSync(join(ctx.stateDir, APPLIED_FILE), "utf8"));
    return isObject(a) && Array.isArray(a.entries) ? a.entries.filter((x) => isObject(x) && typeof x.key === "string") : [];
  } catch {
    return [];
  }
}
function writeApplied(ctx, entries) {
  mkdirSync(ctx.stateDir, { recursive: true });
  writeFileSync(join(ctx.stateDir, APPLIED_FILE), `${JSON.stringify({ entries: entries.slice(-100) }, null, 1)}\n`);
}

// True when the newest run, of today or yesterday, marked exactly this version of the
// part routine. An older list is out of date: the check has to run again first.
function routineIn(ctx, lastRun, key, version) {
  if (!isDay(lastRun) || lastRun > ctx.today) return false;
  const age = Math.round((Date.parse(`${ctx.today}T00:00:00Z`) - Date.parse(`${lastRun}T00:00:00Z`)) / 86_400_000);
  if (age > 1) return false;
  let result;
  try {
    result = JSON.parse(readFileSync(join(ctx.stateDir, "runs", lastRun, "result.json"), "utf8"));
  } catch {
    return false;
  }
  const routine = isObject(result) && isObject(result.apply) && Array.isArray(result.apply.routine) ? result.apply.routine : [];
  return routine.some((r) => isObject(r) && r.key === key && r.to === version);
}

// Marks the installs that the report of `day` tells about as told, once that report
// has been shown to somebody. Until then every report repeats them.
function markTold(ctx, day) {
  let result;
  try {
    result = JSON.parse(readFileSync(join(ctx.stateDir, "runs", day, "result.json"), "utf8"));
  } catch {
    return;
  }
  const applied = isObject(result) && Array.isArray(result.applied) ? result.applied.filter(isObject) : [];
  if (!applied.length) return;
  // By each entry's own id: two attempts at one version on one day are two entries, and
  // only the one a report showed is told. (An entry from before ids is matched by its facts.)
  const ids = new Set(applied.map((a) => a.id).filter((v) => typeof v === "string" && v));
  const old = new Set(applied.filter((a) => typeof a.id !== "string" || !a.id).map((a) => `${a.key}|${a.to}|${a.day}`));
  const wasTold = (a) => (typeof a.id === "string" && a.id ? ids.has(a.id) : old.has(`${a.key}|${a.to ?? null}|${a.day ?? null}`));
  try {
    writeApplied(ctx, readApplied(ctx).map((a) => (wasTold(a) ? { ...a, reported: true } : a)));
  } catch {
    // told again in the next report
  }
}

/**
 * `verify <part key> [--owner-yes <version>]`, after an install. It counts an install only when
 * - the part's newest release was marked routine by the newest run (today's or
 *   yesterday's) and no install of it failed before, or --owner-yes names that very
 *   version as the one the owner agreed to;
 * - the script's own read of the disk shows exactly that release, not an older and not
 *   a newer one (a newer one was never judged by the rules);
 * - the tool's free connection check, when it has one, passes.
 * The outcome goes to applied.json for the next report. A failure makes that version
 * need the owner's yes.
 */
async function verify(ctx, key) {
  const e = ctx.byKey.get(key);
  if (!e) throw new UsageError(`no catalog part has the key ${String(key).slice(0, 120)}`);
  const { state, fresh } = loadStateInfo(ctx);
  const ps = fresh ? null : own(state.parts, key);
  if (!isObject(ps) || typeof ps.latest !== "string") throw new Error(`nothing is recorded for ${key}: run the check first`);
  const label = labelOf(e);
  if (ps.behindSince === null) throw new Error(`${label} (${key}) is not recorded as behind: nothing to verify`);
  const want = ps.latest;
  const routine = ps.applyFailed !== want && routineIn(ctx, state.lastRun, key, want);
  if (!routine && !ctx.ownerYes) {
    throw new UsageError(`${label} ${shortVersion(want)} is not a routine update in the newest run: it needs the owner's yes, and then verify with --owner-yes <that version>`);
  }
  // The owner's yes is for one version: a release that appeared since is not covered by it.
  if (ctx.ownerYes && !namesVersion(ctx.ownerYes, want)) {
    throw new UsageError(`--owner-yes names ${String(ctx.ownerYes).slice(0, 40)}, but the newest release of ${label} is ${shortVersion(want)}: the owner's yes was for another version`);
  }
  const basis = ctx.ownerYes ? "owner" : "routine";
  const isCommit = COMMIT.test(want);
  const inst = await readInstalled(e.part.installed, key, { home: ctx.home, run: ctx.run, gh: ctx.gh });
  const text = (v) => (typeof v === "string" && v ? v : null);
  // What the script reads from disk. A commit that only `record` knows (a skill copy, a
  // local port) is the session's word: it is accepted for an update the owner agreed to,
  // never for a routine one.
  const onDisk = inst?.state !== "read" ? null : isCommit ? text(inst.commit) : text(inst.version);
  const recorded = onDisk === null && isCommit && inst?.state === "read" && basis === "owner" ? text(ps.installedCommit) : null;
  const have = onDisk ?? recorded;
  let why = null;
  if (have === null || (isCommit ? have !== want : compareVersions(have, want) !== 0)) why = "version";
  if (why === null) {
    const entry = own(CONNECTION_CHECKS, e.tool.id);
    if (isObject(entry) && entry.paid !== true) {
      const one = await runChecks({ tools: [{ id: e.tool.id, name: e.tool.name, lifecycle: e.tool.lifecycle, parts: [] }] },
        { run: ctx.run, home: ctx.home, now: ctx.now, checks: { [e.tool.id]: entry } });
      if (one.broken.length) why = "check";
    }
  }
  const ok = why === null;
  writeApplied(ctx, [...readApplied(ctx), { id: randomBytes(6).toString("hex"), day: ctx.today, key, from: ps.installed ?? null, to: want, ok, why, basis, reported: false }]);
  state.parts[key] = { ...ps, applyFailed: ok ? null : want, ...(ok ? { behindSince: null, ...(isCommit ? {} : { installed: have }) } : {}) };
  saveState(ctx.home, state, { folder: ctx.stateDir });
  if (!ok) {
    throw new Error(why === "check"
      ? `${label} is at ${shortVersion(want)}, but its connection check failed: recorded as a failed install`
      : `${label} is not at ${shortVersion(want)} (it reads ${have === null ? "no version" : shortVersion(have)}): recorded as a failed install`);
  }
  const how = recorded !== null ? " (the commit as recorded; a copy cannot be read from disk)" : "";
  return { printed: `Installed: ${label} ${ps.installed === null ? "" : `${shortVersion(ps.installed)} -> `}${shortVersion(want)}${how}; recorded for the next report.\n` };
}
// True when what was typed after --owner-yes is this version: the same text (a leading
// "v" aside), or at least 7 characters from the start of a commit id.
const namesVersion = (typed, version) => {
  const t = String(typed).replace(/^v/, ""), v = String(version).replace(/^v/, "");
  return COMMIT.test(v) ? /^[0-9a-f]{7,40}$/.test(t) && v.startsWith(t) : t === v;
};
const shortVersion = (v) => (COMMIT.test(String(v)) ? String(v).slice(0, 7) : String(v).slice(0, 40));

async function stageReport(ctx) {
  const result = readResult(ctx);
  const next = readJson(ctx, "next-state.json");
  const stages = Array.isArray(result.stages) ? result.stages : [];
  const missing = ["compare", "connect"].filter((s) => !stages.includes(s));
  if (missing.length) throw new Error(`the ${missing.join(" and ")} stage has not run in ${ctx.out}: nothing was saved`);
  if (!isObject(next) || next.lastRun !== ctx.today) throw new Error(`next-state.json in ${ctx.out} is not for ${ctx.today}: nothing was saved`);
  storedNow(ctx, next); // refuse before writing anything when a later run already saved
  result.quiet = isQuiet(result); // from the lists, never a stored value
  const text = renderReport(result);
  // What is printed, before anything is written or the state moves: a report that
  // cannot be paged fails here, leaves no report.md and no "report" stage behind (so
  // the session-start note never announces it), and the next run reports it again.
  const pageable = ctx.out === join(ctx.stateDir, "runs", ctx.today);
  const printed = result.quiet ? `${quietLine(result)}\n` : reportPages(runFile(ctx, "report.md"), text, { pageable })[0];
  writeFileSync(runFile(ctx, "report.md"), text);
  addStage(result, "report");
  writeJson(ctx, "result.json", result);
  // Read the state again just before saving: a commit recorded while this run was
  // going differs from the one the run started with (next's) and wins.
  const stored = storedNow(ctx, next);
  if (stored) {
    for (const [key, part] of Object.entries(isObject(next.parts) ? next.parts : {})) {
      const recorded = isObject(own(stored.parts, key)) ? stored.parts[key].installedCommit : null;
      if (recorded !== null && isObject(part) && recorded !== part.installedCommit) part.installedCommit = recorded;
      // A `verify` made meanwhile decides whether this version's install failed.
      const sp = own(stored.parts, key);
      if (isObject(sp) && isObject(part)) part.applyFailed = typeof sp.applyFailed === "string" ? sp.applyFailed : null;
    }
  }
  saveState(ctx.home, next, { folder: ctx.stateDir });
  // Somebody reads what a run prints unless it is --unattended (the daily timer):
  // then the report waits, and the session-start notice announces it.
  if (!result.quiet && !ctx.unattended && pageable) {
    markSeen(ctx.stateDir, ctx.today);
    markTold(ctx, ctx.today);
  }
  return { printed };
}

async function record(ctx, key, commit) {
  const e = ctx.byKey.get(key);
  if (!e) throw new UsageError(`no catalog part has the key ${String(key).slice(0, 120)}`);
  if (!COMMIT.test(String(commit))) throw new UsageError("the commit must be a 40-character commit id");
  const { state, fresh, existed } = loadStateInfo(ctx);
  if (fresh && existed) throw new Error("state.json could not be read: run the check once before recording");
  state.parts[key] = { ...(isObject(state.parts[key]) ? state.parts[key] : {}), installedCommit: commit };
  saveState(ctx.home, state, { folder: ctx.stateDir });
  return { printed: `Recorded ${commit.slice(0, 7)} as the installed commit of ${labelOf(e)} (${key}).\n` };
}

// True when today's run folder in the state folder holds a finished report (the state
// was saved for today) that is not quiet and that nobody has been shown.
function unseenReport(ctx) {
  const folder = join(ctx.stateDir, "runs", ctx.today);
  if (ctx.out !== folder) return false;
  let result;
  try {
    result = JSON.parse(readFileSync(join(folder, "result.json"), "utf8"));
  } catch {
    return false;
  }
  if (!isObject(result) || result.quiet !== false || !existsSync(join(folder, "report.md"))) return false;
  const { state, fresh } = loadState(ctx.home, { folder: ctx.stateDir });
  return !fresh && state.lastRun === ctx.today && !readSeen(ctx.stateDir).includes(ctx.today);
}

// ---- the command line -------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { positional: [], noRead: false, unattended: false, ownerYes: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-read") opts.noRead = true;
    else if (a === "--unattended") opts.unattended = true;
    else if (a === "--owner-yes") {
      const v = argv[++i];
      if (typeof v !== "string" || v === "" || v.startsWith("--")) throw new UsageError("--owner-yes needs the version the owner agreed to");
      opts.ownerYes = v;
    }
    else if (["--out", "--home", "--state", "--today"].includes(a)) {
      const v = argv[++i];
      if (typeof v !== "string" || v === "" || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
      opts[a.slice(2)] = v;
    } else if (a.startsWith("--")) throw new UsageError(`unknown option ${a.slice(0, 40)}`);
    else opts.positional.push(a);
  }
  const [command, ...rest] = opts.positional;
  if (command === undefined) throw new UsageError("no command");
  if (command === "page") {
    if (rest.length < 1 || rest.length > 2 || !/^[1-9][0-9]?$/.test(rest[0])) throw new UsageError(`page needs one page number from 1 to ${MAX_PAGES}, and at most the date of a run`);
    if (rest[1] !== undefined && !isDay(rest[1])) throw new UsageError("page's date must be a YYYY-MM-DD date");
    if (opts.out !== undefined) throw new UsageError("page reads today's run folder in the state folder; it takes no --out");
  } else if (command === "verify") {
    if (rest.length !== 1) throw new UsageError("verify needs one part key");
    if (opts.out !== undefined) throw new UsageError("verify reads the state folder; it takes no --out");
  } else if (command === "record" ? rest.length !== 2 : !(command === "run" || STAGES.includes(command)) || rest.length) {
    throw new UsageError(command === "record" ? "record needs a part key and a commit" : `unknown command ${String(command).slice(0, 40)}`);
  }
  if (opts.unattended && command !== "run") throw new UsageError("--unattended goes with run");
  if (opts.ownerYes && command !== "verify") throw new UsageError("--owner-yes goes with verify");
  if (opts.today !== undefined && !isDay(opts.today)) throw new UsageError("--today must be a YYYY-MM-DD date");
  if (opts.today !== undefined && opts.state === undefined) throw new UsageError("--today needs --state, so a made-up date never touches the real state");
  return { command, rest, opts };
}

/**
 * `main(argv, deps?) -> exit code`. `deps` (all optional, for tests): `home`,
 * `fetcher`, `gh` (`(args) -> { code, stdout, stderr }`), `run` (inventory.mjs's
 * shape), `now` (the real clock: the local date and the paid check's day), `catalog`,
 * `recipePages` (`[{ name, text }]`), `stdout`, `stderr` (write functions).
 */
export async function main(argv, deps = {}) {
  const stdout = deps.stdout ?? ((s) => process.stdout.write(s));
  const stderr = deps.stderr ?? ((s) => process.stderr.write(s));
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    stderr(`updates.mjs: ${firstLine(e)}\n${USAGE}\n`);
    return 2;
  }
  const { command, rest, opts } = parsed;
  try {
    const home = opts.home ? resolve(opts.home) : (deps.home ?? homedir());
    const stateDir = opts.state ? resolve(opts.state) : join(home, ".local", "share", "stack-updates");
    const now = deps.now ?? new Date();
    const realDay = localDate(now);
    const today = opts.today ?? realDay;
    const fullCatalog = deps.catalog ?? JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
    // `page` only prints a saved report: a bad machine.json never keeps the owner from reading one.
    const machine = command === "page" ? DEFAULT_MACHINE : readMachine(home);
    // Every check reads this machine's tools; "not in the Cookbook" still knows them all.
    const catalog = forMachine(fullCatalog, machine);
    const entries = partsOf(catalog);
    const ctx = {
      catalog, fullCatalog, machine, entries, home, stateDir, today, realDay, now, noRead: opts.noRead, unattended: opts.unattended, ownerYes: opts.ownerYes,
      byKey: new Map(entries.map((e) => [e.key, e])),
      toolById: new Map((Array.isArray(catalog?.tools) ? catalog.tools : []).filter(isObject).map((t) => [t.id, t])),
      out: opts.out ? resolve(opts.out) : join(stateDir, "runs", today),
      fetcher: deps.fetcher ?? globalThis.fetch,
      gh: deps.gh ?? ((args) => defaultRun(["gh", ...args], { home, timeoutMs: GH_TIMEOUT_MS, maxBytes: RESPONSE_LIMIT + 1 })),
      run: deps.run ?? defaultRun,
      recipePages: deps.recipePages,
    };
    if (command === "record") {
      stdout((await record(ctx, rest[0], rest[1])).printed);
      return 0;
    }
    if (command === "verify") {
      const free = takeLock(stateDir); // never while a run is reading the same state
      try {
        stdout((await verify(ctx, rest[0])).printed);
      } finally {
        free();
      }
      return 0;
    }
    if (command === "page") {
      stdout(pageOf(ctx, Number(rest[0]), rest[1]));
      return 0;
    }
    if (opts.today !== undefined) {
      const { state, fresh } = loadState(home, { folder: stateDir });
      if (!fresh && state.lastRun !== null && opts.today < state.lastRun) {
        throw new UsageError(`--today ${opts.today} is earlier than the last run (${state.lastRun})`);
      }
    }
    // A report nobody has seen is never written over: a second run on the same day
    // would replace it with one that has nothing new, since the state already moved.
    if (unseenReport(ctx)) {
      if (ctx.unattended) {
        stdout(`The report of ${today} has not been shown yet; the check was not run again.\n`);
        return 0;
      }
      throw new Error(`the report of ${today} has not been shown yet: print it with "page 1" (that marks it seen), then run again`);
    }
    const release = takeLock(stateDir);
    let done;
    try {
      switch (command) {
        case "run": {
          pruneRuns(stateDir, today);
          const loaded = loadStateInfo(ctx);
          await stageInventory(ctx);
          await stageCompare(ctx, loaded);
          await stageConnect(ctx);
          await stageRead(ctx);
          done = await stageReport(ctx);
          break;
        }
        case "inventory": done = await stageInventory(ctx); break;
        case "compare": done = await stageCompare(ctx); break;
        case "connect": done = await stageConnect(ctx); break;
        case "read": done = await stageRead(ctx); break;
        case "report": done = await stageReport(ctx); break;
      }
    } finally {
      release();
    }
    stdout(done.printed ?? `${done.file}\n`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      stderr(`updates.mjs: ${firstLine(e)}\n${USAGE}\n`);
      return 2;
    }
    stderr(`updates.mjs: ${firstLine(e)}\n`);
    return 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
const ownPath = fileURLToPath(import.meta.url);
if (invokedPath && (process.platform === "win32" ? invokedPath.toLowerCase() === ownPath.toLowerCase() : invokedPath === ownPath)) {
  process.exitCode = await main(process.argv.slice(2));
}
