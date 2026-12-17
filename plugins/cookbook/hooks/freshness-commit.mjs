#!/usr/bin/env node
// The freshness gate's commit check, inside git (recipes/freshness.md). git starts it from the
// prepare-commit-msg dispatcher that `freshness-setup.mjs install` puts into our clones' hooks
// folder: for porcelain commits (`--no-verify` included; that flag skips other hooks, not this one)
// and merge commits, unless that one call points git's hooks elsewhere (recipes/freshness-commit.md,
// threat model), with the message file as its first argument. That file is in the git folder
// the commit really writes to, so no command text is read and no shell is followed: whatever
// spelling made the commit, this is the repository it lands in.
//
//   node freshness-commit.mjs [--home <folder>] <message file> [<source> [<commit>]]
//     --home: the home folder whose mirror is measured, written into the dispatcher by install (the
//     hook file, which no commit's environment or arguments can change). Without it, the user's
//     home from the password database; never the commit's HOME.
//     exit 10: the branch is behind what landed; the commit is refused with the merge to run (the
//     dispatcher turns exactly this code into git's refusal, so a crash of this program, which
//     exits 1, never blocks a commit).
//     exit 0: anything else. Up to date, a merge of what landed being finished, a checkout that is
//     not one of our repositories, and NOT KNOWN (offline, unreadable), which is said, never
//     shown as up to date, and never blocks. A failure of this program itself never blocks either.
//
// Git is never run in the checkout: its folders are read as files and the commits are counted in
// the script's own mirror (freshness.mjs), with git found by an absolute path and a fixed
// environment, so neither the checkout's settings nor the commit's environment can run anything
// or choose the mirror.
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
export const COMMIT_BUDGET_MS = 30_000; // all of one commit's git calls together
export const REFUSE_CODE = 10; // the same number as freshness-setup.mjs's dispatcher reads

const REFUSED = "The commit is refused (the Cookbook's commit check, a git hook in this clone). Merge as above, then commit again.";
const NOT_RUN = "Freshness check (the Cookbook, recipes/freshness.md): NOT KNOWN for this commit (the check could not run). That is not \"up to date\": run `git fetch origin && git rev-list --count HEAD..origin/spine-mirror/main` and merge when it is not 0.";

// The dispatcher's own arguments, then git's: { home, rest, bad }. `home` is "" when not given (an
// older dispatcher: the password database's home). A leading --home always takes its value; one
// that is missing or not absolute is `bad`: said as not run, never read as git's message file.
export function splitArgs(args = []) {
  if (args[0] !== "--home") return { home: "", rest: args, bad: false };
  const home = typeof args[1] === "string" ? args[1] : "";
  return isAbsolute(home) ? { home, rest: args.slice(2), bad: false } : { home: "", rest: args.slice(2), bad: true };
}

// One commit: { code, text }. `deps` replaces the measuring in tests: { check, checkoutOfGitDir }.
export async function commitCheck({ args = [], cwd = process.cwd(), deps = null } = {}) {
  const d = deps ?? (await import("../skills/cookbook/scripts/freshness.mjs"));
  const { home, rest, bad } = splitArgs(args);
  if (bad) return { code: 0, text: NOT_RUN };
  const message = typeof rest[0] === "string" ? rest[0] : "";
  if (!message) return { code: 0, text: NOT_RUN };
  const gitDir = dirname(resolve(cwd, message));
  const checkout = d.checkoutOfGitDir(gitDir, cwd);
  // Not one of our repositories (or not a git folder at all): nothing to say.
  if (!checkout) return { code: 0, text: "" };
  const r = await d.check({ path: gitDir, checkout, ...(home ? { home } : {}), catchUp: false, provider: "codex", budgetMs: COMMIT_BUDGET_MS });
  if (r.verdict === "behind") return { code: REFUSE_CODE, text: `${r.text}\n${REFUSED}` };
  // Up to date says nothing unless the Cookbook is old; a merge being finished, NOT KNOWN and an old
  // Cookbook are said and pass.
  if (r.verdict === "current" && !r.cookbookStale) return { code: 0, text: "" };
  return { code: 0, text: r.text };
}

const invoked = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(SELF) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
};

if (invoked()) {
  let out = { code: 0, text: NOT_RUN };
  try {
    out = await commitCheck({ args: process.argv.slice(2) });
  } catch {
    out = { code: 0, text: NOT_RUN };
  }
  if (out.text) process.stderr.write(`${out.text}\n`);
  process.exitCode = out.code;
}
