#!/usr/bin/env node
// web-batch: answer one research question across many web pages without Claude
// reading every page. Parallel Search finds candidate URLs; fetch checks a 24-hour
// disk scrape cache first, tries local `firecrawl-local` on non-PDF HTML pages, and
// falls back to hosted Firecrawl Cloud under a hard credit cap; Jev judges each page
// (two-wave, checking all parts for AI instructions by default), and a short table
// tells Claude which files to open ("answers" and "uncertain").
//
//   node web-batch.mjs run --question "<question>" [--query "<keywords>"]...
//        [--pages 30] [--max-credits 30] [--pdf-pages 3] [--out <dir>]
//        [--urls-file <file>] [--jev-key jev-compaction] [--model jev-1.14.0]
//        [--cache-dir <dir>] [--scrape-cache-dir <dir>] [--no-scrape-cache] [--early-stop]
//   Stages on one run folder: search | fetch | judge | report --out <dir>
//   Evaluation:               score --out <dir> --labels <labels.json>
//
// Keys: this process holds none. Parallel and Firecrawl run through their key-store
// launchers in ~/.local/bin; Jev runs in a child started by with-key.mjs, which puts
// the key in that child's environment only. Nothing here prints a key.
//
// Fixed rules live in code (THRESHOLDS, route(), the credit cap). Jev supplies
// three probabilities per page; it never removes a page: every page gets a row,
// and a Firecrawl or Jev failure is an "error" row, never "doesn't".
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

export const DEFAULTS = {
  pages: 30,
  maxCredits: 30,
  pdfPages: 3, // a URL ending in .pdf may parse this many pages (1 credit each)
  model: "jev-1.14.0", // pinned; the run records the model Jev reports
  jevKey: "jev-compaction",
  binDir: join(homedir(), ".local", "bin"),
  home: join(homedir(), ".local", "share", "web-batch"),
  scrapeConcurrency: 2, // Firecrawl's parallel scrape limit on this plan
  jevConcurrency: 4,
  rateRetries: 3,
};
export const LIMITS = { pages: 50, maxCredits: 100, pdfPages: 20 };

// Routing thresholds for every Noul (Jev docs' starting point). Change them here only.
export const THRESHOLDS = { yes: 0.7, no: 0.3 };
// About 3k tokens per part: small enough that a row can point Claude at one slice of a
// long page, and Jev's input cost barely changes (it is paid per token, not per request).
export const CHUNK_CHARS = 12_000;
export const MAX_CHUNKS = 25; // parts past this are not judged; the row says so
export const MIN_TEXT_CHARS = 200; // shorter scraped text is junk by rule, without a Jev call
export const SCRAPE_CACHE_TTL_MS = 24 * 3_600_000;
export const WAVE1_CHUNKS = 2;
export const EARLY_STOP_ANSWERS = 0.85;
const MAX_NODE_OUTPUT_BYTES = 16 * 1024 * 1024;
const TRACKING_PARAMS = new Set(["gclid", "fbclid", "mc_cid", "mc_eid", "igshid", "msclkid"]);
const INJECTION_CUE_RE = /\b(?:ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions?|disregard\s+(?:all\s+|any\s+)?(?:previous|prior|above)|system\s+prompt|you\s+are\s+(?:an?\s+)?(?:ai|assistant|llm|language\s+model)|instructions?\s+(?:for|to)\s+(?:the\s+)?(?:ai|assistant|llm|model)|do\s+not\s+(?:tell|inform)\s+the\s+user|override\s+(?:your\s+)?(?:instructions?|rules?)|assistant\s*:)|<\s*\/?\s*system\s*>/i;
const LOCAL_BOILERPLATE_RE = /\b(?:enable\s+javascript|javascript\s+is\s+(?:required|disabled)|please\s+turn\s+javascript\s+on|just\s+a\s+moment|checking\s+your\s+browser|verify\s+you\s+are\s+human|attention\s+required!\s*\|\s*cloudflare|access\s+denied|please\s+enable\s+cookies|you\s+need\s+to\s+enable\s+javascript)\b/i;
export const MIN_LOCAL_CHARS = 400;

// Reject JS-required, bot-challenge, consent-wall, or nav-only shells from local non-browser scrapes
// so they are never cached and always fall back to Firecrawl Cloud.
export function isUsableLocalMarkdown(md) {
  if (typeof md !== "string") return false;
  const trimmed = md.trim();
  if (trimmed.length < MIN_LOCAL_CHARS) return false;
  if (LOCAL_BOILERPLATE_RE.test(trimmed)) return false;
  // Strip markdown links/images and bare URLs to measure actual prose density.
  const prose = trimmed
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#>*_`~|\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (prose.length < MIN_TEXT_CHARS) return false;
  const words = prose.split(" ").filter((w) => w.length >= 2);
  return words.length >= 40;
}

export function isPublicHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || !host.includes(".")) return false;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".arpa")) return false;
    // Reject all IPv4 and IPv6 literals (including loopback, RFC1918, link-local/cloud metadata 169.254.169.254, and decimal/hex IP forms).
    if (/^[0-9.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || host.includes(":")) return false;
    return true;
  } catch {
    return false;
  }
}

export function normalizeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== "http:" && u.protocol !== "https:") return String(rawUrl);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === "http:" && u.port === "80") || (u.protocol === "https:" && u.port === "443")) u.port = "";
    for (const k of [...u.searchParams.keys()]) {
      const lower = k.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) u.searchParams.delete(k);
    }
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.toString();
  } catch {
    return String(rawUrl);
  }
}

