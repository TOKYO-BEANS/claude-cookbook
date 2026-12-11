// Shared zero-dependency symlink-safe atomic file/JSON writers, bounded
// O_NOFOLLOW | O_NONBLOCK regular-file readers (sync & async FileHandle), and
// OS/libuv errno classifier for Node 24+ scripts.
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { lstat as lstatAsync, open as openAsync } from 'node:fs/promises';
import { constants as osConstants } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { getSystemErrorMap } from 'node:util';

export const ATOMIC_WRITE_MAX_OPEN_ATTEMPTS = 8;

const MAX_INT32 = 0x7fffffff;
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const SYSTEM_ERRNO_CODES = new Set([
  ...Object.keys(osConstants.errno),
  ...[...getSystemErrorMap().values()].map(([name]) => name),
]);

function isValidONoFollow(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_INT32;
}

function isSameRegularFileIdentity(preStat, fdStat, postStat) {
  if (!preStat || !fdStat || !postStat) return false;
  if (postStat.isSymbolicLink() || !postStat.isFile()) return false;
  const isValidId = (v) => (typeof v === 'number' && Number.isSafeInteger(v)) || typeof v === 'bigint';
  const isNonZeroIno = (v) =>
    (typeof v === 'number' && Number.isSafeInteger(v) && v !== 0) || (typeof v === 'bigint' && v !== 0n);
  return (
    isValidId(preStat.dev) &&
    isValidId(fdStat.dev) &&
    isValidId(postStat.dev) &&
    isNonZeroIno(preStat.ino) &&
    isNonZeroIno(fdStat.ino) &&
    isNonZeroIno(postStat.ino) &&
    preStat.dev === fdStat.dev &&
    preStat.ino === fdStat.ino &&
    postStat.dev === fdStat.dev &&
    postStat.ino === fdStat.ino
  );
}

function isSingleHardLink(st) {
  return st != null && (st.nlink === 1 || st.nlink === 1n);
}

function makeHardLinkRefusal(nlink) {
  if (nlink === 0 || nlink === 0n) {
    return { exists: true, ok: false, code: 'EMLINK', error: 'refusing unlinked file (nlink=0)' };
  }
  if (typeof nlink === 'number' || typeof nlink === 'bigint') {
    return { exists: true, ok: false, code: 'EMLINK', error: `refusing hard-linked file (nlink=${nlink})` };
  }
  return { exists: true, ok: false, code: 'EMLINK', error: 'refusing file with unverifiable link count' };
}

function exceedsMaxBytes(size, maxBytes) {
  if (typeof size === 'bigint') {
    return size > BigInt(maxBytes);
  }
  if (typeof size === 'number') {
    return size > maxBytes;
  }
  return false;
}

function normalizeStatField(value) {
  if (typeof value === 'bigint') {
    if (value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT) {
      return Number(value);
    }
    return value;
  }
  return value;
}

function normalizePublicStat(st) {
  const out = {
    uid: normalizeStatField(st.uid),
    mode: normalizeStatField(st.mode),
    size: normalizeStatField(st.size),
  };
  if (st.nlink !== undefined) {
    out.nlink = normalizeStatField(st.nlink);
  }
  return out;
}

/**
 * True only for `Error` instances carrying OS/libuv system error codes
 * (`os.constants.errno` union `util.getSystemErrorMap()`), excluding plain/non-Error
 * objects, Node programming errors (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`, etc.),
 * and JS built-in error subclasses (`TypeError`, `RangeError`, `SyntaxError`,
 * `ReferenceError`, `EvalError`, `URIError`, `AggregateError`).
 * @param {unknown} err
 * @returns {boolean}
 */
export function isSystemErrnoError(err) {
  if (!(err instanceof Error)) return false;
  if (
    err instanceof TypeError ||
    err instanceof RangeError ||
    err instanceof SyntaxError ||
    err instanceof ReferenceError ||
    err instanceof EvalError ||
    err instanceof URIError ||
    err instanceof AggregateError
  ) {
    return false;
  }
  return typeof err.code === 'string' && SYSTEM_ERRNO_CODES.has(err.code);
}

/**
 * Validate and resolve `@internal` read `fsOps` hooks (all-or-nothing contract).
 * @param {object|null|undefined} fsOps
 */
