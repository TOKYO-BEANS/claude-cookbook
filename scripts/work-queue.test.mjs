import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  addItem,
  buildStatusReport,
  claimState,
  computeWake,
  computeWakeAtIso,
  earliestFutureWait,
  countQueueActiveLanes,
  findBoardOverlaps,
  isStackAtlasRepo,
  isValidRepo,
  normalizeRepo,
  interpretBudget,
  loadJsonFile,
  loadLiveBoard,
  loadLiveBudget,
  markItem,
  normalizeBoardClaims,
  parseBoardLookOutput,
  pickNextSlice,
  runCli,
  safeReadRegularFile,
  selectTeammate,
  validateQueue,
  WAKE_BUFFER_MS,
  WAKE_FALLBACK_MS,
  wakeHintFor,
  withQueueLock,
  writeJsonAtomic,
} from "../plugins/cookbook/skills/cookbook/scripts/work-queue.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));
const WORK_QUEUE_SCRIPT = join(REPO_ROOT, "plugins", "cookbook", "skills", "cookbook", "scripts", "work-queue.mjs");

function makeItem(overrides = {}) {
  return {
    id: "sample-slice",
    title: "Sample slice",
    repo: "TOKYO-BEANS/claude-cookbook",
    targetMachine: "spine",
    areas: ["cookbook/sample"],
    ownedFiles: ["scripts/sample.mjs"],
    dependsOn: [],
    status: "ready",
    preferredTeammate: "auto",
    brief: "Implement sample slice with tests.",
    ...overrides,
  };
}

function makeQueue(items = [makeItem()], extra = {}) {
  return {
    schemaVersion: 1,
    description: "Test work queue",
    defaultMaxLanes: 4,
    items,
    ...extra,
  };
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "cookbook-work-queue-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("work-queue.mjs validation", () => {
  it("validates Cookbook's committed docs/work-queue.json cleanly", () => {
    const queuePath = join(REPO_ROOT, "docs", "work-queue.json");
    const queue = loadJsonFile(queuePath, "Cookbook work queue");
    const res = validateQueue(queue);
    assert.equal(res.ok, true, `Expected valid queue, got errors: ${res.errors.join("; ")}`);
    assert.ok(res.itemCount >= 5, `Expected at least 5 items, got ${res.itemCount}`);
    for (const item of queue.items) {
      assert.equal(item.repo, "TOKYO-BEANS/claude-cookbook");
      if (item.status === "done") {
        for (const rel of item.ownedFiles) {
          assert.equal(existsSync(join(REPO_ROOT, rel)), true, `Expected done slice ownedFile to exist: ${rel}`);
        }
      }
    }
  });

  it("rejects duplicate IDs, unknown dependencies, self-dependencies, and cycles", () => {
    const dup = validateQueue(makeQueue([makeItem({ id: "dup-id" }), makeItem({ id: "dup-id" })]));
    assert.equal(dup.ok, false);
    assert.match(dup.errors.join("\n"), /duplicate item id/i);

    const unknownDep = validateQueue(makeQueue([makeItem({ id: "a-item", dependsOn: ["missing-id"] })]));
    assert.equal(unknownDep.ok, false);
    assert.match(unknownDep.errors.join("\n"), /unknown id 'missing-id'/);

    const selfDep = validateQueue(makeQueue([makeItem({ id: "self-item", dependsOn: ["self-item"] })]));
    assert.equal(selfDep.ok, false);
    assert.match(selfDep.errors.join("\n"), /cannot depend on itself/);

    const cyclic = validateQueue(
      makeQueue([
        makeItem({ id: "alpha", dependsOn: ["beta"] }),
        makeItem({ id: "beta", dependsOn: ["gamma"] }),
        makeItem({ id: "gamma", dependsOn: ["alpha"] }),
      ]),
    );
    assert.equal(cyclic.ok, false);
    assert.match(cyclic.errors.join("\n"), /dependency cycle detected: alpha -> beta -> gamma -> alpha/);
  });

  it("enforces schema enums, path safety, Stack-Atlas protection, and Gemini org boundary", () => {
    const bad = validateQueue(
      makeQueue([
        makeItem({
          id: "bad-item",
          repo: "TOKYO-BEANS/Stack-Atlas",
          status: "queued",
          preferredTeammate: "sonnet",
          targetMachine: "cloud",
          priority: 0,
          areas: ["a/../b"],
          ownedFiles: [
            "../escape.js",
            " ../leading-space.js",
            " /etc/passwd",
            " C:/Windows/win.ini",
            ".",
            "Stack-Atlas/foo.yml",
            "foo/Stack-Atlas",
            " Stack-Atlas/bar.yml",
          ],
        }),
      ]),
    );
    assert.equal(bad.ok, false);
    const msg = bad.errors.join("\n");
    assert.match(msg, /Stack-Atlas/);
    assert.match(msg, /status must be one of/);
    assert.match(msg, /preferredTeammate must be one of/);
    assert.match(msg, /targetMachine must be one of/);
    assert.match(msg, /priority must be an integer/);
    assert.match(msg, /invalid area tag/);
    assert.match(msg, /invalid path/);

    // Verify every individual bypass attempt fails on its own
    for (const badFile of [" /etc/passwd", " ../escape.js", " C:/Windows", ".", "./Stack-Atlas", "foo/Stack-Atlas", " Stack-Atlas/a.yml"]) {
      const check = validateQueue(makeQueue([makeItem({ ownedFiles: [badFile] })]));
      assert.equal(check.ok, false, `Expected '${badFile}' to fail validation`);
    }

    // Verify repo segment restrictions (no '.', '..', or leading '-')
    for (const badRepo of ["TOKYO-BEANS/..", "TOKYO-BEANS/.", "TOKYO-BEANS/-flag", "-org/repo"]) {
      const check = validateQueue(makeQueue([makeItem({ repo: badRepo })]));
      assert.equal(check.ok, false, `Expected repo '${badRepo}' to fail validation`);
    }

    const extGemini = validateQueue(
      makeQueue([
        makeItem({
          id: "external-gemini",
          repo: "other-org/third-party",
          preferredTeammate: "gemini",
        }),
      ]),
    );
    assert.equal(extGemini.ok, false);
    assert.match(extGemini.errors.join("\n"), /cannot be 'gemini' for non-TOKYO-BEANS repo/);

    const extAuto = validateQueue(
      makeQueue([
        makeItem({
          id: "external-auto",
          repo: "other-org/third-party",
          preferredTeammate: "auto",
        }),
      ]),
    );
    assert.equal(extAuto.ok, true);
  });
});

