#!/usr/bin/env node
// Reusable zero-dependency Lighthouse lab speed budget runner & evaluator (Node >=24).
//
// Evaluates Lighthouse JSON reports (LHR v9–v12+) against configurable per-repo JSON
// thresholds, computing median-of-N metrics across runs per (route, formFactor) and
// optionally enforcing an allowed-hosts list on Lighthouse's `network-requests` audit.
//
// Modes:
//   Live runner:   node speed-budget.mjs --config <path> --url <base> [--runs N] [--out dir] [--json]
//   Single LHR:    node speed-budget.mjs --config <path> --lhr <file> [--lhr <file2> ...] [--route /] [--form-factor mobile] [--out dir] [--json]
//   LHR directory: node speed-budget.mjs --config <path> --lhr-dir <dir> [--out dir] [--json]
//
// Exit codes:
//   0 = all configured routes, form factors, thresholds, and allowed-host checks passed
//   1 = one or more budget or allowed-host violations
//   2 = operational/config/runtime error (invalid CLI/config, symlink/path error,
//       Lighthouse runtimeError, missing required metric, invalid JSON, output write error)
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { safeReadRegularFileNoFollow, writeFileAtomic, writeJsonAtomic } from "./lib/atomic-io.mjs";

export const CHECK_NAME = "speed-budget";
export const SCHEMA_VERSION = 1;
export const MAX_CONFIG_BYTES = 1024 * 1024; // 1 MiB
export const MAX_LHR_BYTES = 25 * 1024 * 1024; // 25 MiB (LHR with screenshots/traces can be large)
export const MAX_RUNS = 15;
export const DEFAULT_RUNS = 3;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_TIMEOUT_MS = 600_000;
export const MAX_ROUTES = 200;
export const MAX_LHR_FILES = 2000;
export const MAX_CHROME_FLAGS = 32;

export const VALID_FORM_FACTORS = Object.freeze(["mobile", "desktop"]);

export const METRIC_SPECS = Object.freeze({
  performance: Object.freeze({ kind: "score", direction: "min", unit: "score", label: "Performance score", category: "performance" }),
  accessibility: Object.freeze({ kind: "score", direction: "min", unit: "score", label: "Accessibility score", category: "accessibility" }),
  bestPractices: Object.freeze({ kind: "score", direction: "min", unit: "score", label: "Best Practices score", category: "best-practices" }),
  seo: Object.freeze({ kind: "score", direction: "min", unit: "score", label: "SEO score", category: "seo" }),
  lcpMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "LCP", auditIds: Object.freeze(["largest-contentful-paint"]) }),
  fcpMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "FCP", auditIds: Object.freeze(["first-contentful-paint"]) }),
  cls: Object.freeze({ kind: "audit", direction: "max", unit: "cls", label: "CLS", auditIds: Object.freeze(["cumulative-layout-shift"]) }),
  tbtMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "TBT", auditIds: Object.freeze(["total-blocking-time"]) }),
  inpMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "INP", auditIds: Object.freeze(["interaction-to-next-paint", "experimental-interaction-to-next-paint"]) }),
  siMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "Speed Index", auditIds: Object.freeze(["speed-index"]) }),
  ttfbMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "TTFB", auditIds: Object.freeze(["server-response-time"]) }),
  ttiMs: Object.freeze({ kind: "audit", direction: "max", unit: "ms", label: "TTI", auditIds: Object.freeze(["interactive"]) }),
  totalByteWeight: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "Total transfer bytes", resourceType: "total", field: "transferSize", fallbackAuditId: "total-byte-weight" }),
  maxJsBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "JS transfer bytes", resourceType: "script", field: "transferSize" }),
  maxCssBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "CSS transfer bytes", resourceType: "stylesheet", field: "transferSize" }),
  maxImageBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "Image transfer bytes", resourceType: "image", field: "transferSize" }),
  maxFontBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "Font transfer bytes", resourceType: "font", field: "transferSize" }),
  maxDocumentBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "Document transfer bytes", resourceType: "document", field: "transferSize" }),
  maxThirdPartyBytes: Object.freeze({ kind: "resource", direction: "max", unit: "bytes", label: "Third-party transfer bytes", resourceType: "third-party", field: "transferSize" }),
  maxRequests: Object.freeze({ kind: "resource", direction: "max", unit: "count", label: "Network requests", resourceType: "total", field: "requestCount" }),
});

