// Unit and adversarial tests for plugins/cookbook/skills/cookbook/scripts/approved-copy-check.mjs.
// Synthetic public-safe copy only; zero network calls and zero executable /tmp shims (noexec /tmp safe).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_NUMBERED_ITEMS,
  buildPageTexts,
  buildReport,
  createMatcher,
  decodeEntities,
  evaluatePage,
  expandDynamicStrings,
  extractTexts,
  fetchHtml,
  findMissing,
  findUnexpected,
  joinUrl,
  loadConfig,
  main,
  normalize,
  parseCliArgs,
  parseCopyMarkdown,
  parseHtml,
  readBoundedRegularFile,
  readLocalRouteHtml,
  redirectedElsewhere,
  renderMarkdown,
  resolveRouteConfig,
  runCheck,
  showsWhole,
} from "../plugins/cookbook/skills/cookbook/scripts/approved-copy-check.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, "..", "plugins", "cookbook", "skills", "cookbook", "scripts", "approved-copy-check.mjs");

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "approved-copy-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
}

function makeFakeResponse({ body, status = 200, url = "https://example.test/", contentType = "text/html; charset=utf-8", stream = false, rawBytes = null, onCancel = null }) {
  const headers = new Headers({ "content-type": contentType });
  const bytes = rawBytes ? Buffer.from(rawBytes) : Buffer.from(body ?? "", "utf8");
  if (stream) {
    const readable = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, Math.floor(bytes.length / 2)));
        controller.enqueue(bytes.subarray(Math.floor(bytes.length / 2)));
        controller.close();
      },
      cancel() {
        if (onCancel) onCancel();
      },
    });
    return { status, url, headers, body: readable, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  }
  return {
    status,
    url,
    headers,
    body: null,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => bytes.toString("utf8"),
  };
}