describe("work-queue.mjs safe atomic I/O", () => {
  it("writes JSON atomically without leftover temp files and refuses symlinks", () => {
    withTempDir((dir) => {
      const target = join(dir, "work-queue.json");
      const data = makeQueue();
      writeJsonAtomic(target, data);
      assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), data);
      assert.deepEqual(readdirSync(dir), ["work-queue.json"]);

      if (process.platform !== "win32") {
        const link = join(dir, "link.json");
        symlinkSync(target, link);
        assert.throws(() => safeReadRegularFile(link), /non-regular file/i);
        assert.throws(() => writeJsonAtomic(link, data), /non-regular file/i);
      }

      assert.throws(() => safeReadRegularFile(target, 10), /exceeds 10 bytes/);
      assert.throws(() => writeJsonAtomic(target, { blob: "x".repeat(1024 * 1024 + 10) }), /exceeding/);
    });
  });

  it("delegates file read and atomic write to the shared lib/atomic-io.mjs", () => {
    const source = readFileSync(WORK_QUEUE_SCRIPT, "utf8");
    assert.match(
      source,
      /import \{ safeReadRegularFileNoFollow, writeFileAtomic \} from "\.\/lib\/atomic-io\.mjs";/,
    );
    // No second inline copy of the temp-file + rename writer: node:fs imports neither primitive.
    const fsImport = /import \{([^}]*)\} from "node:fs";/.exec(source);
    assert.ok(fsImport, "work-queue.mjs imports from node:fs");
    const fsNames = fsImport[1].split(",").map((name) => name.trim().split(/\s+/)[0]).filter(Boolean);
    assert.ok(fsNames.includes("lstatSync"), fsNames.join(","));
    assert.equal(fsNames.includes("renameSync"), false);
    assert.equal(fsNames.includes("fsyncSync"), false);
  });

  it("refuses directories and missing files, and keeps an existing file's mode", () => {
    withTempDir((dir) => {
      const sub = join(dir, "sub");
      mkdirSync(sub);
      assert.throws(() => safeReadRegularFile(sub), /non-regular file/i);
      assert.throws(() => safeReadRegularFile(join(dir, "missing.json")), (err) => err.code === "ENOENT");
      assert.throws(() => writeJsonAtomic(sub, {}), /non-regular file/i);

      const target = join(dir, "work-queue.json");
      writeJsonAtomic(target, makeQueue());
      if (process.platform !== "win32") {
        assert.equal(statSync(target).mode & 0o777, 0o644);
        chmodSync(target, 0o600);
        writeJsonAtomic(target, makeQueue([]));
        assert.equal(statSync(target).mode & 0o777, 0o600);
      }
      assert.deepEqual(loadJsonFile(target, "queue").items, []);
      assert.deepEqual(readdirSync(dir).sort(), ["sub", "work-queue.json"]);
    });
  });
});

describe("work-queue.mjs .git-suffix repository guard", () => {
  it("rejects .git suffixes in repo validation and still flags Stack-Atlas as protected", () => {
    assert.equal(isValidRepo("TOKYO-BEANS/claude-cookbook"), true);
    for (const repo of ["TOKYO-BEANS/claude-cookbook.git", "TOKYO-BEANS/claude-cookbook.GIT", "TOKYO-BEANS.git/claude-cookbook"]) {
      assert.equal(isValidRepo(repo), false, repo);
    }
    for (const repo of ["TOKYO-BEANS/Stack-Atlas", "tokyo-beans/stack-atlas.git", "TOKYO-BEANS/Stack-Atlas.GIT.git", " TOKYO-BEANS/Stack-Atlas.git "]) {
      assert.equal(isStackAtlasRepo(repo), true, repo);
    }
    assert.equal(normalizeRepo("TOKYO-BEANS/Claude-Cookbook.git"), "tokyo-beans/claude-cookbook");

    for (const repo of ["TOKYO-BEANS/Stack-Atlas.git", "TOKYO-BEANS/stack-atlas.Git"]) {
      const result = validateQueue(makeQueue([makeItem({ repo })]));
      assert.equal(result.ok, false);
      assert.ok(result.errors.some((e) => /Stack-Atlas is protected/.test(e)), result.errors.join("; "));
    }
    const suffixed = validateQueue(makeQueue([makeItem({ repo: "TOKYO-BEANS/claude-cookbook.git" })]));
    assert.equal(suffixed.ok, false);
    assert.ok(suffixed.errors.some((e) => /'\.git' suffix/.test(e)), suffixed.errors.join("; "));
  });

  it("rejects ownedFiles with a Stack-Atlas.git path segment", () => {
    for (const f of ["vendor/Stack-Atlas.git/ci.yml", "stack-atlas.git"]) {
      const result = validateQueue(makeQueue([makeItem({ ownedFiles: [f] })]));
      assert.equal(result.ok, false, f);
      assert.ok(result.errors.some((e) => /Stack-Atlas path/.test(e)), result.errors.join("; "));
    }
  });

  it("matches same-repo file claims across .git suffix and case", () => {
    const item = makeItem({ areas: ["disjoint/area"], ownedFiles: ["scripts/sample.mjs"], status: "in-progress" });
    const claim = { chat: "c1", repo: "tokyo-beans/Claude-Cookbook.git", areas: [], files: ["scripts/sample.mjs"] };
    assert.equal(findBoardOverlaps(item, [claim]).length, 1);
    // One lane: the claim (repo match) covers the in-progress item through the same-repo file match.
    // Without .git-normalized file matching the item would count again (2).
    assert.equal(countQueueActiveLanes(makeQueue([item]), [claim]), 1);
    const otherRepo = { ...claim, repo: "TOKYO-BEANS/other-repo" };
    assert.equal(findBoardOverlaps(item, [otherRepo]).length, 0);
    assert.equal(countQueueActiveLanes(makeQueue([item]), [otherRepo]), 1);
  });
});

describe("work-queue.mjs board parsing & overlap detection", () => {
  it("parses board.mjs look output including STALE claims and detects area/file overlaps", () => {
    const sampleLook = [
      "Board (TOKYO-BEANS/Stack-Atlas, branch chat-board): 2 other active claims.",
      "- working, updated 5 min ago, this machine. Says:",
      "  chat mcp:launch:aaa11111 | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/visual-judge, cookbook/hooks | files plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs",
      "  what Build visual judge | why test | ETA 20m | waiting on -",
      "- working, updated 20 h ago, STALE: may have ended without `done`. Says:",
      "  chat mcp:launch:bbb22222 | machine laptop",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/atomic-io | files plugins/cookbook/skills/cookbook/scripts/lib/atomic-io.mjs",
      "  what Old claim | why test | ETA 10m | waiting on -",
    ].join("\n");

    const parsed = parseBoardLookOutput(sampleLook);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].stale, false);
    assert.deepEqual(parsed[0].areas, ["cookbook/visual-judge", "cookbook/hooks"]);
    assert.equal(parsed[1].stale, true);

    const active = parsed.filter((c) => !c.stale);
    // Prefix area overlap across repos
    const crossRepoArea = makeItem({
      id: "cross-area",
      repo: "TOKYO-BEANS/other-repo",
      areas: ["cookbook/visual-judge/sub"],
      ownedFiles: [],
    });
    assert.equal(findBoardOverlaps(crossRepoArea, active).length, 1);

    // Same file in same repo overlaps; same file in different repo does not
    const sameRepoFile = makeItem({
      id: "same-file",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["disjoint/area"],
      ownedFiles: ["plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs"],
    });
    assert.equal(findBoardOverlaps(sameRepoFile, active).length, 1);

    const diffRepoFile = makeItem({
      id: "diff-file",
      repo: "TOKYO-BEANS/another-repo",
      areas: ["disjoint/area"],
      ownedFiles: ["plugins/cookbook/skills/cookbook/scripts/visual-judge.mjs"],
    });
    assert.equal(findBoardOverlaps(diffRepoFile, active).length, 0);
  });

  it("partitions active, stale, and expired claims from board JSON", () => {
    const now = Date.parse("2026-12-09T14:00:00Z");
    const { active, stale, expiredCount } = normalizeBoardClaims(
      {
        claims: [
          { chat: "c-fresh", repo: "TOKYO-BEANS/claude-cookbook", areas: ["a"], updated: "2026-12-09T13:30:00Z" },
          { chat: "c-stale", repo: "TOKYO-BEANS/claude-cookbook", areas: ["b"], updated: "2026-12-08T12:00:00Z" },
          { chat: "c-drop", repo: "TOKYO-BEANS/claude-cookbook", areas: ["c"], updated: "2026-11-20T12:00:00Z" },
        ],
      },
      now,
    );
    assert.equal(active.length, 1);
    assert.equal(stale.length, 1);
    assert.equal(expiredCount, 1);
  });
});

