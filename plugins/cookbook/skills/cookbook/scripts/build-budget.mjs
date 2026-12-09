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

  // Tokenize pattern into literal chars, '?', '*', '**' (with optional trailing '/')
  const tokens = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        while (pattern[i + 1] === "*") i += 1;
        if (pattern[i + 1] === "/") {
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
    if (tok === "**" || tok === "**/") {
      // Matches zero characters (for '**/' also matches zero directory segments)
      curr[0] = prev[0];
      for (let j = 1; j <= n; j += 1) {
        if (tok === "**") {
          curr[j] = prev[j] || curr[j - 1] ? 1 : 0;
        } else {
          // '**/' matches empty string OR any prefix ending at '/'
          if (prev[j]) {
            curr[j] = 1;
          } else if (value[j - 1] === "/") {
            // Check if any k < j had prev[k] === 1; track running flag below
            curr[j] = 0;
          }
        }
      }
      if (tok === "**/") {
        let seenPrev = prev[0] === 1;
        for (let j = 1; j <= n; j += 1) {
          if (prev[j]) {
            curr[j] = 1;
            seenPrev = true;
          } else if (seenPrev && value[j - 1] === "/") {
            curr[j] = 1;
          }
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

function stripCssComments(css) {
  let out = "";
  let i = 0;
  const len = css.length;
  const lower = css.toLowerCase();
  let quote = null;
  while (i < len) {
    const ch = css[i];
    if (quote) {
      if (ch === "\\" && i + 1 < len) {
        const next = decodeCssEscape(css, i).next;
        out += css.slice(i, next);
        i = next;
        continue;
      }
      out += ch;
      if (ch === quote || ch === "\n" || ch === "\r" || ch === "\f") quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && i + 1 < len) {
      const next = decodeCssEscape(css, i).next;
      out += css.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) break;
      out += " ";
      i = end + 2;
      continue;
    }
    // CSS Syntax Level 3 §4.3.6: unquoted <url-token> treats '/*' as literal URL text, never a comment
    if (lower.startsWith("url(", i) && (i === 0 || !/[A-Za-z0-9_-]/.test(css[i - 1]))) {
      let j = i + 4;
      while (j < len && /[ \t\r\n\f]/.test(css[j])) j += 1;
      if (j < len && css[j] !== '"' && css[j] !== "'" && !(css[j] === "/" && css[j + 1] === "*")) {
        while (j < len && css[j] !== ")") {
          if (css[j] === "\\" && j + 1 < len) {
            j = decodeCssEscape(css, j).next;
            continue;
          }
          j += 1;
        }
        if (j < len && css[j] === ")") j += 1;
        out += css.slice(i, j);
        i = j;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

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

function parseCssUrlTokenAt(text, startIdx) {
  const len = text.length;
  let j = startIdx + 4;
  while (j < len && /\s/.test(text[j])) j += 1;
  if (j >= len) return { url: "", next: len };
  let val = "";
  if (text[j] === '"' || text[j] === "'") {
    const q = text[j];
    j += 1;
    while (j < len && text[j] !== q && text[j] !== "\n" && text[j] !== "\r" && text[j] !== "\f") {
      if (text[j] === "\\") {
        const dec = decodeCssEscape(text, j);
        val += dec.ch;
        j = dec.next;
        continue;
      }
      val += text[j];
      j += 1;
    }
    if (j < len && text[j] === q) j += 1;
    while (j < len && /\s/.test(text[j])) j += 1;
    if (j < len && text[j] === ")") j += 1;
  } else {
    while (j < len && text[j] !== ")" && text[j] !== "\n" && text[j] !== "\r" && text[j] !== "\f") {
      if (text[j] === "\\") {
        const dec = decodeCssEscape(text, j);
        val += dec.ch;
        j = dec.next;
        continue;
      }
      val += text[j];
      j += 1;
    }
    if (j < len && text[j] === ")") j += 1;
  }
  return { url: val.trim(), next: j };
}

function parseCssImageSetAt(text, lower, openParenIdx) {
  const urls = [];
  const len = text.length;
  let j = openParenIdx + 1;
  let depth = 1;
  while (j < len && depth > 0) {
    const ch = text[j];
    if (ch === "\\" && j + 1 < len) {
      j = decodeCssEscape(text, j).next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      j += 1;
      let val = "";
      while (j < len && text[j] !== q && text[j] !== "\n" && text[j] !== "\r" && text[j] !== "\f") {
        if (text[j] === "\\") {
          const dec = decodeCssEscape(text, j);
          val += dec.ch;
          j = dec.next;
          continue;
        }
        val += text[j];
        j += 1;
      }
      if (j < len && text[j] === q) j += 1;
      // Direct string argument at depth 1 (not inside type("image/avif") or other nested function)
      if (depth === 1 && val.trim()) {
        urls.push(val.trim());
      }
      continue;
    }
    if (lower.startsWith("url(", j) && (j === 0 || !/[A-Za-z0-9_-]/.test(text[j - 1]))) {
      const parsed = parseCssUrlTokenAt(text, j);
      if (parsed.url) urls.push(parsed.url);
      j = Math.max(parsed.next, j + 4);
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    }
    j += 1;
  }
  return { urls, next: j };
}

function extractCssUrlsFromText(text) {
  const urls = [];
  const lower = text.toLowerCase();
  const len = text.length;
  let i = 0;
  let quote = null;
  while (i < len) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < len) {
        i = decodeCssEscape(text, i).next;
        continue;
      }
      if (ch === quote || ch === "\n" || ch === "\r" || ch === "\f") quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && i + 1 < len) {
      i = decodeCssEscape(text, i).next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (lower.startsWith("url(", i) && (i === 0 || !/[A-Za-z0-9_-]/.test(text[i - 1]))) {
      const parsed = parseCssUrlTokenAt(text, i);
      if (parsed.url) urls.push(parsed.url);
      i = Math.max(parsed.next, i + 4);
      continue;
    }
    if (
      (lower.startsWith("image-set(", i) || lower.startsWith("-webkit-image-set(", i)) &&
      (i === 0 || !/[A-Za-z0-9_-]/.test(text[i - 1]))
    ) {
      const openIdx = text.indexOf("(", i);
      const parsed = parseCssImageSetAt(text, lower, openIdx);
      for (const u of parsed.urls) urls.push(u);
      i = Math.max(parsed.next, openIdx + 1);
      continue;
    }
    i += 1;
  }
  return urls;
}

function extractCssImports(text) {
  const imports = [];
  const lower = text.toLowerCase();
  const len = text.length;
  let i = 0;
  let quote = null;
  while (i < len) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < len) {
        i = decodeCssEscape(text, i).next;
        continue;
      }
      if (ch === quote || ch === "\n" || ch === "\r" || ch === "\f") quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && i + 1 < len) {
      i = decodeCssEscape(text, i).next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (
      lower.startsWith("@import", i) &&
      (i === 0 || !/[A-Za-z0-9_-]/.test(text[i - 1])) &&
      (i + 7 >= len || !/[A-Za-z0-9_-]/.test(text[i + 7]))
    ) {
      let j = i + 7;
      while (j < len && /\s/.test(text[j])) j += 1;
      if (j >= len) break;
      if (text[j] === '"' || text[j] === "'") {
        const q = text[j];
        j += 1;
        let val = "";
        while (j < len && text[j] !== q && text[j] !== "\n" && text[j] !== "\r" && text[j] !== "\f") {
          if (text[j] === "\\") {
            const dec = decodeCssEscape(text, j);
            val += dec.ch;
            j = dec.next;
            continue;
          }
          val += text[j];
          j += 1;
        }
        if (val.trim()) imports.push(val.trim());
        i = j < len && text[j] === q ? j + 1 : j;
        continue;
      }
      if (lower.startsWith("url(", j)) {
        const parsed = parseCssUrlTokenAt(text, j);
        if (parsed.url) imports.push(parsed.url);
        i = Math.max(parsed.next, j + 4);
        continue;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return imports;
}

export function scanCssDocument(rawCss) {
  const css = stripCssComments(rawCss);
  const lower = css.toLowerCase();
  const urls = extractCssUrlsFromText(css);
  const imports = extractCssImports(css);
  const fontFaces = [];

  const len = css.length;
  let pos = 0;
  let outerQuote = null;
  while (pos < len) {
    const ch = css[pos];
    if (outerQuote) {
      if (ch === "\\" && pos + 1 < len) {
        pos = decodeCssEscape(css, pos).next;
        continue;
      }
      if (ch === outerQuote || ch === "\n" || ch === "\r" || ch === "\f") outerQuote = null;
      pos += 1;
      continue;
    }
    if (ch === "\\" && pos + 1 < len) {
      pos = decodeCssEscape(css, pos).next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      outerQuote = ch;
      pos += 1;
      continue;
    }
    if (
      !lower.startsWith("@font-face", pos) ||
      (pos > 0 && /[A-Za-z0-9_-]/.test(css[pos - 1])) ||
      (pos + 10 < len && /[A-Za-z0-9_-]/.test(css[pos + 10]))
    ) {
      pos += 1;
      continue;
    }
    const braceStart = css.indexOf("{", pos + 10);
    if (braceStart === -1) break;
    let i = braceStart + 1;
    let depth = 1;
    let quote = null;
    while (i < len && depth > 0) {
      const bCh = css[i];
      if (quote) {
        if (bCh === "\\" && i + 1 < len) {
          i = decodeCssEscape(css, i).next;
          continue;
        }
        if (bCh === quote || bCh === "\n" || bCh === "\r" || bCh === "\f") quote = null;
      } else if (bCh === "\\" && i + 1 < len) {
        i = decodeCssEscape(css, i).next;
        continue;
      } else if (bCh === '"' || bCh === "'") {
        quote = bCh;
      } else if (bCh === "{") {
        depth += 1;
      } else if (bCh === "}") {
        depth -= 1;
      }
      i += 1;
    }
    const body = css.slice(braceStart + 1, Math.max(braceStart + 1, i - 1));
    let fontFamily = null;
    let fontDisplay = null;
    const srcUrls = [];

    // Split declarations respecting quotes, CSS escapes, newlines, and parentheses
    const decls = [];
    let start = 0;
    let dQuote = null;
    let paren = 0;
    for (let k = 0; k <= body.length; k += 1) {
      const dCh = k < body.length ? body[k] : ";";
      if (dQuote) {
        if (dCh === "\\" && k + 1 < body.length) {
          k = decodeCssEscape(body, k).next - 1;
          continue;
        }
        if (dCh === dQuote || dCh === "\n" || dCh === "\r" || dCh === "\f") dQuote = null;
      } else if (dCh === "\\" && k + 1 < body.length) {
        k = decodeCssEscape(body, k).next - 1;
        continue;
      } else if (dCh === '"' || dCh === "'") {
        dQuote = dCh;
      } else if (dCh === "(") {
        paren += 1;
      } else if (dCh === ")" && paren > 0) {
        paren -= 1;
      } else if (dCh === ";" && paren === 0) {
        decls.push(body.slice(start, k));
        start = k + 1;
      }
    }

    for (const decl of decls) {
      const colon = decl.indexOf(":");
      if (colon === -1) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim();
      if (prop === "font-family") {
        fontFamily = val.replace(/^['"]|['"]$/g, "");
      } else if (prop === "font-display") {
        const clean = val.replace(/\s*!important\s*$/i, "").trim().toLowerCase();
        fontDisplay = clean;
      } else if (prop === "src") {
        for (const u of extractCssUrlsFromText(val)) {
          srcUrls.push(u);
        }
      }
    }
    fontFaces.push({ fontFamily, fontDisplay, srcUrls });
    pos = i;
  }

  return { urls: [...urls, ...imports], imports, fontFaces };
}

function parseSrcsetUrls(srcset) {
  const out = [];
  if (typeof srcset !== "string") return out;
  // WHATWG srcset candidate tokenizer (linear time):
  //   1. Skip leading ASCII whitespace and commas.
  //   2. Read URL up to whitespace. If the URL ends with ",", strip trailing commas (empty descriptor).
  //   3. Otherwise, skip descriptor tokens (respecting parentheses) up to the next ",".
  const len = srcset.length;
  let i = 0;
  while (i < len) {
    while (i < len && (/[\s,]/.test(srcset[i]))) i += 1;
    if (i >= len) break;
    const urlStart = i;
    while (i < len && !/\s/.test(srcset[i])) i += 1;
    let url = srcset.slice(urlStart, i);
    if (url.endsWith(",")) {
      while (url.endsWith(",")) url = url.slice(0, -1);
      if (url) out.push(url);
      continue;
    }
    if (url) out.push(url);
    // Skip descriptor up to next comma (ignoring commas inside parentheses)
    let paren = 0;
    while (i < len) {
      const ch = srcset[i];
      if (ch === "(") paren += 1;
      else if (ch === ")" && paren > 0) paren -= 1;
      else if (ch === "," && paren === 0) {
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

export function decodeHtmlEntities(input) {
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
    if (j > nameStart && j < len && input[j] === ";") {
      const name = input.slice(nameStart, j).toLowerCase();
      if (Object.hasOwn(HTML_NAMED_ENTITIES, name)) {
        out += HTML_NAMED_ENTITIES[name];
        i = j + 1;
        continue;
      }
    }
    out += "&";
    i = amp + 1;
  }
  return out;
}

const NON_SCRIPT_MIME_TYPES = new Set(["application/ld+json", "application/json", "text/template", "text/html"]);
const HTML_RAW_SKIP_TAGS = new Set(["title", "textarea", "xmp", "noembed", "noframes"]);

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

export function scanHtmlDocument(html) {
  const resourceUrls = [];
  const anchorUrls = [];
  const inlineStyles = [];
  const inlineScripts = [];
  const initialRefs = { scripts: [], stylesheets: [], fonts: [] };

  const len = html.length;
  const lowerHtml = html.toLowerCase();
  let i = 0;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;

    // HTML5 comment: abrupt-closing `<!-->` / `<!--->` plus `-->` and `--!>`
    if (html.startsWith("<!--", lt)) {
      if (html[lt + 4] === ">") {
        i = lt + 5;
        continue;
      }
      if (html[lt + 4] === "-" && html[lt + 5] === ">") {
        i = lt + 6;
        continue;
      }
      const endStd = html.indexOf("-->", lt + 4);
      const endBang = html.indexOf("--!>", lt + 4);
      if (endStd === -1 && endBang === -1) {
        i = len;
      } else if (endBang !== -1 && (endStd === -1 || endBang < endStd)) {
        i = endBang + 4;
      } else {
        i = endStd + 3;
      }
      continue;
    }

    // Doctype / declaration / closing tag
    const nextCh = html[lt + 1];
    if (!nextCh || nextCh === "!" || nextCh === "?" || nextCh === "/") {
      const gt = html.indexOf(">", lt + 1);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // HTML5 §13.2.5.6: a start tag must begin with an ASCII letter; '<1', '<-', '<:' stay in data state
    if (!/[A-Za-z]/.test(nextCh)) {
      i = lt + 1;
      continue;
    }

    // Read tag name
    let pos = lt + 1;
    while (pos < len && /[A-Za-z0-9:-]/.test(html[pos])) pos += 1;
    const tagName = html.slice(lt + 1, pos).toLowerCase();

    // Parse attributes up to closing '>'
    const attrs = Object.create(null);
    while (pos < len) {
      while (pos < len && /\s/.test(html[pos])) pos += 1;
      if (pos >= len) break;
      if (html[pos] === ">") {
        pos += 1;
        break;
      }
      if (html[pos] === "/" && html[pos + 1] === ">") {
        pos += 2;
        break;
      }
      const nameStart = pos;
      while (pos < len && !/[\s=/>]/.test(html[pos])) pos += 1;
      const attrName = html.slice(nameStart, pos).toLowerCase();
      if (!attrName) {
        pos += 1;
        continue;
      }
      while (pos < len && /\s/.test(html[pos])) pos += 1;
      let attrVal = "";
      if (html[pos] === "=") {
        pos += 1;
        while (pos < len && /\s/.test(html[pos])) pos += 1;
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
          while (pos < len && !/[\s>]/.test(html[pos])) pos += 1;
          attrVal = html.slice(vStart, pos);
        }
      }
      if (!(attrName in attrs)) attrs[attrName] = decodeHtmlEntities(attrVal);
    }

    // Inline style attribute
    if (attrs.style) {
      inlineStyles.push(attrs.style);
    }

    // Extract URLs by tag semantics
    if (tagName === "script") {
      if (attrs.src) {
        resourceUrls.push({ url: attrs.src, source: "script[src]" });
        initialRefs.scripts.push(attrs.src);
      }
      if (attrs.href) resourceUrls.push({ url: attrs.href, source: "script[href]" });
      if (attrs["xlink:href"]) resourceUrls.push({ url: attrs["xlink:href"], source: "script[xlink:href]" });
    } else if (tagName === "link" && (attrs.href || attrs.imagesrcset)) {
      const relTokens = String(attrs.rel ?? "")
        .toLowerCase()
        .split(/\s+/)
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
        } else if (relTokens.includes("modulepreload")) {
          initialRefs.scripts.push(attrs.href);
        } else if (relTokens.includes("preload")) {
          if (asVal === "script") initialRefs.scripts.push(attrs.href);
          else if (asVal === "style") initialRefs.stylesheets.push(attrs.href);
          else if (asVal === "font") initialRefs.fonts.push(attrs.href);
        }
      }
    } else if (tagName === "img" || tagName === "source") {
      if (attrs.src) resourceUrls.push({ url: attrs.src, source: `${tagName}[src]` });
      if (attrs.srcset) {
        for (const u of parseSrcsetUrls(attrs.srcset)) {
          resourceUrls.push({ url: u, source: `${tagName}[srcset]` });
        }
      }
    } else if (tagName === "iframe" || tagName === "audio" || tagName === "embed" || tagName === "track") {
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
      if (attrs.href) resourceUrls.push({ url: attrs.href, source: `${tagName}[href]` });
      if (attrs["xlink:href"]) resourceUrls.push({ url: attrs["xlink:href"], source: `${tagName}[xlink:href]` });
    } else if ((tagName === "a" || tagName === "area") && attrs.href) {
      anchorUrls.push({ url: attrs.href, source: `${tagName}[href]` });
    } else if (tagName === "meta" && String(attrs["http-equiv"] ?? "").toLowerCase() === "refresh" && attrs.content) {
      const lowerContent = attrs.content.toLowerCase();
      const uIdx = lowerContent.indexOf("url=");
      if (uIdx !== -1) {
        const refreshUrl = attrs.content.slice(uIdx + 4).trim().replace(/^['"]|['"]$/g, "");
        if (refreshUrl) resourceUrls.push({ url: refreshUrl, source: "meta[http-equiv=refresh]" });
      }
    }

    // Raw text content for <style>, <script>, and HTML5 RCDATA/rawtext elements
    // (<title>, <textarea>, <xmp>, <noembed>, <noframes>)
    if (tagName === "style" || tagName === "script" || HTML_RAW_SKIP_TAGS.has(tagName)) {
      const closeIdx = findHtmlEndTag(html, lowerHtml, tagName, pos);
      const closeTagLen = tagName.length + 2;
      if (tagName === "style" || tagName === "script") {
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
      const gt = html.indexOf(">", closeIdx + closeTagLen);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    i = pos;
  }

  return { resourceUrls, anchorUrls, inlineStyles, inlineScripts, initialRefs };
}

const URL_STOP_CHARS = new Set(['"', "'", "`", " ", "\t", "\r", "\n", "<", ">", ")", "]", "}", ",", ";", "\\"]);
const SCHEMES_PREFIXES = ["https://", "http://", "wss://", "ws://"];

export function extractExplicitUrlsFromText(text) {
  const out = [];
  const lower = text.toLowerCase();
  let pos = 0;
  while (pos < text.length) {
    let bestIdx = -1;
    let bestPrefix = "";
    for (const prefix of SCHEMES_PREFIXES) {
      const idx = lower.indexOf(prefix, pos);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestPrefix = prefix;
      }
    }
    if (bestIdx === -1) break;
    let end = bestIdx + bestPrefix.length;
    // Preserve bracketed IPv6 literal authority `[2001:db8::1]` before applying URL_STOP_CHARS
    if (text[end] === "[") {
      let v6 = end + 1;
      while (v6 < text.length && /[0-9a-fA-F:.]/.test(text[v6])) v6 += 1;
      if (v6 < text.length && text[v6] === "]") end = v6 + 1;
    }
    while (end < text.length && !URL_STOP_CHARS.has(text[end]) && text.charCodeAt(end) >= 0x20) {
      end += 1;
    }
    const candidate = text.slice(bestIdx, end);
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

function statRegularFileNoFollow(filePath) {
  const oNoFollow = fsConstants.O_NOFOLLOW ?? 0;
  if (oNoFollow === 0) {
    const pre = lstatSync(filePath);
    if (pre.isSymbolicLink()) throw new BuildBudgetError(`Refusing symbolic link: ${filePath}`);
    if (!pre.isFile()) throw new BuildBudgetError(`Not a regular file: ${filePath}`);
  }
  const fd = openSync(filePath, fsConstants.O_RDONLY | oNoFollow | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new BuildBudgetError(`Not a regular file: ${filePath}`);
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
      if (entry.isSymbolicLink()) {
        throw new BuildBudgetError(`Refusing symbolic link inside build directory: ${rel}`);
      }
      if (entry.isDirectory()) {
        stack.push({ absDir: abs, relDir: rel, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) {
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
  // Normalize protocol-relative `\\host`, `/\host`, `\/host` -> `//host`
  if (/^[/\\]{2}/.test(clean)) {
    return `//${clean.slice(2)}`;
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

  const globalNeedGzip =
    measureGzip ||
    blockNeedsGzip(validated.totals) ||
    validated.initialPayload.maxJsGzipBytes !== undefined ||
    validated.initialPayload.maxCssGzipBytes !== undefined ||
    validated.initialPayload.maxTotalGzipBytes !== undefined;
  const globalNeedBrotli =
    measureBrotli ||
    blockNeedsBrotli(validated.totals) ||
    validated.initialPayload.maxJsBrotliBytes !== undefined ||
    validated.initialPayload.maxCssBrotliBytes !== undefined ||
    validated.initialPayload.maxTotalBrotliBytes !== undefined;

  const fileByRel = new Map();
  const filesByCategory = Object.fromEntries(ASSET_CATEGORIES.map((c) => [c, []]));
  let totalReadBytes = 0;

  const readFileBounded = (file, maxBytes) => {
    if (file.bytes > maxBytes) {
      throw new BuildBudgetError(`Build file "${file.relPath}" exceeds ${maxBytes} byte limit (${file.bytes} bytes)`);
    }
    if (totalReadBytes + file.bytes > MAX_TOTAL_READ_BYTES) {
      throw new BuildBudgetError(
        `Cumulative read size exceeds ${MAX_TOTAL_READ_BYTES} byte limit at "${file.relPath}"`,
      );
    }
    const readRes = safeReadRegularFileNoFollow(file.absPath, maxBytes);
    if (!readRes.exists || !readRes.ok) {
      throw new BuildBudgetError(`Failed to read build file "${file.relPath}": ${readRes.error ?? "missing"}`);
    }
    totalReadBytes += readRes.buffer.length;
    file.bytes = readRes.buffer.length;
    return readRes.buffer;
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
      const buf = readFileBounded(file, MAX_SINGLE_FILE_BYTES);
      computeCompressedSizes(file, buf, { needGzip, needBrotli });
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

  const inspectCssBlock = (cssText, fileRel, sourcePrefix) => {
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
    if (hostCfg) {
      for (const u of urls) {
        recordHostViolation(
          evaluateExternalUrl(u, { fileRel, source: `${sourcePrefix}:url()`, allowedHosts: hostCfg }),
        );
      }
    }
  };

  for (const file of files) {
    const isHtml = file.category === "html";
    const isCss = file.category === "css";
    const needHostScan = hostCfg && hostScanExtSet.has(file.ext);
    const shouldReadText =
      (isHtml && (hasInitialBudget || needFontCssScan || needHostScan)) ||
      (isCss && (needFontCssScan || needHostScan)) ||
      (!isHtml && !isCss && needHostScan);

    if (!shouldReadText) continue;
    if (file.bytes > MAX_TEXT_SCAN_BYTES) {
      throw new BuildBudgetError(
        `Scanned text artifact "${file.relPath}" exceeds ${MAX_TEXT_SCAN_BYTES} byte scan limit (${file.bytes} bytes)`,
      );
    }

    const text = UTF8_LENIENT.decode(readFileBounded(file, MAX_TEXT_SCAN_BYTES));

    if (isHtml) {
      const parsed = scanHtmlDocument(text);

      // Font preloads count as referenced local fonts
      for (const fontHref of parsed.initialRefs.fonts) {
        const refFile = resolveLocalAssetRef(fontHref, file.relPath, fileByRel);
        if (refFile && refFile.category === "font") referencedFontRels.add(refFile.relPath);
        const normFontHref = normalizeWhatwgExternalUrl(fontHref);
        if (validated.fonts?.forbidExternalFonts && /^(?:https?:)?\/\//i.test(normFontHref)) {
          violations.push({
            kind: "font",
            scope: "fonts",
            metric: "forbidExternalFonts",
            file: file.relPath,
            url: normFontHref.slice(0, 200),
          });
        }
      }

      // Check stylesheet links pointing to Google Fonts / Typekit when forbidExternalFonts is true
      if (validated.fonts?.forbidExternalFonts) {
        for (const cssHref of parsed.initialRefs.stylesheets) {
          const extFontUrl = checkExternalFontStylesheetUrl(cssHref);
          if (extFontUrl) {
            violations.push({
              kind: "font",
              scope: "fonts",
              metric: "forbidExternalFonts",
              file: file.relPath,
              url: extFontUrl,
            });
          }
        }
      }

      for (const styleBlock of parsed.inlineStyles) {
        inspectCssBlock(styleBlock, file.relPath, "html:style");
      }

      if (hostCfg) {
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

        const sumField = (list, field) => list.reduce((acc, f) => acc + (f[field] ?? 0), 0);
        const jsBytes = sumField(scripts, "bytes");
        const jsGzipBytes = scripts.every((f) => f.gzipBytes !== null) ? sumField(scripts, "gzipBytes") : null;
        const jsBrotliBytes = scripts.every((f) => f.brotliBytes !== null) ? sumField(scripts, "brotliBytes") : null;
        const cssBytes = sumField(stylesheets, "bytes");
        const cssGzipBytes = stylesheets.every((f) => f.gzipBytes !== null) ? sumField(stylesheets, "gzipBytes") : null;
        const cssBrotliBytes = stylesheets.every((f) => f.brotliBytes !== null) ? sumField(stylesheets, "brotliBytes") : null;
        const fontBytes = sumField(preloadFonts, "bytes");

        const allAssets = new Map([[file.relPath, file]]);
        for (const a of [...scripts, ...stylesheets, ...preloadFonts]) allAssets.set(a.relPath, a);
        const assetList = [...allAssets.values()];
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
      inspectCssBlock(text, file.relPath, "css");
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
