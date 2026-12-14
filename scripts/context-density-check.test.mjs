import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkFrontmatter,
  countFillerHits,
  evaluateFiles,
  parseManifest,
  sha16,
  walkMd,
  writeManifestIfUnchanged,
} from "./context-density-check.mjs";

test("sha16 normalizes CRLF and LF identically for cross-platform CI", () => {
  assert.equal(sha16("line 1\r\nline 2\r\n"), sha16("line 1\nline 2\n"));
  assert.notEqual(sha16("line 1\n"), sha16("line 2\n"));
});

test("checkFrontmatter catches unquoted YAML ': ' and ' #' and typed-only flags", () => {
  assert.deepEqual(
    checkFrontmatter("---\nname: demo\ndescription: Use when reviewing PRs.\n---\n# Body\n"),
    []
  );
  assert.deepEqual(
    checkFrontmatter('---\nname: demo\ndescription: "Use when: reviewing #1 PRs."\n---\n# Body\n'),
    []
  );
  assert.match(
    checkFrontmatter("---\nname: demo\ndescription: Use when: reviewing PRs.\n---\n# Body\n")[0],
    /unquoted YAML description/
  );
  assert.match(
    checkFrontmatter("---\nname: demo\ndescription: Use when reviewing #1 PRs.\n---\n# Body\n")[0],
    /unquoted YAML description/
  );
  assert.match(
    checkFrontmatter("---\nname: demo\ndescription: Ok.\ndisable-model-invocation: true\n---\n")[0],
    /disable-model-invocation: true/
  );
  // Allowlisted typed-only tools pass.
  assert.deepEqual(
    checkFrontmatter("---\nname: ctx-stats\ndescription: Ok.\ndisable-model-invocation: true\n---\n"),
    []
  );
});

test("countFillerHits counts verbose filler phrases across prose", () => {
  const verbose = "In order to proceed, please note that you should always make sure in order to check.";
  assert.equal(countFillerHits(verbose), 4);
  assert.equal(countFillerHits("Run `npm test` before merging."), 0);
});

test("parseManifest rejects invalid JSON and missing entries", () => {
  assert.ok(parseManifest("{").errors.length > 0);
  assert.ok(parseManifest("[]").errors.length > 0);
  assert.ok(parseManifest('{"version":1}').errors.length > 0);
  const ok = parseManifest('{"version":1,"entries":{}}');
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.manifest.exempt, {});
});

test("evaluateFiles flags untracked new files, upstream drift, unaudited entries, exemptions, and bloat", () => {
  const cleanText = "# Title\n\nShort rule.\n";
  const bloatText =
    "# Verbose\n\n" +
    "In order to keep going, please note that it is important to note that you should always make sure. ".repeat(20);
  const manifest = {
    version: 1,
    spec: "lossless-pareto-v2",
    exempt: { "skills/pr-text/SKILL.md": "style skill" },
    entries: {
      "recipes/ok.md": { compressed_sha: sha16(cleanText), bytes: cleanText.length, est_tokens: 10, audited: true },
      "recipes/drifted.md": { compressed_sha: "0000000000000000", bytes: 10, est_tokens: 3, audited: true },
      "recipes/unaudited.md": { compressed_sha: sha16(cleanText), bytes: cleanText.length, est_tokens: 10, audited: false },
      "recipes/bloated.md": { compressed_sha: sha16(bloatText), bytes: bloatText.length, est_tokens: 500, audited: true },
    },
  };

  const { report } = evaluateFiles({
    manifest,
    files: [
      { rel: "recipes/ok.md", text: cleanText },
      { rel: "recipes/drifted.md", text: cleanText },
      { rel: "recipes/unaudited.md", text: cleanText },
      { rel: "recipes/new-skill.md", text: cleanText },
      { rel: "recipes/bloated.md", text: bloatText },
      { rel: "skills/pr-text/SKILL.md", text: bloatText },
    ],
  });

  assert.equal(report.files_scanned, 6);
  assert.equal(report.exempt_count, 1);
  assert.equal(report.hard_errors, 0);
  assert.equal(report.drift_or_new, 2);
  assert.equal(report.needs_audit, 1);
  assert.equal(report.bloat_warnings, 1);
  assert.deepEqual(
    report.findings.map((f) => [f.rel, f.status]),
    [
      ["recipes/drifted.md", "MODIFIED_OR_UPSTREAM_DRIFT"],
      ["recipes/unaudited.md", "NEEDS_AUDIT"],
      ["recipes/new-skill.md", "UNTRACKED_NEW"],
      ["recipes/bloated.md", "OK"],
    ]
  );
});