export function resolveReadFsOps(fsOps) {
  if (fsOps == null) {
    return {
      openFn: openSync,
      fstatFn: fstatSync,
      readFn: readSync,
      closeFn: closeSync,
      lstatFn: lstatSync,
      oNoFollow: fsConstants.O_NOFOLLOW ?? 0,
    };
  }
  if (
    typeof fsOps !== 'object' ||
    typeof fsOps.openSync !== 'function' ||
    typeof fsOps.fstatSync !== 'function' ||
    typeof fsOps.readSync !== 'function' ||
    typeof fsOps.closeSync !== 'function' ||
    (fsOps.lstatSync !== undefined && typeof fsOps.lstatSync !== 'function') ||
    (fsOps.oNoFollow !== undefined && !isValidONoFollow(fsOps.oNoFollow))
  ) {
    throw new TypeError('fsOps must provide openSync, fstatSync, readSync, and closeSync functions');
  }
  const oNoFollow = fsOps.oNoFollow ?? (fsConstants.O_NOFOLLOW ?? 0);
  if (oNoFollow === 0 && typeof fsOps.lstatSync !== 'function') {
    throw new TypeError('fsOps must provide lstatSync when O_NOFOLLOW is unavailable');
  }
  return {
    openFn: fsOps.openSync,
    fstatFn: fsOps.fstatSync,
    readFn: fsOps.readSync,
    closeFn: fsOps.closeSync,
    lstatFn: fsOps.lstatSync ?? null,
    oNoFollow,
  };
}

/**
 * Validate and resolve `@internal` async read `fsOps` hooks (all-or-nothing contract).
 * @param {object|null|undefined} fsOps
 */
export function resolveAsyncReadFsOps(fsOps) {
  if (fsOps == null) {
    return {
      openFn: openAsync,
      lstatFn: lstatAsync,
      oNoFollow: fsConstants.O_NOFOLLOW ?? 0,
    };
  }
  if (
    typeof fsOps !== 'object' ||
    typeof fsOps.open !== 'function' ||
    (fsOps.lstat !== undefined && typeof fsOps.lstat !== 'function') ||
    (fsOps.oNoFollow !== undefined && !isValidONoFollow(fsOps.oNoFollow))
  ) {
    throw new TypeError('fsOps must provide an async open function');
  }
  const oNoFollow = fsOps.oNoFollow ?? (fsConstants.O_NOFOLLOW ?? 0);
  if (oNoFollow === 0 && typeof fsOps.lstat !== 'function') {
    throw new TypeError('fsOps must provide async lstat when O_NOFOLLOW is unavailable');
  }
  return {
    openFn: fsOps.open,
    lstatFn: fsOps.lstat ?? null,
    oNoFollow,
  };
}

/**
 * Validate and resolve `@internal` atomic-write `fsOps` hooks (all-or-nothing contract).
 * @param {object|null|undefined} fsOps
 */
export function resolveWriteFsOps(fsOps) {
  if (fsOps == null) {
    return {
      mkdirFn: mkdirSync,
      openFn: openSync,
      writeFn: writeSync,
      fchmodFn: fchmodSync,
      fsyncFn: fsyncSync,
      closeFn: closeSync,
      renameFn: renameSync,
      unlinkFn: unlinkSync,
      randomHexFn: () => randomBytes(8).toString('hex'),
    };
  }
  if (
    typeof fsOps !== 'object' ||
    typeof fsOps.mkdirSync !== 'function' ||
    typeof fsOps.openSync !== 'function' ||
    typeof fsOps.writeSync !== 'function' ||
    typeof fsOps.fchmodSync !== 'function' ||
    typeof fsOps.closeSync !== 'function' ||
    typeof fsOps.renameSync !== 'function' ||
    typeof fsOps.unlinkSync !== 'function' ||
    (fsOps.fsyncSync !== undefined && typeof fsOps.fsyncSync !== 'function') ||
    (fsOps.randomHex !== undefined && typeof fsOps.randomHex !== 'function')
  ) {
    throw new TypeError(
      'fsOps must provide mkdirSync, openSync, writeSync, fchmodSync, closeSync, renameSync, and unlinkSync functions',
    );
  }
  return {
    mkdirFn: fsOps.mkdirSync,
    openFn: fsOps.openSync,
    writeFn: fsOps.writeSync,
    fchmodFn: fsOps.fchmodSync,
    fsyncFn: fsOps.fsyncSync ?? null,
    closeFn: fsOps.closeSync,
    renameFn: fsOps.renameSync,
    unlinkFn: fsOps.unlinkSync,
    randomHexFn: fsOps.randomHex ?? (() => randomBytes(8).toString('hex')),
  };
}

