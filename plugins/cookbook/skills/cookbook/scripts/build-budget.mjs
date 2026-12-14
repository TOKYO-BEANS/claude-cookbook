#!/usr/bin/env node
// Reusable zero-dependency build-output bundle, font, and allowed-host budget checker (Node >=24).
//
// Walks a static/bundled build directory (--dir) with fail-closed symlink & size protections
// and verifies configurable per-repo JSON thresholds (--config):
//   1. Total, per-category, per-file, and glob-rule raw / gzip / brotli byte & count budgets.
//   2. Per-HTML-entry initial payload budgets (locally referenced scripts, stylesheets, preloaded fonts).
//   3. Font budgets & hygiene (count, total/file bytes, allowed formats, @font-face font-display,
//      external font blocking, optional unreferenced-font detection).
//   4. Source-map blocking (forbidSourceMaps) and allowed-host scanning across HTML, CSS, JS, SVG,
//      JSON, and XML build outputs with zero-ReDoS linear-time scanners.
//
// Usage:
//   node build-budget.mjs --config <path> --dir <dist> [--out <dir>] [--gzip] [--brotli] [--json]
//
// Exit codes:
//   0 = all configured build, font, source-map, and allowed-host budgets passed
//   1 = one or more budget or policy violations
//   2 = operational/config/filesystem error (bad CLI/config, empty/missing/symlinked --dir,
//       symlink or special file inside --dir, oversized file, invalid JSON, output write error)
import { closeSync, constants as fsConstants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { safeReadRegularFileNoFollow, writeFileAtomic, writeJsonAtomic } from "./lib/atomic-io.mjs";

export const CHECK_NAME = "build-budget";
export const SCHEMA_VERSION = 1;
export const MAX_CONFIG_BYTES = 1024 * 1024; // 1 MiB
export const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB
export const MAX_TOTAL_READ_BYTES = 256 * 1024 * 1024; // 256 MiB cumulative buffered read cap
export const MAX_TEXT_SCAN_BYTES = 5 * 1024 * 1024; // 5 MiB per scanned HTML/CSS/JS/XML file
export const MAX_SCAN_FILES = 10_000;
export const MAX_SCAN_DEPTH = 64;
export const MAX_RULES = 200;
export const MAX_GLOB_LENGTH = 256;

export const ASSET_CATEGORIES = Object.freeze([
  "js",
  "css",
  "html",
  "font",
  "image",
  "media",
  "json",
  "wasm",
  "other",
]);

const EXT_TO_CATEGORY = Object.freeze({
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".css": "css",
  ".html": "html",
  ".htm": "html",
  ".woff2": "font",
  ".woff": "font",
  ".ttf": "font",
  ".otf": "font",
  ".eot": "font",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".avif": "image",
  ".gif": "image",
  ".svg": "image",
  ".ico": "image",
  ".bmp": "image",
  ".jxl": "image",
  ".mp4": "media",
  ".webm": "media",
  ".mov": "media",
  ".mp3": "media",
  ".wav": "media",
  ".ogg": "media",
  ".m4a": "media",
  ".m4v": "media",
  ".json": "json",
  ".webmanifest": "json",
  ".wasm": "wasm",
});

export const VALID_FONT_FORMATS = Object.freeze(["woff2", "woff", "ttf", "otf", "eot"]);
export const VALID_FONT_DISPLAY_VALUES = Object.freeze(["auto", "block", "swap", "fallback", "optional"]);
export const DEFAULT_HOST_SCAN_EXTENSIONS = Object.freeze([
  ".html",
  ".htm",
  ".css",
  ".js",
  ".mjs",
  ".cjs",
  ".svg",
  ".json",
  ".webmanifest",
  ".xml",
]);

const STANDARD_NAMESPACE_HOSTS = new Set([
  "www.w3.org",
  "w3.org",
  "schema.org",
  "www.schema.org",
  "www.sitemaps.org",
  "sitemaps.org",
  "ogp.me",
  "purl.org",
  "xmlns.com",
  "ns.adobe.com",
  "www.google.com",
]);

const TOP_LEVEL_KEYS = new Set([
  "schemaVersion",
  "ignorePaths",
  "allowEmptyDir",
  "forbidSourceMaps",
  "totals",
  "categories",
  "initialPayload",
  "fonts",
  "allowedHosts",
  "rules",
]);
const SIZE_BUDGET_KEYS = new Set([
  "maxTotalBytes",
  "maxTotalGzipBytes",
  "maxTotalBrotliBytes",
  "maxFileBytes",
  "maxFileGzipBytes",
  "maxFileBrotliBytes",
  "maxFiles",
]);
const INITIAL_PAYLOAD_KEYS = new Set([
  "maxJsBytes",
  "maxJsGzipBytes",
  "maxJsBrotliBytes",
  "maxCssBytes",
  "maxCssGzipBytes",
  "maxCssBrotliBytes",
  "maxFontBytes",
  "maxTotalBytes",
  "maxTotalGzipBytes",
  "maxTotalBrotliBytes",
  "maxScripts",
  "maxStylesheets",
]);
const FONT_KEYS = new Set([
  "maxFiles",
  "maxTotalBytes",
  "maxTotalGzipBytes",
  "maxFileBytes",
  "allowedFormats",
  "requireFontDisplay",
  "forbidExternalFonts",
  "forbidUnreferenced",
]);
const ALLOWED_HOSTS_KEYS = new Set([
  "hosts",
  "forbidHttp",
  "allowProtocolRelative",
  "checkAnchorLinks",
  "scanScripts",
  "ignoreNamespaceHosts",
  "extensions",
]);
const RULE_KEYS = new Set(["name", "match", ...SIZE_BUDGET_KEYS]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const EXT_RE = /^\.[a-z0-9]{1,16}$/;
const RULE_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const UTF8_LENIENT = new TextDecoder("utf-8", { fatal: false });
const VALIDATED_CONFIG = Symbol("build-budget-validated-config");

const USAGE = `Usage:
  node build-budget.mjs --config <path> --dir <dist> [--out <dir>] [--gzip] [--brotli] [--json]`;

export class BuildBudgetError extends Error {
  constructor(message, { code = "BUILD_BUDGET_ERROR" } = {}) {
    super(message);
    this.name = "BuildBudgetError";
    this.code = code;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function assertAllowedKeys(obj, allowed, context) {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key) || !allowed.has(key)) {
      throw new BuildBudgetError(`${context}: unknown or disallowed field "${key}"`);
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
    throw new BuildBudgetError("Invalid file path.");
  }
  const resolvedTarget = path.resolve(targetPath);
  const resolvedAnchor = anchorDir ? path.resolve(anchorDir) : trustedStartAnchor(resolvedTarget);
  if (anchorDir && !isWithinBase(resolvedAnchor, resolvedTarget)) {
    throw new BuildBudgetError(`Path escapes base directory: ${targetPath}`);
  }
  if (anchorDir) {
    let anchorStat;
    try {
      anchorStat = lstatSync(resolvedAnchor);
    } catch (err) {
      throw new BuildBudgetError(`Base directory is unreadable: ${resolvedAnchor} (${err?.code ?? err?.message})`);
    }
    if (anchorStat.isSymbolicLink() || !anchorStat.isDirectory()) {
      throw new BuildBudgetError(`Base directory must be a real directory (not a symlink): ${resolvedAnchor}`);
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
      throw new BuildBudgetError(`Refusing to follow symbolic link: ${cur}`);
    }
    if (i < parts.length - 1 && !st.isDirectory()) {
      throw new BuildBudgetError(`Parent path is not a directory: ${cur}`);
    }
  }
  return resolvedTarget;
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
        throw new BuildBudgetError(`Output directory must be a real directory (not a symlink): ${cur}`);
      }
    }
  }
  const finalStat = lstatSync(resolvedDir);
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new BuildBudgetError(`Output directory must be a real directory (not a symlink): ${resolvedDir}`);
  }
  return resolvedDir;
}

function assertSafeOutputTarget(dirPath, fileName) {
  const targetPath = path.join(dirPath, fileName);
  try {
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new BuildBudgetError(`Refusing to overwrite non-regular output path: ${targetPath}`);
    }
  } catch (err) {
    if (err instanceof BuildBudgetError) throw err;
    if (err?.code !== "ENOENT") throw err;
  }
  return targetPath;
}

