import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  auditCapabilityDrift,
  findUpcomingDates,
  findVendorWatchList,
  formatReport,
  normalizeServiceKey,
  parseCodexMcpUrls,
  parseHelpCommands,
} from "../plugins/cookbook/skills/cookbook/scripts/capability-drift.mjs";

test("normalizeServiceKey enforces exact domain boundaries", () => {
  assert.equal(normalizeServiceKey("p", "https://mcp.parallel.ai/mcp"), "parallel");
  assert.equal(normalizeServiceKey("p", "https://parallel.ai/mcp"), "parallel");
  assert.equal(normalizeServiceKey("p", "https://evilparallel.ai/mcp"), "p");
  assert.equal(normalizeServiceKey("cf", "https://docs.mcp.cloudflare.com/mcp"), "cloudflare-docs");
  assert.equal(normalizeServiceKey("cf", "https://evilcloudflare.com/mcp"), "cf");
});

test("parseCodexMcpUrls extracts only MCP server URLs and ignores tokens/headers", () => {
  const toml = `
[mcp_servers.parallel-search]
url = "https://search.parallel.ai/mcp"
bearer_token = "never-read-this"

[mcp_servers.firecrawl]
url = "https://mcp.firecrawl.dev/v2/mcp"
http_headers_helper = "/usr/bin/node /home/agent/.local/bin/key-header.mjs firecrawl"

[other_section]
url = "https://ignored.example.com"
`;
  assert.deepEqual(parseCodexMcpUrls(toml), {
    "parallel-search": "https://search.parallel.ai/mcp",
    firecrawl: "https://mcp.firecrawl.dev/v2/mcp",
  });
});

test("parseHelpCommands extracts Click and Commander subcommands", () => {
  const clickHelp = `
Usage: parallel-cli [OPTIONS] COMMAND [ARGS]...

Commands:
  decide     Answer questions using current web evidence.
  extract    Extract content from URLs as clean markdown.
  search     Search the web.
`;
  assert.deepEqual(parseHelpCommands(clickHelp), ["decide", "extract", "search"]);

  const commanderHelp = `
Usage: firecrawl [options] [command]

Commands:
  scrape [options] [urls...]    Scrape URLs
  interact [options] [args...]  Live browser session
  list|list-tools [options]     Browse Alexandria
  help [command]                Display help
`;
  const cobraHelp = `
Work seamlessly with GitHub from the command line.

CORE COMMANDS
  pr:          Manage pull requests
  issue:       Manage issues

ADDITIONAL COMMANDS
  api:         Make an authenticated GitHub API request
`;
  assert.deepEqual(parseHelpCommands(cobraHelp), ["api", "issue", "pr"]);
});

test("findVendorWatchList covers all active/trial external vendors and findUpcomingDates surfaces 30d renewals", () => {
  const catalog = {
    tools: [
      { id: "jev", name: "TypeSafe / Jev", category: "Development", lifecycle: "active", website: "https://docs.typesafe.ai/", parts: [{ name: "models", installed: { kind: "hosted" }, feed: { kind: "jevModels" } }] },
      { id: "spine", name: "Spine", category: "Infrastructure", lifecycle: "active", repository: "TOKYO-BEANS/spine", website: "https://spine.nofix.dev/", parts: [{ name: "service", installed: { kind: "hosted" }, feed: { kind: "none", reason: "own hosted" } }], dates: [{ label: "Stop #1 review", on: "2026-12-17" }] },
      { id: "boat", name: "boat", category: "Infrastructure", lifecycle: "active", website: "https://boat.dev/", parts: [{ name: "cli", installed: { kind: "command" }, feed: { kind: "none" } }], dates: [{ label: "boat plan renews", on: "2026-12-16" }] },
      { id: "create-t3-app", name: "create-t3-app", category: "Development", lifecycle: "watching", website: "https://create.t3.gg/", parts: [] },
    ],
  };
  const vendors = findVendorWatchList(catalog);
  assert.deepEqual(vendors.map((v) => v.id), ["jev", "boat"]);
  assert.ok(vendors[0].docs.includes("https://docs.typesafe.ai/pricing"));

  const now = Date.parse("2026-12-16T09:00:00Z");
  const dates = findUpcomingDates(catalog, now, 30);
  assert.deepEqual(dates.map((d) => d.id), ["boat", "spine"]);
});

