import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildLighthouseArgs,
  checkLhrAllowedHosts,
  computeMedian,
  evaluateLhrRuns,
  extractLhrMetrics,
  isValidHostPattern as isValidSpeedHostPattern,
  joinBaseAndRoute,
  main as speedMain,
  matchAllowedHost as matchSpeedAllowedHost,
  runSpeedBudget,
  validateBaseUrl,
  validateConfig as validateSpeedConfig,
  writeReport as writeSpeedReport,
} from "../plugins/cookbook/skills/cookbook/scripts/speed-budget.mjs";

import {
  categorizeFile,
  extractExplicitUrlsFromText,
  isValidHostPattern as isValidBuildHostPattern,
  main as buildMain,
  matchAllowedHost as matchBuildAllowedHost,
  matchGlob,
  renderMarkdownSummary as renderBuildSummary,
  runBuildBudget,
  scanCssDocument,
  scanHtmlDocument,
  validateConfig as validateBuildConfig,
  writeReport as writeBuildReport,
} from "../plugins/cookbook/skills/cookbook/scripts/build-budget.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const SPEED_SCRIPT = path.join(REPO_ROOT, "plugins", "cookbook", "skills", "cookbook", "scripts", "speed-budget.mjs");
const BUILD_SCRIPT = path.join(REPO_ROOT, "plugins", "cookbook", "skills", "cookbook", "scripts", "build-budget.mjs");

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(prefix, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeLhr({
  url = "https://example.com/",
  finalUrl = url,
  formFactor = "mobile",
  performance = 0.96,
  accessibility = 0.98,
  bestPractices = 1,
  seo = 0.95,
  lcpMs = 1600,
  fcpMs = 900,
  cls = 0.02,
  tbtMs = 40,
  inpMs = 80,
  siMs = 1900,
  ttfbMs = 120,
  ttiMs = 2100,
  totalBytes = 420_000,
  jsBytes = 110_000,
  cssBytes = 24_000,
  imageBytes = 200_000,
  fontBytes = 48_000,
  docBytes = 18_000,
  thirdPartyBytes = 20_000,
  requests = 18,
  networkUrls = [
    "https://example.com/",
    "https://example.com/assets/app.js",
    "https://cdn.example.com/hero.webp",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
  ],
  runtimeError = null,
  includeNetworkAudit = true,
  useExperimentalInp = false,
} = {}) {
  const audits = {
    "largest-contentful-paint": { numericValue: lcpMs, scoreDisplayMode: "numeric" },
    "first-contentful-paint": { numericValue: fcpMs, scoreDisplayMode: "numeric" },
    "cumulative-layout-shift": { numericValue: cls, scoreDisplayMode: "numeric" },
    "total-blocking-time": { numericValue: tbtMs, scoreDisplayMode: "numeric" },
    "speed-index": { numericValue: siMs, scoreDisplayMode: "numeric" },
    "server-response-time": { numericValue: ttfbMs, scoreDisplayMode: "numeric" },
    interactive: { numericValue: ttiMs, scoreDisplayMode: "numeric" },
    "total-byte-weight": { numericValue: totalBytes, scoreDisplayMode: "numeric" },
    "resource-summary": {
      details: {
        items: [
          { resourceType: "total", transferSize: totalBytes, requestCount: requests },
          { resourceType: "script", transferSize: jsBytes, requestCount: 4 },
          { resourceType: "stylesheet", transferSize: cssBytes, requestCount: 2 },
          { resourceType: "image", transferSize: imageBytes, requestCount: 6 },
          { resourceType: "font", transferSize: fontBytes, requestCount: 2 },
          { resourceType: "document", transferSize: docBytes, requestCount: 1 },
          { resourceType: "third-party", transferSize: thirdPartyBytes, requestCount: 3 },
        ],
      },
    },
  };
  if (useExperimentalInp) {
    audits["experimental-interaction-to-next-paint"] = { numericValue: inpMs, scoreDisplayMode: "numeric" };
  } else {
    audits["interaction-to-next-paint"] = { numericValue: inpMs, scoreDisplayMode: "numeric" };
  }
  if (includeNetworkAudit) {
    audits["network-requests"] = {
      details: {
        items: networkUrls.map((u) => ({ url: u, transferSize: 1000 })),
      },
    };
  }
  const lhr = {
    lighthouseVersion: "12.4.0",
    fetchTime: "2026-12-09T12:00:00.000Z",
    requestedUrl: url,
    finalDisplayedUrl: finalUrl,
    configSettings: { formFactor },
    categories: {
      performance: { score: performance },
      accessibility: { score: accessibility },
      "best-practices": { score: bestPractices },
      seo: { score: seo },
    },
    audits,
  };
  if (runtimeError) lhr.runtimeError = runtimeError;
  return lhr;
}

// =============================================================================
// speed-budget.mjs tests
// =============================================================================

describe("speed-budget.mjs config & helper validation", () => {
  it("validates flat and per-form-factor configs, route overrides, and rejects bad fields", () => {
    const flat = validateSpeedConfig({
      runs: 3,
      formFactors: ["mobile", "desktop"],
      routes: ["/", { path: "/pricing", name: "pricing", thresholds: { lcpMs: 1800 } }],
      thresholds: { performance: 0.9, lcpMs: 2500, cls: 0.1 },
      allowedHosts: ["Example.com", "*.example.com"],
    });
    assert.equal(flat.runs, 3);
    assert.deepEqual(flat.formFactors, ["mobile", "desktop"]);
    assert.equal(flat.routes[0].name, "home");
    assert.equal(flat.routes[0].thresholds.mobile.lcpMs, 2500);
    assert.equal(flat.routes[1].thresholds.mobile.lcpMs, 1800);
    assert.equal(flat.routes[1].thresholds.mobile.performance, 0.9);
    assert.deepEqual(flat.allowedHosts, ["example.com", "*.example.com"]);

    const split = validateSpeedConfig({
      thresholds: {
        mobile: { performance: 0.85, lcpMs: 2500 },
        desktop: { performance: 0.95, lcpMs: 1400 },
      },
    });
    assert.deepEqual(split.formFactors, ["mobile", "desktop"]);
    assert.equal(split.routes[0].thresholds.desktop.lcpMs, 1400);

    // Route-level formFactors override inherits flat top-level thresholds
    const routeDesktop = validateSpeedConfig({
      routes: [{ path: "/dashboard", formFactors: ["desktop"], thresholds: { lcpMs: 1500 } }],
      thresholds: { performance: 0.9, lcpMs: 2500 },
    });
    assert.equal(routeDesktop.routes[0].thresholds.desktop.performance, 0.9);
    assert.equal(routeDesktop.routes[0].thresholds.desktop.lcpMs, 1500);

    // Route-level per-form-factor thresholds infer routeFormFactors when top-level had no formFactors/thresholds,
    // preserve inherited top-level formFactors when top-level configured both, and reject mismatches when explicit
    const routeInferredFfs = validateSpeedConfig({
      routes: [{ path: "/pricing", thresholds: { mobile: { lcpMs: 2000 }, desktop: { lcpMs: 1200 } } }],
    });
    assert.deepEqual(routeInferredFfs.routes[0].formFactors, ["mobile", "desktop"]);
    assert.equal(routeInferredFfs.routes[0].thresholds.desktop.lcpMs, 1200);

    const routePreservesInherited = validateSpeedConfig({
      formFactors: ["mobile", "desktop"],
      thresholds: { mobile: { lcpMs: 2500 }, desktop: { lcpMs: 1500 } },
      routes: [{ path: "/pricing", thresholds: { mobile: { lcpMs: 2200 } } }],
    });
    assert.deepEqual(routePreservesInherited.routes[0].formFactors, ["mobile", "desktop"]);
    assert.equal(routePreservesInherited.routes[0].thresholds.mobile.lcpMs, 2200);
    assert.equal(routePreservesInherited.routes[0].thresholds.desktop.lcpMs, 1500);

    assert.throws(
      () =>
        validateSpeedConfig({
          routes: [{ path: "/pricing", formFactors: ["mobile"], thresholds: { desktop: { lcpMs: 1200 } } }],
        }),
      /not in config\.routes\[0\]\.formFactors/,
    );
    assert.throws(
      () => validateSpeedConfig({ chromeFlags: ["--zygote-cmd-prefix=/bin/sh"], thresholds: { lcpMs: 2000 } }),
      /process-launcher flag/,
    );
    assert.throws(
      () => validateSpeedConfig({ chromeFlags: ["--load-extension=/tmp/ext"], thresholds: { lcpMs: 2000 } }),
      /process-launcher flag/,
    );

    // Reject typos / unknown keys / out-of-range scores / mixed keys / empty config
    assert.throws(() => validateSpeedConfig({ thresholds: { lpcMs: 2000 } }), /unknown or disallowed field/);
    assert.throws(() => validateSpeedConfig({ thresholds: { performance: 90 } }), /fraction in \[0, 1\]/);
    assert.throws(() => validateSpeedConfig({ thresholds: { mobile: { lcpMs: 2000 }, fcpMs: 1000 } }), /cannot mix/);
    assert.throws(() => validateSpeedConfig({ routes: ["/"] }), /neither thresholds nor allowedHosts/);
    assert.throws(() => validateSpeedConfig({ routes: ["/../secret"], thresholds: { lcpMs: 2000 } }), /\.\./);
    assert.throws(() => validateSpeedConfig({ chromeFlags: ["not-a-flag"], thresholds: { lcpMs: 2000 } }), /invalid flag/);
    assert.throws(
      () => validateSpeedConfig({ chromeFlags: ["--user-agent=foo --gpu-launcher=id"], thresholds: { lcpMs: 2000 } }),
      /invalid flag/,
    );
    assert.throws(
      () => validateSpeedConfig({ chromeFlags: ["--gpu-launcher=/bin/sh"], thresholds: { lcpMs: 2000 } }),
      /process-launcher flag/,
    );
    assert.throws(() => validateSpeedConfig({ allowedHosts: ["*.*.example.com"], thresholds: { lcpMs: 2000 } }), /invalid host pattern/);
    assert.throws(() => validateSpeedConfig({ thresholds: { maxRequests: 12.5 } }), /non-negative integer/);
  });

  it("validates URLs, host patterns, route joining, and medians accurately", () => {
    assert.equal(validateBaseUrl("https://example.com/"), "https://example.com");
    assert.equal(validateBaseUrl("http://127.0.0.1:4321"), "http://127.0.0.1:4321");
    assert.equal(validateBaseUrl("http://localhost:3000/app"), "http://localhost:3000/app");
    assert.throws(() => validateBaseUrl("http://example.com"), /Refusing insecure http:/);
    assert.equal(validateBaseUrl("http://example.com", { allowInsecureHttp: true }), "http://example.com");
    assert.throws(() => validateBaseUrl("https://user:pass@example.com"), /embedded credentials/);
    assert.throws(() => validateBaseUrl("file:///etc/passwd"), /must use https: or http:/);

    assert.equal(joinBaseAndRoute("https://example.com", "/"), "https://example.com/");
    assert.equal(joinBaseAndRoute("https://example.com/preview", "/about"), "https://example.com/preview/about");

    assert.equal(isValidSpeedHostPattern("*.cdn.example.com"), true);
    assert.equal(isValidSpeedHostPattern("::1"), true);
    assert.equal(isValidBuildHostPattern("::1"), true);
    assert.equal(isValidSpeedHostPattern("*.com"), false);
    assert.equal(matchSpeedAllowedHost("cdn.example.com", ["*.example.com"]), true);
    assert.equal(matchSpeedAllowedHost("a.b.example.com.", ["*.example.com"]), true);
    assert.equal(matchSpeedAllowedHost("example.com", ["*.example.com"]), false);
    assert.equal(matchSpeedAllowedHost("evilexample.com", ["*.example.com"]), false);
    assert.equal(matchSpeedAllowedHost("example.com", ["example.com"]), true);

    assert.equal(computeMedian([3000, 1200, 1800]), 1800);
    assert.equal(computeMedian([1000, 1400, 2000, 2600]), 1700);

    const desktopArgs = buildLighthouseArgs({
      url: "https://example.com/",
      formFactor: "desktop",
      outputPath: "/tmp/out.json",
      chromeFlags: ["--headless=new"],
      thresholds: { performance: 0.9, seo: 0.95 },
    });
    assert.ok(desktopArgs.includes("--preset=desktop"));
    assert.ok(desktopArgs.includes("--only-categories=performance,seo"));
    assert.ok(desktopArgs.includes("--chrome-flags=--headless=new"));

    // includeNetworkAudit adds performance category even when only non-performance scores are configured
    const netAuditArgs = buildLighthouseArgs({
      url: "https://example.com/",
      formFactor: "mobile",
      outputPath: "/tmp/out.json",
      chromeFlags: [],
      thresholds: { accessibility: 0.95, seo: 0.95 },
      includeNetworkAudit: true,
    });
    assert.ok(netAuditArgs.includes("--only-categories=accessibility,performance,seo"));
  });
});

describe("speed-budget.mjs LHR evaluation, failover safety, and allowed hosts", () => {
  it("extracts all metrics (including experimental INP) and computes multi-run medians", () => {
    const lhr1 = makeLhr({ lcpMs: 1400, cls: 0.01, tbtMs: 20, useExperimentalInp: true, inpMs: 90 });
    const lhr2 = makeLhr({ lcpMs: 1800, cls: 0.03, tbtMs: 50, useExperimentalInp: true, inpMs: 110 });
    const lhr3 = makeLhr({ lcpMs: 4900, cls: 0.25, tbtMs: 400, useExperimentalInp: true, inpMs: 320 }); // single spike outlier

    const extracted = extractLhrMetrics(lhr1);
    assert.equal(extracted.metrics.inpMs, 90);
    assert.equal(extracted.metrics.maxJsBytes, 110_000);
    assert.equal(extracted.metrics.maxFontBytes, 48_000);
    assert.equal(extracted.metrics.maxRequests, 18);

    const evalRes = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [lhr1, lhr2, lhr3],
      expectedUrl: "https://example.com/",
      thresholds: {
        performance: 0.9,
        lcpMs: 2000,
        cls: 0.05,
        tbtMs: 100,
        inpMs: 150,
        maxJsBytes: 150_000,
        maxFontBytes: 60_000,
        maxRequests: 25,
      },
      allowedHosts: ["*.example.com"],
    });
    assert.equal(evalRes.status, "pass");
    assert.equal(evalRes.medians.lcpMs, 1800);
    assert.equal(evalRes.medians.cls, 0.03);
    assert.equal(evalRes.violations.length, 0);
    assert.equal(evalRes.hostViolations.length, 0);
  });

  it("reports metric and allowed-host violations (including union across runs and http scheme)", () => {
    const run1 = makeLhr({
      performance: 0.82,
      lcpMs: 3100,
      networkUrls: ["https://example.com/", "https://cdn.example.com/a.js"],
    });
    const run2 = makeLhr({
      performance: 0.84,
      lcpMs: 2900,
      networkUrls: [
        "https://example.com/",
        "https://example.com:8443/other-port.js",
        "https://tracker.evil.test/pixel.js",
        "http://cdn.example.com/insecure.png",
        "chrome-extension://abcdef/script.js",
      ],
    });
    const evalRes = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [run1, run2],
      expectedUrl: "https://example.com/",
      thresholds: { performance: 0.9, lcpMs: 2500 },
      allowedHosts: ["*.example.com"],
      forbidHttp: true,
    });
    assert.equal(evalRes.status, "fail");
    assert.equal(evalRes.violations.length, 2);
    assert.deepEqual(
      evalRes.violations.map((v) => v.metric).sort(),
      ["lcpMs", "performance"],
    );
    assert.equal(evalRes.hostViolations.length, 4);
    assert.deepEqual(
      evalRes.hostViolations.map((v) => `${v.reason}:${v.host}`).sort(),
      [
        "disallowed-host:example.com",
        "disallowed-host:tracker.evil.test",
        "disallowed-scheme:abcdef",
        "insecure-scheme:cdn.example.com",
      ],
    );
  });

  it("fails closed on runtimeError, formFactor mismatch, HTTPS downgrade, cross-origin redirect, and missing metrics", () => {
    const rt = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [makeLhr({ runtimeError: { code: "NO_FCP", message: "No FCP" } })],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(rt.status, "error");
    assert.match(rt.error, /NO_FCP/);

    const ff = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [makeLhr({ formFactor: "desktop" })],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(ff.status, "error");
    assert.match(ff.error, /formFactor "desktop" does not match expected "mobile"/);

    const downgrade = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [makeLhr({ url: "https://example.com/", finalUrl: "http://example.com/" })],
      expectedUrl: "https://example.com/",
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(downgrade.status, "error");
    assert.match(downgrade.error, /HTTPS downgraded/);

    const xorigin = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [makeLhr({ url: "https://example.com/", finalUrl: "https://other.test/" })],
      expectedUrl: "https://example.com/",
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(xorigin.status, "error");
    assert.match(xorigin.error, /redirected across origins/);

    const wrongRoute = evaluateLhrRuns({
      route: { path: "/about", name: "about" },
      formFactor: "mobile",
      lhrs: [makeLhr({ url: "https://example.com/", formFactor: "mobile" })],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(wrongRoute.status, "error");
    assert.match(wrongRoute.error, /does not match expected route "\/about"/);

    // Root route with query/fragment still matches offline LHR for "/"
    const queryRoot = evaluateLhrRuns({
      route: { path: "/?tab=1", name: "home-tab" },
      formFactor: "mobile",
      lhrs: [makeLhr({ url: "https://example.com/", formFactor: "mobile" })],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(queryRoot.status, "pass");

    // Fail closed when LHR omits configSettings.formFactor or requestedUrl/finalUrl
    const noFormFactor = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [{ audits: { "largest-contentful-paint": { numericValue: 500, scoreDisplayMode: "numeric" } } }],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(noFormFactor.status, "error");
    assert.match(noFormFactor.error, /missing configSettings\.formFactor/);

    const noUrl = evaluateLhrRuns({
      route: { path: "/pricing", name: "pricing" },
      formFactor: "desktop",
      lhrs: [
        {
          configSettings: { formFactor: "desktop" },
          audits: { "largest-contentful-paint": { numericValue: 500, scoreDisplayMode: "numeric" } },
        },
      ],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(noUrl.status, "error");
    assert.match(noUrl.error, /missing requestedUrl\/finalUrl/);

    const missingLhr = makeLhr();
    delete missingLhr.audits["largest-contentful-paint"];
    const missing = evaluateLhrRuns({
      route: { path: "/", name: "home" },
      formFactor: "mobile",
      lhrs: [missingLhr],
      thresholds: { lcpMs: 2500 },
    });
    assert.equal(missing.status, "error");
    assert.match(missing.error, /Missing required metric.*lcpMs/);

    assert.throws(
      () =>
        checkLhrAllowedHosts(makeLhr({ includeNetworkAudit: false }), {
          allowedHosts: ["example.com"],
        }),
      /missing audits\["network-requests"\]/,
    );
  });

  it("supports --url (injected runner), --lhr-dir, symlink defense, atomic reports, and CLI exit codes", async () => {
    await withTempDirAsync("cookbook-speed-budget-test-", async (dir) => {
      const cfgPath = path.join(dir, "speed-budget.json");
      const cfg = {
        schemaVersion: 1,
        runs: 3,
        formFactors: ["mobile", "desktop"],
        routes: ["/", { path: "/about", name: "about" }],
        thresholds: {
          mobile: { performance: 0.9, lcpMs: 2500 },
          desktop: { performance: 0.95, lcpMs: 1500 },
        },
        allowedHosts: ["*.example.com"],
      };
      writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

      // 1. Live URL mode via injected runLighthouse (noexec /tmp safe)
      const calls = [];
      const urlReport = await runSpeedBudget({
        config: cfg,
        baseUrl: "https://example.com",
        runLighthouse: async ({ url, formFactor }) => {
          calls.push(`${formFactor}:${url}`);
          return makeLhr({
            url,
            formFactor,
            performance: formFactor === "desktop" ? 0.98 : 0.93,
            lcpMs: formFactor === "desktop" ? 1100 : 1900,
          });
        },
      });
      assert.equal(urlReport.exitCode, 0);
      assert.equal(calls.length, 12); // 2 routes * 2 formFactors * 3 runs

      // 2. --lhr-dir mode (filename matching + metadata fallback)
      const lhrDir = path.join(dir, "lhrs");
      mkdirSync(lhrDir);
      writeFileSync(path.join(lhrDir, "home.mobile.run1.json"), JSON.stringify(makeLhr({ formFactor: "mobile", lcpMs: 1800 })));
      writeFileSync(path.join(lhrDir, "home.desktop.json"), JSON.stringify(makeLhr({ formFactor: "desktop", performance: 0.97, lcpMs: 1100 })));
      writeFileSync(path.join(lhrDir, "about-mobile-1.json"), JSON.stringify(makeLhr({ url: "https://example.com/about", formFactor: "mobile", lcpMs: 1900 })));
      writeFileSync(path.join(lhrDir, "arbitrary-meta.json"), JSON.stringify(makeLhr({ url: "https://example.com/about", formFactor: "desktop", performance: 0.96, lcpMs: 1200 })));

      const outDir = path.join(dir, "reports");
      const outLines = [];
      const errLines = [];
      const rcPass = await speedMain(["--config", cfgPath, "--lhr-dir", lhrDir, "--out", outDir, "--json"], {
        stdout: (s) => outLines.push(s),
        stderr: (s) => errLines.push(s),
      });
      assert.equal(rcPass, 0);
      assert.equal(errLines.length, 0);
      const parsedOut = JSON.parse(outLines.join("\n"));
      assert.equal(parsedOut.status, "pass");
      assert.equal(parsedOut.summary.pass, 4);

      const reportJsonPath = path.join(outDir, "speed-budget-report.json");
      const reportMdPath = path.join(outDir, "speed-budget-summary.md");
      assert.equal(JSON.parse(readFileSync(reportJsonPath, "utf8")).status, "pass");
      assert.match(readFileSync(reportMdPath, "utf8"), /Speed Budget Report \(PASS\)/);
      if (process.platform !== "win32") {
        assert.equal(statSync(reportJsonPath).mode & 0o777, 0o600);
      }

      // 3. Symlink defenses: symlinked config, symlink inside lhr-dir, symlinked out dir
      const symCfg = path.join(dir, "sym-config.json");
      symlinkSync(cfgPath, symCfg);
      const symRc = await speedMain(["--config", symCfg, "--lhr-dir", lhrDir], {
        stdout: () => {},
        stderr: () => {},
      });
      assert.equal(symRc, 2);

      const symOut = path.join(dir, "sym-out");
      symlinkSync(outDir, symOut);
      assert.throws(() => writeSpeedReport(symOut, parsedOut), /symbolic link/);

      const badLhrDir = path.join(dir, "bad-lhrs");
      mkdirSync(badLhrDir);
      symlinkSync(path.join(lhrDir, "home.mobile.run1.json"), path.join(badLhrDir, "home.mobile.json"));
      const symDirRc = await speedMain(["--config", cfgPath, "--lhr-dir", badLhrDir], {
        stdout: () => {},
        stderr: () => {},
      });
      assert.equal(symDirRc, 2);

      // 4. Real CLI subprocess test (--lhr pass = 0, fail = 1, bad flag = 2)
      const passLhr = path.join(dir, "single-pass.json");
      const failLhr = path.join(dir, "single-fail.json");
      writeFileSync(passLhr, JSON.stringify(makeLhr({ formFactor: "mobile", lcpMs: 1500, performance: 0.95 })));
      writeFileSync(failLhr, JSON.stringify(makeLhr({ formFactor: "mobile", lcpMs: 3800, performance: 0.72 })));

      const subPass = spawnSync(
        process.execPath,
        [SPEED_SCRIPT, "--config", cfgPath, "--lhr", passLhr, "--route", "/", "--form-factor", "mobile"],
        { encoding: "utf8" },
      );
      assert.equal(subPass.status, 0, subPass.stderr);
      assert.match(subPass.stdout, /Speed budget check: PASS/);

      const subFail = spawnSync(
        process.execPath,
        [SPEED_SCRIPT, "--config", cfgPath, "--lhr", failLhr, "--route", "/", "--form-factor", "mobile"],
        { encoding: "utf8" },
      );
      assert.equal(subFail.status, 1, subFail.stderr);
      assert.match(subFail.stdout, /Speed budget check: FAIL/);

      const subErr = spawnSync(process.execPath, [SPEED_SCRIPT, "--unknown-flag"], { encoding: "utf8" });
      assert.equal(subErr.status, 2);
    });
  });
});

// =============================================================================
// build-budget.mjs tests
// =============================================================================

describe("build-budget.mjs config, glob, and linear-time parser tests", () => {
  it("validates build config strictly and rejects unknown keys, traversal, and empty configs", () => {
    const cfg = validateBuildConfig({
      forbidSourceMaps: true,
      ignorePaths: [".git", "cdn-cgi/**"],
      totals: { maxTotalBytes: 2_000_000, maxTotalGzipBytes: 600_000 },
      categories: { js: { maxFileGzipBytes: 80_000 } },
      fonts: { maxFiles: 4, allowedFormats: [".woff2"], requireFontDisplay: ["swap", "optional"], forbidExternalFonts: true },
      allowedHosts: ["example.com", "*.cdn.example.com"],
      rules: [{ name: "vendor", match: "assets/vendor-*.js", maxFileBytes: 120_000 }],
    });
    assert.deepEqual(cfg.fonts.allowedFormats, ["woff2"]);
    assert.deepEqual(cfg.allowedHosts.hosts, ["example.com", "*.cdn.example.com"]);
    assert.equal(cfg.allowedHosts.forbidHttp, true);

    assert.throws(() => validateBuildConfig({}), /must enable at least one/);
    assert.throws(() => validateBuildConfig({ totals: { maxTotalBytes: 100 }, unknown: true }), /unknown or disallowed/);
    assert.throws(() => validateBuildConfig({ ignorePaths: ["../escape"], forbidSourceMaps: true }), /\.\./);
    assert.throws(() => validateBuildConfig({ fonts: { allowedFormats: ["bmp"] } }), /unsupported format/);
    assert.throws(() => validateBuildConfig({ fonts: { requireFontDisplay: ["instant"] } }), /invalid value/);
    assert.throws(() => validateBuildConfig({ rules: [{ name: "empty", match: "*.js" }] }), /at least one budget limit/);
  });

  it("matches globs and host patterns accurately and parses HTML/CSS/text in linear time (ReDoS safe)", () => {
    assert.equal(matchGlob("assets/*.js", "assets/app.js"), true);
    assert.equal(matchGlob("assets/*.js", "assets/sub/app.js"), false);
    assert.equal(matchGlob("assets/**/*.js", "assets/app.js"), true);
    assert.equal(matchGlob("assets/**/*.js", "assets/a/b/app.js"), true);
    assert.equal(matchGlob("chunk-?.js", "chunk-1.js"), true);
    assert.equal(matchGlob("chunk-?.js", "chunk-12.js"), false);
    assert.equal(categorizeFile("fonts/inter.woff2"), "font");
    assert.equal(categorizeFile("assets/app.mjs"), "js");
    assert.equal(categorizeFile("assets/app.js.map"), "other");
    assert.equal(matchBuildAllowedHost("img.example.com", ["*.example.com"]), true);
    assert.equal(matchBuildAllowedHost("example.com", ["*.example.com"]), false);

    // Escaped quotes in CSS selectors and unescaped-newline bad-string-tokens must not blind scanning;
    // quoted '@import' inside CSS content strings must NOT trigger false positives (Graphify P2)
    const escCss = scanCssDocument(
      '.a\\"b { color: red; } .c\\\'d { content: \'@import "https://quoted-import.evil/x.css"\'; }\n.bad { content: "\n}\nbody { background: url("https://after-esc-quote.evil.test/x.png"); }',
    );
    assert.deepEqual(escCss.urls, ["https://after-esc-quote.evil.test/x.png"]);
    assert.deepEqual(escCss.imports, []);

    // Unquoted CSS <url-token> containing '/*' must not open a comment; hex escape + newline stays inside string;
    // bad-url remnants consume through ')'; CSS identifier escapes decode; image-set() bare strings extracted
    const cssUrlSlashStar = scanCssDocument(
      '.a { background: url(/*); background: url(https://example.com/a/*); background: url(x\n"); }\n.b { content: "\\41\n" }\n.hero { background-image: image-set("https://imgset.evil.test/1x.webp" 1x type("image/webp"), url("https://imgset2.evil.test/2x.webp") 2x); }\n@\\69 mport "https://esc-import.evil.test/a.css";\n@\\66 ont-face { font-family: X; \\73 rc: u\\72 l("https://esc-font.evil.test/f.woff2"); }\n.c { background: \\75 rl("https://esc-url.evil.test/bg.png"); }',
    );
    const cssUrls = new Set(cssUrlSlashStar.urls);
    for (const u of [
      "https://example.com/a/*",
      "https://imgset.evil.test/1x.webp",
      "https://imgset2.evil.test/2x.webp",
      "https://esc-import.evil.test/a.css",
      "https://esc-font.evil.test/f.woff2",
      "https://esc-url.evil.test/bg.png",
    ]) {
      assert.ok(cssUrls.has(u), `Expected CSS URL ${u}`);
    }
    assert.deepEqual(cssUrlSlashStar.imports, ["https://esc-import.evil.test/a.css"]);
    assert.equal(cssUrlSlashStar.fontFaces.length, 1);
    assert.deepEqual(cssUrlSlashStar.fontFaces[0].srcUrls, ["https://esc-font.evil.test/f.woff2"]);

    // HTML5 foreign content (<svg><title/>, <foreignObject>, breakout <div>), <iframe> raw skip + srcdoc with legacy &quot,
    // script double-escaped state, <meta http-equiv="refresh"> without url= / with whitespace, and quoted '///host' URLs
    const htmlEdge = scanHtmlDocument(
      '<title>a <b x="</title><svg><title/><circle r="5"/><foreignObject><script/>fetch("https://fo.evil.test/a.js")</script></foreignObject></svg><svg><div><script/>fetch("https://breakout.evil.test/b.js")</script><iframe srcdoc="<script src=&quot//srcdoc-nosemi.evil.test/x.js&quot></script>"><p title="</iframe><meta http-equiv="refresh" content="0; https://refresh-nourl.evil.test/"><meta http-equiv="refresh" content="0; url = https://refresh-space.evil.test/"><script><!--\nvar x = "<script></script>";\n// -->\nfetch("https://double-esc.evil.test/d.js");\n</script><p>x <1 y="</p><script src="https://after-title-nonalpha.evil.test/a.js"></script>"',
    );
    assert.deepEqual(
      htmlEdge.resourceUrls.map((r) => r.url).sort(),
      [
        "//srcdoc-nosemi.evil.test/x.js",
        "https://after-title-nonalpha.evil.test/a.js",
        "https://refresh-nourl.evil.test/",
        "https://refresh-space.evil.test/",
      ],
    );
    const htmlEdgeInlineUrls = new Set(
      htmlEdge.inlineScripts.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    for (const u of [
      "https://fo.evil.test/a.js",
      "https://breakout.evil.test/b.js",
      "https://double-esc.evil.test/d.js",
    ]) {
      assert.ok(htmlEdgeInlineUrls.has(u), `Expected inline script URL ${u}`);
    }

    // Foreign <svg> <style>/<script> Data/XML decoding + comments/CDATA, script <!--> abrupt escape, on* handlers, a[ping], and srcdoc font links
    const foreignHtml = scanHtmlDocument(
      '<svg><style>/* ok */body{background:url("https&#58;//svg-style-ent.evil.test/bg.png")}</style><script><!-- </script> --><![CDATA[fetch("https://svg-cdata.evil.test/c.js");]]>fetch("https&#58;//svg-script-ent.evil.test/s.js")</script></svg><script>var a = "<!--><script>";</script><img src="https&#58;//after-abrupt-script.evil.test/a.png" onload="fetch(\'https://onload.evil.test/o.js\')"><a href="/ok" ping="https://ping.evil.test/p">ok</a><iframe srcdoc=\'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Srcdoc">\'></iframe><script></script>',
    );
    const foreignStyleUrls = new Set(
      foreignHtml.inlineStyles.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    assert.ok(foreignStyleUrls.has("https://svg-style-ent.evil.test/bg.png"));
    assert.ok(
      foreignHtml.inlineScripts.some((s) => {
        const urls = new Set(extractExplicitUrlsFromText(s).map((r) => r.url));
        return urls.has("https://svg-cdata.evil.test/c.js") && urls.has("https://svg-script-ent.evil.test/s.js");
      }),
    );
    const foreignScriptUrls = new Set(
      foreignHtml.inlineScripts.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    assert.ok(foreignScriptUrls.has("https://onload.evil.test/o.js"));
    assert.ok(foreignHtml.resourceUrls.some((r) => r.url === "https://after-abrupt-script.evil.test/a.png"));
    assert.ok(foreignHtml.resourceUrls.some((r) => r.url === "https://ping.evil.test/p"));
    assert.ok(new Set(foreignHtml.stylesheetLinkRefs).has("https://fonts.googleapis.com/css2?family=Srcdoc"));

    // Foreign <svg> literal '<' in JS, breakout tag/parent </svg> inside <style>, Data-state &quot prefix, and foreign <![CDATA[...]]>
    const foreignMore = scanHtmlDocument(
      '<svg><![CDATA[a > <script>]]><image href="https://after-cdata.evil.test/i.png"/><script>if (1 < 2) fetch("https://after-lt.evil.test/x.js");</script><style>@import &quothttps://data-quot.evil.test/a.css&quot;<img src="https://breakout-in-style.evil.test/b.png"></style></svg><svg><style></svg><img src="https://after-close-svg.evil.test/c.png">',
    );
    assert.ok(foreignMore.resourceUrls.some((r) => r.url === "https://after-cdata.evil.test/i.png"));
    assert.ok(foreignMore.resourceUrls.some((r) => r.url === "https://breakout-in-style.evil.test/b.png"));
    assert.ok(foreignMore.resourceUrls.some((r) => r.url === "https://after-close-svg.evil.test/c.png"));
    const foreignMoreScriptUrls = new Set(
      foreignMore.inlineScripts.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    assert.ok(foreignMoreScriptUrls.has("https://after-lt.evil.test/x.js"));
    assert.ok(
      foreignMore.inlineStyles.some((s) =>
        scanCssDocument(s).imports.includes("https://data-quot.evil.test/a.css"),
      ),
    );

    // End-tag quoted '>' skipping, nested elements inside foreign <style>, <font color> & </p>/</br> breakouts, and namespace-specific MathML/SVG integration points
    const htmlBreakouts = scanHtmlDocument(
      '</div a="><!--"><script src="https://endtag-comment.evil.test/a.js"></script>' +
        '<style>body{}</style a="><!--"><script src="https://style-endtag.evil.test/b.js"></script>' +
        '<svg><style><script href="https://svg-style-href.evil.test/c.js"></script><script>fetch("https://svg-style-script.evil.test/d.js")</script><foreignObject><iframe src="https://svg-style-fo.evil.test/e.html"></iframe></foreignObject></style></svg>' +
        '<svg><font color="red"><script/>fetch("https://font-breakout.evil.test/f.js")</script></svg>' +
        '<svg></p><script/>fetch("https://p-breakout.evil.test/g.js")</script>' +
        '<svg></br><script/>fetch("https://br-breakout.evil.test/h.js")</script>' +
        '<math><annotation-xml><title/><div><script src="https://math-ann.evil.test/i.js"></script></div></annotation-xml></math>' +
        '<svg><mi><title/><div><script src="https://svg-mi.evil.test/j.js"></script></div></mi></svg>',
    );
    for (const u of [
      "https://endtag-comment.evil.test/a.js",
      "https://style-endtag.evil.test/b.js",
      "https://svg-style-href.evil.test/c.js",
      "https://svg-style-fo.evil.test/e.html",
      "https://math-ann.evil.test/i.js",
      "https://svg-mi.evil.test/j.js",
    ]) {
      assert.ok(htmlBreakouts.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }
    for (const s of [
      "https://svg-style-script.evil.test/d.js",
      "https://font-breakout.evil.test/f.js",
      "https://p-breakout.evil.test/g.js",
      "https://br-breakout.evil.test/h.js",
    ]) {
      assert.ok(htmlBreakouts.inlineScripts.some((body) => body.includes(s)), `Expected inline script ${s}`);
    }

    // Unicode U+0130 ('İ') index preservation, end-tag stray quotes, HTML5 tag-name delimiters, and meta refresh unit suffixes
    const unicodeHtml = scanHtmlDocument(
      '<p>İstanbul</p><style>body{color:red}</style></div \'><script.x><x.y=\'><svg></svg.x><title/><div><meta http-equiv="refresh" content="0s;url=https://refresh-sec.evil.test/"><meta http-equiv="refresh" content="0.5sec,https://refresh-comma.evil.test/"><script src="https://after-unicode.evil.test/u.js"></script></div></svg>',
    );
    for (const u of [
      "https://refresh-sec.evil.test/",
      "https://refresh-comma.evil.test/",
      "https://after-unicode.evil.test/u.js",
    ]) {
      assert.ok(unicodeHtml.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }

    // HTML5 leading '=' attribute names, ASCII-only whitespace in tags/attributes, and non-nested srcset parens
    const html5AttrHtml = scanHtmlDocument(
      '</div =\'><script src="https://lead-eq-end.evil.test/a.js"></script>' +
        '<div =="><!--"><script src="https://lead-eq-start.evil.test/b.js"></script>' +
        '<div a=\u00A0\'><script src="https://nbsp-val.evil.test/c.js"></script>' +
        '</div a=\u000B\'><script src="https://vt-end.evil.test/d.js"></script>' +
        '<div a=x\u00A0b=\'><script src="https://nbsp-unquoted.evil.test/e.js"></script>' +
        '<img srcset="https://example.com/ok.png ((1x), https://srcset-parens.evil.test/f.png 2x">' +
        '<img srcset="https://example.com/ok.png\u00A0(1x, https://srcset-nbsp.evil.test/g.png 2x">',
    );
    for (const u of [
      "https://lead-eq-end.evil.test/a.js",
      "https://lead-eq-start.evil.test/b.js",
      "https://nbsp-val.evil.test/c.js",
      "https://vt-end.evil.test/d.js",
      "https://nbsp-unquoted.evil.test/e.js",
      "https://srcset-parens.evil.test/f.png",
      "https://srcset-nbsp.evil.test/g.png",
    ]) {
      assert.ok(html5AttrHtml.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }

    // HTML5 <noscript> RAWTEXT + scripting-disabled beacon scan, integration-point end-tag barrier, and background attribute
    const noscriptAndBarrierHtml = scanHtmlDocument(
      '<noscript><a title="</noscript><script src="https://after-noscript.evil.test/a.js"></script>">' +
        '<noscript><img src="https://noscript-beacon.evil.test/p.gif"></noscript>' +
        '<svg><foreignObject><div></svg></div></foreignObject><title/><script src="https://after-fo-barrier.evil.test/b.js"></script></svg>' +
        '<body background="https://body-bg.evil.test/bg.png"><table background="https://table-bg.evil.test/t.png"><td background="https://td-bg.evil.test/c.png"></td></table></body>',
    );
    for (const u of [
      "https://after-noscript.evil.test/a.js",
      "https://noscript-beacon.evil.test/p.gif",
      "https://after-fo-barrier.evil.test/b.js",
      "https://body-bg.evil.test/bg.png",
      "https://table-bg.evil.test/t.png",
      "https://td-bg.evil.test/c.png",
    ]) {
      assert.ok(noscriptAndBarrierHtml.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }

    // Integration-point open-HTML-child barrier blocks </foreignObject>, and nested <svg>/<math> preserves namespace
    const foreignNsHtml = scanHtmlDocument(
      '<svg><foreignObject><div></foreignObject><script/>fetch("https://fo-div-script.evil.test/a.js")</script></svg>' +
        '<svg><foreignObject><div></foreignObject><title/><!--</title><script src="https://fo-div-title.evil.test/b.js"></script></svg>' +
        '<svg><math><foreignObject><script/>fetch("https://svg-math-fo.evil.test/c.js")</script></foreignObject></math></svg>' +
        '<math><svg><mi><title/><!--</title><script src="https://math-svg-mi.evil.test/d.js"></script></mi></svg></math>' +
        '<math><annotation-xml encoding="application/svg+xml"><svg><foreignObject><script/>fetch("https://math-ann-svg.evil.test/e.js")</script></foreignObject></svg></annotation-xml></math>',
    );
    for (const u of [
      "https://fo-div-title.evil.test/b.js",
      "https://math-svg-mi.evil.test/d.js",
    ]) {
      assert.ok(foreignNsHtml.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }
    for (const s of [
      "https://fo-div-script.evil.test/a.js",
      "https://svg-math-fo.evil.test/c.js",
      "https://math-ann-svg.evil.test/e.js",
    ]) {
      assert.ok(foreignNsHtml.inlineScripts.some((body) => body.includes(s)), `Expected inline script ${s}`);
    }

    // MathML text integration <mglyph>/<malignmark>, non-pushing HTML tags, orphan table tags, and implicit-closing/scope rules
    const mathAndImplicitHtml = scanHtmlDocument(
      '<math><mi><mglyph><title/><div><script src="https://mglyph-foreign.evil.test/a.js"></script></div></title></mglyph></mi></math>' +
        '<svg><foreignObject><p><div></div></foreignObject><title/><div><script src="https://p-div-close.evil.test/b.js"></script></div></title></svg>' +
        '<svg><foreignObject><image><body><frameset><td></foreignObject><title/><div><script src="https://nonpush-tags.evil.test/c.js"></script></div></title></svg>' +
        '<svg><foreignObject><h1><h2></h2></foreignObject><title/><div><script src="https://heading-close.evil.test/d.js"></script></div></title></svg>' +
        '<svg><foreignObject><p><svg></p></foreignObject><title/><img src="https://p-breakout-reprocess.evil.test/e.png"></svg>' +
        '<svg><foreignObject><p><button></p></button></foreignObject><script/>fetch("https://button-scope.evil.test/f.js")</script></svg>' +
        '<svg><foreignObject><table><tr><td>cell</table></foreignObject><title/><img src="https://table-close.evil.test/g.png"></svg>' +
        '<svg><foreignObject><table><tr><td>a<td>b</td></tr></table></foreignObject><title/><img src="https://table-td-implicit.evil.test/h.png"></svg>' +
        '<svg><foreignObject><template><table><tr><td>cell</template></foreignObject><title/><img src="https://template-close.evil.test/i.png"></svg>',
    );
    for (const u of [
      "https://mglyph-foreign.evil.test/a.js",
      "https://p-div-close.evil.test/b.js",
      "https://nonpush-tags.evil.test/c.js",
      "https://heading-close.evil.test/d.js",
      "https://p-breakout-reprocess.evil.test/e.png",
      "https://table-close.evil.test/g.png",
      "https://table-td-implicit.evil.test/h.png",
      "https://template-close.evil.test/i.png",
    ]) {
      assert.ok(mathAndImplicitHtml.resourceUrls.some((r) => r.url === u), `Expected resource URL ${u}`);
    }
    const mathInlineUrls = new Set(
      mathAndImplicitHtml.inlineScripts.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    assert.ok(mathInlineUrls.has("https://button-scope.evil.test/f.js"));

    // XML mode for standalone .svg: <?xml-stylesheet?>, no HTML5 breakouts, namespace-prefixed tags and *:href
    const xmlSvg = scanHtmlDocument(
      '<?xml version="1.0"?><?xml-stylesheet type="text/css" href="https://fonts.googleapis.com/css2?family=SvgPi"?>' +
        '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" xmlns:xl="http://www.w3.org/1999/xlink">' +
        '<p>no xml breakout</p>' +
        '<svg:style><![CDATA[@import url("https://svg-cdata-css.evil.test/a.css");]]></svg:style>' +
        '<svg:script><![CDATA[fetch("https://svg-cdata-js.evil.test/b.js");]]></svg:script>' +
        '<svg:image xl:href="https://svg-ns-img.evil.test/c.png"/>' +
        '<svg:pattern xl:href="https://svg-ns-pat.evil.test/d.svg#p"/>' +
        '<svg:a xl:href="https://svg-ns-anchor.example/link"/>' +
        '</svg:svg>',
      0,
      { xmlMode: true },
    );
    assert.ok(new Set(xmlSvg.stylesheetLinkRefs).has("https://fonts.googleapis.com/css2?family=SvgPi"));
    for (const u of [
      "https://fonts.googleapis.com/css2?family=SvgPi",
      "https://svg-ns-img.evil.test/c.png",
      "https://svg-ns-pat.evil.test/d.svg#p",
    ]) {
      assert.ok(xmlSvg.resourceUrls.some((r) => r.url === u), `Expected XML SVG resource URL ${u}`);
    }
    assert.ok(xmlSvg.anchorUrls.some((r) => r.url === "https://svg-ns-anchor.example/link"));
    const xmlStyleUrls = new Set(
      xmlSvg.inlineStyles.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    const xmlScriptUrls = new Set(
      xmlSvg.inlineScripts.flatMap((s) => extractExplicitUrlsFromText(s).map((r) => r.url)),
    );
    assert.ok(xmlStyleUrls.has("https://svg-cdata-css.evil.test/a.css"));
    assert.ok(xmlScriptUrls.has("https://svg-cdata-js.evil.test/b.js"));
    const unicodeTextUrls = extractExplicitUrlsFromText('const city = "İstanbul"; fetch("https://unicode-js.evil.test/b.js");');
    assert.deepEqual(unicodeTextUrls, [{ url: "https://unicode-js.evil.test/b.js", isNamespaceContext: false }]);
    const ipv6Text = extractExplicitUrlsFromText('// comment\nfetch("https://[2001:db8::2]/exfil"); fetch("//proto-js.evil.test/p.js"); fetch("///triple-slash.evil.test/t.js");');
    assert.deepEqual(ipv6Text, [
      { url: "https://[2001:db8::2]/exfil", isNamespaceContext: false },
      { url: "//proto-js.evil.test/p.js", isNamespaceContext: false },
      { url: "///triple-slash.evil.test/t.js", isNamespaceContext: false },
    ]);

    const doctypeUrls = extractExplicitUrlsFromText('<!DOCTYPE svg><svg onload="fetch(\'https://www.google.com/track\')">');
    assert.equal(doctypeUrls.length, 1);
    assert.equal(doctypeUrls[0].isNamespaceContext, false);

    // Adversarial ReDoS & O(N^2) inputs (200k+ chars each) must finish rapidly in strictly O(N) time
    const t0 = Date.now();
    const evilHtml = "<div " + "a=".repeat(50_000) + "<script>" + "x".repeat(50_000);
    const evilComments = "<!--[-->".repeat(20_000);
    const evilEscapedScript = "<script><!--" + "<x".repeat(40_000) + "</script>";
    const evilCss = "/* " + "a".repeat(100_000) + " @font-face { src: url('a.woff2'); }";
    const evilText = "http:".repeat(40_000);
    const evilProtoText = '"//a"'.repeat(40_000);
    scanHtmlDocument(evilHtml);
    scanHtmlDocument(evilComments);
    scanHtmlDocument(evilEscapedScript);
    const cssRes = scanCssDocument(evilCss);
    extractExplicitUrlsFromText(evilText);
    extractExplicitUrlsFromText(evilProtoText);
    const elapsed = Date.now() - t0;
    assert.equal(cssRes.fontFaces.length, 0); // inside unclosed comment
    assert.ok(elapsed < 1000, `Expected linear-time parsers to finish <1000ms, took ${elapsed}ms`);
  });
});

describe("build-budget.mjs end-to-end bundle, initial payload, font, source-map, and host checks", () => {
  it("passes a clean static build with gzip/brotli, initial payload, fonts, and allowed hosts", () => {
    withTempDir("cookbook-build-pass-", (dir) => {
      const dist = path.join(dir, "dist");
      mkdirSync(path.join(dist, "assets"), { recursive: true });
      mkdirSync(path.join(dist, "fonts"), { recursive: true });

      writeFileSync(
        path.join(dist, "index.html"),
        `<!doctype html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <link rel="preload" as="font" href="/fonts/body.woff2" crossorigin>
  <link rel="stylesheet" href="/assets/main.css">
  <link rel="canonical" href="https://canonical-other.example/home">
  <script type="module" src="/assets/app.js"></script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite"}</script>
</head>
<body>
  <img src="https://cdn.example.com/hero.webp" srcset="https://cdn.example.com/hero-2x.webp 2x">
  <a href="https://external-partner.test/page">Partner</a>
</body>
</html>`,
      );
      writeFileSync(
        path.join(dist, "assets", "main.css"),
        `/* comment with url(https://ignored-comment.evil/x.png) */
@font-face {
  font-family: "Body";
  font-display: swap;
  src: url("../fonts/body.woff2") format("woff2");
}
body { background: url("https://cdn.example.com/bg.webp"); content: "not url(https://quoted.evil/x)"; }`,
      );
      writeFileSync(
        path.join(dist, "assets", "app.js"),
        `export const api = "https://api.example.com/v1/items";\nconsole.log(api);\n`,
      );
      writeFileSync(
        path.join(dist, "assets", "logo.svg"),
        `<!-- Created with https://inkscape.org/ --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><a xlink:href="https://external-partner.test/svg"><circle cx="5" cy="5" r="4"/></a></svg>`,
      );
      writeFileSync(path.join(dist, "fonts", "body.woff2"), Buffer.alloc(4096, 0x61));

      const report = runBuildBudget({
        dirPath: dist,
        config: {
          forbidSourceMaps: true,
          totals: { maxTotalBytes: 50_000, maxTotalGzipBytes: 20_000, maxTotalBrotliBytes: 20_000, maxFiles: 10 },
          categories: {
            js: { maxTotalBytes: 10_000, maxFileGzipBytes: 5_000 },
            css: { maxTotalBytes: 10_000, maxTotalBrotliBytes: 5_000 },
          },
          initialPayload: {
            maxJsBytes: 5_000,
            maxJsGzipBytes: 2_000,
            maxCssBytes: 5_000,
            maxFontBytes: 8_000,
            maxTotalBytes: 20_000,
            maxTotalGzipBytes: 10_000,
            maxScripts: 2,
            maxStylesheets: 2,
          },
          fonts: {
            maxFiles: 2,
            maxTotalBytes: 10_000,
            maxFileBytes: 8_000,
            allowedFormats: ["woff2"],
            requireFontDisplay: ["swap", "optional"],
            forbidExternalFonts: true,
            forbidUnreferenced: true,
          },
          allowedHosts: {
            hosts: ["example.com", "*.example.com"],
            forbidHttp: true,
            allowProtocolRelative: false,
            checkAnchorLinks: false,
            scanScripts: true,
          },
          rules: [{ name: "assets-js", match: "assets/*.js", maxTotalBytes: 5_000, maxFiles: 2 }],
        },
      });

      assert.equal(report.exitCode, 0, JSON.stringify(report.violations, null, 2));
      assert.equal(report.status, "pass");
      assert.equal(report.summary.files, 5);
      assert.equal(report.initialPayloads.length, 1);
      assert.equal(report.initialPayloads[0].scripts, 1);
      assert.equal(report.initialPayloads[0].stylesheets, 1);
      assert.equal(report.initialPayloads[0].preloadFonts, 1);
      assert.equal(report.initialPayloads[0].fontBytes, 4096);
    });
  });

  it("catches size, initial payload, font hygiene, source-map, and allowed-host violations", () => {
    withTempDir("cookbook-build-fail-", (dir) => {
      const dist = path.join(dir, "dist");
      mkdirSync(path.join(dist, "assets"), { recursive: true });
      mkdirSync(path.join(dist, "fonts"), { recursive: true });

      writeFileSync(
        path.join(dist, "index.html"),
        `<!doctype html>
<html>
<head>
  <base href="https://base-host.evil.test/">
  <link rel="stylesheet" href="ht&#x09;tps://fonts.googleapis.com/css2?family=Inter">
  <link rel="stylesheet" href="https://fonts&percnt;2egoogleapis.com/css2?family=Encoded">
  <link rel="preload" as="image" imagesrcset="https://link-imagesrcset.evil.test/hero.webp 1x">
  <link rel="preload" as="font" href="&#1;https:\\\\preload-font.test/p.woff2">
  <link rel="stylesheet" href="/assets/main.css">
  <script src="/assets/vendor-heavy.js"></script>
  <style>@font-face { font-family: "InlineNoDisplay"; src: url("\u0001https:\\\\\\\\remote-font.test/f.woff2"); }</style>
  <script/>fetch("https://self-close-script.evil.test/exfil");</script>
  <style/>@font-face { font-family: "SelfCloseStyle"; font-display: swap; src: url("https://self-close-style.evil.test/f.woff2"); }</style>
  <script>const s = "</scriptx>"; fetch("https://after-fake-end-script.evil.test/");</script>
  <style>/* </stylex> */ @font-face { font-family: "AfterFakeStyle"; font-display: swap; src: url("https://after-fake-end-style.evil.test/f.woff2"); }</style>
  <!--><script src="https://after-abrupt-comment.evil.test/a.js"></script>
  <!---><script src="https://after-abrupt3.evil.test/b.js"></script>
  <!-- comment --!><script src="https://after-bang-comment.evil.test/c.js"></script>
  <script src="https://&lsqb;2001:db8::1&rsqb;/ipv6.js"></script>
</head>
<body>
  <img src="http://cdn.example.com/insecure.jpg">
  <img src="https&#58;//entity-dec.evil.test/p.png">
  <img src="https&#000000058;//zero-dec.evil.test/a.png">
  <img src="https&#x000003a;//zero-hex.evil.test/b.png">
  <img src="&#1;https://c0-ctrl.evil.test/c.png">
  <img src="https:\\\\bslash.evil.test/d.png">
  <img src="/\\proto-bslash.evil.test/e.png">
  <img src="http:slashless.evil.test/g.png">
  <input type="image" src="https://input-src.evil.test/b.png" formaction="https://input-action.evil.test/go">
  <button formaction="https://btn-action.evil.test/go">Go</button>
  <svg><image href="https://svg-image.evil.test/i.png"/><use xlink:href="https://svg-use.evil.test/u.svg"/></svg>
  <img srcset="data: 1x, https://srcset-after-data.evil.test/f.png 2x">
  <script src="ht&#x09;tps&colon;//entity-named.evil.test/s.js"></script>
  <iframe src="//proto-rel.example.com/embed"></iframe>
  <a href="https://anchor-disallowed.test/">Link</a>
  <a href="vbscript:msgbox(1)">Ignored non-network</a>
</body>
</html>`,
      );
      writeFileSync(
        path.join(dist, "assets", "main.css"),
        `@import "https://evil-css.test/theme.css";
@import "http:use.typekit.net/abc.css";
.a\\"b { color: red; }
.escaped { background: url("https\\3a //css-escape.evil.test/bg.png"); }
@font-face { font-family: "Blocky"; font-display: block; src: url("/fonts/used.woff2"); }`,
      );
      // Incompressible random hex bytes so gzip/brotli exceed small limits reliably
      const heavyJs = randomBytes(2048).toString("hex");
      writeFileSync(
        path.join(dist, "assets", "vendor-heavy.js"),
        `const tracker = "https://analytics.evil.test/collect";\n// ${heavyJs}\n`,
      );
      writeFileSync(path.join(dist, "assets", "vendor-heavy.js.map"), `{"version":3}`);
      writeFileSync(
        path.join(dist, "assets", "icon.svg"),
        `<?xml-stylesheet type="text/css" href="https://fonts.googleapis.com/css2?family=SvgExternalFont"?><svg xmlns="http://www.w3.org/2000/svg"><image href="https&#58;//svg-entity.evil.test/p.png"/><rect fill="url(https://svg-fill.evil.test/g.svg#p)"/><pattern xlink:href="https://svg-pattern.evil.test/p.svg#x"/></svg>`,
      );
      writeFileSync(path.join(dist, "fonts", "used.woff2"), Buffer.alloc(1024, 0x41));
      writeFileSync(path.join(dist, "fonts", "legacy.ttf"), Buffer.alloc(5000, 0x42));

      const report = runBuildBudget({
        dirPath: dist,
        config: {
          forbidSourceMaps: true,
          categories: { js: { maxFileBytes: 2048, maxTotalGzipBytes: 512 } },
          initialPayload: { maxJsBytes: 2048 },
          fonts: {
            maxFiles: 1,
            maxFileBytes: 2048,
            allowedFormats: ["woff2"],
            requireFontDisplay: ["swap"],
            forbidExternalFonts: true,
            forbidUnreferenced: true,
          },
          allowedHosts: {
            hosts: ["example.com", "*.example.com"],
            forbidHttp: true,
            allowProtocolRelative: false,
            checkAnchorLinks: true,
            scanScripts: true,
          },
          rules: [{ name: "vendor", match: "assets/vendor-*.js", maxFileBytes: 2048 }],
        },
      });

      assert.equal(report.exitCode, 1);
      assert.equal(report.status, "fail");
      const v = report.violations;

      assert.ok(v.some((x) => x.kind === "source-map" && x.file === "assets/vendor-heavy.js.map"));
      assert.ok(v.some((x) => x.scope === "category:js" && x.metric === "maxFileBytes"));
      assert.ok(v.some((x) => x.scope === "category:js" && x.metric === "maxTotalGzipBytes"));
      assert.ok(v.some((x) => x.scope === "initialPayload:index.html" && x.metric === "maxJsBytes"));
      assert.ok(v.some((x) => x.scope === "rule:vendor" && x.metric === "maxFileBytes"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "maxFiles"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "maxFileBytes" && x.file === "fonts/legacy.ttf"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "allowedFormats" && x.file === "fonts/legacy.ttf"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "forbidUnreferenced" && x.file === "fonts/legacy.ttf"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "requireFontDisplay" && x.fontFamily === "Blocky"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "requireFontDisplay" && x.fontFamily === "InlineNoDisplay"));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "forbidExternalFonts" && /fonts\.googleapis\.com/.test(x.url)));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "forbidExternalFonts" && /use\.typekit\.net/.test(x.url)));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "forbidExternalFonts" && /preload-font\.test/.test(x.url)));
      assert.ok(v.some((x) => x.kind === "font" && x.metric === "forbidExternalFonts" && /remote-font\.test/.test(x.url)));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "insecure-scheme" && x.host === "cdn.example.com"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "protocol-relative-url" && x.host === "proto-rel.example.com"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "analytics.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "evil-css.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "entity-dec.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "zero-dec.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "zero-hex.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "c0-ctrl.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "bslash.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "slashless.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "base-host.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "input-src.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "input-action.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "btn-action.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "svg-image.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "svg-entity.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "svg-fill.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "svg-pattern.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "svg-use.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "after-fake-end-script.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "after-fake-end-style.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "after-abrupt-comment.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "after-abrupt3.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "after-bang-comment.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "link-imagesrcset.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "2001:db8::1"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "protocol-relative-url" && x.host === "proto-bslash.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "srcset-after-data.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "self-close-script.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "self-close-style.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "entity-named.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "css-escape.evil.test"));
      assert.ok(v.some((x) => x.kind === "allowed-host" && x.reason === "disallowed-host" && x.host === "anchor-disallowed.test"));

      // Verify CSS @import and standalone SVG <?xml-stylesheet?> external font providers are caught even without allowedHosts configured
      const fontOnly = runBuildBudget({
        dirPath: dist,
        config: { fonts: { forbidExternalFonts: true } },
      });
      assert.equal(fontOnly.exitCode, 1);
      assert.ok(fontOnly.violations.some((x) => x.metric === "forbidExternalFonts" && /use\.typekit\.net/.test(x.url)));
      assert.ok(fontOnly.violations.some((x) => x.metric === "forbidExternalFonts" && x.file === "assets/icon.svg" && /fonts\.googleapis\.com/.test(x.url)));

      // Verify allowedHosts.extensions is respected even when fonts / initialPayload read HTML, CSS, and SVG
      const jsOnlyHosts = runBuildBudget({
        dirPath: dist,
        config: {
          initialPayload: { maxJsBytes: 50_000 },
          fonts: { requireFontDisplay: ["swap", "block"] },
          allowedHosts: {
            hosts: ["example.com", "*.example.com"],
            extensions: [".js"],
          },
        },
      });
      const hostViolations = jsOnlyHosts.violations.filter((x) => x.kind === "allowed-host");
      assert.ok(hostViolations.length > 0);
      assert.ok(hostViolations.every((x) => x.file.endsWith(".js")), JSON.stringify(hostViolations));

      // Verify Markdown summary formats fonts.maxFiles as a plain count (not bytes)
      const md = renderBuildSummary(report);
      assert.match(md, /\[fonts \/ maxFiles\]\*\* 2 > 1/);
      assert.doesNotMatch(md, /\[fonts \/ maxFiles\]\*\* 2 B/);
    });
  });

  it("enforces empty-dir, symlink, atomic report, and real CLI subprocess exit codes", () => {
    withTempDir("cookbook-build-sec-", (dir) => {
      const emptyDir = path.join(dir, "empty");
      mkdirSync(emptyDir);
      assert.throws(() => runBuildBudget({ dirPath: emptyDir, config: { forbidSourceMaps: true } }), /0 files/);
      const allowEmpty = runBuildBudget({
        dirPath: emptyDir,
        config: { allowEmptyDir: true, forbidSourceMaps: true },
      });
      assert.equal(allowEmpty.exitCode, 0);

      // Symlink inside build dir must fail closed
      const dist = path.join(dir, "dist");
      mkdirSync(dist);
      const outside = path.join(dir, "secret.txt");
      writeFileSync(outside, "secret");
      writeFileSync(path.join(dist, "index.html"), "<html><body>ok</body></html>");
      symlinkSync(outside, path.join(dist, "leak.txt"));
      assert.throws(() => runBuildBudget({ dirPath: dist, config: { forbidSourceMaps: true } }), /symbolic link/);

      // Remove symlink, verify real CLI + atomic report output + symlinked outDir rejection
      rmSync(path.join(dist, "leak.txt"));
      const cfgPath = path.join(dir, "build-budget.json");
      writeFileSync(cfgPath, JSON.stringify({ forbidSourceMaps: true, totals: { maxTotalBytes: 1000 } }));
      const outDir = path.join(dir, "out");

      const subPass = spawnSync(
        process.execPath,
        [BUILD_SCRIPT, "--config", cfgPath, "--dir", dist, "--out", outDir, "--gzip", "--brotli", "--json"],
        { encoding: "utf8" },
      );
      assert.equal(subPass.status, 0, subPass.stderr);
      const parsed = JSON.parse(subPass.stdout);
      assert.equal(parsed.status, "pass");
      assert.equal(typeof parsed.summary.gzipBytes, "number");
      assert.equal(typeof parsed.summary.brotliBytes, "number");
      assert.match(readFileSync(path.join(outDir, "build-budget-summary.md"), "utf8"), /Build Budget Report \(PASS\)/);

      const symOut = path.join(dir, "sym-out");
      symlinkSync(outDir, symOut);
      assert.throws(() => writeBuildReport(symOut, parsed), /symbolic link/);

      // Trigger failure via source map
      writeFileSync(path.join(dist, "app.js.map"), "{}");
      const subFail = spawnSync(
        process.execPath,
        [BUILD_SCRIPT, "--config", cfgPath, "--dir", dist],
        { encoding: "utf8" },
      );
      assert.equal(subFail.status, 1, subFail.stderr);
      assert.match(subFail.stdout, /Build budget check: FAIL/);

      // Symlinked --dir fails with exit 2
      const symDist = path.join(dir, "sym-dist");
      symlinkSync(dist, symDist);
      const rcSym = buildMain(["--config", cfgPath, "--dir", symDist], { stdout: () => {}, stderr: () => {} });
      assert.equal(rcSym, 2);
    });
  });

  it("rejects mid-segment **/ without slashes and skips compressing unreferenced media for initialPayload gzip/brotli", () => {
    assert.equal(matchGlob("dist**/app.js", "distapp.js"), false);
    assert.equal(matchGlob("a**/b.js", "ab.js"), false);
    assert.equal(matchGlob("a**/b.js", "a/b.js"), true);
    assert.equal(matchGlob("**/app.js", "app.js"), true);
    assert.equal(matchGlob("src/**/app.js", "src/app.js"), true);

    withTempDir("build-lazy-", (dir) => {
      const dist = path.join(dir, "dist");
      mkdirSync(dist, { recursive: true });
      writeFileSync(path.join(dist, "index.html"), '<!doctype html><script src="/app.js"></script>');
      writeFileSync(path.join(dist, "app.js"), "console.log('hello');");
      // Unreferenced binary asset should NOT be gzip/brotli-compressed when only initialPayload gzip/brotli is configured.
      writeFileSync(path.join(dist, "hero.png"), Buffer.alloc(65536, 7));

      const res = runBuildBudget({
        dirPath: dist,
        config: {
          initialPayload: {
            maxJsGzipBytes: 1000,
            maxTotalGzipBytes: 2000,
            maxTotalBrotliBytes: 2000,
          },
        },
      });
      assert.equal(res.status, "pass");
      assert.equal(typeof res.initialPayloads[0].jsGzipBytes, "number");
      assert.equal(typeof res.initialPayloads[0].totalGzipBytes, "number");
      assert.equal(typeof res.initialPayloads[0].totalBrotliBytes, "number");
      assert.equal(res.categories.image.gzipBytes, null, "unreferenced media asset must not be gzip-compressed");
      assert.equal(res.categories.image.brotliBytes, null, "unreferenced media asset must not be brotli-compressed");
    });
  });
});
