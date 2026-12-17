#!/usr/bin/env node
// What the scanners found, for pinned-vet.sh (pkg) and binary-vet.sh (bin).
// Usage: node vet-summary.mjs <pkg|bin> <vetting folder>
// Each file is scanned once per scanner: Gitleaks and OSV-Scanner run in Spine's vetting pre-run
// (pinned-sandbox.sh keeps its report in out/spine-vet.json), Trivy in the script itself
// (out/trivy.json). This only reads those reports. Exit 3 when a scanner gave no result, or when
// a binary had nothing read from it: neither is a clean vetting.
import { closeSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";

const [kind, folder] = process.argv.slice(2);
if (!["pkg", "bin"].includes(kind) || !folder) {
  console.log("usage: vet-summary.mjs <pkg|bin> <vetting folder>");
  process.exit(2);
}
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const V = real(folder);
const O = path.join(V, "out");
const rd = (f) => { try { return JSON.parse(readFileSync(path.join(O, f), "utf8")); } catch { return null; } };
// Names in the reports come from outside code: printable ASCII only, cut short.
const line = (s, n = 160) => String(s ?? "").replace(/[^\x20-\x7e]+/g, " ").slice(0, n);
let missing = 0;

// A report of another shape is no report: its fields cannot be trusted to mean what is read here.
const report = rd("spine-vet.json");
const pre = report && report.schemaVersion === 1 && report.preRun && typeof report.preRun === "object" ? report.preRun : null;
const ran = (check) => Boolean(check) && (check.status === "pass" || check.status === "fail");

// OSV-Scanner, in Spine's pre-run: lockfiles and, with its Go and Rust binary plugins, binaries.
const osv = pre?.osv;
const sources = {};
if (ran(osv) && Number(osv.packagesScanned) > 0) {
  const sev = {};
  const hi = [];
  for (const f of osv.findings || []) {
    const b = ["critical", "high", "medium", "low"].includes(f.severity) ? f.severity : "unknown";
    sev[b] = (sev[b] || 0) + 1;
    if (b === "critical" || b === "high" || b === "unknown") hi.push(`${b} ${line(f.packageName, 80)}@${line(f.version, 40)} ${line(f.id, 40)}`);
  }
  console.log("OSV: read", Number(osv.packagesScanned), "packages;", JSON.stringify(sev));
  hi.slice(0, 12).forEach((l) => console.log(`  ${l}`));
  // The staged sandbox holds the copy at its top and the tag lockfiles in .vet-lock/.
  for (const s of osv.sources || []) {
    // A file outside the staged sandbox is none of the copy's or lock/'s files.
    if (s.outside) continue;
    const p = String(s.path);
    const key = p.startsWith(".vet-lock/") ? `lock/${p.slice(".vet-lock/".length)}` : `copy/${p}`;
    sources[key] = Math.max(sources[key] || 0, Number(s.packages) || 0);
  }
} else {
  console.log(`OSV: no report (it must say how many packages it read, and read at least one)${osv?.reason ? `: ${line(osv.reason)}` : ""}`);
  missing++;
}

// Gitleaks, in Spine's pre-run (its own config, no ignore files, default path skips defeated).
const gl = pre?.gitleaks;
if (ran(gl)) {
  const by = {};
  for (const f of gl.findings || []) {
    const k = `${line(f.ruleId, 60)} ${line(f.file, 120)}`;
    by[k] = (by[k] || 0) + 1;
  }
  console.log("GITLEAKS:", Number(gl.findingsCount), "findings");
  Object.entries(by).slice(0, 12).forEach(([k, n]) => console.log(`  ${n} ${k.slice(0, 150)}`));
} else {
  console.log("GITLEAKS: no report");
  missing++;
}

// Trivy, run by the script itself (fs mode on a lockfile, rootfs mode on binaries).
const t = rd("trivy.json");
const tp = {};
if (!t) {
  console.log("TRIVY: no report");
  missing++;
} else {
  const ts = {};
  let sec = 0;
  const th = [];
  for (const r of t.Results || []) {
    tp[r.Target] = (tp[r.Target] || 0) + (r.Packages || []).length;
    for (const v of r.Vulnerabilities || []) {
      ts[v.Severity] = (ts[v.Severity] || 0) + 1;
      if (v.Severity === "HIGH" || v.Severity === "CRITICAL") th.push(`${v.Severity} ${line(v.PkgName, 80)}@${line(v.InstalledVersion, 40)} ${line(v.VulnerabilityID, 40)}`);
    }
    sec += (r.Secrets || []).length;
  }
  console.log("TRIVY: targets", (t.Results || []).length, JSON.stringify(ts), "secrets", sec);
  [...new Set(th)].slice(0, 12).forEach((l) => console.log(`  ${l}`));
}

// Each executable (ELF, Mach-O, PE) must have had its packages read, by a scanner from the
// file itself or by OSV from a lockfile in lock/; else nothing said what is inside it.
if (kind === "bin") {
  const MAGIC = ["7f454c46", "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe"];
  const copy = path.join(V, "copy");
  const exe = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const b = Buffer.alloc(4);
        const fd = openSync(p, "r");
        readSync(fd, b, 0, 4, 0);
        closeSync(fd);
        const h = b.toString("hex");
        if (MAGIC.includes(h) || h.startsWith("4d5a")) exe.push(path.relative(copy, p));
      }
    }
  };
  walk(copy);
  const locks = Object.entries(sources).filter(([p, n]) => p.startsWith("lock/") && n > 0).map(([p]) => p);
  if (!exe.length) {
    console.log("BINARIES: none found in the copy");
    missing++;
  }
  for (const e of exe) {
    const n = sources[`copy/${e}`] || 0;
    const m = tp[e] || 0;
    if (n || m) console.log(`BINARY ${line(e)}: OSV ${n}, Trivy ${m} packages`);
    else if (locks.length) console.log(`BINARY ${line(e)}: no packages in the file; covered by ${locks.map((l) => line(l)).join(", ")} (only if it is the lockfile of this tag)`);
    else {
      console.log(`BINARY ${line(e)}: no result (no packages in the file and no lockfile in lock/: put the tag lockfile, Cargo.lock or go.sum, there)`);
      missing++;
    }
  }
}
process.exit(missing ? 3 : 0);
