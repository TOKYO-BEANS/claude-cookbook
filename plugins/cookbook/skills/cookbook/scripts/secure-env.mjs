#!/usr/bin/env node
// Shared Cookbook .env* -> OS keyring migration helper and fail-closed --check guard.
//
// Moves named plaintext secrets out of .env* files into GNOME Keyring (Secret Service via
// `secret-tool`, attributes service=claude-keys, name=<key-name>, label=key/<key-name>),
// verifies read-back through with-key.mjs before touching any file, and atomically scrubs
// the plaintext file (replacing each secret line with a stand-in value or a comment while
// keeping all other lines, comments, and line endings byte-for-byte intact).
//
// Modes:
//   node secure-env.mjs --check [options]
//   node secure-env.mjs --migrate [options] [--execute]
//
// Security invariants:
//   - NEVER prints, logs, echoes, or includes plaintext secret values in stdout, stderr,
//     error messages, JSON reports, command-line arguments, or temporary backup files.
//   - `--check` fails closed (exit 1) on plaintext .env* / .dev.vars* files, symlinks,
//     FIFOs/special files, unreadable paths, oversized files, duplicate secret assignments,
//     or .env parse errors.
//   - `--migrate` is dry-run by default; `--execute` never overwrites a different secret
//     already stored in the keyring unless `--overwrite` is explicitly passed.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual, parseEnv } from "node:util";
import {
  SECRET_SERVICE,
  SECRET_TOOL_TIMEOUT_MS,
  checkName,
  isMain,
  readKey as defaultReadKey,
  reason,
  sessionBusEnv,
} from "./with-key.mjs";

export const MAX_ENV_BYTES = 1024 * 1024;
export const DEFAULT_STAND_IN = "set-at-release";
export const DEFAULT_IGNORE_DIRS = Object.freeze(new Set([".git", "node_modules", ".venv", "__pycache__"]));
export const SAFE_TEMPLATE_NAMES = Object.freeze(new Set([".env.example", ".env.sample", ".env.template"]));

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/;
const SECRET_LIKE_VAR_RE = /(?:^|[_-])(secret|token|password|passwd|pwd|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key|credential|signing[_-]?key)(?:$|[_-])/i;
const PUBLIC_KEY_ONLY_RE = /(?:^|[_-])public[_-]key$/i;
const PLACEHOLDER_VALUE_RE = /^(?:set-at-release|changeme|change[-_]?me|placeholder|replace[-_]?me|todo|example(?:[-_].*)?|your[-_].*|<[^>]+>|\$\{[^}]+\}|x{3,}|\*{3,})$/i;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });

const USAGE = `usage:
  node secure-env.mjs --check [options]
  node secure-env.mjs --migrate [options] [--execute]

options:
  --root <dir>                Project root (default: cwd)
  --config <path>             JSON config file (files, derivedFiles, secrets, deleteCaches, requireFiles, ignoreDirs)
  --file <relpath>            Configured env file relative to --root (repeatable)
  --derived-file <relpath>    Derived copy scrubbed only when all secrets match store (repeatable)
  --map <VAR=key[:standIn]>   Map env variable to keyring key name with optional stand-in (repeatable)
  --delete-cache <relpath>    Plaintext cache file deleted after migration succeeds (repeatable)
  --execute                   Apply changes in --migrate mode (dry-run without this flag)
  --keep-plaintext            Copy secrets to keyring without modifying env/cache files
  --overwrite                 Allow replacing a different value already stored in keyring
  --strict-templates          Also fail on secret-named non-placeholder values in .env.example/.sample/.template
  --no-scan                   In --check, inspect only explicit --file / --derived-file paths
  --json                      Print JSON report (never contains secret values)
  --help, -h                  Show this help
`;

// Error class whose message is strictly controlled by this module and never contains secret values.
export class SecureEnvError extends Error {
  constructor(message, { code = "SECURE_ENV_ERROR" } = {}) {
    super(message);
    this.name = "SecureEnvError";
    this.code = code;
  }
}

export function safeErrorMessage(err) {
  if (err instanceof SecureEnvError) return err.message;
  return reason(err);
}

// Identifies any .env* or .dev.vars* candidate filename (case-insensitive, including
// whitespace-padded names and multi-dot swap/temp names like ..env.swp).
export function isEnvCandidateName(name) {
  if (typeof name !== "string" || !name) return false;
  const trimmed = name.trim().toLowerCase();
  return /^\.+env/.test(trimmed) || /^\.+dev\.vars/.test(trimmed);
}

// Only exact lower-case template filenames with no extra suffixes or whitespace qualify.
export function isSafeTemplateName(name) {
  return typeof name === "string" && SAFE_TEMPLATE_NAMES.has(name);
}

export function validateSecretSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new SecureEnvError("secret mapping must be an object");
  }
  const allowedKeys = new Set(["variable", "key", "standIn"]);
  for (const k of Object.keys(spec)) {
    if (!allowedKeys.has(k)) throw new SecureEnvError(`secret mapping has unknown field "${k}"`);
  }
  if (typeof spec.variable !== "string" || !ENV_VAR_NAME_RE.test(spec.variable)) {
    throw new SecureEnvError(`invalid env variable name "${String(spec.variable ?? "")}"`);
  }
  try {
    checkName(spec.key);
  } catch (e) {
    throw new SecureEnvError(`secret "${spec.variable}": ${reason(e)}`);
  }
  let standIn = null;
  if (spec.standIn !== undefined && spec.standIn !== null) {
    if (typeof spec.standIn !== "string" || !spec.standIn || /[\r\n\0]/.test(spec.standIn)) {
      throw new SecureEnvError(`secret "${spec.variable}": standIn must be a non-empty single-line string without NUL`);
    }
    standIn = spec.standIn;
  }
  return { variable: spec.variable, key: spec.key, standIn };
}

export function normalizeSecretSpecs(secrets = []) {
  if (!Array.isArray(secrets)) {
    throw new SecureEnvError("secrets must be an array");
  }
  const seen = new Map();
  const out = [];
  for (const raw of secrets) {
    const spec = validateSecretSpec(raw);
    const prev = seen.get(spec.variable);
    if (prev) {
      if (prev.key !== spec.key || prev.standIn !== spec.standIn) {
        throw new SecureEnvError(`conflicting mappings for variable "${spec.variable}"`);
      }
      continue;
    }
    seen.set(spec.variable, spec);
    out.push(spec);
  }
  return out;
}

export function parseMapArg(raw) {
  if (typeof raw !== "string" || !raw.includes("=")) {
    throw new SecureEnvError('invalid --map value: expected VAR=key-name or VAR=key-name:stand-in');
  }
  const eq = raw.indexOf("=");
  const variable = raw.slice(0, eq);
  const rest = raw.slice(eq + 1);
  const colon = rest.indexOf(":");
  const key = colon >= 0 ? rest.slice(0, colon) : rest;
  const standIn = colon >= 0 ? rest.slice(colon + 1) : null;
  if (colon >= 0 && !standIn) {
    throw new SecureEnvError(`--map for "${variable}" has empty stand-in after ":"`);
  }
  return validateSecretSpec({ variable, key, standIn });
}

export function quoteEnvValue(value) {
  if (typeof value !== "string" || value.includes("\0")) {
    throw new SecureEnvError("env value cannot be quoted safely");
  }
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"') && !value.includes("\\") && !value.includes("$") && !value.includes("`") && !/[\r\n]/.test(value)) {
    return `"${value}"`;
  }
  if (!value.includes("`")) return `\`${value}\``;
  throw new SecureEnvError("env value cannot be quoted safely for round-trip parsing");
}