describe("work-queue.mjs waiting board claims and activeLanes", () => {
  const LOOK = [
    "Board (TOKYO-BEANS/Stack-Atlas, branch chat-board): 3 other active claims.",
    "- SAME REPO, working, updated 5 min ago. Says:",
    "  chat c-work | machine spine",
    "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/alpha | files -",
    "  what Working lane | why test | ETA 20m | waiting on -",
    "- OVERLAP, waiting, updated 4 h ago. Says:",
    "  chat c-park | machine spine",
    "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/beta | files -",
    "  what Parked lane | why test | ETA - | waiting on owner answer",
    "- waiting, updated 1 h ago. Says:",
    "  chat c-snooze | machine laptop",
    "  repo TOKYO-BEANS/other-repo | areas other/gamma | files -",
    "  what Snoozed lane | why test | ETA - | waiting on limit reset",
  ].join("\n");

  it("parses working vs waiting state from look headers and the waiting field", () => {
    const parsed = parseBoardLookOutput(LOOK);
    assert.deepEqual(
      parsed.map((c) => [c.chat, c.state]),
      [
        ["c-work", "working"],
        ["c-park", "waiting"],
        ["c-snooze", "waiting"],
      ],
    );
    // A non-empty waiting field alone also means waiting, even if the header word is missing.
    const headerless = parseBoardLookOutput(LOOK.replace("- OVERLAP, waiting,", "- OVERLAP,"));
    assert.equal(headerless[1].state, "waiting");
    assert.equal(claimState({ waiting: "" }), "working");
    assert.equal(claimState({ waiting: "  " }), "working");
    assert.equal(claimState({ state: "waiting" }), "waiting");

    const now = Date.parse("2026-12-10T12:00:00Z");
    const { active } = normalizeBoardClaims(
      [
        { chat: "a", repo: "TOKYO-BEANS/claude-cookbook", areas: ["x"], updated: now },
        { chat: "b", repo: "TOKYO-BEANS/claude-cookbook", areas: ["y"], waiting: "owner", updated: now },
        { chat: "c", repo: "TOKYO-BEANS/claude-cookbook", areas: ["z"], state: "waiting", updated: now },
      ],
      now,
    );
    assert.deepEqual(active.map((c) => c.state), ["working", "waiting", "waiting"]);
  });

  it("counts only working claims as lanes, skips in-progress items held by a waiting claim, and still blocks overlap", () => {
    const claims = parseBoardLookOutput(LOOK);
    const queue = makeQueue([
      makeItem({ id: "alpha", areas: ["cookbook/alpha"], ownedFiles: [], status: "in-progress" }),
      makeItem({ id: "beta", areas: ["cookbook/beta"], ownedFiles: [], status: "in-progress" }),
      makeItem({ id: "beta-next", areas: ["cookbook/beta/sub"], ownedFiles: [], status: "ready" }),
      makeItem({ id: "delta", areas: ["cookbook/delta"], ownedFiles: [], status: "ready" }),
    ]);
    // Before the fix all 3 claims counted; now: c-work only. beta is parked (waiting claim),
    // alpha is already counted through c-work.
    assert.equal(countQueueActiveLanes(queue, claims), 1);
    // Unclaimed in-progress items still count.
    assert.equal(countQueueActiveLanes(queue, []), 2);

    const result = pickNextSlice({
      queue,
      maxLanes: 2,
      boardClaims: claims,
      budget: interpretBudget(null),
    });
    assert.equal(result.activeLanes, 1);
    assert.equal(result.activeBoardClaims, 3);
    assert.equal(result.waitingBoardClaims, 2);
    assert.notEqual(result.action, "cap-reached");
    const betaNext = result.skipped.find((s) => s.id === "beta-next");
    assert.ok(betaNext, JSON.stringify(result.skipped));
    assert.match(betaNext.reason, /c-park/);
    // The waiting claim still blocks the overlapping area directly too.
    const parked = claims.find((c) => c.chat === "c-park");
    assert.equal(findBoardOverlaps(queue.items[2], [parked]).length, 1);
  });

  it("still counts an unclaimed in-progress item that a waiting claim only loosely overlaps", () => {
    const item = makeItem({ id: "wq", areas: ["cookbook/work-queue"], ownedFiles: ["scripts/wq.mjs"], status: "in-progress" });
    const queue = makeQueue([item]);
    const broadOtherRepo = { chat: "c-park", repo: "TOKYO-BEANS/other-repo", areas: ["cookbook"], files: [], waiting: "owner" };
    assert.equal(findBoardOverlaps(item, [broadOtherRepo]).length, 1);
    assert.equal(countQueueActiveLanes(queue, [broadOtherRepo]), 1);
    const broadSameRepo = { ...broadOtherRepo, repo: "TOKYO-BEANS/claude-cookbook" };
    // Same repo but only a prefix area: not clearly the item's own chat, so the item still counts.
    assert.equal(countQueueActiveLanes(queue, [broadSameRepo]), 1);
    const ownByArea = { ...broadSameRepo, areas: ["cookbook/work-queue"] };
    const ownByFile = { ...broadSameRepo, areas: [], files: ["scripts/wq.mjs"] };
    assert.equal(countQueueActiveLanes(queue, [ownByArea]), 0);
    assert.equal(countQueueActiveLanes(queue, [ownByFile]), 0);
    // The loose waiting claim still blocks a ready slice under it.
    const ready = makeItem({ id: "wq-next", areas: ["cookbook/work-queue/sub"], ownedFiles: [], status: "ready" });
    assert.equal(findBoardOverlaps(ready, [broadOtherRepo]).length, 1);
  });

  it("reaches cap only from working lanes", () => {
    const claims = parseBoardLookOutput(LOOK.replaceAll("waiting on owner answer", "waiting on -").replace("- OVERLAP, waiting,", "- OVERLAP, working,"));
    const queue = makeQueue([makeItem({ id: "delta", areas: ["cookbook/delta"], ownedFiles: [], status: "ready" })]);
    assert.equal(countQueueActiveLanes(queue, claims), 2);
    const result = pickNextSlice({ queue, maxLanes: 2, boardClaims: claims, budget: interpretBudget(null) });
    assert.equal(result.action, "cap-reached");
  });
});