function readConfigJson(configPath) {
  const resolved = assertNoSymlinkSegments(null, configPath, { allowMissing: false });
  const res = safeReadRegularFileNoFollow(resolved, MAX_CONFIG_BYTES);
  if (!res.exists) throw new BuildBudgetError(`Build budget config does not exist: ${resolved}`);
  if (!res.ok) throw new BuildBudgetError(`Cannot read build budget config (${resolved}): ${res.error}`);
  let text;
  try {
    text = UTF8_STRICT.decode(res.buffer);
  } catch {
    throw new BuildBudgetError(`Build budget config is not valid UTF-8: ${resolved}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new BuildBudgetError(`Build budget config is not valid JSON (${resolved}): ${err.message}`);
  }
}

// -----------------------------------------------------------------------------
// Hostname matching & linear-time glob matching

export function normalizeHostname(raw) {
  if (typeof raw !== "string") return "";
  let host = raw.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  while (host.endsWith(".")) host = host.slice(0, -1);
  return host;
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
  return trimmed.split(".").every((label) => HOST_LABEL_RE.test(label));
}

export function matchAllowedHost(hostname, allowedPatterns) {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  for (const rawPattern of allowedPatterns) {
    const pattern = rawPattern.trim().toLowerCase();
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1);
      if (host.length > suffix.length && host.endsWith(suffix)) return true;
    } else if (host === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic DP glob matcher supporting `*` (non-slash), `**` (any chars including `/`),
 * and `?` (single non-slash char) in O(P * S) time with zero regex backtracking.
 */
export function matchGlob(pattern, value) {
  if (typeof pattern !== "string" || typeof value !== "string") return false;
  if (pattern.length > MAX_GLOB_LENGTH || value.length > 4096) return false;

  // Tokenize pattern into literal chars, '?', '*', '**' (with optional trailing '/' only at segment start)
  const tokens = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        const atSegmentStart = i === 0 || pattern[i - 1] === "/";
        while (pattern[i + 1] === "*") i += 1;
        if (atSegmentStart && pattern[i + 1] === "/") {
          tokens.push("**/");
          i += 1;
        } else {
          tokens.push("**");
        }
      } else {
        tokens.push("*");
      }
    } else if (ch === "?") {
      tokens.push("?");
    } else {
      tokens.push(ch);
    }
  }

  const m = tokens.length;
  const n = value.length;
  let prev = new Uint8Array(n + 1);
  let curr = new Uint8Array(n + 1);
  prev[0] = 1;

  for (let i = 1; i <= m; i += 1) {
    curr.fill(0);
    const tok = tokens[i - 1];
    if (tok === "**") {
      curr[0] = prev[0];
      for (let j = 1; j <= n; j += 1) {
        curr[j] = prev[j] || curr[j - 1] ? 1 : 0;
      }
    } else if (tok === "**/") {
      // '**/' matches zero directory segments OR any prefix ending at '/'.
      curr[0] = prev[0];
      let seenPrev = prev[0] === 1;
      for (let j = 1; j <= n; j += 1) {
        if (prev[j]) {
          curr[j] = 1;
          seenPrev = true;
        } else if (seenPrev && value[j - 1] === "/") {
          curr[j] = 1;
        }
      }
    } else if (tok === "*") {
      curr[0] = prev[0];
      for (let j = 1; j <= n; j += 1) {
        if (prev[j]) {
          curr[j] = 1;
        } else if (curr[j - 1] && value[j - 1] !== "/") {
          curr[j] = 1;
        }
      }
    } else if (tok === "?") {
      for (let j = 1; j <= n; j += 1) {
        if (prev[j - 1] && value[j - 1] !== "/") curr[j] = 1;
      }
    } else {
      for (let j = 1; j <= n; j += 1) {
        if (prev[j - 1] && value[j - 1] === tok) curr[j] = 1;
      }
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[n] === 1;
}

// -----------------------------------------------------------------------------
// Config validation

function validateNonNegInt(val, context) {
  if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 0) {
    throw new BuildBudgetError(`${context} must be a non-negative integer`);
  }
  return val;
}

function validateSizeBudgetBlock(raw, context) {
  if (!isPlainObject(raw)) throw new BuildBudgetError(`${context} must be a JSON object`);
  assertAllowedKeys(raw, SIZE_BUDGET_KEYS, context);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = validateNonNegInt(v, `${context}.${k}`);
  }
  return out;
}

function validateRelativePattern(raw, context) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new BuildBudgetError(`${context} must be a non-empty relative path or glob`);
  }
  const norm = raw.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (norm.length > MAX_GLOB_LENGTH || norm.includes("\0") || norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) {
    throw new BuildBudgetError(`${context}: invalid relative pattern "${raw}"`);
  }
  if (norm.split("/").some((seg) => seg === "..")) {
    throw new BuildBudgetError(`${context}: pattern must not contain ".." ("${raw}")`);
  }
  return norm;
}

function validateHostList(raw, context) {
  if (!Array.isArray(raw)) {
    throw new BuildBudgetError(`${context} must be an array of hostnames or *.domain patterns`);
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!isValidHostPattern(item)) {
      throw new BuildBudgetError(`${context}: invalid host pattern "${String(item)}"`);
    }
    const norm = item.trim().toLowerCase();
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function validateConfig(raw) {
  if (!isPlainObject(raw)) {
    throw new BuildBudgetError("Build budget config must be a JSON object");
  }
  assertAllowedKeys(raw, TOP_LEVEL_KEYS, "config");

  const schemaVersion = raw.schemaVersion ?? SCHEMA_VERSION;
  if (schemaVersion !== SCHEMA_VERSION) {
    throw new BuildBudgetError(`config.schemaVersion must be ${SCHEMA_VERSION}`);
  }

  const allowEmptyDir = raw.allowEmptyDir ?? false;
  if (typeof allowEmptyDir !== "boolean") {
    throw new BuildBudgetError("config.allowEmptyDir must be a boolean");
  }

  const forbidSourceMaps = raw.forbidSourceMaps ?? false;
  if (typeof forbidSourceMaps !== "boolean") {
    throw new BuildBudgetError("config.forbidSourceMaps must be a boolean");
  }

  const ignorePaths = [];
  if (raw.ignorePaths !== undefined) {
    if (!Array.isArray(raw.ignorePaths)) {
      throw new BuildBudgetError("config.ignorePaths must be an array of relative paths or globs");
    }
    for (let i = 0; i < raw.ignorePaths.length; i += 1) {
      ignorePaths.push(validateRelativePattern(raw.ignorePaths[i], `config.ignorePaths[${i}]`));
    }
  }

  const totals = raw.totals !== undefined ? validateSizeBudgetBlock(raw.totals, "config.totals") : {};

  const categories = {};
  if (raw.categories !== undefined) {
    if (!isPlainObject(raw.categories)) {
      throw new BuildBudgetError("config.categories must be a JSON object");
    }
    assertAllowedKeys(raw.categories, new Set(ASSET_CATEGORIES), "config.categories");
    for (const [cat, block] of Object.entries(raw.categories)) {
      categories[cat] = validateSizeBudgetBlock(block, `config.categories.${cat}`);
    }
  }

  const initialPayload = {};
  if (raw.initialPayload !== undefined) {
    if (!isPlainObject(raw.initialPayload)) {
      throw new BuildBudgetError("config.initialPayload must be a JSON object");
    }
    assertAllowedKeys(raw.initialPayload, INITIAL_PAYLOAD_KEYS, "config.initialPayload");
    for (const [k, v] of Object.entries(raw.initialPayload)) {
      initialPayload[k] = validateNonNegInt(v, `config.initialPayload.${k}`);
    }
  }

  let fonts = null;
  if (raw.fonts !== undefined) {
    if (!isPlainObject(raw.fonts)) {
      throw new BuildBudgetError("config.fonts must be a JSON object");
    }
    assertAllowedKeys(raw.fonts, FONT_KEYS, "config.fonts");
    fonts = {};
    for (const key of ["maxFiles", "maxTotalBytes", "maxTotalGzipBytes", "maxFileBytes"]) {
      if (raw.fonts[key] !== undefined) {
        fonts[key] = validateNonNegInt(raw.fonts[key], `config.fonts.${key}`);
      }
    }
    if (raw.fonts.allowedFormats !== undefined) {
      if (!Array.isArray(raw.fonts.allowedFormats) || raw.fonts.allowedFormats.length === 0) {
        throw new BuildBudgetError("config.fonts.allowedFormats must be a non-empty array");
      }
      const fmts = [];
      for (const fmt of raw.fonts.allowedFormats) {
        if (typeof fmt !== "string") throw new BuildBudgetError("config.fonts.allowedFormats entries must be strings");
        const clean = fmt.trim().toLowerCase().replace(/^\./, "");
        if (!VALID_FONT_FORMATS.includes(clean)) {
          throw new BuildBudgetError(`config.fonts.allowedFormats: unsupported format "${fmt}"`);
        }
        if (!fmts.includes(clean)) fmts.push(clean);
      }
      fonts.allowedFormats = fmts;
    }
    if (raw.fonts.requireFontDisplay !== undefined) {
      if (!Array.isArray(raw.fonts.requireFontDisplay) || raw.fonts.requireFontDisplay.length === 0) {
        throw new BuildBudgetError("config.fonts.requireFontDisplay must be a non-empty array of font-display values");
      }
      const vals = [];
      for (const d of raw.fonts.requireFontDisplay) {
        if (typeof d !== "string") throw new BuildBudgetError("config.fonts.requireFontDisplay entries must be strings");
        const clean = d.trim().toLowerCase();
        if (!VALID_FONT_DISPLAY_VALUES.includes(clean)) {
          throw new BuildBudgetError(`config.fonts.requireFontDisplay: invalid value "${d}"`);
        }
        if (!vals.includes(clean)) vals.push(clean);
      }
      fonts.requireFontDisplay = vals;
    }
    if (raw.fonts.forbidExternalFonts !== undefined) {
      if (typeof raw.fonts.forbidExternalFonts !== "boolean") {
        throw new BuildBudgetError("config.fonts.forbidExternalFonts must be a boolean");
      }
      fonts.forbidExternalFonts = raw.fonts.forbidExternalFonts;
    }
    if (raw.fonts.forbidUnreferenced !== undefined) {
      if (typeof raw.fonts.forbidUnreferenced !== "boolean") {
        throw new BuildBudgetError("config.fonts.forbidUnreferenced must be a boolean");
      }
      fonts.forbidUnreferenced = raw.fonts.forbidUnreferenced;
    }
  }

  let allowedHosts = null;
  if (raw.allowedHosts !== undefined) {
    if (Array.isArray(raw.allowedHosts)) {
      allowedHosts = {
        hosts: validateHostList(raw.allowedHosts, "config.allowedHosts"),
        forbidHttp: true,
        allowProtocolRelative: false,
        checkAnchorLinks: false,
        scanScripts: true,
        ignoreNamespaceHosts: true,
        extensions: [...DEFAULT_HOST_SCAN_EXTENSIONS],
      };
    } else if (isPlainObject(raw.allowedHosts)) {
      assertAllowedKeys(raw.allowedHosts, ALLOWED_HOSTS_KEYS, "config.allowedHosts");
      const hosts = validateHostList(raw.allowedHosts.hosts ?? [], "config.allowedHosts.hosts");
      const forbidHttp = raw.allowedHosts.forbidHttp ?? true;
      const allowProtocolRelative = raw.allowedHosts.allowProtocolRelative ?? false;
      const checkAnchorLinks = raw.allowedHosts.checkAnchorLinks ?? false;
      const scanScripts = raw.allowedHosts.scanScripts ?? true;
      const ignoreNamespaceHosts = raw.allowedHosts.ignoreNamespaceHosts ?? true;
      for (const [k, v] of [
        ["forbidHttp", forbidHttp],
        ["allowProtocolRelative", allowProtocolRelative],
        ["checkAnchorLinks", checkAnchorLinks],
        ["scanScripts", scanScripts],
        ["ignoreNamespaceHosts", ignoreNamespaceHosts],
      ]) {
        if (typeof v !== "boolean") throw new BuildBudgetError(`config.allowedHosts.${k} must be a boolean`);
      }
      let extensions = [...DEFAULT_HOST_SCAN_EXTENSIONS];
      if (raw.allowedHosts.extensions !== undefined) {
        if (!Array.isArray(raw.allowedHosts.extensions) || raw.allowedHosts.extensions.length === 0) {
          throw new BuildBudgetError("config.allowedHosts.extensions must be a non-empty array of .ext strings");
        }
        extensions = [];
        for (const ext of raw.allowedHosts.extensions) {
          if (typeof ext !== "string" || !EXT_RE.test(ext.trim().toLowerCase())) {
            throw new BuildBudgetError(`config.allowedHosts.extensions: invalid extension "${String(ext)}"`);
          }
          const clean = ext.trim().toLowerCase();
          if (!extensions.includes(clean)) extensions.push(clean);
        }
      }
      allowedHosts = {
        hosts,
        forbidHttp,
        allowProtocolRelative,
        checkAnchorLinks,
        scanScripts,
        ignoreNamespaceHosts,
        extensions,
      };
    } else {
      throw new BuildBudgetError("config.allowedHosts must be an array or an object");
    }
  }

  const rules = [];
  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules) || raw.rules.length > MAX_RULES) {
      throw new BuildBudgetError(`config.rules must be an array of at most ${MAX_RULES} rules`);
    }
    const seenNames = new Set();
    for (let i = 0; i < raw.rules.length; i += 1) {
      const r = raw.rules[i];
      const ctx = `config.rules[${i}]`;
      if (!isPlainObject(r)) throw new BuildBudgetError(`${ctx} must be an object`);
      assertAllowedKeys(r, RULE_KEYS, ctx);
      if (typeof r.name !== "string" || !RULE_NAME_RE.test(r.name)) {
        throw new BuildBudgetError(`${ctx}.name must match ${RULE_NAME_RE}`);
      }
      if (seenNames.has(r.name)) throw new BuildBudgetError(`${ctx}: duplicate rule name "${r.name}"`);
      seenNames.add(r.name);
      const match = validateRelativePattern(r.match, `${ctx}.match`);
      const limits = {};
      for (const k of SIZE_BUDGET_KEYS) {
        if (r[k] !== undefined) limits[k] = validateNonNegInt(r[k], `${ctx}.${k}`);
      }
      if (Object.keys(limits).length === 0) {
        throw new BuildBudgetError(`${ctx}: rule "${r.name}" must define at least one budget limit`);
      }
      rules.push({ name: r.name, match, limits });
    }
  }

  const hasAnyCheck =
    forbidSourceMaps ||
    Object.keys(totals).length > 0 ||
    Object.values(categories).some((c) => Object.keys(c).length > 0) ||
    Object.keys(initialPayload).length > 0 ||
    (fonts !== null && Object.keys(fonts).length > 0) ||
    allowedHosts !== null ||
    rules.length > 0;
  if (!hasAnyCheck) {
    throw new BuildBudgetError("Build budget config must enable at least one check or threshold");
  }

  const validated = {
    schemaVersion,
    ignorePaths,
    allowEmptyDir,
    forbidSourceMaps,
    totals,
    categories,
    initialPayload,
    fonts,
    allowedHosts,
    rules,
  };
  Object.defineProperty(validated, VALIDATED_CONFIG, { value: true });
  return validated;
}

export function loadConfig(configPath) {
  return validateConfig(readConfigJson(configPath));
}

// -----------------------------------------------------------------------------
// Linear-time CSS, HTML, and text URL scanners (zero ReDoS)

function decodeCssEscape(text, slashIdx) {
  const len = text.length;
  if (slashIdx + 1 >= len) return { ch: "", next: len };
  const nextCh = text[slashIdx + 1];
  if (nextCh === "\n" || nextCh === "\f") return { ch: "", next: slashIdx + 2 };
  if (nextCh === "\r") return { ch: "", next: text[slashIdx + 2] === "\n" ? slashIdx + 3 : slashIdx + 2 };
  let hexEnd = slashIdx + 1;
  while (hexEnd < len && hexEnd < slashIdx + 7 && /[0-9a-fA-F]/.test(text[hexEnd])) hexEnd += 1;
  if (hexEnd > slashIdx + 1) {
    const cp = Number.parseInt(text.slice(slashIdx + 1, hexEnd), 16);
    let next = hexEnd;
    if (next < len && (text[next] === " " || text[next] === "\t" || text[next] === "\n" || text[next] === "\f")) {
      next += 1;
    } else if (next < len && text[next] === "\r") {
      next += text[next + 1] === "\n" ? 2 : 1;
    }
    const ch = cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : "\uFFFD";
    return { ch, next };
  }
  return { ch: nextCh, next: slashIdx + 2 };
}

function isValidCssEscape(text, idx) {
  if (idx + 1 >= text.length) return false;
  const next = text[idx + 1];
  return next !== "\n" && next !== "\r" && next !== "\f";
}

function isCssIdentChar(ch) {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 45 || // -
    code === 95 || // _
    code >= 0x80
  );
}

function isCssIdentStart(text, idx) {
  if (idx >= text.length) return false;
  const ch = text[idx];
  const code = ch.charCodeAt(0);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code >= 0x80) return true;
  if (ch === "\\") return isValidCssEscape(text, idx);
  if (ch === "-") {
    const n1 = text[idx + 1];
    if (!n1) return false;
    const c1 = n1.charCodeAt(0);
    if ((c1 >= 65 && c1 <= 90) || (c1 >= 97 && c1 <= 122) || c1 === 95 || c1 === 45 || c1 >= 0x80) return true;
    return n1 === "\\" && isValidCssEscape(text, idx + 1);
  }
  return false;
}

function readCssIdent(text, startIdx) {
  const len = text.length;
  let i = startIdx;
  let value = "";
  while (i < len) {
    const ch = text[i];
    if (isCssIdentChar(ch)) {
      value += ch;
      i += 1;
    } else if (ch === "\\" && isValidCssEscape(text, i)) {
      const dec = decodeCssEscape(text, i);
      value += dec.ch;
      i = dec.next;
    } else {
      break;
    }
  }
  return { value, next: i };
}

function readCssString(text, startIdx) {
  const len = text.length;
  const q = text[startIdx];
  let i = startIdx + 1;
  let value = "";
  while (i < len) {
    const ch = text[i];
    if (ch === q) {
      i += 1;
      break;
    }
    if (ch === "\n" || ch === "\r" || ch === "\f") {
      // CSS Syntax Level 3 §4.3.5: unescaped newline terminates string as <bad-string-token>
      break;
    }
    if (ch === "\\") {
      const dec = decodeCssEscape(text, i);
      value += dec.ch;
      i = dec.next;
      continue;
    }
    value += ch;
    i += 1;
  }
  return { value, next: i };
}

function readCssUnquotedUrl(text, startIdx) {
  // CSS Syntax Level 3 §4.3.6 & §4.3.14: unquoted <url-token> treats '/*' as literal text
  // and consumes bad-url remnants through the next unescaped ')' or EOF.
  const len = text.length;
  let i = startIdx;
  while (i < len && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r" || text[i] === "\f")) {
    i += 1;
  }
  let value = "";
  let bad = false;
  while (i < len) {
    const ch = text[i];
    if (ch === ")") {
      i += 1;
      break;
    }
    if (!bad) {
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
        while (
          i < len &&
          (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r" || text[i] === "\f")
        ) {
          i += 1;
        }
        if (i < len && text[i] === ")") {
          i += 1;
          break;
        }
        bad = true;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "(" || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) {
        bad = true;
        i += 1;
        continue;
      }
      if (ch === "\\") {
        if (isValidCssEscape(text, i)) {
          const dec = decodeCssEscape(text, i);
          value += dec.ch;
          i = dec.next;
        } else {
          bad = true;
          i += 1;
        }
        continue;
      }
      value += ch;
      i += 1;
    } else {
      if (ch === "\\" && isValidCssEscape(text, i)) {
        i = decodeCssEscape(text, i).next;
        continue;
      }
      i += 1;
    }
  }
  return { value: value.trim(), next: i };
}

function tokenizeCss(css) {
  const tokens = [];
  const len = css.length;
  let i = 0;
  while (i < len) {
    const ch = css[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      i += 1;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const str = readCssString(css, i);
      tokens.push({ type: "string", value: str.value });
      i = str.next;
      continue;
    }
    if (ch === "@" && isCssIdentStart(css, i + 1)) {
      const ident = readCssIdent(css, i + 1);
      tokens.push({ type: "at-keyword", value: ident.value.toLowerCase() });
      i = ident.next;
      continue;
    }
    if (isCssIdentStart(css, i)) {
      const ident = readCssIdent(css, i);
      if (css[ident.next] === "(") {
        const fnName = ident.value.toLowerCase();
        if (fnName === "url") {
          let j = ident.next + 1;
          while (j < len && (css[j] === " " || css[j] === "\t" || css[j] === "\n" || css[j] === "\r" || css[j] === "\f")) {
            j += 1;
          }
          if (j < len && (css[j] === '"' || css[j] === "'")) {
            tokens.push({ type: "function", value: "url" });
            i = ident.next + 1;
          } else {
            const u = readCssUnquotedUrl(css, ident.next + 1);
            if (u.value) tokens.push({ type: "url", value: u.value });
            i = u.next;
          }
        } else {
          tokens.push({ type: "function", value: fnName });
          i = ident.next + 1;
        }
      } else {
        tokens.push({ type: "ident", value: ident.value });
        i = ident.next;
      }
      continue;
    }
    if (ch === "{") tokens.push({ type: "lbrace", value: "{" });
    else if (ch === "}") tokens.push({ type: "rbrace", value: "}" });
    else if (ch === "(") tokens.push({ type: "lparen", value: "(" });
    else if (ch === ")") tokens.push({ type: "rparen", value: ")" });
    else if (ch === ":") tokens.push({ type: "colon", value: ":" });
    else if (ch === ";") tokens.push({ type: "semicolon", value: ";" });
    else if (ch === "!") tokens.push({ type: "bang", value: "!" });
    i += 1;
  }
  return tokens;
}

function readCssUrlFromTokens(tokens, idx) {
  const tok = tokens[idx];
  if (!tok) return null;
  if (tok.type === "url") {
    return { url: tok.value, next: idx + 1 };
  }
  if (tok.type === "function" && tok.value === "url") {
    const strTok = tokens[idx + 1];
    let j = idx + 1;
    let depth = 1;
    let url = "";
    if (strTok && strTok.type === "string") {
      url = strTok.value.trim();
      j = idx + 2;
    }
    while (j < tokens.length && depth > 0) {
      if (tokens[j].type === "function" || tokens[j].type === "lparen") depth += 1;
      else if (tokens[j].type === "rparen") depth -= 1;
      j += 1;
    }
    return { url, next: j };
  }
  return null;
}

function readCssImageSetFromTokens(tokens, idx) {
  const urls = [];
  let j = idx + 1;
  let depth = 1;
  while (j < tokens.length && depth > 0) {
    const tok = tokens[j];
    if (tok.type === "url" || (tok.type === "function" && tok.value === "url")) {
      const parsed = readCssUrlFromTokens(tokens, j);
      if (parsed?.url) urls.push(parsed.url);
      j = parsed ? parsed.next : j + 1;
      continue;
    }
    if (tok.type === "string" && depth === 1) {
      const trimmed = tok.value.trim();
      if (trimmed) urls.push(trimmed);
      j += 1;
      continue;
    }
    if (tok.type === "function" || tok.type === "lparen") depth += 1;
    else if (tok.type === "rparen") depth -= 1;
    j += 1;
  }
  return { urls, next: j };
}

export function scanCssDocument(rawCss) {
  const tokens = tokenizeCss(rawCss);
  const urls = [];
  const imports = [];
  const fontFaces = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];

    if (tok.type === "at-keyword" && tok.value === "import") {
      const nextTok = tokens[i + 1];
      if (nextTok?.type === "string") {
        const val = nextTok.value.trim();
        if (val) {
          imports.push(val);
          urls.push(val);
        }
        i += 2;
        continue;
      }
      const urlRes = readCssUrlFromTokens(tokens, i + 1);
      if (urlRes) {
        if (urlRes.url) {
          imports.push(urlRes.url);
          urls.push(urlRes.url);
        }
        i = urlRes.next;
        continue;
      }
      i += 1;
      continue;
    }

    if (tok.type === "at-keyword" && tok.value === "font-face") {
      let braceIdx = i + 1;
      while (braceIdx < tokens.length && tokens[braceIdx].type !== "lbrace" && tokens[braceIdx].type !== "semicolon") {
        braceIdx += 1;
      }
      if (braceIdx >= tokens.length || tokens[braceIdx].type !== "lbrace") {
        i = braceIdx + 1;
        continue;
      }
      let endIdx = braceIdx + 1;
      let depth = 1;
      while (endIdx < tokens.length && depth > 0) {
        if (tokens[endIdx].type === "lbrace") depth += 1;
        else if (tokens[endIdx].type === "rbrace") depth -= 1;
        endIdx += 1;
      }
      const blockEnd = depth === 0 ? endIdx - 1 : endIdx;

      let fontFamily = null;
      let fontDisplay = null;
      const srcUrls = [];

      let dStart = braceIdx + 1;
      let paren = 0;
      for (let k = braceIdx + 1; k <= blockEnd; k += 1) {
        const t = k < blockEnd ? tokens[k] : { type: "semicolon" };
        if (t.type === "function" || t.type === "lparen") paren += 1;
        else if (t.type === "rparen" && paren > 0) paren -= 1;
        else if (t.type === "semicolon" && paren === 0) {
          let colonIdx = -1;
          for (let c = dStart; c < k; c += 1) {
            if (tokens[c].type === "colon") {
              colonIdx = c;
              break;
            }
          }
          if (colonIdx > dStart) {
            let prop = null;
            for (let p = dStart; p < colonIdx; p += 1) {
              if (tokens[p].type === "ident") {
                prop = tokens[p].value.toLowerCase();
                break;
              }
            }
            if (prop === "font-family") {
              const famParts = [];
              for (let v = colonIdx + 1; v < k && tokens[v].type !== "bang"; v += 1) {
                if (tokens[v].type === "string" || tokens[v].type === "ident") famParts.push(tokens[v].value);
              }
              if (famParts.length > 0) fontFamily = famParts.join(" ");
            } else if (prop === "font-display") {
              for (let v = colonIdx + 1; v < k && tokens[v].type !== "bang"; v += 1) {
                if (tokens[v].type === "ident") {
                  fontDisplay = tokens[v].value.toLowerCase();
                  break;
                }
              }
            } else if (prop === "src") {
              let v = colonIdx + 1;
              while (v < k) {
                const u = readCssUrlFromTokens(tokens, v);
                if (u) {
                  if (u.url) {
                    srcUrls.push(u.url);
                    urls.push(u.url);
                  }
                  v = u.next;
                } else {
                  v += 1;
                }
              }
            }
          }
          dStart = k + 1;
        }
      }

      fontFaces.push({ fontFamily, fontDisplay, srcUrls });
      i = endIdx;
      continue;
    }

    if (tok.type === "url" || (tok.type === "function" && tok.value === "url")) {
      const urlRes = readCssUrlFromTokens(tokens, i);
      if (urlRes?.url) urls.push(urlRes.url);
      i = urlRes ? urlRes.next : i + 1;
      continue;
    }

    if (tok.type === "function" && (tok.value === "image-set" || tok.value === "-webkit-image-set")) {
      const setRes = readCssImageSetFromTokens(tokens, i);
      for (const u of setRes.urls) urls.push(u);
      i = setRes.next;
      continue;
    }

    i += 1;
  }

  return { urls, imports, fontFaces };
}

function parseSrcsetUrls(srcset) {
  const out = [];
  if (typeof srcset !== "string") return out;
  // WHATWG HTML §4.8.4.3.7 srcset candidate tokenizer (linear time):
  //   1. Skip leading ASCII whitespace and commas.
  //   2. Read URL up to ASCII whitespace. If the URL ends with ",", strip trailing commas (empty descriptor).
  //   3. Otherwise, skip descriptor tokens (non-nested `in parens` boolean state) up to the next ",".
  const len = srcset.length;
  let i = 0;
  while (i < len) {
    while (i < len && /[\t\n\f\r ,]/.test(srcset[i])) i += 1;
    if (i >= len) break;
    const urlStart = i;
    while (i < len && !/[\t\n\f\r ]/.test(srcset[i])) i += 1;
    let url = srcset.slice(urlStart, i);
    if (url.endsWith(",")) {
      while (url.endsWith(",")) url = url.slice(0, -1);
      if (url) out.push(url);
      continue;
    }
    if (url) out.push(url);
    // Skip descriptor up to next comma (ignoring commas while in parens; '(' does not nest per spec)
    let inParens = false;
    while (i < len) {
      const ch = srcset[i];
      if (inParens) {
        if (ch === ")") inParens = false;
      } else if (ch === "(") {
        inParens = true;
      } else if (ch === ",") {
        i += 1;
        break;
      }
      i += 1;
    }
  }
  return out;
}

const NON_RESOURCE_LINK_RELS = new Set([
  "canonical",
  "alternate",
  "author",
  "bookmark",
  "external",
  "help",
  "license",
  "me",
  "next",
  "nofollow",
  "noopener",
  "noreferrer",
  "prev",
  "privacy-policy",
  "search",
  "tag",
  "terms-of-service",
]);

const HTML_NAMED_ENTITIES = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  colon: ":",
  sol: "/",
  bsol: "\\",
  period: ".",
  num: "#",
  quest: "?",
  equals: "=",
  semi: ";",
  tab: "\t",
  newline: "\n",
  nbsp: "\u00a0",
  lsqb: "[",
  lbrack: "[",
  rsqb: "]",
  rbrack: "]",
  percnt: "%",
  commat: "@",
  excl: "!",
  dollar: "$",
  lpar: "(",
  rpar: ")",
  ast: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  lowbar: "_",
  lcub: "{",
  lbrace: "{",
  rcub: "}",
  rbrace: "}",
  verbar: "|",
  vert: "|",
  hat: "^",
  grave: "`",
  tilde: "~",
});

const HTML_LEGACY_NO_SEMI_LIST = Object.freeze(["quot", "nbsp", "amp", "lt", "gt"]);
const HTML_LEGACY_NO_SEMI_ENTITIES = new Set(HTML_LEGACY_NO_SEMI_LIST);

export function decodeHtmlEntities(input, { inAttribute = true } = {}) {
  if (typeof input !== "string" || !input.includes("&")) return input;
  let out = "";
  let i = 0;
  const len = input.length;
  while (i < len) {
    const amp = input.indexOf("&", i);
    if (amp === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, amp);
    let j = amp + 1;
    if (j < len && input[j] === "#") {
      j += 1;
      let base = 10;
      if (j < len && (input[j] === "x" || input[j] === "X")) {
        base = 16;
        j += 1;
      }
      const numStart = j;
      let cp = 0;
      while (j < len) {
        const code = input.charCodeAt(j);
        let digit = -1;
        if (code >= 48 && code <= 57) digit = code - 48;
        else if (base === 16 && code >= 65 && code <= 70) digit = code - 55;
        else if (base === 16 && code >= 97 && code <= 102) digit = code - 87;
        else break;
        if (cp <= 0x10ffff) cp = cp * base + digit;
        j += 1;
      }
      if (j > numStart) {
        if (j < len && input[j] === ";") j += 1;
        if (cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          out += String.fromCodePoint(cp);
          i = j;
          continue;
        }
      }
      out += "&";
      i = amp + 1;
      continue;
    }
    const nameStart = j;
    while (j < len && j - nameStart < 16 && /[A-Za-z0-9]/.test(input[j])) j += 1;
    if (j > nameStart) {
      const name = input.slice(nameStart, j).toLowerCase();
      if (j < len && input[j] === ";") {
        if (Object.hasOwn(HTML_NAMED_ENTITIES, name)) {
          out += HTML_NAMED_ENTITIES[name];
          i = j + 1;
          continue;
        }
      } else if (inAttribute && HTML_LEGACY_NO_SEMI_ENTITIES.has(name)) {
        // WHATWG HTML §13.2.5.73: legacy named entities decode without ';' in attributes
        // when not immediately followed by '=' or an ASCII alphanumeric character.
        const nextCh = j < len ? input[j] : "";
        if (!nextCh || (nextCh !== "=" && !/[A-Za-z0-9]/.test(nextCh))) {
          out += HTML_NAMED_ENTITIES[name];
          i = j;
          continue;
        }
      }
      if (!inAttribute) {
        // WHATWG HTML §13.2.5.73 Data state: legacy named entities decode as a prefix even before letters/'='
        let matchedLegacy = null;
        for (const legacy of HTML_LEGACY_NO_SEMI_LIST) {
          if (name.startsWith(legacy)) {
            matchedLegacy = legacy;
            break;
          }
        }
        if (matchedLegacy) {
          out += HTML_NAMED_ENTITIES[matchedLegacy];
          i = nameStart + matchedLegacy.length;
          continue;
        }
      }
    }
    out += "&";
    i = amp + 1;
  }
  return out;
}

const NON_SCRIPT_MIME_TYPES = new Set(["application/ld+json", "application/json", "text/template", "text/html"]);
const HTML_RAW_SKIP_TAGS = new Set(["title", "textarea", "xmp", "noembed", "noframes", "iframe"]);
const HTML_VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "keygen", "link", "menuitem", "meta", "param", "source", "track", "wbr",
]);
const HTML_NON_PUSHING_IN_BODY_TAGS = new Set([
  "html", "head", "body", "image", "basefont", "bgsound", "frame", "frameset", "isindex",
]);
const HTML_TABLE_ONLY_TAGS = new Set([
  "caption", "colgroup", "tbody", "td", "tfoot", "th", "thead", "tr",
]);
const HTML_TABLE_SCOPE_BOUNDARIES = new Set(["table", "template"]);
const HTML_TABLE_END_TAGS = new Set([
  "table", "caption", "colgroup", "tbody", "thead", "tfoot", "tr", "td", "th",
]);
const HTML_TABLE_SECTION_OR_META_TAGS = new Set(["caption", "colgroup", "tbody", "thead", "tfoot"]);
const HTML_TABLE_CELL_OR_META_TAGS = new Set(["td", "th", "caption", "colgroup"]);
const HTML_TR_OR_META_TAGS = new Set(["tr", "caption", "colgroup"]);
const HTML_TEMPLATE_TAG_SET = new Set(["template"]);
const HTML_CLOSES_P_TAGS = new Set([
  "address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hgroup", "hr", "li", "listing", "main", "menu", "nav", "ol", "p", "plaintext",
  "pre", "search", "section", "summary", "table", "ul", "xmp",
]);
const HTML_HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const HTML_GENERAL_SCOPE_BOUNDARIES = new Set([
  "applet", "caption", "marquee", "object", "table", "td", "template", "th",
]);
const HTML_P_SCOPE_BOUNDARIES = new Set([
  "applet", "button", "caption", "marquee", "object", "table", "td", "template", "th",
]);
const HTML_LIST_SCOPE_BOUNDARIES = new Set([
  "applet", "caption", "marquee", "object", "ol", "table", "td", "template", "th", "ul",
]);
const HTML_DL_SCOPE_BOUNDARIES = new Set([
  "applet", "caption", "dl", "marquee", "object", "table", "td", "template", "th",
]);
const HTML_P_TAG_SET = new Set(["p"]);
const HTML_LI_TAG_SET = new Set(["li"]);
const HTML_DD_DT_TAG_SET = new Set(["dd", "dt"]);
const HTML_BACKGROUND_ATTR_TAGS = new Set(["body", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const SVG_URL_PRESENTATION_ATTRS = new Set([
  "fill", "stroke", "filter", "mask", "clip-path",
  "marker", "marker-start", "marker-mid", "marker-end",
  "cursor", "shape-inside", "shape-subtract", "offset-path",
]);
const FOREIGN_ROOT_TAGS = new Set(["svg", "math"]);

function closeImplicitHtmlTag(openTags, targetSet, scopeBoundaries) {
  for (let idx = openTags.length - 1; idx >= 0; idx -= 1) {
    const t = openTags[idx];
    if (targetSet.has(t)) {
      openTags.length = idx;
      return true;
    }
    if (scopeBoundaries && scopeBoundaries.has(t)) return false;
  }
  return false;
}

function clearToTableContext(openTags) {
  for (let idx = openTags.length - 1; idx >= 0; idx -= 1) {
    if (HTML_TABLE_SCOPE_BOUNDARIES.has(openTags[idx])) {
      openTags.length = idx + 1;
      return;
    }
  }
}
const SVG_HTML_INTEGRATION_TAGS = new Set(["foreignobject", "desc", "title"]);
const MATH_TEXT_INTEGRATION_TAGS = new Set(["mi", "mo", "mn", "ms", "mtext"]);
const ANNOTATION_XML_HTML_ENCODINGS = new Set(["text/html", "application/xhtml+xml"]);
const FOREIGN_BREAKOUT_TAGS = new Set([
  "b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em",
  "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing",
  "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike",
  "sub", "sup", "table", "tt", "u", "ul", "var",
]);
const FOREIGN_BREAKOUT_END_TAGS = new Set(["p", "br"]);
const MAX_SRCDOC_DEPTH = 3;

function asciiLower(str) {
  // 1-to-1 length-preserving ASCII lowercase so UTF-16 indices match the original string
  // even when Unicode characters like U+0130 ('İ') expand under String.prototype.toLowerCase().
  return str.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

function findTagClose(html, fromPos) {
  // WHATWG HTML §13.2.5.32–38: ASCII whitespace only, leading '=' starts an attribute name,
  // and only skip '>' inside quotes that immediately follow '=' + optional ASCII whitespace.
  const len = html.length;
  let pos = fromPos;
  while (pos < len) {
    while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
    if (pos >= len) return -1;
    if (html[pos] === ">") return pos;
    if (html[pos] === "/") {
      pos += 1;
      continue;
    }
    if (html[pos] === "=") pos += 1;
    while (pos < len && !/[\t\n\f\r =/>]/.test(html[pos])) pos += 1;
    while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
    if (pos < len && html[pos] === "=") {
      pos += 1;
      while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
      if (pos < len && (html[pos] === '"' || html[pos] === "'")) {
        const q = html[pos];
        const qEnd = html.indexOf(q, pos + 1);
        if (qEnd === -1) return -1;
        pos = qEnd + 1;
      } else {
        while (pos < len && !/[\t\n\f\r >]/.test(html[pos])) pos += 1;
      }
    }
  }
  return -1;
}

function findHtmlEndTag(html, lowerHtml, tagName, fromPos) {
  const closeTag = `</${tagName}`;
  const len = html.length;
  let searchFrom = fromPos;
  while (searchFrom < len) {
    const candidate = lowerHtml.indexOf(closeTag, searchFrom);
    if (candidate === -1) return -1;
    const afterPos = candidate + closeTag.length;
    if (afterPos >= len || /[\t\n\f\r />]/.test(html[afterPos])) {
      return candidate;
    }
    searchFrom = afterPos;
  }
  return -1;
}

function nextNeedle(haystack, needle, cachedIdx, fromPos) {
  if (cachedIdx === -1) return -1;
  if (cachedIdx >= fromPos) return cachedIdx;
  return haystack.indexOf(needle, fromPos);
}

function findScriptEndTag(html, lowerHtml, fromPos) {
  // WHATWG HTML §13.2.5.19–29: strictly O(N) script data / escaped / double-escaped end-tag finder.
  const len = html.length;
  let state = "data";
  let i = fromPos;
  let nextLt = -2;
  let nextDash = -2;
  while (i < len) {
    if (state === "data") {
      nextLt = nextNeedle(html, "<", nextLt, i);
      const lt = nextLt;
      if (lt === -1) return -1;
      if (html.startsWith("<!--", lt)) {
        // WHATWG HTML §13.2.5.19/24: `<!-->` and `<!--->` return immediately to data state
        let j = lt + 4;
        while (j < len && html[j] === "-") j += 1;
        if (j < len && html[j] === ">") {
          i = j + 1;
        } else {
          state = "escaped";
          i = j;
        }
        continue;
      }
      if (lowerHtml.startsWith("</script", lt)) {
        const after = lt + 8;
        if (after >= len || /[\t\n\f\r />]/.test(html[after])) return lt;
      }
      i = lt + 1;
    } else if (state === "escaped") {
      nextLt = nextNeedle(html, "<", nextLt, i);
      nextDash = nextNeedle(html, "-->", nextDash, i);
      const lt = nextLt;
      const dash = nextDash;
      if (dash !== -1 && (lt === -1 || dash < lt)) {
        state = "data";
        i = dash + 3;
        continue;
      }
      if (lt === -1) return -1;
      if (lowerHtml.startsWith("</script", lt)) {
        const after = lt + 8;
        if (after >= len || /[\t\n\f\r />]/.test(html[after])) return lt;
      } else if (lowerHtml.startsWith("<script", lt)) {
        const after = lt + 7;
        if (after < len && /[\t\n\f\r />]/.test(html[after])) {
          state = "double-escaped";
          i = after;
          continue;
        }
      }
      i = lt + 1;
    } else {
      // double-escaped state: `</script>` returns to escaped, `-->` returns to data
      nextLt = nextNeedle(html, "<", nextLt, i);
      nextDash = nextNeedle(html, "-->", nextDash, i);
      const lt = nextLt;
      const dash = nextDash;
      if (dash !== -1 && (lt === -1 || dash < lt)) {
        state = "data";
        i = dash + 3;
        continue;
      }
      if (lt === -1) return -1;
      if (lowerHtml.startsWith("</script", lt)) {
        const after = lt + 8;
        if (after >= len || /[\t\n\f\r />]/.test(html[after])) {
          state = "escaped";
          i = after;
          continue;
        }
      }
      i = lt + 1;
    }
  }
  return -1;
}

function parseMetaRefreshUrl(content) {
  // WHATWG HTML §4.2.5.3 ("Shared declarative refresh steps")
  if (typeof content !== "string") return "";
  let i = 0;
  const len = content.length;
  while (i < len && /[\t\n\f\r ]/.test(content[i])) i += 1;
  if (i >= len || !/[0-9.]/.test(content[i])) return "";
  // Step 8: skip digits/decimals and any remaining non-delimiter characters before ';', ',', or whitespace
  while (i < len && !/[;,\t\n\f\r ]/.test(content[i])) i += 1;
  while (i < len && /[\t\n\f\r ]/.test(content[i])) i += 1;
  if (i < len && (content[i] === ";" || content[i] === ",")) {
    i += 1;
    while (i < len && /[\t\n\f\r ]/.test(content[i])) i += 1;
  }
  if (i >= len) return "";
  // Optional case-insensitive `url` followed by optional ASCII whitespace and `=`
  if (asciiLower(content.slice(i, i + 3)) === "url") {
    let j = i + 3;
    while (j < len && /[\t\n\f\r ]/.test(content[j])) j += 1;
    if (j < len && content[j] === "=") {
      i = j + 1;
      while (i < len && /[\t\n\f\r ]/.test(content[i])) i += 1;
    }
  }
  let rest = content.slice(i).trim();
  if (!rest) return "";
  if (rest[0] === '"' || rest[0] === "'") {
    const q = rest[0];
    const close = rest.indexOf(q, 1);
    rest = close === -1 ? rest.slice(1) : rest.slice(1, close);
  }
  return rest.trim();
}

function parseXmlPiPseudoAttrs(body) {
  const out = Object.create(null);
  const len = body.length;
  let pos = 0;
  while (pos < len) {
    while (pos < len && /[\t\n\f\r ]/.test(body[pos])) pos += 1;
    if (pos >= len) break;
    const nameStart = pos;
    while (pos < len && !/[\t\n\f\r =]/.test(body[pos])) pos += 1;
    const name = asciiLower(body.slice(nameStart, pos));
    if (!name) {
      pos += 1;
      continue;
    }
    while (pos < len && /[\t\n\f\r ]/.test(body[pos])) pos += 1;
    if (pos >= len || body[pos] !== "=") continue;
    pos += 1;
    while (pos < len && /[\t\n\f\r ]/.test(body[pos])) pos += 1;
    if (pos < len && (body[pos] === '"' || body[pos] === "'")) {
      const q = body[pos];
      const qEnd = body.indexOf(q, pos + 1);
      const rawVal = qEnd === -1 ? body.slice(pos + 1) : body.slice(pos + 1, qEnd);
      if (!(name in out)) out[name] = decodeHtmlEntities(rawVal);
      pos = qEnd === -1 ? len : qEnd + 1;
    }
  }
  return out;
}

function getHrefAttrs(attrs, xmlMode) {
  const out = [];
  if (attrs.href) out.push({ name: "href", val: attrs.href });
  if (attrs["xlink:href"]) out.push({ name: "xlink:href", val: attrs["xlink:href"] });
  if (xmlMode) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v && k !== "xlink:href" && k.endsWith(":href")) {
        out.push({ name: k, val: v });
      }
    }
  }
  return out;
}

