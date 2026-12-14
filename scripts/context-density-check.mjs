#!/usr/bin/env node
// Zero-dependency context-density and compression-drift checker (Node >=24).
// Verifies YAML frontmatter safety, typed-only skill flags, prose-bloat warnings,
// and manifest hash tracking for owned instruction/recipe/skill Markdown files.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SPEC_VERSION = "lossless-pareto-v2";

export const FILLER_PATTERNS = Object.freeze([
  /\bin order to\b/gi,
  /\bmake sure that you\b/gi,
  /\byou should always make sure\b/gi,
  /\bit is important to note that\b/gi,
  /\bplease note that\b/gi,
  /\bfor the purpose of\b/gi,
  /\bwhen you need to\b/gi,
  /\bwhenever you are about to\b/gi,
]);

const COMBINED_FILLER_RE = /\b(?:in order to|make sure that you|you should always make sure|it is important to note that|please note that|for the purpose of|when you need to|whenever you are about to)\b/gi;

export const TYPED_ONLY_ALLOWLIST = new Set(["ctx-doctor", "ctx-stats", "ctx-upgrade", "swarm"]);
const EXCLUDE_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "dist", "build", "worktrees"]);

export function normalizeLf(text) {
  const s = String(text);
  return s.includes("\r") ? s.replace(/\r\n/g, "\n").replace(/\r/g, "\n") : s;
}

export function sha16(text) {
  return createHash("sha256").update(normalizeLf(text), "utf8").digest("hex").slice(0, 16);
}

export function approxTokens(text) {
  return Math.ceil(Buffer.byteLength(normalizeLf(text), "utf8") / 4);
}