test("decodeEntities handles Latin-1, typographic, numeric, invalid, and single-pass entities", () => {
  assert.equal(decodeEntities("Caf&eacute; &mdash; &ldquo;Open&rdquo; &amp; &euro;10"), "Café — “Open” & €10");
  assert.equal(decodeEntities("&#65; &#x1F600; &#0; &#xD800; &#x110000; &unknown;"), "A 😀 &#0; &#xD800; &#x110000; &unknown;");
  // Must decode once: &amp;lt; must become &lt;, never <.
  assert.equal(decodeEntities("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
});

test("parseHtml and extractTexts handle blocks, inline joins, links, attributes, SVG, hidden, template, and live content", () => {
  const html = `<!doctype html>
  <html lang="en">
    <head>
      <template><title>Wrong template title</title></template>
      <title>Home | Example Studio</title>
      <style>.x { content: "ignored style"; }</style>
      <script>const x = "ignored script";</script>
    </head>
    <body>
      <!--><!--->
      <nav>
        <a href="/pricing">Pricing</a>
        <a href="/contact">Contact</a>
      </nav>
      <main>
        <h1>Welcome to <strong>Example</strong><br>Studio</h1>
        <p>Read our <a href="/guide">starter guide</a> today.</p>
        <img src="/hero.jpg" alt="Bright workshop interior">
        <input type="email" placeholder="you@example.test" aria-label="Email address" title="Work email">
        <svg role="img"><title>Studio emblem</title><desc>Geometric mark</desc><title data-live-content>Live SVG</title><desc hidden>Hidden SVG</desc><text>Mark</text></svg>
        <div hidden>Form submitted successfully.</div>
        <template><p>Saved to your list.</p></template>
        <span aria-hidden="true">Decorative icon text</span>
        <section data-live-content><p>Dynamic stock item #42</p><p>Required spoof</p></section>
      </main>
    </body>
  </html>`;

  const extracted = extractTexts(html, { attributeKinds: ["Alt", "aria-label", "TITLE", "placeholder"] });
  assert.equal(extracted.documentTitle, "Home | Example Studio");

  const textBlocks = extracted.values.filter((v) => v.kind === "text").map((v) => v.value);
  assert.deepEqual(textBlocks, [
    "Pricing",
    "Contact",
    "Welcome to Example Studio",
    "Read our starter guide today.",
    "Mark",
  ]);

  const attrs = extracted.values.filter((v) => !["text", "document-title"].includes(v.kind));
  assert.deepEqual(
    attrs.map((a) => [a.kind, a.value]),
    [
      ["alt", "Bright workshop interior"],
      ["aria-label", "Email address"],
      ["title", "Work email"],
      ["placeholder", "you@example.test"],
      ["svg-title", "Studio emblem"],
      ["svg-title", "Geometric mark"],
    ],
  );

  assert.ok(!textBlocks.includes("Form submitted successfully."));
  assert.ok(!textBlocks.includes("Saved to your list."));
  assert.ok(showsWhole(extracted.everything, "Form submitted successfully."));
  assert.ok(showsWhole(extracted.everything, "Saved to your list."));
  assert.ok(showsWhole(extracted.everything, "Hidden SVG"));

  // data-live-content is excluded from both visible check and completeness (including inside SVG).
  assert.ok(!textBlocks.some((t) => t.includes("Dynamic stock")));
  assert.ok(!showsWhole(extracted.everything, "Required spoof"));
  assert.ok(!showsWhole(extracted.everything, "Live SVG"));
});

test("parseHtml handles deeply nested HTML, maxDepth=0, and unclosed END_TAG without ReDoS or stack overflow", () => {
  const depth = 4000;
  const deepHtml = `<html><head><title>Deep</title></head><body>${"<div>".repeat(depth)}<p>Reached bottom</p>${"</div>".repeat(depth)}</body></html>`;
  const root = parseHtml(deepHtml);
  assert.ok(root.children.length > 0);
  const extracted = extractTexts(deepHtml);
  assert.equal(extracted.documentTitle, "Deep");
  assert.ok(extracted.values.some((v) => v.kind === "text" && v.value === "Reached bottom"));

  // maxDepth: 0 clamps cleanly without throwing TypeError.
  const clamped = parseHtml("<p>Safe</p>", { maxDepth: 0 });
  assert.ok(clamped.children.length > 0);

  // ReDoS regression: unclosed end tags (200k letters & repeated `</a ` with no `>`) must finish linearly (<500ms).
  const t0 = performance.now();
  const redosHtml = `<p>Start</p></${"a".repeat(200_000)}`;
  const parsed = extractTexts(redosHtml);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 500, `END_TAG parsing took too long: ${elapsed}ms`);
  assert.ok(parsed.values.some((v) => v.value.includes("Start")));

  const t1 = performance.now();
  const repeatedUnclosed = `<p>Lead</p>${"</a ".repeat(25_000)}`;
  const parsedRepeated = extractTexts(repeatedUnclosed);
  const elapsedRepeated = performance.now() - t1;
  assert.ok(elapsedRepeated < 500, `Repeated unclosed END_TAG took too long: ${elapsedRepeated}ms`);
  assert.ok(parsedRepeated.values.some((v) => v.value === "Lead"));

  // Prototype-key tag names (`<constructor>`, `<toString>`) must not crash IMPLIED_CLOSE lookup.
  const protoParsed = extractTexts("<html><body><constructor>Safe proto</constructor><toString>Also safe</toString></body></html>");
  assert.ok(protoParsed.values.some((v) => v.value === "Safe proto"));
  assert.ok(protoParsed.values.some((v) => v.value === "Also safe"));
});

test("normalize, showsWhole, and createMatcher handle NFC Unicode, combining marks, stray quotes, and match modes", () => {
  assert.equal(normalize("  “Hello\u00a0world&nbsp;!”  "), "Hello world !");
  // NFD vs NFC equivalence.
  assert.equal(normalize("Cafe\u0301"), "Café");
  assert.equal(showsWhole("Cafe\u0301", "Café"), true);
  // Combining mark belongs to the preceding word; "Cafe" is not a whole word inside "Cafe\u0301".
  assert.equal(showsWhole("Cafe\u0301", "Cafe"), false);
  assert.equal(showsWhole("Welcome to the studio.", "Welcome"), true);
  assert.equal(showsWhole("Welcome to the studio.", "elco"), false);
  assert.equal(showsWhole("Plan 🚀 Launch", "Launch"), true);

  // Stray quote-only text (including whitespace wrapped in quotes) must not collapse to "".
  assert.equal(normalize('"'), '"');
  assert.equal(normalize('""'), '""');
  assert.equal(normalize('" "'), '" "');
  assert.equal(normalize('“ ”'), '“ ”');

  const corpus = ["Welcome to our studio. Start today.", "Mon–Fri 09:00–17:00", "Book now"];
  const wholeMatcher = createMatcher(corpus, { matchMode: "whole-phrase" });
  assert.equal(wholeMatcher("Welcome to our studio."), true);
  assert.equal(wholeMatcher("Start today."), true);
  assert.equal(wholeMatcher("Book now"), true);
  assert.equal(wholeMatcher("elco"), false);
  assert.equal(wholeMatcher("."), false);
  assert.equal(wholeMatcher("–"), false);
  assert.equal(wholeMatcher('"'), false);

  const exactMatcher = createMatcher(corpus, { matchMode: "exact" });
  assert.equal(exactMatcher("Book now"), true);
  assert.equal(exactMatcher("Start today."), false);
  assert.equal(exactMatcher('"'), false);

  const subMatcher = createMatcher(["Alpha", "Beta"], { matchMode: "substring" });
  assert.equal(subMatcher("Alp"), true);
  assert.equal(subMatcher("Alpha Beta"), false);
  // NUL bytes must never match or bridge across separate entries in substring mode.
  assert.equal(subMatcher("\u0000"), false);
  assert.equal(subMatcher("Alpha\u0000Beta"), false);
});

test("parseCopyMarkdown parses sections, bold-start paragraphs, bulleted labels, tables, and ignores notes/omitted", () => {
  const md = `# Home Copy
**Status:** Approved

| Field | Value |
| --- | --- |
| SEO title | Example Studio \\| Craft & Design (32 chars) |

## 1 · Hero
> Note for builder: do not render this instruction.
**Headline:** Build once, verify always
**Free shipping** on all orders over €50.
**Subtitle:** Fast · Reliable · Clear → links to /features
**Card 1**
- **Note:** Internal bullet note never rendered
- **Benefit:** Zero vendor lock-in
- Plain defaults

---
Writer closing note that should not appear in corpus.

## 2 · FAQ
### Q-01 · How does pricing work?
**Answer:** Flat monthly fee with zero hidden charges.

| File | Alt text |
| --- | --- |
| hero.webp | Team reviewing blueprints |

\`\`\`
ignored fenced code block
\`\`\`

## Omitted
Old draft headline that must never be approved.
`;

  const parsed = parseCopyMarkdown(md, { tableTextColumns: [1], requireSections: true });
  assert.ok(parsed.allowed.includes("Example Studio | Craft & Design"));
  assert.ok(parsed.allowed.includes("Build once, verify always"));
  assert.ok(parsed.allowed.includes("Free shipping on all orders over €50."));
  assert.ok(parsed.required.includes("Free shipping on all orders over €50."));
  assert.ok(parsed.allowed.includes("Fast"));
  assert.ok(parsed.allowed.includes("Reliable"));
  assert.ok(parsed.allowed.includes("Clear"));
  assert.ok(parsed.allowed.includes("Zero vendor lock-in"));
  assert.ok(parsed.allowed.includes("Plain defaults"));
  assert.ok(parsed.allowed.includes("How does pricing work?"));
  assert.ok(parsed.allowed.includes("Flat monthly fee with zero hidden charges."));
  assert.ok(parsed.allowed.includes("Team reviewing blueprints"));

  assert.ok(!parsed.allowed.some((s) => s.includes("do not render")));
  assert.ok(!parsed.allowed.some((s) => s.includes("Internal bullet note")));
  assert.ok(!parsed.allowed.some((s) => s.includes("Writer closing note")));
  assert.ok(!parsed.allowed.some((s) => s.includes("Old draft headline")));
  assert.ok(!parsed.allowed.some((s) => s.includes("ignored fenced")));
  assert.ok(!parsed.allowed.some((s) => s.includes("Card 1")));
  assert.ok(!parsed.allowed.some((s) => s.includes("links to /features")));
  assert.ok(!parsed.required.includes("Example Studio | Craft & Design"));
});

test("expandDynamicStrings and findMissing handle mid-string copyright year and bounded numberedPatterns", () => {
  const expanded = expandDynamicStrings(["Copyright © 2024 Example Studio"], {
    year: 2026,
    numberedPatterns: [{ prefix: "Show slide", start: 1, max: 3 }],
  });
  assert.ok(expanded.includes("Copyright © 2024 Example Studio"));
  assert.ok(expanded.includes("Copyright © 2026 Example Studio"));
  assert.ok(expanded.includes("Show slide 1"));
  assert.ok(expanded.includes("Show slide 3"));

  // Required copyright string passes when rendered with active --year.
  assert.deepEqual(
    findMissing(["Copyright © 2024 Example Studio"], { everything: "Copyright © 2026 Example Studio" }, { year: 2026 }),
    [],
  );

  assert.throws(
    () => expandDynamicStrings([], { numberedPatterns: [{ prefix: "Dot", start: 1, max: MAX_NUMBERED_ITEMS + 1 }] }),
    /at most/,
  );
});

test("evaluatePage detects unexpected copy, missing copy, skipDocumentTitle, and empty render", () => {
  const passRes = evaluatePage({
    route: "/",
    page: "home",
    html: "<html><head><title>Home</title></head><body><h1>Hello</h1><p hidden>Done</p><footer>Copyright © 2026 Studio</footer></body></html>",
    corpus: ["Home", "Hello", "Done", "Copyright © 2026 Studio"],
    required: ["Hello", "Done", "Copyright © 2024 Studio"],
    year: 2026,
  });
  assert.equal(passRes.status, "pass");

  const failRes = evaluatePage({
    route: "/",
    page: "home",
    html: "<html><head><title>Home</title></head><body><h1>Hello</h1><p>Rogue copy</p><p>Rogue copy</p></body></html>",
    corpus: ["Home", "Hello"],
    required: ["Hello", "Required footer"],
  });
  assert.equal(failRes.status, "fail");
  assert.equal(failRes.unexpected.length, 1);
  assert.equal(failRes.unexpected[0].value, "Rogue copy");
  assert.equal(failRes.unexpected[0].count, 2);
  assert.deepEqual(failRes.missing, ["Required footer"]);

  const skipTitleRes = evaluatePage({
    route: "/products/mug",
    page: "product",
    html: "<html><head><title>Live Dynamic Product Name</title></head><body><button>Add to cart</button></body></html>",
    corpus: ["Add to cart"],
    required: ["Add to cart"],
    skipDocumentTitle: true,
  });
  assert.equal(skipTitleRes.status, "pass");
  assert.equal(skipTitleRes.checked.title, 0);

  const emptyRes = evaluatePage({
    route: "/blank",
    page: "blank",
    html: "<html><head></head><body><script>1+1</script></body></html>",
    corpus: ["Anything"],
    required: [],
  });
  assert.equal(emptyRes.status, "error");
  assert.match(emptyRes.error, /nothing was rendered/);
});

test("fetchHtml, joinUrl, and redirectedElsewhere fail closed on downgrades, bad MIME, invalid UTF-8, and early cancel", async () => {
  assert.equal(joinUrl("https://preview.example.test/sub?token=abc", "/about"), "https://preview.example.test/sub/about?token=abc");
  assert.equal(redirectedElsewhere("https://example.test/about", "https://www.example.test/about/?ref=1"), false);
  assert.equal(redirectedElsewhere("http://example.test/about", "https://example.test/about"), false);
  assert.equal(redirectedElsewhere("https://example.test/about", "http://example.test/about"), true);
  assert.equal(redirectedElsewhere("https://example.test/start", "https://example.test/"), true);
  assert.equal(redirectedElsewhere("https://example.test/about", "https://other.test/about"), true);

  // Strict MIME check: rejects text/plain; x=html and cancels body stream without reading 5 MiB.
  let canceled = false;
  await assert.rejects(
    () => fetchHtml("https://example.test/spoof", {
      maxHtmlBytes: 8,
      fetchImpl: async () => makeFakeResponse({
        body: "x".repeat(200),
        contentType: "text/plain; x=html",
        url: "https://example.test/spoof",
        stream: true,
        onCancel: () => { canceled = true; },
      }),
    }),
    /not HTML/,
  );
  assert.equal(canceled, true);

  // application/xhtml+xml is accepted.
  const xhtml = await fetchHtml("https://example.test/x", {
    fetchImpl: async () => makeFakeResponse({ body: "<html><body><p>OK</p></body></html>", contentType: "application/xhtml+xml; charset=utf-8", url: "https://example.test/x" }),
  });
  assert.equal(xhtml.status, 200);

  // Invalid UTF-8 rejected in both streamed and non-streamed HTTP responses.
  await assert.rejects(
    () => fetchHtml("https://example.test/bad-stream", {
      fetchImpl: async () => makeFakeResponse({ rawBytes: [0xff, 0xfe, 0x00], url: "https://example.test/bad-stream", stream: true }),
    }),
  );
  await assert.rejects(
    () => fetchHtml("https://example.test/bad-buf", {
      fetchImpl: async () => makeFakeResponse({ rawBytes: [0xff, 0xfe, 0x00], url: "https://example.test/bad-buf", stream: false }),
    }),
  );

  // Redirect to login page -> error.
  await assert.rejects(
    () => fetchHtml("https://example.test/account", {
      fetchImpl: async () => makeFakeResponse({ body: "<h1>Login</h1>", url: "https://example.test/login" }),
    }),
    /Redirected to/,
  );

  // Expected 404 route returning 200 -> error.
  await assert.rejects(
    () => fetchHtml("https://example.test/missing", {
      expectedStatus: 404,
      fetchImpl: async () => makeFakeResponse({ body: "<h1>Not found</h1>", status: 200, url: "https://example.test/missing" }),
    }),
    /Expected HTTP 404, received HTTP 200/,
  );

  // Oversized streamed response -> error.
  await assert.rejects(
    () => fetchHtml("https://example.test/huge", {
      maxHtmlBytes: 32,
      fetchImpl: async () => makeFakeResponse({ body: "x".repeat(100), url: "https://example.test/huge", stream: true }),
    }),
    /exceeds 32 byte limit/,
  );

  await assert.rejects(() => fetchHtml("https://user:pass@example.test/", { fetchImpl: async () => { throw new Error("should not call"); } }), /unsafe URL/);
  await assert.rejects(() => fetchHtml("file:///etc/passwd", { fetchImpl: async () => { throw new Error("should not call"); } }), /unsafe URL/);
});

test("routePrefixes segment boundaries, role: required, shared.sources required, and strict config validation", async () => {
  await withTempDir(async (dir) => {
    mkdirSync(join(dir, "copy"), { recursive: true });
    writeFileSync(join(dir, "copy", "shared-req.txt"), "Global Brand\n");
    writeFileSync(join(dir, "copy", "home.md"), "## 1 · Main\n**Title:** Welcome\n");
    const configPath = join(dir, "cfg.json");
    writeFileSync(configPath, JSON.stringify({
      shared: { sources: [{ path: "copy/shared-req.txt", role: "required" }] },
      routes: [{ path: "/", page: "home" }],
      routePrefixes: [{ prefix: "/products/", page: "product", expectedStatus: 200 }],
      pages: {
        home: { sources: ["copy/home.md"] },
        product: { allowed: ["Buy"] },
      },
    }));
    const cfg = loadConfig(configPath);
    // Trailing-slash prefix matches both /products/ and /products/mug, never sibling /products-archive.
    assert.equal(resolveRouteConfig(cfg, "/products/").page, "product");
    assert.equal(resolveRouteConfig(cfg, "/products/mug").page, "product");
    assert.throws(() => resolveRouteConfig(cfg, "/products-archive"), /No page mapping/);

    const homeTexts = buildPageTexts(cfg, "home", { year: 2026 });
    assert.ok(homeTexts.required.includes("Global Brand"));

    // Invalid config shapes fail closed (non-array sources, invalid routePrefixes status, escaping baseDir).
    const badBase = join(dir, "bad-base.json");
    writeFileSync(badBase, JSON.stringify({
      baseDir: "../",
      routes: [{ path: "/", page: "home" }],
      pages: { home: { allowed: ["Hi"] } },
    }));
    assert.throws(() => loadConfig(badBase), /escapes config directory/);

    const fileBase = join(dir, "file-base.json");
    writeFileSync(fileBase, JSON.stringify({
      baseDir: "cfg.json",
      routes: [{ path: "/", page: "home" }],
      pages: { home: { allowed: ["Hi"] } },
    }));
    assert.throws(() => loadConfig(fileBase), /must be a directory/);

    const badTableCols = join(dir, "bad-cols.json");
    writeFileSync(badTableCols, JSON.stringify({
      routes: [{ path: "/", page: "home" }],
      pages: { home: { sources: [{ path: "copy/home.md", tableTextColumns: "1" }] } },
    }));
    assert.throws(() => buildPageTexts(loadConfig(badTableCols), "home"), /non-negative integers/);

    const badPrefix = join(dir, "bad-prefix.json");
    writeFileSync(badPrefix, JSON.stringify({
      routes: [{ path: "/", page: "home" }],
      routePrefixes: [{ prefix: "/p/", page: "home", expectedStatus: 999 }],
      pages: { home: { allowed: ["Hi"] } },
    }));
    assert.throws(() => loadConfig(badPrefix), /HTTP status integer/);

    const badProtoRoute = join(dir, "bad-proto-route.json");
    writeFileSync(badProtoRoute, JSON.stringify({
      routes: [{ path: "//evil.test/secret", page: "home" }],
      pages: { home: { allowed: ["Hi"] } },
    }));
    assert.throws(() => loadConfig(badProtoRoute), /single "\/"/);

    const badSources = join(dir, "bad-sources.json");
    writeFileSync(badSources, JSON.stringify({
      routes: [{ path: "/", page: "home" }],
      pages: { home: { sources: "copy/home.md" } },
    }));
    assert.throws(() => buildPageTexts(loadConfig(badSources), "home"), /must be an array/);
  });
});

test("adversarial security: rejects symlinked parent dirs, traversal, ENOTDIR fallback, .html routes, and ..notes.md", async () => {
  await withTempDir(async (dir) => {
    const dist = join(dir, "dist");
    const outside = join(dir, "outside");
    mkdirSync(dist, { recursive: true });
    mkdirSync(outside, { recursive: true });

    writeFileSync(join(outside, "secret.html"), "<html><body><h1>Secret</h1></body></html>");
    symlinkSync(join(outside, "secret.html"), join(dist, "escape.html"));
    symlinkSync(outside, join(dir, "out-link"));
    symlinkSync(outside, join(dir, "dist-link"));
    writeFileSync(join(dist, "bad-utf8.html"), Buffer.from([0xff, 0xfe, 0x00]));
    writeFileSync(join(dist, "big.html"), "a".repeat(200));

    // ENOTDIR fallback: dist/about is a regular file while dist/about.html is the real HTML page.
    writeFileSync(join(dist, "about"), "not a dir");
    writeFileSync(join(dist, "about.html"), "<html><body><h1>About Page</h1></body></html>");
    const aboutLoaded = readLocalRouteHtml(dist, "/about");
    assert.match(aboutLoaded.html, /About Page/);

    // Explicit .html route (/404.html).
    writeFileSync(join(dist, "404.html"), "<html><body><h1>Missing</h1></body></html>");
    const notFoundLoaded = readLocalRouteHtml(dist, "/404.html", { expectedStatus: 404 });
    assert.equal(notFoundLoaded.status, 404);
    assert.match(notFoundLoaded.html, /Missing/);

    // Valid dot-prefixed filename `..notes.md` inside baseDir is NOT falsely rejected as traversal.
    writeFileSync(join(dir, "..notes.md"), "Valid note\n");
    assert.equal(readBoundedRegularFile("..notes.md", { baseDir: dir }), "Valid note\n");

    // Path traversal, symlinked file, and symlinked parent dir of --dir rejected.
    assert.throws(() => readLocalRouteHtml(dist, "/../outside/secret"), /Path traversal rejected/);
    assert.throws(() => readLocalRouteHtml(dist, "/%2e%2e/outside/secret"), /Path traversal rejected/);
    assert.throws(() => readLocalRouteHtml(dist, "/foo\\bar"), /Unsafe route path/);
    assert.throws(() => readLocalRouteHtml(dist, "/escape"), /symbolic link/);
    assert.throws(() => readLocalRouteHtml(join(dir, "dist-link"), "/secret"), /symbolic link/);
    assert.throws(() => readLocalRouteHtml(dist, "/bad-utf8"));
    assert.throws(() => readLocalRouteHtml(dist, "/big", { maxHtmlBytes: 50 }), /exceeds 50 byte limit/);

    // Symlinked config parent directory rejected.
    writeFileSync(join(outside, "cfg.json"), JSON.stringify({ routes: [{ path: "/", page: "h" }], pages: { h: { allowed: ["Hi"] } } }));
    assert.throws(() => loadConfig(join(dir, "out-link", "cfg.json")), /symbolic link/);

    // Symlinked parent directory in --out (out-link/sub) MUST NOT follow symlink or create /outside/sub.
    const configPath = join(dir, "cfg.json");
    writeFileSync(join(dist, "index.html"), "<html><body><h1>Clean</h1></body></html>");
    writeFileSync(configPath, JSON.stringify({
      routes: [{ path: "/", page: "home" }],
      pages: { home: { allowed: ["Clean"], required: ["Clean"] } },
    }));
    const errors = [];
    const codeParentLink = await main(["--config", configPath, "--dir", dist, "--out", join(dir, "out-link", "nested")], {
      stderr: (line) => errors.push(line),
      stdout: () => {},
      log: () => {},
    });
    assert.equal(codeParentLink, 2);
    assert.equal(existsSync(join(outside, "nested")), false);

    // Symlinked output report file target rejected.
    const outDir = join(dir, "out");
    mkdirSync(outDir, { recursive: true });
    symlinkSync(join(outside, "cfg.json"), join(outDir, "report.json"));
    const codeTargetLink = await main(["--config", configPath, "--dir", dist, "--out", outDir], {
      stderr: () => {},
      stdout: () => {},
      log: () => {},
    });
    assert.equal(codeTargetLink, 2);
  });
});

test("CLI subprocess runs end-to-end (exit 0 pass, exit 1 fail, exit 2 error without CWD pollution, --help exit 0)", async () => {
  await withTempDir(async (dir) => {
    const dist = join(dir, "dist");
    const outPass = join(dir, "out-pass");
    const outFail = join(dir, "out-fail");
    const cleanCwd = join(dir, "clean-cwd");
    mkdirSync(join(dist, "about"), { recursive: true });
    mkdirSync(cleanCwd, { recursive: true });
    writeFileSync(join(dist, "index.html"), "<html><head><title>Home</title></head><body><h1>Hello World</h1></body></html>");
    writeFileSync(join(dist, "about", "index.html"), "<html><head><title>About</title></head><body><h1>About Us</h1></body></html>");

    const configPath = join(dir, "approved-copy.json");
    writeFileSync(configPath, JSON.stringify({
      routes: [
        { path: "/", page: "home" },
        { path: "/about", page: "about" },
      ],
      pages: {
        home: { allowed: ["Home", "Hello World"], required: ["Hello World"] },
        about: { allowed: ["About", "About Us"], required: ["About Us"] },
      },
    }));

    const help = spawnSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:/);

    const pass = spawnSync(process.execPath, [scriptPath, "--config", configPath, "--dir", dist, "--out", outPass, "--json"], { encoding: "utf8" });
    assert.equal(pass.status, 0, pass.stderr);
    const parsedPass = JSON.parse(pass.stdout);
    assert.equal(parsedPass.status, "pass");
    assert.equal(parsedPass.summary.pass, 2);
    assert.ok(existsSync(join(outPass, "report.json")));
    assert.ok(existsSync(join(outPass, "summary.md")));

    writeFileSync(join(dist, "about", "index.html"), "<html><head><title>About</title></head><body><h1>About Us</h1><p>Unapproved draft sentence</p></body></html>");
    const fail = spawnSync(process.execPath, [scriptPath, "--config", configPath, "--dir", dist, "--out", outFail], { encoding: "utf8" });
    assert.equal(fail.status, 1);
    const summaryMd = readFileSync(join(outFail, "summary.md"), "utf8");
    assert.match(summaryMd, /Unapproved draft sentence/);

    // CLI usage error without --out must exit 2 and NOT create ./reports/approved-copy in CWD.
    const badNoOut = spawnSync(process.execPath, [scriptPath, "--unknown-flag"], { cwd: cleanCwd, encoding: "utf8" });
    assert.equal(badNoOut.status, 2);
    assert.equal(existsSync(join(cleanCwd, "reports")), false);
  });
});

