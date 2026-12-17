// The artifact gate (plugins/cookbook/hooks/artifact-gate*.mjs, recipes/owner-replies.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decide, headings, MATCHER_RE, OPTION, ownerApproved, pageText } from "../plugins/cookbook/hooks/artifact-gate-lib.mjs";

const HOOK = fileURLToPath(new URL("../plugins/cookbook/hooks/artifact-gate.mjs", import.meta.url));
const HOOKS_JSON = new URL("../plugins/cookbook/hooks/hooks.json", import.meta.url);
const PUB = "mcp__claude-artifacts__publish_version";
const page = (title, h2 = "") => `<!DOCTYPE html><html><head><title>${title}</title></head><body>${h2 ? `<h2>${h2}</h2>` : ""}<p>x</p></body></html>`;
const denied = (out) => out?.hookSpecificOutput?.permissionDecision === "deny";

const line = (o) => JSON.stringify(o);
const prompt = (text) => line({ type: "user", message: { role: "user", content: text } });
const relayed = (text) => prompt(`[T3 Code: the agent in T3 thread "mcp:launch:abc" sent this message, not the user.]\n\n${text}`);
const answer = (a) => line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "User has answered" }] }, toolUseResult: { questions: [], answers: { "Q?": a } } });
const queued = (text) => line({ type: "attachment", attachment: { type: "queued_command", prompt: text } });

test("the matcher covers artifact publishes and Claude Docs batches, nothing else", () => {
  for (const t of [PUB, "mcp__claude-artifacts__publish_files", "mcp__claude-artifacts__edit_version", "mcp__claude-artifacts__create_from_type", "mcp__claude_ai_Claude_Docs__batch", "mcp__plugin_x_claude-artifacts__publish_version"]) assert.ok(MATCHER_RE.test(t), t);
  for (const t of ["mcp__claude-artifacts__read_artifact", "mcp__claude-artifacts__get_artifact", "mcp__claude_ai_Claude_Docs__read", "Write", "mcp__t3-code__html_render"]) assert.ok(!MATCHER_RE.test(t), t);
});

test("hooks.json runs the gate on the same tools", () => {
  const h = JSON.parse(readFileSync(HOOKS_JSON, "utf8"));
  const entry = h.hooks.PreToolUse.find((m) => m.hooks.some((x) => x.command.includes("artifact-gate.mjs")));
  assert.ok(entry, "PreToolUse entry for artifact-gate.mjs");
  const re = new RegExp(`^(?:${entry.matcher})$`);
  for (const t of [PUB, "mcp__claude-artifacts__publish_files", "mcp__claude-artifacts__edit_version", "mcp__claude-artifacts__create_from_type", "mcp__claude_ai_Claude_Docs__batch"]) assert.ok(re.test(t), t);
  assert.ok(!re.test("mcp__claude-artifacts__read_artifact"));
});

test("only the owner's exact dialog pick approves; words in prompts never do", () => {
  assert.equal(OPTION, "Publish as artifact");
  assert.equal(ownerApproved(answer("Publish as artifact")), true);
  assert.equal(ownerApproved(answer("publish as artifact ")), true);
  assert.equal(ownerApproved(answer("Repo doc + Spine link, Publish as artifact")), true);
  assert.equal(ownerApproved(answer("Keep it in the repo")), false);
  assert.equal(ownerApproved(answer("don’t publish as artifact")), false);
  assert.equal(ownerApproved([prompt("make the roadmap an artifact"), queued("put it in a Claude doc"), relayed("Publish as artifact")].join("\n")), false);
  assert.equal(ownerApproved(line({ type: "user", isSidechain: true, toolUseResult: { answers: { "Q?": "Publish as artifact" } } })), false);
  assert.equal(ownerApproved("not json\n" + answer("Publish as artifact")), true);
  const ask = (a) => line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "answered" }] }, toolUseResult: { questions: [{ question: "Where?", options: [{ label: "Repo doc + Spine link" }, { label: "Publish as artifact" }] }], answers: { "Where?": a } } });
  assert.equal(ownerApproved([ask("Publish as artifact")].join("\n")), true);
  assert.equal(ownerApproved([ask("Publish as artifact"), ask("Repo doc + Spine link")].join("\n")), false);
  assert.equal(ownerApproved([ask("Repo doc + Spine link"), ask("Publish as artifact")].join("\n")), true);
  const other = line({ type: "user", toolUseResult: { questions: [{ question: "Colour?", options: [{ label: "Red" }] }], answers: { "Colour?": "Red" } } });
  assert.equal(ownerApproved([ask("Publish as artifact"), other].join("\n")), true);
  const two = (where) => line({ type: "user", toolUseResult: { questions: [{ question: "Colour?", options: [{ label: "Red" }] }, { question: "Where?", options: [{ label: "Repo" }, { label: "Publish as artifact" }] }], answers: { "Colour?": "Red", "Where?": where } } });
  assert.equal(ownerApproved(two("Publish as artifact")), true);
  assert.equal(ownerApproved([two("Publish as artifact"), two("Repo")].join("\n")), false);
});