test("auditCapabilityDrift flags legacy MCPs, diverged endpoints, unlisted plugins, and new CLI commands/skills", () => {
  const dir = mkdtempSync(join(tmpdir(), "cap-drift-"));
  try {
    const home = join(dir, "home");
    const bin = join(home, ".local", "bin");
    const state = join(home, ".local", "share", "stack-updates");
    const pluginA = join(home, ".claude", "plugins", "cache", "parallel", "0.13.2");
    const pluginB = join(home, ".claude", "plugins", "cache", "firecrawl", "2.0.0");
    const pluginRetired = join(home, ".claude", "plugins", "cache", "openseo", "1.0.37");

    for (const p of [
      bin,
      state,
      join(home, ".codex"),
      join(home, ".claude", "plugins"),
      join(pluginA, ".claude-plugin"),
      join(pluginA, "skills", "parallel-web-search"),
      join(pluginA, "skills", "parallel-decide"),
      join(pluginB, ".claude-plugin"),
      join(pluginRetired, ".claude-plugin"),
    ]) mkdirSync(p, { recursive: true });

    // Create stub executables so existsSync sees them.
    writeFileSync(join(bin, "parallel-cli"), "#!/bin/sh\n");
    writeFileSync(join(bin, "firecrawl"), "#!/bin/sh\n");

    writeFileSync(join(home, ".claude.json"), JSON.stringify({
      mcpServers: {
        firecrawl: { type: "http", url: "https://mcp.firecrawl.dev/v2/mcp" },
      },
    }));
    writeFileSync(join(home, ".codex", "config.toml"), `
[mcp_servers.parallel-search]
url = "https://search.parallel.ai/mcp"
`);
    writeFileSync(join(pluginA, ".claude-plugin", "plugin.json"), JSON.stringify({
      mcpServers: { "parallel-search": { type: "http", url: "https://mcp.parallel.ai/mcp/claude" } },
    }));
    writeFileSync(join(pluginB, ".claude-plugin", "plugin.json"), JSON.stringify({
      mcpServers: { firecrawl: { type: "http", url: "https://mcp.firecrawl.dev/v2/mcp-search" } },
    }));
    writeFileSync(join(pluginRetired, ".claude-plugin", "plugin.json"), JSON.stringify({
      mcpServers: { openseo: { type: "http", url: "https://app.openseo.so/mcp" } },
    }));
    writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({
      plugins: {
        "parallel@parallel-agent-skills": [{ version: "0.13.2", installPath: pluginA }],
        "firecrawl@claude-plugins-official": [{ version: "2.0.0", installPath: pluginB }],
        "openseo@openseo": [{ version: "1.0.37", installPath: pluginRetired }],
      },
    }));
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({
      enabledPlugins: {
        "parallel@parallel-agent-skills": true,
        "firecrawl@claude-plugins-official": true,
        "openseo@openseo": false,
      },
    }));

    const baselinePath = join(state, "capability-baseline.json");
    writeFileSync(baselinePath, JSON.stringify({
      cli: { "parallel-cli": ["search"], firecrawl: ["scrape"] },
      pluginSkills: { "parallel@parallel-agent-skills": ["parallel-web-search"] },
    }));

    const catalogPath = join(dir, "catalog.json");
    writeFileSync(catalogPath, JSON.stringify({
      version: 1,
      tools: [
        {
          id: "parallel",
          name: "Parallel",
          lifecycle: "active",
          parts: [
            { name: "plugin", installed: { kind: "plugin", id: "parallel@parallel-agent-skills" }, feed: { kind: "marketplace" } },
            { name: "mcp", installed: { kind: "hosted" }, feed: { kind: "none", reason: "docs build id changes" } },
          ],
        },
        {
          id: "firecrawl",
          name: "Firecrawl",
          lifecycle: "active",
          parts: [
            { name: "plugin", installed: { kind: "plugin", id: "firecrawl@claude-plugins-official" }, feed: { kind: "marketplace" } },
            { name: "mcp", installed: { kind: "hosted" }, feed: { kind: "none", reason: "live star count" } },
          ],
        },
      ],
    }));

    const res = auditCapabilityDrift(
      { home, catalogPath, baselinePath },
      {
        run: (cmd) => {
          if (cmd.endsWith("parallel-cli")) return "Commands:\n  decide  Web decisions\n  search  Web search\n";
          if (cmd.endsWith("firecrawl")) return "Commands:\n  interact  Live browser\n  scrape  Scrape URL\n";
          return "";
        },
      }
    );

    assert.equal(res.baselinePresent, true);
    assert.ok(res.legacyMcps.some((m) => m.source === "codex" && m.url === "https://search.parallel.ai/mcp"));
    assert.ok(res.legacyMcps.some((m) => m.url === "https://app.openseo.so/mcp"));
    assert.ok(res.divergedMcps.some((d) => d.service === "parallel"));
    assert.ok(res.divergedMcps.some((d) => d.service === "firecrawl"));
    assert.deepEqual(res.unlistedPlugins, [{ id: "openseo@openseo", version: "1.0.37", enabled: false, ignoredButEnabled: false, skillsCount: 0 }]);
    assert.deepEqual(res.newCliCommands, [
      { cli: "parallel-cli", added: ["decide"] },
      { cli: "firecrawl", added: ["interact"] },
    ]);
    assert.deepEqual(res.newPluginSkills, [
      { plugin: "parallel@parallel-agent-skills", added: ["parallel-decide"] },
    ]);
    assert.deepEqual(res.hostedBlindSpots.map((h) => h.id), ["parallel", "firecrawl"]);

    const txt = formatReport(res);
    assert.match(txt, /\[LEGACY MCP\]/);
    assert.match(txt, /\[DIVERGED MCP\] firecrawl/);
    assert.match(txt, /\[UNLISTED PLUGIN\] openseo@openseo/);
    assert.match(txt, /\[NEW CLI COMMANDS\] parallel-cli: decide/);

    // Verify catalog.ignored behavior: disabled ignored plugin is skipped; enabled ignored plugin is flagged.
    writeFileSync(catalogPath, JSON.stringify({
      version: 1,
      tools: [],
      ignored: [
        { name: "openseo@openseo", reason: "kept disabled until 11 Jan" },
        { name: "parallel@parallel-agent-skills", reason: "should stay disabled" },
      ],
    }));
    const resIgnored = auditCapabilityDrift({ home, catalogPath, baselinePath }, { run: () => "" });
    assert.ok(!resIgnored.unlistedPlugins.some((p) => p.id === "openseo@openseo"));
    assert.ok(!resIgnored.legacyMcps.some((m) => m.url === "https://app.openseo.so/mcp"));
    const enabledIgnored = resIgnored.unlistedPlugins.find((p) => p.id === "parallel@parallel-agent-skills");
    assert.equal(enabledIgnored?.ignoredButEnabled, true);
    assert.match(formatReport(resIgnored), /\[IGNORED PLUGIN ENABLED\] parallel@parallel-agent-skills/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