export function scanHtmlDocument(html, srcdocDepth = 0, { xmlMode = false } = {}) {
  const resourceUrls = [];
  const anchorUrls = [];
  const inlineStyles = [];
  const inlineScripts = [];
  const initialRefs = { scripts: [], stylesheets: [], fonts: [] };
  const fontLinkRefs = [];
  const stylesheetLinkRefs = [];

  const len = html.length;
  const lowerHtml = asciiLower(html);
  const modeStack = xmlMode ? [{ mode: "foreign", ns: "svg", tag: "#document", openTags: [] }] : [];
  const foreignTextFrames = []; // active foreign <style>/<script> Data-state buffers: { kind, modeDepth, chunks }
  const topMode = () => (modeStack.length > 0 ? modeStack[modeStack.length - 1] : null);
  const isForeignMode = () => topMode()?.mode === "foreign";
  const appendForeignText = (text, decode) => {
    if (!text || foreignTextFrames.length === 0) return;
    const top = foreignTextFrames[foreignTextFrames.length - 1];
    if (top.modeDepth === modeStack.length) {
      top.chunks.push(decode ? decodeHtmlEntities(text, { inAttribute: false }) : text);
    }
  };
  const flushForeignFrame = (frame) => {
    if (!frame) return;
    const body = frame.chunks.join("");
    if (frame.kind === "style") inlineStyles.push(body);
    else if (frame.kind === "script" && frame.shouldScanScript) inlineScripts.push(body);
  };
  const flushForeignFramesAbove = (maxDepth) => {
    while (foreignTextFrames.length > 0 && foreignTextFrames[foreignTextFrames.length - 1].modeDepth > maxDepth) {
      flushForeignFrame(foreignTextFrames.pop());
    }
  };
  let i = 0;
  let nextCommentEndStd = -2;
  let nextCommentEndBang = -2;
  let nextPiEnd = -2;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      if (i < len) appendForeignText(html.slice(i), true);
      break;
    }
    if (lt > i) {
      appendForeignText(html.slice(i, lt), true);
    }

    // Comment: XML uses `-->` only; HTML5 supports abrupt `<!-->` / `<!--->` plus `-->` and `--!>` (O(N) cached)
    if (html.startsWith("<!--", lt)) {
      if (!xmlMode) {
        if (html[lt + 4] === ">") {
          i = lt + 5;
          continue;
        }
        if (html[lt + 4] === "-" && html[lt + 5] === ">") {
          i = lt + 6;
          continue;
        }
      }
      nextCommentEndStd = nextNeedle(html, "-->", nextCommentEndStd, lt + 4);
      const endStd = nextCommentEndStd;
      if (xmlMode) {
        i = endStd === -1 ? len : endStd + 3;
        continue;
      }
      nextCommentEndBang = nextNeedle(html, "--!>", nextCommentEndBang, lt + 4);
      const endBang = nextCommentEndBang;
      if (endStd === -1 && endBang === -1) {
        i = len;
      } else if (endBang !== -1 && (endStd === -1 || endBang < endStd)) {
        i = endBang + 4;
      } else {
        i = endStd + 3;
      }
      continue;
    }

    // WHATWG HTML §13.2.5.42 / XML 1.0: CDATA sections inside foreign content or XML end only at `]]>`
    if (isForeignMode() && html.startsWith("<![CDATA[", lt)) {
      const endCdata = html.indexOf("]]>", lt + 9);
      const cdataText = endCdata === -1 ? html.slice(lt + 9) : html.slice(lt + 9, endCdata);
      appendForeignText(cdataText, false);
      i = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    // Doctype / declaration / XML processing instruction / closing tag
    const nextCh = html[lt + 1];
    if (!nextCh || nextCh === "!" || nextCh === "?" || nextCh === "/") {
      if (xmlMode && nextCh === "?") {
        nextPiEnd = nextNeedle(html, "?>", nextPiEnd, lt + 2);
        const piEnd = nextPiEnd;
        const piSliceEnd = piEnd === -1 ? len : piEnd;
        if (
          lowerHtml.startsWith("<?xml-stylesheet", lt) &&
          lt + 16 < piSliceEnd &&
          /[\t\n\f\r ]/.test(html[lt + 16])
        ) {
          const piAttrs = parseXmlPiPseudoAttrs(html.slice(lt + 16, piSliceEnd));
          if (piAttrs.href) {
            resourceUrls.push({ url: piAttrs.href, source: "xml-stylesheet[href]" });
            stylesheetLinkRefs.push(piAttrs.href);
          }
        }
        i = piEnd === -1 ? len : piEnd + 2;
        continue;
      }
      if (nextCh === "/" && lt + 2 < len && /[A-Za-z]/.test(html[lt + 2])) {
        let cPos = lt + 2;
        while (cPos < len && !/[\t\n\f\r />]/.test(html[cPos])) cPos += 1;
        const rawCloseName = asciiLower(html.slice(lt + 2, cPos));
        const closeColon = xmlMode ? rawCloseName.indexOf(":") : -1;
        const closeName = closeColon === -1 ? rawCloseName : rawCloseName.slice(closeColon + 1);
        // Close matching foreign <style>/<script> frame if open at current foreign depth
        for (let f = foreignTextFrames.length - 1; f >= 0; f -= 1) {
          if (foreignTextFrames[f].kind === closeName && foreignTextFrames[f].modeDepth === modeStack.length) {
            while (foreignTextFrames.length > f) flushForeignFrame(foreignTextFrames.pop());
            break;
          }
        }
        if (!xmlMode) {
          // WHATWG HTML §13.2.6.5: </p> and </br> pop foreign mode back to HTML (and </p> reprocesses against htmlOpenTags)
          if (isForeignMode() && FOREIGN_BREAKOUT_END_TAGS.has(closeName)) {
            while (modeStack.length > 0 && modeStack[modeStack.length - 1].mode === "foreign") {
              modeStack.pop();
            }
            flushForeignFramesAbove(modeStack.length);
            if (closeName === "p") {
              const newTop = topMode();
              if (newTop?.mode === "html" && newTop.htmlOpenTags.length > 0) {
                closeImplicitHtmlTag(newTop.htmlOpenTags, HTML_P_TAG_SET, HTML_P_SCOPE_BOUNDARIES);
              }
            }
          } else {
            for (let s = modeStack.length - 1; s >= 0; s -= 1) {
              const frame = modeStack[s];
              if (frame.mode === "html" && frame.htmlOpenTags.length > 0) {
                let closed = false;
                if (closeName === "template") {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, HTML_TEMPLATE_TAG_SET, null);
                } else if (HTML_TABLE_END_TAGS.has(closeName)) {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, new Set([closeName]), HTML_TABLE_SCOPE_BOUNDARIES);
                } else if (HTML_HEADING_TAGS.has(closeName)) {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, HTML_HEADING_TAGS, HTML_GENERAL_SCOPE_BOUNDARIES);
                } else if (closeName === "p") {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, HTML_P_TAG_SET, HTML_P_SCOPE_BOUNDARIES);
                } else if (closeName === "li") {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, HTML_LI_TAG_SET, HTML_LIST_SCOPE_BOUNDARIES);
                } else if (closeName === "dd" || closeName === "dt") {
                  closed = closeImplicitHtmlTag(frame.htmlOpenTags, new Set([closeName]), HTML_DL_SCOPE_BOUNDARIES);
                } else {
                  closed = closeImplicitHtmlTag(
                    frame.htmlOpenTags,
                    new Set([closeName]),
                    HTML_GENERAL_SCOPE_BOUNDARIES,
                  );
                }
                if (closed) {
                  modeStack.length = s + 1;
                  flushForeignFramesAbove(modeStack.length);
                }
                // WHATWG HTML §13.2.6 / §13.2.6.4.7: an open HTML child inside an integration point
                // blocks unmatched end tags (including the integration point's own closing tag and </svg>/</math>).
                break;
              }
              if (frame.mode === "foreign" && frame.openTags.length > 0) {
                const openIdx = frame.openTags.lastIndexOf(closeName);
                if (openIdx !== -1) {
                  frame.openTags.length = openIdx;
                  modeStack.length = s + 1;
                  flushForeignFramesAbove(modeStack.length);
                  break;
                }
              }
              if (frame.tag === closeName) {
                modeStack.length = s;
                flushForeignFramesAbove(modeStack.length);
                break;
              }
            }
          }
        }
        const gt = findTagClose(html, cPos);
        i = gt === -1 ? len : gt + 1;
        continue;
      }
      const gt = html.indexOf(">", lt + 1);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // HTML5 §13.2.5.6: a start tag must begin with an ASCII letter; '<1', '<-', '<:' stay in data state
    if (!/[A-Za-z]/.test(nextCh)) {
      appendForeignText("<", false);
      i = lt + 1;
      continue;
    }

    // Read tag name (WHATWG HTML5 §13.2.5.8: terminated by ASCII whitespace, '/', or '>')
    let pos = lt + 1;
    while (pos < len && !/[\t\n\f\r />]/.test(html[pos])) pos += 1;
    const rawTagName = asciiLower(html.slice(lt + 1, pos));
    const tagColon = xmlMode ? rawTagName.indexOf(":") : -1;
    const tagName = tagColon === -1 ? rawTagName : rawTagName.slice(tagColon + 1);

    // Parse attributes up to closing '>' (WHATWG HTML §13.2.5.32–39: ASCII whitespace + leading '=' attribute name)
    const attrs = Object.create(null);
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
      if (pos >= len) break;
      if (html[pos] === ">") {
        pos += 1;
        break;
      }
      if (html[pos] === "/") {
        if (html[pos + 1] === ">") {
          selfClosing = true;
          pos += 2;
          break;
        }
        pos += 1;
        continue;
      }
      const nameStart = pos;
      if (html[pos] === "=") pos += 1;
      while (pos < len && !/[\t\n\f\r =/>]/.test(html[pos])) pos += 1;
      const attrName = asciiLower(html.slice(nameStart, pos));
      while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
      let attrVal = "";
      if (html[pos] === "=") {
        pos += 1;
        while (pos < len && /[\t\n\f\r ]/.test(html[pos])) pos += 1;
        if (html[pos] === '"' || html[pos] === "'") {
          const q = html[pos];
          pos += 1;
          const vStart = pos;
          const qEnd = html.indexOf(q, pos);
          if (qEnd === -1) {
            attrVal = html.slice(vStart);
            pos = len;
          } else {
            attrVal = html.slice(vStart, qEnd);
            pos = qEnd + 1;
          }
        } else {
          const vStart = pos;
          while (pos < len && !/[\t\n\f\r >]/.test(html[pos])) pos += 1;
          attrVal = html.slice(vStart, pos);
        }
      }
      if (!(attrName in attrs)) attrs[attrName] = decodeHtmlEntities(attrVal);
    }

    // Inline style attribute, SVG URL-bearing presentation attributes, and inline JS event handlers (`on*`)
    if (attrs.style) {
      inlineStyles.push(attrs.style);
    }
    for (const [aName, aVal] of Object.entries(attrs)) {
      if (!aVal) continue;
      if (/^on[a-z]{2,}$/.test(aName)) {
        inlineScripts.push(aVal);
      } else if (SVG_URL_PRESENTATION_ATTRS.has(aName) && (aVal.includes("(") || aVal.includes("\\"))) {
        inlineStyles.push(`${aName}: ${aVal};`);
      }
    }

    // Extract URLs by tag semantics
    const hrefAttrs = getHrefAttrs(attrs, xmlMode);
    if (tagName === "script") {
      if (attrs.src) {
        resourceUrls.push({ url: attrs.src, source: "script[src]" });
        initialRefs.scripts.push(attrs.src);
      }
      for (const h of hrefAttrs) resourceUrls.push({ url: h.val, source: `script[${h.name}]` });
    } else if (tagName === "link" && (attrs.href || attrs.imagesrcset)) {
      const relTokens = asciiLower(String(attrs.rel ?? ""))
        .split(/[\t\n\f\r ]+/)
        .filter(Boolean);
      const asVal = String(attrs.as ?? "").toLowerCase();
      const isNonResource = relTokens.length > 0 && relTokens.every((r) => NON_RESOURCE_LINK_RELS.has(r));
      if (!isNonResource) {
        if (attrs.href) {
          resourceUrls.push({ url: attrs.href, source: `link[rel=${relTokens.join(" ") || "unknown"}]` });
        }
        if (attrs.imagesrcset) {
          for (const u of parseSrcsetUrls(attrs.imagesrcset)) {
            resourceUrls.push({ url: u, source: "link[imagesrcset]" });
          }
        }
      }
      if (attrs.href) {
        if (relTokens.includes("stylesheet")) {
          initialRefs.stylesheets.push(attrs.href);
          stylesheetLinkRefs.push(attrs.href);
        } else if (relTokens.includes("modulepreload")) {
          initialRefs.scripts.push(attrs.href);
        } else if (relTokens.includes("preload")) {
          if (asVal === "script") initialRefs.scripts.push(attrs.href);
          else if (asVal === "style") {
            initialRefs.stylesheets.push(attrs.href);
            stylesheetLinkRefs.push(attrs.href);
          } else if (asVal === "font") {
            initialRefs.fonts.push(attrs.href);
            fontLinkRefs.push(attrs.href);
          }
        }
      }
    } else if (tagName === "img" || tagName === "source") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: `${tagName}[src]` });
      if (attrs.srcset) {
        for (const u of parseSrcsetUrls(attrs.srcset)) {
          resourceUrls.push({ url: u, source: `${tagName}[srcset]` });
        }
      }
    } else if (tagName === "iframe") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: "iframe[src]" });
      if (attrs.srcdoc && srcdocDepth < MAX_SRCDOC_DEPTH) {
        const nested = scanHtmlDocument(attrs.srcdoc, srcdocDepth + 1);
        for (const u of nested.resourceUrls) resourceUrls.push({ url: u.url, source: `iframe[srcdoc]:${u.source}` });
        for (const u of nested.anchorUrls) anchorUrls.push({ url: u.url, source: `iframe[srcdoc]:${u.source}` });
        for (const s of nested.inlineStyles) inlineStyles.push(s);
        for (const s of nested.inlineScripts) inlineScripts.push(s);
        for (const f of nested.fontLinkRefs) fontLinkRefs.push(f);
        for (const s of nested.stylesheetLinkRefs) stylesheetLinkRefs.push(s);
      }
    } else if (tagName === "audio" || tagName === "embed" || tagName === "track" || tagName === "frame") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: `${tagName}[src]` });
    } else if (tagName === "video") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: "video[src]" });
      if (attrs.poster) resourceUrls.push({ url: attrs.poster, source: "video[poster]" });
    } else if (tagName === "object" && attrs.data) {
      resourceUrls.push({ url: attrs.data, source: "object[data]" });
    } else if (tagName === "form" && attrs.action) {
      resourceUrls.push({ url: attrs.action, source: "form[action]" });
    } else if (tagName === "base" && attrs.href) {
      resourceUrls.push({ url: attrs.href, source: "base[href]" });
    } else if (tagName === "input") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: "input[src]" });
      if (attrs.formaction) resourceUrls.push({ url: attrs.formaction, source: "input[formaction]" });
    } else if (tagName === "button" && attrs.formaction) {
      resourceUrls.push({ url: attrs.formaction, source: "button[formaction]" });
    } else if (tagName === "image" || tagName === "feimage" || tagName === "use") {
      if (tagName === "image" && attrs.src) resourceUrls.push({ url: attrs.src, source: "image[src]" });
      for (const h of hrefAttrs) resourceUrls.push({ url: h.val, source: `${tagName}[${h.name}]` });
    } else if (tagName === "a" || tagName === "area") {
      for (const h of hrefAttrs) anchorUrls.push({ url: h.val, source: `${tagName}[${h.name}]` });
      if (attrs.ping) {
        for (const pingUrl of attrs.ping.split(/[\t\n\f\r ]+/).filter(Boolean)) {
          resourceUrls.push({ url: pingUrl, source: `${tagName}[ping]` });
        }
      }
    } else if (tagName === "meta" && String(attrs["http-equiv"] ?? "").toLowerCase() === "refresh" && attrs.content) {
      const refreshUrl = parseMetaRefreshUrl(attrs.content);
      if (refreshUrl) resourceUrls.push({ url: refreshUrl, source: "meta[http-equiv=refresh]" });
    } else if (HTML_BACKGROUND_ATTR_TAGS.has(tagName) && attrs.background) {
      resourceUrls.push({ url: attrs.background, source: `${tagName}[background]` });
    } else if (tagName === "animate" || tagName === "set") {
      for (const h of hrefAttrs) resourceUrls.push({ url: h.val, source: `${tagName}[${h.name}]` });
      const targetAttr = asciiLower(String(attrs.attributename ?? "").trim());
      if (
        targetAttr === "href" ||
        targetAttr.endsWith(":href") ||
        targetAttr === "src" ||
        SVG_URL_PRESENTATION_ATTRS.has(targetAttr)
      ) {
        const candidates = [];
        for (const key of ["to", "from", "by"]) {
          if (attrs[key]) candidates.push(attrs[key]);
        }
        if (attrs.values) {
          for (const part of attrs.values.split(";")) {
            const trimmed = part.trim();
            if (trimmed) candidates.push(trimmed);
          }
        }
        for (const val of candidates) {
          if (SVG_URL_PRESENTATION_ATTRS.has(targetAttr)) {
            if (val.includes("(") || val.includes("\\")) inlineStyles.push(`${targetAttr}: ${val};`);
          } else {
            resourceUrls.push({ url: val, source: `${tagName}[${targetAttr}]` });
          }
        }
      }
    } else if (
      (xmlMode || tagName === "svg" || (topMode()?.mode === "foreign" && topMode().ns === "svg")) &&
      hrefAttrs.length > 0
    ) {
      for (const h of hrefAttrs) resourceUrls.push({ url: h.val, source: `${tagName}[${h.name}]` });
    }

    // WHATWG HTML5 §13.2.6.5 foreign content mode transitions (disabled in XML mode for standalone .svg):
    // - Breakout start tags (plus <font> with color/face/size) pop foreign mode back to HTML.
    // - <svg>/<math> push namespace-tagged foreign mode.
    // - Namespace-specific HTML integration points re-enter HTML mode until their closing tag:
    //   SVG: <foreignObject>, <desc>, <title>
    //   MathML: <mi>, <mo>, <mn>, <ms>, <mtext>, plus <annotation-xml> with HTML/XHTML encoding.
    const isFontBreakout =
      tagName === "font" && ("color" in attrs || "face" in attrs || "size" in attrs);
    if (!xmlMode && isForeignMode() && (FOREIGN_BREAKOUT_TAGS.has(tagName) || isFontBreakout)) {
      while (modeStack.length > 0 && modeStack[modeStack.length - 1].mode === "foreign") {
        modeStack.pop();
      }
      flushForeignFramesAbove(modeStack.length);
    }
    const curMode = topMode();
    const inForeign = curMode?.mode === "foreign";
    const isMathTextForeignChild =
      !xmlMode &&
      curMode?.mode === "html" &&
      curMode.kind === "math-text" &&
      curMode.htmlOpenTags.length === 0 &&
      (tagName === "mglyph" || tagName === "malignmark");
    let pushedModeFrame = false;
    const isSvgInMathAnnotationXml =
      !xmlMode &&
      inForeign &&
      curMode.ns === "math" &&
      tagName === "svg" &&
      curMode.openTags.length > 0 &&
      curMode.openTags[curMode.openTags.length - 1] === "annotation-xml";
    if (!xmlMode && isMathTextForeignChild) {
      if (!selfClosing) {
        modeStack.push({ mode: "foreign", ns: "math", tag: tagName, openTags: [] });
        pushedModeFrame = true;
      }
    } else if (
      !xmlMode &&
      FOREIGN_ROOT_TAGS.has(tagName) &&
      !selfClosing &&
      (!inForeign || curMode.ns === tagName || isSvgInMathAnnotationXml)
    ) {
      modeStack.push({ mode: "foreign", ns: tagName, tag: tagName, openTags: [] });
      pushedModeFrame = true;
    } else if (!xmlMode && inForeign && !selfClosing) {
      const isMathTextIntegration = curMode.ns === "math" && MATH_TEXT_INTEGRATION_TAGS.has(tagName);
      const entersHtml =
        (curMode.ns === "svg" && SVG_HTML_INTEGRATION_TAGS.has(tagName)) ||
        isMathTextIntegration ||
        (curMode.ns === "math" &&
          tagName === "annotation-xml" &&
          ANNOTATION_XML_HTML_ENCODINGS.has(String(attrs.encoding ?? "").trim().toLowerCase()));
      if (entersHtml) {
        modeStack.push({
          mode: "html",
          kind: isMathTextIntegration ? "math-text" : "html-integration",
          tag: tagName,
          htmlOpenTags: [],
        });
        pushedModeFrame = true;
      }
    }

    // WHATWG HTML §13.2.6.4.7: apply implicit-closing rules on open HTML children inside an integration point
    if (!inForeign && curMode?.mode === "html" && !isMathTextForeignChild && !FOREIGN_ROOT_TAGS.has(tagName)) {
      const open = curMode.htmlOpenTags;
      if (HTML_CLOSES_P_TAGS.has(tagName)) {
        closeImplicitHtmlTag(open, HTML_P_TAG_SET, HTML_P_SCOPE_BOUNDARIES);
      }
      if (HTML_HEADING_TAGS.has(tagName) && open.length > 0 && HTML_HEADING_TAGS.has(open[open.length - 1])) {
        open.pop();
      } else if (tagName === "li") {
        closeImplicitHtmlTag(open, HTML_LI_TAG_SET, HTML_LIST_SCOPE_BOUNDARIES);
      } else if (tagName === "dd" || tagName === "dt") {
        closeImplicitHtmlTag(open, HTML_DD_DT_TAG_SET, HTML_DL_SCOPE_BOUNDARIES);
      } else if (tagName === "option") {
        if (open.length > 0 && open[open.length - 1] === "option") open.pop();
      } else if (tagName === "optgroup") {
        if (open.length > 0 && open[open.length - 1] === "option") open.pop();
        if (open.length > 0 && open[open.length - 1] === "optgroup") open.pop();
      } else if (tagName === "rt" || tagName === "rp") {
        if (open.length > 0 && (open[open.length - 1] === "rt" || open[open.length - 1] === "rp")) open.pop();
      } else if (tagName === "td" || tagName === "th") {
        closeImplicitHtmlTag(open, HTML_TABLE_CELL_OR_META_TAGS, HTML_TABLE_SCOPE_BOUNDARIES);
      } else if (tagName === "tr") {
        closeImplicitHtmlTag(open, HTML_TR_OR_META_TAGS, HTML_TABLE_SCOPE_BOUNDARIES);
      } else if (HTML_TABLE_SECTION_OR_META_TAGS.has(tagName)) {
        clearToTableContext(open);
      }
    }

    // Foreign <style>/<script> parse in Data state: push a frame so text & CDATA are collected
    // while nested elements (including child <script>, <foreignObject>, <iframe>, breakout tags)
    // continue through scanHtmlDocument normally.
    const isStyleOrScript = (tagName === "style" || tagName === "script") && !(inForeign && selfClosing);
    const isNoscript = !inForeign && tagName === "noscript";
    const isRawSkip = !inForeign && HTML_RAW_SKIP_TAGS.has(tagName);
    if (isStyleOrScript && inForeign) {
      const scriptType = String(attrs.type ?? "").trim().toLowerCase().split(";")[0].trim();
      const shouldScanScript = !attrs.src && !NON_SCRIPT_MIME_TYPES.has(scriptType);
      foreignTextFrames.push({ kind: tagName, modeDepth: modeStack.length, shouldScanScript, chunks: [] });
      i = pos;
      continue;
    }
    if (isNoscript) {
      // WHATWG HTML §13.2.6.4.4/7: <noscript> is RAWTEXT when scripting is enabled, so find </noscript>
      // directly in the outer parser while recursively scanning rawBody for scripting-disabled beacons.
      const closeIdx = findHtmlEndTag(html, lowerHtml, "noscript", pos);
      const rawBody = closeIdx === -1 ? html.slice(pos) : html.slice(pos, closeIdx);
      if (rawBody && srcdocDepth < MAX_SRCDOC_DEPTH) {
        const nested = scanHtmlDocument(rawBody, srcdocDepth + 1);
        for (const u of nested.resourceUrls) resourceUrls.push({ url: u.url, source: `noscript:${u.source}` });
        for (const u of nested.anchorUrls) anchorUrls.push({ url: u.url, source: `noscript:${u.source}` });
        for (const s of nested.inlineStyles) inlineStyles.push(s);
        for (const s of nested.inlineScripts) inlineScripts.push(s);
        for (const f of nested.fontLinkRefs) fontLinkRefs.push(f);
        for (const s of nested.stylesheetLinkRefs) stylesheetLinkRefs.push(s);
      }
      if (closeIdx === -1) {
        i = len;
        continue;
      }
      const gt = findTagClose(html, closeIdx + 10);
      i = gt === -1 ? len : gt + 1;
      continue;
    }
    if (isStyleOrScript || isRawSkip) {
      const closeIdx =
        tagName === "script" && !inForeign
          ? findScriptEndTag(html, lowerHtml, pos)
          : findHtmlEndTag(html, lowerHtml, tagName, pos);
      const closeTagLen = tagName.length + 2;
      if (isStyleOrScript) {
        const scriptType = String(attrs.type ?? "").trim().toLowerCase().split(";")[0].trim();
        const shouldScanScript = !attrs.src && !NON_SCRIPT_MIME_TYPES.has(scriptType);
        const rawBody = closeIdx === -1 ? html.slice(pos) : html.slice(pos, closeIdx);
        if (tagName === "style") inlineStyles.push(rawBody);
        else if (shouldScanScript) inlineScripts.push(rawBody);
      }
      if (closeIdx === -1) {
        i = len;
        continue;
      }
      const gt = findTagClose(html, closeIdx + closeTagLen);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    if (
      !xmlMode &&
      !inForeign &&
      curMode?.mode === "html" &&
      !isMathTextForeignChild &&
      !FOREIGN_ROOT_TAGS.has(tagName) &&
      !HTML_VOID_TAGS.has(tagName) &&
      !HTML_NON_PUSHING_IN_BODY_TAGS.has(tagName) &&
      (!HTML_TABLE_ONLY_TAGS.has(tagName) || curMode.htmlOpenTags.includes("table"))
    ) {
      curMode.htmlOpenTags.push(tagName);
    } else if (!xmlMode && inForeign && !selfClosing && !pushedModeFrame) {
      curMode.openTags.push(tagName);
    }

    i = pos;
  }

  flushForeignFramesAbove(-1);

  return { resourceUrls, anchorUrls, inlineStyles, inlineScripts, initialRefs, fontLinkRefs, stylesheetLinkRefs };
}

