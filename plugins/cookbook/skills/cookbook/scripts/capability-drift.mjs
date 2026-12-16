#!/usr/bin/env node
// Whole-stack mechanical capability, config & vendor-watch drift check ($0, no network, never reads secrets).
// Catches across ALL active/trial Cookbook tools:
// 1) Legacy or cross-provider diverged MCP URLs (Claude, Codex, Gemini, installed plugins).
// 2) Unlisted or accidentally enabled ignored plugins left on disk.
// 3) Newly added CLI subcommands (across all installed stack CLIs) or plugin skill folders since local baseline.
// 4) Full external vendor watch list (pricing/changelog/docs URLs) + upcoming renewal/expiry dates for bi-weekly
//    $0 firecrawl-local sweeps and cross-tool / Spine synergy reviews.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG = resolve(HERE, "../../../catalog.json");

export const LEGACY_MCP_URLS = Object.freeze({
  "https://search.parallel.ai/mcp": "Replaced by Parallel MCP 2.0: https://mcp.parallel.ai/mcp",
  "https://search.parallel.ai/mcp-oauth": "Replaced by Parallel MCP 2.0: https://mcp.parallel.ai/mcp?login",
  "https://task-mcp.parallel.ai/mcp": "Single research moved to https://mcp.parallel.ai/mcp (web_research)",
  "https://app.openseo.so/mcp": "OpenSEO retired 15 Dec 2026 (replaced by Search Console + Firecrawl)",
});

// Public docs/pricing/changelog URLs for active/trial external stack vendors.
// Scraped at $0 via firecrawl-local (FIRECRAWL_CLOUD=off, --public-only) during bi-weekly whole-stack audits.
export const HOSTED_VENDOR_DOCS = Object.freeze({
  parallel: ["https://docs.parallel.ai/getting-started/pricing", "https://docs.parallel.ai/resources/changelog"],
  firecrawl: ["https://www.firecrawl.dev/pricing.md", "https://www.firecrawl.dev/pricing"],
  jev: ["https://docs.typesafe.ai/", "https://docs.typesafe.ai/pricing"],
  cloudflare: ["https://developers.cloudflare.com/changelog/"],
  vercel: ["https://vercel.com/changelog"],
  posthog: ["https://posthog.com/changelog"],
  browserbase: ["https://www.browserbase.com/changelog"],
  stagehand: ["https://www.browserbase.com/stagehand"],
  "shopify-cli": ["https://shopify.dev/changelog"],
  wix: ["https://dev.wix.com/docs/api-reference/articles/ai-tools/about-wix-skills"],
  "1c9ccea9-8ebf-4d9c-9512-38e6890ea5b6": ["https://docs.anthropic.com/en/release-notes/claude-code"],
  codex: ["https://developers.openai.com/codex/changelog"],
  gemini: ["https://antigravity.google/"],
  "t3-code": ["https://github.com/pingdotgg/t3code/releases"],
  "a17f29d9-8404-40d0-97aa-060fc24ef249": ["https://github.com/obra/superpowers/releases"],
  "context-mode": ["https://github.com/mksglu/context-mode/releases"],
  graphify: ["https://graphify.com/"],
  graphifyy: ["https://github.com/Graphify-Labs/graphify/releases"],
  github: ["https://github.blog/changelog/"],
  depot: ["https://depot.dev/changelog"],
  aikido: ["https://aikido.dev/"],
  boat: ["https://boat.dev/"],
  "claude-design": ["https://claude.ai"],
  "google-workspace-cli": ["https://github.com/googleworkspace/cli/releases"],
  "proton-pass-cli": ["https://github.com/protonpass/pass-cli/releases"],
  rea: ["https://rea.tools/"],
  jj: ["https://docs.jj-vcs.dev/latest/changelog/"],
});

// Built-in or non-catalog LSP/utility plugins that should not be flagged as retired tools.
const BUILTIN_PLUGINS = new Set([
  "typescript-lsp@claude-plugins-official",
  "pyright-lsp@claude-plugins-official",
]);

