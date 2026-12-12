#!/usr/bin/env node
// Deterministic approved-copy check for rendered HTML pages (zero dependencies, Node >=24).
//
// Verifies two invariants on every configured route (from a live/preview --url or static --dir):
//   1. Every visible text block, accessible/visible attribute (alt, aria-label, title, placeholder,
//      SVG title/desc), and document <title> matches the approved copy corpus for that page.
//   2. Every required copy string for that page appears as a whole word or phrase somewhere on the
//      page (including hidden status messages and <template> content, excluding live-data subtrees).
//
// Usage:
//   node approved-copy-check.mjs --config <path> --url <base> [--routes /a,/b] [--out dir] [--year YYYY] [--json]
//   node approved-copy-check.mjs --config <path> --dir <dist> [--routes /a,/b] [--out dir] [--year YYYY] [--json]
//
// Exit codes:
//   0 = all checked routes passed
//   1 = at least one route has unexpected (unapproved) or missing required copy
//   2 = check could not complete (bad CLI/config, unreachable URL, redirect elsewhere, unexpected
//       HTTP status, non-HTML, empty render, symlink/path-escape, oversized file, invalid UTF-8, report write error)
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const CHECK_NAME = "approved-copy";
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_HTML_BYTES = 5 * 1024 * 1024;
export const MAX_ROUTES = 500;
export const MAX_PARSE_DEPTH = 256;
export const MAX_NUMBERED_ITEMS = 200;
export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_LISTED = 50;

export const MATCH_MODES = Object.freeze(["exact", "whole-phrase", "substring"]);
export const DEFAULT_ATTRIBUTE_KINDS = Object.freeze(["alt", "aria-label", "title", "placeholder"]);
export const DEFAULT_SKIP_ATTRS = Object.freeze(["data-live-content"]);
export const DEFAULT_OMIT_HEADINGS = Object.freeze(["Omitted", "Excluded", "Notes"]);
const ALLOWED_HTML_MIMES = new Set(["text/html", "application/xhtml+xml"]);

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const WORD_CHARACTER = /[\p{L}\p{N}\p{M}]/u;
const QUOTE_CHAR_SET = new Set(['"', "“", "”"]);
const COPYRIGHT_YEAR_RE = /(©\s*)\d{4}\b/;

const USAGE = `Usage:
  node approved-copy-check.mjs --config <path> --url <base> [--routes /a,/b] [--out dir] [--year YYYY] [--json]
  node approved-copy-check.mjs --config <path> --dir <dist> [--routes /a,/b] [--out dir] [--year YYYY] [--json]`;

// ---------------------------------------------------------------------------------------------
// Safe filesystem helpers (O_NOFOLLOW, bounded reads, path confinement, atomic report writes).

