// The dispatch profiles: agent files, the connector register and the recipe's tables agree.
import test from "node:test";
import assert from "node:assert/strict";
import { checkAgents, readAgents } from "./agents.mjs";

const real = readAgents();
const errors = (o = {}) => checkAgents({ ...real, ...o });
const edit = (name, fn) => real.files.map((f) => (f.name === name ? { ...f, text: fn(f.text) } : f));

test("the real files pass", () => {
  assert.deepEqual(errors(), []);
  assert.deepEqual(real.files.map((f) => f.name).sort(), ["mechanical", "reader", "reader-graph", "research", "review"]);
});

// The reviewer steps of the sa-* workflows read text other people wrote. Their limit is this
// list, so a change to it is a deliberate change to this test.
test("the reader profiles list read tools only, each by name", () => {
  const tools = (name) => real.files.find((f) => f.name === name)?.text.match(/^tools: (.*)$/m)?.[1];
  assert.equal(tools("reader"), "Read, Grep, Glob");
  assert.equal(
    tools("reader-graph"),
    "Read, Grep, Glob, mcp__graphify__graphify_find, mcp__graphify__graphify_callers, mcp__graphify__graphify_impact, mcp__graphify__graphify_trace",
  );
  for (const name of ["reader", "reader-graph"]) {
    const text = real.files.find((f) => f.name === name)?.text ?? "";
    assert.match(text, /^description: .*no shell, no file write, no tool search, no subagent/m, name);
    assert.doesNotMatch(text, /^disallowedTools:/m, `${name}: a closed list needs no second list`);
  }
});

test("what a description promises, the tool list keeps", () => {
  const add = (name, tool) => errors({ files: edit(name, (t) => t.replace(/^tools: (.*)$/m, `tools: $1, ${tool}`)) });
  for (const tool of ["Bash", "PowerShell"]) assert.ok(add("reader", tool).some((e) => e.includes(`reader: the description says "no shell", but tools lists ${tool}`)), tool);
  for (const tool of ["Write", "Edit", "NotebookEdit"]) assert.ok(add("reader", tool).some((e) => e.includes(`reader: the description says "no file write", but tools lists ${tool}`)), tool);
  assert.ok(add("reader", "ToolSearch").some((e) => e.includes('reader: the description says "no tool search", but tools lists ToolSearch')));
  assert.ok(add("reader", "Agent").some((e) => e.includes('reader: the description says "no subagent", but tools lists Agent')));
  // "no file writes" in the research profile is the same promise.
  assert.ok(add("research", "Bash").some((e) => e.includes('research: the description says "no shell", but tools lists Bash')));
  assert.ok(add("research", "Write").some((e) => e.includes('research: the description says "no file write", but tools lists Write')));
  // A wildcard takes every tool its server has or adds: not in a list that promises no tool search.
  assert.ok(add("reader-graph", "mcp__graphify__*").some((e) => e.includes('reader-graph: the description says "no tool search", but tools lists mcp__graphify__*')));
  assert.ok(add("reader", "*").some((e) => e.includes("reader: * is not a tool name")));
  // A profile that promises nothing of the kind keeps its shell.
  assert.deepEqual(add("mechanical", "PowerShell"), []);
});

test("model and effort are required and reject non-top models or below-high effort", () => {
  assert.ok(errors({ files: edit("mechanical", (t) => t.replace(/^model: .*\n/m, "")) }).some((e) => /mechanical: model/.test(e)));
  for (const badModel of ["haiku", "sonnet"])
    assert.ok(errors({ files: edit("mechanical", (t) => t.replace(/^model: .*$/m, `model: ${badModel}`)) }).some((e) => /mechanical: model/.test(e)), badModel);
  for (const badEffort of ["low", "medium", "xhigh", "max", "extreme"])
    assert.ok(errors({ files: edit("mechanical", (t) => t.replace(/^effort: .*$/m, `effort: ${badEffort}`)) }).some((e) => /mechanical: effort/.test(e)), badEffort);
});

test("a profile needs its own tool list", () => {
  assert.ok(errors({ files: edit("review", (t) => t.replace(/^tools: .*\n/m, "")) }).some((e) => /review: tools/.test(e)));
});

test("a profile resolves to the same tools in the foreground and the background", () => {
  const files = edit("mechanical", (t) => t.replace(/^tools: (.*)$/m, "tools: $1, AskUserQuestion"));
  assert.ok(errors({ files }).some((e) => /mechanical: AskUserQuestion is not a built-in tool that a background subagent keeps/.test(e)));
});

test("unknown fields and names that differ from the file are caught", () => {
  assert.ok(errors({ files: edit("research", (t) => t.replace(/^model:/m, "colour: red\nmodel:")) }).some((e) => /research: unknown field colour/.test(e)));
  assert.ok(errors({ files: edit("research", (t) => t.replace(/^name: .*$/m, "name: researcher")) }).some((e) => /research: name/.test(e)));
});

