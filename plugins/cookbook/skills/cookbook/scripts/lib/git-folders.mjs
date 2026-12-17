// Git's own folders and a checkout's HEAD commit, read as files: no program is started, so no
// setting of a checkout (fsmonitor, hooks, sshCommand, includes) can run anything, and it works
// with the short PATH a hook gets. Shared by the owner-answers hooks and the freshness gate.
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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
        text = readFileSync(fd, "utf8").slice(0, 4000);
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
        const common = readFileSync(join(own, "commondir"), "utf8").trim();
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

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;
const small = (file, limit = 4000) => readFileSync(file, "utf8").slice(0, limit);

// The commit a checkout's HEAD names: { sha, branch } ("" for a detached HEAD), or null when it
// cannot be read. A branch is looked up as its own file first, then in packed-refs.
export function headCommit(git) {
  try {
    const line = small(join(git.own, "HEAD")).split(/\r?\n/)[0].trim();
    if (SHA.test(line)) return { sha: line, branch: "" };
    const branch = line.startsWith("ref: refs/heads/") ? line.slice("ref: refs/heads/".length).trim() : "";
    if (!BRANCH.test(branch) || branch.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
    try {
      const sha = small(join(git.shared, "refs", "heads", ...branch.split("/"))).trim();
      if (SHA.test(sha)) return { sha, branch };
    } catch {
      // not a file of its own: packed
    }
    for (const row of small(join(git.shared, "packed-refs"), 4_000_000).split(/\r?\n/)) {
      const at = row.indexOf(" ");
      if (at > 0 && row.slice(at + 1) === `refs/heads/${branch}` && SHA.test(row.slice(0, at))) return { sha: row.slice(0, at), branch };
    }
  } catch {
    // unreadable
  }
  return null;
}