/**
 * FD-pinned `O_NOFOLLOW | O_NONBLOCK` bounded regular-file reader with OS/libuv
 * `isSystemErrnoError` catch filtering so programming errors rethrow cleanly.
 * @param {string} filePath
 * @param {number} maxBytes
 * @param {object|null} [options]
 * @param {object|null} [options.fsOps] @internal test-only full `{ openSync, fstatSync, readSync, closeSync }` hook
 * @param {(msg: string) => string} [options.formatError] optional formatter/sanitizer for OS errno error strings
 * @param {boolean} [options.singleLink=false] refuse files whose link count (`nlink`) is not `1`
 */
export function safeReadRegularFileNoFollow(filePath, maxBytes, options = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) {
    throw new TypeError('safeReadRegularFileNoFollow requires a non-empty filePath without NUL bytes');
  }
  if (typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('safeReadRegularFileNoFollow maxBytes must be a non-negative safe integer');
  }
  if (options != null && typeof options !== 'object') {
    throw new TypeError('safeReadRegularFileNoFollow options must be an object');
  }
  const { fsOps = null, formatError = (msg) => String(msg), singleLink = false } = options ?? {};
  if (typeof formatError !== 'function') {
    throw new TypeError('safeReadRegularFileNoFollow formatError must be a function');
  }
  if (typeof singleLink !== 'boolean') {
    throw new TypeError('safeReadRegularFileNoFollow singleLink must be a boolean');
  }
  const { openFn, fstatFn, readFn, closeFn, lstatFn, oNoFollow } = resolveReadFsOps(fsOps);

  // On platforms without O_NOFOLLOW (e.g. Windows), pre-check lstatSync({ bigint: true })
  // before opening and re-verify 64-bit (dev, ino) + post-open lstatSync against the opened FD.
  let preStat = null;
  if (oNoFollow === 0) {
    try {
      preStat = lstatFn(filePath, { bigint: true });
    } catch (err) {
      if (!isSystemErrnoError(err)) throw err;
      if (err.code === 'ENOENT') return { exists: false };
      return {
        exists: true,
        ok: false,
        code: err.code,
        error: String(formatError(err.message || err.code || 'lstat error')),
      };
    }
    if (preStat.isSymbolicLink()) {
      return { exists: true, ok: false, code: 'ELOOP', error: 'refusing symlink' };
    }
    if (!preStat.isFile()) {
      return { exists: true, ok: false, code: 'ENOTFILE', error: 'not a regular file' };
    }
    if (singleLink && preStat.nlink !== undefined && !isSingleHardLink(preStat)) {
      return makeHardLinkRefusal(preStat.nlink);
    }
  }

  let fd;
  try {
    fd = openFn(filePath, fsConstants.O_RDONLY | oNoFollow | (fsConstants.O_NONBLOCK ?? 0));
  } catch (err) {
    if (!isSystemErrnoError(err)) throw err;
    if (err.code === 'ENOENT') return { exists: false };
    if (err.code === 'ELOOP' || err.code === 'EMLINK') {
      return { exists: true, ok: false, code: 'ELOOP', error: 'refusing symlink' };
    }
    return {
      exists: true,
      ok: false,
      code: err.code,
      error: String(formatError(err.message || err.code || 'open error')),
    };
  }
  try {
    const st = oNoFollow === 0 ? fstatFn(fd, { bigint: true }) : fstatFn(fd);
    if (!st.isFile()) {
      return { exists: true, ok: false, code: 'ENOTFILE', error: 'not a regular file' };
    }
    if (oNoFollow === 0) {
      const postStat = lstatFn(filePath, { bigint: true });
      if (!isSameRegularFileIdentity(preStat, st, postStat)) {
        return {
          exists: true,
          ok: false,
          code: 'ELOOP',
          error: 'refusing symlink or raced path',
        };
      }
      if (singleLink && postStat.nlink !== undefined && !isSingleHardLink(postStat)) {
        return makeHardLinkRefusal(postStat.nlink);
      }
    }
    if (singleLink && !isSingleHardLink(st)) {
      return makeHardLinkRefusal(st.nlink);
    }
    if (exceedsMaxBytes(st.size, maxBytes)) {
      return {
        exists: true,
        ok: false,
        code: 'EFBIG',
        error: `exceeds ${maxBytes} bytes (${st.size} bytes)`,
      };
    }
    const chunks = [];
    let total = 0;
    const chunkCap = maxBytes >= 65536 ? 65536 : maxBytes + 1;
    const chunkBuf = Buffer.allocUnsafe(chunkCap);
    for (;;) {
      const remaining = maxBytes - total;
      const toRead = remaining >= chunkBuf.length ? chunkBuf.length : remaining + 1;
      const n = readFn(fd, chunkBuf, 0, toRead, null);
      if (!Number.isSafeInteger(n) || n < 0 || n > toRead) {
        throw new RangeError(`safeReadRegularFileNoFollow invalid read count (${String(n)})`);
      }
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        return {
          exists: true,
          ok: false,
          code: 'EFBIG',
          error: `exceeds ${maxBytes} bytes`,
        };
      }
      chunks.push(Buffer.from(chunkBuf.subarray(0, n)));
    }
    return {
      exists: true,
      ok: true,
      buffer: Buffer.concat(chunks, total),
      stat: normalizePublicStat(st),
    };
  } catch (err) {
    if (!isSystemErrnoError(err)) throw err;
    return {
      exists: true,
      ok: false,
      code: err.code,
      error: String(formatError(err.message || err.code || 'read error')),
    };
  } finally {
    try {
      closeFn(fd);
    } catch {
      // ignore close error
    }
  }
}

