// One "looked at the board" time per Claude Code session (recipes/board.md). `board.mjs look`
// and `board.mjs claim` write it after the board was read; the owner-answers hooks accept it in
// place of asking for the same look again, each inside its own window (why, 17 December 2026,
// duplicate-work audit #5: a chat was asked for the same board look up to four times, once by
// each gate, minutes after it had looked and claimed). A missing, unreadable, future-dated or
// stale stamp is no look: the gate asks as before. The file sits beside the hooks' own state of
// that session, in the owner's folder; it holds two kinds of value only: times, and repository
// labels in the hooks' "owner/name" form.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFileAtomic } from "./atomic-io.mjs";

const SESSION = /^[A-Za-z0-9_-]{8,100}$/;
const REPO = /^[a-z0-9_.-]{1,100}\/[a-z0-9_.-]{1,100}$/;
const FIRST_AT = Date.parse("2026-01-01T00:00:00Z");
const MAX_REPOS = 50;
const MAX_BYTES = 16_384;

const str = (v) => (typeof v === "string" ? v : "");
const isTime = (v) => Number.isSafeInteger(v) && v >= FIRST_AT;
const NONE = () => ({ at: 0, repos: {} });

export const lookDir = (env = {}) => str(env.OWNER_ANSWERS_DIR) || join(homedir(), ".local", "share", "claude-cookbook", "owner-answers");
// The same name the hooks' session state has, with its own ending (owner-answers-store.mjs).
export const lookFile = (dir, session) => join(dir, "sessions", `${createHash("sha256").update(session).digest("hex").slice(0, 24)}.look.json`);
// The session a board command runs in: Claude Code hands its id to every shell it starts.
export const sessionOf = (env = {}) => (SESSION.test(str(env.CLAUDE_CODE_SESSION_ID)) ? str(env.CLAUDE_CODE_SESSION_ID) : "");

// The stamp rebuilt field by field: { at, repos }; at 0 and no repos for anything else.
export function parseLook(text) {
  if (!text || str(text).length > MAX_BYTES) return NONE();
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return NONE();
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return NONE();
  const repos = {};
  if (v.repos !== null && typeof v.repos === "object" && !Array.isArray(v.repos)) {
    for (const [k, at] of Object.entries(v.repos).slice(0, MAX_REPOS)) if (REPO.test(k) && isTime(at)) repos[k] = at;
  }
  return { at: isTime(v.at) ? v.at : 0, repos };
}

export function readLook(dir, session) {
  if (!SESSION.test(str(session))) return NONE();
  try {
    return parseLook(readFileSync(lookFile(dir, session), "utf8"));
  } catch {
    return NONE();
  }
}

// After a board read that worked: the time, and with a claim its repository too. `drop`: the
// claim was taken off the board (`board.mjs done`), so that repository's claim time goes and the
// edit stop asks again; the look itself still counts.
export function markLook({ env = {}, now = Date.now(), repo = "", drop = false } = {}) {
  const session = sessionOf(env);
  if (!session) return false;
  const dir = lookDir(env);
  const label = str(repo).toLowerCase();
  const old = readLook(dir, session);
  const repos = { ...old.repos };
  if (drop) delete repos[label];
  else if (REPO.test(label)) repos[label] = now;
  const kept = Object.fromEntries(Object.entries(repos).sort((a, b) => b[1] - a[1]).slice(0, MAX_REPOS));
  const folder = join(dir, "sessions");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
    chmodSync(folder, 0o700);
  } catch {
    // not ours to change: the file itself is still the owner's alone
  }
  writeFileAtomic(lookFile(dir, session), JSON.stringify({ at: drop ? old.at : now, repos: kept }), 0o600, { fsync: true });
  return true;
}