test("evaluateFiles --init-manifest preserves exempt map and prunes deleted files", () => {
  const manifest = {
    version: 1,
    spec: "lossless-pareto-v2",
    exempt: { "skills/pr-text/SKILL.md": "kept plain" },
    entries: { "recipes/removed.md": { compressed_sha: "deadbeef", audited: true } },
  };
  const { updatedManifest } = evaluateFiles({
    manifest,
    initManifest: true,
    today: "2026-12-03",
    files: [
      { rel: "recipes/a.md", text: "# A\n" },
      { rel: "skills/pr-text/SKILL.md", text: "# PR\n" },
    ],
  });
  assert.deepEqual(Object.keys(updatedManifest.entries), ["recipes/a.md"]);
  assert.deepEqual(updatedManifest.exempt, { "skills/pr-text/SKILL.md": "kept plain" });
  assert.equal(updatedManifest.entries["recipes/a.md"].audited, true);
  assert.equal(updatedManifest.entries["recipes/a.md"].updated_at, "2026-12-03");
});

test("evaluateFiles updateEntries refreshes only the named entries and leaves the rest byte-identical", () => {
  const kept = { compressed_sha: "0000000000000000", bytes: 4, est_tokens: 1, audited: true, updated_at: "2026-11-01" };
  const manifest = {
    version: 1,
    spec: "lossless-pareto-v2",
    exempt: { "skills/pr-text/SKILL.md": "kept plain" },
    entries: {
      "recipes/a.md": { compressed_sha: "aaaaaaaaaaaaaaaa", bytes: 4, est_tokens: 1, audited: true, updated_at: "2026-11-01" },
      "recipes/b.md": kept,
      "recipes/gone.md": { ...kept },
    },
  };
  const input = structuredClone(manifest);
  const { report, updatedManifest } = evaluateFiles({
    manifest,
    updateEntries: ["recipes/a.md", "recipes/new.md"],
    dropEntries: ["recipes/gone.md"],
    today: "2026-12-14",
    files: [
      { rel: "recipes/a.md", text: "# A edited\n" },
      { rel: "recipes/b.md", text: "# B drifted\n" },
      { rel: "recipes/new.md", text: "# New\n" },
      { rel: "skills/pr-text/SKILL.md", text: "# PR\n" },
    ],
  });
  assert.deepEqual(Object.keys(updatedManifest.entries), ["recipes/a.md", "recipes/b.md", "recipes/new.md"]);
  assert.deepEqual(updatedManifest.entries["recipes/b.md"], input.entries["recipes/b.md"], "an entry not named stays as it was");
  assert.deepEqual(manifest, input, "the caller's manifest is not changed in place");
  assert.equal(updatedManifest.entries["recipes/a.md"].compressed_sha, sha16("# A edited\n"));
  assert.equal(updatedManifest.entries["recipes/a.md"].updated_at, "2026-12-14");
  assert.equal(updatedManifest.entries["recipes/new.md"].audited, true);
  assert.deepEqual(updatedManifest.exempt, { "skills/pr-text/SKILL.md": "kept plain" });
  // Drift on a file not named is still reported, so a partial refresh never hides it.
  assert.equal(report.modified_drift, 1);
  assert.deepEqual(
    report.findings.map((f) => [f.rel, f.status]),
    [["recipes/a.md", "INITIALIZED"], ["recipes/b.md", "MODIFIED_OR_UPSTREAM_DRIFT"], ["recipes/new.md", "INITIALIZED"]]
  );
});