// All stack CLIs probed safely with read-only --help (skipped cleanly when not installed on this machine).
export const CLI_PROBES = Object.freeze([
  { id: "parallel-cli", bin: "parallel-cli", args: ["--help"], env: {} },
  { id: "firecrawl", bin: "firecrawl", args: ["--help"], env: {} },
  { id: "firecrawl-local", bin: "firecrawl-local", args: ["--help"], env: { FIRECRAWL_CLOUD: "off" } },
  { id: "browse", bin: "browse", args: ["--help"], env: {} },
  { id: "graphify", bin: "graphify", args: ["--help"], env: { GRAPHIFY_NO_CTA: "1" } },
  { id: "jj", bin: "jj", args: ["--help"], env: {} },
  { id: "shopify", bin: "shopify", args: ["--help"], env: {} },
  { id: "codex", bin: "codex", args: ["--help"], env: {} },
  { id: "agy", bin: "agy", args: ["--help"], env: {} },
  { id: "claude", bin: "claude", args: ["--help"], env: {}, allowPath: true },
  { id: "gh", bin: "gh", args: ["--help"], env: {}, allowPath: true },
  { id: "depot", bin: "depot", args: ["--help"], env: {} },
  { id: "mise", bin: "mise", args: ["--help"], env: {} },
  { id: "uv", bin: "uv", args: ["--help"], env: {} },
  { id: "typst", bin: "typst", args: ["--help"], env: {} },
  { id: "ast-grep", bin: "ast-grep", args: ["--help"], env: {} },
  { id: "gitleaks", bin: "gitleaks", args: ["--help"], env: {} },
  { id: "trivy", bin: "trivy", args: ["--help"], env: {} },
  { id: "osv-scanner", bin: "osv-scanner", args: ["--help"], env: {} },
  { id: "semgrep", bin: "semgrep", args: ["--help"], env: {} },
  { id: "google", bin: "google", args: ["--help"], env: {} },
  { id: "pass-cli", bin: "pass-cli", args: ["--help"], env: {} },
  { id: "yt-dlp", bin: "yt-dlp", args: ["--help"], env: {} },
  { id: "lightcraft", bin: "lightcraft-cli", args: ["--help"], env: {} },
  { id: "rea", bin: "rea", args: ["--help"], env: {} },
]);