export function checkFrontmatter(text) {
  const errors = [];
  const clean = normalizeLf(text);
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(clean);
  if (!match) return errors;
  const fm = match[1];
  const nameMatch = /^name:\s*(.*)$/m.exec(fm);
  const skillName = nameMatch ? nameMatch[1].trim().replace(/^["']|["']$/g, "") : "";
  if (/^disable-model-invocation:\s*true\s*$/m.test(fm) && !TYPED_ONLY_ALLOWLIST.has(skillName)) {
    errors.push("frontmatter sets disable-model-invocation: true (owner types no skill names)");
  }
  const descMatch = /^description:\s*(.*)$/m.exec(fm);
  if (descMatch) {
    const val = descMatch[1].trim();
    if (val && !/^["'>|]/.test(val) && (val.includes(": ") || val.includes(" #"))) {
      errors.push("unquoted YAML description contains ': ' or ' #' (breaks YAML parsers)");
    }
  }
  return errors;
}

export function countFillerHits(text) {
  const clean = normalizeLf(text);
  const found = clean.match(COMBINED_FILLER_RE);
  return found ? found.length : 0;
}

export function walkMd(rootDir) {
  const out = [];
  function walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (EXCLUDE_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      let isDir = ent.isDirectory();
      let isFile = ent.isFile();
      if (!isDir && !isFile && !ent.isSymbolicLink()) {
        const st = lstatSync(full);
        isDir = st.isDirectory();
        isFile = st.isFile();
      }
      if (isDir) walk(full);
      else if (isFile && (ent.name.endsWith(".md") || ent.name.endsWith(".mdc"))) out.push(full);
    }
  }
  walk(rootDir);
  return out.sort();
}

export function parseManifest(manifestText) {
  let parsed;
  try {
    parsed = JSON.parse(manifestText);
  } catch {
    return { manifest: null, errors: ["compression manifest does not parse as JSON"] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { manifest: null, errors: ["compression manifest must be a JSON object"] };
  }
  if (!parsed.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) {
    return { manifest: null, errors: ["compression manifest must contain an 'entries' object"] };
  }
  const exempt = parsed.exempt && typeof parsed.exempt === "object" && !Array.isArray(parsed.exempt) ? parsed.exempt : {};
  return {
    manifest: {
      version: parsed.version ?? 1,
      spec: parsed.spec ?? SPEC_VERSION,
      exempt,
      entries: parsed.entries,
    },
    errors: [],
  };
}

// updateEntries: refresh only these scanned files' entries; dropEntries: remove these entries of
// files gone from disk. Every other entry stays byte-identical. initManifest restamps all.
export function evaluateFiles({ files, manifest, cliExempt = [], initManifest = false, updateEntries = [], dropEntries = [], existsOnDisk = () => false, today = new Date().toISOString().slice(0, 10) }) {
  const exemptSet = new Set([...Object.keys(manifest.exempt ?? {}), ...cliExempt]);
  const updateSet = new Set(updateEntries);
  const dropSet = new Set(dropEntries);
  const partial = updateSet.size > 0 || dropSet.size > 0;
  if (partial && initManifest) throw new Error("use --init-manifest or --update-entry/--drop-entry, not both");
  const scanned = new Set(files.map((f) => f.rel));
  for (const rel of updateSet) {
    if (exemptSet.has(rel)) throw new Error(`--update-entry ${rel}: the file is exempt and has no entry`);
    if (!scanned.has(rel)) {
      throw new Error(`--update-entry ${rel}: not a scanned file (paths are relative to the base; check --root and --base)`);
    }
  }
  // A scanned file with no entry that is not named means a new file left out or a wrong --root/--base:
  // writing the manifest then could drop or skip the wrong entries, so stop.
  if (partial) {
    if (!files.some(({ rel }) => !exemptSet.has(rel))) throw new Error("the scan found no file to check: check --root and --base");
    const stray = files.find(({ rel }) => !exemptSet.has(rel) && !Object.hasOwn(manifest.entries, rel) && !updateSet.has(rel));
    if (stray) throw new Error(`${stray.rel} has no manifest entry: name it with --update-entry, or check --root and --base`);
  }
  for (const rel of dropSet) {
    if (!Object.hasOwn(manifest.entries, rel)) throw new Error(`--drop-entry ${rel}: no such manifest entry`);
    if (scanned.has(rel) || existsOnDisk(rel)) throw new Error(`--drop-entry ${rel}: the file still exists`);
  }
  const findings = [];
  const nextEntries = partial ? { ...manifest.entries } : {};
  for (const rel of dropSet) delete nextEntries[rel];
  let totalBytes = 0;

  for (const { rel, text } of files) {
    const clean = normalizeLf(text);
    const bytes = Buffer.byteLength(clean, "utf8");
    totalBytes += bytes;
    const hash = sha16(clean);
    const estTok = approxTokens(clean);
    const fmErrors = checkFrontmatter(clean);
    const isExempt = exemptSet.has(rel);
    const fillerHits = isExempt ? 0 : countFillerHits(clean);

    let status = "OK";
    const refreshed = !isExempt && (initManifest || updateSet.has(rel));
    if (isExempt) {
      status = "EXEMPT";
    } else {
      const rec = manifest.entries[rel];
      if (!rec) status = "UNTRACKED_NEW";
      else if (rec.compressed_sha !== hash) status = "MODIFIED_OR_UPSTREAM_DRIFT";
      else if (!rec.audited) status = "NEEDS_AUDIT";

      if (refreshed) {
        nextEntries[rel] = {
          compressed_sha: hash,
          bytes,
          est_tokens: estTok,
          audited: true,
          updated_at: today,
        };
      }
    }

    const bloat = !isExempt && estTok >= 400 && fillerHits >= 3;
    if (fmErrors.length || (partial && refreshed) || (!initManifest && !isExempt && status !== "OK") || bloat) {
      findings.push({
        rel,
        status: refreshed ? "INITIALIZED" : status,
        bytes,
        est_tokens: estTok,
        filler_hits: fillerHits,
        errors: fmErrors,
      });
    }
  }

  const untrackedNew = findings.filter((f) => f.status === "UNTRACKED_NEW").length;
  const modifiedDrift = findings.filter((f) => f.status === "MODIFIED_OR_UPSTREAM_DRIFT").length;
  const report = {
    files_scanned: files.length,
    exempt_count: files.filter((f) => exemptSet.has(f.rel)).length,
    total_bytes: totalBytes,
    hard_errors: findings.filter((f) => f.errors.length > 0).length,
    untracked_new: untrackedNew,
    modified_drift: modifiedDrift,
    drift_or_new: untrackedNew + modifiedDrift,
    needs_audit: findings.filter((f) => f.status === "NEEDS_AUDIT").length,
    bloat_warnings: findings.filter((f) => f.est_tokens >= 400 && f.filler_hits >= 3).length,
    findings,
  };

  const updatedManifest = initManifest || partial
    ? {
        version: manifest.version ?? 1,
        spec: SPEC_VERSION,
        exempt: manifest.exempt ?? {},
        entries: Object.fromEntries(Object.keys(nextEntries).sort().map((k) => [k, nextEntries[k]])),
      }
    : null;

  return { report, updatedManifest };
}

// Writes the manifest only if the file still holds the text this run read (null: it did not exist),
// so a second run that wrote meanwhile is never overwritten; the write goes through a rename.
export function writeManifestIfUnchanged(path, readText, nextText, rename = renameSync) {
  const now = existsSync(path) ? readFileSync(path, "utf8") : null;
  if (now !== readText) throw new Error(`${path} changed during this run: run the command again`);
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, nextText, { encoding: "utf8", flag: "wx" });
    rename(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function resolveBase({ roots, extraFiles, baseDir }) {
  return resolve(baseDir ?? (roots.length === 1 && extraFiles.length === 0 ? roots[0] : "."));
}

function collectInputFiles({ roots, extraFiles, baseDir }) {
  const seen = new Set();
  const absFiles = [];
  for (const r of roots) {
    const absRoot = resolve(r);
    if (!existsSync(absRoot)) throw new Error(`root does not exist: ${r}`);
    for (const f of walkMd(absRoot)) {
      if (!seen.has(f)) {
        seen.add(f);
        absFiles.push(f);
      }
    }
  }
  for (const f of extraFiles) {
    const absFile = resolve(f);
    if (!existsSync(absFile) || !statSync(absFile).isFile()) throw new Error(`file does not exist: ${f}`);
    if (!seen.has(absFile)) {
      seen.add(absFile);
      absFiles.push(absFile);
    }
  }
  const resolvedBase = resolveBase({ roots, extraFiles, baseDir });
  return absFiles
    .map((abs) => ({
      rel: relative(resolvedBase, abs).replace(/\\/g, "/"),
      text: readFileSync(abs, "utf8"),
    }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

function parseArgs(argv) {
  const opts = { roots: [], files: [], baseDir: null, manifestPath: null, cliExempt: [], initManifest: false, updateEntries: [], dropEntries: [], strict: false, asJson: false };
  const nextArg = (flag, i) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") { opts.roots.push(nextArg(arg, i)); i += 1; }
    else if (arg === "--file") { opts.files.push(nextArg(arg, i)); i += 1; }
    else if (arg === "--base") { opts.baseDir = nextArg(arg, i); i += 1; }
    else if (arg === "--manifest") { opts.manifestPath = nextArg(arg, i); i += 1; }
    else if (arg === "--exempt") { opts.cliExempt.push(nextArg(arg, i)); i += 1; }
    else if (arg === "--init-manifest") opts.initManifest = true;
    else if (arg === "--update-entry" || arg === "--drop-entry") {
      const rel = argv[++i];
      if (!rel || rel.startsWith("--")) throw new Error(`${arg} needs a path`);
      (arg === "--update-entry" ? opts.updateEntries : opts.dropEntries).push(rel);
    }
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--json") opts.asJson = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!opts.roots.length && !opts.files.length) opts.roots.push(".");
  if ((opts.updateEntries.length || opts.dropEntries.length) && !opts.manifestPath) throw new Error("--update-entry and --drop-entry need --manifest");
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Context-density check error: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  let manifest = { version: 1, spec: SPEC_VERSION, exempt: {}, entries: {} };
  let manifestText = null;
  if (opts.manifestPath && existsSync(opts.manifestPath)) {
    manifestText = readFileSync(opts.manifestPath, "utf8");
    const parsed = parseManifest(manifestText);
    if (parsed.errors.length) {
      for (const e of parsed.errors) console.error(e);
      process.exitCode = 1;
      return;
    }
    manifest = parsed.manifest;
  }

  let inputFiles;
  try {
    inputFiles = collectInputFiles({ roots: opts.roots, extraFiles: opts.files, baseDir: opts.baseDir });
  } catch (err) {
    console.error(`Context-density check error: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  let evaluated;
  try {
    evaluated = evaluateFiles({
      files: inputFiles,
      manifest,
      cliExempt: opts.cliExempt,
      initManifest: opts.initManifest,
      updateEntries: opts.updateEntries,
      dropEntries: opts.dropEntries,
      existsOnDisk: (rel) => existsSync(resolve(resolveBase({ roots: opts.roots, extraFiles: opts.files, baseDir: opts.baseDir }), rel)),
    });
  } catch (err) {
    console.error(`Context-density check error: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  const { report, updatedManifest } = evaluated;

  if (opts.manifestPath && updatedManifest) {
    try {
      writeManifestIfUnchanged(opts.manifestPath, manifestText, JSON.stringify(updatedManifest, null, 2) + "\n");
    } catch (err) {
      console.error(`Context-density check error: ${err.message}`);
      process.exitCode = 1;
      return;
    }
  }

  const outputReport = { ...report, findings: report.findings.slice(0, 50) };
  if (opts.asJson) {
    console.log(JSON.stringify(outputReport, null, 2));
  } else {
    console.log(
      `Context-density check: ${report.files_scanned} files (${report.exempt_count} exempt) | hard_errors=${report.hard_errors} | drift_or_new=${report.drift_or_new} | needs_audit=${report.needs_audit} | bloat_warnings=${report.bloat_warnings}`
    );
    for (const f of report.findings.slice(0, 20)) {
      const msg = f.errors.length ? ` ${f.errors.join("; ")}` : "";
      console.log(`  [${f.status}] ${f.rel} (${f.est_tokens} tok, filler=${f.filler_hits})${msg}`);
    }
  }

  const strictFail = opts.strict && (report.drift_or_new > 0 || report.needs_audit > 0);
  if (report.hard_errors > 0 || strictFail) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
