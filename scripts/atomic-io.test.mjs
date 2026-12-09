import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ATOMIC_WRITE_MAX_OPEN_ATTEMPTS,
  isSystemErrnoError,
  resolveReadFsOps,
  resolveWriteFsOps,
  safeReadRegularFileNoFollow,
  writeFileAtomic,
  writeJsonAtomic,
} from '../plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs';

function makeErrno(code, message = code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function readModeAndBytes(filePath) {
  const fd = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const st = fstatSync(fd);
    return { mode: st.mode & 0o777, bytes: readFileSync(fd) };
  } finally {
    closeSync(fd);
  }
}

function makeNoopWriteOps(overrides = {}) {
  return {
    mkdirSync: () => {},
    openSync: () => 42,
    writeSync: (_fd, _buf, _off, len) => len,
    fchmodSync: () => {},
    fsyncSync: () => {},
    closeSync: () => {},
    renameSync: () => {},
    unlinkSync: () => {},
    randomHex: () => '0123456789abcdef',
    ...overrides,
  };
}

describe('plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs', () => {
  it('isSystemErrnoError accepts OS/libuv errnos and rejects non-Error, Node ERR_*, and JS error subclasses', () => {
    assert.equal(ATOMIC_WRITE_MAX_OPEN_ATTEMPTS, 8);

    for (const code of [
      'ENOENT',
      'EEXIST',
      'ELOOP',
      'EACCES',
      'EIO',
      'EISDIR',
      'ENOTDIR',
      'EPERM',
      'ESTALE',
      'ENOSPC',
      'EAGAIN',
      'ENXIO',
    ]) {
      assert.equal(isSystemErrnoError(makeErrno(code)), true, `expected ${code} accepted`);
    }

    for (const bad of [
      null,
      undefined,
      'EEXIST',
      123,
      true,
      {},
      { code: 'EEXIST' },
      Object.assign(Object.create(null), { code: 'EIO' }),
      new Error('no code'),
      makeErrno(''),
      makeErrno('ERR_INVALID_ARG_TYPE'),
      makeErrno('ERR_OUT_OF_RANGE'),
      makeErrno('CUSTOM_CODE'),
      Object.assign(new TypeError('bad'), { code: 'EEXIST' }),
      Object.assign(new RangeError('bad'), { code: 'ENOENT' }),
      Object.assign(new SyntaxError('bad'), { code: 'EACCES' }),
      Object.assign(new ReferenceError('bad'), { code: 'EIO' }),
      Object.assign(new EvalError('bad'), { code: 'EIO' }),
      Object.assign(new URIError('bad'), { code: 'EIO' }),
      Object.assign(new AggregateError([], 'bad'), { code: 'EIO' }),
    ]) {
      assert.equal(isSystemErrnoError(bad), false);
    }
  });

  it('resolveReadFsOps and resolveWriteFsOps enforce all-or-nothing contracts', () => {
    const defRead = resolveReadFsOps(null);
    assert.equal(typeof defRead.openFn, 'function');
    assert.equal(typeof defRead.fstatFn, 'function');
    assert.equal(typeof defRead.readFn, 'function');
    assert.equal(typeof defRead.closeFn, 'function');
    assert.equal(typeof defRead.lstatFn, 'function');
    assert.equal(defRead.oNoFollow, fsConstants.O_NOFOLLOW ?? 0);

    // Non-O_NOFOLLOW fsOps requires lstatSync and validates oNoFollow / lstatSync types
    assert.throws(
      () =>
        resolveReadFsOps({
          openSync: () => 1,
          fstatSync: () => ({ isFile: () => true, size: 0 }),
          readSync: () => 0,
          closeSync: () => {},
          oNoFollow: 0,
        }),
      TypeError,
    );
    assert.throws(
      () =>
        resolveReadFsOps({
          openSync: () => 1,
          fstatSync: () => ({ isFile: () => true, size: 0 }),
          readSync: () => 0,
          closeSync: () => {},
          lstatSync: 'not-a-fn',
        }),
      TypeError,
    );
    assert.throws(
      () =>
        resolveReadFsOps({
          openSync: () => 1,
          fstatSync: () => ({ isFile: () => true, size: 0 }),
          readSync: () => 0,
          closeSync: () => {},
          oNoFollow: -1,
        }),
      TypeError,
    );

    const defWrite = resolveWriteFsOps(undefined);
    assert.equal(typeof defWrite.mkdirFn, 'function');
    assert.equal(typeof defWrite.openFn, 'function');
    assert.equal(typeof defWrite.writeFn, 'function');
    assert.equal(typeof defWrite.fchmodFn, 'function');
    assert.equal(typeof defWrite.fsyncFn, 'function');
    assert.equal(typeof defWrite.closeFn, 'function');
    assert.equal(typeof defWrite.renameFn, 'function');
    assert.equal(typeof defWrite.unlinkFn, 'function');
    assert.equal(typeof defWrite.randomHexFn, 'function');
    assert.match(defWrite.randomHexFn(), /^[0-9a-f]{16}$/);

    // Mock fsOps omitting fsyncSync resolves fsyncFn to null (never falls back to real fsyncSync)
    const mockWithoutFsync = {
      mkdirSync: () => {},
      openSync: () => 1,
      writeSync: () => 0,
      fchmodSync: () => {},
      closeSync: () => {},
      renameSync: () => {},
      unlinkSync: () => {},
    };
    const resolvedMock = resolveWriteFsOps(mockWithoutFsync);
    assert.equal(resolvedMock.fsyncFn, null);
    assert.match(resolvedMock.randomHexFn(), /^[0-9a-f]{16}$/);

    for (const bad of ['str', 42, false, {}, { openSync: () => {} }]) {
      assert.throws(() => resolveReadFsOps(bad), TypeError);
      assert.throws(() => resolveWriteFsOps(bad), TypeError);
    }
    assert.throws(
      () => resolveWriteFsOps({ ...mockWithoutFsync, randomHex: 'not-a-fn' }),
      TypeError,
    );
    assert.throws(
      () => resolveWriteFsOps({ ...mockWithoutFsync, fsyncSync: 'not-a-fn' }),
      TypeError,
    );
  });

  it('safeReadRegularFileNoFollow handles real files, multi-chunk reads, symlinks, dirs, FIFOs, and size caps', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'cookbook-atomic-io-read-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));

    // Regular file exact size & stat metadata
    const file = join(dir, 'sample.txt');
    writeFileSync(file, 'hello', 'utf8');
    const ok = safeReadRegularFileNoFollow(file, 5);
    assert.equal(ok.exists, true);
    assert.equal(ok.ok, true);
    assert.equal(ok.buffer.toString('utf8'), 'hello');
    assert.equal(ok.stat.size, 5);
    assert.equal(typeof ok.stat.uid, 'number');
    assert.equal(typeof ok.stat.mode, 'number');

    // Empty file with maxBytes = 0
    const empty = join(dir, 'empty.txt');
    writeFileSync(empty, '', 'utf8');
    const emptyRes = safeReadRegularFileNoFollow(empty, 0);
    assert.equal(emptyRes.exists, true);
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.buffer.length, 0);

    // Multi-chunk regular file (> 64 KiB)
    const big = join(dir, 'large.bin');
    const bigData = Buffer.alloc(150 * 1024, 0x5a);
    bigData[0] = 0x01;
    bigData[bigData.length - 1] = 0xfe;
    writeFileSync(big, bigData);
    const bigOk = safeReadRegularFileNoFollow(big, bigData.length);
    assert.equal(bigOk.ok, true);
    assert.equal(Buffer.compare(bigOk.buffer, bigData), 0);

    const bigOver = safeReadRegularFileNoFollow(big, bigData.length - 1);
    assert.equal(bigOver.exists, true);
    assert.equal(bigOver.ok, false);
    assert.equal(bigOver.code, 'EFBIG');

    // Size cap exceeded
    const tooBig = safeReadRegularFileNoFollow(file, 4);
    assert.equal(tooBig.exists, true);
    assert.equal(tooBig.ok, false);
    assert.equal(tooBig.code, 'EFBIG');

    // Missing file
    assert.deepEqual(safeReadRegularFileNoFollow(join(dir, 'missing.txt'), 10), { exists: false });

    // Live symlink refused with ELOOP
    const link = join(dir, 'link.txt');
    symlinkSync(file, link);
    const linkRes = safeReadRegularFileNoFollow(link, 100);
    assert.equal(linkRes.exists, true);
    assert.equal(linkRes.ok, false);
    assert.equal(linkRes.code, 'ELOOP');

    // Dangling symlink refused with ELOOP
    const dangling = join(dir, 'dangling.txt');
    symlinkSync(join(dir, 'does-not-exist.txt'), dangling);
    const danglingRes = safeReadRegularFileNoFollow(dangling, 100);
    assert.equal(danglingRes.exists, true);
    assert.equal(danglingRes.ok, false);
    assert.equal(danglingRes.code, 'ELOOP');

    // Directory refused with ENOTFILE
    const sub = join(dir, 'subdir');
    mkdirSync(sub);
    const dirRes = safeReadRegularFileNoFollow(sub, 100);
    assert.equal(dirRes.exists, true);
    assert.equal(dirRes.ok, false);
    assert.equal(dirRes.code, 'ENOTFILE');

    // Real FIFO refused without blocking (O_NONBLOCK -> fstatSync !isFile() -> ENOTFILE)
    if (process.platform !== 'win32') {
      const fifo = join(dir, 'pipe.fifo');
      let madeFifo = false;
      try {
        execFileSync('mkfifo', [fifo], { stdio: 'ignore' });
        madeFifo = true;
      } catch {
        // mkfifo unavailable in minimal environment; mock FIFO test below still covers O_NONBLOCK + ENOTFILE
      }
      if (madeFifo) {
        const fifoRes = safeReadRegularFileNoFollow(fifo, 100);
        assert.equal(fifoRes.exists, true);
        assert.equal(fifoRes.ok, false);
        assert.equal(fifoRes.code, 'ENOTFILE');
      }
    }
  });

  it('safeReadRegularFileNoFollow enforces flags, validation, formatError, mid-read growth, and error propagation', () => {
    const mockNoFollow = fsConstants.O_NOFOLLOW || 0x20000;
    // Validation failures happen before openSync
    let openCalls = 0;
    const guardReadOps = {
      oNoFollow: mockNoFollow,
      openSync: () => {
        openCalls += 1;
        return 1;
      },
      fstatSync: () => ({ isFile: () => true, size: 0 }),
      readSync: () => 0,
      closeSync: () => {},
    };
    assert.throws(() => safeReadRegularFileNoFollow('', 10, { fsOps: guardReadOps }), TypeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a\0b', 10, { fsOps: guardReadOps }), TypeError);
    assert.throws(() => safeReadRegularFileNoFollow(123, 10, { fsOps: guardReadOps }), TypeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a', -1, { fsOps: guardReadOps }), RangeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a', 1.5, { fsOps: guardReadOps }), RangeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a', Number.NaN, { fsOps: guardReadOps }), RangeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a', 10, 'bad-options'), TypeError);
    assert.throws(() => safeReadRegularFileNoFollow('/tmp/a', 10, { fsOps: guardReadOps, formatError: 'bad' }), TypeError);
    assert.equal(openCalls, 0);

    // Exact flags passed to openSync + simulated FIFO rejection (!isFile())
    let seenFlags = null;
    let fifoCloses = 0;
    const simFifo = safeReadRegularFileNoFollow('/fake/fifo', 64, {
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: (_p, flags) => {
          seenFlags = flags;
          return 11;
        },
        fstatSync: () => ({ isFile: () => false, size: 0 }),
        readSync: () => {
          throw new Error('must not read non-regular file');
        },
        closeSync: () => {
          fifoCloses += 1;
        },
      },
    });
    assert.equal(
      seenFlags,
      fsConstants.O_RDONLY | mockNoFollow | (fsConstants.O_NONBLOCK ?? 0),
    );
    assert.equal(simFifo.ok, false);
    assert.equal(simFifo.code, 'ENOTFILE');
    assert.equal(fifoCloses, 1);

    // formatError applies to both openSync and readSync OS errnos
    const openErr = safeReadRegularFileNoFollow('/fake/open', 10, {
      formatError: (msg) => `sanitized:${msg.replace(/\n/g, ' ')}`,
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: () => {
          throw makeErrno('EACCES', 'line1\nline2');
        },
        fstatSync: () => {
          throw new Error('must not fstat');
        },
        readSync: () => 0,
        closeSync: () => {
          throw new Error('must not close');
        },
      },
    });
    assert.equal(openErr.ok, false);
    assert.equal(openErr.code, 'EACCES');
    assert.equal(openErr.error, 'sanitized:line1 line2');

    let closes = 0;
    const readErr = safeReadRegularFileNoFollow('/fake/read', 10, {
      formatError: (msg) => `sanitized:${msg}`,
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: () => 7,
        fstatSync: () => ({ isFile: () => true, size: 4, uid: 1000, mode: 0o600 }),
        readSync: () => {
          throw makeErrno('EIO', 'disk io');
        },
        closeSync: () => {
          closes += 1;
        },
      },
    });
    assert.equal(readErr.ok, false);
    assert.equal(readErr.code, 'EIO');
    assert.equal(readErr.error, 'sanitized:disk io');
    assert.equal(closes, 1);

    // Non-string formatError return is coerced to string
    const coercedErr = safeReadRegularFileNoFollow('/fake/coerced', 10, {
      formatError: () => 42,
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: () => {
          throw makeErrno('EACCES', 'denied');
        },
        fstatSync: () => ({ isFile: () => true, size: 0 }),
        readSync: () => 0,
        closeSync: () => {},
      },
    });
    assert.equal(coercedErr.ok, false);
    assert.equal(coercedErr.error, '42');

    // Mid-read growth past maxBytes fails closed with EFBIG and closes fd
    closes = 0;
    let reads = 0;
    const grew = safeReadRegularFileNoFollow('/fake/grow', 4, {
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: () => 8,
        fstatSync: () => ({ isFile: () => true, size: 2, uid: 1000, mode: 0o600 }),
        readSync: (_fd, buf, off, len) => {
          reads += 1;
          if (reads === 1) {
            buf.write('abc', off, 3, 'utf8');
            return 3;
          }
          const n = Math.min(2, len);
          buf.write('de', off, n, 'utf8');
          return n;
        },
        closeSync: () => {
          closes += 1;
        },
      },
    });
    assert.equal(grew.ok, false);
    assert.equal(grew.code, 'EFBIG');
    assert.equal(closes, 1);

    // maxBytes = 0 with virtual/growing file reporting size 0 but returning 1 byte fails closed
    closes = 0;
    const grewFromZero = safeReadRegularFileNoFollow('/fake/zero-grow', 0, {
      fsOps: {
        oNoFollow: mockNoFollow,
        openSync: () => 9,
        fstatSync: () => ({ isFile: () => true, size: 0, uid: 1000, mode: 0o600 }),
        readSync: (_fd, buf, off) => {
          buf[off] = 0x41;
          return 1;
        },
        closeSync: () => {
          closes += 1;
        },
      },
    });
    assert.equal(grewFromZero.ok, false);
    assert.equal(grewFromZero.code, 'EFBIG');
    assert.equal(closes, 1);

    // Invalid readSync return counts throw RangeError and still close fd
    for (const badCount of [-1, 1.5, Number.NaN, 999]) {
      closes = 0;
      assert.throws(
        () =>
          safeReadRegularFileNoFollow('/fake/bad-count', 10, {
            fsOps: {
              oNoFollow: mockNoFollow,
              openSync: () => 12,
              fstatSync: () => ({ isFile: () => true, size: 5 }),
              readSync: () => badCount,
              closeSync: () => {
                closes += 1;
              },
            },
          }),
        RangeError,
      );
      assert.equal(closes, 1);
    }

    // Plain object { code: 'ENOENT' } is NOT treated as an OS errno — it rethrows
    assert.throws(
      () =>
        safeReadRegularFileNoFollow('/fake/plain-errno', 10, {
          fsOps: {
            oNoFollow: mockNoFollow,
            openSync: () => {
              throw { code: 'ENOENT' };
            },
            fstatSync: () => ({ isFile: () => true, size: 0 }),
            readSync: () => 0,
            closeSync: () => {},
          },
        }),
      (err) => err && err.code === 'ENOENT' && !(err instanceof Error),
    );
  });

  it('safeReadRegularFileNoFollow blocks raced symlinks when O_NOFOLLOW is absent', () => {
    // Symlink swapped in between pre-open lstatSync and openSync: opened FD belongs to target inode -> refused before any read
    let readCalled = 0;
    let closeCalled = 0;
    let lstatCalls = 0;
    const raced = safeReadRegularFileNoFollow('/fake/raced.txt', 100, {
      fsOps: {
        oNoFollow: 0,
        lstatSync: () => {
          lstatCalls += 1;
          if (lstatCalls === 1) {
            return { isSymbolicLink: () => false, isFile: () => true, dev: 1, ino: 1001, size: 5 };
          }
          // After openSync, path is now a symlink (even if attacker swapped it back, inode mismatch also rejects)
          return { isSymbolicLink: () => true, isFile: () => false, dev: 1, ino: 2002, size: 12 };
        },
        openSync: () => 31,
        fstatSync: () => ({ isFile: () => true, dev: 1, ino: 9999, uid: 0, mode: 0o644, size: 12 }),
        readSync: () => {
          readCalled += 1;
          return 0;
        },
        closeSync: () => {
          closeCalled += 1;
        },
      },
    });
    assert.equal(raced.exists, true);
    assert.equal(raced.ok, false);
    assert.equal(raced.code, 'ELOOP');
    assert.equal(readCalled, 0);
    assert.equal(closeCalled, 1);

    // Symlink swapped in before openSync and swapped back to original regular file before post-lstat:
    // fstatSync(fd) still has the symlink target's inode (9999 !== 1001) -> refused before any read
    readCalled = 0;
    closeCalled = 0;
    const swappedBack = safeReadRegularFileNoFollow('/fake/raced-back.txt', 100, {
      fsOps: {
        oNoFollow: 0,
        lstatSync: () => ({ isSymbolicLink: () => false, isFile: () => true, dev: 1, ino: 1001, size: 5 }),
        openSync: () => 32,
        fstatSync: () => ({ isFile: () => true, dev: 1, ino: 9999, uid: 0, mode: 0o644, size: 5 }),
        readSync: () => {
          readCalled += 1;
          return 0;
        },
        closeSync: () => {
          closeCalled += 1;
        },
      },
    });
    assert.equal(swappedBack.exists, true);
    assert.equal(swappedBack.ok, false);
    assert.equal(swappedBack.code, 'ELOOP');
    assert.equal(readCalled, 0);
    assert.equal(closeCalled, 1);

    // Unverifiable zero inode without O_NOFOLLOW fails closed
    closeCalled = 0;
    const zeroIno = safeReadRegularFileNoFollow('/fake/zero-ino.txt', 100, {
      fsOps: {
        oNoFollow: 0,
        lstatSync: () => ({ isSymbolicLink: () => false, isFile: () => true, dev: 1, ino: 0, size: 5 }),
        openSync: () => 33,
        fstatSync: () => ({ isFile: () => true, dev: 1, ino: 0, uid: 0, mode: 0o644, size: 5 }),
        readSync: () => 0,
        closeSync: () => {
          closeCalled += 1;
        },
      },
    });
    assert.equal(zeroIno.exists, true);
    assert.equal(zeroIno.ok, false);
    assert.equal(zeroIno.code, 'ELOOP');
    assert.equal(closeCalled, 1);

    // Pre-existing symlink without O_NOFOLLOW is refused without calling openSync
    let opened = 0;
    const preSym = safeReadRegularFileNoFollow('/fake/pre-sym.txt', 100, {
      fsOps: {
        oNoFollow: 0,
        lstatSync: () => ({ isSymbolicLink: () => true, isFile: () => false, dev: 1, ino: 500 }),
        openSync: () => {
          opened += 1;
          return 34;
        },
        fstatSync: () => ({ isFile: () => true, size: 0 }),
        readSync: () => 0,
        closeSync: () => {},
      },
    });
    assert.equal(preSym.exists, true);
    assert.equal(preSym.ok, false);
    assert.equal(preSym.code, 'ELOOP');
    assert.equal(opened, 0);

    // Unraced regular file with matching non-zero (dev, ino) succeeds when O_NOFOLLOW is absent
    let done = false;
    closeCalled = 0;
    const clean = safeReadRegularFileNoFollow('/fake/clean.txt', 100, {
      fsOps: {
        oNoFollow: 0,
        lstatSync: () => ({ isSymbolicLink: () => false, isFile: () => true, dev: 7, ino: 4242, size: 2 }),
        openSync: () => 35,
        fstatSync: () => ({ isFile: () => true, dev: 7, ino: 4242, uid: 1000, mode: 0o600, size: 2 }),
        readSync: (_fd, buf, off) => {
          if (done) return 0;
          done = true;
          buf.write('ok', off, 2, 'utf8');
          return 2;
        },
        closeSync: () => {
          closeCalled += 1;
        },
      },
    });
    assert.equal(clean.exists, true);
    assert.equal(clean.ok, true);
    assert.equal(clean.buffer.toString('utf8'), 'ok');
    assert.equal(closeCalled, 1);
  });

  it('writeFileAtomic and writeJsonAtomic work atomically on real FS with fchmodSync, fsync, and symlink replacement', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'cookbook-atomic-io-write-'));
    t.after(() => {
      try {
        chmodSync(join(dir, 'zero-mode.txt'), 0o600);
      } catch {
        // ignore if not created
      }
      rmSync(dir, { recursive: true, force: true });
    });

    // Nested directory creation with default dirMode 0o700 and file mode 0o600
    const nested = join(dir, 'nested', 'out.txt');
    writeFileAtomic(nested, 'hello\n', 0o600);
    assert.equal(statSync(join(dir, 'nested')).mode & 0o777, 0o700);
    const first = readModeAndBytes(nested);
    assert.equal(first.mode, 0o600);
    assert.equal(first.bytes.toString('utf8'), 'hello\n');
    assert.deepEqual(readdirSync(join(dir, 'nested')), ['out.txt']);

    // Custom dirMode and fsync: true on real FS
    const synced = join(dir, 'synced-dir', 'durable.txt');
    writeFileAtomic(synced, Buffer.from('durable-payload', 'utf8'), 0o640, {
      dirMode: 0o750,
      fsync: true,
    });
    const syncedRead = readModeAndBytes(synced);
    assert.equal(syncedRead.mode, 0o640);
    assert.equal(syncedRead.bytes.toString('utf8'), 'durable-payload');
    assert.deepEqual(readdirSync(join(dir, 'synced-dir')), ['durable.txt']);

    // Mode 0o000 is allowed (0o000..0o777)
    const zeroMode = join(dir, 'zero-mode.txt');
    writeFileAtomic(zeroMode, Buffer.from('secret', 'utf8'), 0o000);
    assert.equal(statSync(zeroMode).mode & 0o777, 0o000);

    // Symlink at target path is atomically replaced without modifying the victim
    const victim = join(dir, 'victim.txt');
    writeFileSync(victim, 'untouched', 'utf8');
    const symTarget = join(dir, 'nested', 'sym.json');
    symlinkSync(victim, symTarget);
    writeJsonAtomic(symTarget, { replaced: true, count: 2 }, 0o644, { fsync: true });
    assert.equal(lstatSync(symTarget).isSymbolicLink(), false);
    assert.equal(readFileSync(victim, 'utf8'), 'untouched');
    const symRead = readModeAndBytes(symTarget);
    assert.equal(symRead.mode, 0o644);
    assert.equal(symRead.bytes.toString('utf8'), '{\n  "replaced": true,\n  "count": 2\n}\n');
    assert.deepEqual(readdirSync(join(dir, 'nested')).sort(), ['out.txt', 'sym.json']);

    // Unnormalized raw paths (//, /./, /../) succeed when resolvePath is false
    const subDir = join(dir, 'sub');
    mkdirSync(subDir);
    for (const rawPath of [
      `${dir}//double-slash.txt`,
      `${dir}/./dot-seg.txt`,
      `${subDir}/../dotdot-seg.txt`,
    ]) {
      writeFileAtomic(rawPath, 'ok\n', 0o600);
    }
    assert.equal(readFileSync(join(dir, 'double-slash.txt'), 'utf8'), 'ok\n');
    assert.equal(readFileSync(join(dir, 'dot-seg.txt'), 'utf8'), 'ok\n');
    assert.equal(readFileSync(join(dir, 'dotdot-seg.txt'), 'utf8'), 'ok\n');
  });

  it('writeFileAtomic and writeJsonAtomic enforce pre-disk validation before mkdirSync/openSync', () => {
    let mkdirCalls = 0;
    const guardOps = makeNoopWriteOps({
      mkdirSync: () => {
        mkdirCalls += 1;
      },
      openSync: () => {
        throw new Error('must not open');
      },
    });
    const noFsyncGuardOps = {
      mkdirSync: () => {
        mkdirCalls += 1;
      },
      openSync: () => {
        throw new Error('must not open');
      },
      writeSync: () => 0,
      fchmodSync: () => {},
      closeSync: () => {},
      renameSync: () => {},
      unlinkSync: () => {},
    };

    assert.throws(() => writeFileAtomic('', 'x', 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a\0b', 'x', 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 123, 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', -1, { fsOps: guardOps }), RangeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o1000, { fsOps: guardOps }), RangeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, dirMode: -1 }), RangeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, dirMode: 0o1000 }), RangeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, 'not-an-object'), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, label: '' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: '' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: '../escape' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: 'a/b' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: 'a\\b' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: '.' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, tmpPrefix: '..' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, resolvePath: 'yes' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, fsync: 'yes' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: noFsyncGuardOps, fsync: true }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: 'bad' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, shortWriteMessage: 'bad' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: { ...guardOps, randomHex: () => 'bad/tok' } }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: { ...guardOps, randomHex: () => '' } }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: () => 'bad\0path' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: () => '/other-dir/tmp' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: (t) => t }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: () => '/tmp/.' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: () => '/tmp/..' }), TypeError);
    assert.throws(() => writeFileAtomic('/tmp/a', 'x', 0o600, { fsOps: guardOps, makeTempPath: () => '/tmp/sub/' }), TypeError);

    // writeJsonAtomic pre-disk checks
    assert.throws(() => writeJsonAtomic('', {}, 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', {}, -1, { fsOps: guardOps }), RangeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', undefined, 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', { n: 1n }, 0o600, { fsOps: guardOps }), TypeError);
    const circular = {};
    circular.self = circular;
    assert.throws(() => writeJsonAtomic('/tmp/a.json', circular, 0o600, { fsOps: guardOps }), TypeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', {}, 0o600, 'not-an-object'), TypeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', {}, 0o600, { fsOps: guardOps, label: '' }), TypeError);
    assert.throws(() => writeJsonAtomic('/tmp/a.json', {}, 0o600, { fsOps: guardOps, resolvePath: null }), TypeError);

    assert.equal(mkdirCalls, 0);
  });

  it('writeFileAtomic enforces O_EXCL/O_NOFOLLOW flags, EEXIST retry bounds, and non-EEXIST immediate abort', () => {
    const expectedFlags =
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);

    // Succeeds on the final (8th) attempt after 7 EEXIST collisions
    const triedPaths = [];
    const seenFlags = [];
    let closes = 0;
    let unlinks = 0;
    let seq = 0;
    writeFileAtomic('/fake/dir/target.txt', 'ok', 0o640, {
      fsOps: makeNoopWriteOps({
        randomHex: () => `tok${(seq += 1)}`,
        openSync: (p, flags, mode) => {
          triedPaths.push(p);
          seenFlags.push({ flags, mode });
          if (triedPaths.length < ATOMIC_WRITE_MAX_OPEN_ATTEMPTS) {
            throw makeErrno('EEXIST', 'file exists');
          }
          return 77;
        },
        closeSync: () => {
          closes += 1;
        },
        unlinkSync: () => {
          unlinks += 1;
        },
      }),
    });
    assert.equal(triedPaths.length, ATOMIC_WRITE_MAX_OPEN_ATTEMPTS);
    assert.equal(new Set(triedPaths).size, ATOMIC_WRITE_MAX_OPEN_ATTEMPTS);
    for (const call of seenFlags) {
      assert.equal(call.flags, expectedFlags);
      assert.equal(call.mode, 0o640);
    }
    assert.equal(closes, 1);
    assert.equal(unlinks, 0);

    // Exhausting all 8 attempts rethrows EEXIST without calling closeSync or unlinkSync
    let attempts = 0;
    closes = 0;
    unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/target.txt', 'ok', 0o600, {
          fsOps: makeNoopWriteOps({
            openSync: () => {
              attempts += 1;
              throw makeErrno('EEXIST', 'collision');
            },
            closeSync: () => {
              closes += 1;
            },
            unlinkSync: () => {
              unlinks += 1;
            },
          }),
        }),
      (err) => err instanceof Error && err.code === 'EEXIST',
    );
    assert.equal(attempts, ATOMIC_WRITE_MAX_OPEN_ATTEMPTS);
    assert.equal(closes, 0);
    assert.equal(unlinks, 0);

    // Non-EEXIST OS errno stops immediately on attempt 1 (no retries, no close/unlink)
    attempts = 0;
    closes = 0;
    unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/target.txt', 'ok', 0o600, {
          fsOps: makeNoopWriteOps({
            openSync: () => {
              attempts += 1;
              throw makeErrno('ELOOP', 'symlink');
            },
            closeSync: () => {
              closes += 1;
            },
            unlinkSync: () => {
              unlinks += 1;
            },
          }),
        }),
      (err) => err instanceof Error && err.code === 'ELOOP',
    );
    assert.equal(attempts, 1);
    assert.equal(closes, 0);
    assert.equal(unlinks, 0);

    // Plain non-Error { code: 'EEXIST' } and TypeError with code EEXIST are NOT retried
    for (const fakeErr of [{ code: 'EEXIST' }, Object.assign(new TypeError('bad'), { code: 'EEXIST' })]) {
      attempts = 0;
      assert.throws(
        () =>
          writeFileAtomic('/fake/dir/plain.txt', 'ok', 0o600, {
            fsOps: makeNoopWriteOps({
              openSync: () => {
                attempts += 1;
                throw fakeErr;
              },
            }),
          }),
        (err) => err === fakeErr,
      );
      assert.equal(attempts, 1);
    }
  });

  it('writeFileAtomic handles short-write loops, invalid write counts, call ordering, and failure cleanup', () => {
    // Partial/short writes loop cleanly and maintain exact call order (write -> fchmod -> fsync -> close -> rename)
    const order = [];
    const chunks = [];
    writeFileAtomic('/fake/dir/chunks.bin', 'abcdefghij', 0o600, {
      fsync: true,
      fsOps: makeNoopWriteOps({
        openSync: () => {
          order.push('open');
          return 91;
        },
        writeSync: (fd, buf, offset, length) => {
          assert.equal(fd, 91);
          const take = Math.min(3, length);
          chunks.push(buf.subarray(offset, offset + take).toString('utf8'));
          order.push(`write:${take}`);
          return take;
        },
        fchmodSync: (fd, mode) => {
          assert.equal(fd, 91);
          assert.equal(mode, 0o600);
          order.push('fchmod');
        },
        fsyncSync: (fd) => {
          assert.equal(fd, 91);
          order.push('fsync');
        },
        closeSync: (fd) => {
          assert.equal(fd, 91);
          order.push('close');
        },
        renameSync: (_tmp, target) => {
          assert.equal(target, '/fake/dir/chunks.bin');
          order.push('rename');
        },
        unlinkSync: () => {
          order.push('unlink');
        },
      }),
    });
    assert.deepEqual(chunks, ['abc', 'def', 'ghi', 'j']);
    assert.deepEqual(order, [
      'open',
      'write:3',
      'write:3',
      'write:3',
      'write:1',
      'fchmod',
      'fsync',
      'close',
      'rename',
    ]);

    // Default fsync: false does not call fsyncSync
    let fsyncCalled = 0;
    writeFileAtomic('/fake/dir/no-fsync.txt', 'data', 0o600, {
      fsOps: makeNoopWriteOps({
        fsyncSync: () => {
          fsyncCalled += 1;
        },
      }),
    });
    assert.equal(fsyncCalled, 0);

    // Invalid write counts (0, -1, NaN, > remaining) throw, close fd once, and unlink temp file
    for (const badWritten of [0, -1, Number.NaN, 100]) {
      let closes = 0;
      let unlinked = null;
      assert.throws(
        () =>
          writeFileAtomic('/fake/dir/short.txt', 'hello', 0o600, {
            shortWriteMessage: (w, off, total) => `custom short write: ${w} at ${off}/${total}`,
            fsOps: makeNoopWriteOps({
              writeSync: () => badWritten,
              closeSync: () => {
                closes += 1;
              },
              unlinkSync: (p) => {
                unlinked = p;
              },
            }),
          }),
        new RegExp(`custom short write: ${String(badWritten)} at 0/5`),
      );
      assert.equal(closes, 1);
      assert.match(unlinked, /^\/fake\/dir\/\.tmp-atomic-\d+-0123456789abcdef$/);
    }

    // Cleanup on fchmodSync failure preserves original error even if closeSync and unlinkSync throw
    let closes = 0;
    let unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/fchmod-fail.txt', 'data', 0o600, {
          fsOps: makeNoopWriteOps({
            fchmodSync: () => {
              throw makeErrno('EPERM', 'fchmod denied');
            },
            closeSync: () => {
              closes += 1;
              throw makeErrno('EIO', 'close failed');
            },
            unlinkSync: () => {
              unlinks += 1;
              throw makeErrno('EIO', 'unlink failed');
            },
          }),
        }),
      /fchmod denied/,
    );
    assert.equal(closes, 1);
    assert.equal(unlinks, 1);

    // Cleanup on fsyncSync failure closes fd once and unlinks temp file
    closes = 0;
    unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/fsync-fail.txt', 'data', 0o600, {
          fsync: true,
          fsOps: makeNoopWriteOps({
            fsyncSync: () => {
              throw makeErrno('EIO', 'fsync failed');
            },
            closeSync: () => {
              closes += 1;
            },
            unlinkSync: () => {
              unlinks += 1;
            },
          }),
        }),
      /fsync failed/,
    );
    assert.equal(closes, 1);
    assert.equal(unlinks, 1);

    // Failure during closeSync maintains single-close guarantee and still unlinks temp file
    closes = 0;
    unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/close-fail.txt', 'data', 0o600, {
          fsOps: makeNoopWriteOps({
            closeSync: () => {
              closes += 1;
              throw makeErrno('EIO', 'close boom');
            },
            unlinkSync: () => {
              unlinks += 1;
            },
          }),
        }),
      /close boom/,
    );
    assert.equal(closes, 1);
    assert.equal(unlinks, 1);

    // Failure during renameSync does not double-close fd and unlinks temp file
    closes = 0;
    unlinks = 0;
    assert.throws(
      () =>
        writeFileAtomic('/fake/dir/rename-fail.txt', 'data', 0o600, {
          fsOps: makeNoopWriteOps({
            closeSync: () => {
              closes += 1;
            },
            renameSync: () => {
              throw makeErrno('EXDEV', 'cross-device');
            },
            unlinkSync: () => {
              unlinks += 1;
            },
          }),
        }),
      /cross-device/,
    );
    assert.equal(closes, 1);
    assert.equal(unlinks, 1);
  });
});