export function assertRealRootDir(root) {
  const absRoot = resolve(root);
  let st;
  try {
    st = lstatSync(absRoot);
  } catch (e) {
    throw new SecureEnvError(`root directory could not be inspected (${String(e?.code ?? "error")})`);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new SecureEnvError("root path must be a real directory (not a symlink)");
  }
  return absRoot;
}

function normalizeRelPath(root, relPath, label = "path") {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\0")) {
    throw new SecureEnvError(`${label} must be a non-empty relative path without NUL`);
  }
  if (relPath !== relPath.trim()) {
    throw new SecureEnvError(`${label} must not have leading or trailing whitespace`);
  }
  if (isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) {
    throw new SecureEnvError(`${label} must be relative to root`);
  }
  const parts = relPath.split(/[\\/]+/);
  if (parts.some((p) => !p || p === "." || p === "..")) {
    throw new SecureEnvError(`${label} must not contain ".", "..", or empty segments`);
  }
  const absRoot = resolve(root);
  const absTarget = resolve(absRoot, ...parts);
  const rel = relative(absRoot, absTarget);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new SecureEnvError(`${label} escapes root directory`);
  }
  return { absRoot, absTarget, relPosix: parts.join("/"), parts };
}

// Walks every segment from root to target with lstatSync so no symlinked directory or
// symlinked file can slip through.
export function assertNoSymlinkPath(root, relPath, { allowMissingLeaf = false, label = "path" } = {}) {
  const { absRoot, absTarget, relPosix, parts } = normalizeRelPath(root, relPath, label);
  let cur = absRoot;
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i]);
    const isLeaf = i === parts.length - 1;
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if (e?.code === "ENOENT" && allowMissingLeaf) {
        return { absPath: absTarget, relPosix, exists: false, stat: null };
      }
      if (e?.code === "ENOENT") {
        throw new SecureEnvError(`${relPosix}: file does not exist`, { code: "ENOENT" });
      }
      throw new SecureEnvError(`${relPosix}: path could not be inspected (${String(e?.code ?? "error")})`);
    }
    if (st.isSymbolicLink()) {
      throw new SecureEnvError(`${relPosix}: symbolic link refused`, { code: "SYMLINK" });
    }
    if (!isLeaf && !st.isDirectory()) {
      throw new SecureEnvError(`${relPosix}: parent path component is not a directory`);
    }
    if (isLeaf) {
      return { absPath: absTarget, relPosix, exists: true, stat: st };
    }
  }
  throw new SecureEnvError(`${label}: empty path`);
}

// Opens a file with O_NOFOLLOW | O_NONBLOCK, checks fstatSync.isFile(), and reads at most
// maxBytes bytes without risking TOCTOU or blocking on FIFOs/devices.
export function readRegularFileBounded(filePath, maxBytes = MAX_ENV_BYTES, displayPath = filePath) {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = openSync(filePath, flags);
  } catch (e) {
    if (e?.code === "ELOOP") throw new SecureEnvError(`${displayPath}: symbolic link refused`, { code: "SYMLINK" });
    if (e?.code === "ENOENT") throw new SecureEnvError(`${displayPath}: file does not exist`, { code: "ENOENT" });
    throw new SecureEnvError(`${displayPath}: could not be opened (${String(e?.code ?? "error")})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new SecureEnvError(`${displayPath}: must be a regular file`);
    }
    if (st.size > maxBytes) {
      throw new SecureEnvError(`${displayPath}: file exceeds maximum size (${maxBytes} bytes)`);
    }
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(65536, maxBytes + 1));
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new SecureEnvError(`${displayPath}: file exceeds maximum size (${maxBytes} bytes)`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return { buffer: Buffer.concat(chunks, total), stat: st };
  } finally {
    closeSync(fd);
  }
}

// Atomically replaces an existing regular file with mode 0600 via O_EXCL | O_NOFOLLOW temp
// file + fsync + rename, re-verifying no-symlink ancestry and target (dev, ino, size, mtimeMs)
// right before rename. Never creates backups.
export function writeFileAtomically(root, relPath, contentBuf, expectedStat = null) {
  const checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: false, label: relPath });
  if (!checked.stat.isFile()) {
    throw new SecureEnvError(`${checked.relPosix}: target must be a regular file`);
  }
  const ref = expectedStat ?? checked.stat;
  const matchesRef = (st) =>
    st.dev === ref.dev &&
    st.ino === ref.ino &&
    st.size === ref.size &&
    st.mtimeMs === ref.mtimeMs;
  if (!matchesRef(checked.stat)) {
    throw new SecureEnvError(`${checked.relPosix}: target file changed since read; refusing to overwrite`);
  }
  const dir = dirname(checked.absPath);
  const base = basename(checked.absPath);
  const tmpName = `.${base}.secure-env.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  const tmpPath = join(dir, tmpName);
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW ?? 0);

  let fd;
  try {
    fd = openSync(tmpPath, flags, 0o600);
    fchmodSync(fd, 0o600);
    let offset = 0;
    while (offset < contentBuf.length) {
      offset += writeSync(fd, contentBuf, offset, contentBuf.length - offset);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;

    const latest = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: false, label: relPath });
    if (!latest.stat.isFile() || !matchesRef(latest.stat)) {
      throw new SecureEnvError(`${checked.relPosix}: target file changed during write; refusing to overwrite`);
    }
    renameSync(tmpPath, latest.absPath);
  } catch (e) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* best-effort cleanup */ }
    }
    try { unlinkSync(tmpPath); } catch { /* best-effort cleanup */ }
    if (e instanceof SecureEnvError) throw e;
    throw new SecureEnvError(`${checked.relPosix}: atomic write failed (${String(e?.code ?? "error")})`);
  }
}

export function removeRegularFileSafely(root, relPath) {
  const checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: true, label: relPath });
  if (!checked.exists) return false;
  if (!checked.stat.isFile()) {
    throw new SecureEnvError(`${checked.relPosix}: refusing to delete non-regular file`);
  }
  unlinkSync(checked.absPath);
  return true;
}

