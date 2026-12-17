// Git's own folders and a checkout's HEAD commit, read as files: no program is started, so no
// setting of a checkout (fsmonitor, hooks, sshCommand, includes) can run anything, and it works
// with the short PATH a hook gets. Shared by the owner-answers hooks and the freshness gate.
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { safeReadRegularFileNoFollow } from "./atomic-io.mjs";

// A git file's text. These paths come from a checkout the reader does not control (a `gitdir:`
// line can point anywhere), so each is opened without following a link and without waiting,
// must be a regular file, and is read up to `limit` bytes: a pipe cannot hang the reader and a
// link to an endless or huge file cannot fill its memory. Throws when it is not such a file.
export const gitText = (file, limit = 4000) => {
  const got = safeReadRegularFileNoFollow(file, limit);
  if (!got.ok || !got.exists) throw new Error("not a small regular file");
  return got.buffer.toString("utf8");
};

// The two folders git keeps for the checkout a folder is in: `own` (this checkout's HEAD)
// and `shared` (the config and origin's refs; the same folder outside a worktree), with `top`,
// the checkout's own folder. They are
// found by reading files: no program is started, so it works with the short PATH a hook
// gets. A folder that does not exist yet counts as its parent's. null when there is none.
export function gitFolders(cwd) {
  let dir = resolve(cwd);
  for (let i = 0; i < 64; i += 1) {
    const dot = join(dir, ".git");
    // ".git" is opened once and its type and text both come from that one handle, so the
    // entry that is read is the entry whose type was looked at. The open never waits: a pipe
    // named ".git" in a checkout the hook does not control must not hang it.
    let fd = null;
    try {
      fd = openSync(dot, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0));
    } catch (e) {
      // On Windows, opening a directory with O_RDONLY fails with EISDIR/EPERM: verify with lstatSync.
      if (e?.code === "EISDIR" || (process.platform === "win32" && e?.code === "EPERM")) {
        try {
          if (lstatSync(dot, { throwIfNoEntry: false })?.isDirectory()) return { top: dir, own: dot, shared: dot };
        } catch {
          // unreadable
        }
        return null;
      }
      // Only "not here" walks on to the parent. A ".git" that is there but cannot be opened
      // is an unreadable checkout: never fall through to an enclosing repository's ".git".
      if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") return null;
      fd = null;
    }
    if (fd !== null) {
      let text = "";
      try {
        if (!fstatSync(fd).isFile()) return { top: dir, own: dot, shared: dot };
        // At most 4000 bytes, into a buffer of that size: never the whole of a huge file.
        const buffer = Buffer.alloc(4000);
        text = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
      } catch {
        return null;
      } finally {
        closeSync(fd);
      }
      // A worktree: ".git" is a file that names its folder, which names the shared one.
      const named = /^gitdir:\s*(.+)$/m.exec(text);
      if (!named) return null;
      const own = resolve(dir, named[1].trim());
      try {
        const common = gitText(join(own, "commondir")).trim();
        if (common) return { top: dir, own, shared: resolve(own, common) };
      } catch {
        // not a worktree folder: the named folder holds the config itself
      }
      return { top: dir, own, shared: own };
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

// The same folders, starting from a git folder itself (the one a commit writes to, as git names it
// to its prepare-commit-msg hook): `own` is that folder, `shared` the one its `commondir` names (a
// worktree), else itself. `top` is the checkout's own folder where the files tell it (a worktree's
// `gitdir` file, or a folder named ".git"), else "". null when the folder holds no HEAD file.
export function gitFoldersOfGitDir(dir) {
  const own = resolve(String(dir ?? ""));
  try {
    gitText(join(own, "HEAD"));
  } catch {
    return null;
  }
  let shared = own;
  try {
    const common = gitText(join(own, "commondir")).trim();
    if (common) shared = resolve(own, common);
  } catch {
    // not a worktree folder: it holds the config itself
  }
  let top = "";
  try {
    const pointer = gitText(join(own, "gitdir")).trim();
    if (pointer) top = dirname(resolve(own, pointer));
  } catch {
    if (own.endsWith(`${sep}.git`)) top = dirname(own);
  }
  return { top, own, shared };
}

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// A branch name git itself allows (git-check-ref-format), which also makes it safe as a path
// under refs/heads: no control character, space or one of ~^:?*[\\, no "..", no "@{", no leading
// "-", no ".lock" at the end, and no empty, "." or ".." part.
const branchOk = (b) =>
  b.length >= 1 &&
  b.length <= 250 &&
  !/[\x00-\x20\x7f~^:?*[\\]/.test(b) &&
  !b.includes("..") &&
  !b.includes("@{") &&
  !b.startsWith("-") &&
  !b.endsWith(".lock") &&
  !b.split("/").some((part) => part === "" || part === "." || part === ".." || part.startsWith(".") || part.endsWith(".lock"));

// The commits a merge under way is bringing in (`MERGE_HEAD`, one per line), [] when there is
// no merge under way or the file cannot be read.
export function mergeHeads(git) {
  try {
    return gitText(join(git.own, "MERGE_HEAD"))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => SHA.test(line))
      .slice(0, 8);
  } catch {
    return [];
  }
}

// The commit a checkout's HEAD names: { sha, branch } ("" for a detached HEAD), or null when it
// cannot be read. A branch is looked up as its own file first, then in packed-refs.
export function headCommit(git) {
  try {
    const line = gitText(join(git.own, "HEAD")).split(/\r?\n/)[0].trim();
    if (SHA.test(line)) return { sha: line, branch: "" };
    const branch = line.startsWith("ref: refs/heads/") ? line.slice("ref: refs/heads/".length).trim() : "";
    if (!branchOk(branch)) return null;
    try {
      const sha = gitText(join(git.shared, "refs", "heads", ...branch.split("/"))).trim();
      if (SHA.test(sha)) return { sha, branch };
    } catch {
      // not a file of its own: packed
    }
    for (const row of gitText(join(git.shared, "packed-refs"), 16_000_000).split(/\r?\n/)) {
      const at = row.indexOf(" ");
      if (at > 0 && row.slice(at + 1) === `refs/heads/${branch}` && SHA.test(row.slice(0, at))) return { sha: row.slice(0, at), branch };
    }
  } catch {
    // unreadable
  }
  return null;
}
