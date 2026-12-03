import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkFrontmatter,
  countFillerHits,
  evaluateFiles,
  parseManifest,
  sha16,
  walkMd,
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
    "New Markdown files in plugins/cookbook must be compressed, semantically audited per recipes/context-compression.md, and recorded via --init-manifest (or added to exempt)."
  );
  assert.equal(report.needs_audit, 0);
});