// Strict byte-offset .env parser that tracks every assignment occurrence (including duplicates)
// and rejects NUL bytes, UTF-8 BOMs, malformed lines, unterminated quotes, trailing tokens after
// quotes, and invalid UTF-8 inside assignments. Comment lines may contain arbitrary non-NUL bytes
// so byte-preserving scrubbing keeps them untouched. Never includes line contents in errors.
export function parseEnvStrict(rawInput, displayPath = ".env") {
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput), "utf8");
  if (buf.includes(0)) {
    throw new SecureEnvError(`${displayPath}: NUL byte is not allowed in env file`, { code: "PARSE_ERROR" });
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new SecureEnvError(`${displayPath}: UTF-8 BOM is not allowed in env file`, { code: "PARSE_ERROR" });
  }

  const len = buf.length;
  let pos = 0;
  let line = 1;
  let crlfCount = 0;
  let lfCount = 0;
  const entries = [];

  const isHorizSpace = (b) => b === 0x20 || b === 0x09;

  while (pos < len) {
    const stmtStart = pos;
    const startLine = line;

    // Skip leading horizontal whitespace on the line.
    while (pos < len && isHorizSpace(buf[pos])) pos++;

    // Empty line or comment line.
    if (pos >= len || buf[pos] === 0x0a || buf[pos] === 0x0d) {
      if (pos < len && buf[pos] === 0x0d && pos + 1 < len && buf[pos + 1] === 0x0a) {
        crlfCount++;
        pos += 2;
      } else if (pos < len && buf[pos] === 0x0a) {
        lfCount++;
        pos += 1;
      } else if (pos < len && buf[pos] === 0x0d) {
        throw new SecureEnvError(`${displayPath}: line ${startLine}: bare CR line ending is not supported`, { code: "PARSE_ERROR" });
      }
      line++;
      continue;
    }

    if (buf[pos] === 0x23) {
      // Comment line: advance to end of line without forcing UTF-8 decoding on comment bytes.
      while (pos < len && buf[pos] !== 0x0a && buf[pos] !== 0x0d) pos++;
      if (pos < len && buf[pos] === 0x0d && pos + 1 < len && buf[pos + 1] === 0x0a) {
        crlfCount++;
        pos += 2;
      } else if (pos < len && buf[pos] === 0x0a) {
        lfCount++;
        pos += 1;
      } else if (pos < len && buf[pos] === 0x0d) {
        throw new SecureEnvError(`${displayPath}: line ${startLine}: bare CR line ending is not supported`, { code: "PARSE_ERROR" });
      }
      line++;
      continue;
    }

    // Parse assignment header on this line up to '='.
    const lineEnd = (() => {
      let i = pos;
      while (i < len && buf[i] !== 0x0a && buf[i] !== 0x0d) i++;
      return i;
    })();
    let headerText;
    try {
      headerText = UTF8_STRICT.decode(buf.subarray(stmtStart, lineEnd));
    } catch {
      throw new SecureEnvError(`${displayPath}: line ${startLine}: invalid UTF-8 in assignment`, { code: "PARSE_ERROR" });
    }
    const eqRel = headerText.indexOf("=");
    if (eqRel < 0) {
      throw new SecureEnvError(`${displayPath}: line ${startLine}: malformed line (missing "=" assignment)`, { code: "PARSE_ERROR" });
    }
    const lhs = headerText.slice(0, eqRel);
    const lhsMatch = /^([ \t]*)(?:(export[ \t]+))?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*$/.exec(lhs);
    if (!lhsMatch) {
      throw new SecureEnvError(`${displayPath}: line ${startLine}: invalid variable name`, { code: "PARSE_ERROR" });
    }
    const leadingIndent = lhsMatch[1];
    const exportPrefix = lhsMatch[2] ?? "";
    const variable = lhsMatch[3];
    const eqAbs = stmtStart + Buffer.byteLength(lhs, "utf8");
    pos = eqAbs + 1; // byte after '='

    // Skip horizontal whitespace after '='.
    while (pos < len && isHorizSpace(buf[pos])) pos++;

    let endLine = startLine;
    let stmtContentEnd = pos;
    let quoted = null;

    if (pos < len && (buf[pos] === 0x22 || buf[pos] === 0x27 || buf[pos] === 0x60)) {
      // Quoted value (double, single, or backtick). May span multiple lines.
      const quoteByte = buf[pos];
      quoted = String.fromCharCode(quoteByte);
      pos++; // skip opening quote
      let closed = false;
      while (pos < len) {
        if (buf[pos] === quoteByte) {
          if (quoteByte === 0x22) {
            let slashes = 0;
            for (let k = pos - 1; k >= stmtStart && buf[k] === 0x5c; k--) slashes++;
            if (slashes % 2 === 1) {
              throw new SecureEnvError(
                `${displayPath}: line ${endLine}: escaped quote inside double quotes is ambiguous across env parsers; use single quotes`,
                { code: "PARSE_ERROR" }
              );
            }
          }
          pos++;
          closed = true;
          break;
        }
        if (buf[pos] === 0x0d) {
          if (pos + 1 < len && buf[pos + 1] === 0x0a) {
            crlfCount++;
            pos += 2;
            endLine++;
            continue;
          }
          throw new SecureEnvError(`${displayPath}: line ${endLine}: bare CR line ending is not supported`, { code: "PARSE_ERROR" });
        }
        if (buf[pos] === 0x0a) {
          lfCount++;
          pos++;
          endLine++;
          continue;
        }
        pos++;
      }
      if (!closed) {
        throw new SecureEnvError(`${displayPath}: line ${startLine}: unterminated quoted value`, { code: "PARSE_ERROR" });
      }
      // After closing quote, only horizontal whitespace and an optional whitespace-preceded
      // '# comment' are permitted on the line. Adjacent '#' (e.g. "val"#rest) is refused because
      // POSIX shells concatenate it into the value while Node parseEnv drops it as a comment.
      const wsStart = pos;
      while (pos < len && isHorizSpace(buf[pos])) pos++;
      if (pos < len && buf[pos] === 0x23) {
        if (pos === wsStart) {
          throw new SecureEnvError(
            `${displayPath}: line ${endLine}: '#' immediately after closing quote is ambiguous across env parsers`,
            { code: "PARSE_ERROR" }
          );
        }
        while (pos < len && buf[pos] !== 0x0a && buf[pos] !== 0x0d) pos++;
      } else if (pos < len && buf[pos] !== 0x0a && buf[pos] !== 0x0d) {
        throw new SecureEnvError(`${displayPath}: line ${endLine}: unexpected trailing characters after quoted value`, { code: "PARSE_ERROR" });
      }
      stmtContentEnd = pos;
    } else {
      // Unquoted single-line value: refuse '#' because Node parseEnv, python-dotenv, and
      // Docker/POSIX shells disagree on whether unquoted '#' starts a comment or is part of the value.
      while (pos < len && buf[pos] !== 0x0a && buf[pos] !== 0x0d) {
        if (buf[pos] === 0x23) {
          throw new SecureEnvError(
            `${displayPath}: line ${startLine}: unquoted '#' is ambiguous across env parsers; quote the value or place comments on their own line`,
            { code: "PARSE_ERROR" }
          );
        }
        pos++;
      }
      stmtContentEnd = pos;
    }

    // Consume line ending after statement.
    let stmtEol = "";
    if (pos < len && buf[pos] === 0x0d && pos + 1 < len && buf[pos + 1] === 0x0a) {
      stmtEol = "\r\n";
      crlfCount++;
      pos += 2;
    } else if (pos < len && buf[pos] === 0x0a) {
      stmtEol = "\n";
      lfCount++;
      pos += 1;
    } else if (pos < len && buf[pos] === 0x0d) {
      throw new SecureEnvError(`${displayPath}: line ${endLine}: bare CR line ending is not supported`, { code: "PARSE_ERROR" });
    }
    line = endLine + 1;

    // Validate UTF-8 of the assignment span (up to any trailing comment if single-line).
    let stmtText;
    try {
      stmtText = UTF8_STRICT.decode(buf.subarray(stmtStart, stmtContentEnd));
    } catch {
      throw new SecureEnvError(`${displayPath}: line ${startLine}: invalid UTF-8 in assignment value`, { code: "PARSE_ERROR" });
    }

    const parsedOne = parseEnv(`${stmtText}\n`);
    if (!Object.hasOwn(parsedOne, variable)) {
      throw new SecureEnvError(`${displayPath}: line ${startLine}: assignment could not be parsed cleanly`, { code: "PARSE_ERROR" });
    }

    entries.push({
      variable,
      value: parsedOne[variable],
      rawStart: stmtStart,
      rawEnd: stmtContentEnd,
      eol: stmtEol,
      leadingIndent,
      exportPrefix,
      line: startLine,
      endLine,
      multiline: endLine > startLine,
      quoted,
    });
  }

  // Build final map matching last-wins semantics (null-prototype to avoid Object.prototype collisions),
  // and verify agreement with util.parseEnv.
  const map = Object.create(null);
  for (const entry of entries) map[entry.variable] = entry.value;

  const fullParsed = Object.assign(Object.create(null), parseEnv(buf.toString("utf8")));
  if (!isDeepStrictEqual(fullParsed, map)) {
    throw new SecureEnvError(`${displayPath}: env syntax disagreed with Node parseEnv`, { code: "PARSE_ERROR" });
  }

  return {
    entries,
    map,
    eol: crlfCount > 0 && lfCount === 0 ? "\r\n" : "\n",
  };
}