test("evaluateFiles updateEntries refuses an unscanned or exempt name; dropEntries refuses a file that still exists", () => {
  const manifest = { version: 1, spec: "lossless-pareto-v2", exempt: { "x.md": "plain" }, entries: {} };
  const files = [{ rel: "x.md", text: "# X\n" }];
  assert.throws(() => evaluateFiles({ manifest, files, updateEntries: ["recipes/typo.md"] }), /recipes\/typo\.md/);
  assert.throws(() => evaluateFiles({ manifest, files, updateEntries: ["x.md"] }), /exempt/);
  // A manifest entry whose file still exists outside the scan is refused, never silently dropped.
  const here = { compressed_sha: sha16("# H\n"), audited: true };
  const withEntry = { ...manifest, entries: { "recipes/elsewhere.md": { compressed_sha: "x", audited: true }, "recipes/here.md": here } };
  const scan = [...files, { rel: "recipes/here.md", text: "# H\n" }];
  assert.throws(() => evaluateFiles({ manifest: withEntry, files: scan, updateEntries: ["recipes/elsewhere.md"] }), /not a scanned file/);
  assert.throws(
    () => evaluateFiles({ manifest: withEntry, files: scan, dropEntries: ["recipes/elsewhere.md"], existsOnDisk: () => true }),
    /still exists/
  );
  assert.throws(() => evaluateFiles({ manifest: withEntry, files: scan, dropEntries: ["recipes/none.md"] }), /no such manifest entry/);
  // The same drop goes through when the file is really gone.
  const dropped = evaluateFiles({ manifest: withEntry, files: scan, dropEntries: ["recipes/elsewhere.md"] }).updatedManifest;
  assert.deepEqual(Object.keys(dropped.entries), ["recipes/here.md"]);
  // A wrong base makes every scanned file look new: a partial write stops instead of dropping entries.
  const wrongBase = [{ rel: "building.md", text: "# B\n" }];
  assert.throws(() => evaluateFiles({ manifest: withEntry, files: wrongBase, dropEntries: ["recipes/elsewhere.md"] }), /building\.md has no manifest entry/);
  assert.throws(() => evaluateFiles({ manifest: withEntry, files: [], dropEntries: ["recipes/elsewhere.md"] }), /no file to check/);
});