const URL_STOP_CHARS = new Set(['"', "'", "`", " ", "\t", "\r", "\n", "<", ">", ")", "]", "}", ",", ";", "\\"]);
const SCHEMES_PREFIXES = ["https://", "http://", "wss://", "ws://"];

const QUOTE_CHARS = new Set(['"', "'", "`"]);

export function extractExplicitUrlsFromText(text) {
  const out = [];
  const lower = asciiLower(text);
  const len = text.length;
  let pos = 0;
  const nextSchemeIdx = new Array(SCHEMES_PREFIXES.length).fill(-2);
  let nextProtoIdx = -2;
  while (pos < len) {
    let bestIdx = -1;
    let bestPrefix = "";
    for (let s = 0; s < SCHEMES_PREFIXES.length; s += 1) {
      const idx = nextNeedle(lower, SCHEMES_PREFIXES[s], nextSchemeIdx[s], pos);
      nextSchemeIdx[s] = idx;
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestPrefix = SCHEMES_PREFIXES[s];
      }
    }
    // Also detect quoted protocol-relative URLs (`"//host.tld/..."`, `"///host.tld/..."`) without matching JS `//` comments
    let protoIdx = nextNeedle(lower, "//", nextProtoIdx, pos);
    while (protoIdx !== -1 && (bestIdx === -1 || protoIdx < bestIdx)) {
      if (protoIdx > 0 && QUOTE_CHARS.has(text[protoIdx - 1])) {
        let hostStart = protoIdx + 2;
        while (hostStart < len && text[hostStart] === "/") hostStart += 1;
        const after = text[hostStart];
        if (after && (/[A-Za-z0-9]/.test(after) || after === "[")) {
          bestIdx = protoIdx;
          bestPrefix = "//";
          break;
        }
      }
      protoIdx = lower.indexOf("//", protoIdx + 2);
    }
    nextProtoIdx = protoIdx;
    if (bestIdx === -1) break;
    let end = bestIdx + bestPrefix.length;
    if (bestPrefix === "//") {
      while (end < len && text[end] === "/") end += 1;
    }
    // Preserve bracketed IPv6 literal authority `[2001:db8::1]` before applying URL_STOP_CHARS
    if (text[end] === "[") {
      let v6 = end + 1;
      while (v6 < len && /[0-9a-fA-F:.]/.test(text[v6])) v6 += 1;
      if (v6 < len && text[v6] === "]") end = v6 + 1;
    }
    while (end < len && !URL_STOP_CHARS.has(text[end]) && text.charCodeAt(end) >= 0x20) {
      end += 1;
    }
    const candidate = text.slice(bestIdx, end);
    if (bestPrefix === "//") {
      // Only keep quoted protocol-relative candidates that have a real host (domain with '.', localhost, or IPv6)
      try {
        const parsed = new URL(`https:${normalizeWhatwgExternalUrl(candidate)}`);
        const host = normalizeHostname(parsed.hostname);
        const looksLikeHost =
          host === "localhost" ||
          host.includes(":") ||
          (host.includes(".") && /^[a-z0-9.-]+$/.test(host) && !host.startsWith(".") && !host.endsWith("."));
        if (looksLikeHost) {
          out.push({ url: candidate, isNamespaceContext: false });
        }
      } catch {
        // ignore non-URL quoted '//' literals
      }
      pos = end;
      continue;
    }
    // Capture short preceding context to identify XML/JSON-LD namespace declarations
    const ctxStart = Math.max(0, bestIdx - 48);
    const context = lower.slice(ctxStart, bestIdx);
    const isNamespaceContext =
      /xmlns(?::[a-z0-9_-]+)?\s*=\s*["']?$/.test(context) ||
      /schemalocation\s*=\s*["'][^"']*$/.test(context) ||
      /"@context"\s*:\s*"?$/.test(context) ||
      /<!doctype\s+[^>]*$/.test(context);
    out.push({ url: candidate, isNamespaceContext });
    pos = end;
  }
  return out;
}

// -----------------------------------------------------------------------------
// Build directory scanner

export function categorizeFile(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  return EXT_TO_CATEGORY[ext] ?? "other";
}

function isIgnored(relPath, ignorePaths) {
  for (const pattern of ignorePaths) {
    if (
      relPath === pattern ||
      relPath.startsWith(`${pattern}/`) ||
      matchGlob(pattern, relPath)
    ) {
      return true;
    }
  }
  return false;
}

// The size of a regular file, from one open descriptor. Where the system has O_NOFOLLOW, nothing
// is looked at by name before the open. Where it has not (Windows), lstat refuses a link before
// the open, and a second lstat after it must see no link and the same file (64-bit dev and ino)
// at the name.
function statRegularFileNoFollow(filePath) {
  const oNoFollow = fsConstants.O_NOFOLLOW ?? 0;
  // Without O_NOFOLLOW the open would follow a link (on Windows possibly to a \\host\share
  // path, which starts a network logon), so a link is refused before it is ever opened. The
  // race after this look is closed by the dev/ino check on the open descriptor below.
  if (oNoFollow === 0 && lstatSync(filePath).isSymbolicLink()) throw new BuildBudgetError(`Refusing symbolic link: ${filePath}`);
  const fd = openSync(filePath, fsConstants.O_RDONLY | oNoFollow | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new BuildBudgetError(`Not a regular file: ${filePath}`);
    if (oNoFollow === 0) {
      const opened = fstatSync(fd, { bigint: true });
      const named = lstatSync(filePath, { bigint: true });
      if (named.isSymbolicLink()) throw new BuildBudgetError(`Refusing symbolic link: ${filePath}`);
      if (named.dev !== opened.dev || named.ino !== opened.ino) throw new BuildBudgetError(`File changed while opened: ${filePath}`);
    }
    return st.size;
  } finally {
    closeSync(fd);
  }
}

function walkBuildDir(rootDir, ignorePaths) {
  const resolvedRoot = assertNoSymlinkSegments(null, rootDir, { allowMissing: false });
  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new BuildBudgetError(`--dir must be a real directory (not a symlink): ${resolvedRoot}`);
  }

  const files = [];
  const stack = [{ absDir: resolvedRoot, relDir: "", depth: 0 }];

  while (stack.length > 0) {
    const { absDir, relDir, depth } = stack.pop();
    if (depth > MAX_SCAN_DEPTH) {
      throw new BuildBudgetError(`Directory nesting exceeds ${MAX_SCAN_DEPTH} levels inside ${resolvedRoot}`);
    }
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (isIgnored(rel, ignorePaths)) continue;
      const abs = path.join(absDir, entry.name);
      let isSymlink = entry.isSymbolicLink();
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (!isSymlink && !isDir && !isFile) {
        // DT_UNKNOWN fallback (XFS ftype=0, FUSE, NFS, overlayfs)
        const st = lstatSync(abs);
        isSymlink = st.isSymbolicLink();
        isDir = st.isDirectory();
        isFile = st.isFile();
      }
      if (isSymlink) {
        throw new BuildBudgetError(`Refusing symbolic link inside build directory: ${rel}`);
      }
      if (isDir) {
        stack.push({ absDir: abs, relDir: rel, depth: depth + 1 });
        continue;
      }
      if (!isFile) {
        throw new BuildBudgetError(`Refusing non-regular file inside build directory: ${rel}`);
      }
      if (files.length >= MAX_SCAN_FILES) {
        throw new BuildBudgetError(`Build directory exceeds ${MAX_SCAN_FILES} file scan limit`);
      }
      let size;
      try {
        size = statRegularFileNoFollow(abs);
      } catch (err) {
        if (err instanceof BuildBudgetError) throw err;
        throw new BuildBudgetError(`Failed to inspect build file "${rel}": ${err?.code ?? err?.message}`);
      }
      if (size > MAX_SINGLE_FILE_BYTES) {
        throw new BuildBudgetError(`Build file "${rel}" exceeds ${MAX_SINGLE_FILE_BYTES} byte limit (${size} bytes)`);
      }
      const ext = path.extname(entry.name).toLowerCase();
      files.push({
        relPath: rel,
        absPath: abs,
        ext,
        category: categorizeFile(rel),
        isSourceMap: ext === ".map",
        bytes: size,
        gzipBytes: null,
        brotliBytes: null,
      });
    }
  }

  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return { resolvedRoot, files };
}