function isRealSecretValue(value, spec) {
  if (!value) return false;
  if (spec.standIn !== null && value === spec.standIn) return false;
  return true;
}

// Inspects raw bytes for any real values matching configured secret specs.
// Fails closed on parse errors.
export function inspectEnvBuffer(rawInput, secrets = [], displayPath = ".env") {
  const specs = normalizeSecretSpecs(secrets);
  const byVar = new Map(specs.map((s) => [s.variable, s]));
  const parsed = parseEnvStrict(rawInput, displayPath);

  const secretHits = [];
  const seenByVar = new Map();
  for (const entry of parsed.entries) {
    const spec = byVar.get(entry.variable);
    if (!spec) continue;
    const prev = seenByVar.get(entry.variable) ?? [];
    prev.push(entry);
    seenByVar.set(entry.variable, prev);
    if (isRealSecretValue(entry.value, spec)) {
      secretHits.push({ ...spec, entry, value: entry.value });
    }
  }

  // Defense-in-depth: also check Node's parseEnv directly.
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput), "utf8");
  const nodeParsed = parseEnv(buf.toString("utf8"));
  for (const spec of specs) {
    if (Object.hasOwn(nodeParsed, spec.variable) && isRealSecretValue(nodeParsed[spec.variable], spec)) {
      if (!secretHits.some((h) => h.variable === spec.variable)) {
        throw new SecureEnvError(`${displayPath}: parse discrepancy on secret "${spec.variable}"`, { code: "PARSE_ERROR" });
      }
    }
  }

  return { parsed, secretHits, seenByVar };
}

export function holdsMappedSecrets(rawInput, secrets = [], displayPath = ".env") {
  try {
    return inspectEnvBuffer(rawInput, secrets, displayPath).secretHits.length > 0;
  } catch {
    return true;
  }
}

// Byte-preserving scrubber: replaces only the mapped secret assignment spans while leaving
// comments, blank lines, non-secret variables, non-UTF-8 comment bytes, and CRLF/LF untouched.
export function scrubEnvBuffer(rawInput, secrets = [], displayPath = ".env") {
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput), "utf8");
  const specs = normalizeSecretSpecs(secrets);
  const { parsed, secretHits, seenByVar } = inspectEnvBuffer(buf, specs, displayPath);

  // Refuse ambiguous duplicate assignments for any secret variable that holds a real secret.
  for (const [variable, list] of seenByVar.entries()) {
    if (list.length > 1) {
      throw new SecureEnvError(
        `${displayPath}: "${variable}" is defined ${list.length} times; resolve duplicates by hand before scrubbing`
      );
    }
  }

  // Refuse multi-line secrets before touching the file.
  for (const hit of secretHits) {
    if (hit.entry.multiline || /[\r\n]/.test(hit.value)) {
      throw new SecureEnvError(
        `${displayPath}: "${hit.variable}" spans multiple lines or contains a line break; refusing to migrate or scrub`
      );
    }
  }

  if (secretHits.length === 0) {
    return { buffer: Buffer.from(buf), found: [], changed: false };
  }

  // Replace spans in reverse byte order so earlier offsets stay valid. Any inline comment
  // on the secret assignment line is replaced too so secret hints/old values on that line
  // cannot survive scrubbing; standalone comment lines stay untouched byte-for-byte.
  const replacements = [...secretHits].sort((a, b) => b.entry.rawStart - a.entry.rawStart);
  let out = buf;
  for (const hit of replacements) {
    const replacementText =
      hit.standIn !== null
        ? `${hit.entry.leadingIndent}${hit.entry.exportPrefix}${hit.variable}=${quoteEnvValue(hit.standIn)}`
        : `${hit.entry.leadingIndent}# ${hit.variable} is stored in the OS key store (key ${hit.key})`;
    const replacementBuf = Buffer.from(replacementText, "utf8");
    out = Buffer.concat([out.subarray(0, hit.entry.rawStart), replacementBuf, out.subarray(hit.entry.rawEnd)]);
  }

  // Post-scrub verification before caller ever writes to disk.
  const after = inspectEnvBuffer(out, specs, displayPath);
  if (after.secretHits.length > 0) {
    throw new SecureEnvError(`${displayPath}: post-scrub verification failed; file left unchanged`);
  }

  const secretVarSet = new Set(specs.map((s) => s.variable));
  const beforeNonSecrets = Object.create(null);
  const afterNonSecrets = Object.create(null);
  for (const [k, v] of Object.entries(parsed.map)) {
    if (!secretVarSet.has(k)) beforeNonSecrets[k] = v;
  }
  for (const [k, v] of Object.entries(after.parsed.map)) {
    if (!secretVarSet.has(k)) afterNonSecrets[k] = v;
  }
  if (!isDeepStrictEqual(beforeNonSecrets, afterNonSecrets)) {
    throw new SecureEnvError(`${displayPath}: non-secret values would have changed; file left unchanged`);
  }

  // Fail closed unconditionally if any moved secret value still appears anywhere in the
  // scrubbed bytes (for example, copied inside another variable such as a connection URL
  // or repeated in a comment), so plaintext secret material is never silently left behind.
  for (const hit of secretHits) {
    if (out.includes(Buffer.from(hit.value, "utf8"))) {
      throw new SecureEnvError(
        `${displayPath}: secret value for "${hit.variable}" still appears elsewhere in the file; scrub it manually before removing plaintext`
      );
    }
  }

  return {
    buffer: out,
    found: secretHits.map(({ variable, key, standIn, value }) => ({ variable, key, standIn, value })),
    changed: !out.equals(buf),
  };
}

// Secret Service arguments matching ~/.local/bin/with-key.mjs (recipes/keys.md).
export function secretToolStoreArgs(name) {
  try {
    checkName(name);
  } catch (e) {
    throw new SecureEnvError(reason(e));
  }
  return ["store", `--label=key/${name}`, "service", SECRET_SERVICE, "name", name];
}

export function defaultRunSecretToolStore(args, timeoutMs, { env = process.env, input } = {}) {
  return execFileSync("secret-tool", args, {
    encoding: "utf8",
    timeout: timeoutMs,
    input,
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });
}