/**
 * Async FileHandle-pinned `O_NOFOLLOW | O_NONBLOCK` bounded regular-file reader.
 * Opens a single `fs.promises.open` FileHandle, validates via `handle.stat({ bigint: true })`
 * (plus pre/post `lstat({ bigint: true })` identity verification when `O_NOFOLLOW` is absent),
 * enforces optional `singleLink` (`nlink === 1`) and `maxBytes` caps, reads exclusively from
 * the open handle, and always closes it in `finally`.
 * Also exported under the alias `safeReadRegularFileAsync`.
 * @param {string} filePath
 * @param {number} maxBytes
 * @param {object|null} [options]
 * @param {object|null} [options.fsOps] @internal test-only `{ open, lstat?, oNoFollow? }` async hook
 * @param {(msg: string) => string} [options.formatError] optional formatter/sanitizer for OS errno error strings
 * @param {boolean} [options.singleLink=false] refuse files whose link count (`nlink`) is not `1`
 */
export async function safeReadRegularFileNoFollowAsync(filePath, maxBytes, options = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) {
    throw new TypeError('safeReadRegularFileNoFollowAsync requires a non-empty filePath without NUL bytes');
  }
  if (typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('safeReadRegularFileNoFollowAsync maxBytes must be a non-negative safe integer');
  }
  if (options != null && typeof options !== 'object') {
    throw new TypeError('safeReadRegularFileNoFollowAsync options must be an object');
  }
  const { fsOps = null, formatError = (msg) => String(msg), singleLink = false } = options ?? {};
  if (typeof formatError !== 'function') {
    throw new TypeError('safeReadRegularFileNoFollowAsync formatError must be a function');
  }
  if (typeof singleLink !== 'boolean') {
    throw new TypeError('safeReadRegularFileNoFollowAsync singleLink must be a boolean');
  }
  const { openFn, lstatFn, oNoFollow } = resolveAsyncReadFsOps(fsOps);

  let preStat = null;
  if (oNoFollow === 0) {
    try {
      preStat = await lstatFn(filePath, { bigint: true });
    } catch (err) {
      if (!isSystemErrnoError(err)) throw err;
      if (err.code === 'ENOENT') return { exists: false };
      return {
        exists: true,
        ok: false,
        code: err.code,
        error: String(formatError(err.message || err.code || 'lstat error')),
      };
    }
    if (preStat.isSymbolicLink()) {
      return { exists: true, ok: false, code: 'ELOOP', error: 'refusing symlink' };
    }
    if (!preStat.isFile()) {
      return { exists: true, ok: false, code: 'ENOTFILE', error: 'not a regular file' };
    }
    if (singleLink && preStat.nlink !== undefined && !isSingleHardLink(preStat)) {
      return makeHardLinkRefusal(preStat.nlink);
    }
  }

  let handle;
  try {
    handle = await openFn(filePath, fsConstants.O_RDONLY | oNoFollow | (fsConstants.O_NONBLOCK ?? 0));
  } catch (err) {
    if (!isSystemErrnoError(err)) throw err;
    if (err.code === 'ENOENT') return { exists: false };
    if (err.code === 'ELOOP' || err.code === 'EMLINK') {
      return { exists: true, ok: false, code: 'ELOOP', error: 'refusing symlink' };
    }
    return {
      exists: true,
      ok: false,
      code: err.code,
      error: String(formatError(err.message || err.code || 'open error')),
    };
  }
  try {
    if (
      handle == null ||
      typeof handle !== 'object' ||
      typeof handle.stat !== 'function' ||
      typeof handle.read !== 'function' ||
      typeof handle.close !== 'function'
    ) {
      throw new TypeError('safeReadRegularFileNoFollowAsync open must return a FileHandle with stat, read, and close');
    }
    const st = await handle.stat({ bigint: true });
    if (!st.isFile()) {
      return { exists: true, ok: false, code: 'ENOTFILE', error: 'not a regular file' };
    }
    if (oNoFollow === 0) {
      const postStat = await lstatFn(filePath, { bigint: true });
      if (!isSameRegularFileIdentity(preStat, st, postStat)) {
        return {
          exists: true,
          ok: false,
          code: 'ELOOP',
          error: 'refusing symlink or raced path',
        };
      }
      if (singleLink && postStat.nlink !== undefined && !isSingleHardLink(postStat)) {
        return makeHardLinkRefusal(postStat.nlink);
      }
    }
    if (singleLink && !isSingleHardLink(st)) {
      return makeHardLinkRefusal(st.nlink);
    }
    if (exceedsMaxBytes(st.size, maxBytes)) {
      return {
        exists: true,
        ok: false,
        code: 'EFBIG',
        error: `exceeds ${maxBytes} bytes (${st.size} bytes)`,
      };
    }
    const chunks = [];
    let total = 0;
    const chunkCap = maxBytes >= 65536 ? 65536 : maxBytes + 1;
    const chunkBuf = Buffer.allocUnsafe(chunkCap);
    for (;;) {
      const remaining = maxBytes - total;
      const toRead = remaining >= chunkBuf.length ? chunkBuf.length : remaining + 1;
      const readResult = await handle.read(chunkBuf, 0, toRead, null);
      const n = readResult?.bytesRead;
      if (!Number.isSafeInteger(n) || n < 0 || n > toRead) {
        throw new RangeError(`safeReadRegularFileNoFollowAsync invalid read count (${String(n)})`);
      }
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        return {
          exists: true,
          ok: false,
          code: 'EFBIG',
          error: `exceeds ${maxBytes} bytes`,
        };
      }
      chunks.push(Buffer.from(chunkBuf.subarray(0, n)));
    }
    return {
      exists: true,
      ok: true,
      buffer: Buffer.concat(chunks, total),
      stat: normalizePublicStat(st),
    };
  } catch (err) {
    if (!isSystemErrnoError(err)) throw err;
    return {
      exists: true,
      ok: false,
      code: err.code,
      error: String(formatError(err.message || err.code || 'read error')),
    };
  } finally {
    if (handle != null && typeof handle.close === 'function') {
      try {
        await handle.close();
      } catch {
        // ignore close error
      }
    }
  }
}