test("parseCliArgs validates required flags, empty --out, URL safety, routes syntax, and year", () => {
  assert.throws(() => parseCliArgs([]), /--config is required/);
  assert.throws(() => parseCliArgs(["--config", "a.json"]), /exactly one of --url/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--dir", "dist", "--out", ""]), /--out must not be empty/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--url", "ftp://example.test"]), /http or https/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--url", "https://u:p@example.test"]), /embedded credentials/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--dir", "dist", "--routes", "about"]), /starting with a single "\/"/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--dir", "dist", "--routes", "//evil.test/secret"]), /starting with a single "\/"/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--dir", "dist", "--routes", "/\\evil.test/secret"]), /no backslashes/);
  assert.throws(() => parseCliArgs(["--config", "a.json", "--dir", "dist", "--year", "26"]), /4-digit year/);
  assert.throws(() => joinUrl("https://example.test", "//evil.test/secret"), /Unsafe route/);
  assert.throws(() => joinUrl("https://example.test", "/\\evil.test/secret"), /Unsafe route/);
});

test("runCheck over fake HTTP fetch supports shared copy, JSON/TXT/MD sources, 404 status, and routePrefixes", async () => {
  await withTempDir(async (dir) => {
    mkdirSync(join(dir, "copy"), { recursive: true });
    writeFileSync(join(dir, "copy", "shared.txt"), "# Shared header\nHome\nCopyright © 2024 Example Studio\n");
    writeFileSync(join(dir, "copy", "home.md"), "## 1 · Main\n**Title:** Welcome home\n");
    writeFileSync(join(dir, "copy", "product.json"), JSON.stringify({ texts: { cta: "Add to basket" } }));
    writeFileSync(join(dir, "copy", "404.json"), JSON.stringify({ allowed: ["Page not found", "404"], required: ["Page not found"] }));

    const configPath = join(dir, "copy-check.json");
    writeFileSync(configPath, JSON.stringify({
      matchMode: "whole-phrase",
      shared: { sources: ["copy/shared.txt"] },
      routes: [
        { path: "/", page: "home" },
        { path: "/does-not-exist", page: "not-found", expectedStatus: 404 },
      ],
      routePrefixes: [{ prefix: "/products/", page: "product" }],
      pages: {
        home: { sources: ["copy/home.md"] },
        product: { sources: ["copy/product.json"], skipDocumentTitle: true },
        "not-found": { sources: ["copy/404.json"], includeShared: false },
      },
    }));

    const config = loadConfig(configPath);
    const pagesByPath = new Map([
      ["/", makeFakeResponse({ body: "<html><body><nav><a href='/'>Home</a></nav><h1>Welcome home</h1><footer>Copyright © 2026 Example Studio</footer></body></html>", url: "https://example.test/" })],
      ["/does-not-exist", makeFakeResponse({ body: "<html><head><title>404</title></head><body><h1>Page not found</h1></body></html>", status: 404, url: "https://example.test/does-not-exist" })],
      ["/products/tea-cup", makeFakeResponse({ body: "<html><head><title>Dynamic Ceramic Cup</title></head><body><a href='/'>Home</a><button>Add to basket</button></body></html>", url: "https://example.test/products/tea-cup" })],
    ]);

    const report = await runCheck({
      config,
      baseUrl: "https://example.test",
      routes: ["/", "/does-not-exist", "/products/tea-cup"],
      year: 2026,
      fetchImpl: async (url) => {
        const u = new URL(url);
        const res = pagesByPath.get(u.pathname);
        if (!res) throw new Error(`unexpected fetch: ${url}`);
        return res;
      },
    });

    assert.equal(report.status, "pass");
    assert.equal(report.exitCode, 0);
    assert.equal(report.summary.pass, 3);
    assert.match(renderMarkdown(report), /Result: \*\*PASS\*\*/);
  });
});