// Stores one secret in GNOME Keyring via `secret-tool store` on stdin only.
// Never puts value in argv, env, stdout, stderr, or thrown error messages.
export function storeKeyLinux(name, value, deps = {}) {
  const {
    platform = process.platform,
    env = process.env,
    sessionBus,
    runSecretToolStore = defaultRunSecretToolStore,
  } = deps;
  const args = secretToolStoreArgs(name);
  if (platform !== "linux") {
    throw new SecureEnvError(`the key store is written on Linux only (this is ${platform})`);
  }
  if (typeof value !== "string" || !value || !value.trim()) {
    throw new SecureEnvError(`key "${name}": value must be non-empty`);
  }
  if (/[\r\n\0]/.test(value)) {
    throw new SecureEnvError(`key "${name}": value with a line break or NUL is refused`);
  }
  try {
    runSecretToolStore(args, SECRET_TOOL_TIMEOUT_MS, {
      env: sessionBusEnv(env, sessionBus),
      input: value,
    });
  } catch (e) {
    if (e?.code === "ENOENT") {
      throw new SecureEnvError("secret-tool is not installed (package libsecret-tools)");
    }
    if (e?.code === "ETIMEDOUT") {
      throw new SecureEnvError(`the key store did not answer in ${SECRET_TOOL_TIMEOUT_MS / 1000} seconds (a locked keyring waits on a prompt)`);
    }
    const detail = String(e?.code ?? (typeof e?.status === "number" ? `exit ${e.status}` : "error"));
    throw new SecureEnvError(`secret-tool could not store key "${name}" (${detail})`);
  }
}

// Reads a stored key via with-key.mjs, distinguishing "not saved" from real keyring failures.
export async function readStoredKey(name, deps = {}) {
  const readKey = deps.readKey ?? defaultReadKey;
  try {
    const res = await readKey(name, deps);
    return { exists: true, key: res.key, route: res.route };
  } catch (e) {
    const why = reason(e);
    if (why === `no key is saved as "${name}"`) {
      return { exists: false, key: null, route: null };
    }
    throw new SecureEnvError(`key "${name}": ${why}`);
  }
}

// Ensures `secret.value` is stored under `secret.key` in GNOME Keyring and verified via read-back.
// Refuses to overwrite a different stored value unless `overwrite: true`.
export async function ensureSecretStored(secret, { execute = false, overwrite = false } = {}, deps = {}) {
  const spec = validateSecretSpec({ variable: secret.variable, key: secret.key, standIn: secret.standIn });
  const value = secret.value;
  if (typeof value !== "string" || !value || !value.trim() || /[\r\n\0]/.test(value)) {
    throw new SecureEnvError(`${spec.variable}: value is empty or contains line break/NUL; refused`);
  }

  const current = await readStoredKey(spec.key, deps);
  if (current.exists) {
    if (current.key === value) {
      return { action: "already-stored", variable: spec.variable, key: spec.key };
    }
    if (current.route === "systemd-creds") {
      throw new SecureEnvError(
        `${spec.variable}: key "${spec.key}" is managed by systemd-creds credstore with a different value; update credstore instead of shadowing in GNOME Keyring`
      );
    }
    if (!overwrite) {
      throw new SecureEnvError(
        `${spec.variable}: key "${spec.key}" already holds a different value in the key store; refusing to overwrite (pass --overwrite to replace)`
      );
    }
    if (!execute) {
      return { action: "would-overwrite", variable: spec.variable, key: spec.key };
    }
    storeKeyLinux(spec.key, value, deps);
    const verified = await readStoredKey(spec.key, deps);
    if (!verified.exists || verified.key !== value) {
      throw new SecureEnvError(`${spec.variable}: key store read-back did not match after overwrite`);
    }
    return { action: "overwritten", variable: spec.variable, key: spec.key };
  }

  if (!execute) {
    return { action: "would-store", variable: spec.variable, key: spec.key };
  }

  storeKeyLinux(spec.key, value, deps);
  const verified = await readStoredKey(spec.key, deps);
  if (!verified.exists || verified.key !== value) {
    throw new SecureEnvError(`${spec.variable}: key store read-back did not match after storing`);
  }
  return { action: "stored", variable: spec.variable, key: spec.key };
}

function validateStringList(val, field) {
  if (!Array.isArray(val) || !val.every((x) => typeof x === "string" && x.length > 0)) {
    throw new SecureEnvError(`config.${field} must be an array of non-empty strings`);
  }
  return val;
}

function validateRequireFiles(val) {
  if (!Array.isArray(val)) throw new SecureEnvError("config.requireFiles must be an array");
  return val.map((item, i) => {
    if (typeof item === "string" && item.length > 0) return { path: item, contains: null };
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const allowed = new Set(["path", "contains"]);
      for (const k of Object.keys(item)) {
        if (!allowed.has(k)) throw new SecureEnvError(`config.requireFiles[${i}] has unknown field "${k}"`);
      }
      if (typeof item.path !== "string" || !item.path) {
        throw new SecureEnvError(`config.requireFiles[${i}].path must be a non-empty string`);
      }
      if (item.contains !== undefined && item.contains !== null && (typeof item.contains !== "string" || !item.contains)) {
        throw new SecureEnvError(`config.requireFiles[${i}].contains must be a non-empty string`);
      }
      return { path: item.path, contains: item.contains ?? null };
    }
    throw new SecureEnvError(`config.requireFiles[${i}] must be a string or { path, contains }`);
  });
}