function isWithinBase(baseDir, candidate) {
  const rel = path.relative(baseDir, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function trustedStartAnchor(resolvedTarget) {
  const candidates = [process.cwd(), tmpdir()].map((p) => path.resolve(p));
  let best = path.parse(resolvedTarget).root;
  for (const anchor of candidates) {
    if (isWithinBase(anchor, resolvedTarget) && anchor.length > best.length) {
      best = anchor;
    }
  }
  return best;
}

/**
 * Verifies no existing path segment from `anchorDir` (or a trusted OS root anchor) down to
 * `targetPath` is a symlink. When `allowMissing` is true, stops once a non-existent segment is hit.
 */
function assertNoSymlinkSegments(anchorDir, targetPath, { allowMissing = false } = {}) {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedAnchor = anchorDir ? path.resolve(anchorDir) : trustedStartAnchor(resolvedTarget);
  if (anchorDir && !isWithinBase(resolvedAnchor, resolvedTarget)) {
    throw new Error(`Path escapes base directory: ${targetPath}`);
  }
  if (anchorDir) {
    const anchorStat = lstatSync(resolvedAnchor);
    if (anchorStat.isSymbolicLink() || !anchorStat.isDirectory()) {
      throw new Error(`Base directory must be a real directory (not a symlink): ${resolvedAnchor}`);
    }
  }
  const rel = path.relative(resolvedAnchor, resolvedTarget);
  if (!rel) return;
  let cur = resolvedAnchor;
  const parts = rel.split(path.sep);
  for (let idx = 0; idx < parts.length; idx++) {
    cur = path.join(cur, parts[idx]);
    let st;
    try {
      st = lstatSync(cur);
    } catch (err) {
      if (allowMissing && err?.code === "ENOENT") return;
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to follow symbolic link: ${cur}`);
    }
    if (idx < parts.length - 1 && !st.isDirectory()) {
      if (allowMissing) throw new Error(`Parent path is not a directory: ${cur}`);
      const enotdir = Object.assign(new Error(`Parent path is not a directory: ${cur}`), { code: "ENOTDIR" });
      throw enotdir;
    }
  }
}

export function readBoundedRegularFile(filePath, { baseDir = null, maxBytes = MAX_FILE_BYTES } = {}) {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) {
    throw new Error("Invalid file path.");
  }
  const resolved = baseDir ? path.resolve(baseDir, filePath) : path.resolve(filePath);
  assertNoSymlinkSegments(baseDir, resolved, { allowMissing: false });

  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = openSync(resolved, flags);
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Path is not a regular file: ${resolved}`);
    }
    if (st.size > maxBytes) {
      throw new Error(`File exceeds ${maxBytes} byte limit: ${resolved}`);
    }
    const chunks = [];
    let total = 0;
    const chunkSize = Math.min(65_536, maxBytes + 1);
    const buf = Buffer.allocUnsafe(chunkSize);
    while (true) {
      const n = readSync(fd, buf, 0, Math.min(chunkSize, maxBytes + 1 - total), null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new Error(`File exceeds ${maxBytes} byte limit: ${resolved}`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return UTF8_STRICT.decode(Buffer.concat(chunks, total));
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function ensureRealDirChain(dirPath) {
  const resolvedDir = path.resolve(dirPath);
  const anchor = trustedStartAnchor(resolvedDir);
  assertNoSymlinkSegments(null, resolvedDir, { allowMissing: true });
  const rel = path.relative(anchor, resolvedDir);
  let cur = anchor;
  if (rel) {
    for (const part of rel.split(path.sep)) {
      cur = path.join(cur, part);
      let st;
      try {
        st = lstatSync(cur);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
        mkdirSync(cur);
        st = lstatSync(cur);
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error(`Output directory must be a real directory (not a symlink): ${cur}`);
      }
    }
  }
  const finalStat = lstatSync(resolvedDir);
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new Error(`Output directory must be a real directory (not a symlink): ${resolvedDir}`);
  }
  return resolvedDir;
}

function writeFileAtomicSafe(dirPath, fileName, content) {
  const resolvedDir = ensureRealDirChain(dirPath);
  const targetPath = path.join(resolvedDir, fileName);
  try {
    const targetStat = lstatSync(targetPath);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new Error(`Refusing to overwrite non-regular output path: ${targetPath}`);
    }
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  const tempPath = path.join(resolvedDir, `.${fileName}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = openSync(tempPath, flags, 0o644);
    const data = Buffer.from(content, "utf8");
    let offset = 0;
    while (offset < data.length) {
      offset += writeSync(fd, data, offset, data.length - offset);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, targetPath);
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
    try { unlinkSync(tempPath); } catch { /* ignore */ }
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Text normalization and HTML tokenizer / extractor.

function stripOuterQuotesLinear(text) {
  let start = 0;
  let end = text.length;
  while (start < end && QUOTE_CHAR_SET.has(text[start])) start++;
  while (end > start && QUOTE_CHAR_SET.has(text[end - 1])) end--;
  // Preserve quote-only strings verbatim so stray `"` never collapses to "" and bypasses checks.
  return start === end ? text : text.slice(start, end);
}

/** NFC-normalizes, collapses whitespace/NBSP, and trims outer straight or curly double quotes. */
export function normalize(text) {
  const collapsed = String(text ?? "")
    .normalize("NFC")
    .replace(/\u00a0/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!collapsed) return "";
  const stripped = stripOuterQuotesLinear(collapsed).trim();
  return stripped || collapsed;
}

const unique = (list) => [...new Set(list)];

// HTML 4 Latin-1 entities (code points 160..255 in order).
const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const NAMED_ENTITIES = Object.freeze({
  ...Object.fromEntries(LATIN1.map((name, index) => [name, String.fromCharCode(160 + index)])),
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", trade: "™",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  rarr: "→", larr: "←", uarr: "↑", darr: "↓", euro: "€",
  ensp: String.fromCharCode(0x2002), emsp: String.fromCharCode(0x2003), thinsp: String.fromCharCode(0x2009),
  zwnj: String.fromCharCode(0x200c), zwj: String.fromCharCode(0x200d),
});

/** Decodes HTML character references in a single pass; unknown or invalid references stay verbatim. */
export function decodeEntities(text) {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g, (match, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : match;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
  });
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW_TEXT = new Set(["script", "style"]);
const RCDATA = new Set(["title", "textarea"]);
const RAW_TEXT_END = Object.freeze(Object.assign(Object.create(null), {
  script: /<\/script[\s>]/gi,
  style: /<\/style[\s>]/gi,
  title: /<\/title[\s>]/gi,
  textarea: /<\/textarea[\s>]/gi,
}));
const CLOSES_P = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "menu",
  "nav", "ol", "p", "pre", "section", "table", "ul",
]);
const IMPLIED_CLOSE = Object.freeze(Object.assign(Object.create(null), {
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  option: ["option"],
  tr: ["td", "th", "tr"],
  td: ["td", "th"],
  th: ["td", "th"],
}));

const START_TAG = /<([A-Za-z][^\s/<>]*)/y;
// Disjoint separator [\s/] and [^<>]* stop at the next '<', preventing O(N^2) scans on unclosed `</a </a ...`.
const END_TAG = /<\/([A-Za-z][^\s/<>]*)(?:[\s/][^<>]*)?>/y;
const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;

const makeElement = (tag, attrs, parent, depth) => ({ tag, attrs, children: [], parent, depth });
const pushText = (parent, text) => {
  if (!text) return;
  const decoded = decodeEntities(text);
  const last = parent.children[parent.children.length - 1];
  if (last && last.text !== undefined) last.text += decoded;
  else parent.children.push({ text: decoded });
};

/** Lightweight, depth-bounded HTML tokenizer building a DOM-like tree for deterministic text extraction. */
export function parseHtml(html, { maxDepth = MAX_PARSE_DEPTH } = {}) {
  const safeMaxDepth = Math.max(1, Number.isFinite(Number(maxDepth)) ? Math.floor(Number(maxDepth)) : MAX_PARSE_DEPTH);
  const src = String(html ?? "");
  const root = makeElement("#root", {}, null, 0);
  let current = root;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      pushText(current, src.slice(i));
      break;
    }
    pushText(current, src.slice(i, lt));
    i = lt;

    if (src.startsWith("<!--", i)) {
      // Handle HTML5 abrupt-closing empty comments `<!-->` and `<!--->`.
      if (src[i + 4] === ">") {
        i += 5;
        continue;
      }
      if (src[i + 4] === "-" && src[i + 5] === ">") {
        i += 6;
        continue;
      }
      const end = src.indexOf("-->", i + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = src[i + 1];
    if (next === "!" || next === "?") {
      const end = src.indexOf(">", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (next === "/") {
      END_TAG.lastIndex = i;
      const match = END_TAG.exec(src);
      if (!match) {
        pushText(current, "<");
        i += 1;
        continue;
      }
      const tag = match[1].toLowerCase();
      for (let open = current; open && open !== root; open = open.parent) {
        if (open.tag === tag) {
          current = open.parent;
          break;
        }
      }
      i = END_TAG.lastIndex;
      continue;
    }

    START_TAG.lastIndex = i;
    const open = START_TAG.exec(src);
    if (!open) {
      pushText(current, "<");
      i += 1;
      continue;
    }
    const tag = open[1].toLowerCase();
    const attrs = Object.create(null);
    let selfClosing = false;
    let j = START_TAG.lastIndex;

    while (j < n) {
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] === ">") {
        j++;
        break;
      }
      if (src[j] === "/") {
        if (src[j + 1] === ">") {
          selfClosing = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      ATTRIBUTE.lastIndex = j;
      const attr = ATTRIBUTE.exec(src);
      if (!attr) {
        j++;
        continue;
      }
      const name = attr[1].toLowerCase();
      if (!Object.hasOwn(attrs, name)) {
        attrs[name] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? "");
      }
      j = ATTRIBUTE.lastIndex;
    }
    i = j;

    if (CLOSES_P.has(tag) && current.tag === "p") current = current.parent;
    if (Object.hasOwn(IMPLIED_CLOSE, tag) && IMPLIED_CLOSE[tag].includes(current.tag)) current = current.parent;

    // Depth cap: attach under current.parent without exceeding safeMaxDepth so tree walks cannot stack-overflow.
    const parent = current.depth >= safeMaxDepth && current.parent ? current.parent : current;
    const node = makeElement(tag, attrs, parent, parent.depth + 1);
    parent.children.push(node);

    if (VOID.has(tag) || selfClosing) continue;
    if (RAW_TEXT.has(tag) || RCDATA.has(tag)) {
      const close = RAW_TEXT_END[tag];
      close.lastIndex = i;
      const end = close.exec(src);
      const stop = end ? end.index : n;
      if (RCDATA.has(tag)) pushText(node, src.slice(i, stop));
      const after = end ? src.indexOf(">", stop) : -1;
      i = after === -1 ? n : after + 1;
      continue;
    }
    current = node;
  }
  return root;
}

const INLINE = new Set([
  "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "font", "i", "img", "kbd",
  "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "svg", "text", "time",
  "tspan", "u", "var", "wbr",
]);
const NEVER_READ = new Set(["head", "script", "style", "iframe", "title", "noscript"]);

function hasSkipAttr(node, skipAttrSet) {
  for (const attr of skipAttrSet) {
    if (Object.hasOwn(node.attrs, attr)) return true;
  }
  return false;
}

function isHiddenNode(node) {
  return node.tag === "template" || Object.hasOwn(node.attrs, "hidden") || node.attrs["aria-hidden"] === "true";
}

function isSkipped(node, includeHidden, skipAttrSet) {
  if (NEVER_READ.has(node.tag)) return true;
  if (hasSkipAttr(node, skipAttrSet)) return true;
  if (includeHidden) return false;
  return isHiddenNode(node);
}

function describeNode(node) {
  const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean).slice(0, 2);
  return `${node.tag}${node.attrs.id ? `#${node.attrs.id}` : ""}${classes.map((c) => `.${c}`).join("")}`;
}

function textOf(node) {
  return node.children.map((c) => (c.text !== undefined ? c.text : textOf(c))).join("");
}

function collect(root, includeHidden, { attributeKinds, skipAttrSet }) {
  const blocks = [];
  const attributes = [];
  const state = { run: "", hasNonWs: false, where: "", svg: 0 };
  const ownTextCache = new WeakMap();

  const ownText = (node) => {
    if (ownTextCache.has(node)) return ownTextCache.get(node);
    const result = node.children.some((c) => (
      c.text !== undefined
        ? c.text.trim() !== ""
        : !isSkipped(c, includeHidden, skipAttrSet) && ownText(c)
    ));
    ownTextCache.set(node, result);
    return result;
  };

  const hasProse = (node) => node.children.some((c) => (
    c.text !== undefined
      ? c.text.trim() !== ""
      : INLINE.has(c.tag) && !isSkipped(c, includeHidden, skipAttrSet) && ownText(c)
  ));

  const flush = () => {
    const text = normalize(state.run);
    if (text) blocks.push({ text, where: state.where });
    state.run = "";
    state.hasNonWs = false;
  };

  const walk = (node) => {
    let proseHere;
    for (const child of node.children) {
      if (child.text !== undefined) {
        if (!state.hasNonWs && /\S/.test(child.text)) {
          state.where = describeNode(node);
          state.hasNonWs = true;
        }
        state.run += child.text;
        continue;
      }
      if (state.svg > 0 && (child.tag === "title" || child.tag === "desc")) {
        if (hasSkipAttr(child, skipAttrSet) || (!includeHidden && isHiddenNode(child))) continue;
        const value = normalize(textOf(child));
        if (value) attributes.push({ kind: "svg-title", value, where: describeNode(child.parent) });
        continue;
      }
      if (isSkipped(child, includeHidden, skipAttrSet)) continue;
      for (const kind of attributeKinds) {
        const value = normalize(child.attrs[kind] ?? "");
        if (value) attributes.push({ kind, value, where: describeNode(child) });
      }
      if (child.tag === "br") {
        state.run += " ";
        continue;
      }
      let joined = INLINE.has(child.tag) || state.svg > 0;
      if (!joined && child.tag === "a") {
        proseHere ??= hasProse(node);
        joined = proseHere;
      }
      if (!joined) flush();
      if (child.tag === "svg") state.svg++;
      walk(child);
      if (child.tag === "svg") state.svg--;
      if (!joined) flush();
    }
  };
  walk(root);
  flush();
  return { blocks, attributes };
}

function findTitle(node) {
  for (const child of node.children) {
    if (child.text !== undefined || child.tag === "svg" || child.tag === "template") continue;
    if (child.tag === "title") return normalize(textOf(child));
    const found = findTitle(child);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Extracts checkable visible `values` ({ kind, value, where }) and `everything` (all non-live-data
 * text including hidden elements and <template> content, used for required-copy completeness).
 */
export function extractTexts(html, {
  attributeKinds = DEFAULT_ATTRIBUTE_KINDS,
  skipAttrs = DEFAULT_SKIP_ATTRS,
  maxDepth = MAX_PARSE_DEPTH,
} = {}) {
  const normalizedAttrKinds = attributeKinds.map((a) => String(a).toLowerCase());
  const skipAttrSet = new Set(skipAttrs.map((a) => String(a).toLowerCase()));
  const root = parseHtml(html, { maxDepth });
  const visible = collect(root, false, { attributeKinds: normalizedAttrKinds, skipAttrSet });
  const all = collect(root, true, { attributeKinds: normalizedAttrKinds, skipAttrSet });
  const documentTitle = findTitle(root);
  const values = [
    ...visible.blocks.map((b) => ({ kind: "text", value: b.text, where: b.where })),
    ...visible.attributes,
    ...(documentTitle ? [{ kind: "document-title", value: documentTitle, where: "title" }] : []),
  ];
  const everything = [
    ...all.blocks.map((b) => b.text),
    ...all.attributes.map((a) => a.value),
    ...(documentTitle ? [documentTitle] : []),
  ].join(" ");
  return { documentTitle, values, everything };
}

// ---------------------------------------------------------------------------------------------
// Matching and comparison.

/** Whether `text` appears in `haystack` as a whole word or phrase (no letter/digit/mark adjacent). */
export function showsWhole(haystack, text) {
  const hay = String(haystack).normalize("NFC");
  const needle = String(text).normalize("NFC");
  if (!needle) return true;
  for (let from = 0; from <= hay.length; from++) {
    const at = hay.indexOf(needle, from);
    if (at === -1) return false;
    const end = at + needle.length;
    const before = [...hay.slice(Math.max(0, at - 2), at)].pop() ?? "";
    const after = end < hay.length ? String.fromCodePoint(hay.codePointAt(end)) : "";
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true;
    from = at;
  }
  return false;
}

/** Builds a deterministic predicate checking whether an extracted string is approved. */
export function createMatcher(corpus, { matchMode = "whole-phrase" } = {}) {
  if (!MATCH_MODES.includes(matchMode)) {
    throw new Error(`Invalid matchMode "${matchMode}": expected one of ${MATCH_MODES.join(", ")}.`);
  }
  const normalizedEntries = unique(corpus.map((s) => normalize(s)).filter(Boolean));
  const exactSet = new Set(normalizedEntries);

  return (value) => {
    const text = normalize(value);
    if (text === "") return true;
    if (exactSet.has(text)) return true;
    if (matchMode === "exact") return false;
    if (matchMode === "substring") return normalizedEntries.some((entry) => entry.includes(text));
    // In whole-phrase mode, punctuation-only strings require an exact entry in the corpus.
    if (!WORD_CHARACTER.test(text)) return false;
    return normalizedEntries.some((entry) => entry.length >= text.length && showsWhole(entry, text));
  };
}

/** Deduplicated list of extracted values that fail `isAllowed`, with occurrence counts. */
export function findUnexpected(values, isAllowed) {
  const found = new Map();
  for (const v of values) {
    if (isAllowed(v.value)) continue;
    const key = `${v.kind}\u0000${v.value}`;
    const seen = found.get(key);
    if (seen) seen.count += 1;
    else found.set(key, { kind: v.kind, value: v.value, where: v.where, count: 1 });
  }
  return [...found.values()];
}

/** Required strings not present as a whole word or phrase in `extracted.everything` (accepting `year` for `© YYYY`). */
export function findMissing(required, extracted, { year = null } = {}) {
  return unique(required.map((s) => normalize(s)).filter(Boolean)).filter((text) => {
    if (showsWhole(extracted.everything, text)) return false;
    if (year !== null && COPYRIGHT_YEAR_RE.test(text)) {
      const updated = text.replace(COPYRIGHT_YEAR_RE, `$1${year}`);
      if (showsWhole(extracted.everything, updated)) return false;
    }
    return true;
  });
}

const countKinds = (values, kinds) => values.filter((v) => kinds.includes(v.kind)).length;

/** Evaluates one HTML document against a page's approved corpus and required strings. */
export function evaluatePage({
  route,
  page,
  html,
  corpus,
  required = [],
  httpStatus = 200,
  matchMode = "whole-phrase",
  skipDocumentTitle = false,
  attributeKinds = DEFAULT_ATTRIBUTE_KINDS,
  skipAttrs = DEFAULT_SKIP_ATTRS,
  year = null,
}) {
  const normalizedAttrKinds = attributeKinds.map((a) => String(a).toLowerCase());
  const extracted = extractTexts(html, { attributeKinds: normalizedAttrKinds, skipAttrs });
  if (skipDocumentTitle) {
    extracted.values = extracted.values.filter((v) => v.kind !== "document-title");
  }
  const checked = {
    text: countKinds(extracted.values, ["text"]),
    attribute: countKinds(extracted.values, [...normalizedAttrKinds, "svg-title"]),
    title: countKinds(extracted.values, ["document-title"]),
  };
  const base = { route, page, httpStatus, checked };
  if (extracted.values.length === 0) {
    return { ...base, status: "error", error: "The page has no text to check: nothing was rendered.", unexpected: [], missing: [] };
  }
  const unexpected = findUnexpected(extracted.values, createMatcher(corpus, { matchMode }));
  const missing = findMissing(required, extracted, { year });
  return { ...base, status: unexpected.length || missing.length ? "fail" : "pass", unexpected, missing };
}

// ---------------------------------------------------------------------------------------------
// Copy corpus parsers & dynamic expansion.

function cleanSeoTitle(text) {
  return normalize(text.replace(/\\\|/g, "|").replace(/\s*\(\d+\s+(?:chars?|characters?)\b[^)]*\)\s*$/i, ""));
}

function splitMarkdownTableRow(line) {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((cell) => normalize(cell.replace(/\\\|/g, "|").replace(/`/g, "")));
}

/**
 * Parses a structured approved-copy Markdown document into `{ allowed, required }`.
 * - Ignores top-level `#`/`##` headings, blockquote instructions (`> ...`), status metadata,
 *   horizontal-rule closing notes (`---`), fenced code blocks, and everything from an omit heading
 *   (`## Omitted`, `## Excluded`, `## Notes`) to the end of the file.
 * - Strips list prefixes (`- `), bold/italic field labels (`**Heading:** ...`), and arrow notes (` → ...`).
 * - Splits multi-item rows on `splitDelimiter` (default ` · `).
 */
export function parseCopyMarkdown(markdown, {
  omitHeadings = DEFAULT_OMIT_HEADINGS,
  splitDelimiter = " · ",
  stripArrow = " → ",
  tableTextColumns = [],
  requireSections = false,
} = {}) {
  const allowed = [];
  const required = [];
  const omitLower = omitHeadings.map((h) => String(h).toLowerCase());
  let inSection = !requireSections;
  let afterRule = false;
  let inCodeFence = false;
  let tableHeaderSeen = false;

  for (const raw of String(markdown ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (/^```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (line.startsWith("## ")) {
      const headingBody = line.slice(3).trim().toLowerCase();
      if (omitLower.some((h) => headingBody === h || headingBody.startsWith(`${h} `) || headingBody.startsWith(`${h}:`))) {
        break;
      }
      inSection = true;
      afterRule = false;
      tableHeaderSeen = false;
      continue;
    }
    if (/^---+$/.test(line)) {
      afterRule = true;
      tableHeaderSeen = false;
      continue;
    }
    if (afterRule) continue;

    if (line.startsWith("|")) {
      if (/^\|[\s|:-]+\|?$/.test(line)) {
        tableHeaderSeen = true;
        continue;
      }
      const cells = splitMarkdownTableRow(line);
      const firstLower = (cells[0] ?? "").toLowerCase();
      if ((firstLower === "seo title" || firstLower === "meta title" || firstLower === "page title") && cells[1]) {
        allowed.push(cleanSeoTitle(cells[1]));
        continue;
      }
      if (tableHeaderSeen && inSection && tableTextColumns.length > 0) {
        for (const colIdx of tableTextColumns) {
          const val = cells[colIdx];
          if (val) allowed.push(val);
        }
      }
      continue;
    }
    tableHeaderSeen = false;

    if (!line || line.startsWith(">") || line.startsWith("**Status:")) continue;
    const itemHeading = /^### [A-Z]+-\d+\s*·\s*(.+)$/.exec(line);
    if (itemHeading) {
      if (!inSection) continue;
      const text = normalize(itemHeading[1]);
      if (text) {
        allowed.push(text);
        required.push(text);
      }
      continue;
    }
    if (line.startsWith("#")) continue;

    const isBullet = line.startsWith("- ");
    let rest = isBullet ? line.slice(2).trimStart() : line;
    let label = null;
    const boldLabel = /^\*\*([^*]+):\*\*\s*/.exec(rest);
    if (boldLabel) {
      label = boldLabel[1].trim();
      rest = rest.slice(boldLabel[0].length);
    } else {
      const italicLabel = /^\*([^*]+):\*\*?\s*/.exec(rest);
      if (italicLabel) {
        label = italicLabel[1].trim();
        rest = rest.slice(italicLabel[0].length);
      }
    }

    const labelLower = (label ?? "").toLowerCase();
    if (labelLower === "url" || labelLower === "route" || labelLower === "note") continue;
    if (labelLower === "seo title" || labelLower === "meta title" || labelLower === "page title") {
      const title = cleanSeoTitle(rest.replaceAll("**", "").replaceAll("`", ""));
      if (title) allowed.push(title);
      continue;
    }

    if (!inSection) continue;

    // Standalone bold-only structural sublabel (e.g. `**Card 1**`), never a paragraph starting with bold text.
    if (!isBullet && !label && /^\*\*[^*]+\*\*$/.test(rest)) continue;

    if (stripArrow) rest = rest.split(stripArrow)[0];
    rest = rest.replaceAll("**", "").replaceAll("`", "");
    const text = normalize(rest);
    if (!text) continue;

    const parts = splitDelimiter ? text.split(splitDelimiter).map(normalize).filter(Boolean) : [text];
    allowed.push(text, ...parts);
    required.push(...parts);
  }

  return { allowed: unique(allowed.filter(Boolean)), required: unique(required.filter(Boolean)) };
}

export function expandDynamicStrings(strings, { year = new Date().getFullYear(), numberedPatterns = [] } = {}) {
  const out = [];
  for (const s of strings) {
    const norm = normalize(s);
    if (!norm) continue;
    out.push(norm);
    if (COPYRIGHT_YEAR_RE.test(norm)) {
      out.push(norm.replace(COPYRIGHT_YEAR_RE, `$1${year}`));
    }
  }
  for (const pattern of numberedPatterns) {
    if (!pattern || typeof pattern !== "object") throw new Error("numberedPatterns entries must be objects.");
    const prefix = normalize(pattern.prefix ?? "");
    const start = pattern.start ?? 1;
    const max = pattern.max;
    if (!prefix) throw new Error("numberedPatterns entry requires a non-empty prefix.");
    if (!Number.isInteger(start) || !Number.isInteger(max) || start < 0 || max < start || max - start + 1 > MAX_NUMBERED_ITEMS) {
      throw new Error(`numberedPatterns "${prefix}" must have valid integer start/max with at most ${MAX_NUMBERED_ITEMS} generated items.`);
    }
    for (let n = start; n <= max; n++) {
      out.push(`${prefix} ${n}`);
    }
  }
  return unique(out.filter(Boolean));
}

function assertStringArray(val, label) {
  if (val === undefined) return [];
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(`${label} must be an array of strings.`);
  }
  return val;
}

function assertSourcesArray(val, label) {
  if (val === undefined) return [];
  if (!Array.isArray(val)) {
    throw new Error(`${label} must be an array of source paths or source objects.`);
  }
  return val;
}

function parseJsonCopy(jsonText, filePath) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`Invalid JSON copy file ${filePath}: ${err.message}`);
  }
  if (Array.isArray(parsed)) {
    const strings = [];
    for (const item of parsed) {
      if (typeof item === "string") strings.push(item);
      else if (item && typeof item === "object" && typeof item.text === "string") {
        strings.push(item.text, ...item.text.split("\n"));
      } else {
        throw new Error(`Unsupported array entry in JSON copy file ${filePath}.`);
      }
    }
    return { allowed: unique(strings.map(normalize).filter(Boolean)), required: unique(strings.map(normalize).filter(Boolean)) };
  }
  if (parsed && typeof parsed === "object") {
    if (parsed.texts && typeof parsed.texts === "object" && !Array.isArray(parsed.texts)) {
      const vals = Object.values(parsed.texts);
      if (vals.some((v) => typeof v !== "string")) {
        throw new Error(`All values in ${filePath}.texts must be strings.`);
      }
      const norm = vals.map(normalize).filter(Boolean);
      return { allowed: unique(norm), required: unique(norm) };
    }
    if (parsed.allowed !== undefined || parsed.required !== undefined) {
      const allowed = assertStringArray(parsed.allowed, `${filePath}.allowed`).map(normalize).filter(Boolean);
      const required = assertStringArray(parsed.required, `${filePath}.required`).map(normalize).filter(Boolean);
      return { allowed: unique([...allowed, ...required]), required: unique(required) };
    }
  }
  throw new Error(`Unsupported JSON copy structure in ${filePath}.`);
}

function parsePlainTextCopy(text) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map(normalize)
    .filter(Boolean);
  return { allowed: unique(lines), required: unique(lines) };
}

export function loadCorpusSource(sourceSpec, { baseDir, maxBytes = MAX_FILE_BYTES, defaultRole = "both" } = {}) {
  const spec = typeof sourceSpec === "string" ? { path: sourceSpec } : sourceSpec;
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new Error("Copy source entry must be a file path or object.");
  }
  const role = spec.role ?? defaultRole;
  if (!["both", "allowed", "required"].includes(role)) {
    throw new Error(`Invalid copy source role "${role}": expected both, allowed, or required.`);
  }
  let parsed;
  if (typeof spec.path === "string") {
    const content = readBoundedRegularFile(spec.path, { baseDir, maxBytes });
    const format = spec.format ?? path.extname(spec.path).slice(1).toLowerCase();
    if (format === "md" || format === "markdown") {
      const omitHeadings = spec.omitHeadings !== undefined
        ? assertStringArray(spec.omitHeadings, `${spec.path}.omitHeadings`)
        : DEFAULT_OMIT_HEADINGS;
      const tableTextColumns = spec.tableTextColumns !== undefined ? spec.tableTextColumns : [];
      if (!Array.isArray(tableTextColumns) || tableTextColumns.some((c) => !Number.isInteger(c) || c < 0)) {
        throw new Error(`${spec.path}.tableTextColumns must be an array of non-negative integers.`);
      }
      parsed = parseCopyMarkdown(content, {
        omitHeadings,
        splitDelimiter: spec.splitDelimiter ?? " · ",
        stripArrow: spec.stripArrow ?? " → ",
        tableTextColumns,
        requireSections: spec.requireSections ?? false,
      });
    } else if (format === "json") {
      parsed = parseJsonCopy(content, spec.path);
    } else if (format === "txt" || format === "text") {
      parsed = parsePlainTextCopy(content);
    } else {
      throw new Error(`Unsupported copy file format "${format}" for ${spec.path}.`);
    }
  } else if (spec.allowed !== undefined || spec.required !== undefined) {
    const allowed = assertStringArray(spec.allowed, "source.allowed").map(normalize).filter(Boolean);
    const required = assertStringArray(spec.required, "source.required").map(normalize).filter(Boolean);
    parsed = { allowed: unique([...allowed, ...required]), required: unique(required) };
  } else {
    throw new Error("Copy source must define 'path' or inline 'allowed'/'required' arrays.");
  }

  if (role === "allowed") return { allowed: parsed.allowed, required: [] };
  if (role === "required") {
    const all = unique([...parsed.allowed, ...parsed.required]);
    return { allowed: all, required: all };
  }
  return parsed;
}

// ---------------------------------------------------------------------------------------------
// Config validation & route resolution.

function normalizeRoutePath(route) {
  const clean = String(route).replace(/[?#].*$/, "").replace(/(.)\/+$/, "$1");
  return clean || "/";
}

function assertExpectedStatus(expectedStatus, label) {
  if (expectedStatus === null || expectedStatus === undefined) return null;
  if (!Number.isInteger(expectedStatus) || expectedStatus < 100 || expectedStatus > 599) {
    throw new Error(`${label} must be an HTTP status integer (100-599).`);
  }
  return expectedStatus;
}

export function loadConfig(configPath) {
  const resolved = path.resolve(configPath);
  const raw = readBoundedRegularFile(resolved, { maxBytes: MAX_FILE_BYTES });
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Config is not valid JSON (${configPath}): ${err.message}`);
  }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
    throw new Error("Config root must be a JSON object.");
  }
  const configDir = path.dirname(resolved);
  let baseDir = configDir;
  if (cfg.baseDir !== undefined) {
    if (typeof cfg.baseDir !== "string" || !cfg.baseDir.trim() || cfg.baseDir.includes("\0")) {
      throw new Error("Config baseDir must be a non-empty relative path string.");
    }
    baseDir = path.resolve(configDir, cfg.baseDir);
    if (!isWithinBase(configDir, baseDir)) {
      throw new Error(`Config baseDir escapes config directory: ${cfg.baseDir}`);
    }
    assertNoSymlinkSegments(configDir, baseDir, { allowMissing: false });
    if (!lstatSync(baseDir).isDirectory()) {
      throw new Error(`Config baseDir must be a directory: ${cfg.baseDir}`);
    }
  }

  const matchMode = cfg.matchMode ?? "whole-phrase";
  if (!MATCH_MODES.includes(matchMode)) {
    throw new Error(`Invalid matchMode "${matchMode}": expected ${MATCH_MODES.join(", ")}.`);
  }
  if (!Array.isArray(cfg.routes) || cfg.routes.length === 0) {
    throw new Error("Config requires a non-empty 'routes' array.");
  }
  if (cfg.routes.length > MAX_ROUTES) {
    throw new Error(`Config exceeds maximum of ${MAX_ROUTES} routes.`);
  }
  if (!cfg.pages || typeof cfg.pages !== "object" || Array.isArray(cfg.pages)) {
    throw new Error("Config requires a 'pages' object.");
  }

  const routes = cfg.routes.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`routes[${idx}] must be an object.`);
    if (typeof entry.path !== "string" || !entry.path.startsWith("/") || entry.path.startsWith("//") || entry.path.includes("\\")) {
      throw new Error(`routes[${idx}].path must start with a single "/" and contain no backslashes: ${String(entry.path)}`);
    }
    if (typeof entry.page !== "string" || !Object.hasOwn(cfg.pages, entry.page)) {
      throw new Error(`routes[${idx}].page "${entry.page}" is not defined in pages.`);
    }
    return {
      path: entry.path,
      page: entry.page,
      expectedStatus: assertExpectedStatus(entry.expectedStatus, `routes[${idx}].expectedStatus`),
    };
  });

  if (cfg.routePrefixes !== undefined && !Array.isArray(cfg.routePrefixes)) {
    throw new Error("Config routePrefixes must be an array.");
  }
  if ((cfg.routePrefixes?.length ?? 0) > MAX_ROUTES) {
    throw new Error(`Config exceeds maximum of ${MAX_ROUTES} routePrefixes.`);
  }
  const routePrefixes = (cfg.routePrefixes ?? []).map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`routePrefixes[${idx}] must be an object.`);
    if (typeof entry.prefix !== "string" || !entry.prefix.startsWith("/") || entry.prefix.startsWith("//") || entry.prefix.includes("\\")) {
      throw new Error(`routePrefixes[${idx}].prefix must start with a single "/" and contain no backslashes.`);
    }
    if (typeof entry.page !== "string" || !Object.hasOwn(cfg.pages, entry.page)) {
      throw new Error(`routePrefixes[${idx}].page "${entry.page}" is not defined in pages.`);
    }
    return {
      prefix: entry.prefix,
      page: entry.page,
      expectedStatus: assertExpectedStatus(entry.expectedStatus, `routePrefixes[${idx}].expectedStatus`),
    };
  });

  if (cfg.shared !== undefined && (!cfg.shared || typeof cfg.shared !== "object" || Array.isArray(cfg.shared))) {
    throw new Error("Config shared must be an object.");
  }
  const attributeKinds = cfg.attributeKinds !== undefined
    ? assertStringArray(cfg.attributeKinds, "attributeKinds").map((a) => a.toLowerCase())
    : [...DEFAULT_ATTRIBUTE_KINDS];
  const skipAttrs = cfg.skipAttrs !== undefined
    ? assertStringArray(cfg.skipAttrs, "skipAttrs").map((a) => a.toLowerCase())
    : [...DEFAULT_SKIP_ATTRS];

  return {
    baseDir,
    matchMode,
    acceptLanguage: typeof cfg.acceptLanguage === "string" ? cfg.acceptLanguage : "en-US,en;q=0.9",
    attributeKinds,
    skipAttrs,
    shared: cfg.shared ?? {},
    routes,
    routePrefixes,
    pages: cfg.pages,
  };
}

export function resolveRouteConfig(config, routePath) {
  const clean = normalizeRoutePath(routePath);
  const exact = config.routes.find((r) => normalizeRoutePath(r.path) === clean);
  if (exact) return exact;
  const prefixed = config.routePrefixes.find((p) => {
    const normPrefix = normalizeRoutePath(p.prefix);
    if (normPrefix === "/") return true;
    return clean === normPrefix || clean.startsWith(`${normPrefix}/`);
  });
  if (prefixed) return { path: routePath, page: prefixed.page, expectedStatus: prefixed.expectedStatus };
  throw new Error(`No page mapping configured for route "${routePath}".`);
}

export function buildPageTexts(config, pageKey, { year = new Date().getFullYear() } = {}) {
  if (!Object.hasOwn(config.pages, pageKey)) {
    throw new Error(`Unknown page "${pageKey}".`);
  }
  const pageCfg = config.pages[pageKey] ?? {};
  if (typeof pageCfg !== "object" || Array.isArray(pageCfg)) {
    throw new Error(`pages.${pageKey} must be an object.`);
  }
  const includeShared = pageCfg.includeShared !== false;
  const allowed = [];
  const required = [];
  const numberedPatterns = [];

  if (includeShared && config.shared) {
    for (const src of assertSourcesArray(config.shared.sources, "shared.sources")) {
      const loaded = loadCorpusSource(src, { baseDir: config.baseDir, defaultRole: "allowed" });
      allowed.push(...loaded.allowed);
      required.push(...loaded.required);
    }
    for (const s of assertStringArray(config.shared.allowed, "shared.allowed")) allowed.push(s);
    for (const s of assertStringArray(config.shared.required, "shared.required")) {
      allowed.push(s);
      required.push(s);
    }
    if (config.shared.numberedPatterns !== undefined) {
      if (!Array.isArray(config.shared.numberedPatterns)) throw new Error("shared.numberedPatterns must be an array.");
      numberedPatterns.push(...config.shared.numberedPatterns);
    }
  }

  for (const src of assertSourcesArray(pageCfg.sources, `pages.${pageKey}.sources`)) {
    const loaded = loadCorpusSource(src, { baseDir: config.baseDir, defaultRole: "both" });
    allowed.push(...loaded.allowed);
    required.push(...loaded.required);
  }
  for (const s of assertStringArray(pageCfg.allowed, `pages.${pageKey}.allowed`)) allowed.push(s);
  for (const s of assertStringArray(pageCfg.required, `pages.${pageKey}.required`)) {
    allowed.push(s);
    required.push(s);
  }
  if (pageCfg.numberedPatterns !== undefined) {
    if (!Array.isArray(pageCfg.numberedPatterns)) throw new Error(`pages.${pageKey}.numberedPatterns must be an array.`);
    numberedPatterns.push(...pageCfg.numberedPatterns);
  }

  return {
    corpus: expandDynamicStrings(allowed, { year, numberedPatterns }),
    required: unique(required.map(normalize).filter(Boolean)),
    skipDocumentTitle: pageCfg.skipDocumentTitle === true,
  };
}

// ---------------------------------------------------------------------------------------------
// Fetching (live HTTP/S) and reading (local static build directory).

/** Joins a base URL (preserving any sub-path and query string) with a route path. */
export function joinUrl(baseUrl, route) {
  if (typeof route !== "string" || route.startsWith("//") || route.includes("\\")) {
    throw new Error(`Unsafe route path: ${String(route)}`);
  }
  const base = new URL(baseUrl);
  const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
  if (normalizedRoute.startsWith("//")) {
    throw new Error(`Unsafe protocol-relative route: ${route}`);
  }
  const routeUrl = new URL(normalizedRoute, "https://placeholder.invalid");
  if (routeUrl.origin !== "https://placeholder.invalid") {
    throw new Error(`Unsafe route path: ${route}`);
  }
  const basePath = base.pathname.replace(/\/+$/, "");
  const next = new URL(base.origin);
  next.pathname = `${basePath}${routeUrl.pathname}` || "/";
  // Preserve query parameters from baseUrl, letting route-level query override/append cleanly.
  for (const [k, v] of base.searchParams.entries()) next.searchParams.append(k, v);
  for (const [k, v] of routeUrl.searchParams.entries()) next.searchParams.append(k, v);
  return next.toString();
}

/**
 * Flags a redirect to a different host, different path, or protocol downgrade (HTTPS -> HTTP).
 * Trailing slashes, query parameters, HTTP -> HTTPS upgrades, and a leading "www." are permitted.
 */
export function redirectedElsewhere(requestedUrl, finalUrl) {
  const a = new URL(requestedUrl);
  const b = new URL(finalUrl);
  if (!/^https?:$/.test(b.protocol)) return true;
  if (a.protocol === "https:" && b.protocol !== "https:") return true;
  const host = (u) => u.host.replace(/^www\./i, "").toLowerCase();
  const pathOf = (u) => u.pathname.replace(/\/+$/, "") || "/";
  return host(a) !== host(b) || pathOf(a) !== pathOf(b);
}

async function readBoundedResponseText(response, maxBytes) {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`HTML response exceeds ${maxBytes} byte limit.`);
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return UTF8_STRICT.decode(Buffer.concat(chunks, total));
  }
  if (typeof response.arrayBuffer === "function") {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`HTML response exceeds ${maxBytes} byte limit.`);
    }
    return UTF8_STRICT.decode(new Uint8Array(ab));
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`HTML response exceeds ${maxBytes} byte limit.`);
  }
  return text;
}

export async function fetchHtml(url, {
  expectedStatus = null,
  acceptLanguage = "en-US,en;q=0.9",
  fetchImpl = globalThis.fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  maxHtmlBytes = MAX_HTML_BYTES,
} = {}) {
  const parsed = new URL(url);
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error(`Refusing unsafe URL: ${url}`);
  }
  const response = await fetchImpl(url, {
    redirect: "follow",
    headers: { accept: "text/html", "accept-language": acceptLanguage },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const cancelBody = () => response.body?.cancel?.().catch(() => {});
  const finalUrl = response.url || url;
  if (redirectedElsewhere(url, finalUrl)) {
    await cancelBody();
    throw new Error(`Redirected to ${finalUrl}: the route itself was not read.`);
  }
  const status = response.status;
  if (expectedStatus !== null) {
    if (status !== expectedStatus) {
      await cancelBody();
      throw new Error(`Expected HTTP ${expectedStatus}, received HTTP ${status}.`);
    }
  } else if (status < 200 || status >= 300) {
    await cancelBody();
    throw new Error(`HTTP ${status}`);
  }
  const contentType = response.headers?.get?.("content-type") ?? "";
  const mimeEssence = contentType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_HTML_MIMES.has(mimeEssence)) {
    await cancelBody();
    throw new Error(`Response is not HTML (content-type "${contentType}").`);
  }
  const html = await readBoundedResponseText(response, maxHtmlBytes);
  return { html, status };
}

/** Safely maps a route path to a static HTML file inside `dirPath` without symlink or traversal escapes. */
export function readLocalRouteHtml(dirPath, route, { maxHtmlBytes = MAX_HTML_BYTES, expectedStatus = null } = {}) {
  const clean = normalizeRoutePath(route);
  if (clean.includes("\0") || clean.includes("\\")) {
    throw new Error(`Unsafe route path: ${route}`);
  }
  let decoded;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    throw new Error(`Malformed percent-encoding in route: ${route}`);
  }
  const segments = decoded.split("/").filter(Boolean);
  if (segments.some((s) => s === "." || s === ".." || s.includes("\\") || s.includes("\0"))) {
    throw new Error(`Path traversal rejected in route: ${route}`);
  }

  const resolvedDir = path.resolve(dirPath);
  assertNoSymlinkSegments(null, resolvedDir, { allowMissing: false });
  const dirStat = lstatSync(resolvedDir);
  if (!dirStat.isDirectory()) {
    throw new Error(`Static directory is not a directory: ${resolvedDir}`);
  }

  let candidates;
  if (segments.length === 0) {
    candidates = ["index.html"];
  } else {
    const joined = path.join(...segments);
    const hasHtmlExt = /\.html?$/i.test(segments[segments.length - 1]);
    candidates = hasHtmlExt
      ? [joined, path.join(joined, "index.html")]
      : [path.join(joined, "index.html"), `${joined}.html`];
  }

  for (const relCandidate of candidates) {
    const full = path.resolve(resolvedDir, relCandidate);
    try {
      assertNoSymlinkSegments(resolvedDir, full, { allowMissing: false });
      const st = lstatSync(full);
      if (!st.isFile()) continue;
      const html = readBoundedRegularFile(relCandidate, { baseDir: resolvedDir, maxBytes: maxHtmlBytes });
      return { html, status: expectedStatus ?? 200 };
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue;
      throw err;
    }
  }
  throw new Error(`No static HTML file found for route "${route}" in ${resolvedDir} (tried ${candidates.join(", ")}).`);
}

// ---------------------------------------------------------------------------------------------
// Report generation and orchestration.

export function exitCodeFor(pages) {
  if (pages.length === 0 || pages.some((p) => p.status === "error")) return 2;
  return pages.some((p) => p.status === "fail") ? 1 : 0;
}

const STATUS_BY_EXIT = { 0: "pass", 1: "fail", 2: "error" };

export function buildReport({ target, routes, pages, startedAt, finishedAt, error: runError }) {
  const error = runError ?? (pages.length === 0 ? "No pages were checked: the route list is empty." : undefined);
  const exitCode = error ? 2 : exitCodeFor(pages);
  const count = (s) => pages.filter((p) => p.status === s).length;
  return {
    check: CHECK_NAME,
    version: 1,
    status: STATUS_BY_EXIT[exitCode],
    exitCode,
    ...(error ? { error } : {}),
    target,
    startedAt,
    finishedAt,
    routes,
    summary: {
      pages: pages.length,
      pass: count("pass"),
      fail: count("fail"),
      error: count("error"),
      unexpected: pages.reduce((sum, p) => sum + (p.unexpected?.length ?? 0), 0),
      missing: pages.reduce((sum, p) => sum + (p.missing?.length ?? 0), 0),
    },
    pages,
  };
}

// Backslash and quote are escaped in one pass, so a backslash in the text cannot cancel the
// escape of the quote after it.
const quote = (text) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

function problemLines(page) {
  if (page.status === "error") return [`- not read: ${page.error}`];
  const lines = [];
  for (const u of page.unexpected.slice(0, MAX_LISTED)) {
    lines.push(`- not approved (${u.kind}) in \`${u.where}\`${u.count > 1 ? `, ${u.count} times` : ""}: ${quote(u.value)}`);
  }
  if (page.unexpected.length > MAX_LISTED) lines.push(`- ... and ${page.unexpected.length - MAX_LISTED} more`);
  for (const text of page.missing.slice(0, MAX_LISTED)) {
    lines.push(`- missing required copy: ${quote(text)}`);
  }
  if (page.missing.length > MAX_LISTED) lines.push(`- ... and ${page.missing.length - MAX_LISTED} more`);
  return lines;
}

export function renderMarkdown(report) {
  const lines = [
    "# Approved-copy check",
    "",
    `- Result: **${report.status.toUpperCase()}** (exit ${report.exitCode})`,
    `- Target: ${report.target ?? "(none)"}`,
    `- Run: ${report.startedAt}`,
    `- Pages: ${report.summary.pages} (pass ${report.summary.pass}, fail ${report.summary.fail}, not read ${report.summary.error})`,
    `- Unapproved texts: ${report.summary.unexpected}; missing required texts: ${report.summary.missing}`,
  ];
  if (report.error) lines.push("", `Could not run: ${report.error}`);
  if (report.pages.length) {
    lines.push("", "| Route | Page | Checked | Unapproved | Missing | Result |", "|---|---|---|---|---|---|");
    for (const p of report.pages) {
      const checked = p.checked ? `${p.checked.text} texts, ${p.checked.attribute + p.checked.title} labels` : "-";
      const result = p.status === "error" ? "NOT READ" : p.status.toUpperCase();
      lines.push(`| ${p.route} | ${p.page ?? "-"} | ${checked} | ${p.unexpected?.length ?? "-"} | ${p.missing?.length ?? "-"} | ${result} |`);
    }
  }
  const problems = report.pages.filter((p) => p.status !== "pass");
  if (problems.length) {
    lines.push("", "## Problems");
    for (const p of problems) {
      lines.push("", `### ${p.route}${p.page ? ` (${p.page})` : ""}`, ...problemLines(p));
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function runCheck({
  config,
  baseUrl = null,
  dirPath = null,
  routes = null,
  year = new Date().getFullYear(),
  fetchImpl = globalThis.fetch,
  log = () => {},
}) {
  const startedAt = new Date().toISOString();
  if (Boolean(baseUrl) === Boolean(dirPath)) {
    throw new Error("Provide exactly one of baseUrl or dirPath.");
  }
  const routeList = routes ?? config.routes.map((r) => r.path);
  if (routeList.length > MAX_ROUTES) {
    throw new Error(`Route list exceeds maximum of ${MAX_ROUTES} routes.`);
  }
  const pageCache = new Map();
  const textsFor = (pageKey) => {
    if (!pageCache.has(pageKey)) pageCache.set(pageKey, buildPageTexts(config, pageKey, { year }));
    return pageCache.get(pageKey);
  };

  const pages = [];
  for (const route of routeList) {
    let page = null;
    let result;
    try {
      const mapped = resolveRouteConfig(config, route);
      page = mapped.page;
      const { html, status } = baseUrl
        ? await fetchHtml(joinUrl(baseUrl, route), {
            expectedStatus: mapped.expectedStatus,
            acceptLanguage: config.acceptLanguage,
            fetchImpl,
          })
        : readLocalRouteHtml(dirPath, route, { expectedStatus: mapped.expectedStatus });
      const { corpus, required, skipDocumentTitle } = textsFor(page);
      result = evaluatePage({
        route,
        page,
        html,
        corpus,
        required,
        httpStatus: status,
        matchMode: config.matchMode,
        skipDocumentTitle,
        attributeKinds: config.attributeKinds,
        skipAttrs: config.skipAttrs,
        year,
      });
    } catch (err) {
      const reason = err?.cause?.message;
      result = {
        route,
        page,
        status: "error",
        error: reason ? `${err.message}: ${reason}` : err.message,
        unexpected: [],
        missing: [],
      };
    }
    log(`${route}: ${result.status}${result.error ? ` (${result.error})` : ""}`);
    pages.push(result);
  }
  return buildReport({
    target: baseUrl ?? path.resolve(dirPath),
    routes: routeList,
    pages,
    startedAt,
    finishedAt: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------------------------
// CLI parsing & entrypoint.

export function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: "string" },
      url: { type: "string" },
      dir: { type: "string" },
      routes: { type: "string" },
      out: { type: "string" },
      year: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) return { help: true };
  if (!values.config) throw new Error("--config is required.");
  if (Boolean(values.url) === Boolean(values.dir)) {
    throw new Error("Provide exactly one of --url <base> or --dir <dist>.");
  }
  if (values.url) {
    let parsed;
    try {
      parsed = new URL(values.url);
    } catch {
      throw new Error(`--url is not a valid URL: ${values.url}`);
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      throw new Error(`--url must use http or https: ${values.url}`);
    }
    if (parsed.username || parsed.password) {
      throw new Error("--url must not contain embedded credentials.");
    }
  }
  if (values.out !== undefined && !values.out.trim()) {
    throw new Error("--out must not be empty.");
  }
  const routes = values.routes !== undefined
    ? values.routes.split(",").map((x) => x.trim()).filter(Boolean)
    : null;
  if (routes && (routes.length === 0 || routes.some((r) => !r.startsWith("/") || r.startsWith("//") || r.includes("\\")))) {
    const hint = /^[A-Za-z]:[\\/]/.test(values.routes) ? " (Git Bash rewrote the path: run with MSYS_NO_PATHCONV=1)" : "";
    throw new Error(`--routes must be a comma-separated list of paths starting with a single "/" and containing no backslashes: ${values.routes}${hint}`);
  }
  let year = new Date().getFullYear();
  if (values.year !== undefined) {
    if (!/^\d{4}$/.test(values.year)) throw new Error(`--year must be a 4-digit year: ${values.year}`);
    year = Number(values.year);
  }
  return {
    help: false,
    config: path.resolve(values.config),
    url: values.url ?? null,
    dir: values.dir ? path.resolve(values.dir) : null,
    routes,
    out: path.resolve(values.out ?? path.join("reports", CHECK_NAME)),
    year,
    asJson: Boolean(values.json),
  };
}

function writeReport(outDir, report) {
  writeFileAtomicSafe(outDir, "report.json", `${JSON.stringify(report, null, 2)}\n`);
  writeFileAtomicSafe(outDir, "summary.md", renderMarkdown(report));
}

function explicitOutDirFrom(argv) {
  try {
    const { values } = parseArgs({ args: argv, options: { out: { type: "string" } }, strict: false, allowPositionals: true });
    if (typeof values.out === "string" && values.out.trim()) return path.resolve(values.out);
    return null;
  } catch {
    return null;
  }
}

export async function main(argv = process.argv.slice(2), {
  fetchImpl = globalThis.fetch,
  log = (line) => console.error(line),
  stdout = (line) => console.log(line),
  stderr = (line) => console.error(line),
} = {}) {
  const startedAt = new Date().toISOString();
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n${USAGE}`);
    const outDir = explicitOutDirFrom(argv);
    if (outDir) {
      const report = buildReport({ target: null, routes: [], pages: [], startedAt, finishedAt: startedAt, error: err.message });
      try { writeReport(outDir, report); } catch { /* best effort */ }
    }
    return 2;
  }
  if (opts.help) {
    stdout(USAGE);
    return 0;
  }

  let report;
  try {
    const config = loadConfig(opts.config);
    report = await runCheck({
      config,
      baseUrl: opts.url,
      dirPath: opts.dir,
      routes: opts.routes,
      year: opts.year,
      fetchImpl,
      log,
    });
  } catch (err) {
    report = buildReport({
      target: opts.url ?? opts.dir,
      routes: opts.routes ?? [],
      pages: [],
      startedAt,
      finishedAt: new Date().toISOString(),
      error: err.message,
    });
  }

  try {
    writeReport(opts.out, report);
  } catch (err) {
    stderr(`Could not write the report to ${opts.out}: ${err.message}`);
    return 2;
  }

  if (opts.asJson) {
    stdout(JSON.stringify(report, null, 2));
  } else {
    stdout(`Approved-copy check: ${report.status.toUpperCase()} (pass ${report.summary.pass}, fail ${report.summary.fail}, not read ${report.summary.error}). Report: ${path.join(opts.out, "summary.md")}`);
  }
  if (report.error) stderr(`Could not run: ${report.error}`);
  return report.exitCode;
}

function isEntryScript() {
  if (import.meta.main === true) return true;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  }
}

if (isEntryScript()) {
  process.exitCode = await main();
}