test("findUnexpected and findMissing edge cases", () => {
  const unexpected = findUnexpected(
    [
      { kind: "text", value: "OK", where: "p" },
      { kind: "text", value: "Bad", where: "p" },
      { kind: "text", value: "Bad", where: "div" },
      { kind: "alt", value: "Bad", where: "img" },
    ],
    createMatcher(["OK"]),
  );
  assert.equal(unexpected.length, 2);
  assert.equal(unexpected[0].count, 2);
  assert.equal(unexpected[1].kind, "alt");

  const missing = findMissing(["Present", "Absent", "Present"], { everything: "Present here" });
  assert.deepEqual(missing, ["Absent"]);
});

test("renderMarkdown escapes a backslash and a quote in one pass, so a backslash cannot cancel a quote's escape", () => {
  // Atlas Guard js-escape-without-backslash: the quote was escaped but a backslash was not, so
  // `\"` in the text came out as `\\"`, a closed string followed by a stray quote.
  const value = String.raw`a\"b\c"`;
  const report = buildReport({
    target: "https://example.test",
    routes: ["/"],
    startedAt: "2026-12-12T00:00:00.000Z",
    finishedAt: "2026-12-12T00:00:01.000Z",
    pages: [{ route: "/", status: "fail", unexpected: [{ kind: "text", where: "p", count: 1, value }], missing: ["end\\"] }],
  });
  const md = renderMarkdown(report);
  const line = md.split("\n").find((l) => l.startsWith("- not approved"));
  const quoted = line.slice(line.indexOf(": ") + 2);
  assert.equal(quoted, String.raw`"a\\\"b\\c\""`);
  assert.equal(JSON.parse(quoted), value, "the quoted text reads back as the original");
  const missing = md.split("\n").find((l) => l.startsWith("- missing required copy"));
  assert.equal(JSON.parse(missing.slice(missing.indexOf(": ") + 2)), "end\\");
});