export function loadConfig(configPath, root) {
  if (typeof configPath !== "string" || !configPath || configPath.includes("\0")) {
    throw new SecureEnvError("config path must be a non-empty string without NUL");
  }
  let absConfig;
  if (isAbsolute(configPath)) {
    absConfig = resolve(configPath);
  } else {
    const absRoot = assertRealRootDir(root);
    const checked = assertNoSymlinkPath(absRoot, configPath, { allowMissingLeaf: false, label: "config" });
    if (!checked.stat.isFile()) {
      throw new SecureEnvError(`${checked.relPosix}: config must be a regular file`);
    }
    absConfig = checked.absPath;
  }
  const { buffer } = readRegularFileBounded(absConfig, 256 * 1024, configPath);
  let parsed;
  try {
    parsed = JSON.parse(UTF8_STRICT.decode(buffer));
  } catch {
    throw new SecureEnvError(`${configPath}: config file is not valid UTF-8 JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SecureEnvError(`${configPath}: config must be a JSON object`);
  }
  const allowed = new Set(["files", "derivedFiles", "secrets", "deleteCaches", "requireFiles", "ignoreDirs"]);
  for (const k of Object.keys(parsed)) {
    if (!allowed.has(k)) throw new SecureEnvError(`${configPath}: unknown config field "${k}"`);
  }
  const files = parsed.files !== undefined ? validateStringList(parsed.files, "files") : [];
  const derivedFiles = parsed.derivedFiles !== undefined ? validateStringList(parsed.derivedFiles, "derivedFiles") : [];
  const deleteCaches = parsed.deleteCaches !== undefined ? validateStringList(parsed.deleteCaches, "deleteCaches") : [];
  const ignoreDirs = parsed.ignoreDirs !== undefined ? validateStringList(parsed.ignoreDirs, "ignoreDirs") : [];
  const requireFiles = parsed.requireFiles !== undefined ? validateRequireFiles(parsed.requireFiles) : [];
  const secrets = parsed.secrets !== undefined
    ? (Array.isArray(parsed.secrets) ? parsed.secrets.map(validateSecretSpec) : (() => { throw new SecureEnvError("config.secrets must be an array"); })())
    : [];
  for (const d of ignoreDirs) {
    if (d.includes("/") || d.includes("\\") || d === "." || d === ".." || isEnvCandidateName(d)) {
      throw new SecureEnvError(`config.ignoreDirs entry "${d}" must be a plain non-env directory name`);
    }
  }
  return { files, derivedFiles, secrets, deleteCaches, requireFiles, ignoreDirs };
}

function findDuplicateSecretVars(seenByVar) {
  const dups = [];
  for (const [variable, list] of seenByVar.entries()) {
    if (list.length > 1) dups.push(variable);
  }
  return dups.sort();
}

function checkTemplateFile(absPath, relPosix, secrets, { strictTemplates = false } = {}) {
  const { buffer } = readRegularFileBounded(absPath, MAX_ENV_BYTES, relPosix);
  const { parsed, secretHits, seenByVar } = inspectEnvBuffer(buffer, secrets, relPosix);
  const problems = [];
  const dupVars = findDuplicateSecretVars(seenByVar);
  if (dupVars.length > 0) {
    problems.push(`template has duplicate secret variable(s): ${dupVars.join(", ")}`);
  }
  if (secretHits.length > 0) {
    const names = [...new Set(secretHits.map((h) => h.variable))].sort();
    problems.push(`template holds real value for mapped secret(s): ${names.join(", ")}`);
  }
  if (strictTemplates) {
    const specByVar = new Map(secrets.map((s) => [s.variable, s]));
    const suspect = [];
    for (const entry of parsed.entries) {
      if (!entry.value) continue;
      const spec = specByVar.get(entry.variable);
      if (spec && spec.standIn !== null && entry.value === spec.standIn) continue;
      if (PUBLIC_KEY_ONLY_RE.test(entry.variable) && !SECRET_LIKE_VAR_RE.test(entry.variable)) continue;
      if (SECRET_LIKE_VAR_RE.test(entry.variable) && !PLACEHOLDER_VALUE_RE.test(entry.value.trim())) {
        suspect.push(entry.variable);
      }
    }
    if (suspect.length > 0) {
      const names = [...new Set(suspect)].sort();
      problems.push(`template holds non-placeholder value for secret-named key(s): ${names.join(", ")}`);
    }
  }
  return problems;
}

function checkConfiguredEnvFile(root, relPath, secrets) {
  let checked;
  try {
    checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: true, label: relPath });
  } catch (e) {
    return { path: relPath, ok: false, reason: safeErrorMessage(e) };
  }
  if (!checked.exists) {
    return { path: checked.relPosix, ok: true, status: "absent" };
  }
  if (!checked.stat.isFile()) {
    return { path: checked.relPosix, ok: false, reason: `${checked.relPosix}: must be a regular file` };
  }
  try {
    const { buffer } = readRegularFileBounded(checked.absPath, MAX_ENV_BYTES, checked.relPosix);
    const { secretHits, seenByVar } = inspectEnvBuffer(buffer, secrets, checked.relPosix);
    if (secretHits.length > 0) {
      const names = [...new Set(secretHits.map((h) => h.variable))].sort();
      return {
        path: checked.relPosix,
        ok: false,
        reason: `${checked.relPosix}: holds plaintext secret(s): ${names.join(", ")}`,
      };
    }
    const dupVars = findDuplicateSecretVars(seenByVar);
    if (dupVars.length > 0) {
      return {
        path: checked.relPosix,
        ok: false,
        reason: `${checked.relPosix}: duplicate definition(s) for secret variable(s): ${dupVars.join(", ")}`,
      };
    }
    return { path: checked.relPosix, ok: true, status: "clean" };
  } catch (e) {
    return { path: checked.relPosix, ok: false, reason: safeErrorMessage(e) };
  }
}

// Fail-closed workspace check. Returns { ok, findings, checked }.
export function checkWorkspace(opts = {}) {
  const root = assertRealRootDir(opts.root ?? process.cwd());
  const secrets = normalizeSecretSpecs(opts.secrets ?? []);
  const files = opts.files ?? [];
  const derivedFiles = opts.derivedFiles ?? [];
  const deleteCaches = opts.deleteCaches ?? [];
  const strictTemplates = Boolean(opts.strictTemplates);
  const scan = opts.scan !== false;
  const ignoreDirs = new Set([...DEFAULT_IGNORE_DIRS, ...(opts.ignoreDirs ?? [])]);

  const findings = [];
  const checked = [];
  const configuredPaths = new Set();

  // Only allow configured files to remain on disk if at least one secret mapping is defined.
  const allConfigured = [...new Set([...files, ...derivedFiles])];
  if (allConfigured.length > 0 && secrets.length === 0) {
    for (const rel of allConfigured) {
      let info;
      try {
        info = assertNoSymlinkPath(root, rel, { allowMissingLeaf: true, label: rel });
      } catch (e) {
        findings.push({ path: rel, reason: safeErrorMessage(e) });
        continue;
      }
      configuredPaths.add(info.relPosix);
      if (info.exists) {
        findings.push({
          path: info.relPosix,
          reason: `${info.relPosix}: plaintext env file present with no --map/config secret rules`,
        });
      }
    }
  } else {
    for (const rel of allConfigured) {
      const res = checkConfiguredEnvFile(root, rel, secrets);
      configuredPaths.add(res.path);
      checked.push(res);
      if (!res.ok) findings.push({ path: res.path, reason: res.reason });
    }
  }

  // Configured plaintext caches (deleteCaches) must not exist on disk.
  for (const rel of [...new Set(deleteCaches)]) {
    let info;
    try {
      info = assertNoSymlinkPath(root, rel, { allowMissingLeaf: true, label: rel });
    } catch (e) {
      findings.push({ path: rel, reason: safeErrorMessage(e) });
      continue;
    }
    if (info.exists) {
      findings.push({
        path: info.relPosix,
        reason: `${info.relPosix}: plaintext cache file must be removed`,
      });
    } else {
      checked.push({ path: info.relPosix, ok: true, status: "cache-absent" });
    }
  }

  if (scan) {
    const walk = (absDir, relPrefix) => {
      let entries;
      try {
        entries = readdirSync(absDir, { withFileTypes: true });
      } catch (e) {
        findings.push({
          path: relPrefix || ".",
          reason: `${relPrefix || "."}: directory could not be read (${String(e?.code ?? "error")})`,
        });
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        const relPosix = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        const absPath = join(absDir, ent.name);
        const candidate = isEnvCandidateName(ent.name);

        let isSymlink = ent.isSymbolicLink();
        let isDirectory = ent.isDirectory();
        let isFile = ent.isFile();
        // On DT_UNKNOWN filesystems (e.g. certain NFS/FUSE/XFS mounts) or special files,
        // all three Dirent predicates return false; fall back to lstatSync so subdirectories
        // and env files can never fail open.
        if (!isSymlink && !isDirectory && !isFile) {
          let st;
          try {
            st = lstatSync(absPath);
          } catch (e) {
            findings.push({
              path: relPosix,
              reason: `${relPosix}: path could not be inspected (${String(e?.code ?? "error")})`,
            });
            continue;
          }
          isSymlink = st.isSymbolicLink();
          isDirectory = st.isDirectory();
          isFile = st.isFile();
        }

        if (isSymlink) {
          if (candidate) {
            findings.push({ path: relPosix, reason: `${relPosix}: symbolic link env path refused` });
          }
          // Never descend into symlinked directories.
          continue;
        }

        if (isDirectory) {
          if (ignoreDirs.has(ent.name) && !candidate) continue;
          if (candidate) {
            findings.push({ path: relPosix, reason: `${relPosix}: unexpected env-named directory refused` });
          }
          walk(absPath, relPosix);
          continue;
        }

        if (!candidate) continue;
        if (configuredPaths.has(relPosix)) continue;

        if (!isFile) {
          findings.push({ path: relPosix, reason: `${relPosix}: non-regular env path refused` });
          continue;
        }

        if (isSafeTemplateName(ent.name)) {
          try {
            const templateProblems = checkTemplateFile(absPath, relPosix, secrets, { strictTemplates });
            if (templateProblems.length > 0) {
              for (const msg of templateProblems) findings.push({ path: relPosix, reason: `${relPosix}: ${msg}` });
            } else {
              checked.push({ path: relPosix, ok: true, status: "template" });
            }
          } catch (e) {
            findings.push({ path: relPosix, reason: safeErrorMessage(e) });
          }
          continue;
        }

        findings.push({
          path: relPosix,
          reason: `${relPosix}: plaintext env file is not allowed`,
        });
      }
    };
    walk(root, "");
  }

  return {
    ok: findings.length === 0,
    findings,
    checked,
  };
}

function checkReadiness(root, requireFiles) {
  for (const req of requireFiles) {
    const checked = assertNoSymlinkPath(root, req.path, { allowMissingLeaf: true, label: req.path });
    if (!checked.exists || !checked.stat.isFile()) {
      throw new SecureEnvError(`readiness check failed: required file "${checked.relPosix}" is missing`);
    }
    if (req.contains !== null) {
      const { buffer } = readRegularFileBounded(checked.absPath, MAX_ENV_BYTES, checked.relPosix);
      let text;
      try {
        text = UTF8_STRICT.decode(buffer);
      } catch {
        throw new SecureEnvError(`readiness check failed: "${checked.relPosix}" is not valid UTF-8`);
      }
      if (!text.includes(req.contains)) {
        throw new SecureEnvError(`readiness check failed: "${checked.relPosix}" does not contain required key-store reference`);
      }
    }
  }
}

// Migrates mapped secrets from configured env files into GNOME Keyring and scrubs them.
// Dry-run by default (`execute: false`). Never prints secret values.
export async function migrateWorkspace(opts = {}, deps = {}) {
  const root = assertRealRootDir(opts.root ?? process.cwd());
  const execute = Boolean(opts.execute);
  const keepPlaintext = Boolean(opts.keepPlaintext);
  const overwrite = Boolean(opts.overwrite);
  const secrets = normalizeSecretSpecs(opts.secrets ?? []);
  const files = opts.files ?? [];
  const derivedFiles = opts.derivedFiles ?? [];
  const deleteCaches = opts.deleteCaches ?? [];
  const requireFiles = validateRequireFiles(opts.requireFiles ?? []);

  if (secrets.length === 0) {
    throw new SecureEnvError("migrate requires at least one secret mapping (--map or --config)");
  }
  if (files.length === 0) {
    throw new SecureEnvError("migrate requires at least one target env file (--file or --config)");
  }

  const actions = [];
  const primaryPlans = [];
  const derivedPlans = [];
  const cachePlans = [];
  const seenPrimary = new Set();
  const seenDerived = new Set();
  const seenCaches = new Set();

  // Phase 1: Validate and parse all primary files before writing anything to keyring or disk.
  const plannedValuesByKey = new Map();
  for (const relPath of files) {
    const checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: false, label: relPath });
    if (seenPrimary.has(checked.relPosix)) continue;
    seenPrimary.add(checked.relPosix);
    if (!checked.stat.isFile()) {
      throw new SecureEnvError(`${checked.relPosix}: must be a regular file`);
    }
    const { buffer, stat } = readRegularFileBounded(checked.absPath, MAX_ENV_BYTES, checked.relPosix);
    const scrubbed = scrubEnvBuffer(buffer, secrets, checked.relPosix);
    for (const secret of scrubbed.found) {
      const prev = plannedValuesByKey.get(secret.key);
      if (prev !== undefined && prev !== secret.value) {
        throw new SecureEnvError(
          `conflicting values found across input files for key "${secret.key}"; resolve before migrating`
        );
      }
      plannedValuesByKey.set(secret.key, secret.value);
    }
    primaryPlans.push({ relPosix: checked.relPosix, scrubbed, stat });
  }

  // Phase 2: Pre-flight ALL keyring checks (conflicts, systemd-creds guards, unreachable keyring)
  // and (unless --keep-plaintext) ALL readiness, derivedFiles, and deleteCaches validations
  // BEFORE writing any keyring item or mutating any file on disk.
  const preflightResults = [];
  for (const plan of primaryPlans) {
    for (const secret of plan.scrubbed.found) {
      const pre = await ensureSecretStored(secret, { execute: false, overwrite }, deps);
      preflightResults.push({ file: plan.relPosix, secret, pre });
    }
  }

  if (!keepPlaintext) {
    if (requireFiles.length > 0) {
      checkReadiness(root, requireFiles);
    }

    for (const relPath of derivedFiles) {
      const checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: true, label: relPath });
      if (seenPrimary.has(checked.relPosix)) {
        throw new SecureEnvError(`${checked.relPosix}: path cannot be listed in both files and derivedFiles`);
      }
      if (seenDerived.has(checked.relPosix)) continue;
      seenDerived.add(checked.relPosix);
      if (!checked.exists) continue;
      if (!checked.stat.isFile()) {
        throw new SecureEnvError(`${checked.relPosix}: derived file must be a regular file`);
      }
      const { buffer, stat } = readRegularFileBounded(checked.absPath, MAX_ENV_BYTES, checked.relPosix);
      const scrubbed = scrubEnvBuffer(buffer, secrets, checked.relPosix);
      if (scrubbed.changed) {
        for (const secret of scrubbed.found) {
          const stored = await readStoredKey(secret.key, deps);
          const matchesExpected = plannedValuesByKey.has(secret.key)
            ? plannedValuesByKey.get(secret.key) === secret.value
            : stored.exists && stored.key === secret.value;
          if (!matchesExpected) {
            throw new SecureEnvError(
              `${checked.relPosix}: "${secret.variable}" differs from the key store; no keyring entries or files were modified`
            );
          }
        }
      }
      derivedPlans.push({ relPosix: checked.relPosix, scrubbed, stat });
    }

    for (const relPath of deleteCaches) {
      const checked = assertNoSymlinkPath(root, relPath, { allowMissingLeaf: true, label: relPath });
      if (seenPrimary.has(checked.relPosix) || seenDerived.has(checked.relPosix)) {
        throw new SecureEnvError(`${checked.relPosix}: path cannot be listed in both env files and deleteCaches`);
      }
      if (seenCaches.has(checked.relPosix)) continue;
      seenCaches.add(checked.relPosix);
      if (!checked.exists) continue;
      if (!checked.stat.isFile()) {
        throw new SecureEnvError(`${checked.relPosix}: refusing to delete non-regular cache file`);
      }
      cachePlans.push({ relPosix: checked.relPosix });
    }
  }

  // Phase 3: Write and verify every discovered secret in GNOME Keyring (dry-run records preflight).
  for (const item of preflightResults) {
    if (execute) {
      const res = await ensureSecretStored(item.secret, { execute: true, overwrite }, deps);
      actions.push({ file: item.file, ...res });
    } else {
      actions.push({ file: item.file, ...item.pre });
    }
  }

  if (keepPlaintext) {
    actions.push({ action: "keep-plaintext", note: "env and cache files left unchanged" });
    return { ok: true, execute, actions };
  }

  // Re-verify derivedFiles against actual stored keyring values before scrubbing disk in --execute.
  if (execute) {
    for (const plan of derivedPlans) {
      if (!plan.scrubbed.changed) continue;
      for (const secret of plan.scrubbed.found) {
        const stored = await readStoredKey(secret.key, deps);
        if (!stored.exists || stored.key !== secret.value) {
          throw new SecureEnvError(
            `${plan.relPosix}: "${secret.variable}" differs from the key store; no files were modified`
          );
        }
      }
    }
  }

  // Phase 4: Scrub primary files atomically (only after all validations & keyring read-backs succeeded).
  for (const plan of primaryPlans) {
    if (!plan.scrubbed.changed) {
      actions.push({ file: plan.relPosix, action: "no-secrets" });
      continue;
    }
    if (execute) {
      writeFileAtomically(root, plan.relPosix, plan.scrubbed.buffer, plan.stat);
      actions.push({ file: plan.relPosix, action: "scrubbed", movedCount: plan.scrubbed.found.length });
    } else {
      actions.push({ file: plan.relPosix, action: "would-scrub", movedCount: plan.scrubbed.found.length });
    }
  }

  // Phase 5: Scrub validated derived files atomically.
  for (const plan of derivedPlans) {
    if (!plan.scrubbed.changed) {
      actions.push({ file: plan.relPosix, action: "derived-clean" });
      continue;
    }
    if (execute) {
      writeFileAtomically(root, plan.relPosix, plan.scrubbed.buffer, plan.stat);
      actions.push({ file: plan.relPosix, action: "derived-scrubbed", movedCount: plan.scrubbed.found.length });
    } else {
      actions.push({ file: plan.relPosix, action: "would-scrub-derived", movedCount: plan.scrubbed.found.length });
    }
  }

  // Phase 6: Delete validated plaintext cache files only after scrubbing succeeded.
  for (const plan of cachePlans) {
    if (execute) {
      removeRegularFileSafely(root, plan.relPosix);
      actions.push({ file: plan.relPosix, action: "deleted-cache" });
    } else {
      actions.push({ file: plan.relPosix, action: "would-delete-cache" });
    }
  }

  return { ok: true, execute, actions };
}

export function parseArgs(argv) {
  const opts = {
    mode: null,
    root: process.cwd(),
    configPath: null,
    files: [],
    derivedFiles: [],
    secrets: [],
    deleteCaches: [],
    execute: false,
    keepPlaintext: false,
    overwrite: false,
    strictTemplates: false,
    scan: true,
    noScanExplicit: false,
    asJson: false,
    help: false,
  };

  const nextValue = (flag, i) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
      throw new SecureEnvError(`${flag} requires a value`, { code: "USAGE" });
    }
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--check") {
      if (opts.mode && opts.mode !== "check") throw new SecureEnvError("choose either --check or --migrate", { code: "USAGE" });
      opts.mode = "check";
    } else if (arg === "--migrate") {
      if (opts.mode && opts.mode !== "migrate") throw new SecureEnvError("choose either --check or --migrate", { code: "USAGE" });
      opts.mode = "migrate";
    } else if (arg === "--root") {
      opts.root = nextValue(arg, i);
      i++;
    } else if (arg === "--config") {
      opts.configPath = nextValue(arg, i);
      i++;
    } else if (arg === "--file") {
      opts.files.push(nextValue(arg, i));
      i++;
    } else if (arg === "--derived-file") {
      opts.derivedFiles.push(nextValue(arg, i));
      i++;
    } else if (arg === "--map") {
      opts.secrets.push(parseMapArg(nextValue(arg, i)));
      i++;
    } else if (arg === "--delete-cache") {
      opts.deleteCaches.push(nextValue(arg, i));
      i++;
    } else if (arg === "--execute") {
      opts.execute = true;
    } else if (arg === "--keep-plaintext") {
      opts.keepPlaintext = true;
    } else if (arg === "--overwrite") {
      opts.overwrite = true;
    } else if (arg === "--strict-templates") {
      opts.strictTemplates = true;
    } else if (arg === "--no-scan") {
      opts.scan = false;
      opts.noScanExplicit = true;
    } else if (arg === "--json") {
      opts.asJson = true;
    } else {
      throw new SecureEnvError(`unknown argument: ${arg}`, { code: "USAGE" });
    }
  }
  return opts;
}

export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => process.stdout.write(line));
  const err = deps.err ?? ((line) => process.stderr.write(line));

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`secure-env: ${safeErrorMessage(e)}\n`);
    err(USAGE);
    return 2;
  }

  if (opts.help) {
    out(USAGE);
    return 0;
  }

  if (!opts.mode) {
    err("secure-env: specify --check or --migrate\n");
    err(USAGE);
    return 2;
  }

  if (opts.mode === "check" && (opts.execute || opts.keepPlaintext || opts.overwrite)) {
    err("secure-env: --execute, --keep-plaintext, and --overwrite are only valid with --migrate\n");
    return 2;
  }
  if (opts.mode === "migrate" && (opts.noScanExplicit || opts.strictTemplates)) {
    err("secure-env: --no-scan and --strict-templates are only valid with --check\n");
    return 2;
  }

  try {
    let config = { files: [], derivedFiles: [], secrets: [], deleteCaches: [], requireFiles: [], ignoreDirs: [] };
    if (opts.configPath) {
      config = loadConfig(opts.configPath, opts.root);
    }

    const merged = {
      root: opts.root,
      files: [...new Set([...config.files, ...opts.files])],
      derivedFiles: [...new Set([...config.derivedFiles, ...opts.derivedFiles])],
      secrets: [...config.secrets, ...opts.secrets],
      deleteCaches: [...new Set([...config.deleteCaches, ...opts.deleteCaches])],
      requireFiles: config.requireFiles,
      ignoreDirs: config.ignoreDirs,
      strictTemplates: opts.strictTemplates,
      scan: opts.scan,
      execute: opts.execute,
      keepPlaintext: opts.keepPlaintext,
      overwrite: opts.overwrite,
    };

    merged.secrets = normalizeSecretSpecs(merged.secrets);

    if (opts.mode === "check") {
      if (!merged.scan && merged.files.length === 0 && merged.derivedFiles.length === 0) {
        err("secure-env: --no-scan requires at least one --file or --derived-file\n");
        return 2;
      }
      const result = checkWorkspace(merged);
      if (opts.asJson) {
        out(`${JSON.stringify(result, null, 2)}\n`);
      } else if (result.ok) {
        out(`secure-env: OK (${result.checked.length} checked, 0 findings)\n`);
      } else {
        for (const f of result.findings) {
          err(`secure-env: FAIL ${f.reason}\n`);
        }
      }
      return result.ok ? 0 : 1;
    }

    const result = await migrateWorkspace(merged, deps);
    if (opts.asJson) {
      out(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      if (!result.execute) out("secure-env: dry run (pass --execute to apply changes)\n");
      for (const a of result.actions) {
        if (a.variable && a.key) {
          out(`secure-env: ${a.file}: ${a.variable} -> key "${a.key}" (${a.action})\n`);
        } else if (a.file) {
          out(`secure-env: ${a.file}: ${a.action}\n`);
        } else {
          out(`secure-env: ${a.action}${a.note ? ` (${a.note})` : ""}\n`);
        }
      }
    }
    return 0;
  } catch (e) {
    err(`secure-env: ${safeErrorMessage(e)}\n`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