export { safeReadRegularFileNoFollowAsync as safeReadRegularFileAsync };

/**
 * Symlink-safe atomic temp-file writer using exclusive FD creation
 * (`O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW`), bounded `EEXIST` retries gated on
 * `isSystemErrnoError`, explicit byte-count-checked short-write loops, FD-pinned
 * `fchmodSync`, optional FD-pinned `fsyncSync`, single-close guarantees, and
 * post-open-only best-effort temp cleanup.
 * @param {string} filePath
 * @param {string|Buffer} content
 * @param {number} [mode=0o600]
 * @param {object|null} [options]
 * @param {object|null} [options.fsOps] @internal test-only full `{ mkdirSync, openSync, writeSync, fchmodSync, closeSync, renameSync, unlinkSync, fsyncSync?, randomHex? }` hook
 * @param {string} [options.tmpPrefix='.tmp-atomic'] basename prefix for sibling temp files (ignored when `makeTempPath` is set)
 * @param {(targetPath: string, dir: string, suffix: string) => string} [options.makeTempPath] custom sibling temp-file path builder
 * @param {boolean} [options.resolvePath=false] resolve `filePath` via `path.resolve` before `dirname`/`renameSync`
 * @param {number} [options.dirMode=0o700] permission mask passed to `mkdirSync` when creating parent directories
 * @param {boolean} [options.fsync=false] call FD-pinned `fsyncSync` before closing and renaming
 * @param {string} [options.label='writeFileAtomic'] function name prefix used in validation/short-write error messages
 * @param {(written: unknown, offset: number, total: number) => string} [options.shortWriteMessage] custom invalid-write error message builder
 */