const METRIC_KEYS = new Set(Object.keys(METRIC_SPECS));
const TOP_LEVEL_KEYS = new Set([
  "schemaVersion",
  "runs",
  "formFactors",
  "routes",
  "thresholds",
  "allowedHosts",
  "allowSameOrigin",
  "allowCrossOriginRedirect",
  "forbidHttp",
  "timeoutMs",
  "chromeFlags",
]);
const ROUTE_KEYS = new Set(["path", "name", "formFactors", "thresholds", "allowedHosts"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CHROME_FLAG_RE = /^--[A-Za-z0-9][A-Za-z0-9._-]*(?:=[^\0\r\n\t\s"']+)?$/;
const DISALLOWED_CHROME_FLAGS = new Set([
  "--gpu-launcher",
  "--renderer-cmd-prefix",
  "--utility-cmd-prefix",
  "--zygote-cmd-prefix",
  "--plugin-launcher",
  "--browser-subprocess-path",
  "--ppapi-plugin-launcher",
  "--nacl-loader-cmd-prefix",
  "--load-extension",
  "--disable-extensions-except",
]);
const ROUTE_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const SKIP_NETWORK_SCHEMES = new Set(["data:", "blob:", "about:"]);
const NETWORK_SCHEMES = new Set(["http:", "https:", "ws:", "wss:"]);
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const VALIDATED_CONFIG = Symbol("speed-budget-validated-config");

const USAGE = `Usage:
  node speed-budget.mjs --config <path> --url <base> [--runs N] [--route /a] [--form-factor mobile] [--lighthouse-bin <path>] [--allow-insecure-http] [--out dir] [--json]
  node speed-budget.mjs --config <path> --lhr <file> [--lhr <file2> ...] [--route /] [--form-factor mobile] [--out dir] [--json]
  node speed-budget.mjs --config <path> --lhr-dir <dir> [--route /a] [--form-factor mobile] [--out dir] [--json]`;

export class SpeedBudgetError extends Error {
  constructor(message, { code = "SPEED_BUDGET_ERROR" } = {}) {
    super(message);
    this.name = "SpeedBudgetError";
    this.code = code;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function assertAllowedKeys(obj, allowed, context) {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key) || !allowed.has(key)) {
      throw new SpeedBudgetError(`${context}: unknown or disallowed field "${key}"`);
    }
  }
}

function isWithinBase(baseDir, candidate) {
  const rel = path.relative(baseDir, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function trustedStartAnchor(resolvedTarget) {
  const rawCandidates = [process.cwd(), tmpdir()];
  const candidates = [];
  for (const p of rawCandidates) {
    const abs = path.resolve(p);
    candidates.push(abs);
    try {
      const real = realpathSync(abs);
      if (real !== abs) candidates.push(real);
    } catch {
      // ignore
    }
  }
  let best = path.parse(resolvedTarget).root;
  for (const anchor of candidates) {
    if (isWithinBase(anchor, resolvedTarget) && anchor.length > best.length) {
      best = anchor;
    }
  }
  return best;
}

export function assertNoSymlinkSegments(anchorDir, targetPath, { allowMissing = false } = {}) {
  if (typeof targetPath !== "string" || !targetPath || targetPath.includes("\0")) {
    throw new SpeedBudgetError("Invalid file path.");
  }
  const resolvedTarget = path.resolve(targetPath);
  const resolvedAnchor = anchorDir ? path.resolve(anchorDir) : trustedStartAnchor(resolvedTarget);
  if (anchorDir && !isWithinBase(resolvedAnchor, resolvedTarget)) {
    throw new SpeedBudgetError(`Path escapes base directory: ${targetPath}`);
  }
  if (anchorDir) {
    let anchorStat;
    try {
      anchorStat = lstatSync(resolvedAnchor);
    } catch (err) {
      throw new SpeedBudgetError(`Base directory is unreadable: ${resolvedAnchor} (${err?.code ?? err?.message})`);
    }
    if (anchorStat.isSymbolicLink() || !anchorStat.isDirectory()) {
      throw new SpeedBudgetError(`Base directory must be a real directory (not a symlink): ${resolvedAnchor}`);
    }
  }
  const rel = path.relative(resolvedAnchor, resolvedTarget);
  if (!rel) return resolvedTarget;
  let cur = resolvedAnchor;
  const parts = rel.split(path.sep);
  for (let i = 0; i < parts.length; i += 1) {
    cur = path.join(cur, parts[i]);
    let st;
    try {
      st = lstatSync(cur);
    } catch (err) {
      if (allowMissing && err?.code === "ENOENT") return resolvedTarget;
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new SpeedBudgetError(`Refusing to follow symbolic link: ${cur}`);
    }
    if (i < parts.length - 1 && !st.isDirectory()) {
      throw new SpeedBudgetError(`Parent path is not a directory: ${cur}`);
    }
  }
  return resolvedTarget;
}

function readJsonFileStrict(filePath, { maxBytes = MAX_CONFIG_BYTES, label = "JSON file", anchorDir = null } = {}) {
  const resolved = assertNoSymlinkSegments(anchorDir, filePath, { allowMissing: false });
  const res = safeReadRegularFileNoFollow(resolved, maxBytes);
  if (!res.exists) {
    throw new SpeedBudgetError(`${label} does not exist: ${resolved}`);
  }
  if (!res.ok) {
    throw new SpeedBudgetError(`Cannot read ${label} (${resolved}): ${res.error}`);
  }
  let text;
  try {
    text = UTF8_STRICT.decode(res.buffer);
  } catch {
    throw new SpeedBudgetError(`${label} is not valid UTF-8: ${resolved}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new SpeedBudgetError(`${label} is not valid JSON (${resolved}): ${err.message}`);
  }
}

function ensureRealDirChain(dirPath) {
  const resolvedDir = assertNoSymlinkSegments(null, dirPath, { allowMissing: true });
  const anchor = trustedStartAnchor(resolvedDir);
  const rel = path.relative(anchor, resolvedDir);
  let cur = anchor;
  if (rel) {
    for (const part of rel.split(path.sep)) {
      cur = path.join(cur, part);
      let st;
      try {
        st = lstatSync(cur);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
        mkdirSync(cur, { mode: 0o700 });
        st = lstatSync(cur);
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new SpeedBudgetError(`Output directory must be a real directory (not a symlink): ${cur}`);
      }
    }
  }
  const finalStat = lstatSync(resolvedDir);
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new SpeedBudgetError(`Output directory must be a real directory (not a symlink): ${resolvedDir}`);
  }
  return resolvedDir;
}

function assertSafeOutputTarget(dirPath, fileName) {
  const targetPath = path.join(dirPath, fileName);
  try {
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new SpeedBudgetError(`Refusing to overwrite non-regular output path: ${targetPath}`);
    }
  } catch (err) {
    if (err instanceof SpeedBudgetError) throw err;
    if (err?.code !== "ENOENT") throw err;
  }
  return targetPath;
}

// -----------------------------------------------------------------------------
// Hostname normalization & allowed-host pattern matching

export function normalizeHostname(raw) {
  if (typeof raw !== "string") return "";
  let host = raw.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  while (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  return host;
}

export function isLoopbackHost(raw) {
  const host = normalizeHostname(raw);
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

export function isValidHostPattern(pattern) {
  if (typeof pattern !== "string") return false;
  const trimmed = pattern.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return false;
  if (trimmed === "localhost" || trimmed === "::1") return true;
  if (/\s|[/\\:?#@]/.test(trimmed)) return false;
  if (trimmed.startsWith("*.")) {
    const rest = trimmed.slice(2);
    if (!rest || rest.includes("*") || IPV4_RE.test(rest)) return false;
    const labels = rest.split(".");
    if (labels.length < 2) return false;
    return labels.every((label) => HOST_LABEL_RE.test(label));
  }
  if (trimmed.includes("*")) return false;
  if (IPV4_RE.test(trimmed)) {
    const octets = trimmed.split(".").map(Number);
    return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
  }
  const labels = trimmed.split(".");
  return labels.every((label) => HOST_LABEL_RE.test(label));
}

export function matchAllowedHost(hostname, allowedPatterns) {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  for (const rawPattern of allowedPatterns) {
    const pattern = rawPattern.trim().toLowerCase();
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1); // ".example.com"
      if (host.length > suffix.length && host.endsWith(suffix)) {
        return true;
      }
    } else if (host === pattern) {
      return true;
    }
  }
  return false;
}

// -----------------------------------------------------------------------------
// Config validation & normalization

export function normalizeRoutePath(raw, context = "route") {
  if (typeof raw !== "string" || !raw.startsWith("/")) {
    throw new SpeedBudgetError(`${context}: route path must start with "/"`);
  }
  if (/[\0\r\n\t\s\\]/.test(raw) || raw.includes("://")) {
    throw new SpeedBudgetError(`${context}: route path contains invalid characters: "${raw}"`);
  }
  if (raw.length > 500) {
    throw new SpeedBudgetError(`${context}: route path exceeds 500 characters`);
  }
  const pathOnly = raw.split("?")[0].split("#")[0];
  const segments = pathOnly.split("/");
  if (segments.some((s) => s === "..")) {
    throw new SpeedBudgetError(`${context}: route path must not contain ".." segments: "${raw}"`);
  }
  return raw;
}

function validateThresholdBlock(raw, context) {
  if (!isPlainObject(raw)) {
    throw new SpeedBudgetError(`${context} must be a JSON object`);
  }
  assertAllowedKeys(raw, METRIC_KEYS, context);
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    const spec = METRIC_SPECS[key];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new SpeedBudgetError(`${context}.${key} must be a finite number`);
    }
    if (spec.kind === "score") {
      if (val < 0 || val > 1) {
        throw new SpeedBudgetError(`${context}.${key} must be a fraction in [0, 1] (e.g. 0.9 for 90)`);
      }
    } else if (val < 0) {
      throw new SpeedBudgetError(`${context}.${key} must be >= 0`);
    }
    if (spec.unit === "count" && !Number.isInteger(val)) {
      throw new SpeedBudgetError(`${context}.${key} must be a non-negative integer`);
    }
    out[key] = val;
  }
  return out;
}

function validateThresholdsMap(raw, defaultFormFactors, context) {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    throw new SpeedBudgetError(`${context} must be a JSON object`);
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) return {};
  const hasFormFactorKey = keys.some((k) => VALID_FORM_FACTORS.includes(k));
  const hasMetricKey = keys.some((k) => METRIC_KEYS.has(k));
  if (hasFormFactorKey && hasMetricKey) {
    throw new SpeedBudgetError(`${context} cannot mix form-factor keys (mobile/desktop) with flat metric keys`);
  }
  if (hasFormFactorKey) {
    assertAllowedKeys(raw, new Set(VALID_FORM_FACTORS), context);
    const byForm = {};
    for (const ff of keys) {
      byForm[ff] = validateThresholdBlock(raw[ff], `${context}.${ff}`);
    }
    return byForm;
  }
  const flat = validateThresholdBlock(raw, context);
  const byForm = {};
  for (const ff of defaultFormFactors) {
    byForm[ff] = { ...flat };
  }
  return byForm;
}

function validateAllowedHosts(raw, context) {
  if (raw === undefined) return null;
  if (!Array.isArray(raw)) {
    throw new SpeedBudgetError(`${context} must be an array of hostnames or *.domain patterns`);
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!isValidHostPattern(item)) {
      throw new SpeedBudgetError(`${context}: invalid host pattern "${String(item)}"`);
    }
    const norm = item.trim().toLowerCase();
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

function validateFormFactors(raw, context) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new SpeedBudgetError(`${context} must be a non-empty array of "mobile" and/or "desktop"`);
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== "string" || !VALID_FORM_FACTORS.includes(item)) {
      throw new SpeedBudgetError(`${context}: invalid formFactor "${String(item)}" (allowed: mobile, desktop)`);
    }
    if (seen.has(item)) {
      throw new SpeedBudgetError(`${context}: duplicate formFactor "${item}"`);
    }
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function validateConfig(raw) {
  if (!isPlainObject(raw)) {
    throw new SpeedBudgetError("Speed budget config must be a JSON object");
  }
  assertAllowedKeys(raw, TOP_LEVEL_KEYS, "config");

  const schemaVersion = raw.schemaVersion ?? SCHEMA_VERSION;
  if (schemaVersion !== SCHEMA_VERSION) {
    throw new SpeedBudgetError(`config.schemaVersion must be ${SCHEMA_VERSION}`);
  }

  const runs = raw.runs ?? DEFAULT_RUNS;
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) {
    throw new SpeedBudgetError(`config.runs must be an integer between 1 and ${MAX_RUNS}`);
  }

  const timeoutMs = raw.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new SpeedBudgetError(`config.timeoutMs must be an integer between 1000 and ${MAX_TIMEOUT_MS}`);
  }

  let formFactors;
  let hasExplicitOrThresholdFormFactors = false;
  if (raw.formFactors !== undefined) {
    formFactors = validateFormFactors(raw.formFactors, "config.formFactors");
    hasExplicitOrThresholdFormFactors = true;
  } else if (isPlainObject(raw.thresholds)) {
    const inferred = Object.keys(raw.thresholds).filter((k) => VALID_FORM_FACTORS.includes(k));
    if (inferred.length > 0) {
      formFactors = inferred;
      hasExplicitOrThresholdFormFactors = true;
    } else {
      formFactors = ["mobile"];
    }
  } else {
    formFactors = ["mobile"];
  }

  const baseThresholds = validateThresholdsMap(raw.thresholds, VALID_FORM_FACTORS, "config.thresholds");
  const baseAllowedHosts = validateAllowedHosts(raw.allowedHosts, "config.allowedHosts");

  const allowSameOrigin = raw.allowSameOrigin ?? true;
  if (typeof allowSameOrigin !== "boolean") {
    throw new SpeedBudgetError("config.allowSameOrigin must be a boolean");
  }
  const allowCrossOriginRedirect = raw.allowCrossOriginRedirect ?? false;
  if (typeof allowCrossOriginRedirect !== "boolean") {
    throw new SpeedBudgetError("config.allowCrossOriginRedirect must be a boolean");
  }
  const forbidHttp = raw.forbidHttp ?? true;
  if (typeof forbidHttp !== "boolean") {
    throw new SpeedBudgetError("config.forbidHttp must be a boolean");
  }

  const chromeFlags = raw.chromeFlags ?? ["--headless=new", "--no-sandbox"];
  if (!Array.isArray(chromeFlags) || chromeFlags.length > MAX_CHROME_FLAGS) {
    throw new SpeedBudgetError(`config.chromeFlags must be an array of at most ${MAX_CHROME_FLAGS} flags`);
  }
  for (const flag of chromeFlags) {
    if (typeof flag !== "string" || !CHROME_FLAG_RE.test(flag)) {
      throw new SpeedBudgetError(`config.chromeFlags contains invalid flag "${String(flag)}"`);
    }
    const flagName = flag.split("=", 1)[0].toLowerCase();
    if (
      DISALLOWED_CHROME_FLAGS.has(flagName) ||
      flagName.endsWith("-launcher") ||
      flagName.endsWith("-cmd-prefix")
    ) {
      throw new SpeedBudgetError(`config.chromeFlags disallows process-launcher flag "${flagName}"`);
    }
  }

  const rawRoutes = raw.routes ?? ["/"];
  if (!Array.isArray(rawRoutes) || rawRoutes.length === 0 || rawRoutes.length > MAX_ROUTES) {
    throw new SpeedBudgetError(`config.routes must be a non-empty array of at most ${MAX_ROUTES} routes`);
  }

  const routes = [];
  const seenPaths = new Set();
  for (let i = 0; i < rawRoutes.length; i += 1) {
    const entry = rawRoutes[i];
    const ctx = `config.routes[${i}]`;
    let routePath;
    let name;
    let routeFormFactors = [...formFactors];
    let routeThresholds = {};
    let routeAllowedHosts = null;
    if (typeof entry === "string") {
      routePath = normalizeRoutePath(entry, ctx);
      name = defaultRouteName(routePath);
    } else if (isPlainObject(entry)) {
      assertAllowedKeys(entry, ROUTE_KEYS, ctx);
      routePath = normalizeRoutePath(entry.path, ctx);
      if (entry.name !== undefined) {
        if (typeof entry.name !== "string" || !ROUTE_NAME_RE.test(entry.name)) {
          throw new SpeedBudgetError(`${ctx}.name must match ${ROUTE_NAME_RE}`);
        }
        name = entry.name;
      } else {
        name = defaultRouteName(routePath);
      }
      if (entry.formFactors !== undefined) {
        routeFormFactors = validateFormFactors(entry.formFactors, `${ctx}.formFactors`);
      } else if (isPlainObject(entry.thresholds)) {
        const inferredRouteFfs = Object.keys(entry.thresholds).filter((k) => VALID_FORM_FACTORS.includes(k));
        if (inferredRouteFfs.length > 0) {
          if (!hasExplicitOrThresholdFormFactors) {
            routeFormFactors = inferredRouteFfs;
          } else {
            for (const ff of inferredRouteFfs) {
              if (!routeFormFactors.includes(ff)) routeFormFactors.push(ff);
            }
          }
        }
      }
      if (entry.thresholds !== undefined) {
        routeThresholds = validateThresholdsMap(entry.thresholds, routeFormFactors, `${ctx}.thresholds`);
        if (entry.formFactors !== undefined) {
          for (const ffKey of Object.keys(routeThresholds)) {
            if (!routeFormFactors.includes(ffKey)) {
              throw new SpeedBudgetError(
                `${ctx}.thresholds specifies formFactor "${ffKey}" which is not in ${ctx}.formFactors`,
              );
            }
          }
        }
      }
      if (entry.allowedHosts !== undefined) {
        routeAllowedHosts = validateAllowedHosts(entry.allowedHosts, `${ctx}.allowedHosts`);
      }
    } else {
      throw new SpeedBudgetError(`${ctx} must be a route path string or route object`);
    }
    if (seenPaths.has(routePath)) {
      throw new SpeedBudgetError(`${ctx}: duplicate route path "${routePath}"`);
    }
    seenPaths.add(routePath);

    const mergedThresholds = {};
    for (const ff of routeFormFactors) {
      mergedThresholds[ff] = {
        ...(baseThresholds[ff] ?? {}),
        ...(routeThresholds[ff] ?? {}),
      };
    }

    routes.push({
      path: routePath,
      name,
      formFactors: routeFormFactors,
      thresholds: mergedThresholds,
      allowedHosts: routeAllowedHosts !== null ? routeAllowedHosts : baseAllowedHosts,
    });
  }

  // Ensure every configured (route, formFactor) pair actually enforces at least one check
  let totalChecks = 0;
  for (const route of routes) {
    for (const ff of route.formFactors) {
      const metricCount = Object.keys(route.thresholds[ff] ?? {}).length;
      const hasHosts = route.allowedHosts !== null;
      if (metricCount === 0 && !hasHosts) {
        throw new SpeedBudgetError(
          `config: route "${route.path}" (${ff}) has neither thresholds nor allowedHosts configured`,
        );
      }
      totalChecks += metricCount + (hasHosts ? 1 : 0);
    }
  }
  if (totalChecks === 0) {
    throw new SpeedBudgetError("config must configure at least one threshold or allowedHosts rule");
  }

  const validated = {
    schemaVersion,
    runs,
    formFactors,
    routes,
    thresholds: baseThresholds,
    allowedHosts: baseAllowedHosts,
    allowSameOrigin,
    allowCrossOriginRedirect,
    forbidHttp,
    timeoutMs,
    chromeFlags: [...chromeFlags],
  };
  Object.defineProperty(validated, VALIDATED_CONFIG, { value: true });
  return validated;
}

export function defaultRouteName(routePath) {
  if (routePath === "/") return "home";
  const cleaned = routePath
    .split("?")[0]
    .split("#")[0]
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
  return cleaned || "route";
}

export function loadConfig(configPath) {
  const raw = readJsonFileStrict(configPath, { maxBytes: MAX_CONFIG_BYTES, label: "speed budget config" });
  return validateConfig(raw);
}

// -----------------------------------------------------------------------------
// URL validation & LHR parsing / evaluation

export function validateBaseUrl(rawUrl, { allowInsecureHttp = false } = {}) {
  if (typeof rawUrl !== "string" || !rawUrl || /[\0\r\n\t\s]/.test(rawUrl)) {
    throw new SpeedBudgetError("Base URL must be a valid http(s) URL without whitespace or control characters");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SpeedBudgetError(`Invalid base URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new SpeedBudgetError(`Base URL must use https: or http: (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new SpeedBudgetError("Base URL must not contain embedded credentials");
  }
  if (parsed.protocol === "http:" && !allowInsecureHttp && !isLoopbackHost(parsed.hostname)) {
    throw new SpeedBudgetError(
      `Refusing insecure http: base URL for non-loopback host "${parsed.hostname}" (pass --allow-insecure-http to override)`,
    );
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function joinBaseAndRoute(baseUrl, routePath) {
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  if (routePath === "/") {
    return `${base.origin}${base.pathname === "/" ? "/" : base.pathname}`;
  }
  const prefix = base.pathname.replace(/\/+$/, "");
  return `${base.origin}${prefix}${routePath}`;
}

export function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new SpeedBudgetError("Cannot compute median of empty values");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function finiteNonNegative(val) {
  return typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : null;
}

export function extractLhrMetrics(lhr) {
  if (!isPlainObject(lhr)) {
    throw new SpeedBudgetError("Lighthouse report (LHR) must be a JSON object");
  }
  if (isPlainObject(lhr.runtimeError) && (lhr.runtimeError.code || lhr.runtimeError.message)) {
    const code = lhr.runtimeError.code ?? "RUNTIME_ERROR";
    const msg = lhr.runtimeError.message ?? "Lighthouse runtime error";
    throw new SpeedBudgetError(`Lighthouse runtimeError (${code}): ${msg}`);
  }

  const categories = isPlainObject(lhr.categories) ? lhr.categories : {};
  const audits = isPlainObject(lhr.audits) ? lhr.audits : {};

  // Index resource-summary items by resourceType
  const resourceByType = new Map();
  const resourceItems = audits["resource-summary"]?.details?.items;
  if (Array.isArray(resourceItems)) {
    for (const item of resourceItems) {
      if (isPlainObject(item) && typeof item.resourceType === "string") {
        resourceByType.set(item.resourceType, item);
      }
    }
  }

  const metrics = {};
  for (const [key, spec] of Object.entries(METRIC_SPECS)) {
    let val = null;
    if (spec.kind === "score") {
      const rawScore = categories[spec.category]?.score;
      if (typeof rawScore === "number" && Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 1) {
        val = rawScore;
      }
    } else if (spec.kind === "audit") {
      for (const auditId of spec.auditIds) {
        const audit = audits[auditId];
        if (isPlainObject(audit) && audit.scoreDisplayMode !== "error") {
          const num = finiteNonNegative(audit.numericValue);
          if (num !== null) {
            val = num;
            break;
          }
        }
      }
    } else if (spec.kind === "resource") {
      const resItem = resourceByType.get(spec.resourceType);
      if (resItem) {
        val = finiteNonNegative(resItem[spec.field]);
      }
      if (val === null && spec.fallbackAuditId) {
        val = finiteNonNegative(audits[spec.fallbackAuditId]?.numericValue);
      }
      if (val === null && key === "maxRequests") {
        const netItems = audits["network-requests"]?.details?.items;
        if (Array.isArray(netItems)) {
          val = netItems.filter((item) => {
            if (!isPlainObject(item) || typeof item.url !== "string") return false;
            try {
              return NETWORK_SCHEMES.has(new URL(item.url).protocol);
            } catch {
              return false;
            }
          }).length;
        }
      }
    }
    if (val !== null) {
      metrics[key] = val;
    }
  }

  const formFactorRaw = lhr.configSettings?.formFactor ?? lhr.configSettings?.emulatedFormFactor ?? null;
  const formFactor = typeof formFactorRaw === "string" ? formFactorRaw.toLowerCase() : null;
  const requestedUrl = typeof lhr.requestedUrl === "string" ? lhr.requestedUrl : (typeof lhr.mainDocumentUrl === "string" ? lhr.mainDocumentUrl : null);
  const finalUrl =
    typeof lhr.finalDisplayedUrl === "string"
      ? lhr.finalDisplayedUrl
      : typeof lhr.finalUrl === "string"
        ? lhr.finalUrl
        : null;

  return {
    lighthouseVersion: typeof lhr.lighthouseVersion === "string" ? lhr.lighthouseVersion : null,
    fetchTime: typeof lhr.fetchTime === "string" ? lhr.fetchTime : null,
    formFactor,
    requestedUrl,
    finalUrl,
    metrics,
  };
}

export function checkLhrAllowedHosts(lhr, { allowedHosts, targetUrl = null, allowSameOrigin = true, forbidHttp = true }) {
  if (allowedHosts === null) return { checked: false, requestCount: 0, violations: [] };
  const audits = isPlainObject(lhr?.audits) ? lhr.audits : {};
  const items = audits["network-requests"]?.details?.items;
  if (!Array.isArray(items)) {
    throw new SpeedBudgetError(
      'Cannot verify allowedHosts: Lighthouse report is missing audits["network-requests"].details.items',
    );
  }

  let targetOrigin = null;
  let targetIsLoopback = false;
  if (targetUrl) {
    try {
      const parsedTarget = new URL(targetUrl);
      targetOrigin = parsedTarget.origin;
      targetIsLoopback = isLoopbackHost(parsedTarget.hostname);
    } catch {
      targetOrigin = null;
    }
  }

  const violationsByKey = new Map();
  let checkedRequests = 0;

  for (const item of items) {
    if (!isPlainObject(item) || typeof item.url !== "string" || !item.url.trim()) continue;
    const rawUrl = item.url.trim();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      const key = `invalid:${rawUrl.slice(0, 120)}`;
      if (!violationsByKey.has(key)) {
        violationsByKey.set(key, { host: "(unparseable)", scheme: "", reason: "unparseable-url", count: 0, sampleUrl: rawUrl.slice(0, 200) });
      }
      violationsByKey.get(key).count += 1;
      continue;
    }

    if (SKIP_NETWORK_SCHEMES.has(parsed.protocol)) continue;
    checkedRequests += 1;

    if (!NETWORK_SCHEMES.has(parsed.protocol)) {
      const key = `scheme:${parsed.protocol}:${parsed.hostname}`;
      if (!violationsByKey.has(key)) {
        violationsByKey.set(key, {
          host: normalizeHostname(parsed.hostname) || "(none)",
          scheme: parsed.protocol,
          reason: "disallowed-scheme",
          count: 0,
          sampleUrl: `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(0, 200),
        });
      }
      violationsByKey.get(key).count += 1;
      continue;
    }

    const host = normalizeHostname(parsed.hostname);
    const sameOriginOk = allowSameOrigin && targetOrigin !== null && parsed.origin === targetOrigin;
    const hostAllowed = sameOriginOk || matchAllowedHost(host, allowedHosts);

    if (!hostAllowed) {
      const key = `host:${host}`;
      if (!violationsByKey.has(key)) {
        violationsByKey.set(key, {
          host,
          scheme: parsed.protocol,
          reason: "disallowed-host",
          count: 0,
          sampleUrl: `${parsed.origin}${parsed.pathname}`.slice(0, 200),
        });
      }
      violationsByKey.get(key).count += 1;
      continue;
    }

    if (forbidHttp && (parsed.protocol === "http:" || parsed.protocol === "ws:")) {
      const allowLoopbackPlaintext = targetIsLoopback && isLoopbackHost(host);
      if (!allowLoopbackPlaintext) {
        const key = `http:${parsed.protocol}:${host}`;
        if (!violationsByKey.has(key)) {
          violationsByKey.set(key, {
            host,
            scheme: parsed.protocol,
            reason: "insecure-scheme",
            count: 0,
            sampleUrl: `${parsed.origin}${parsed.pathname}`.slice(0, 200),
          });
        }
        violationsByKey.get(key).count += 1;
      }
    }
  }

  const violations = [...violationsByKey.values()].sort((a, b) => a.host.localeCompare(b.host) || a.reason.localeCompare(b.reason));
  return { checked: true, requestCount: checkedRequests, violations };
}

function normalizeRoutePathname(rawPath) {
  const clean = String(rawPath ?? "").split("?")[0].split("#")[0].replace(/\/+$/, "");
  return clean || "/";
}

export function evaluateLhrRuns({
  route,
  formFactor,
  lhrs,
  expectedUrl = null,
  thresholds = {},
  allowedHosts = null,
  allowSameOrigin = true,
  allowCrossOriginRedirect = false,
  forbidHttp = true,
}) {
  if (!Array.isArray(lhrs) || lhrs.length === 0) {
    return {
      route: route.path,
      name: route.name,
      formFactor,
      status: "error",
      runs: 0,
      error: "No Lighthouse reports provided for evaluation",
      medians: {},
      perRunMetrics: [],
      violations: [],
      hostViolations: [],
    };
  }

  const parsedRuns = [];
  const hostViolationMap = new Map();
  let totalCheckedRequests = 0;

  for (let i = 0; i < lhrs.length; i += 1) {
    let extracted;
    try {
      extracted = extractLhrMetrics(lhrs[i]);
    } catch (err) {
      return {
        route: route.path,
        name: route.name,
        formFactor,
        status: "error",
        runs: lhrs.length,
        error: `Run ${i + 1}: ${err.message}`,
        medians: {},
        perRunMetrics: parsedRuns.map((r) => r.metrics),
        violations: [],
        hostViolations: [],
      };
    }

    if (!extracted.formFactor || extracted.formFactor !== formFactor) {
      return {
        route: route.path,
        name: route.name,
        formFactor,
        status: "error",
        runs: lhrs.length,
        error: extracted.formFactor
          ? `Run ${i + 1}: LHR formFactor "${extracted.formFactor}" does not match expected "${formFactor}"`
          : `Run ${i + 1}: LHR is missing configSettings.formFactor (expected "${formFactor}")`,
        medians: {},
        perRunMetrics: parsedRuns.map((r) => r.metrics),
        violations: [],
        hostViolations: [],
      };
    }

    if (expectedUrl === null) {
      const actualUrl = extracted.requestedUrl ?? extracted.finalUrl;
      if (!actualUrl) {
        return {
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: lhrs.length,
          error: `Run ${i + 1}: LHR is missing requestedUrl/finalUrl (cannot verify route "${route.path}")`,
          medians: {},
          perRunMetrics: parsedRuns.map((r) => r.metrics),
          violations: [],
          hostViolations: [],
        };
      }
      try {
        const parsedActual = new URL(actualUrl);
        const normReq = normalizeRoutePathname(parsedActual.pathname);
        const normRoute = normalizeRoutePathname(route.path);
        if (normReq !== normRoute) {
          return {
            route: route.path,
            name: route.name,
            formFactor,
            status: "error",
            runs: lhrs.length,
            error: `Run ${i + 1}: LHR URL pathname "${normReq}" does not match expected route "${route.path}"`,
            medians: {},
            perRunMetrics: parsedRuns.map((r) => r.metrics),
            violations: [],
            hostViolations: [],
          };
        }
      } catch {
        return {
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: lhrs.length,
          error: `Run ${i + 1}: invalid URL in LHR (requestedUrl="${actualUrl}")`,
          medians: {},
          perRunMetrics: parsedRuns.map((r) => r.metrics),
          violations: [],
          hostViolations: [],
        };
      }
    }

    const effectiveExpectedUrl = expectedUrl ?? extracted.requestedUrl;
    if (effectiveExpectedUrl && extracted.finalUrl) {
      try {
        const exp = new URL(effectiveExpectedUrl);
        const fin = new URL(extracted.finalUrl);
        if (exp.protocol === "https:" && fin.protocol === "http:") {
          return {
            route: route.path,
            name: route.name,
            formFactor,
            status: "error",
            runs: lhrs.length,
            error: `Run ${i + 1}: HTTPS downgraded to HTTP (${extracted.finalUrl})`,
            medians: {},
            perRunMetrics: parsedRuns.map((r) => r.metrics),
            violations: [],
            hostViolations: [],
          };
        }
        if (!allowCrossOriginRedirect && exp.origin !== fin.origin) {
          return {
            route: route.path,
            name: route.name,
            formFactor,
            status: "error",
            runs: lhrs.length,
            error: `Run ${i + 1}: redirected across origins (${exp.origin} -> ${fin.origin})`,
            medians: {},
            perRunMetrics: parsedRuns.map((r) => r.metrics),
            violations: [],
            hostViolations: [],
          };
        }
      } catch {
        return {
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: lhrs.length,
          error: `Run ${i + 1}: invalid URL in LHR (finalUrl="${extracted.finalUrl}")`,
          medians: {},
          perRunMetrics: parsedRuns.map((r) => r.metrics),
          violations: [],
          hostViolations: [],
        };
      }
    }

    if (allowedHosts !== null) {
      try {
        const hostCheck = checkLhrAllowedHosts(lhrs[i], {
          allowedHosts,
          targetUrl: effectiveExpectedUrl ?? extracted.finalUrl,
          allowSameOrigin,
          forbidHttp,
        });
        totalCheckedRequests += hostCheck.requestCount;
        for (const v of hostCheck.violations) {
          const key = `${v.reason}:${v.scheme}:${v.host}`;
          const prev = hostViolationMap.get(key);
          if (!prev) {
            hostViolationMap.set(key, { ...v });
          } else {
            prev.count += v.count;
          }
        }
      } catch (err) {
        return {
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: lhrs.length,
          error: `Run ${i + 1}: ${err.message}`,
          medians: {},
          perRunMetrics: parsedRuns.map((r) => r.metrics),
          violations: [],
          hostViolations: [],
        };
      }
    }

    parsedRuns.push(extracted);
  }

  // Compute median for every metric present across all runs, and fail closed if any required threshold metric is missing in any run
  const medians = {};
  for (const key of Object.keys(METRIC_SPECS)) {
    const vals = parsedRuns.map((r) => r.metrics[key]);
    if (vals.every((v) => typeof v === "number" && Number.isFinite(v))) {
      medians[key] = computeMedian(vals);
    }
  }

  const missingMetrics = [];
  const violations = [];
  for (const [metricKey, limit] of Object.entries(thresholds)) {
    const spec = METRIC_SPECS[metricKey];
    const actual = medians[metricKey];
    if (typeof actual !== "number" || !Number.isFinite(actual)) {
      missingMetrics.push(metricKey);
      continue;
    }
    const failed = spec.direction === "min" ? actual < limit : actual > limit;
    if (failed) {
      violations.push({
        metric: metricKey,
        label: spec.label,
        direction: spec.direction,
        unit: spec.unit,
        actual,
        limit,
        delta: Number((actual - limit).toFixed(6)),
      });
    }
  }

  const hostViolations = [...hostViolationMap.values()].sort(
    (a, b) => a.host.localeCompare(b.host) || a.reason.localeCompare(b.reason),
  );

  if (missingMetrics.length > 0) {
    return {
      route: route.path,
      name: route.name,
      formFactor,
      status: "error",
      runs: lhrs.length,
      error: `Missing required metric(s) in Lighthouse report: ${missingMetrics.join(", ")}`,
      medians,
      perRunMetrics: parsedRuns.map((r) => r.metrics),
      violations,
      hostViolations,
      checkedRequests: totalCheckedRequests,
    };
  }

  const status = violations.length > 0 || hostViolations.length > 0 ? "fail" : "pass";
  return {
    route: route.path,
    name: route.name,
    formFactor,
    status,
    runs: lhrs.length,
    finalUrl: parsedRuns[parsedRuns.length - 1]?.finalUrl ?? null,
    lighthouseVersion: parsedRuns[0]?.lighthouseVersion ?? null,
    medians,
    perRunMetrics: parsedRuns.map((r) => r.metrics),
    violations,
    hostViolations,
    checkedRequests: totalCheckedRequests,
  };
}

// -----------------------------------------------------------------------------
// Default Lighthouse CLI runner (no shell, isolated temp output file)

export function buildLighthouseArgs({
  url,
  formFactor,
  outputPath,
  chromeFlags,
  thresholds,
  includeNetworkAudit = false,
}) {
  const args = [
    url,
    "--output=json",
    `--output-path=${outputPath}`,
    "--quiet",
  ];
  if (formFactor === "desktop") {
    args.push("--preset=desktop");
  } else {
    args.push("--form-factor=mobile");
  }
  const categories = new Set();
  for (const key of Object.keys(thresholds ?? {})) {
    const spec = METRIC_SPECS[key];
    if (spec?.kind === "score") categories.add(spec.category);
    else categories.add("performance");
  }
  if (includeNetworkAudit || categories.size === 0) categories.add("performance");
  args.push(`--only-categories=${[...categories].sort().join(",")}`);
  if (chromeFlags && chromeFlags.length > 0) {
    args.push(`--chrome-flags=${chromeFlags.join(" ")}`);
  }
  return args;
}

export async function defaultRunLighthouse({
  url,
  formFactor,
  chromeFlags,
  thresholds,
  includeNetworkAudit = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  lighthouseBin = "lighthouse",
}) {
  if (typeof lighthouseBin !== "string" || !lighthouseBin || /[\0\r\n]/.test(lighthouseBin)) {
    throw new SpeedBudgetError("Invalid --lighthouse-bin path");
  }
  const workDir = mkdtempSync(path.join(tmpdir(), "cookbook-speed-budget-"));
  const outputPath = path.join(workDir, "lhr.json");
  try {
    const args = buildLighthouseArgs({ url, formFactor, outputPath, chromeFlags, thresholds, includeNetworkAudit });
    await new Promise((resolvePromise, rejectPromise) => {
      execFile(
        lighthouseBin,
        args,
        {
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
        (err, _stdout, stderr) => {
          if (err) {
            const detail = stderr ? `: ${String(stderr).trim().slice(0, 400)}` : "";
            rejectPromise(new SpeedBudgetError(`Lighthouse execution failed (${err.code ?? err.message})${detail}`));
            return;
          }
          resolvePromise();
        },
      );
    });
    return readJsonFileStrict(outputPath, {
      maxBytes: MAX_LHR_BYTES,
      label: "Lighthouse output LHR",
      anchorDir: workDir,
    });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

// -----------------------------------------------------------------------------
// LHR directory matching

function readLhrDirFiles(dirPath) {
  const resolvedDir = assertNoSymlinkSegments(null, dirPath, { allowMissing: false });
  const dirStat = lstatSync(resolvedDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new SpeedBudgetError(`--lhr-dir must be a real directory (not a symlink): ${resolvedDir}`);
  }
  const entries = readdirSync(resolvedDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const abs = path.join(resolvedDir, entry.name);
    let isSymlink = entry.isSymbolicLink();
    let isFile = entry.isFile();
    if (!isSymlink && !isFile && !entry.isDirectory()) {
      const st = lstatSync(abs);
      isSymlink = st.isSymbolicLink();
      isFile = st.isFile();
    }
    if (isSymlink) {
      throw new SpeedBudgetError(`Refusing symbolic link inside --lhr-dir: ${abs}`);
    }
    if (!isFile || !entry.name.toLowerCase().endsWith(".json")) continue;
    if (files.length >= MAX_LHR_FILES) {
      throw new SpeedBudgetError(`--lhr-dir exceeds ${MAX_LHR_FILES} JSON file limit`);
    }
    const lhr = readJsonFileStrict(abs, { maxBytes: MAX_LHR_BYTES, label: `LHR file ${entry.name}`, anchorDir: resolvedDir });
    files.push({ name: entry.name, path: abs, lhr });
  }
  return files;
}

function matchesLhrByName(file, route, formFactor) {
  const stem = file.name.slice(0, -".json".length).toLowerCase();
  const routeName = route.name.toLowerCase();
  return (
    stem === `${routeName}.${formFactor}` ||
    stem.startsWith(`${routeName}.${formFactor}.`) ||
    stem === `${routeName}-${formFactor}` ||
    stem.startsWith(`${routeName}-${formFactor}-`)
  );
}

function matchesLhrByMetadata(file, route, formFactor) {
  const lhrForm = String(file.lhr?.configSettings?.formFactor ?? file.lhr?.configSettings?.emulatedFormFactor ?? "").toLowerCase();
  if (lhrForm !== formFactor) return false;
  const reqUrl = file.lhr?.requestedUrl ?? file.lhr?.finalDisplayedUrl ?? file.lhr?.finalUrl;
  if (typeof reqUrl !== "string") return false;
  try {
    const u = new URL(reqUrl);
    return normalizeRoutePathname(u.pathname) === normalizeRoutePathname(route.path);
  } catch {
    return false;
  }
}

function assignLhrDirFiles(dirFiles, targets) {
  const byTarget = new Map(targets.map((_, idx) => [idx, []]));
  const claimed = new Set();
  // First pass: explicit filename matches (<routeName>.<formFactor>[.*].json)
  for (let i = 0; i < targets.length; i += 1) {
    const { route, formFactor } = targets[i];
    for (const file of dirFiles) {
      if (claimed.has(file.path)) continue;
      if (matchesLhrByName(file, route, formFactor)) {
        byTarget.get(i).push(file.lhr);
        claimed.add(file.path);
      }
    }
  }
  // Second pass: unclaimed files matched by LHR metadata (requestedUrl pathname + formFactor)
  for (let i = 0; i < targets.length; i += 1) {
    const { route, formFactor } = targets[i];
    for (const file of dirFiles) {
      if (claimed.has(file.path)) continue;
      if (matchesLhrByMetadata(file, route, formFactor)) {
        byTarget.get(i).push(file.lhr);
        claimed.add(file.path);
      }
    }
  }
  return byTarget;
}

// -----------------------------------------------------------------------------
// Orchestration & reporting

export async function runSpeedBudget({
  config,
  baseUrl = null,
  lhrPaths = [],
  lhrDir = null,
  routeFilter = null,
  formFactorFilter = null,
  runsOverride = null,
  lighthouseBin = "lighthouse",
  allowInsecureHttp = false,
  runLighthouse = defaultRunLighthouse,
} = {}) {
  const startedAt = new Date().toISOString();
  const validated = config && config[VALIDATED_CONFIG] === true ? config : validateConfig(config);

  const modes = [Boolean(baseUrl), lhrPaths.length > 0, Boolean(lhrDir)].filter(Boolean).length;
  if (modes !== 1) {
    throw new SpeedBudgetError("Specify exactly one input mode: --url, --lhr, or --lhr-dir");
  }

  let normalizedBaseUrl = null;
  if (baseUrl) {
    normalizedBaseUrl = validateBaseUrl(baseUrl, { allowInsecureHttp });
  }

  const runs = runsOverride ?? validated.runs;
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) {
    throw new SpeedBudgetError(`--runs must be an integer between 1 and ${MAX_RUNS}`);
  }

  const filteredRoutes = routeFilter && routeFilter.length > 0
    ? validated.routes.filter((r) => routeFilter.includes(r.path) || routeFilter.includes(r.name))
    : validated.routes;
  if (filteredRoutes.length === 0) {
    throw new SpeedBudgetError(`No configured routes matched filter: ${(routeFilter ?? []).join(", ")}`);
  }

  const targets = [];
  for (const route of filteredRoutes) {
    const ffs = formFactorFilter && formFactorFilter.length > 0
      ? route.formFactors.filter((ff) => formFactorFilter.includes(ff))
      : route.formFactors;
    for (const ff of ffs) {
      targets.push({ route, formFactor: ff });
    }
  }
  if (targets.length === 0) {
    throw new SpeedBudgetError(`No configured form factors matched filter: ${(formFactorFilter ?? []).join(", ")}`);
  }

  if (lhrPaths.length > 0 && targets.length !== 1) {
    throw new SpeedBudgetError(
      `--lhr evaluates a single (route, formFactor) target, but ${targets.length} targets matched; pass --route and --form-factor to select one`,
    );
  }

  let assignedDirLhrs = null;
  if (lhrDir) {
    const dirFiles = readLhrDirFiles(lhrDir);
    assignedDirLhrs = assignLhrDirFiles(dirFiles, targets);
  }

  const results = [];
  for (let tIdx = 0; tIdx < targets.length; tIdx += 1) {
    const { route, formFactor } = targets[tIdx];
    const thresholds = route.thresholds[formFactor] ?? {};
    let lhrs = [];
    let expectedUrl = null;

    if (normalizedBaseUrl) {
      expectedUrl = joinBaseAndRoute(normalizedBaseUrl, route.path);
      try {
        for (let r = 0; r < runs; r += 1) {
          const lhr = await runLighthouse({
            url: expectedUrl,
            formFactor,
            chromeFlags: validated.chromeFlags,
            thresholds,
            includeNetworkAudit: route.allowedHosts !== null,
            timeoutMs: validated.timeoutMs,
            lighthouseBin,
            runIndex: r,
            totalRuns: runs,
            route,
          });
          lhrs.push(lhr);
        }
      } catch (err) {
        results.push({
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: lhrs.length,
          error: err instanceof Error ? err.message : String(err),
          medians: {},
          perRunMetrics: [],
          violations: [],
          hostViolations: [],
        });
        continue;
      }
    } else if (lhrPaths.length > 0) {
      try {
        for (const p of lhrPaths) {
          lhrs.push(readJsonFileStrict(p, { maxBytes: MAX_LHR_BYTES, label: `LHR file (${p})` }));
        }
      } catch (err) {
        results.push({
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: 0,
          error: err instanceof Error ? err.message : String(err),
          medians: {},
          perRunMetrics: [],
          violations: [],
          hostViolations: [],
        });
        continue;
      }
    } else if (assignedDirLhrs !== null) {
      const matched = assignedDirLhrs.get(tIdx) ?? [];
      if (matched.length === 0) {
        results.push({
          route: route.path,
          name: route.name,
          formFactor,
          status: "error",
          runs: 0,
          error: `No LHR JSON file in --lhr-dir matched route "${route.path}" (${route.name}) for formFactor "${formFactor}"`,
          medians: {},
          perRunMetrics: [],
          violations: [],
          hostViolations: [],
        });
        continue;
      }
      lhrs = matched;
    }

    results.push(
      evaluateLhrRuns({
        route,
        formFactor,
        lhrs,
        expectedUrl,
        thresholds,
        allowedHosts: route.allowedHosts,
        allowSameOrigin: validated.allowSameOrigin,
        allowCrossOriginRedirect: validated.allowCrossOriginRedirect,
        forbidHttp: validated.forbidHttp,
      }),
    );
  }

  return buildReport({
    mode: normalizedBaseUrl ? "url" : lhrPaths.length > 0 ? "lhr" : "lhr-dir",
    target: normalizedBaseUrl ?? (lhrDir ? path.resolve(lhrDir) : lhrPaths.map((p) => path.resolve(p)).join(", ")),
    results,
    startedAt,
    finishedAt: new Date().toISOString(),
  });
}

export function buildReport({ mode, target, results, startedAt, finishedAt, error = null }) {
  const summary = {
    total: results.length,
    pass: results.filter((r) => r.status === "pass").length,
    fail: results.filter((r) => r.status === "fail").length,
    error: results.filter((r) => r.status === "error").length,
    violationCount: results.reduce((acc, r) => acc + (r.violations?.length ?? 0) + (r.hostViolations?.length ?? 0), 0),
  };

  let status = "pass";
  let exitCode = 0;
  if (error || summary.error > 0 || summary.total === 0) {
    status = "error";
    exitCode = 2;
  } else if (summary.fail > 0) {
    status = "fail";
    exitCode = 1;
  }

  return {
    check: CHECK_NAME,
    schemaVersion: SCHEMA_VERSION,
    status,
    exitCode,
    mode,
    target,
    startedAt,
    finishedAt,
    error,
    summary,
    results,
  };
}

export function formatMetricValue(value, unit) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "n/a";
  if (unit === "score") return `${Math.round(value * 100)} (${value.toFixed(2)})`;
  if (unit === "ms") return `${Math.round(value)} ms`;
  if (unit === "cls") return value.toFixed(3);
  if (unit === "bytes") return formatBytes(value);
  return String(Math.round(value));
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "n/a";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function renderMarkdownSummary(report) {
  const lines = [
    `# Speed Budget Report (${report.status.toUpperCase()})`,
    "",
    `- **Mode:** \`${report.mode}\``,
    `- **Target:** \`${report.target ?? ""}\``,
    `- **Targets checked:** ${report.summary.total} (pass: ${report.summary.pass}, fail: ${report.summary.fail}, error: ${report.summary.error})`,
    `- **Finished:** ${report.finishedAt}`,
    "",
  ];
  if (report.error) {
    lines.push(`**Error:** ${report.error}`, "");
  }
  if (report.results.length > 0) {
    lines.push("| Route | Form | Runs | Status | Violations |", "| --- | --- | ---: | --- | ---: |");
    for (const r of report.results) {
      const vCount = (r.violations?.length ?? 0) + (r.hostViolations?.length ?? 0);
      lines.push(`| \`${r.route}\` | ${r.formFactor} | ${r.runs} | ${r.status.toUpperCase()} | ${vCount} |`);
    }
    lines.push("");
    for (const r of report.results) {
      if (r.status === "pass") continue;
      lines.push(`## \`${r.route}\` (${r.formFactor}) — ${r.status.toUpperCase()}`, "");
      if (r.error) lines.push(`- Error: ${r.error}`);
      for (const v of r.violations ?? []) {
        const cmp = v.direction === "min" ? "<" : ">";
        lines.push(`- **${v.label}** (\`${v.metric}\`): ${formatMetricValue(v.actual, v.unit)} ${cmp} budget ${formatMetricValue(v.limit, v.unit)}`);
      }
      for (const hv of r.hostViolations ?? []) {
        lines.push(`- **Allowed host (${hv.reason})**: \`${hv.host}\` (${hv.scheme || "unknown"}, ${hv.count} reqs, e.g. \`${hv.sampleUrl}\`)`);
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function writeReport(outDir, report) {
  const resolvedDir = ensureRealDirChain(outDir);
  const jsonPath = assertSafeOutputTarget(resolvedDir, "speed-budget-report.json");
  const mdPath = assertSafeOutputTarget(resolvedDir, "speed-budget-summary.md");
  writeJsonAtomic(jsonPath, report, 0o600, { fsync: true, tmpPrefix: ".speed-budget-json" });
  writeFileAtomic(mdPath, renderMarkdownSummary(report), 0o600, { fsync: true, tmpPrefix: ".speed-budget-md" });
  return { jsonPath, mdPath };
}

// -----------------------------------------------------------------------------
// CLI entry point

export function parseCliArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: true,
    options: {
      config: { type: "string" },
      url: { type: "string" },
      lhr: { type: "string", multiple: true },
      "lhr-dir": { type: "string" },
      route: { type: "string", multiple: true },
      "form-factor": { type: "string", multiple: true },
      runs: { type: "string" },
      "lighthouse-bin": { type: "string" },
      "allow-insecure-http": { type: "boolean", default: false },
      out: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (positionals.length > 0) {
    throw new SpeedBudgetError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }
  let runsOverride = null;
  if (values.runs !== undefined) {
    if (!/^\d+$/.test(values.runs)) {
      throw new SpeedBudgetError(`--runs must be a positive integer (got "${values.runs}")`);
    }
    runsOverride = Number.parseInt(values.runs, 10);
  }
  return {
    config: values.config ?? null,
    url: values.url ?? null,
    lhrPaths: values.lhr ?? [],
    lhrDir: values["lhr-dir"] ?? null,
    routes: values.route ?? null,
    formFactors: values["form-factor"] ?? null,
    runsOverride,
    lighthouseBin: values["lighthouse-bin"] ?? "lighthouse",
    allowInsecureHttp: values["allow-insecure-http"],
    out: values.out ?? null,
    asJson: values.json,
    help: values.help,
  };
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const stdout = deps.stdout ?? ((line) => console.log(line));
  const stderr = deps.stderr ?? ((line) => console.error(line));
  const runLighthouse = deps.runLighthouse ?? defaultRunLighthouse;
  const startedAt = new Date().toISOString();

  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n${USAGE}`);
    return 2;
  }

  if (opts.help) {
    stdout(USAGE);
    return 0;
  }

  if (!opts.config) {
    stderr(`Missing required --config <path>.\n${USAGE}`);
    return 2;
  }

  let report;
  try {
    const config = loadConfig(opts.config);
    report = await runSpeedBudget({
      config,
      baseUrl: opts.url,
      lhrPaths: opts.lhrPaths,
      lhrDir: opts.lhrDir,
      routeFilter: opts.routes,
      formFactorFilter: opts.formFactors,
      runsOverride: opts.runsOverride,
      lighthouseBin: opts.lighthouseBin,
      allowInsecureHttp: opts.allowInsecureHttp,
      runLighthouse,
    });
  } catch (err) {
    report = buildReport({
      mode: opts.url ? "url" : opts.lhrPaths.length > 0 ? "lhr" : opts.lhrDir ? "lhr-dir" : "none",
      target: opts.url ?? opts.lhrDir ?? opts.lhrPaths.join(", ") ?? "",
      results: [],
      startedAt,
      finishedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : String(err),
    });
  }

  let outPaths = null;
  if (opts.out) {
    try {
      outPaths = writeReport(opts.out, report);
    } catch (err) {
      stderr(`Could not write report to ${opts.out}: ${err.message}`);
      return 2;
    }
  }

  if (opts.asJson) {
    stdout(JSON.stringify(report, null, 2));
  } else {
    const suffix = outPaths ? ` Report: ${outPaths.mdPath}` : "";
    stdout(
      `Speed budget check: ${report.status.toUpperCase()} (pass ${report.summary.pass}, fail ${report.summary.fail}, error ${report.summary.error}, violations ${report.summary.violationCount}).${suffix}`,
    );
  }
  if (report.error) {
    stderr(`Speed budget error: ${report.error}`);
  }
  return report.exitCode;
}

function isEntryScript() {
  if (import.meta.main === true) return true;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  }
}

if (isEntryScript()) {
  process.exitCode = await main();
}
