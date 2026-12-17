// One catch-up fetches the repository's mirror once (duplicate-work audit #7, 17 December 2026):
// the freshness check's own fetch, or its fetch inside FETCH_TTL_MS, also serves the catch-up
// report; a fetch that failed leaves the report to fetch for itself, so it never goes stale
// without saying so. Real git, against local "landed" repositories.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../plugins/cookbook/skills/cookbook/scripts/freshness.mjs";
import { gitInvocation } from "../plugins/cookbook/skills/cookbook/scripts/recent-state.mjs";

const NOW = Date.parse("2026-12-17T20:00:00Z");
const sh = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const land = (src, file, text) => {
  mkdirSync(join(src, file, ".."), { recursive: true });
  writeFileSync(join(src, file), text);
  sh(src, "add", "-A");
  sh(src, "commit", "-q", "-m", file);
};

// Every git call of one check, counted by what reaches the network: a fetch or a clone of the
// named repository's mirror. `failFetch` makes each fetch fail, as offline.
function countingGit({ failFetch = false } = {}) {
  const calls = [];
  const git = (cwd, args, opts = {}, timeout = 60_000) => {
    const verb = args.find((a) => a === "fetch" || a === "clone") ?? "";
    if (verb) calls.push({ verb, where: verb === "clone" ? args.at(-1) : cwd });
    if (verb === "fetch" && failFetch) return { ok: false, out: "" };
    const { argv, env } = gitInvocation(args, process.env, opts);
    const r = spawnSync("git", argv, { cwd, encoding: "utf8", timeout, env });
    return { ok: r.status === 0, out: r.stdout ?? "" };
  };
  return { git, calls, fetchesOf: (name) => calls.filter((c) => c.where.endsWith(`${name}.git`)).length };
}

function world() {
  const home = mkdtempSync(join(tmpdir(), "fetch-once-"));
  const src = (name) => join(home, "src", name);
  for (const name of ["sign-in-tools", "claude-cookbook"]) {
    mkdirSync(src(name), { recursive: true });
    sh(src(name), "init", "-q", "-b", "spine-mirror/main");
    land(src(name), "README.md", "a\n");
  }
  const checkout = join(home, "work-tree");
  sh(home, "clone", "-q", src("sign-in-tools"), checkout);
  const config = join(checkout, ".git", "config");
  writeFileSync(config, readFileSync(config, "utf8").replace(/url = .*/, "url = https://github.com/TOKYO-BEANS/sign-in-tools.git"));
  land(src("sign-in-tools"), "handoff/2026-12-17-fetch-once.md", "# One fetch per catch-up, 17 December 2026\n");
  return { home, checkout, source: src };
}
const once = (w, g, now = NOW) => check({ path: w.checkout, home: w.home, now, provider: "claude", catchUp: true, git: g.git, source: w.source, chats: async () => [] });

test("a catch-up whose check just fetched the mirror fetches it once, and the report still reads the new handoff", { timeout: 60_000 }, async () => {
  const w = world();
  try {
    const first = countingGit();
    const r = await once(w, first);
    // First run: the mirror is cloned by the check; the report does not fetch it again.
    assert.equal(first.fetchesOf("sign-in-tools"), 1, JSON.stringify(first.calls));
    assert.match(r.text, /One fetch per catch-up/);
    assert.doesNotMatch(r.text, /not fetched|COULD NOT READ/);

    // A landing later, past FETCH_TTL_MS: the check fetches once, and the report reads the new file.
    // (The first fetch's stamp is put at this test's clock, as below.)
    const first0 = new Date(NOW);
    utimesSync(join(w.home, ".local", "share", "claude-cookbook", "freshness", "fetched", "sign-in-tools"), first0, first0);
    land(w.source("sign-in-tools"), "handoff/2026-12-17-second.md", "# Second landing\n");
    const later = countingGit();
    const r2 = await once(w, later, NOW + 10 * 60_000);
    assert.equal(later.fetchesOf("sign-in-tools"), 1, JSON.stringify(later.calls));
    assert.match(r2.text, /Second landing/);
    assert.doesNotMatch(r2.text, /COULD NOT READ/);

    // Inside FETCH_TTL_MS of that fetch: nobody fetches. The fetch stamp's time is the file's
    // own; put it at this test's clock, which is not the wall clock.
    const stamp = join(w.home, ".local", "share", "claude-cookbook", "freshness", "fetched", "sign-in-tools");
    const at = new Date(NOW + 10 * 60_000);
    utimesSync(stamp, at, at);
    const soon = countingGit();
    await once(w, soon, NOW + 11 * 60_000);
    assert.equal(soon.fetchesOf("sign-in-tools"), 0, JSON.stringify(soon.calls));
  } finally {
    rmSync(w.home, { recursive: true, force: true });
  }
});

test("a check whose fetch failed leaves the report to fetch for itself, and says the head may be old", { timeout: 60_000 }, async () => {
  const w = world();
  try {
    await once(w, countingGit()); // the mirror exists
    const failing = countingGit({ failFetch: true });
    const r = await once(w, failing, NOW + 10 * 60_000);
    assert.equal(failing.fetchesOf("sign-in-tools"), 2, "the check's fetch and the report's own");
    assert.match(r.text, /not fetched/);
  } finally {
    rmSync(w.home, { recursive: true, force: true });
  }
});
