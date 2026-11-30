// The real Gitleaks for the suite's upload-scan tests (scripts/sandbox-run.test.mjs).
//
// The laptop has Gitleaks on PATH (a mise tool). A Depot sandbox, where the suite runs before
// a push, has none, so the scan's tests skipped there and an agent fetched the release by
// hand. This fetches it for them: one pinned release, checked against its SHA-256, unpacked
// into a new temp folder that is put first on PATH and removed when the process ends.
//
// - Gitleaks on PATH is used as it is; nothing is fetched.
// - In CI nothing is fetched and the tests skip: Gitleaks is never part of CI (catalog.json).
// - A failed download, wrong bytes or a binary that does not answer with the pinned version
//   throws. The tests then fail; they never skip in silence.
//
// The pin follows the laptop's version (catalog.json, the Gitleaks updater): the version
// and both hashes from the release's own asset list,
//   gh api repos/gitleaks/gitleaks/releases/tags/v<version> --jq '.assets[] | .name + " " + .digest'
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const GITLEAKS = Object.freeze({
  version: "8.30.1",
  assets: Object.freeze({
    "linux-x64": Object.freeze({ name: "gitleaks_8.30.1_linux_x64.tar.gz", sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" }),
    "linux-arm64": Object.freeze({ name: "gitleaks_8.30.1_linux_arm64.tar.gz", sha256: "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080" }),
  }),
});

const answers = (bin) => {
  const r = spawnSync(bin, ["version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

async function fetchBytes(url) {
  const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

// Only the one binary leaves the archive, into a folder nothing else knows the name of.
function unpackTo(bytes, name, version) {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-for-tests-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const archive = join(dir, name);
  writeFileSync(archive, bytes);
  const r = spawnSync("tar", ["-xzf", archive, "-C", dir, "gitleaks"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`tar could not unpack ${name}: ${String(r.error?.message ?? r.stderr).trim()}`);
  rmSync(archive);
  const said = answers(join(dir, "gitleaks"));
  if (said !== version) throw new Error(`the unpacked gitleaks answers ${said ?? "nothing"}, not ${version}`);
  return dir;
}

// { run: true, dir } when Gitleaks is there (dir is null for the one already on PATH), or
// { run: false, reason } when the tests are to skip. Everything else throws.
export async function gitleaksForTests({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  pin = GITLEAKS,
  onPath = () => answers("gitleaks") !== null,
  download = fetchBytes,
  unpack = unpackTo,
} = {}) {
  if (onPath()) return { run: true, dir: null };
  if (env.CI) return { run: false, reason: "no gitleaks on PATH, and Gitleaks is never part of CI: these tests run in the sandbox and on the laptop" };
  const asset = pin.assets[`${platform}-${arch}`];
  if (!asset) return { run: false, reason: `no gitleaks on PATH and no pinned release for ${platform}-${arch}` };
  const bytes = await download(`https://github.com/gitleaks/gitleaks/releases/download/v${pin.version}/${asset.name}`);
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== asset.sha256) throw new Error(`SHA-256 ${got} is not the pinned one for ${asset.name}`);
  const dir = unpack(bytes, asset.name, pin.version);
  env.PATH = `${dir}${delimiter}${env.PATH ?? ""}`;
  return { run: true, dir };
}