export function writeFileAtomic(filePath, content, mode = 0o600, options = {}) {
  if (options != null && typeof options !== 'object') {
    throw new TypeError('writeFileAtomic options must be an object');
  }
  const {
    fsOps = null,
    tmpPrefix = '.tmp-atomic',
    makeTempPath = null,
    resolvePath = false,
    dirMode = 0o700,
    fsync = false,
    label = 'writeFileAtomic',
    shortWriteMessage = null,
  } = options ?? {};

  if (typeof label !== 'string' || label.length === 0) {
    throw new TypeError('writeFileAtomic label must be a non-empty string');
  }
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) {
    throw new TypeError(`${label} requires a non-empty filePath without NUL bytes`);
  }
  let buf;
  if (typeof content === 'string') {
    buf = Buffer.from(content, 'utf8');
  } else if (Buffer.isBuffer(content)) {
    buf = content;
  } else {
    throw new TypeError(`${label} requires string or Buffer content`);
  }
  if (typeof mode !== 'number' || !Number.isSafeInteger(mode) || mode < 0 || mode > 0o777) {
    throw new RangeError(`${label} mode must be an integer permission mask between 0o000 and 0o777`);
  }
  if (typeof dirMode !== 'number' || !Number.isSafeInteger(dirMode) || dirMode < 0 || dirMode > 0o777) {
    throw new RangeError(`${label} dirMode must be an integer permission mask between 0o000 and 0o777`);
  }
  if (typeof resolvePath !== 'boolean') {
    throw new TypeError(`${label} resolvePath must be a boolean`);
  }
  if (typeof fsync !== 'boolean') {
    throw new TypeError(`${label} fsync must be a boolean`);
  }
  if (makeTempPath !== null && typeof makeTempPath !== 'function') {
    throw new TypeError(`${label} makeTempPath must be a function`);
  }
  if (
    makeTempPath === null &&
    (typeof tmpPrefix !== 'string' ||
      tmpPrefix.length === 0 ||
      tmpPrefix === '.' ||
      tmpPrefix === '..' ||
      /[/\\\0]/.test(tmpPrefix))
  ) {
    throw new TypeError(`${label} tmpPrefix must be a non-empty filename prefix without path separators or NUL bytes`);
  }
  if (shortWriteMessage !== null && typeof shortWriteMessage !== 'function') {
    throw new TypeError(`${label} shortWriteMessage must be a function`);
  }

  const { mkdirFn, openFn, writeFn, fchmodFn, fsyncFn, closeFn, renameFn, unlinkFn, randomHexFn } =
    resolveWriteFsOps(fsOps);
  if (fsync && typeof fsyncFn !== 'function') {
    throw new TypeError(`${label} fsync requires fsOps.fsyncSync when fsOps is provided`);
  }
  const targetPath = resolvePath ? resolve(filePath) : filePath;
  const resolvedTarget = resolve(targetPath);
  const dir = dirname(targetPath);
  const resolvedDir = resolve(dir);

  const buildCandidate = () => {
    const suffix = randomHexFn();
    if (typeof suffix !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(suffix)) {
      throw new TypeError(`${label} randomHex must return a non-empty [A-Za-z0-9_-] token (1..64 chars)`);
    }
    const candidate = makeTempPath
      ? makeTempPath(targetPath, dir, suffix)
      : join(dir, `${tmpPrefix}-${process.pid}-${suffix}`);
    if (typeof candidate !== 'string' || candidate.length === 0 || candidate.includes('\0') || /[/\\]$/.test(candidate)) {
      throw new TypeError(
        `${label} makeTempPath must return a distinct non-empty sibling path in target directory without NUL bytes`,
      );
    }
    const resolvedCandidate = resolve(candidate);
    if (
      dirname(resolvedCandidate) !== resolvedDir ||
      resolvedCandidate === resolvedDir ||
      resolvedCandidate === resolvedTarget
    ) {
      throw new TypeError(
        `${label} makeTempPath must return a distinct non-empty sibling path in target directory without NUL bytes`,
      );
    }
    return candidate;
  };

  // Validate first suffix + sibling temp path before touching disk (mkdirFn).
  const firstCandidate = buildCandidate();
  mkdirFn(dir, { recursive: true, mode: dirMode });
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
  let fd = null;
  let tmpPath = null;
  for (let attempt = 0; attempt < ATOMIC_WRITE_MAX_OPEN_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 0 ? firstCandidate : buildCandidate();
    try {
      fd = openFn(candidate, flags, mode);
      tmpPath = candidate;
      break;
    } catch (err) {
      if (isSystemErrnoError(err) && err.code === 'EEXIST' && attempt + 1 < ATOMIC_WRITE_MAX_OPEN_ATTEMPTS) {
        continue;
      }
      throw err;
    }
  }
  let closed = false;
  let renamed = false;
  try {
    let offset = 0;
    while (offset < buf.length) {
      const remaining = buf.length - offset;
      const written = writeFn(fd, buf, offset, remaining);
      if (!Number.isSafeInteger(written) || written <= 0 || written > remaining) {
        const msg = shortWriteMessage
          ? shortWriteMessage(written, offset, buf.length)
          : `${label} invalid write count (${String(written)} at ${offset}/${buf.length} bytes)`;
        throw new Error(msg);
      }
      offset += written;
    }
    fchmodFn(fd, mode);
    if (fsync) {
      fsyncFn(fd);
    }
    closed = true;
    closeFn(fd);
    renameFn(tmpPath, targetPath);
    renamed = true;
  } finally {
    if (!closed) {
      try {
        closeFn(fd);
      } catch {
        // Preserve original error; still attempt temp cleanup below.
      }
    }
    if (!renamed) {
      try {
        unlinkFn(tmpPath);
      } catch {
        // Best-effort cleanup so original write/fchmod/fsync/close/rename error is never masked.
      }
    }
  }
}