describe("work-queue.mjs budget routing & teammate selection", () => {
  const claudeFableBothOk = {
    source: "live",
    models: {
      fable: { providerInstanceId: "claudeAgent", model: "claude-fable-5-2", label: "Fable 5.2 high", options: { effort: "high" } },
      opus: { providerInstanceId: "claudeAgent", model: "claude-opus-5-6", label: "Opus 5.6 high", options: { effort: "high" } },
      gemini: { providerInstanceId: "antigravity", model: "gemini-5-neon", label: "Gemini 5 Neon high", options: { thought_level: "high" } },
    },
    decision: {
      model: "fable",
      why: "Fable is on pace",
      held: false,
      claude: {
        model: "fable",
        available: true,
        why: "Fable is on pace",
        wait: null,
        target: { providerInstanceId: "claudeAgent", model: "claude-fable-5-2", label: "Fable 5.2 high", options: { effort: "high" } },
      },
      gemini: {
        available: true,
        drained: false,
        why: "Gemini has capacity",
        wait: null,
        target: { providerInstanceId: "antigravity", model: "gemini-5-neon", label: "Gemini 5 Neon high", options: { thought_level: "high" } },
      },
    },
  };

  it("lets Claude rejoin automatically when on pace and uses Gemini for fan-out lanes", () => {
    const budget = interpretBudget(claudeFableBothOk);
    const item = makeItem({ preferredTeammate: "auto" });

    const lane0 = selectTeammate(item, budget, 0);
    assert.equal(lane0.runnable, true);
    assert.equal(lane0.teammate, "claude");
    assert.equal(lane0.model, "claude-fable-5-2");
    assert.equal(lane0.codexStartCheckRequired, false);

    const lane2 = selectTeammate(item, budget, 2);
    assert.equal(lane2.runnable, true);
    assert.equal(lane2.teammate, "gemini");
    assert.equal(lane2.model, "gemini-5-neon");
    assert.equal(lane2.codexStartCheckRequired, true);

    // Fit-first on-pace payload (decision.claude.model="opus" + decision.fable.available=true):
    // Claude runs standard Opus on lanes 0-1, Gemini takes fan-out at activeLanes>=2
    const fitFirstOnPace = interpretBudget({
      source: "live",
      decision: {
        fit: "standard",
        model: "opus",
        held: false,
        why: "standard fit; Fable is on pace for hard jobs",
        fable: { available: true, afterRedeem: true, why: "Fable is on pace", target: { providerInstanceId: "claudeAgent", model: "claude-fable-5-2", label: "Fable 5.2 high", options: { effort: "high" } } },
        claude: { model: "opus", available: true, why: "standard fit; Fable is on pace for hard jobs", target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } } },
        gemini: { available: true, drained: false, why: "Gemini has capacity", target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } } },
      },
    });
    assert.equal(selectTeammate(item, fitFirstOnPace, 1).teammate, "claude");
    assert.equal(selectTeammate(item, fitFirstOnPace, 1).model, "claude-opus-5-5");
    assert.equal(selectTeammate(item, fitFirstOnPace, 2).teammate, "gemini");

    // Opus (ahead of pace): Claude leads at activeLanes=0, Gemini fans out at activeLanes>=1
    const opusBudget = interpretBudget({
      source: "live",
      decision: {
        model: "opus",
        held: false,
        why: "ahead of pace",
        fable: { available: false, afterRedeem: false, why: "Fable is ahead of pace", target: null },
        claude: { model: "opus", available: true, why: "ahead of pace", target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } } },
        gemini: { available: true, drained: false, why: "Gemini has capacity", target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } } },
      },
    });
    assert.equal(selectTeammate(item, opusBudget, 0).teammate, "claude");
    assert.equal(selectTeammate(item, opusBudget, 1).teammate, "gemini");

    // Gemini drained -> Claude failover for both preferredTeammate="gemini" and "auto"
    const geminiDrainedBudget = interpretBudget({
      source: "live",
      decision: {
        model: "fable",
        held: false,
        why: "on pace",
        claude: { model: "fable", available: true, why: "on pace", target: { providerInstanceId: "claudeAgent", model: "claude-fable-5-2", label: "Fable 5.2 high", options: { effort: "high" } } },
        gemini: { available: false, drained: true, why: "Gemini 5-hour limit is spent", wait: { until: 7000 }, target: null },
      },
    });
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "gemini" }), geminiDrainedBudget, 2).teammate, "claude");
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "auto" }), geminiDrainedBudget, 3).teammate, "claude");

    // Banked reset pending owner redeem (!held) -> routes to Opus until redeemed
    const redeemNotHeld = interpretBudget({
      source: "live",
      decision: {
        model: "fable",
        held: false,
        redeem: { id: "r1", kind: "fable" },
        why: "the fable reset refills Fable",
      },
    });
    assert.equal(redeemNotHeld.claude.available, true);
    assert.equal(redeemNotHeld.claude.modelKey, "opus");
    assert.equal(redeemNotHeld.claude.target.model, "claude-opus-5-5");
  });

  it("fails over to Gemini when Claude is spent and returns wait only when both are drained", () => {
    const claudeSpentGeminiOk = interpretBudget({
      source: "t3",
      decision: {
        model: "gemini",
        why: "the week is spent; Gemini has capacity",
        held: true,
        claude: { model: "wait", available: false, why: "the week is spent", wait: { until: 2000 }, target: null },
        gemini: {
          available: true,
          drained: false,
          why: "Gemini has capacity",
          wait: null,
          target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
        },
      },
    });

    const autoChoice = selectTeammate(makeItem({ preferredTeammate: "auto" }), claudeSpentGeminiOk, 0);
    assert.equal(autoChoice.runnable, true);
    assert.equal(autoChoice.teammate, "gemini");

    const claudeOnlyChoice = selectTeammate(makeItem({ preferredTeammate: "claude" }), claudeSpentGeminiOk, 0);
    assert.equal(claudeOnlyChoice.runnable, false);
    assert.equal(claudeOnlyChoice.waitUntil, 2000);

    const externalChoice = selectTeammate(
      makeItem({ repo: "external-org/dep", preferredTeammate: "auto" }),
      claudeSpentGeminiOk,
      0,
    );
    assert.equal(externalChoice.runnable, false);

    const bothDrained = interpretBudget({
      source: "t3",
      decision: {
        model: "wait",
        why: "both Claude and Gemini are spent",
        held: true,
        claude: { model: "wait", available: false, why: "the week is spent", wait: { until: 5000 }, target: null },
        gemini: { available: false, drained: true, why: "Gemini 5-hour limit is spent", wait: { until: 3000 }, target: null },
      },
    });
    const waitChoice = selectTeammate(makeItem({ preferredTeammate: "auto" }), bothDrained, 0);
    assert.equal(waitChoice.runnable, false);
    assert.equal(waitChoice.waitUntil, 3000);
  });

  it("waits when Claude is drained and Gemini cache is explicitly missing/stale, and sanitizes banned models", () => {
    const claudeSpentGeminiUnknown = interpretBudget({
      source: "t3",
      decision: {
        model: "wait",
        why: "the week is spent",
        held: true,
        claude: { model: "wait", available: false, why: "the week is spent", wait: { until: 9000 }, target: null },
        gemini: { available: null, drained: null, why: "Gemini usage unknown", wait: null, target: null },
      },
    });
    const res = selectTeammate(makeItem(), claudeSpentGeminiUnknown, 0);
    assert.equal(res.runnable, false);
    assert.equal(res.waitUntil, 9000);

    // Banned models/low effort sanitized back to flagship defaults
    const sanitized = interpretBudget({
      source: "live",
      models: {
        opus: { providerInstanceId: "claudeAgent", model: "claude-sonnet-4-5", options: { effort: "low" } },
        gemini: { providerInstanceId: "antigravity", model: "gemini-4-flash", options: { thought_level: "high" } },
      },
      decision: {
        model: "opus",
        held: false,
        why: "ahead of pace",
        gemini: { available: true, drained: false, why: "Gemini has capacity", target: { providerInstanceId: "antigravity", model: "gemini-4-flash", options: { thought_level: "high" } } },
      },
    });
    assert.equal(sanitized.claude.target.model, "claude-opus-5-5");
    assert.equal(sanitized.claude.target.options.effort, "high");
    assert.equal(sanitized.gemini.target.model, "gemini-4-neon");
  });

  it("fails closed on legacy budget output missing Gemini status and parses exit-1 JSON with healthy Gemini", () => {
    const legacySpentNoGemini = interpretBudget({
      source: "cache",
      decision: { model: "wait", why: "the week is spent", held: true, wait: { until: 8000 } },
    });
    assert.equal(legacySpentNoGemini.claude.available, false);
    assert.equal(legacySpentNoGemini.gemini.available, false);
    const waitResult = selectTeammate(makeItem({ preferredTeammate: "auto" }), legacySpentNoGemini, 0);
    assert.equal(waitResult.runnable, false);
    assert.equal(waitResult.waitUntil, 8000);

    const exit1WithGemini = loadLiveBudget("unused", () => ({
      status: 1,
      stdout: JSON.stringify({
        error: "no Claude sign-in found",
        geminiStatus: {
          available: true,
          drained: false,
          why: "Gemini has capacity",
          wait: null,
          target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
        },
      }),
      stderr: "",
      error: null,
    }));
    assert.equal(exit1WithGemini.claude.available, false);
    assert.equal(exit1WithGemini.gemini.available, true);
  });
});