function computeCompressedSizes(file, buf, { needGzip, needBrotli }) {
  if (needGzip && file.gzipBytes === null) {
    file.gzipBytes = gzipSync(buf, { level: 9 }).length;
  }
  if (needBrotli && file.brotliBytes === null) {
    file.brotliBytes = brotliCompressSync(buf, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
    }).length;
  }
}

function blockNeedsGzip(block) {
  return Boolean(block && (block.maxTotalGzipBytes !== undefined || block.maxFileGzipBytes !== undefined));
}

function blockNeedsBrotli(block) {
  return Boolean(block && (block.maxTotalBrotliBytes !== undefined || block.maxFileBrotliBytes !== undefined));
}

function resolveLocalAssetRef(rawUrl, htmlRelPath, fileByRel) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) return null;
  // Skip explicit schemes (http:, https:, data:, mailto:, javascript:, etc.)
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) return null;
  const clean = trimmed.split("#")[0].split("?")[0];
  if (!clean) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  let candidate;
  if (decoded.startsWith("/")) {
    candidate = path.posix.normalize(decoded.slice(1));
  } else {
    const htmlDir = path.posix.dirname(htmlRelPath);
    candidate = path.posix.normalize(htmlDir === "." ? decoded : `${htmlDir}/${decoded}`);
  }
  if (!candidate || candidate === "." || candidate.startsWith("..") || candidate.startsWith("/")) return null;
  return fileByRel.get(candidate) ?? null;
}