test("the CLI --update-entry writes only the named entry and both flags refuse a file outside the scan", () => {
  const dir = mkdtempSync(join(tmpdir(), "density-"));
  try {
    mkdirSync(join(dir, "root", "recipes"), { recursive: true });
    writeFileSync(join(dir, "root", "recipes", "a.md"), "# A edited\n");
    writeFileSync(join(dir, "root", "recipes", "b.md"), "# B\n");
    const b = { compressed_sha: sha16("# B\n"), bytes: 4, est_tokens: 1, audited: true, updated_at: "2026-11-01" };
    const manifestPath = join(dir, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({ version: 1, spec: "lossless-pareto-v2", exempt: {}, entries: { "recipes/a.md": { ...b, compressed_sha: "x" }, "recipes/b.md": b } })
    );
    const script = fileURLToPath(new URL("./context-density-check.mjs", import.meta.url));
    const out = execFileSync(process.execPath, [script, "--root", join(dir, "root"), "--manifest", manifestPath, "--update-entry", "recipes/a.md", "--strict"], { encoding: "utf8" });
    assert.match(out, /drift_or_new=0/);
    const written = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.deepEqual(written.entries["recipes/b.md"], b);
    assert.equal(written.entries["recipes/a.md"].compressed_sha, sha16("# A edited\n"));
    // Scanning only recipes/ under the same base: other/c.md is on disk but outside the scan, so both flags refuse it.
    mkdirSync(join(dir, "root", "other"));
    writeFileSync(join(dir, "root", "other", "c.md"), "# C\n");
    const withC = JSON.parse(readFileSync(manifestPath, "utf8"));
    withC.entries["other/c.md"] = { ...b, compressed_sha: sha16("# C\n") };
    writeFileSync(manifestPath, JSON.stringify(withC));
    const before = readFileSync(manifestPath, "utf8");
    const narrow = ["--root", join(dir, "root", "recipes"), "--base", join(dir, "root"), "--manifest", manifestPath];
    assert.throws(
      () => execFileSync(process.execPath, [script, ...narrow, "--update-entry", "other/c.md"], { encoding: "utf8", stdio: "pipe" }),
      (err) => /not a scanned file/.test(String(err.stderr))
    );
    assert.throws(
      () => execFileSync(process.execPath, [script, ...narrow, "--drop-entry", "other/c.md"], { encoding: "utf8", stdio: "pipe" }),
      (err) => /still exists/.test(String(err.stderr))
    );
    assert.equal(readFileSync(manifestPath, "utf8"), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("writeManifestIfUnchanged refuses to overwrite a manifest another run changed meanwhile", () => {
  const dir = mkdtempSync(join(tmpdir(), "density-"));
  try {
    const path = join(dir, "manifest.json");
    writeFileSync(path, "first\n");
    writeManifestIfUnchanged(path, "first\n", "mine\n");
    assert.equal(readFileSync(path, "utf8"), "mine\n");
    writeFileSync(path, "other run\n");
    assert.throws(() => writeManifestIfUnchanged(path, "mine\n", "stale\n"), /changed during this run/);
    assert.equal(readFileSync(path, "utf8"), "other run\n");
    // A failed rename leaves no temp file behind and the manifest as it was.
    assert.throws(
      () => writeManifestIfUnchanged(path, "other run\n", "new\n", () => { throw new Error("rename failed"); }),
      /rename failed/
    );
    assert.deepEqual(readdirSync(dir), ["manifest.json"]);
    assert.equal(readFileSync(path, "utf8"), "other run\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the real plugins/cookbook manifest and files pass with zero hard errors and no untracked new files", () => {
  const root = fileURLToPath(new URL("../plugins/cookbook/", import.meta.url));
  const manifestText = readFileSync(new URL("../plugins/cookbook/compression-manifest.json", import.meta.url), "utf8");
  const { manifest, errors } = parseManifest(manifestText);
  assert.deepEqual(errors, []);
  const files = walkMd(root).map((abs) => ({
    rel: relative(root, abs).replace(/\\/g, "/"),
    text: readFileSync(abs, "utf8"),
  }));
  const { report } = evaluateFiles({ files, manifest });
  assert.equal(report.hard_errors, 0);
  assert.equal(
    report.untracked_new,
    0,
    "New Markdown files in plugins/cookbook must be compressed, semantically audited per recipes/context-compression.md, and recorded via --update-entry <path> (or added to exempt)."
  );
  assert.equal(report.needs_audit, 0);
});

test("EOF frontmatter detection, bloat_warnings est_tokens>=400 filter, and CLI flag bounds", () => {
  const eofFrontmatter = "---\nname: bad-skill\ndisable-model-invocation: true\n---";
  assert.ok(checkFrontmatter(eofFrontmatter).some((e) => /disable-model-invocation/.test(e)));

  // A short (<400 token) file with >=3 filler hits must not inflate bloat_warnings even if untracked.
  const shortFiller = "in order to please note that for the purpose of";
  const { report } = evaluateFiles({
    files: [{ rel: "short.md", text: shortFiller }],
    manifest: { version: 1, spec: "lossless-pareto-v2", exempt: {}, entries: {} },
  });
  assert.equal(report.untracked_new, 1);
  assert.equal(report.bloat_warnings, 0);
  // Overlapping filler phrases still count each matching pattern independently.
  assert.equal(countFillerHits("you should always make sure that you check"), 2);
});