describe("work-queue.mjs pickNextSlice, mark, add, and CLI", () => {
  it("picks highest-priority unblocked non-overlapping slice and respects maxLanes cap", () => {
    const queue = makeQueue([
      makeItem({ id: "dep-root", status: "in-progress", priority: 5, areas: ["area/root"], ownedFiles: ["scripts/root.mjs"] }),
      makeItem({ id: "blocked-by-dep", dependsOn: ["dep-root"], priority: 1, areas: ["area/blocked"], ownedFiles: ["scripts/blocked.mjs"] }),
      makeItem({ id: "overlapping", priority: 2, areas: ["area/busy"], ownedFiles: ["scripts/busy.mjs"] }),
      makeItem({ id: "low-prio", priority: 50, areas: ["area/low"], ownedFiles: ["scripts/low.mjs"] }),
      makeItem({ id: "high-prio", priority: 10, areas: ["area/high"], ownedFiles: ["scripts/high.mjs"] }),
    ]);

    const budget = interpretBudget({
      source: "live",
      decision: {
        model: "gemini",
        held: true,
        why: "week spent; Gemini has capacity",
        claude: { model: "wait", available: false, why: "week spent", wait: { until: 9000 }, target: null },
        gemini: {
          available: true,
          drained: false,
          why: "Gemini has capacity",
          wait: null,
          target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
        },
      },
    });

    const picked = pickNextSlice({
      queue,
      maxLanes: 4,
      activeLanes: 1,
      boardClaims: [{ chat: "chat-1", repo: "TOKYO-BEANS/claude-cookbook", areas: ["area/busy"], files: [] }],
      budget,
    });
    assert.equal(picked.action, "launch");
    assert.equal(picked.item.id, "high-prio");
    assert.equal(picked.launchHint.omitDelegatedFrom, true);
    assert.equal(picked.launchHint.startFromOrigin, true);
    assert.equal(picked.launchHint.codexStartCheckRequired, true);
    assert.equal(picked.skipped.length, 2);

    const capped = pickNextSlice({ queue, maxLanes: 2, activeLanes: 2, boardClaims: [], budget });
    assert.equal(capped.action, "cap-reached");
    assert.equal(capped.item, null);
  });

  it("handles mark, add (without clobbering existing items), status, and unknown flags via CLI", () => {
    withTempDir((dir) => {
      const queuePath = join(dir, "docs", "work-queue.json");
      const boardPath = join(dir, "board.json");
      const budgetPath = join(dir, "budget.json");

      // Bootstrap new queue with add --init
      const add1 = runCli(
        [
          "add",
          "--init",
          "--file",
          queuePath,
          "--id",
          "first-slice",
          "--title",
          "First slice",
          "--repo",
          "TOKYO-BEANS/claude-cookbook",
          "--areas",
          "cookbook/first",
          "--files",
          "scripts/first.mjs",
          "--priority",
          "20",
          "--brief",
          "Ship first slice.",
          "--json",
        ],
        { cwd: dir },
      );
      assert.equal(add1.code, 0, add1.out);

      // Append second slice without clobbering first
      const add2 = runCli(
        [
          "add",
          "--file",
          queuePath,
          "--id",
          "second-slice",
          "--title",
          "Second slice",
          "--repo",
          "TOKYO-BEANS/claude-cookbook",
          "--areas",
          "cookbook/second",
          "--depends-on",
          "first-slice",
          "--priority",
          "10",
          "--brief",
          "Ship second slice after first.",
          "--json",
        ],
        { cwd: dir },
      );
      assert.equal(add2.code, 0, add2.out);
      assert.equal(JSON.parse(add2.out).total, 2);

      // Reject duplicate ID without clobbering file
      const dupAdd = runCli(
        [
          "add",
          "--file",
          queuePath,
          "--id",
          "first-slice",
          "--title",
          "Dup",
          "--repo",
          "TOKYO-BEANS/claude-cookbook",
          "--areas",
          "cookbook/dup",
          "--brief",
          "Dup.",
        ],
        { cwd: dir },
      );
      assert.equal(dupAdd.code, 1);

      // Status reports 2 ready, 1 unblocked
      const statusRes = runCli(["status", "--file", queuePath, "--json"], { cwd: dir });
      assert.equal(statusRes.code, 0, statusRes.out);
      const statusJson = JSON.parse(statusRes.out);
      assert.equal(statusJson.counts.ready, 2);
      assert.equal(statusJson.counts.readyUnblocked, 1);

      // Mark first-slice done -> second-slice unblocks
      const markRes = runCli(["mark", "first-slice", "done", "--file", queuePath, "--note", "Merged PR", "--json"], {
        cwd: dir,
      });
      assert.equal(markRes.code, 0, markRes.out);
      assert.equal(JSON.parse(markRes.out).item.note, "Merged PR");

      writeFileSync(boardPath, JSON.stringify({ claims: [] }), "utf8");
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ahead of pace",
            claude: {
              model: "opus",
              available: true,
              why: "ahead of pace",
              target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
            },
            gemini: {
              available: true,
              drained: false,
              why: "Gemini has capacity",
              target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
            },
          },
        }),
        "utf8",
      );

      const nextRes = runCli(
        ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--max-lanes", "4", "--json"],
        { cwd: dir },
      );
      assert.equal(nextRes.code, 0, nextRes.out);
      const nextJson = JSON.parse(nextRes.out);
      assert.equal(nextJson.action, "launch");
      assert.equal(nextJson.item.id, "second-slice");
      assert.equal(nextJson.teammate.teammate, "claude");

      // Reject invalid strict CSV values in `add` (never silently drop or rewrite)
      for (const badAddArgs of [
        ["--files", "/**"],
        ["--files", "./"],
        ["--files", "-"],
        ["--files", "scripts/ok.mjs,/**"],
        ["--depends-on", "-"],
        ["--areas", "cookbook/ok,/"],
      ]) {
        const badAdd = runCli(
          [
            "add",
            "--file",
            queuePath,
            "--id",
            "strict-csv-check",
            "--title",
            "Strict CSV",
            "--repo",
            "TOKYO-BEANS/claude-cookbook",
            ...(badAddArgs[0] === "--areas" ? [] : ["--areas", "cookbook/strict"]),
            ...badAddArgs,
            "--brief",
            "Must fail validation.",
          ],
          { cwd: dir },
        );
        assert.equal(badAdd.code, 1, `Expected add with ${badAddArgs.join(" ")} to fail, got: ${badAdd.out}`);
      }

      // Reject empty path flags instead of silently falling back to defaults
      assert.equal(runCli(["status", "--file", ""], { cwd: dir }).code, 1);
      assert.equal(runCli(["status", "--queue", "   "], { cwd: dir }).code, 1);
      assert.equal(runCli(["next", "--file", queuePath, "--board-json", ""], { cwd: dir }).code, 1);
      assert.equal(runCli(["next", "--file", queuePath, "--budget-json", ""], { cwd: dir }).code, 1);

      // Unknown flag and __proto__ rejected
      const badFlag = runCli(["next", "--file", queuePath, "--bogus-flag", "1"], { cwd: dir });
      assert.equal(badFlag.code, 1);
      assert.match(badFlag.out, /unknown flag --bogus-flag/);
      const protoFlag = runCli(["next", "--file", queuePath, "--__proto__", "1"], { cwd: dir });
      assert.equal(protoFlag.code, 1);
      assert.match(protoFlag.out, /unknown flag --__proto__/);

      // Clear note via --clear-note, test validate & --now, and verify idle/wait actions
      const clearNote = runCli(["mark", "first-slice", "done", "--file", queuePath, "--clear-note", "--json"], { cwd: dir });
      assert.equal(clearNote.code, 0, clearNote.out);
      assert.equal(JSON.parse(clearNote.out).item.note, undefined);

      const valRes = runCli(["validate", "--file", queuePath, "--json"], { cwd: dir });
      assert.equal(valRes.code, 0);
      assert.equal(JSON.parse(valRes.out).ok, true);

      // Mark second-slice done -> action: idle
      assert.equal(runCli(["mark", "second-slice", "done", "--file", queuePath], { cwd: dir }).code, 0);
      const idleRes = runCli(
        ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--now", "2026-12-09T14:00:00Z", "--json"],
        { cwd: dir },
      );
      assert.equal(idleRes.code, 0);
      assert.equal(JSON.parse(idleRes.out).action, "idle");
    });
  });

  it("counts unclaimed in-progress queue items toward lanes and blocks overlapping ready slices", () => {
    const queue = makeQueue([
      makeItem({ id: "active-slice", status: "in-progress", areas: ["cookbook/shared"], ownedFiles: ["scripts/a.mjs"] }),
      makeItem({ id: "overlapping-ready", status: "ready", areas: ["cookbook/shared/sub"], ownedFiles: ["scripts/b.mjs"] }),
      makeItem({ id: "disjoint-ready", status: "ready", areas: ["cookbook/other"], ownedFiles: ["scripts/c.mjs"] }),
    ]);
    const budget = interpretBudget({
      source: "live",
      decision: {
        model: "gemini",
        held: true,
        why: "week spent; Gemini has capacity",
        claude: { model: "wait", available: false, why: "week spent", wait: { until: 9000 }, target: null },
        gemini: {
          available: true,
          drained: false,
          why: "Gemini has capacity",
          wait: null,
          target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
        },
      },
    });
    // Even with empty board claims (e.g. board unreachable), in-progress item counts as 1 lane and blocks overlap
    const picked = pickNextSlice({ queue, maxLanes: 4, boardClaims: [], budget });
    assert.equal(picked.activeLanes, 1);
    assert.equal(picked.action, "launch");
    assert.equal(picked.item.id, "disjoint-ready");
    assert.equal(picked.skipped.length, 1);
    assert.equal(picked.skipped[0].id, "overlapping-ready");

    // When active board claim ALREADY matches active-slice, it is NOT double-counted
    const withBoard = pickNextSlice({
      queue,
      maxLanes: 4,
      boardClaims: [{ chat: "chat-1", repo: "TOKYO-BEANS/claude-cookbook", areas: ["cookbook/shared"], files: [] }],
      budget,
    });
    assert.equal(withBoard.activeLanes, 1);
  });

  it("serializes concurrent CLI add updates without losing entries and recovers stale locks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cookbook-work-queue-concurrent-"));
    try {
      const queuePath = join(dir, "work-queue.json");
      writeJsonAtomic(queuePath, makeQueue([]));

      const spawnAdd = (idx) =>
        new Promise((resolveRun, rejectRun) => {
          const child = spawn(
            process.execPath,
            [
              WORK_QUEUE_SCRIPT,
              "add",
              "--file",
              queuePath,
              "--id",
              `concurrent-item-${idx}`,
              "--title",
              `Concurrent item ${idx}`,
              "--repo",
              "TOKYO-BEANS/claude-cookbook",
              "--areas",
              `cookbook/concurrent-${idx}`,
              "--files",
              `scripts/concurrent-${idx}.mjs`,
              "--brief",
              `Add concurrent item ${idx}.`,
            ],
            { stdio: ["ignore", "pipe", "pipe"] },
          );
          let out = "";
          child.stdout.on("data", (d) => {
            out += d.toString("utf8");
          });
          child.stderr.on("data", (d) => {
            out += d.toString("utf8");
          });
          child.on("error", rejectRun);
          child.on("close", (code) => resolveRun({ code, out }));
        });

      const results = await Promise.all([spawnAdd(1), spawnAdd(2), spawnAdd(3), spawnAdd(4)]);
      for (const r of results) {
        assert.equal(r.code, 0, `Concurrent add failed: ${r.out}`);
      }

      const saved = loadJsonFile(queuePath, "concurrent queue");
      const ids = saved.items.map((it) => it.id).sort();
      assert.deepEqual(ids, ["concurrent-item-1", "concurrent-item-2", "concurrent-item-3", "concurrent-item-4"]);
      assert.deepEqual(readdirSync(dir), ["work-queue.json"]);

      // Stale lock recovery
      const lockPath = `${queuePath}.lock`;
      writeFileSync(lockPath, "999999\n0\n", "utf8");
      const oldTime = new Date(Date.now() - 60_000);
      utimesSync(lockPath, oldTime, oldTime);
      const ran = withQueueLock(queuePath, () => "recovered", { staleMs: 1000, timeoutMs: 1000 });
      assert.equal(ran, "recovered");
      assert.deepEqual(readdirSync(dir), ["work-queue.json"]);

      // Symlink lock rejected immediately
      if (process.platform !== "win32") {
        symlinkSync(queuePath, lockPath);
        assert.throws(() => withQueueLock(queuePath, () => "nope", { timeoutMs: 500 }), /symlink lock file/i);
        rmSync(lockPath, { force: true });
      }

      // Displaced holder must NOT unlink a newer holder's replacement lock (token + dev/ino check)
      let replacementContents = "";
      withQueueLock(queuePath, () => {
        rmSync(lockPath, { force: true });
        writeFileSync(lockPath, "replacement-holder\n", "utf8");
      });
      replacementContents = readFileSync(lockPath, "utf8");
      assert.equal(replacementContents, "replacement-holder\n");
      rmSync(lockPath, { force: true });

      // mark and non-init add must NOT create missing parent directories
      const missingDir = join(dir, "never-created-dir");
      const missingQueue = join(missingDir, "work-queue.json");
      assert.equal(runCli(["mark", "x", "done", "--file", missingQueue], { cwd: dir }).code, 1);
      assert.equal(
        runCli(
          ["add", "--file", missingQueue, "--id", "x-id", "--title", "X", "--repo", "TOKYO-BEANS/claude-cookbook", "--areas", "a", "--brief", "b"],
          { cwd: dir },
        ).code,
        1,
      );
      assert.equal(readdirSync(dir).includes("never-created-dir"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("strips T3CODE_THREAD_ID when invoking live board.mjs and surfaces exit-2 warnings", () => {
    let seenEnv = null;
    const live = loadLiveBoard(
      "unused",
      (_script, _args, opts) => {
        seenEnv = opts?.env;
        return { status: 2, stdout: "", stderr: "", error: null };
      },
      { PATH: "/usr/bin", T3CODE_THREAD_ID: "mcp:launch:self-thread-123" },
    );
    assert.equal(Object.hasOwn(seenEnv, "T3CODE_THREAD_ID"), false);
    assert.equal(seenEnv.PATH, "/usr/bin");
    assert.deepEqual(live.active, []);
    assert.match(live.warning, /board\.mjs unreachable/);

    const status = buildStatusReport(makeQueue([makeItem({ status: "done" })]));
    assert.equal(status.counts.done, 1);
    assert.equal(status.counts.ready, 0);
  });
});

describe("work-queue.mjs auto-wake on budget WAIT", () => {
  const NOW = Date.parse("2026-12-11T10:00:00.000Z");
  const MAX_DATE_MS = 8.64e15;

  function drainedBudgetRaw(claudeUntil, geminiUntil) {
    return {
      source: "live",
      decision: {
        model: "wait",
        why: "both Claude and Gemini are spent",
        held: true,
        claude: {
          model: "wait",
          available: false,
          why: "the week is spent",
          wait: claudeUntil === undefined ? null : { until: claudeUntil },
          target: null,
        },
        gemini: {
          available: false,
          drained: true,
          why: "Gemini 5-hour limit is spent",
          wait: geminiUntil === undefined ? null : { until: geminiUntil },
          target: null,
        },
      },
    };
  }

  function waitResult({ claudeUntil, geminiUntil, activeLanes = 0, nowMs = NOW } = {}) {
    return pickNextSlice({
      queue: makeQueue([makeItem({ note: "carry-over note" })]),
      maxLanes: 4,
      activeLanes,
      boardClaims: [],
      budget: interpretBudget(drainedBudgetRaw(claudeUntil, geminiUntil)),
      nowMs,
    });
  }

  it("exports the 5m buffer and 30m fallback constants", () => {
    assert.equal(WAKE_BUFFER_MS, 5 * 60_000);
    assert.equal(WAKE_FALLBACK_MS, 30 * 60_000);
  });

  it("wakes 5m after a future waitUntil", () => {
    const until = NOW + 2 * 3_600_000;
    assert.equal(computeWakeAtIso(until, { nowMs: NOW }), new Date(until + WAKE_BUFFER_MS).toISOString());
    assert.deepEqual(computeWake(until, { nowMs: NOW }), {
      wakeAt: new Date(until + WAKE_BUFFER_MS).toISOString(),
      wakeSource: "budget-reset",
    });
    // Custom buffer honoured; invalid buffers fall back to the default
    assert.equal(computeWakeAtIso(until, { nowMs: NOW, bufferMs: 0 }), new Date(until).toISOString());
    for (const bufferMs of [-1, Number.NaN, Infinity, "300000", null]) {
      assert.equal(computeWakeAtIso(until, { nowMs: NOW, bufferMs }), new Date(until + WAKE_BUFFER_MS).toISOString());
    }
  });

  it("falls back to now + 30m for stale, equal-to-now, missing, or invalid waitUntil", () => {
    const fallback = new Date(NOW + WAKE_FALLBACK_MS).toISOString();
    for (const until of [NOW - 1, NOW, 0, -5, null, undefined, Number.NaN, Infinity, -Infinity, "2026-12-11T12:00:00Z", {}]) {
      assert.deepEqual(computeWake(until, { nowMs: NOW }), { wakeAt: fallback, wakeSource: "fallback-30m" }, String(until));
    }
    // A caller-supplied fallbackMs is ignored, so the fallback-30m label & hint always match the wake time
    assert.deepEqual(computeWake(null, { nowMs: NOW, fallbackMs: 60_000 }), { wakeAt: fallback, wakeSource: "fallback-30m" });
    assert.match(wakeHintFor("fallback-30m"), /30m from now/);
  });

  it("guards Date overflow: huge waitUntil falls back, unrepresentable now yields null", () => {
    const fallback = new Date(NOW + WAKE_FALLBACK_MS).toISOString();
    for (const until of [1e20, Number.MAX_VALUE, MAX_DATE_MS + 1, MAX_DATE_MS - 1, MAX_DATE_MS]) {
      // MAX_DATE_MS +/- small values: waitUntil + 5m leaves the Date range, so never throws, falls back instead
      assert.deepEqual(computeWake(until, { nowMs: NOW }), { wakeAt: fallback, wakeSource: "fallback-30m" }, String(until));
    }
    for (const nowMs of [Number.NaN, Infinity, 1e20, MAX_DATE_MS + 1, -MAX_DATE_MS - 1, "now"]) {
      assert.deepEqual(computeWake(NOW + 1000, { nowMs }), { wakeAt: null, wakeSource: null }, String(nowMs));
    }
    // A valid nowMs at or near the Date maximum still wakes: the fallback clamps to the maximum date
    const maxIso = new Date(MAX_DATE_MS).toISOString();
    for (const nowMs of [MAX_DATE_MS, MAX_DATE_MS - 1, MAX_DATE_MS - WAKE_FALLBACK_MS + 1]) {
      assert.deepEqual(computeWake(null, { nowMs }), { wakeAt: maxIso, wakeSource: "fallback-30m" }, String(nowMs));
    }
    const boundary = pickNextSlice({
      queue: makeQueue([makeItem()]),
      activeLanes: 0,
      boardClaims: [],
      budget: interpretBudget(drainedBudgetRaw()),
      nowMs: MAX_DATE_MS,
    });
    assert.equal(boundary.wakeAt, maxIso);
    assert.equal(boundary.wakeRecommended, true);
    assert.equal(boundary.wakeHint, wakeHintFor("fallback-30m"));
    // Default nowMs is Date.now(): a reset 1h ahead wakes 5m after it
    const future = Date.now() + 3_600_000;
    assert.equal(computeWakeAtIso(future), new Date(future + WAKE_BUFFER_MS).toISOString());
  });

  it("emits wakeAt/wakeSource on wait and recommends a wake only with 0 active lanes", () => {
    const claudeUntil = NOW + 4 * 3_600_000;
    const geminiUntil = NOW + 1 * 3_600_000;
    const idle = waitResult({ claudeUntil, geminiUntil, activeLanes: 0 });
    assert.equal(idle.action, "wait");
    assert.equal(idle.waitUntil, geminiUntil);
    assert.equal(idle.wakeAt, new Date(geminiUntil + WAKE_BUFFER_MS).toISOString());
    assert.equal(idle.wakeSource, "budget-reset");
    assert.equal(idle.wakeRecommended, true);
    assert.equal(idle.wakeHint, wakeHintFor("budget-reset"));
    assert.match(idle.wakeHint, /5m after the earliest budget reset/);
    assert.doesNotMatch(idle.wakeHint, /30m from now/);

    const busy = waitResult({ claudeUntil, geminiUntil, activeLanes: 2 });
    assert.equal(busy.action, "wait");
    assert.equal(busy.wakeAt, idle.wakeAt);
    assert.equal(busy.wakeSource, "budget-reset");
    assert.equal(busy.wakeRecommended, false);
    assert.equal(busy.wakeHint, null);
  });

  it("a stale or unknown reset caps the wake at now + 30m; a sooner future reset still wins", () => {
    // Claude's reset already passed, Gemini resets in 10m: wake 5m after Gemini's reset (sooner than 30m)
    const soonGemini = NOW + 10 * 60_000;
    const mixed = waitResult({ claudeUntil: NOW - 60_000, geminiUntil: soonGemini });
    assert.equal(mixed.action, "wait");
    assert.equal(mixed.waitUntil, NOW - 60_000);
    assert.equal(mixed.wakeSource, "budget-reset");
    assert.equal(mixed.wakeAt, new Date(soonGemini + WAKE_BUFFER_MS).toISOString());
    assert.equal(mixed.wakeHint, wakeHintFor("budget-reset"));
    assert.equal(mixed.nextResetAt, new Date(soonGemini).toISOString());

    // Claude's reset passed 1m ago, Gemini resets in 5h: Claude may be usable again, so wake in 30m, not 5h05m
    const farGemini = NOW + 5 * 3_600_000;
    const capped = waitResult({ claudeUntil: NOW - 60_000, geminiUntil: farGemini });
    assert.equal(capped.wakeSource, "fallback-30m");
    assert.equal(capped.wakeAt, new Date(NOW + WAKE_FALLBACK_MS).toISOString());
    assert.equal(capped.wakeHint, wakeHintFor("fallback-30m"));
    assert.equal(capped.nextResetAt, new Date(farGemini).toISOString());

    // Claude's weekly reset is 6 days away, Gemini's reset unknown: wake in 30m, not 6 days
    const unknownGemini = waitResult({ claudeUntil: NOW + 6 * 86_400_000 });
    assert.equal(unknownGemini.wakeSource, "fallback-30m");
    assert.equal(unknownGemini.wakeAt, new Date(NOW + WAKE_FALLBACK_MS).toISOString());

    // Both resets known & future: no cap, even when far away
    const bothFar = waitResult({ claudeUntil: NOW + 6 * 86_400_000, geminiUntil: farGemini });
    assert.equal(bothFar.wakeSource, "budget-reset");
    assert.equal(bothFar.wakeAt, new Date(farGemini + WAKE_BUFFER_MS).toISOString());

    // Across slices: a Claude-only slice (stale Claude reset) and an auto slice (Gemini resets in 10m)
    const twoSlices = pickNextSlice({
      queue: makeQueue([
        makeItem({ id: "claude-only", preferredTeammate: "claude", areas: ["area/a"], ownedFiles: ["a.mjs"] }),
        makeItem({ id: "auto-slice", areas: ["area/b"], ownedFiles: ["b.mjs"] }),
      ]),
      activeLanes: 0,
      boardClaims: [],
      budget: interpretBudget(drainedBudgetRaw(NOW - 60_000, soonGemini)),
      nowMs: NOW,
    });
    assert.equal(twoSlices.action, "wait");
    assert.equal(twoSlices.wakeAt, new Date(soonGemini + WAKE_BUFFER_MS).toISOString());

    assert.equal(earliestFutureWait([NOW - 1, NOW, NOW + 10, NOW + 5, 1e20, Number.NaN, null], NOW), NOW + 5);
    assert.equal(earliestFutureWait([NOW - 1, null], NOW), null);
    assert.equal(earliestFutureWait([NOW + 5], Number.NaN), null);
  });

  it("uses the 30m fallback on wait when resets are stale or missing", () => {
    const stale = waitResult({ claudeUntil: NOW - 60_000, geminiUntil: NOW - 120_000 });
    assert.equal(stale.action, "wait");
    assert.equal(stale.waitUntil, NOW - 120_000);
    assert.equal(stale.wakeAt, new Date(NOW + WAKE_FALLBACK_MS).toISOString());
    assert.equal(stale.wakeSource, "fallback-30m");
    assert.equal(stale.wakeRecommended, true);
    assert.equal(stale.nextResetAt, null);
    // The hint must not claim a reset-based wake on the fallback path
    assert.equal(stale.wakeHint, wakeHintFor("fallback-30m"));
    assert.match(stale.wakeHint, /30m from now: a reset time is past, unknown or invalid/);
    assert.doesNotMatch(stale.wakeHint, /after the earliest budget reset|past reset/);
    assert.equal(wakeHintFor(null), null);

    const missing = waitResult({});
    assert.equal(missing.action, "wait");
    assert.equal(missing.waitUntil, null);
    assert.equal(missing.wakeSource, "fallback-30m");
    assert.equal(missing.wakeAt, new Date(NOW + WAKE_FALLBACK_MS).toISOString());

    const overflow = waitResult({ claudeUntil: 1e20, geminiUntil: 1e20 });
    assert.equal(overflow.action, "wait");
    assert.equal(overflow.wakeSource, "fallback-30m");
  });

  it("never sets wake fields on launch, idle, or cap-reached", () => {
    const capped = waitResult({ claudeUntil: NOW + 1000, activeLanes: 4 });
    assert.equal(capped.action, "cap-reached");
    assert.equal(capped.wakeAt, undefined);
    assert.equal(capped.wakeRecommended, undefined);
    const idle = pickNextSlice({
      queue: makeQueue([makeItem({ status: "done" })]),
      activeLanes: 0,
      boardClaims: [],
      budget: interpretBudget(drainedBudgetRaw(NOW + 1000)),
      nowMs: NOW,
    });
    assert.equal(idle.action, "idle");
    assert.equal(idle.wakeAt, undefined);
  });

  it("CLI next --now prints wake fields in JSON & text, the note on launch, and rejects unrepresentable --now", () => {
    withTempDir((dir) => {
      const queuePath = join(dir, "work-queue.json");
      const boardPath = join(dir, "board.json");
      const budgetPath = join(dir, "budget.json");
      writeJsonAtomic(queuePath, makeQueue([makeItem({ note: "Resume from PR 12 review" })]));
      writeFileSync(boardPath, JSON.stringify({ claims: [] }), "utf8");
      const geminiUntil = NOW + 3_600_000;
      writeFileSync(budgetPath, JSON.stringify(drainedBudgetRaw(NOW + 7_200_000, geminiUntil)), "utf8");
      const base = ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath];
      const expectedWake = new Date(geminiUntil + WAKE_BUFFER_MS).toISOString();

      for (const nowArg of ["2026-12-11T10:00:00Z", String(NOW)]) {
        const json = runCli([...base, "--now", nowArg, "--json"], { cwd: dir });
        assert.equal(json.code, 0, json.out);
        const parsed = JSON.parse(json.out);
        assert.equal(parsed.action, "wait");
        assert.equal(parsed.wakeAt, expectedWake);
        assert.equal(parsed.wakeSource, "budget-reset");
        assert.equal(parsed.wakeRecommended, true);
        assert.equal(parsed.wakeHint, wakeHintFor("budget-reset"));
      }

      const text = runCli([...base, "--now", "2026-12-11T10:00:00Z"], { cwd: dir });
      assert.equal(text.code, 0, text.out);
      assert.match(text.out, /^Action: wait/m);
      assert.match(text.out, new RegExp(`^Earliest reset: ${new Date(geminiUntil).toISOString()}$`, "m"));
      assert.match(text.out, new RegExp(`^Wake at: ${expectedWake} \\(budget-reset\\)$`, "m"));
      assert.match(text.out, /^Wake hint: No active lanes/m);

      // Busy lanes: wakeAt still in JSON, but no wake lines in text
      const busyText = runCli([...base, "--now", "2026-12-11T10:00:00Z", "--active-lanes", "1"], { cwd: dir });
      assert.equal(busyText.code, 0, busyText.out);
      assert.doesNotMatch(busyText.out, /Wake (at|hint):/);
      const busyJson = JSON.parse(runCli([...base, "--now", "2026-12-11T10:00:00Z", "--active-lanes", "1", "--json"], { cwd: dir }).out);
      assert.equal(busyJson.wakeRecommended, false);
      assert.equal(busyJson.wakeAt, expectedWake);

      // Stale resets at --now: 30m fallback
      const late = JSON.parse(runCli([...base, "--now", "2026-12-11T15:00:00Z", "--json"], { cwd: dir }).out);
      assert.equal(late.wakeSource, "fallback-30m");
      assert.equal(late.wakeHint, wakeHintFor("fallback-30m"));
      assert.equal(late.nextResetAt, null);
      // Text never shows a past reset beside a fallback wake
      const lateText = runCli([...base, "--now", "2026-12-11T15:00:00Z"], { cwd: dir });
      assert.equal(lateText.code, 0, lateText.out);
      assert.doesNotMatch(lateText.out, /Earliest reset:/);
      assert.match(lateText.out, /^Wake at: 2026-12-11T15:30:00\.000Z \(fallback-30m\)$/m);
      assert.equal(late.wakeAt, "2026-12-11T15:30:00.000Z");

      // Unrepresentable --now rejected instead of overflowing later
      for (const badNow of ["99999999999999999999", "not-a-date"]) {
        const bad = runCli([...base, "--now", badNow], { cwd: dir });
        assert.equal(bad.code, 1);
        assert.match(bad.out, /invalid --now timestamp/);
      }

      // Launch prints the item note
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ahead of pace",
            claude: {
              model: "opus",
              available: true,
              why: "ahead of pace",
              target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
            },
            gemini: { available: false, drained: true, why: "Gemini spent", target: null },
          },
        }),
        "utf8",
      );
      const launch = runCli([...base, "--now", "2026-12-11T10:00:00Z"], { cwd: dir });
      assert.equal(launch.code, 0, launch.out);
      assert.match(launch.out, /^Action: launch/m);
      assert.match(launch.out, /^Note: Resume from PR 12 review$/m);
      assert.doesNotMatch(launch.out, /Wake (at|hint):/);
    });
  });
});
