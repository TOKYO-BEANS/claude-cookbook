// The Jev broker of the owner-questions Stop hook. Reading a key from the store took 2 to 27
// seconds on the Windows PC (PowerShell start), too slow for every turn's end. So the hook
// starts this process once, through with-key.mjs; it holds the key in its own memory only and
// answers "classify this closing text" on a local socket (a named pipe on Windows). It never returns the key.
// The pipe's name is random and kept in the owner's profile, so another account cannot take
// it first. The broker exits after IDLE_MS without a request, after MAX_LIFE_MS in all (so a
// rotated key is picked up) and after NO_KEY_LIFE_MS without a key. Each question version has
// its own pipe; a request of another version is answered "version" (a failure, not "nothing
// open").
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_CHARS, MODEL, QUESTION_VERSION, askJev } from "./owner-questions-jev.mjs";

export const VERSION = `${MODEL}/q${QUESTION_VERSION}`;
export const IDLE_MS = 3 * 60 * 60_000;
export const MAX_LIFE_MS = 20 * 60 * 60_000;
export const NO_KEY_LIFE_MS = 10 * 60_000;
const SOCKET_MS = 15_000;
const STALE_PROBE_MS = 1000;
const MAX_REQUEST = 64 * 1024;

function ensurePrivateDir(dir, uid) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = lstatSync(dir);
    if (!st.isSymbolicLink() && st.isDirectory() && (!Number.isInteger(uid) || st.uid === uid)) {
      chmodSync(dir, 0o700);
      return true;
    }
  } catch {
    // caller tries next private candidate or fails closed
  }
  return false;
}

function privateSocketDir(stateDir, id, sockFile) {
  const uid = process.getuid?.();
  // Include a secret ID prefix from pipe.json so another local account cannot predict or squat on the dir name,
  // while keeping the full POSIX socket path comfortably under the 104-byte sun_path limit.
  const candidates = [join(tmpdir(), `oq-${Number.isInteger(uid) ? uid : "u"}-${id.slice(0, 8)}`)];
  if (stateDir) {
    const fallback = join(stateDir, "s");
    // POSIX sun_path is typically 104-108 bytes; use stateDir fallback only when the path fits.
    if (Buffer.byteLength(join(fallback, sockFile), "utf8") <= 100) candidates.push(fallback);
  }
  for (const dir of candidates) {
    if (ensurePrivateDir(dir, uid)) return dir;
  }
  throw new Error("cannot secure a private directory for the broker socket");
}