export function normalizeWhatwgExternalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  // WHATWG URL parser removes ASCII tab/CR/LF anywhere and strips leading/trailing C0 controls & space.
  let clean = rawUrl.replace(/[\t\r\n]/g, "");
  let start = 0;
  let end = clean.length;
  while (start < end && clean.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && clean.charCodeAt(end - 1) <= 0x20) end -= 1;
  clean = clean.slice(start, end);
  if (!clean) return "";
  // Normalize protocol-relative `\\host`, `///host`, `/\host`, `\/host` -> `//host`
  if (/^[/\\]{2,}/.test(clean)) {
    return `//${clean.replace(/^[/\\]+/, "")}`;
  }
  // Normalize special-scheme slashes/backslashes (including slashless `http:host`, `https:\host`, `ws:host`) -> `scheme://host`
  const special = /^(https?|wss?):[/\\]*(.+)$/i.exec(clean);
  if (special) {
    return `${special[1].toLowerCase()}://${special[2]}`;
  }
  return clean;
}

function evaluateExternalUrl(rawUrl, { fileRel, source, allowedHosts, isNamespaceContext = false }) {
  const trimmed = normalizeWhatwgExternalUrl(rawUrl);
  if (!trimmed || trimmed.startsWith("#")) return null;

  // Strictly allowlist external network references: protocol-relative (`//...`) or
  // explicit network schemes (`http:`, `https:`, `ws:`, `wss:`). All non-network schemes
  // (`data:`, `blob:`, `about:`, `mailto:`, `tel:`, `javascript:`, `vbscript:`, etc.)
  // and relative asset paths return null without a denylist.
  if (trimmed.startsWith("//")) {
    let parsed;
    try {
      parsed = new URL(`https:${trimmed}`);
    } catch {
      return null;
    }
    const host = normalizeHostname(parsed.hostname);
    if (!host) return null;
    if (!allowedHosts.allowProtocolRelative) {
      return {
        kind: "allowed-host",
        reason: "protocol-relative-url",
        file: fileRel,
        source,
        host,
        scheme: "//",
        url: trimmed.slice(0, 200),
      };
    }
    if (!matchAllowedHost(host, allowedHosts.hosts)) {
      return {
        kind: "allowed-host",
        reason: "disallowed-host",
        file: fileRel,
        source,
        host,
        scheme: "//",
        url: trimmed.slice(0, 200),
      };
    }
    return null;
  }

  if (!/^(?:https?|wss?):\/\//i.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host || host.includes("${") || host.includes("%7b")) return null;

  if (allowedHosts.ignoreNamespaceHosts && isNamespaceContext && STANDARD_NAMESPACE_HOSTS.has(host)) {
    return null;
  }

  if (!matchAllowedHost(host, allowedHosts.hosts)) {
    return {
      kind: "allowed-host",
      reason: "disallowed-host",
      file: fileRel,
      source,
      host,
      scheme: parsed.protocol,
      url: `${parsed.origin}${parsed.pathname}`.slice(0, 200),
    };
  }

  if (allowedHosts.forbidHttp && (parsed.protocol === "http:" || parsed.protocol === "ws:")) {
    return {
      kind: "allowed-host",
      reason: "insecure-scheme",
      file: fileRel,
      source,
      host,
      scheme: parsed.protocol,
      url: `${parsed.origin}${parsed.pathname}`.slice(0, 200),
    };
  }

  return null;
}

function checkSizeBudgetBlock(scope, files, limits, violations) {
  let totalBytes = 0;
  let totalGzipBytes = 0;
  let totalBrotliBytes = 0;
  let hasGzip = true;
  let hasBrotli = true;

  for (const f of files) {
    totalBytes += f.bytes;
    if (f.gzipBytes !== null) totalGzipBytes += f.gzipBytes;
    else hasGzip = false;
    if (f.brotliBytes !== null) totalBrotliBytes += f.brotliBytes;
    else hasBrotli = false;

    if (limits.maxFileBytes !== undefined && f.bytes > limits.maxFileBytes) {
      violations.push({
        kind: "size",
        scope,
        metric: "maxFileBytes",
        file: f.relPath,
        actual: f.bytes,
        limit: limits.maxFileBytes,
      });
    }
    if (limits.maxFileGzipBytes !== undefined && f.gzipBytes !== null && f.gzipBytes > limits.maxFileGzipBytes) {
      violations.push({
        kind: "size",
        scope,
        metric: "maxFileGzipBytes",
        file: f.relPath,
        actual: f.gzipBytes,
        limit: limits.maxFileGzipBytes,
      });
    }
    if (limits.maxFileBrotliBytes !== undefined && f.brotliBytes !== null && f.brotliBytes > limits.maxFileBrotliBytes) {
      violations.push({
        kind: "size",
        scope,
        metric: "maxFileBrotliBytes",
        file: f.relPath,
        actual: f.brotliBytes,
        limit: limits.maxFileBrotliBytes,
      });
    }
  }

  if (limits.maxFiles !== undefined && files.length > limits.maxFiles) {
    violations.push({
      kind: "count",
      scope,
      metric: "maxFiles",
      actual: files.length,
      limit: limits.maxFiles,
    });
  }
  if (limits.maxTotalBytes !== undefined && totalBytes > limits.maxTotalBytes) {
    violations.push({
      kind: "size",
      scope,
      metric: "maxTotalBytes",
      actual: totalBytes,
      limit: limits.maxTotalBytes,
    });
  }
  if (limits.maxTotalGzipBytes !== undefined && hasGzip && totalGzipBytes > limits.maxTotalGzipBytes) {
    violations.push({
      kind: "size",
      scope,
      metric: "maxTotalGzipBytes",
      actual: totalGzipBytes,
      limit: limits.maxTotalGzipBytes,
    });
  }
  if (limits.maxTotalBrotliBytes !== undefined && hasBrotli && totalBrotliBytes > limits.maxTotalBrotliBytes) {
    violations.push({
      kind: "size",
      scope,
      metric: "maxTotalBrotliBytes",
      actual: totalBrotliBytes,
      limit: limits.maxTotalBrotliBytes,
    });
  }

  return {
    files: files.length,
    bytes: totalBytes,
    gzipBytes: hasGzip ? totalGzipBytes : null,
    brotliBytes: hasBrotli ? totalBrotliBytes : null,
  };
}

// -----------------------------------------------------------------------------
// Main runner

export function runBuildBudget({
  config,
  dirPath,
  measureGzip = false,
  measureBrotli = false,
} = {}) {
  const startedAt = new Date().toISOString();
  const validated = config && config[VALIDATED_CONFIG] === true ? config : validateConfig(config);

  if (typeof dirPath !== "string" || !dirPath) {
    throw new BuildBudgetError("Missing required --dir <dist> path");
  }

  const { resolvedRoot, files } = walkBuildDir(dirPath, validated.ignorePaths);
  if (files.length === 0 && !validated.allowEmptyDir) {
    throw new BuildBudgetError(`Build directory contains 0 files (after ignorePaths): ${resolvedRoot}`);
  }

  const globalNeedGzip = measureGzip || blockNeedsGzip(validated.totals);
  const globalNeedBrotli = measureBrotli || blockNeedsBrotli(validated.totals);
  const initialNeedGzip =
    validated.initialPayload.maxJsGzipBytes !== undefined ||
    validated.initialPayload.maxCssGzipBytes !== undefined ||
    validated.initialPayload.maxTotalGzipBytes !== undefined;
  const initialNeedBrotli =
    validated.initialPayload.maxJsBrotliBytes !== undefined ||
    validated.initialPayload.maxCssBrotliBytes !== undefined ||
    validated.initialPayload.maxTotalBrotliBytes !== undefined;

  const fileByRel = new Map();
  const filesByCategory = Object.fromEntries(ASSET_CATEGORIES.map((c) => [c, []]));
  const cachedBuffers = new Map();
  const countedFiles = new Set();
  let totalReadBytes = 0;

  const readFileBounded = (file, maxBytes) => {
    if (file.bytes > maxBytes) {
      throw new BuildBudgetError(`Build file "${file.relPath}" exceeds ${maxBytes} byte limit (${file.bytes} bytes)`);
    }
    const existing = cachedBuffers.get(file.relPath);
    if (existing !== undefined) {
      if (existing.length > maxBytes) {
        throw new BuildBudgetError(`Build file "${file.relPath}" exceeds ${maxBytes} byte limit (${existing.length} bytes)`);
      }
      return existing;
    }
    const alreadyCounted = countedFiles.has(file.relPath);
    if (!alreadyCounted && totalReadBytes + file.bytes > MAX_TOTAL_READ_BYTES) {
      throw new BuildBudgetError(
        `Cumulative read size exceeds ${MAX_TOTAL_READ_BYTES} byte limit at "${file.relPath}"`,
      );
    }
    const readRes = safeReadRegularFileNoFollow(file.absPath, maxBytes);
    if (!readRes.exists || !readRes.ok) {
      throw new BuildBudgetError(`Failed to read build file "${file.relPath}": ${readRes.error ?? "missing"}`);
    }
    if (!alreadyCounted) {
      totalReadBytes += readRes.buffer.length;
      countedFiles.add(file.relPath);
    }
    file.bytes = readRes.buffer.length;
    if (readRes.buffer.length <= MAX_TEXT_SCAN_BYTES) {
      cachedBuffers.set(file.relPath, readRes.buffer);
    }
    return readRes.buffer;
  };

  const ensureCompressed = (file, { needGzip, needBrotli }) => {
    const missingGzip = needGzip && file.gzipBytes === null;
    const missingBrotli = needBrotli && file.brotliBytes === null;
    if (!missingGzip && !missingBrotli) return;
    const buf = readFileBounded(file, MAX_SINGLE_FILE_BYTES);
    computeCompressedSizes(file, buf, { needGzip: missingGzip, needBrotli: missingBrotli });
  };

  for (const file of files) {
    fileByRel.set(file.relPath, file);
    filesByCategory[file.category].push(file);

    const catBlock = validated.categories[file.category];
    const needGzip =
      globalNeedGzip ||
      blockNeedsGzip(catBlock) ||
      (file.category === "font" && validated.fonts?.maxTotalGzipBytes !== undefined) ||
      validated.rules.some((r) => blockNeedsGzip(r.limits) && matchGlob(r.match, file.relPath));
    const needBrotli =
      globalNeedBrotli ||
      blockNeedsBrotli(catBlock) ||
      validated.rules.some((r) => blockNeedsBrotli(r.limits) && matchGlob(r.match, file.relPath));

    if (needGzip || needBrotli) {
      ensureCompressed(file, { needGzip, needBrotli });
    }
  }

  const violations = [];

  // 1. Source maps
  const sourceMapFiles = files.filter((f) => f.isSourceMap).map((f) => f.relPath);
  if (validated.forbidSourceMaps) {
    for (const rel of sourceMapFiles) {
      violations.push({
        kind: "source-map",
        scope: "build",
        file: rel,
        message: `Source map file is forbidden in build output: ${rel}`,
      });
    }
  }

  // 2. Totals & per-category budgets
  const totalsStats = checkSizeBudgetBlock("totals", files, validated.totals, violations);
  const categoryStats = {};
  for (const cat of ASSET_CATEGORIES) {
    categoryStats[cat] = checkSizeBudgetBlock(
      `category:${cat}`,
      filesByCategory[cat],
      validated.categories[cat] ?? {},
      violations,
    );
  }

  // 3. Custom glob rules
  const ruleStats = [];
  for (const rule of validated.rules) {
    const matched = files.filter((f) => matchGlob(rule.match, f.relPath));
    const stats = checkSizeBudgetBlock(`rule:${rule.name}`, matched, rule.limits, violations);
    ruleStats.push({ name: rule.name, match: rule.match, ...stats });
  }

  // 4. Scan HTML, CSS, and text artifacts for initial payloads, fonts, and allowed hosts
  const hasInitialBudget = Object.keys(validated.initialPayload).length > 0;
  const needFontCssScan = Boolean(
    validated.fonts &&
      (validated.fonts.requireFontDisplay || validated.fonts.forbidExternalFonts || validated.fonts.forbidUnreferenced),
  );
  const hostCfg = validated.allowedHosts;
  const hostScanExtSet = hostCfg ? new Set(hostCfg.extensions) : new Set();

  const referencedFontRels = new Set();
  const initialPayloadReports = [];
  const hostViolationKeys = new Set();

  const recordHostViolation = (v) => {
    if (!v) return;
    const key = `${v.file}|${v.reason}|${v.scheme}|${v.host}`;
    if (hostViolationKeys.has(key)) return;
    hostViolationKeys.add(key);
    violations.push(v);
  };

  const EXTERNAL_FONT_PROVIDER_HOSTS = new Set([
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "use.typekit.net",
    "use.fontawesome.com",
  ]);
  const checkExternalFontStylesheetUrl = (rawUrl) => {
    const norm = normalizeWhatwgExternalUrl(rawUrl);
    if (!/^(?:https?:)?\/\//i.test(norm)) return null;
    try {
      const u = new URL(norm.startsWith("//") ? `https:${norm}` : norm);
      const h = normalizeHostname(u.hostname);
      if (EXTERNAL_FONT_PROVIDER_HOSTS.has(h)) {
        return `${u.origin}${u.pathname}`.slice(0, 200);
      }
    } catch {
      // ignore unparseable
    }
    return null;
  };

  const inspectCssBlock = (cssText, fileRel, sourcePrefix, scanHosts = false) => {
    const { urls, imports, fontFaces } = scanCssDocument(cssText);
    if (validated.fonts) {
      if (validated.fonts.forbidExternalFonts) {
        for (const impUrl of imports) {
          const extFontUrl = checkExternalFontStylesheetUrl(impUrl);
          if (extFontUrl) {
            violations.push({
              kind: "font",
              scope: "fonts",
              metric: "forbidExternalFonts",
              file: fileRel,
              url: extFontUrl,
            });
          }
        }
      }
      for (const ff of fontFaces) {
        if (validated.fonts.requireFontDisplay) {
          if (!ff.fontDisplay || !validated.fonts.requireFontDisplay.includes(ff.fontDisplay)) {
            violations.push({
              kind: "font",
              scope: "fonts",
              metric: "requireFontDisplay",
              file: fileRel,
              fontFamily: ff.fontFamily ?? "(unnamed)",
              actual: ff.fontDisplay ?? "(missing)",
              allowed: validated.fonts.requireFontDisplay,
            });
          }
        }
        for (const srcUrl of ff.srcUrls) {
          const normSrc = normalizeWhatwgExternalUrl(srcUrl);
          if (validated.fonts.forbidExternalFonts && /^(?:https?:)?\/\//i.test(normSrc)) {
            violations.push({
              kind: "font",
              scope: "fonts",
              metric: "forbidExternalFonts",
              file: fileRel,
              fontFamily: ff.fontFamily ?? "(unnamed)",
              url: normSrc.slice(0, 200),
            });
          }
          const resolvedFont = resolveLocalAssetRef(srcUrl, fileRel, fileByRel);
          if (resolvedFont && resolvedFont.category === "font") {
            referencedFontRels.add(resolvedFont.relPath);
          }
        }
      }
    }
    if (scanHosts && hostCfg) {
      for (const u of urls) {
        recordHostViolation(
          evaluateExternalUrl(u, { fileRel, source: `${sourcePrefix}:url()`, allowedHosts: hostCfg }),
        );
      }
    }
  };

  const inspectFontAndStylesheetRefs = (parsedDoc, fileRel) => {
    for (const fontHref of parsedDoc.fontLinkRefs) {
      const refFile = resolveLocalAssetRef(fontHref, fileRel, fileByRel);
      if (refFile && refFile.category === "font") referencedFontRels.add(refFile.relPath);
      const normFontHref = normalizeWhatwgExternalUrl(fontHref);
      if (validated.fonts?.forbidExternalFonts && /^(?:https?:)?\/\//i.test(normFontHref)) {
        violations.push({
          kind: "font",
          scope: "fonts",
          metric: "forbidExternalFonts",
          file: fileRel,
          url: normFontHref.slice(0, 200),
        });
      }
    }
    if (validated.fonts?.forbidExternalFonts) {
      for (const cssHref of parsedDoc.stylesheetLinkRefs) {
        const extFontUrl = checkExternalFontStylesheetUrl(cssHref);
        if (extFontUrl) {
          violations.push({
            kind: "font",
            scope: "fonts",
            metric: "forbidExternalFonts",
            file: fileRel,
            url: extFontUrl,
          });
        }
      }
    }
  };

  for (const file of files) {
    const isHtml = file.category === "html";
    const isCss = file.category === "css";
    const isSvg = file.ext === ".svg";
    const needHostScan = hostCfg && hostScanExtSet.has(file.ext);
    const shouldReadText =
      (isHtml && (hasInitialBudget || needFontCssScan || needHostScan)) ||
      (isCss && (needFontCssScan || needHostScan)) ||
      (isSvg && (needFontCssScan || needHostScan)) ||
      (!isHtml && !isCss && !isSvg && needHostScan);

    if (!shouldReadText) continue;
    if (file.bytes > MAX_TEXT_SCAN_BYTES) {
      throw new BuildBudgetError(
        `Scanned text artifact "${file.relPath}" exceeds ${MAX_TEXT_SCAN_BYTES} byte scan limit (${file.bytes} bytes)`,
      );
    }

    const text = UTF8_LENIENT.decode(readFileBounded(file, MAX_TEXT_SCAN_BYTES));

    if (isHtml) {
      const parsed = scanHtmlDocument(text);

      // Font preloads count as referenced local fonts; check external fonts including srcdoc links
      inspectFontAndStylesheetRefs(parsed, file.relPath);

      for (const styleBlock of parsed.inlineStyles) {
        inspectCssBlock(styleBlock, file.relPath, "html:style", needHostScan);
      }

      if (needHostScan) {
        for (const item of parsed.resourceUrls) {
          recordHostViolation(
            evaluateExternalUrl(item.url, { fileRel: file.relPath, source: item.source, allowedHosts: hostCfg }),
          );
        }
        if (hostCfg.checkAnchorLinks) {
          for (const item of parsed.anchorUrls) {
            recordHostViolation(
              evaluateExternalUrl(item.url, { fileRel: file.relPath, source: item.source, allowedHosts: hostCfg }),
            );
          }
        }
        if (hostCfg.scanScripts) {
          for (const scriptBody of parsed.inlineScripts) {
            for (const found of extractExplicitUrlsFromText(scriptBody)) {
              recordHostViolation(
                evaluateExternalUrl(found.url, {
                  fileRel: file.relPath,
                  source: "html:inline-script",
                  allowedHosts: hostCfg,
                  isNamespaceContext: found.isNamespaceContext,
                }),
              );
            }
          }
        }
      }

      if (hasInitialBudget) {
        const dedup = (refs) => {
          const seen = new Map();
          for (const ref of refs) {
            const asset = resolveLocalAssetRef(ref, file.relPath, fileByRel);
            if (asset && !seen.has(asset.relPath)) seen.set(asset.relPath, asset);
          }
          return [...seen.values()];
        };
        const scripts = dedup(parsed.initialRefs.scripts);
        const stylesheets = dedup(parsed.initialRefs.stylesheets);
        const preloadFonts = dedup(parsed.initialRefs.fonts);

        const allAssets = new Map([[file.relPath, file]]);
        for (const a of [...scripts, ...stylesheets, ...preloadFonts]) allAssets.set(a.relPath, a);
        const assetList = [...allAssets.values()];
        if (initialNeedGzip || initialNeedBrotli) {
          for (const a of assetList) {
            ensureCompressed(a, { needGzip: initialNeedGzip, needBrotli: initialNeedBrotli });
          }
        }
        const sumField = (list, field) => list.reduce((acc, f) => acc + (f[field] ?? 0), 0);
        const jsBytes = sumField(scripts, "bytes");
        const jsGzipBytes = scripts.every((f) => f.gzipBytes !== null) ? sumField(scripts, "gzipBytes") : null;
        const jsBrotliBytes = scripts.every((f) => f.brotliBytes !== null) ? sumField(scripts, "brotliBytes") : null;
        const cssBytes = sumField(stylesheets, "bytes");
        const cssGzipBytes = stylesheets.every((f) => f.gzipBytes !== null) ? sumField(stylesheets, "gzipBytes") : null;
        const cssBrotliBytes = stylesheets.every((f) => f.brotliBytes !== null) ? sumField(stylesheets, "brotliBytes") : null;
        const fontBytes = sumField(preloadFonts, "bytes");

        const totalBytes = sumField(assetList, "bytes");
        const totalGzipBytes = assetList.every((f) => f.gzipBytes !== null) ? sumField(assetList, "gzipBytes") : null;
        const totalBrotliBytes = assetList.every((f) => f.brotliBytes !== null) ? sumField(assetList, "brotliBytes") : null;

        const entryReport = {
          html: file.relPath,
          scripts: scripts.length,
          stylesheets: stylesheets.length,
          preloadFonts: preloadFonts.length,
          jsBytes,
          jsGzipBytes,
          jsBrotliBytes,
          cssBytes,
          cssGzipBytes,
          cssBrotliBytes,
          fontBytes,
          totalBytes,
          totalGzipBytes,
          totalBrotliBytes,
        };
        initialPayloadReports.push(entryReport);

        const checks = [
          ["maxJsBytes", jsBytes],
          ["maxJsGzipBytes", jsGzipBytes],
          ["maxJsBrotliBytes", jsBrotliBytes],
          ["maxCssBytes", cssBytes],
          ["maxCssGzipBytes", cssGzipBytes],
          ["maxCssBrotliBytes", cssBrotliBytes],
          ["maxFontBytes", fontBytes],
          ["maxTotalBytes", totalBytes],
          ["maxTotalGzipBytes", totalGzipBytes],
          ["maxTotalBrotliBytes", totalBrotliBytes],
          ["maxScripts", scripts.length],
          ["maxStylesheets", stylesheets.length],
        ];
        for (const [metric, actual] of checks) {
          const limit = validated.initialPayload[metric];
          if (limit !== undefined && actual !== null && actual > limit) {
            violations.push({
              kind: metric.startsWith("maxScripts") || metric.startsWith("maxStylesheets") ? "count" : "size",
              scope: `initialPayload:${file.relPath}`,
              metric,
              file: file.relPath,
              actual,
              limit,
            });
          }
        }
      }
    } else if (isCss) {
      inspectCssBlock(text, file.relPath, "css", needHostScan);
    } else if (isSvg) {
      const parsedSvg = scanHtmlDocument(text, 0, { xmlMode: true });
      inspectFontAndStylesheetRefs(parsedSvg, file.relPath);
      for (const styleBlock of parsedSvg.inlineStyles) {
        inspectCssBlock(styleBlock, file.relPath, "svg:style", needHostScan);
      }
      if (needHostScan) {
        for (const item of parsedSvg.resourceUrls) {
          recordHostViolation(
            evaluateExternalUrl(item.url, { fileRel: file.relPath, source: `svg:${item.source}`, allowedHosts: hostCfg }),
          );
        }
        if (hostCfg.checkAnchorLinks) {
          for (const item of parsedSvg.anchorUrls) {
            recordHostViolation(
              evaluateExternalUrl(item.url, { fileRel: file.relPath, source: `svg:${item.source}`, allowedHosts: hostCfg }),
            );
          }
        }
        if (hostCfg.scanScripts) {
          for (const scriptBody of parsedSvg.inlineScripts) {
            for (const found of extractExplicitUrlsFromText(scriptBody)) {
              recordHostViolation(
                evaluateExternalUrl(found.url, {
                  fileRel: file.relPath,
                  source: "svg:inline-script",
                  allowedHosts: hostCfg,
                  isNamespaceContext: found.isNamespaceContext,
                }),
              );
            }
          }
        }
      }
    } else if (needHostScan) {
      if (file.category === "js" && !hostCfg.scanScripts) continue;
      for (const found of extractExplicitUrlsFromText(text)) {
        recordHostViolation(
          evaluateExternalUrl(found.url, {
            fileRel: file.relPath,
            source: `text:${file.ext}`,
            allowedHosts: hostCfg,
            isNamespaceContext: found.isNamespaceContext,
          }),
        );
      }
    }
  }

  // 5. Font budgets & hygiene
  const fontFiles = filesByCategory.font;
  const fontStats = {
    files: fontFiles.length,
    bytes: fontFiles.reduce((acc, f) => acc + f.bytes, 0),
    gzipBytes: fontFiles.every((f) => f.gzipBytes !== null) ? fontFiles.reduce((acc, f) => acc + f.gzipBytes, 0) : null,
    formats: [...new Set(fontFiles.map((f) => f.ext.replace(/^\./, "")))].sort(),
  };

  if (validated.fonts) {
    const fCfg = validated.fonts;
    if (fCfg.maxFiles !== undefined && fontFiles.length > fCfg.maxFiles) {
      violations.push({
        kind: "font",
        scope: "fonts",
        metric: "maxFiles",
        actual: fontFiles.length,
        limit: fCfg.maxFiles,
      });
    }
    if (fCfg.maxTotalBytes !== undefined && fontStats.bytes > fCfg.maxTotalBytes) {
      violations.push({
        kind: "font",
        scope: "fonts",
        metric: "maxTotalBytes",
        actual: fontStats.bytes,
        limit: fCfg.maxTotalBytes,
      });
    }
    if (fCfg.maxTotalGzipBytes !== undefined && fontStats.gzipBytes !== null && fontStats.gzipBytes > fCfg.maxTotalGzipBytes) {
      violations.push({
        kind: "font",
        scope: "fonts",
        metric: "maxTotalGzipBytes",
        actual: fontStats.gzipBytes,
        limit: fCfg.maxTotalGzipBytes,
      });
    }
    for (const ff of fontFiles) {
      if (fCfg.maxFileBytes !== undefined && ff.bytes > fCfg.maxFileBytes) {
        violations.push({
          kind: "font",
          scope: "fonts",
          metric: "maxFileBytes",
          file: ff.relPath,
          actual: ff.bytes,
          limit: fCfg.maxFileBytes,
        });
      }
      if (fCfg.allowedFormats) {
        const fmt = ff.ext.replace(/^\./, "");
        if (!fCfg.allowedFormats.includes(fmt)) {
          violations.push({
            kind: "font",
            scope: "fonts",
            metric: "allowedFormats",
            file: ff.relPath,
            actual: fmt,
            allowed: fCfg.allowedFormats,
          });
        }
      }
      if (fCfg.forbidUnreferenced && !referencedFontRels.has(ff.relPath)) {
        violations.push({
          kind: "font",
          scope: "fonts",
          metric: "forbidUnreferenced",
          file: ff.relPath,
          message: `Unreferenced font file in build output: ${ff.relPath}`,
        });
      }
    }
  }

  return buildReport({
    dir: resolvedRoot,
    totals: totalsStats,
    categories: categoryStats,
    fonts: fontStats,
    rules: ruleStats,
    initialPayloads: initialPayloadReports,
    sourceMaps: sourceMapFiles,
    violations,
    startedAt,
    finishedAt: new Date().toISOString(),
  });
}

export function buildReport({
  dir,
  totals = { files: 0, bytes: 0, gzipBytes: null, brotliBytes: null },
  categories = {},
  fonts = { files: 0, bytes: 0, gzipBytes: null, formats: [] },
  rules = [],
  initialPayloads = [],
  sourceMaps = [],
  violations = [],
  startedAt,
  finishedAt,
  error = null,
}) {
  let status = "pass";
  let exitCode = 0;
  if (error) {
    status = "error";
    exitCode = 2;
  } else if (violations.length > 0) {
    status = "fail";
    exitCode = 1;
  }

  return {
    check: CHECK_NAME,
    schemaVersion: SCHEMA_VERSION,
    status,
    exitCode,
    dir,
    startedAt,
    finishedAt,
    error,
    summary: {
      files: totals.files,
      bytes: totals.bytes,
      gzipBytes: totals.gzipBytes,
      brotliBytes: totals.brotliBytes,
      violationCount: violations.length,
    },
    totals,
    categories,
    fonts,
    rules,
    initialPayloads,
    sourceMaps,
    violations,
  };
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "n/a";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function renderMarkdownSummary(report) {
  const lines = [
    `# Build Budget Report (${report.status.toUpperCase()})`,
    "",
    `- **Directory:** \`${report.dir ?? ""}\``,
    `- **Files:** ${report.summary.files} | **Raw:** ${formatBytes(report.summary.bytes)} | **Gzip:** ${formatBytes(report.summary.gzipBytes)} | **Brotli:** ${formatBytes(report.summary.brotliBytes)}`,
    `- **Violations:** ${report.summary.violationCount}`,
    `- **Finished:** ${report.finishedAt}`,
    "",
  ];
  if (report.error) {
    lines.push(`**Error:** ${report.error}`, "");
  }
  const activeCats = Object.entries(report.categories ?? {}).filter(([, s]) => s.files > 0);
  if (activeCats.length > 0) {
    lines.push("| Category | Files | Raw | Gzip | Brotli |", "| --- | ---: | ---: | ---: | ---: |");
    for (const [cat, s] of activeCats) {
      lines.push(`| ${cat} | ${s.files} | ${formatBytes(s.bytes)} | ${formatBytes(s.gzipBytes)} | ${formatBytes(s.brotliBytes)} |`);
    }
    lines.push("");
  }
  if (report.violations.length > 0) {
    lines.push("## Violations", "");
    for (const v of report.violations) {
      if (v.kind === "allowed-host") {
        lines.push(`- **[allowed-host / ${v.reason}]** \`${v.file}\` (${v.source}): host \`${v.host}\` (\`${v.url}\`)`);
      } else if (v.kind === "source-map") {
        lines.push(`- **[source-map]** \`${v.file}\`: ${v.message}`);
      } else if (v.kind === "font" && v.metric === "requireFontDisplay") {
        lines.push(`- **[font-display]** \`${v.file}\` (${v.fontFamily}): \`${v.actual}\` not in [${v.allowed.join(", ")}]`);
      } else if (v.kind === "font" && v.metric === "forbidExternalFonts") {
        lines.push(`- **[external-font]** \`${v.file}\`: \`${v.url}\``);
      } else if (v.kind === "font" && v.metric === "allowedFormats") {
        lines.push(`- **[font-format]** \`${v.file}\`: \`${v.actual}\` not in [${v.allowed.join(", ")}]`);
      } else if (v.kind === "font" && v.metric === "forbidUnreferenced") {
        lines.push(`- **[unreferenced-font]** \`${v.file}\`: ${v.message}`);
      } else if (v.kind === "count" || v.metric === "maxFiles") {
        lines.push(`- **[${v.scope} / ${v.metric}]** ${v.actual} > ${v.limit}${v.file ? ` (\`${v.file}\`)` : ""}`);
      } else {
        lines.push(`- **[${v.scope} / ${v.metric}]** ${formatBytes(v.actual)} > ${formatBytes(v.limit)}${v.file ? ` (\`${v.file}\`)` : ""}`);
      }
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function writeReport(outDir, report) {
  const resolvedDir = ensureRealDirChain(outDir);
  const jsonPath = assertSafeOutputTarget(resolvedDir, "build-budget-report.json");
  const mdPath = assertSafeOutputTarget(resolvedDir, "build-budget-summary.md");
  writeJsonAtomic(jsonPath, report, 0o600, { fsync: true, tmpPrefix: ".build-budget-json" });
  writeFileAtomic(mdPath, renderMarkdownSummary(report), 0o600, { fsync: true, tmpPrefix: ".build-budget-md" });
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
      dir: { type: "string" },
      out: { type: "string" },
      gzip: { type: "boolean", default: false },
      brotli: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (positionals.length > 0) {
    throw new BuildBudgetError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }
  return {
    config: values.config ?? null,
    dir: values.dir ?? null,
    out: values.out ?? null,
    gzip: values.gzip,
    brotli: values.brotli,
    asJson: values.json,
    help: values.help,
  };
}

export function main(argv = process.argv.slice(2), deps = {}) {
  const stdout = deps.stdout ?? ((line) => console.log(line));
  const stderr = deps.stderr ?? ((line) => console.error(line));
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

  if (!opts.config || !opts.dir) {
    stderr(`Missing required --config <path> and --dir <dist>.\n${USAGE}`);
    return 2;
  }

  let report;
  try {
    const config = loadConfig(opts.config);
    report = runBuildBudget({
      config,
      dirPath: opts.dir,
      measureGzip: opts.gzip,
      measureBrotli: opts.brotli,
    });
  } catch (err) {
    report = buildReport({
      dir: opts.dir,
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
      `Build budget check: ${report.status.toUpperCase()} (files ${report.summary.files}, raw ${formatBytes(report.summary.bytes)}, violations ${report.summary.violationCount}).${suffix}`,
    );
  }
  if (report.error) {
    stderr(`Build budget error: ${report.error}`);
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
  process.exitCode = main();
}