test("the description is one short line", () => {
  const long = "x".repeat(201);
  assert.ok(errors({ files: edit("review", (t) => t.replace(/^description: .*$/m, `description: ${long}`)) }).some((e) => /review: description/.test(e)));
  for (const yaml of ["Reads only: no shell.", "Reads only #1."])
    assert.ok(errors({ files: edit("review", (t) => t.replace(/^description: .*$/m, `description: ${yaml}`)) }).some((e) => /review: description must not contain/.test(e)), yaml);
});

test("every MCP server in a tool list is in the connector register", () => {
  const files = edit("research", (t) => t.replace(/^tools: (.*)$/m, "tools: $1, mcp__nosuch__*"));
  assert.ok(errors({ files }).some((e) => /research: mcp__nosuch__\* names no server in connector-register.md/.test(e)));
  const plugin = edit("research", (t) => t.replace(/^tools: (.*)$/m, "tools: $1, mcp__plugin_cloudflare_cloudflare__execute"));
  assert.deepEqual(errors({ files: plugin }), []);
});

test("an MCP entry must use the server's real tool prefix", () => {
  for (const wrong of ["mcp__parallel-search__*", "mcp__plugin_nosuch_parallel-search__*", "mcp__evil_graphify__x", "mcp__Wix__*"]) {
    const files = edit("research", (t) => t.replace(/^tools: (.*)$/m, `tools: $1, ${wrong}`));
    assert.ok(errors({ files }).some((e) => e.includes(`research: ${wrong} names no server`)), wrong);
  }
});

test("built-in names are checked in both lists", () => {
  const typo = edit("review", (t) => t.replace(/^disallowedTools: Edit,/m, "disallowedTools: Edti,"));
  assert.ok(errors({ files: typo }).some((e) => /review: Edti is not a built-in tool/.test(e)));
  const read = edit("review", (t) => t.replace(/^tools: Read,/m, "tools: Raed,"));
  assert.ok(errors({ files: read }).some((e) => /review: Raed is not a built-in tool that a background subagent keeps/.test(e)));
});

test("a profile has one row in the subagent table", () => {
  const row = real.profilesText.match(/^\| mechanical \|.*$/m)[0];
  const profilesText = real.profilesText.replace(row, `${row.replace(" opus | high ", " sonnet | high ")}\n${row}`);
  assert.ok(errors({ profilesText }).some((e) => /subagent table: mechanical has more than one row/.test(e)));
});

test("the recipe's subagent table matches the agent files", () => {
  const profilesText = real.profilesText.replace(/^(\| mechanical \|[^|]*\|) opus \|/m, "$1 sonnet |");
  assert.ok(errors({ profilesText }).some((e) => /mechanical: the subagent table says model sonnet/.test(e)));
  const missing = real.profilesText.replace(/^\| review \|.*\n/m, "");
  assert.ok(errors({ profilesText: missing }).some((e) => /review: no row in the subagent table/.test(e)));
});

test("the side-chat table uses real start_session values and enforces top models at high effort", () => {
  const bad = real.profilesText.replace(/^(\| code \| )`claude-opus-5-5`/m, "$1`opus`");
  assert.ok(errors({ profilesText: bad }).some((e) => /side chat code: model/.test(e)));
  for (const banned of ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-1", "claude-fable-5-0"]) {
    const dis = real.profilesText.replace(/^(\| code \| )`claude-opus-5-5`/m, `$1\`${banned}\``);
    assert.ok(errors({ profilesText: dis }).some((e) => /side chat code: model/.test(e)), banned);
  }
  const fable = real.profilesText.replace(/^(\| code \| )`claude-opus-5-5`/m, "$1`claude-fable-5-2`");
  assert.deepEqual(errors({ profilesText: fable }), []);
  for (const newer of ["claude-opus-5-6", "claude-opus-6-0", "claude-fable-5-3"]) {
    const ok = real.profilesText.replace(/^(\| code \| )`claude-opus-5-5`/m, `$1\`${newer}\``);
    assert.deepEqual(errors({ profilesText: ok }), [], newer);
  }
  for (const eff of ["low", "medium"]) {
    const low = real.profilesText.replace(/^(\| code \| `claude-opus-5-5` \| )high/m, `$1${eff}`);
    assert.ok(errors({ profilesText: low }).some((e) => /side chat code: effort/.test(e)), eff);
  }
  const mode = real.profilesText.replace(/^(\| ops-deploy \|.*?\| )`default`/m, "$1`ask`");
  assert.ok(errors({ profilesText: mode }).some((e) => /side chat ops-deploy: permission mode/.test(e)));
  const gone = real.profilesText.replace(/^\| design \|.*\n/m, "");
  assert.ok(errors({ profilesText: gone }).some((e) => /side-chat table needs code, design and ops-deploy/.test(e)));
});