export function pipeName(stateDir, version = VERSION) {
  const file = join(stateDir, "pipe.json");
  const readId = () => {
    try {
      const id = JSON.parse(readFileSync(file, "utf8")).id;
      return /^[0-9a-f]{32}$/.test(String(id)) ? id : null;
    } catch {
      return null;
    }
  };
  let id = readId();
  if (!id) {
    id = randomBytes(16).toString("hex");
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    try { chmodSync(stateDir, 0o700); } catch { /* ignore */ }
    try {
      // Atomic O_EXCL write (mode 0o600): if a concurrent hook won the race, re-read its ID.
      writeFileSync(file, JSON.stringify({ id }), { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e?.code === "EEXIST") {
        const existing = readId();
        if (existing) {
          id = existing;
        } else {
          // Existing pipe.json is empty/corrupt: atomically repair via a 0o600 temp file.
          const tmp = join(stateDir, `pipe.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
          try {
            writeFileSync(tmp, JSON.stringify({ id }), { flag: "wx", mode: 0o600 });
            try { chmodSync(tmp, 0o600); } catch { /* ignore */ }
            renameSync(tmp, file);
            id = readId() ?? id;
          } catch {
            try { unlinkSync(tmp); } catch { /* ignore */ }
            id = readId() ?? id;
          }
        }
      } else {
        writeFileSync(file, JSON.stringify({ id }), { mode: 0o600 });
      }
    }
  }
  // Each question version has its own pipe, so sessions started before a plugin update and
  // after it each keep a broker of their own; the old one exits when it goes idle.
  const verHash = createHash("sha256").update(version).digest("hex").slice(0, 8);
  const name = `cookbook-owner-questions-${id}-${verHash}`;
  if (process.platform === "win32") return `\\\\.\\pipe\\${name}`;
  const sockFile = `${name}.sock`;
  return join(privateSocketDir(stateDir, id, sockFile), sockFile);
}

const MAX_CACHE_ENTRIES = 256;

export function startBroker({ pipe, ask, idleMs = IDLE_MS, maxLifeMs = MAX_LIFE_MS, version = VERSION }) {
  return new Promise((resolve, reject) => {
    const sockets = new Set();
    const cache = new Map();
    const inFlight = new Map();
    let idle;
    let life;
    const stop = () => {
      server.close();
      for (const s of sockets) s.destroy();
    };
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      clearTimeout(idle);
      idle = setTimeout(stop, idleMs);
      socket.setTimeout(SOCKET_MS, () => socket.destroy());
      let buf = "";
      let handled = false;
      socket.setEncoding("utf8");
      socket.on("error", () => {});
      socket.on("data", async (chunk) => {
        if (handled) return;
        buf += chunk;
        if (buf.length > MAX_REQUEST) return socket.destroy();
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        handled = true;
        let answer;
        let req = {};
        try {
          req = JSON.parse(buf.slice(0, nl));
        } catch {
          req = {};
        }
        if (req.v !== version) {
          socket.end(`${JSON.stringify({ ok: false, error: "version" })}\n`);
          return;
        }
        const rawText = String(req.text ?? "");
        const trimmed = rawText.length > MAX_CHARS ? rawText.slice(-MAX_CHARS) : rawText;
        const cacheKey = createHash("sha256").update(trimmed).digest("hex");
        const cached = cache.get(cacheKey);
        if (cached) {
          // LRU refresh: move hit to the end.
          cache.delete(cacheKey);
          cache.set(cacheKey, cached);
          socket.end(`${JSON.stringify(cached)}\n`);
          return;
        }
        let pending = inFlight.get(cacheKey);
        if (!pending) {
          pending = Promise.resolve()
            .then(() => ask(trimmed))
            .then((res) => {
              if (res?.ok) {
                if (cache.size >= MAX_CACHE_ENTRIES) {
                  const oldest = cache.keys().next().value;
                  if (oldest !== undefined) cache.delete(oldest);
                }
                cache.set(cacheKey, res);
              }
              return res;
            })
            .catch(() => ({ ok: false, error: "broker error" }))
            .finally(() => inFlight.delete(cacheKey));
          inFlight.set(cacheKey, pending);
        }
        answer = await pending;
        socket.end(`${JSON.stringify(answer)}\n`);
      });
    });
    server.on("close", () => {
      clearTimeout(idle);
      clearTimeout(life);
    });
    // Registered once: a failed listen keeps its callback, so a retry must not add a second.
    server.once("listening", () => {
      idle = setTimeout(stop, idleMs);
      life = setTimeout(stop, maxLifeMs);
      resolve(server);
    });
    const listen = (retry) => {
      server.once("error", async (e) => {
        if (retry && e?.code === "EADDRINUSE" && (await removeStaleSocket(pipe))) return listen(false);
        reject(e);
      });
      server.listen(pipe);
    };
    listen(process.platform !== "win32");
  });
}

// A Unix socket file outlives a broker that was killed (a named pipe on Windows does not), and
// then every new broker finds the path taken. The file is removed only when it is a socket of
// this account that nobody answers on; a live broker is never displaced.
async function removeStaleSocket(path) {
  try {
    const st = lstatSync(path);
    if (!st.isSocket() || st.uid !== process.getuid()) return false;
  } catch {
    return false;
  }
  const refused = await new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      s.destroy();
      resolve(v);
    };
    const s = createConnection(path);
    const timer = setTimeout(() => finish(false), STALE_PROBE_MS);
    s.once("connect", () => finish(false));
    s.once("error", (e) => finish(e?.code === "ECONNREFUSED"));
  });
  if (!refused) return false;
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

// One request. A missing broker, a timeout or a bad reply is { ok: false }, never "nothing open".
export function askBroker(text, { pipe, timeoutMs = 7000, version = VERSION } = {}) {
  return new Promise((resolve) => {
    let buf = "";
    let done = false;
    const t = String(text ?? "");
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(v);
    };
    const socket = createConnection(pipe);
    const timer = setTimeout(() => finish({ ok: false, error: `broker timed out after ${timeoutMs} ms` }), timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ v: version, text: t.length > MAX_CHARS ? t.slice(-MAX_CHARS) : t })}\n`));
    socket.on("data", (c) => {
      buf += c;
      if (buf.length > MAX_REQUEST) return finish({ ok: false, error: "broker sent a bad reply" });
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      try {
        finish(JSON.parse(buf.slice(0, nl)));
      } catch {
        finish({ ok: false, error: "broker sent a bad reply" });
      }
    });
    socket.on("error", (e) => finish({ ok: false, error: e?.code === "ENOENT" || e?.code === "ECONNREFUSED" ? "no broker" : "broker error" }));
    socket.on("end", () => finish({ ok: false, error: "broker closed without a reply" }));
  });
}

// Started by with-key.mjs as:
//   node with-key.mjs jev-compaction TYPESAFE_API_KEY node owner-questions-broker.mjs <pipe>
const isMain = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1];
  }
};
if (isMain() && process.argv[2]) {
  const key = process.env.TYPESAFE_API_KEY || "";
  delete process.env.TYPESAFE_API_KEY;
  startBroker({
    pipe: process.argv[2],
    ask: (text) => askJev(text, { key }),
    maxLifeMs: key ? MAX_LIFE_MS : NO_KEY_LIFE_MS,
  }).catch(() => process.exit(0)); // the name is taken (another broker listens): not needed
}