function readJsonSafe(file, readFile = readFileSync) {
  try {
    return JSON.parse(readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function readTextSafe(file, readFile = readFileSync) {
  try {
    return readFile(file, "utf8");
  } catch {
    return null;
  }
}

// Extract only [mcp_servers.<name>] url = "..." lines; never reads headers/tokens/env.
export function parseCodexMcpUrls(tomlText) {
  const out = {};
  if (!tomlText) return out;
  let current = null;
  for (const rawLine of tomlText.replace(/\r/g, "").split("\n")) {
    const line = rawLine.trim();
    const sec = /^\[mcp_servers\.([^\]]+)\]$/.exec(line);
    if (sec) {
      current = sec[1].trim().replace(/^["']|["']$/g, "");
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    if (current) {
      const m = /^url\s*=\s*"([^"]+)"/.exec(line);
      if (m) out[current] = m[1];
    }
  }
  return out;
}

// Parse top-level subcommands from standard Click/Commander/Clap/Cobra/oclif --help text.
export function parseHelpCommands(helpText) {
  if (!helpText) return [];
  const cmds = new Set();
  let inSection = false;
  for (const raw of helpText.replace(/\r/g, "").split("\n")) {
    const trimmed = raw.trim();
    if (/^(Commands|Available Commands|Core Commands|Additional Commands|Subcommands|COMMANDS|TOPICS):?$/i.test(trimmed)) {
      inSection = true;
      continue;
    }
    if (inSection && /^[A-Z][A-Za-z0-9 _-]+:$/.test(trimmed) && !/^(Commands|Available Commands|Core Commands|Additional Commands|Subcommands|COMMANDS|TOPICS):?$/i.test(trimmed)) {
      inSection = false;
      continue;
    }
    if (!inSection) continue;
    // Match indented lowercase command lines like "  decide   Answer questions..." or "  pr:          Manage pull requests"
    const m = /^\s{1,4}([a-z][a-z0-9_-]*(?:\|[a-z][a-z0-9_-]*)?):?(?:\s|$)/.exec(raw);
    if (m) {
      const name = m[1].split("|")[0];
      if (!name.startsWith("-") && name !== "help" && name !== "completion") cmds.add(name);
    }
  }
  return [...cmds].sort();
}

function matchesDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

export function normalizeServiceKey(name, url) {
  const host = (() => {
    try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
  })();
  if (matchesDomain(host, "parallel.ai")) return "parallel";
  if (matchesDomain(host, "firecrawl.dev")) return "firecrawl";
  if (host === "docs.mcp.cloudflare.com") return "cloudflare-docs";
  if (matchesDomain(host, "cloudflare.com")) return "cloudflare";
  if (matchesDomain(host, "openseo.so")) return "openseo";
  return name.toLowerCase();
}

export function canonicalizeMcpUrl(url) {
  // Client-specific suffix like /mcp/claude vs /mcp is expected for Claude plugin; compare stripped form separately.
  return url.replace(/\/claude$/, "").replace(/\/$/, "");
}

function collectJsonMcpUrls(file, sourceLabel, entries, readFile) {
  const j = readJsonSafe(file, readFile);
  const servers = j?.mcpServers || j?.mcp?.servers;
  if (!servers || typeof servers !== "object") return;
  for (const [name, cfg] of Object.entries(servers)) {
    if (cfg && typeof cfg.url === "string" && /^https?:\/\//.test(cfg.url)) {
      entries.push({ source: sourceLabel, name, url: cfg.url });
    }
  }
}

export function collectInstalledPlugins(home, deps = {}) {
  const readFile = deps.readFile || readFileSync;
  const readdir = deps.readdir || readdirSync;
  const exists = deps.exists || existsSync;

  const installedFile = join(home, ".claude", "plugins", "installed_plugins.json");
  const settingsFile = join(home, ".claude", "settings.json");
  const installedJson = readJsonSafe(installedFile, readFile);
  const settingsJson = readJsonSafe(settingsFile, readFile);
  const enabledMap = settingsJson?.enabledPlugins || {};
  const pluginsObj = installedJson?.plugins || installedJson || {};

  const plugins = [];
  for (const [id, val] of Object.entries(pluginsObj)) {
    const rec = Array.isArray(val) ? val[0] : val;
    if (!rec || typeof rec !== "object") continue;
    const installPath = rec.installPath || "";
    const skills = [];
    const mcpUrls = [];

    if (installPath && exists(installPath)) {
      const skillsDir = join(installPath, "skills");
      if (exists(skillsDir)) {
        try {
          for (const d of readdir(skillsDir, { withFileTypes: true })) {
            if (d.isDirectory()) skills.push(d.name);
          }
        } catch {}
      }
      for (const rel of [".mcp.json", ".claude-plugin/plugin.json"]) {
        const j = readJsonSafe(join(installPath, rel), readFile);
        const servers = j?.mcpServers;
        if (servers && typeof servers === "object") {
          for (const [name, cfg] of Object.entries(servers)) {
            if (cfg && typeof cfg.url === "string" && /^https?:\/\//.test(cfg.url)) {
              mcpUrls.push({ name, url: cfg.url, from: rel });
            }
          }
        }
      }
    }

    plugins.push({
      id,
      version: rec.version || null,
      enabled: enabledMap[id] !== false,
      skills: skills.sort(),
      mcpUrls,
    });
  }
  return plugins.sort((a, b) => a.id.localeCompare(b.id));
}

export function collectCliSurfaces(home, deps = {}) {
  const exists = deps.exists || existsSync;
  const run = deps.run || ((cmd, args, env) => {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10000, env: { ...process.env, ...env } });
    return (r.stdout || "") + "\n" + (r.stderr || "");
  });
  const binDir = join(home, ".local", "bin");
  const sysBins = ["/usr/bin", "/usr/local/bin"];
  const surfaces = {};
  for (const probe of CLI_PROBES) {
    let target = join(binDir, probe.bin);
    if (!exists(target)) {
      if (!probe.allowPath) continue;
      const found = sysBins.map((d) => join(d, probe.bin)).find((p) => exists(p));
      if (!found) continue;
      target = found;
    }
    const help = run(target, probe.args, probe.env);
    const cmds = parseHelpCommands(help);
    if (cmds.length) surfaces[probe.id] = cmds;
  }
  return surfaces;
}

// Hosted tools whose catalog feed is "none" (no automated version-feed tracking).
export function findCatalogBlindSpots(catalog) {
  const out = [];
  for (const tool of catalog?.tools || []) {
    if (tool.lifecycle === "retired" || tool.lifecycle === "watching") continue;
    const hostedNone = (tool.parts || []).filter(
      (p) =>
        p.feed?.kind === "none" &&
        (p.installed?.kind === "hosted" || p.name === "service" || p.name === "mcp") &&
        !/own hosted|own;|Ubuntu|apt|snap/i.test(p.feed?.reason || "")
    );
    if (hostedNone.length) {
      out.push({
        id: tool.id,
        name: tool.name,
        lifecycle: tool.lifecycle,
        parts: hostedNone.map((p) => p.name),
        docs: HOSTED_VENDOR_DOCS[tool.id] || (tool.website ? [tool.website] : []),
      });
    }
  }
  return out;
}

// Whole-stack external vendor watch list (ALL active/trial external tools with vendor roadmaps,
// including tools with version feeds like Jev, Browserbase, Shopify, Codex, Claude Code, etc.).
export function findVendorWatchList(catalog) {
  const out = [];
  for (const tool of catalog?.tools || []) {
    if (tool.lifecycle !== "active" && tool.lifecycle !== "trial") continue;
    if (/TOKYO-BEANS\//i.test(tool.repository || "") || /TOKYO-BEANS\//i.test(tool.website || "")) continue;
    const docs = HOSTED_VENDOR_DOCS[tool.id];
    const hasHostedOrPlugin = (tool.parts || []).some(
      (p) =>
        (p.installed?.kind === "hosted" || p.installed?.kind === "plugin" || p.name === "service" || p.name === "mcp") &&
        !/own hosted|own;|Ubuntu|apt|snap/i.test(p.feed?.reason || "")
    );
    if (!docs && !hasHostedOrPlugin) continue;
    out.push({
      id: tool.id,
      name: tool.name,
      category: tool.category || null,
      lifecycle: tool.lifecycle,
      docs: docs || (tool.website ? [tool.website] : []),
    });
  }
  return out;
}

// Surface catalog renewal/expiry/review dates within windowDays (including overdue).
export function findUpcomingDates(catalog, now = Date.now(), windowDays = 30) {
  const cutoff = now + windowDays * 86400_000;
  const out = [];
  for (const tool of catalog?.tools || []) {
    if (tool.lifecycle === "retired") continue;
    for (const d of tool.dates || []) {
      const ts = Date.parse(`${d.on}T00:00:00Z`);
      if (!Number.isFinite(ts)) continue;
      if (ts <= cutoff) {
        const daysLeft = Math.ceil((ts - now) / 86400_000);
        out.push({ id: tool.id, name: tool.name, label: d.label, on: d.on, daysLeft });
      }
    }
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id));
}

export function auditCapabilityDrift(opts = {}, deps = {}) {
  const home = opts.home || homedir();
  const catalogPath = opts.catalogPath || DEFAULT_CATALOG;
  const baselinePath = opts.baselinePath || join(home, ".local", "share", "stack-updates", "capability-baseline.json");
  const now = opts.now ?? Date.now();
  const readFile = deps.readFile || readFileSync;
  const exists = deps.exists || existsSync;

  const catalog = readJsonSafe(catalogPath, readFile) || { tools: [] };
  const plugins = collectInstalledPlugins(home, deps);
  const cliSurfaces = collectCliSurfaces(home, deps);

  // 1. Collect MCP URLs across Claude, Codex, Gemini, and Claude plugins.
  const ignoredIds = new Set((catalog.ignored || []).map((i) => i?.name).filter(Boolean));
  const mcpEntries = [];
  collectJsonMcpUrls(join(home, ".claude.json"), "claude", mcpEntries, readFile);
  collectJsonMcpUrls(join(home, ".gemini", "config", "mcp_config.json"), "gemini", mcpEntries, readFile);
  const codexUrls = parseCodexMcpUrls(readTextSafe(join(home, ".codex", "config.toml"), readFile));
  for (const [name, url] of Object.entries(codexUrls)) {
    mcpEntries.push({ source: "codex", name, url });
  }
  for (const p of plugins) {
    if (!p.enabled && ignoredIds.has(p.id)) continue; // intentionally disabled & tracked in catalog.ignored
    for (const m of p.mcpUrls) {
      mcpEntries.push({ source: `plugin:${p.id}${p.enabled ? "" : " (disabled)"}`, name: m.name, url: m.url, enabled: p.enabled });
    }
  }

  const legacyMcps = [];
  const byService = new Map();
  for (const e of mcpEntries) {
    if (LEGACY_MCP_URLS[e.url]) {
      legacyMcps.push({ ...e, reason: LEGACY_MCP_URLS[e.url] });
    }
    if (e.enabled === false) continue;
    const svc = normalizeServiceKey(e.name, e.url);
    if (!byService.has(svc)) byService.set(svc, []);
    byService.get(svc).push(e);
  }

  const divergedMcps = [];
  for (const [service, list] of byService.entries()) {
    const canonicals = new Set(list.map((x) => canonicalizeMcpUrl(x.url)));
    if (canonicals.size > 1) {
      divergedMcps.push({
        service,
        endpoints: list.map((x) => ({ source: x.source, name: x.name, url: x.url })),
      });
    }
  }

  // 2. Check installed plugins against catalog.json active/trial plugin IDs and ignored list.
  const catalogPluginIds = new Set();
  for (const tool of catalog.tools || []) {
    for (const part of tool.parts || []) {
      if (part.installed?.kind === "plugin" && part.installed.id) {
        catalogPluginIds.add(part.installed.id);
      }
    }
  }
  const unlistedPlugins = plugins
    .filter((p) => {
      if (catalogPluginIds.has(p.id) || BUILTIN_PLUGINS.has(p.id)) return false;
      if (ignoredIds.has(p.id) && !p.enabled) return false; // intentionally kept disabled per catalog.ignored
      return true;
    })
    .map((p) => ({
      id: p.id,
      version: p.version,
      enabled: p.enabled,
      ignoredButEnabled: ignoredIds.has(p.id) && p.enabled,
      skillsCount: p.skills.length,
    }));

  // 3. Diff CLI commands & plugin skills against saved baseline.
  const currentSnapshot = {
    cli: cliSurfaces,
    pluginSkills: Object.fromEntries(plugins.filter((p) => p.enabled && p.skills.length).map((p) => [p.id, p.skills])),
  };
  const baseline = exists(baselinePath) ? readJsonSafe(baselinePath, readFile) : null;
  const newCliCommands = [];
  const newPluginSkills = [];

  if (baseline) {
    for (const [cli, cmds] of Object.entries(currentSnapshot.cli)) {
      const prev = new Set(baseline.cli?.[cli] || []);
      const added = cmds.filter((c) => !prev.has(c));
      if (added.length) newCliCommands.push({ cli, added });
    }
    for (const [pid, skills] of Object.entries(currentSnapshot.pluginSkills)) {
      const prev = new Set(baseline.pluginSkills?.[pid] || []);
      const added = skills.filter((s) => !prev.has(s));
      if (added.length) newPluginSkills.push({ plugin: pid, added });
    }
  }

  // 4. Whole-stack vendor watch list + hosted feed=none blind spots + upcoming renewal/review dates.
  const hostedBlindSpots = findCatalogBlindSpots(catalog);
  const vendorWatchList = findVendorWatchList(catalog);
  const upcomingDates = findUpcomingDates(catalog, now, 30);

  return {
    checkedAt: new Date(now).toISOString(),
    baselinePresent: Boolean(baseline),
    baselinePath,
    probedClis: Object.keys(cliSurfaces).sort(),
    legacyMcps,
    divergedMcps,
    unlistedPlugins,
    newCliCommands,
    newPluginSkills,
    hostedBlindSpots,
    vendorWatchList,
    upcomingDates,
    snapshot: currentSnapshot,
  };
}

export function formatReport(res) {
  const lines = [];
  const issues =
    res.legacyMcps.length +
    res.divergedMcps.length +
    res.unlistedPlugins.length +
    res.newCliCommands.length +
    res.newPluginSkills.length;

  lines.push(
    `Capability drift check: ${issues} finding(s) across ${res.probedClis.length} probed CLI(s) and ${res.vendorWatchList.length} watched vendor(s)${res.baselinePresent ? "" : " (no local baseline yet — run init)"}`
  );
  for (const m of res.legacyMcps) {
    lines.push(`- [LEGACY MCP] ${m.source} (${m.name}): ${m.url} — ${m.reason}`);
  }
  for (const d of res.divergedMcps) {
    const eps = d.endpoints.map((e) => `${e.source}=${e.url}`).join(", ");
    lines.push(`- [DIVERGED MCP] ${d.service}: ${eps}`);
  }
  for (const p of res.unlistedPlugins) {
    const tag = p.ignoredButEnabled ? "IGNORED PLUGIN ENABLED" : "UNLISTED PLUGIN";
    lines.push(`- [${tag}] ${p.id} v${p.version ?? "?"} (${p.enabled ? "enabled" : "disabled"}, ${p.skillsCount} skills)`);
  }
  for (const c of res.newCliCommands) {
    lines.push(`- [NEW CLI COMMANDS] ${c.cli}: ${c.added.join(", ")}`);
  }
  for (const s of res.newPluginSkills) {
    lines.push(`- [NEW PLUGIN SKILLS] ${s.plugin}: ${s.added.join(", ")}`);
  }
  for (const u of res.upcomingDates || []) {
    lines.push(`- [UPCOMING DATE] ${u.name}: ${u.label} (${u.on}, ${u.daysLeft}d)`);
  }
  lines.push(`Whole-stack vendor sweep (${res.vendorWatchList.length}): ${res.vendorWatchList.map((v) => v.id).join(", ") || "none"}`);
  lines.push(`Hosted feed=none blind spots (${res.hostedBlindSpots.length}): ${res.hostedBlindSpots.map((h) => h.id).join(", ") || "none"}`);
  return lines.join("\n");
}

function isMain(url) {
  return process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(url));
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const cmd = args.find((a) => !a.startsWith("-")) || "check";
  const asJson = args.includes("--json");
  const baselineIdx = args.indexOf("--baseline");
  const baselinePath = baselineIdx >= 0 ? args[baselineIdx + 1] : undefined;
  const catalogIdx = args.indexOf("--catalog");
  const catalogPath = catalogIdx >= 0 ? args[catalogIdx + 1] : undefined;

  const res = auditCapabilityDrift({ baselinePath, catalogPath });
  if (cmd === "init") {
    mkdirSync(dirname(res.baselinePath), { recursive: true });
    writeFileSync(res.baselinePath, JSON.stringify({ updatedAt: res.checkedAt, ...res.snapshot }, null, 2) + "\n");
    console.log(asJson ? JSON.stringify({ ok: true, baselinePath: res.baselinePath, probedClis: res.probedClis, ...res.snapshot }, null, 2) : `Saved capability baseline (${res.probedClis.length} CLIs) to ${res.baselinePath}`);
  } else {
    console.log(asJson ? JSON.stringify(res, null, 2) : formatReport(res));
  }
}