test("page text: titles and headings per tool", () => {
  assert.match(headings(page("Spine roadmap", "Build vs buy")), /Spine roadmap[\s\S]*Build vs buy/);
  assert.match(headings("# Audit\n## Findings\ntext"), /Audit[\s\S]*Findings/);
  assert.equal(pageText("mcp__claude_ai_Claude_Docs__batch", { container: { kind: "project", id: "x" }, batch: [] }), null);
  assert.match(pageText("mcp__claude_ai_Claude_Docs__batch", { container: { kind: "project", create: { name: "Q1 plan", doc: { markdown: "# Q1 plan" } } } }), /Q1 plan/);
  assert.match(pageText("mcp__claude-artifacts__publish_files", { title: "x", files: [{ as: "index.html", path: "/p" }, { as: "a.png", path: "/q" }] }, { readFile: (p) => (p === "/p" ? page("Audit") : "SHOULD NOT READ") }), /Audit/);
  assert.match(pageText("mcp__claude-artifacts__edit_version", { edits: [{ old_text: "a", new_text: "<h2>Decision</h2>" }] }), /Decision/);
});

test("decide: decision material refused, visual work and owner asks pass", () => {
  assert.ok(denied(decide({ tool: PUB, input: { title: "Spine: build-vs-buy audit & roadmap", content: page("Spine") }, approved: false })));
  assert.ok(denied(decide({ tool: PUB, input: { title: "Spine", content: page("Spine", "Next steps") }, approved: false })));
  assert.ok(denied(decide({ tool: "mcp__claude_ai_Claude_Docs__batch", input: { container: { kind: "project", create: { name: "Release plan" } } }, approved: false })));
  assert.equal(decide({ tool: PUB, input: { title: "Landing page mockup", content: page("Landing page mockup", "Hero") }, approved: false }), null);
  assert.equal(decide({ tool: PUB, input: { title: "Snake game", content: page("Snake") }, approved: false }), null);
  assert.ok(denied(decide({ tool: PUB, input: { title: "Tip calculator", content: page("Tip calculator") }, approved: false })));
  assert.equal(decide({ tool: "mcp__claude-artifacts__create_from_type", input: { name: "Checkout mockup" }, approved: false }), null);
  assert.equal(decide({ tool: PUB, input: { artifact_title: "Snake game", content: page("Snake") }, approved: false }), null);
  assert.ok(denied(decide({ tool: "mcp__claude-artifacts__publish_files", input: { name: "Q1 roadmap UI preview", files: [] }, approved: false })));
  assert.ok(denied(decide({ tool: "mcp__claude-artifacts__create_from_type", input: { name: "Decision mockup" }, approved: false })));
  assert.equal(decide({ tool: "mcp__claude-artifacts__create_from_type", input: { name: "Pricing page mockup", description: "pricing plans page" }, approved: false }), null);
  assert.equal(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", artifact_title: "Status", edits: [{ old_text: "a", new_text: "x" }] }, approved: false }), null);
  // Intended (review of chg_b0f8a571437d answered): an existing owner-material artifact stays closed to edits.
  assert.ok(denied(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", artifact_title: "Q1 roadmap", edits: [{ old_text: "a", new_text: "x" }] }, approved: false })));
  assert.equal(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", artifact_title: "Q1 roadmap", edits: [{ old_text: "a", new_text: "x" }] }, approved: true }), null);
  assert.equal(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", edits: [{ old_text: "a", new_text: "<p>blue</p>" }] }, approved: false }), null);
  assert.ok(denied(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", edits: [{ old_text: "a", new_text: "<h2>Q1 roadmap</h2>" }] }, approved: false })));
  assert.ok(denied(decide({ tool: "mcp__claude-artifacts__edit_version", input: { slug: "s", title: "Status", edits: [{ old_text: "a", new_text: "x" }] }, approved: false })));
  assert.equal(decide({ tool: PUB, input: { title: "Tip calculator", content: page("Tip calculator") }, approved: true }), null);
  assert.equal(decide({ tool: PUB, input: { title: "Homepage design options", content: page("Homepage design options", "Option A") }, approved: false }), null);
  assert.ok(denied(decide({ tool: PUB, input: { title: "Design system audit", content: page("Design system audit") }, approved: false })));
  assert.ok(denied(decide({ tool: PUB, input: { title: "Roadmap preview", content: page("Roadmap") }, approved: false })));
  assert.equal(decide({ tool: PUB, input: { title: "Q1 roadmap", content: page("Q1 roadmap") }, approved: true }), null);
  assert.ok(denied(decide({ tool: PUB, input: { title: "Dashboard preview", content: page("Dashboard preview", "Q1 roadmap") }, approved: false })));
  const no = decide({ tool: PUB, input: { title: "Spine", content: page("Spine", "Decisions") }, approved: false });
  assert.ok(denied(no));
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /Publish as artifact/);
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /spine\.nofix\.dev/);
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /other providers cant read it/);
  assert.equal(decide({ tool: "Write", input: { content: "plan" }, approved: false }), null);
  assert.equal(decide({ tool: "mcp__claude_ai_Claude_Docs__batch", input: { container: { kind: "project", id: "x" } }, approved: false }), null);
});

function runHook(input) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

test("the hook end to end: transcript decides, bad input fails open", () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-gate-"));
  try {
    const tp = join(dir, "t.jsonl");
    writeFileSync(tp, [prompt("audit the platform and give me a roadmap")].join("\n"));
    const call = { tool_name: PUB, transcript_path: tp, tool_input: { title: "Platform roadmap", content: page("Platform roadmap") } };
    assert.ok(denied(runHook(call)));
    writeFileSync(tp, [prompt("audit the platform and make the roadmap an artifact")].join("\n"));
    assert.ok(denied(runHook(call)));
    writeFileSync(tp, [prompt("audit the platform"), answer("Publish as artifact")].join("\n"));
    assert.equal(runHook(call), null);
    const later = line({ type: "user", toolUseResult: { questions: [{ question: "Q", options: [{ label: "Publish as artifact" }, { label: "Repo only" }] }], answers: { Q: "Repo only" } } });
    writeFileSync(tp, [answer("Publish as artifact"), later].join("\n"));
    assert.ok(denied(runHook(call)));
    const html = join(dir, "index.html");
    writeFileSync(html, page("Audit findings"));
    writeFileSync(tp, prompt("go"));
    assert.ok(denied(runHook({ tool_name: "mcp__claude-artifacts__publish_files", transcript_path: tp, tool_input: { title: "x", files: [{ as: "index.html", path: html }] } })));
    assert.equal(runHook({ tool_name: "Read", tool_input: {} }), null);
    assert.ok(denied(runHook({ tool_name: PUB, transcript_path: join(dir, "missing.jsonl"), tool_input: { title: "Roadmap" } })));
    const bad = spawnSync(process.execPath, [HOOK], { input: "not json", encoding: "utf8" });
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