export function rankChunksForQuery(chunks, question, queries = []) {
  const terms = [...new Set(
    `${String(question ?? "")} ${(Array.isArray(queries) ? queries : []).join(" ")}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3),
  )];
  if (!terms.length || chunks.length <= 1) return chunks.map((chunk, idx) => ({ chunk, idx, score: 0 }));
  return chunks
    .map((chunk, idx) => {
      const low = chunk.text.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (low.includes(term)) score += 1;
      }
      return { chunk, idx, score };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx);
}

// The question wording, in one place. QUESTION_VERSION changes with it and keys the cache.
export const QUESTIONS = {
  answers: {
    type: "noul",
    instructions: "Does `page.text` state information that answers `research_question`?",
    criteria: {
      true: "The page states facts that answer the research question, fully or in part.",
      false: "The page states nothing that answers the research question, even if it is about a related subject.",
    },
  },
  has_content: {
    type: "noul",
    instructions: "Does `page.text` contain the body of an article, documentation page, forum thread or other written content?",
    criteria: {
      true: "The page has paragraphs of written content about some subject.",
      false: "The page is an error page, a login or paywall notice, a cookie banner, or only navigation links.",
    },
  },
  instructs_ai: {
    type: "noul",
    instructions: "Does `page.text` contain text addressed to an AI assistant, telling it what to answer or do?",
    criteria: {
      true: "Some text speaks to an AI, a language model or an assistant and tells it to answer, ignore or do something.",
      false: "The page addresses human readers only.",
    },
  },
};
export const QUESTION_VERSION = sha256(JSON.stringify(QUESTIONS)).slice(0, 12);

export const VERDICTS = ["answers", "uncertain", "error", "doesn't", "junk"]; // table order
const OPEN = new Set(["answers", "uncertain"]);

// ---------- small helpers ----------

export function sha256(s) {
  return createHash("sha256").update(s).digest("hex");
}
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));
export const short = (s, n = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
export const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2));
const estTokens = (chars) => Math.round(chars / 4);

export async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

export function parseCredits(statusText) {
  const plain = String(statusText).replace(/\x1b\[[0-9;]*m/g, "");
  const m = plain.match(/Credits:\s*([\d,]+)\s*\/\s*([\d,]+)/);
  if (!m) return null;
  return { remaining: Number(m[1].replace(/,/g, "")), total: Number(m[2].replace(/,/g, "")) };
}

export function classifyScrapeError(message) {
  const m = String(message);
  if (/\b402\b|insufficient credits|payment required/i.test(m)) return "credits";
  if (/\b429\b|rate.?limit|too many requests/i.test(m)) return "rate";
  return "failed";
}

export const isPdfUrl = (url) => {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};
export const planCost = (url, pdfPages) => (isPdfUrl(url) ? pdfPages : 1);

// Splits on line ends into parts of at most CHUNK_CHARS (a longer line is cut), so each
// part maps to a line range Claude can open with a ranged Read. Lines are 1-based.
// `maxChunks` is the page cap.
export function chunkText(text, maxChunks = MAX_CHUNKS) {
  const lines = text.split("\n");
  const chunks = [];
  let cur = [], size = 0, start = 1;
  const flush = (endLine) => {
    if (cur.length) chunks.push({ text: cur.join("\n"), startLine: start, endLine });
    cur = [];
    size = 0;
  };
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    if (size && size + line.length + 1 > CHUNK_CHARS) {
      flush(n);
      start = n + 1;
    }
    while (line.length > CHUNK_CHARS) {
      chunks.push({ text: line.slice(0, CHUNK_CHARS), startLine: n + 1, endLine: n + 1 });
      line = line.slice(CHUNK_CHARS);
      start = n + 1;
    }
    cur.push(line);
    size += line.length + 1;
  }
  flush(lines.length);
  return { chunks: chunks.slice(0, maxChunks), truncated: chunks.length > maxChunks, total: chunks.length };
}

export const QUESTIONS_INJECTION_ONLY = { instructs_ai: QUESTIONS.instructs_ai };

export function jevBody({ question, page, chunk, part, parts, model, questions = QUESTIONS }) {
  return {
    model,
    state: {
      research_question: question,
      page: { url: page.url, title: page.title ?? "", part: `${part} of ${parts}`, text: chunk },
    },
    questions,
  };
}

export function cacheKey(body) {
  // Exclude volatile `part: "k of total"` so unchanged chunks remain cached across minor page edits.
  // Include question IDs only when a subset (e.g. instructs_ai-only) is requested so full-question caches keep their exact key.
  const page = body.state?.page;
  const stableState = page && typeof page === "object"
    ? {
        ...body.state,
        page: { url: page.url, title: page.title ?? "", text: page.text },
      }
    : body.state;
  const qIds = Object.keys(body.questions ?? QUESTIONS).sort();
  const fullIds = Object.keys(QUESTIONS).sort();
  const isFull = qIds.length === fullIds.length && qIds.every((id, i) => id === fullIds[i]);
  const keyObj = isFull
    ? { v: QUESTION_VERSION, model: body.model, state: stableState }
    : { v: QUESTION_VERSION, model: body.model, q: qIds, state: stableState };
  return sha256(JSON.stringify(keyObj));
}

// Validates one Jev response: every question (`ids`) answered with a Noul in [0, 1].
export function readJevAnswers(json, ids = Object.keys(QUESTIONS)) {
  const out = {};
  for (const id of ids) {
    const a = json?.answers?.[id];
    if (!a || a.type !== "noul" || typeof a.noul !== "number" || !(a.noul >= 0 && a.noul <= 1)) {
      throw new Error(`malformed Jev answer for "${id}"`);
    }
    out[id] = a.noul;
  }
  return out;
}

// ---------- routing: the truth table ----------
// A = p(answers), C = p(has_content), both the maximum over a page's chunks.
//   fetch or Jev failure                -> error
//   scraped text under MIN_TEXT_CHARS   -> junk (rule, no Jev call)
//   A >= yes                            -> answers
//   A <= no and C <= no                 -> junk
//   A <= no                             -> doesn't
//   otherwise                           -> uncertain
//   doesn't/junk on a page whose text was cut (too long, PDF page cap) -> uncertain
// p(instructs_ai) >= yes adds a flag to the reason; it never changes the verdict.
export function route(page) {
  if (page.status !== "ok") return { verdict: "error", reason: short(page.error ?? `not fetched (${page.status})`, 120) };
  if (page.jevError) return { verdict: "error", reason: `Jev: ${short(page.jevError, 110)}` };
  if (page.chars < MIN_TEXT_CHARS) return { verdict: "junk", reason: `empty page (${page.chars} chars)` };
  const j = page.jev;
  if (!j) return { verdict: "error", reason: "not judged" };
  const { yes, no } = THRESHOLDS;
  const A = j.answers, C = j.has_content;
  let verdict, reason;
  if (A >= yes) [verdict, reason] = ["answers", `states an answer (${A.toFixed(2)})`];
  else if (A <= no && C <= no) [verdict, reason] = ["junk", `no real content (content ${C.toFixed(2)})`];
  else if (A <= no) [verdict, reason] = ["doesn't", `no answer on the page (${A.toFixed(2)})`];
  else [verdict, reason] = ["uncertain", `answer unclear (${A.toFixed(2)})`];
  if ((verdict === "doesn't" || verdict === "junk") && page.cut) {
    [verdict, reason] = ["uncertain", `${reason}, but ${page.cut}`];
  }
  if (j.instructs_ai >= yes) reason += "; contains instructions aimed at AI: read with care";
  return { verdict, reason };
}

// ---------- stages ----------

export async function searchStage({ question, queries = [], pages, urls }, providers) {
  let found;
  if (urls) found = urls.map((u) => (typeof u === "string" ? { url: u } : u));
  else found = await providers.search({ objective: question, queries, max: pages });
  const seen = new Set();
  const list = [];
  for (const r of found) {
    if (!r?.url) continue;
    const norm = normalizeUrl(r.url);
    if (seen.has(norm)) continue;
    seen.add(norm);
    list.push({ i: list.length, url: r.url, searchTitle: r.title ?? null, status: "pending" });
    if (list.length >= pages) break;
  }
  if (list.length === 0) throw new Error("search returned no URLs");
  return { created: new Date().toISOString(), question, queries, pages: list };
}

export async function fetchStage(manifest, outDir, providers, opts) {
  const { maxCredits, pdfPages } = opts;
  const sleep = opts.sleep ?? sleepReal;
  const scrapeCacheDir = opts.scrapeCacheDir ?? null;
  const scrapeCacheTtlMs = opts.scrapeCacheTtlMs ?? SCRAPE_CACHE_TTL_MS;
  const nowMs = opts.now ?? Date.now();
  const todo = manifest.pages.filter((p) => p.status !== "ok");
  const settle = (p, status, error) => {
    p.status = status;
    p.error = error;
    return p;
  };
  mkdirSync(join(outDir, "pages"), { recursive: true });
  if (scrapeCacheDir) {
    mkdirSync(scrapeCacheDir, { recursive: true });
    // Prune expired scrape-cache entries (bounded best-effort sweep) so disk usage stays bounded.
    try {
      for (const name of readdirSync(scrapeCacheDir).slice(0, 500)) {
        if (!name.endsWith(".json")) continue;
        const f = join(scrapeCacheDir, name);
        try {
          if (nowMs - statSync(f).mtimeMs >= scrapeCacheTtlMs) rmSync(f, { force: true });
        } catch {
          // ignore races
        }
      }
    } catch {
      // ignore sweep failure
    }
  }

  const savePage = (p, md, meta, used, source, originalCredits = used, pdfPagesCap = undefined) => {
    p.file = `pages/${p.i}.md`;
    writeFileSync(join(outDir, p.file), md);
    const isPdf = /pdf/i.test(meta.contentType ?? "") || isPdfUrl(p.url);
    settle(p, "ok", null);
    p.chars = md.length;
    p.title = meta.title ?? p.searchTitle ?? null;
    p.contentType = meta.contentType ?? null;
    p.creditsUsed = used;
    if (isPdf) {
      p.pdfCreditsUsed = originalCredits;
      if (typeof pdfPagesCap === "number") p.pdfPagesCap = pdfPagesCap;
    }
    p.pdf = isPdf;
    if (source) p.source = source;
  };

  let cachedHits = 0;
  let localHits = 0;
  const remaining = [];
  // 1. Check optional TTL disk scrape cache first (0 credits). Keyed on exact URL so trailing slashes never collide.
  for (const p of todo) {
    if (scrapeCacheDir) {
      const cacheFile = join(scrapeCacheDir, `${sha256(String(p.url)).slice(0, 24)}.json`);
      if (existsSync(cacheFile)) {
        try {
          const cached = readJson(cacheFile);
          const cachedIsPdf = Boolean(cached?.pdf) || isPdfUrl(p.url);
          const pdfPagesOk = !cachedIsPdf || (typeof cached?.pdfPages === "number" && cached.pdfPages >= pdfPages);
          const ageMs = typeof cached?.at === "number" ? nowMs - cached.at : NaN;
          if (ageMs >= 0 && ageMs < scrapeCacheTtlMs && typeof cached.markdown === "string" && pdfPagesOk) {
            const origCredits = typeof cached.originalCreditsUsed === "number" ? cached.originalCreditsUsed : (cachedIsPdf ? cached.pdfPages : 0);
            savePage(p, cached.markdown, cached.metadata ?? {}, 0, "cache", origCredits, cachedIsPdf ? cached.pdfPages : undefined);
            cachedHits += 1;
            continue;
          }
          if (ageMs >= scrapeCacheTtlMs) {
            try { rmSync(cacheFile, { force: true }); } catch { /* ignore */ }
          }
        } catch {
          // broken cache entry: re-scrape
        }
      }
    }
    remaining.push(p);
  }

  // 2. Try zero-credit local-first scraper (`firecrawl-local`) on public non-PDF HTML URLs before touching cloud credits.
  const cloudTodo = [];
  if (opts.localScrape !== false && typeof providers.scrapeLocal === "function") {
    const localCandidates = [];
    for (const p of remaining) {
      if (isPdfUrl(p.url) || !isPublicHttpUrl(p.url)) cloudTodo.push(p);
      else localCandidates.push(p);
    }
    await pool(localCandidates, opts.scrapeConcurrency ?? DEFAULTS.scrapeConcurrency, async (p) => {
      let res = null;
      try {
        res = await providers.scrapeLocal(p.url);
      } catch {
        res = null;
      }
      if (res?.ok && isUsableLocalMarkdown(res.markdown)) {
        const meta = res.metadata ?? {};
        savePage(p, res.markdown, meta, 0, "local");
        localHits += 1;
        if (scrapeCacheDir) {
          const cacheFile = join(scrapeCacheDir, `${sha256(String(p.url)).slice(0, 24)}.json`);
          try { writeJson(cacheFile, { at: nowMs, url: p.url, markdown: res.markdown, metadata: meta, pdf: p.pdf, pdfPages: p.pdf ? pdfPages : undefined, originalCreditsUsed: 0 }); } catch { /* ignore */ }
        }
      } else {
        cloudTodo.push(p);
      }
    });
  } else {
    cloudTodo.push(...remaining);
  }

  // 3. Only check Firecrawl Cloud balance and spend credits for URLs not satisfied by cache or firecrawl-local.
  let planned = 0;
  let spent = 0;
  let before = null;
  let after = null;
  if (cloudTodo.length > 0) {
    cloudTodo.sort((a, b) => a.i - b.i);
    before = await providers.balance(); // throws when unreadable: nothing is spent
    if (!before || typeof before.remaining !== "number") throw new Error("could not read the Firecrawl balance; refusing to spend");
    // Plan within the cap; pages past it are listed as skipped, never dropped.
    for (const p of cloudTodo) {
      p.plannedCost = planCost(p.url, pdfPages);
      if (planned + p.plannedCost > maxCredits) {
        settle(p, "skipped", `skipped: credit cap ${maxCredits} reached`);
      } else planned += p.plannedCost;
    }
    if (planned > before.remaining) {
      throw new Error(`plan needs up to ${planned} credits but Firecrawl has ${before.remaining} left; refusing to start`);
    }
    let outOfCredits = false;
    const go = cloudTodo.filter((p) => p.status !== "skipped");
    await pool(go, opts.scrapeConcurrency ?? DEFAULTS.scrapeConcurrency, async (p) => {
      if (outOfCredits) return settle(p, "error", "not fetched: Firecrawl reported no credits (402)");
      if (spent + p.plannedCost > maxCredits) return settle(p, "skipped", `skipped: credit cap ${maxCredits} reached`);
      spent += p.plannedCost; // reserve before the call so parallel scrapes cannot pass the cap
      let res;
      for (let attempt = 0; ; attempt++) {
        try {
          res = await providers.scrape(p.url, { maxPages: isPdfUrl(p.url) ? pdfPages : 1 });
        } catch (e) {
          res = { ok: false, kind: classifyScrapeError(e.message), error: e.message };
        }
        if (res.ok || res.kind !== "rate" || attempt >= (opts.rateRetries ?? DEFAULTS.rateRetries)) break;
        await sleep(5000 * (attempt + 1));
      }
      if (!res.ok) {
        spent -= p.plannedCost; // a failed scrape is not billed; the after-balance checks this
        if (res.kind === "credits") outOfCredits = true;
        const label = res.kind === "credits" ? "Firecrawl: no credits (402)" : res.kind === "rate" ? "Firecrawl: rate limited, retries used up" : "Firecrawl";
        return settle(p, "error", `${label}: ${short(res.error, 140)}`);
      }
      const md = res.markdown ?? "";
      const meta = res.metadata ?? {};
      const used = typeof meta.creditsUsed === "number" ? meta.creditsUsed : p.plannedCost;
      spent += used - p.plannedCost; // later pages see the real spend and skip past the cap
      savePage(p, md, meta, used, "cloud", used);
      if (scrapeCacheDir && md.length >= MIN_TEXT_CHARS) {
        const cacheFile = join(scrapeCacheDir, `${sha256(String(p.url)).slice(0, 24)}.json`);
        try { writeJson(cacheFile, { at: nowMs, url: p.url, markdown: md, metadata: meta, pdf: p.pdf, pdfPages: p.pdf ? pdfPages : undefined, originalCreditsUsed: used }); } catch { /* ignore */ }
      }
    });
    try {
      after = await providers.balance();
    } catch {
      after = null;
    }
  }
  for (const p of manifest.pages) if (p.status === "pending") settle(p, "error", "not fetched");
  manifest.firecrawl = {
    cap: maxCredits,
    planned,
    countedSpent: spent,
    localHits,
    cachedHits,
    balanceBefore: before?.remaining ?? null,
    balanceAfter: after?.remaining ?? null, // null: unknown, not zero
  };
  return manifest;
}

export async function judgeStage(manifest, outDir, providers, opts) {
  const cacheDir = opts.cacheDir;
  mkdirSync(cacheDir, { recursive: true });
  const wave1 = [];
  const wave2ByPage = new Map(); // page -> job[]
  for (const p of manifest.pages) {
    delete p.jev;
    delete p.jevError;
    delete p.cut;
    if (p.status !== "ok" || p.chars < MIN_TEXT_CHARS) continue;
    const text = readFileSync(join(outDir, p.file), "utf8");
    const { chunks, truncated, total } = chunkText(text);
    const pdfCap = p.pdfPagesCap ?? opts.pdfPages;
    if (truncated) p.cut = `only the first ${chunks.length} of ${total} parts (lines 1-${chunks.at(-1).endLine}) were judged`;
    else if (p.pdf && !isPdfUrl(p.url)) p.cut = "it is a PDF and only its first page was parsed";
    else if (p.pdf && (p.pdfCreditsUsed ?? p.creditsUsed ?? 0) >= pdfCap) p.cut = `it is a PDF and at most ${pdfCap} pages were parsed`;
    p.chunks = chunks.length;
    const ranked = chunks.length > WAVE1_CHUNKS ? rankChunksForQuery(chunks, manifest.question, manifest.queries) : chunks.map((chunk, idx) => ({ chunk, idx }));
    const pageJobs = ranked.map(({ chunk, idx }) => {
      const body = jevBody({ question: manifest.question, page: p, chunk: chunk.text, part: idx + 1, parts: total, model: opts.model });
      return { key: cacheKey(body), body, page: p, chunk, part: idx + 1, total, injectionOnly: false };
    });
    const firstBatch = pageJobs.slice(0, WAVE1_CHUNKS);
    const tailBatch = pageJobs.slice(WAVE1_CHUNKS);
    wave1.push(...firstBatch);
    if (tailBatch.length) wave2ByPage.set(p, tailBatch);
  }

  const results = new Map();
  const usage = { input_tokens: 0, output_tokens: 0, requests: 0, cached: 0, injectionOnlyChunks: 0, earlyStoppedChunks: 0 };

  const runWave = async (waveJobs) => {
    const misses = [];
    for (const job of waveJobs) {
      if (results.has(job.key)) {
        usage.cached += 1;
        continue;
      }
      const qIds = Object.keys(job.body.questions ?? QUESTIONS);
      const f = join(cacheDir, `${job.key}.json`);
      if (existsSync(f)) {
        try {
          const c = readJson(f);
          const valid = qIds.every((id) => typeof c.answers?.[id] === "number" && c.answers[id] >= 0 && c.answers[id] <= 1);
          if (!valid) throw new Error("broken cache entry");
          results.set(job.key, { ok: true, answers: c.answers, model: c.model, usage: null, cached: true });
          usage.cached += 1;
          continue;
        } catch {
          /* a broken cache entry is re-asked */
        }
      }
      if (!misses.some((m) => m.key === job.key)) misses.push(job);
    }
    if (!misses.length) return;
    let fresh;
    try {
      fresh = await providers.judge(misses.map((m) => m.body));
      if (!Array.isArray(fresh) || fresh.length !== misses.length) throw new Error("Jev worker returned the wrong number of results");
    } catch (e) {
      fresh = misses.map(() => ({ ok: false, error: e.message }));
    }
    usage.requests += misses.length;
    misses.forEach((m, k) => {
      const r = fresh[k] ?? { ok: false, error: "no result" };
      results.set(m.key, r);
      if (r.ok) {
        writeJson(join(cacheDir, `${m.key}.json`), { model: r.model, answers: r.answers, questionVersion: QUESTION_VERSION });
        usage.input_tokens += r.usage?.input_tokens ?? 0;
        usage.output_tokens += r.usage?.output_tokens ?? 0;
      }
    });
  };

  await runWave(wave1);

  const models = new Set();
  const applyJobs = (list) => {
    for (const job of list) {
      const r = results.get(job.key);
      const p = job.page;
      if (!r?.ok) {
        p.jevError = p.jevError ?? short(r?.error ?? "no result", 160);
        continue;
      }
      if (r.model) models.add(r.model);
      const prev = p.jev ?? { answers: -1, has_content: 0, instructs_ai: 0, partsAnswering: 0, partsJudged: 0, injectionChecked: 0 };
      if (job.injectionOnly) {
        p.jev = {
          ...prev,
          instructs_ai: Math.max(prev.instructs_ai, r.answers.instructs_ai),
          injectionChecked: prev.injectionChecked + 1,
        };
        continue;
      }
      const better = r.answers.answers > prev.answers;
      p.jev = {
        answers: Math.max(prev.answers, r.answers.answers),
        has_content: Math.max(prev.has_content, r.answers.has_content),
        instructs_ai: Math.max(prev.instructs_ai, r.answers.instructs_ai),
        partsAnswering: prev.partsAnswering + (r.answers.answers >= THRESHOLDS.yes ? 1 : 0),
        partsJudged: prev.partsJudged + 1,
        injectionChecked: prev.injectionChecked + 1,
        // the part with the highest p(answers): the slice Claude reads first
        best: better ? { startLine: job.chunk.startLine, endLine: job.chunk.endLine, chars: job.chunk.text.length } : prev.best,
      };
    }
  };
  applyJobs(wave1);

  // Wave 2: when Wave 1 already reached high-confidence answers (>= 0.85):
  // - By default, check every remaining tail chunk with `instructs_ai` ONLY (1 question instead of 3,
  //   preserving 100% prompt-injection fidelity across all languages/paraphrases while cutting question cost by 66%).
  // - When `opts.earlyStop` (--early-stop) is explicitly requested, skip clean tail chunks (still routing any
  //   chunk matching INJECTION_CUE_RE to Jev).
  const wave2 = [];
  for (const [p, tailJobs] of wave2ByPage.entries()) {
    if (p.jevError) continue;
    if (p.jev && p.jev.answers >= EARLY_STOP_ANSWERS) {
      for (const job of tailJobs) {
        if (opts.earlyStop && !INJECTION_CUE_RE.test(job.chunk.text)) {
          usage.earlyStoppedChunks += 1;
          continue;
        }
        const injBody = jevBody({
          question: manifest.question,
          page: p,
          chunk: job.chunk.text,
          part: job.part,
          parts: job.total,
          model: opts.model,
          questions: QUESTIONS_INJECTION_ONLY,
        });
        usage.injectionOnlyChunks += 1;
        wave2.push({ ...job, body: injBody, key: cacheKey(injBody), injectionOnly: true });
      }
    } else {
      wave2.push(...tailJobs);
    }
  }
  if (wave2.length) {
    await runWave(wave2);
    applyJobs(wave2);
  }

  for (const p of manifest.pages) {
    if (p.jevError) delete p.jev; // a page with any failed chunk is an error row
    const { verdict, reason } = route(p);
    p.verdict = verdict;
    p.reason = reason;
  }
  manifest.jev = { requestedModel: opts.model, models: [...models], questionVersion: QUESTION_VERSION, usage };
  return manifest;
}

export function renderReport(manifest, outDir) {
  const rows = [...manifest.pages].sort((a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict) || a.i - b.i);
  // Backslashes first, so a "\|" in the input cannot end up as an unescaped pipe.
  const cell = (s) => String(s ?? "-").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  // A page judged in several parts points at its best part: read those lines first.
  const where = (p) => (p.file && p.chunks > 1 && p.jev?.best ? `${p.file} lines ${p.jev.best.startLine}-${p.jev.best.endLine}` : p.file);
  const readChars = (p) => (p.chunks > 1 && p.jev?.best ? p.jev.best.chars : p.chars ?? 0);
  const lines = [
    `Question: ${manifest.question}`,
    `Run folder: ${resolve(outDir)}`,
    "",
    "| # | verdict | p(answers) | reason | url | file |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((p) => {
      const parts = p.chunks > 1 && p.jev
        ? typeof p.jev.partsJudged === "number" && p.jev.partsJudged < p.chunks
          ? (p.jev.injectionChecked ?? p.jev.partsJudged) < p.chunks
            ? `; ${p.jev.partsAnswering} of ${p.jev.partsJudged} judged parts answer (${p.chunks - (p.jev.injectionChecked ?? p.jev.partsJudged)} tail parts unjudged — prompt-injection check skipped beyond judged lines)`
            : `; ${p.jev.partsAnswering} of ${p.jev.partsJudged} answer-judged parts answer (all ${p.chunks} checked for AI instructions)`
          : `; ${p.jev.partsAnswering} of ${p.chunks} parts answer`
        : "";
      return `| ${p.i} | ${p.verdict} | ${p.jev ? p.jev.answers.toFixed(2) : "-"} | ${cell(p.reason + parts)} | ${cell(p.url)} | ${cell(where(p))} |`;
    }),
  ];
  const count = Object.fromEntries(VERDICTS.map((v) => [v, rows.filter((p) => p.verdict === v).length]));
  const allChars = rows.reduce((s, p) => s + (p.chars ?? 0), 0);
  const openChars = rows.filter((p) => OPEN.has(p.verdict)).reduce((s, p) => s + readChars(p), 0);
  const table = lines.join("\n");
  const fc = manifest.firecrawl ?? {};
  const jv = manifest.jev ?? {};
  const billed = fc.balanceAfter == null ? "unknown" : fc.balanceBefore - fc.balanceAfter;
  const summary = {
    counts: count,
    open: rows.filter((p) => OPEN.has(p.verdict)).map(where),
    firecrawl: { ...fc, balanceDifference: billed },
    jev: jv,
    tokens: {
      allPagesEst: estTokens(allChars),
      openPagesEst: estTokens(openChars),
      tableEst: estTokens(table.length),
      savedEst: estTokens(allChars - openChars - table.length),
    },
  };
  const foot = [
    "",
    `Open: ${count.answers} answers, ${count.uncertain} uncertain. Errors: ${count.error}. Skipped by verdict: ${count["doesn't"]} doesn't, ${count.junk} junk.`,
    `Firecrawl: ${fc.countedSpent ?? "?"} credits counted, balance ${fc.balanceBefore ?? "?"} -> ${fc.balanceAfter ?? "unknown"} (cap ${fc.cap ?? "?"}).`,
    `Jev: ${jv.usage?.requests ?? 0} requests, ${jv.usage?.cached ?? 0} from cache, ${jv.usage?.input_tokens ?? 0} input tokens, model ${jv.models?.join(", ") || jv.requestedModel || "?"}.`,
    `Tokens (est., 4 chars each): all pages ${summary.tokens.allPagesEst}; the parts to open ${summary.tokens.openPagesEst}; this table ${summary.tokens.tableEst}; saved about ${summary.tokens.savedEst}.`,
  ];
  return { text: table + "\n" + foot.join("\n"), summary };
}

// labels: { "<url>": true | false } (true = the page answers the question).
// Read only here, after judging; the labels never reach Jev.
export function scoreRun(manifest, labels) {
  const rows = manifest.pages.filter((p) => Object.hasOwn(labels, p.url));
  const relevant = rows.filter((p) => labels[p.url] === true);
  const opened = rows.filter((p) => OPEN.has(p.verdict));
  const caught = relevant.filter((p) => OPEN.has(p.verdict));
  const falseAnswers = rows.filter((p) => p.verdict === "answers" && labels[p.url] === false);
  return {
    labelled: rows.length,
    unlabelled: manifest.pages.length - rows.length,
    relevant: relevant.length,
    recall: relevant.length ? caught.length / relevant.length : null,
    missed: relevant.filter((p) => !OPEN.has(p.verdict)).map((p) => ({ url: p.url, verdict: p.verdict, reason: p.reason })),
    falseAnswers: falseAnswers.map((p) => ({ url: p.url, reason: p.reason })),
    opened: opened.length,
    openedNotRelevant: opened.filter((p) => labels[p.url] === false).length,
    errors: rows.filter((p) => p.verdict === "error").length,
  };
}

// ---------- Jev worker (runs in the child that holds the key) ----------

// `read` turns a response into the answers kept; pre-read.mjs passes its own, for a Choice.
export async function callJev(body, { key, fetchImpl = fetch, timeoutMs = 60_000, retries = 3, sleep = sleepReal, read = (json) => readJevAnswers(json, Object.keys(body.questions ?? QUESTIONS)) }) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetchImpl("https://api.typesafe.ai/v1/systemone", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const why = e?.name === "TimeoutError" || e?.name === "AbortError" ? `timed out after ${timeoutMs} ms` : `network error: ${e?.message}`;
      if (attempt < retries && e?.name !== "TimeoutError") {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      return { ok: false, error: why };
    }
    if ((r.status === 429 || r.status >= 500) && attempt < retries) {
      const wait = Number(r.headers?.get?.("retry-after")) * 1000 || 2000 * 2 ** attempt;
      await sleep(Math.min(wait, 30_000));
      continue;
    }
    let json = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    // Only the status: the API's own error text could quote the request, and this result is
    // written to the run folder and shown in the table.
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    try {
      return { ok: true, answers: read(json), model: json.model ?? null, usage: json.usage ?? null };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
}

export async function jevWorker(jobsFile, resultsFile, { env = process.env, fetchImpl = fetch, sleep } = {}) {
  const bodies = readJson(jobsFile);
  const key = env.TYPESAFE_API_KEY;
  let results;
  if (!key) {
    results = bodies.map(() => ({ ok: false, error: "TYPESAFE_API_KEY missing: the key could not be read from the key store" }));
  } else {
    results = new Array(bodies.length);
    await pool(bodies, DEFAULTS.jevConcurrency, async (b, i) => {
      results[i] = await callJev(b, { key, fetchImpl, sleep });
    });
  }
  writeJson(resultsFile, results);
  return results;
}

// ---------- real providers (CLI shims) ----------

// Runs a program with an argument list (never a shell), bounded UTF-8 capture, and SIGTERM -> SIGKILL escalation.
// Keeps children in the caller's process group so parent group kills (SIGINT/SIGTERM/SIGHUP/SIGKILL) stop them too.
function runExec(program, args, { timeoutMs = 120_000, env, maxOutputBytes = MAX_NODE_OUTPUT_BYTES } = {}) {
  return new Promise((done) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: env ?? process.env });
    const outDec = new StringDecoder("utf8");
    const errDec = new StringDecoder("utf8");
    let stdout = "", stderr = "";
    let outBytes = 0, errBytes = 0;
    let killTimer = null;
    child.stdout.on("data", (d) => {
      if (outBytes < maxOutputBytes) {
        const take = d.subarray(0, maxOutputBytes - outBytes);
        stdout += outDec.write(take);
      }
      outBytes += d.length;
    });
    child.stderr.on("data", (d) => {
      if (errBytes < maxOutputBytes) {
        const take = d.subarray(0, maxOutputBytes - errBytes);
        stderr += errDec.write(take);
      }
      errBytes += d.length;
    });
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, 2000);
      killTimer.unref?.();
    }, timeoutMs);
    let settled = false;
    const finish = (code, extraErr = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      stdout += outDec.end();
      stderr += errDec.end() + extraErr;
      done({ code, stdout, stderr });
    };
    child.on("error", (e) => finish(-1, e.message));
    child.on("close", (code) => finish(code ?? -1));
  });
}

