// The artifact gate (plugins/cookbook/hooks/artifact-gate*.mjs, recipes/owner-replies.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decide, headings, MATCHER_RE, ownerStance, ownerTexts, pageText, stanceOf } from "../plugins/cookbook/hooks/artifact-gate-lib.mjs";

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

test("the owner's stance: asks, refuses, last word wins", () => {
  assert.equal(stanceOf("make me an artifact of the roadmap"), "yes");
  assert.equal(stanceOf("put it in a Claude doc"), "yes");
  assert.equal(stanceOf("see https://claude.ai/artifact/123"), null);
  assert.equal(stanceOf("update https://claude.ai/artifact/123 with the new numbers"), "yes");
  assert.equal(stanceOf("first dont make it an artifact think it actually is in the rules other providers cant read it?"), "no");
  assert.equal(stanceOf("don't put this in an artifact"), "no");
  assert.equal(stanceOf("no artifacts please"), "no");
  assert.equal(stanceOf("write it up in the repo"), null);
  assert.equal(stanceOf("other providers can't read artifacts"), "no");
  assert.equal(stanceOf("check the CI artifacts"), null);
  assert.equal(stanceOf("the artifact gate is wrong"), null);
  assert.equal(stanceOf("it shouldn't be an artifact"), "no");
  assert.equal(stanceOf("what is an artifact?"), null);
  assert.equal(ownerStance(["make an artifact", "the artifact gate is wrong"]), "yes");
  assert.equal(stanceOf("<system-reminder>Artifact = owner's phone view</system-reminder> write the plan"), null);
  assert.equal(ownerStance(["make an artifact", "fine", "dont use an artifact"]), "no");
  assert.equal(ownerStance(["dont use an artifact", "ok now do make it an artifact"]), "yes");
  assert.equal(ownerStance(["dont use an artifact", "thanks"]), "no");
});

test("owner texts: own prompts, mid-turn messages and dialog answers; never relayed briefs or sidechains", () => {
  const jsonl = [
    relayed("Owner asked for an artifact of the plan"),
    prompt("hello"),
    line({ type: "user", isSidechain: true, message: { content: "make an artifact" } }),
    line({ type: "user", isMeta: true, message: { content: "make an artifact" } }),
    answer("first dont make it an artifact"),
    queued("later"),
    line({ type: "assistant", message: { content: [{ type: "text", text: "I'll make an artifact" }] } }),
    "not json",
  ].join("\n");
  assert.deepEqual(ownerTexts(jsonl), ["hello", "first dont make it an artifact", "later"]);
  assert.equal(ownerStance(ownerTexts(jsonl)), "no");
  assert.equal(ownerStance(ownerTexts(relayed("make an artifact"))), null);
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
  assert.ok(denied(decide({ tool: PUB, input: { title: "Spine: build-vs-buy audit & roadmap", content: page("Spine") }, stance: null })));
  assert.ok(denied(decide({ tool: PUB, input: { title: "Spine", content: page("Spine", "Next steps") }, stance: null })));
  assert.ok(denied(decide({ tool: "mcp__claude_ai_Claude_Docs__batch", input: { container: { kind: "project", create: { name: "Release plan" } } }, stance: null })));
  assert.equal(decide({ tool: PUB, input: { title: "Landing page mockup", content: page("Landing page mockup", "Hero") }, stance: null }), null);
  assert.equal(decide({ tool: PUB, input: { title: "Snake game", content: page("Snake") }, stance: null }), null);
  assert.equal(decide({ tool: PUB, input: { title: "Homepage design options", content: page("Homepage design options", "Option A") }, stance: null }), null);
  assert.ok(denied(decide({ tool: PUB, input: { title: "Design system audit", content: page("Design system audit") }, stance: null })));
  assert.ok(denied(decide({ tool: PUB, input: { title: "Roadmap preview", content: page("Roadmap") }, stance: null })));
  assert.equal(decide({ tool: PUB, input: { title: "Q1 roadmap", content: page("Q1 roadmap") }, stance: "yes" }), null);
  assert.equal(decide({ tool: PUB, input: { title: "Landing page mockup", content: page("Mockup") }, stance: "no" }), null);
  assert.ok(denied(decide({ tool: PUB, input: { title: "Weekly notes", content: page("Weekly notes") }, stance: "no" })));
  const no = decide({ tool: PUB, input: { title: "Spine", content: page("Spine") }, stance: "no" });
  assert.ok(denied(no));
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /spine\.nofix\.dev/);
  assert.match(no.hookSpecificOutput.permissionDecisionReason, /other providers cant read it/);
  assert.equal(decide({ tool: "Write", input: { content: "plan" }, stance: "no" }), null);
  assert.equal(decide({ tool: "mcp__claude_ai_Claude_Docs__batch", input: { container: { kind: "project", id: "x" } }, stance: "no" }), null);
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
    assert.equal(runHook(call), null);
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
