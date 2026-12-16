#!/usr/bin/env node
// Local mechanical capability & config drift check ($0, no network, never reads secrets).
// Catches:
// 1) Legacy or cross-provider diverged MCP URLs (Claude, Codex, Gemini, installed plugins).
// 2) Retired or unlisted plugins left installed on disk.
// 3) Newly added CLI subcommands or plugin skill folders since the saved local baseline.
// 4) Hosted catalog tools with feed.kind === "none" (blind spots for monthly $0 doc sweeps).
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

// Public agent-friendly docs/pricing/changelog endpoints for hosted vendors whose catalog feed is "none".
// Scraped at $0 via firecrawl-local (FIRECRAWL_CLOUD=off --public-only) during monthly capability audits.
export const HOSTED_VENDOR_DOCS = Object.freeze({
  parallel: ["https://docs.parallel.ai/getting-started/pricing", "https://docs.parallel.ai/resources/changelog"],
  firecrawl: ["https://www.firecrawl.dev/pricing.md", "https://www.firecrawl.dev/pricing"],
  jev: ["https://docs.typesafe.ai/", "https://docs.typesafe.ai/pricing"],
  cloudflare: ["https://developers.cloudflare.com/changelog/"],
  vercel: ["https://vercel.com/changelog"],
  posthog: ["https://posthog.com/changelog"],
  browserbase: ["https://www.browserbase.com/changelog"],
  graphify: ["https://graphify.com/"],
  github: ["https://github.blog/changelog/"],
  "claude-design": ["https://claude.ai"],
});

// Built-in or non-catalog LSP/utility plugins that should not be flagged as retired tools.
const BUILTIN_PLUGINS = new Set([
  "typescript-lsp@claude-plugins-official",
  "pyright-lsp@claude-plugins-official",
]);

const CLI_PROBES = Object.freeze([
  { id: "parallel-cli", bin: "parallel-cli", args: ["--help"], env: {} },
  { id: "firecrawl", bin: "firecrawl", args: ["--help"], env: {} },
  { id: "firecrawl-local", bin: "firecrawl-local", args: ["--help"], env: { FIRECRAWL_CLOUD: "off" } },
  { id: "browse", bin: "browse", args: ["--help"], env: {} },
  { id: "graphify", bin: "graphify", args: ["--help"], env: { GRAPHIFY_NO_CTA: "1" } },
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

// Parse top-level subcommands from standard Click/Commander/Clap/oclif --help text.
export function parseHelpCommands(helpText) {
  if (!helpText) return [];
  const cmds = new Set();
  let inSection = false;
  for (const raw of helpText.replace(/\r/g, "").split("\n")) {
    const trimmed = raw.trim();
    if (/^(Commands|COMMANDS|TOPICS):?$/i.test(trimmed)) {
      inSection = true;
      continue;
    }
    if (inSection && /^[A-Z][A-Za-z0-9 _-]+:$/.test(trimmed) && !/^(Commands|COMMANDS|TOPICS):?$/i.test(trimmed)) {
      inSection = false;
      continue;
    }
    if (!inSection) continue;
    // Match indented command lines like "  decide   Answer questions..." or "  list|list-tools [options]  ..."
    const m = /^\s{2,4}([a-z][a-z0-9_-]*(?:\|[a-z][a-z0-9_-]*)?)(?:\s|$)/i.exec(raw);
    if (m) {
      const name = m[1].split("|")[0];
      if (!name.startsWith("-") && name !== "help") cmds.add(name);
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
  const surfaces = {};
  for (const probe of CLI_PROBES) {
    const full = join(binDir, probe.bin);
    if (!exists(full)) continue;
    const help = run(full, probe.args, probe.env);
    const cmds = parseHelpCommands(help);
    if (cmds.length) surfaces[probe.id] = cmds;
  }
  return surfaces;
}

export function findCatalogBlindSpots(catalog) {
  const out = [];
  for (const tool of catalog?.tools || []) {
    if (tool.lifecycle === "retired") continue;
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

export function auditCapabilityDrift(opts = {}, deps = {}) {
  const home = opts.home || homedir();
  const catalogPath = opts.catalogPath || DEFAULT_CATALOG;
  const baselinePath = opts.baselinePath || join(home, ".local", "share", "stack-updates", "capability-baseline.json");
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

  // 2. Check installed plugins against catalog.json active/trial plugin IDs.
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

  // 4. Hosted vendor blind-spot watch list (catalog feed.kind === "none").
  const hostedBlindSpots = findCatalogBlindSpots(catalog);

  return {
    checkedAt: new Date().toISOString(),
    baselinePresent: Boolean(baseline),
    baselinePath,
    legacyMcps,
    divergedMcps,
    unlistedPlugins,
    newCliCommands,
    newPluginSkills,
    hostedBlindSpots,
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

  lines.push(`Capability drift check: ${issues} finding(s)${res.baselinePresent ? "" : " (no local baseline yet — run init)"}`);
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
  lines.push(`Hosted blind spots (feed=none, for monthly $0 doc sweep): ${res.hostedBlindSpots.map((h) => h.id).join(", ") || "none"}`);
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
    console.log(asJson ? JSON.stringify({ ok: true, baselinePath: res.baselinePath, ...res.snapshot }, null, 2) : `Saved capability baseline to ${res.baselinePath}`);
  } else {
    console.log(asJson ? JSON.stringify(res, null, 2) : formatReport(res));
  }
}
