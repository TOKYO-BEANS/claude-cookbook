import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_MODELS, codexStatus, geminiStatus } from "../plugins/cookbook/skills/cookbook/scripts/model-budget.mjs";
import { emptyState, pickFailoverTarget, classifyThreadScope } from "../plugins/cookbook/skills/cookbook/scripts/limited-failover/core.mjs";
import { budgetFor, replay, score } from "./limited-failover-replay.mjs";

const NOW = Date.parse("2026-12-17T19:19:30Z");

describe("limited-failover 17 Dec 2026 replay", () => {
  test("every hand switch and T3 revert is handled: moved automatically, or reported mid-turn (never missed)", async () => {
    const rows = await replay();
    for (const r of rows) assert.equal(r.outcome, r.expect, `${r.id}: ${r.source}`);
    const s = score(rows);
    assert.equal(s.missed, 0);
    assert.equal(s.auto, 8);
    // Evening cases: Gemini and Codex were both spent, so every move lands on Claude.
    for (const id of ["c06", "c07", "c12", "c13", "c14"]) assert.equal(rows.find((r) => r.id === id).to, "claudeAgent", id);
    // Lost turns on a drained pool get a continuation; the pinned thread is only reconfigured.
    assert.equal(rows.find((r) => r.id === "c12").kind, "continue");
    assert.equal(rows.find((r) => r.id === "c13").kind, "continue");
    assert.equal(rows.find((r) => r.id === "c14").kind, "configure");
  });

  test("never switches into a nearly spent pool (19:19 case: Gemini out, Codex at 96%)", () => {
    const budget = budgetFor({ gemini: "drained", codex: "near" }, DEFAULT_MODELS);
    const scope = classifyThreadScope({ repoSlug: "TOKYO-BEANS/sample-app", worktreePath: "/srv/replay/wt", title: "", firstUserMessage: "" });
    const pick = pickFailoverTarget({ failedProvider: "antigravity", fit: "neon", scope, budget });
    assert.equal(pick.target.providerInstanceId, "claudeAgent");
    const none = pickFailoverTarget({ failedProvider: "antigravity", fit: "neon", scope, budget: { ...budgetFor({ gemini: "drained", codex: "near" }, DEFAULT_MODELS), claudeNear: true } });
    assert.equal(none.target, null, "no pool with room: wait with a reason");
    assert.match(none.why, /no eligible fallback/);
  });

  test("model-budget marks a Gemini or Codex window at 95% or more as nearly spent (no new work there)", () => {
    const reading = (s, w) => ({ session: { used: s, resetsAt: NOW + 3_600_000 }, week: { used: w, resetsAt: NOW + 48 * 3_600_000 } });
    for (const status of [geminiStatus, codexStatus]) {
      const near = status(reading(7, 96), NOW);
      assert.equal(near.available, false);
      assert.equal(near.drained, false);
      assert.equal(near.near, true);
      assert.equal(status(reading(96, 10), NOW).near, true);
      assert.equal(status(reading(94, 94), NOW).available, true);
      assert.equal(status(reading(7, 99.9), NOW).drained, true);
    }
  });

  test("emptyState stays the v1 shape (state files from the earlier watcher still load)", () => {
    assert.deepEqual(Object.keys(emptyState()).sort(), ["handledRuns", "providerLimits", "threads", "version"]);
  });
});