/**
 * Symlink-safe atomic JSON writer delegating to `writeFileAtomic` after pre-disk
 * path, mode, and JSON-serializability validation.
 * @param {string} filePath
 * @param {unknown} data
 * @param {number} [mode=0o600]
 * @param {object|null} [options]
 */
export function writeJsonAtomic(filePath, data, mode = 0o600, options = {}) {
  if (options != null && typeof options !== 'object') {
    throw new TypeError('writeJsonAtomic options must be an object');
  }
  const opts = options ?? {};
  const label = opts.label === undefined ? 'writeJsonAtomic' : opts.label;
  if (typeof label !== 'string' || label.length === 0) {
    throw new TypeError('writeJsonAtomic label must be a non-empty string');
  }
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) {
    throw new TypeError(`${label} requires a non-empty filePath without NUL bytes`);
  }
  if (typeof mode !== 'number' || !Number.isSafeInteger(mode) || mode < 0 || mode > 0o777) {
    throw new RangeError(`${label} mode must be an integer permission mask between 0o000 and 0o777`);
  }
  const serialized = JSON.stringify(data, null, 2);
  if (typeof serialized !== 'string') {
    throw new TypeError(`${label} requires JSON-serializable data`);
  }
  writeFileAtomic(filePath, Buffer.from(`${serialized}\n`, 'utf8'), mode, {
    ...opts,
    resolvePath: opts.resolvePath === undefined ? true : opts.resolvePath,
    label,
  });
}