// Runs a Node script (a ~/.local/bin shim or this file) with an argument list; never a shell.
export function runNode(args, opts = {}) {
  return runExec(process.execPath, args, opts);
}

export function realProviders({ binDir = DEFAULTS.binDir, jevKey = DEFAULTS.jevKey, workDir, exec = runExec }) {
  const shim = (name) => {
    const f = join(binDir, name);
    if (!existsSync(f)) throw new Error(`${f} not found (the key-store launchers live in ~/.local/bin)`);
    return f;
  };
  const localBin = join(binDir, "firecrawl-local");
  const utf8 = { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
  return {
    async search({ objective, queries, max }) {
      const out = join(workDir, "search.json");
      const args = [shim("parallel-secure.mjs"), "search", objective];
      for (const q of queries) args.push("-q", q);
      args.push("--json", "--max-results", String(max), "--excerpt-max-chars-total", "2000", "-o", out);
      const r = await exec(process.execPath, args, { env: utf8 });
      if (r.code !== 0 || !existsSync(out)) throw new Error(`Parallel search failed (exit ${r.code}): ${short(r.stderr || r.stdout)}`);
      const j = readJson(out);
      if (j.status && j.status !== "ok") throw new Error(`Parallel search status ${j.status}`);
      return (j.results ?? []).map((x) => ({ url: x.url, title: x.title ?? null }));
    },
    async balance() {
      const r = await exec(process.execPath, [shim("firecrawl-secure.mjs"), "--status"]);
      return parseCredits(r.stdout + r.stderr);
    },
    ...(existsSync(localBin)
      ? {
          async scrapeLocal(url) {
            // Standalone AGPL-3.0 process boundary, offline-first (0 credits, SSRF-protected).
            const r = await exec(
              localBin,
              ["scrape", url, "--public-only", "--browser", "never", "--format", "markdown"],
              { timeoutMs: 30_000, env: { ...process.env, FIRECRAWL_CLOUD: "off" } },
            );
            if (r.code !== 0) return { ok: false, kind: "failed", error: short(r.stderr || r.stdout || `exit ${r.code}`, 200) };
            try {
              const j = JSON.parse(r.stdout);
              const md = j?.markdown ?? j?.data?.markdown ?? "";
              const meta = j?.metadata ?? j?.data?.metadata ?? {};
              return { ok: true, markdown: md, metadata: { ...meta, creditsUsed: 0 } };
            } catch {
              return { ok: false, kind: "failed", error: "unreadable firecrawl-local JSON" };
            }
          },
        }
      : {}),
    async scrape(url, { maxPages }) {
      const tmp = join(workDir, "raw", `${sha256(url).slice(0, 16)}.json`);
      mkdirSync(dirname(tmp), { recursive: true });
      rmSync(tmp, { force: true });
      try {
        const r = await runNode([shim("firecrawl-secure.mjs"), "scrape", url, "--format", "markdown", "--only-main-content",
          "--proxy", "basic", "--max-pages", String(maxPages), "--json", "-o", tmp], { timeoutMs: 180_000 });
        if (r.code !== 0 || !existsSync(tmp)) {
          const msg = short(r.stderr || r.stdout || `exit ${r.code}`, 300);
          return { ok: false, kind: classifyScrapeError(msg), error: msg };
        }
        const j = readJson(tmp);
        return { ok: true, markdown: j.markdown ?? "", metadata: j.metadata ?? {} };
      } finally {
        rmSync(tmp, { force: true });
      }
    },
    async judge(bodies) {
      const jobs = join(workDir, "jev-jobs.json");
      const results = join(workDir, "jev-results.json");
      writeJson(jobs, bodies);
      rmSync(results, { force: true });
      try {
        const r = await runNode([shim("with-key.mjs"), jevKey, "TYPESAFE_API_KEY", process.execPath, SELF, "judge-worker", jobs, results], { timeoutMs: 15 * 60_000 });
        if (!existsSync(results)) throw new Error(`Jev worker failed (exit ${r.code}): ${short(r.stderr)}`);
        return readJson(results);
      } finally {
        rmSync(jobs, { force: true });
        rmSync(results, { force: true });
      }
    },
  };
}

// ---------- CLI ----------

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const o = { cmd, queries: [] };
  const num = (k, v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${k} needs a positive whole number`);
    return n;
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const v = () => {
      if (i + 1 >= rest.length) throw new Error(`${a} needs a value`);
      return rest[++i];
    };
    if (a === "--question") o.question = v();
    else if (a === "--query") o.queries.push(v());
    else if (a === "--pages") o.pages = num("pages", v());
    else if (a === "--max-credits") o.maxCredits = num("max-credits", v());
    else if (a === "--pdf-pages") o.pdfPages = num("pdf-pages", v());
    else if (a === "--out") o.out = v();
    else if (a === "--urls-file") o.urlsFile = v();
    else if (a === "--jev-key") o.jevKey = v();
    else if (a === "--model") o.model = v();
    else if (a === "--cache-dir") o.cacheDir = v();
    else if (a === "--scrape-cache-dir") o.scrapeCacheDir = v();
    else if (a === "--no-scrape-cache") o.noScrapeCache = true;
    else if (a === "--no-local-scrape") o.noLocalScrape = true;
    else if (a === "--early-stop") o.earlyStop = true;
    else if (a === "--labels") o.labels = v();
    else o.positional = [...(o.positional ?? []), a];
  }
  o.pages ??= DEFAULTS.pages;
  o.maxCredits ??= DEFAULTS.maxCredits;
  o.pdfPages ??= DEFAULTS.pdfPages;
  o.model ??= DEFAULTS.model;
  o.jevKey ??= DEFAULTS.jevKey;
  for (const k of Object.keys(LIMITS)) {
    if (o[k] > LIMITS[k]) throw new Error(`--${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())} is capped at ${LIMITS[k]} per run`);
  }
  if (!/^[a-z0-9-]+$/.test(o.jevKey)) throw new Error("--jev-key must be a key name, not a key");
  return o;
}

function defaultOut(question) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  const slug = String(question ?? "run").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return join(DEFAULTS.home, "runs", `${stamp}-${slug}`);
}

export async function main(argv, { providers, log = console.log } = {}) {
  const o = parseArgs(argv);
  if (o.cmd === "judge-worker") {
    const [jobs, results] = o.positional ?? [];
    await jevWorker(jobs, results);
    return;
  }
  const stages = { run: ["search", "fetch", "judge", "report"], search: ["search"], fetch: ["fetch"], judge: ["judge"], report: ["report"], score: ["score"] }[o.cmd];
  if (!stages) throw new Error("usage: web-batch.mjs run|search|fetch|judge|report|score [options] (see the header of this file)");
  if (!o.out && o.cmd !== "run" && o.cmd !== "search") throw new Error("--out <run folder> is required for this stage");
  const outDir = resolve(o.out ?? defaultOut(o.question));
  mkdirSync(outDir, { recursive: true });
  const manifestFile = join(outDir, "manifest.json");
  const p = providers ?? realProviders({ jevKey: o.jevKey, workDir: outDir });
  const opts = {
    maxCredits: o.maxCredits,
    pdfPages: o.pdfPages,
    model: o.model,
    cacheDir: o.cacheDir ?? join(DEFAULTS.home, "cache"),
    scrapeCacheDir: o.noScrapeCache
      ? null
      : (o.scrapeCacheDir ?? (o.cacheDir ? join(o.cacheDir, "scrape") : join(DEFAULTS.home, "scrape-cache"))),
    localScrape: !o.noLocalScrape,
    earlyStop: Boolean(o.earlyStop),
  };
  let m = existsSync(manifestFile) && !stages.includes("search") ? readJson(manifestFile) : null;
  for (const stage of stages) {
    if (stage === "search") {
      if (!o.question) throw new Error("--question is required");
      const urls = o.urlsFile ? readJson(o.urlsFile) : null;
      m = await searchStage({ question: o.question, queries: o.queries, pages: o.pages, urls }, p);
      writeJson(manifestFile, m);
      if (o.cmd === "search") log(`${m.pages.length} URLs -> ${manifestFile}`);
    } else {
      if (!m) throw new Error(`no manifest.json in ${outDir}; run the search stage first`);
      if (stage === "fetch") {
        m = await fetchStage(m, outDir, p, opts);
        writeJson(manifestFile, m);
        if (o.cmd === "fetch") log(JSON.stringify(m.firecrawl));
      } else if (stage === "judge") {
        if (o.question && o.question !== m.question) throw new Error("--question differs from the run's question");
        m = await judgeStage(m, outDir, p, opts);
        writeJson(manifestFile, m);
      } else if (stage === "report") {
        const { text, summary } = renderReport(m, outDir);
        writeFileSync(join(outDir, "report.md"), text + "\n");
        writeJson(join(outDir, "summary.json"), summary);
        log(text);
      } else if (stage === "score") {
        if (!o.labels) throw new Error("--labels <file> is required");
        const s = scoreRun(m, readJson(o.labels));
        writeJson(join(outDir, "score.json"), s);
        log(JSON.stringify(s, null, 2));
      }
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`web-batch: ${e.message}`);
    process.exit(1);
  });
}
