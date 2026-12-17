import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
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
  BOARD_DROP_MS,
  BOARD_STALE_MS,
  buildStatusReport,
  CANONICAL_MIRROR_REF,
  claimOwnsItem,
  claimState,
  computeWake,
  computeWakeAtIso,
  countQueueActiveLanes,
  DEFAULT_SHARED_QUEUE_FILES,
  earliestFutureWait,
  extractQuotaUsageRaw,
  FALLBACK_MAIN_REF,
  findBoardOverlaps,
  formatNextText,
  interpretBudget,
  isSharedQueueFile,
  isStackAtlasRepo,
  isValidRepo,
  isWaitingWakeHonoured,
  loadJsonFile,
  loadLiveBoard,
  loadLiveBudget,
  loadSpineActiveClaims,
  markItem,
  normalizeBoardClaims,
  normalizeRepo,
  normalizeSpineOverlapClaims,
  parseBoardLookOutput,
  parseClaimWakeAtMs,
  parseSliceAreaTag,
  parseWakeTimestampMs,
  pickNextSlice,
  resolveCanonicalBaseRef,
  resolveSharedQueueFiles,
  runCli,
  safeReadRegularFile,
  selectTeammate,
  validateQueue,
  WAITING_CLAIM_MAX_AGE_MS,
  WAITING_CLAIM_MAX_FUTURE_MS,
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

  it("defaults auto TOKYO-BEANS/* slices to Neon-first while keeping Claude for preferredTeammate=claude, non-TOKYO-BEANS, and failover", () => {
    const budget = interpretBudget(claudeFableBothOk);
    const item = makeItem({ preferredTeammate: "auto" });

    // Neon-first on TOKYO-BEANS/* across all lanes (lane 0 and fan-out lanes)
    const lane0 = selectTeammate(item, budget, 0);
    assert.equal(lane0.runnable, true);
    assert.equal(lane0.teammate, "gemini");
    assert.equal(lane0.model, "gemini-5-neon");
    assert.equal(lane0.codexStartCheckRequired, true);

    const lane2 = selectTeammate(item, budget, 2);
    assert.equal(lane2.runnable, true);
    assert.equal(lane2.teammate, "gemini");
    assert.equal(lane2.model, "gemini-5-neon");
    assert.equal(lane2.codexStartCheckRequired, true);

    // preferredTeammate=claude and non-TOKYO-BEANS/* always stay on Claude
    const claudeOnly = selectTeammate(makeItem({ preferredTeammate: "claude" }), budget, 0);
    assert.equal(claudeOnly.runnable, true);
    assert.equal(claudeOnly.teammate, "claude");
    assert.equal(claudeOnly.model, "claude-fable-5-2");
    assert.equal(claudeOnly.codexStartCheckRequired, false);

    const externalRepo = selectTeammate(makeItem({ repo: "external-org/dep", preferredTeammate: "auto" }), budget, 0);
    assert.equal(externalRepo.runnable, true);
    assert.equal(externalRepo.teammate, "claude");
    assert.equal(externalRepo.codexStartCheckRequired, false);

    // Fit-first on-pace payload: auto TOKYO-BEANS/* routes to Neon-first from lane 0;
    // preferredTeammate=claude routes to Claude Opus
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
    assert.equal(selectTeammate(item, fitFirstOnPace, 0).teammate, "gemini");
    assert.equal(selectTeammate(item, fitFirstOnPace, 0).model, "gemini-4-neon");
    assert.equal(selectTeammate(item, fitFirstOnPace, 2).teammate, "gemini");
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "claude" }), fitFirstOnPace, 0).teammate, "claude");
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "claude" }), fitFirstOnPace, 0).model, "claude-opus-5-5");

    // Claude caller cannot launch Gemini into a fresh worktree under codex-start-gate:
    // stays on Claude while Claude has capacity, and waits if Claude is unavailable.
    const claudeCaller = selectTeammate(item, fitFirstOnPace, 0, { caller: "claude" });
    assert.equal(claudeCaller.runnable, true);
    assert.equal(claudeCaller.teammate, "claude");
    assert.equal(claudeCaller.model, "claude-opus-5-5");
    assert.equal(claudeCaller.codexStartCheckRequired, false);
    assert.equal(selectTeammate(item, fitFirstOnPace, 0, { caller: "gemini" }).teammate, "gemini");
    assert.equal(selectTeammate(item, fitFirstOnPace, 0, { caller: "codex" }).teammate, "gemini");
    assert.throws(() => selectTeammate(item, fitFirstOnPace, 0, { caller: "cursor" }), /caller must be one of/);

    // Opus (ahead of pace): auto TOKYO-BEANS/* still picks Neon-first from lane 0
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
    assert.equal(selectTeammate(item, opusBudget, 0).teammate, "gemini");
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
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "auto" }), geminiDrainedBudget, 0).teammate, "claude");
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "auto" }), geminiDrainedBudget, 3).teammate, "claude");

    // Gemini unknown/missing cache -> falls back cleanly to Claude for auto slices
    const geminiUnknownBudget = interpretBudget({
      source: "live",
      decision: {
        model: "opus",
        held: false,
        why: "on pace",
        claude: { model: "opus", available: true, why: "on pace", target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } } },
        gemini: { available: null, drained: null, why: "Gemini usage unknown", wait: null, target: null },
      },
    });
    assert.equal(selectTeammate(makeItem({ preferredTeammate: "auto" }), geminiUnknownBudget, 0).teammate, "claude");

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

    // Claude caller cannot launch Gemini into a fresh worktree even when Gemini has capacity
    const claudeCallerWait = selectTeammate(makeItem({ preferredTeammate: "auto" }), claudeSpentGeminiOk, 0, { caller: "claude" });
    assert.equal(claudeCallerWait.runnable, false);
    assert.equal(claudeCallerWait.waitUntil, 2000);
    assert.throws(
      () => pickNextSlice({ queue: makeQueue([]), maxLanes: 4, activeLanes: 4, boardClaims: [], budget: claudeSpentGeminiOk, caller: "cursor" }),
      /caller must be one of/,
    );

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
      assert.equal(nextJson.teammate.teammate, "gemini");

      // Claude caller stays on Claude so codex-start-gate never rejects a fresh-worktree refill
      const claudeNextRes = runCli(
        ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--max-lanes", "4", "--caller", "claude", "--json"],
        { cwd: dir },
      );
      assert.equal(claudeNextRes.code, 0, claudeNextRes.out);
      const claudeNextJson = JSON.parse(claudeNextRes.out);
      assert.equal(claudeNextJson.action, "launch");
      assert.equal(claudeNextJson.teammate.teammate, "claude");
      assert.equal(claudeNextJson.launchHint.codexStartCheckRequired, false);

      const badCallerRes = runCli(
        ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--caller", "other"],
        { cwd: dir },
      );
      assert.equal(badCallerRes.code, 1);
      assert.match(badCallerRes.out, /--caller must be one of/);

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

describe("work-queue.mjs shared queue-file overlap exclusion", () => {
  const HEALTHY_BUDGET = interpretBudget({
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
  });

  it("does not block unrelated ready slices solely because both list docs/work-queue.json", () => {
    assert.deepEqual([...DEFAULT_SHARED_QUEUE_FILES], ["docs/work-queue.json"]);
    assert.equal(isSharedQueueFile("docs/work-queue.json"), true);
    assert.equal(isSharedQueueFile("./docs/work-queue.json"), true);
    assert.equal(isSharedQueueFile("docs\\work-queue.json"), true);
    assert.equal(isSharedQueueFile("docs/cutover-proof.md"), false);

    // Real-world scenario: sleeping waiting lane claims docs/work-queue.json alongside its own code/docs;
    // unrelated ready slice also lists docs/work-queue.json for atomic `mark <id> done`.
    const waitingClaim = {
      chat: "mcp:d64c9d99-c0cf-4992-9de4-9d568b133305",
      machine: "spine",
      repo: "TOKYO-BEANS/example-repo",
      areas: ["example/gap-closure", "example/scorecard"],
      files: ["docs/scorecard.md", "docs/proof.md", "scripts/shadow.mjs", "docs/work-queue.json"],
      what: "Waiting for 20 samples",
      eta: "re-audit 2026-12-12 04:20Z (wake task)",
      waiting: "time: >=20 samples",
      state: "waiting",
      stale: false,
    };

    const sameSlice = makeItem({
      id: "gap-closure",
      repo: "TOKYO-BEANS/example-repo",
      areas: ["example/gap-closure"],
      ownedFiles: ["docs/scorecard.md", "docs/work-queue.json"],
    });
    const unrelatedReady = makeItem({
      id: "unrelated-browser-tests",
      repo: "TOKYO-BEANS/example-repo",
      areas: ["example/browser-tests"],
      ownedFiles: ["infra/steps.json", "docs/work-queue.json", "scripts/audit.mjs"],
    });
    const realDocOverlap = makeItem({
      id: "overlaps-real-doc",
      repo: "TOKYO-BEANS/example-repo",
      areas: ["example/review"],
      ownedFiles: ["docs/proof.md", "docs/work-queue.json"],
    });

    const queue = makeQueue([sameSlice, realDocOverlap, unrelatedReady]);
    const res = pickNextSlice({ queue, maxLanes: 4, boardClaims: [waitingClaim], budget: HEALTHY_BUDGET });
    assert.equal(res.action, "launch");
    assert.equal(res.item.id, "unrelated-browser-tests");
    assert.equal(res.activeLanes, 0);
    assert.equal(res.waitingBoardClaims, 1);

    // Same slice and real-doc overlapping slice remain strictly blocked (and matches exclude docs/work-queue.json).
    const sameOverlaps = findBoardOverlaps(sameSlice, [waitingClaim]);
    assert.equal(sameOverlaps.length, 1);
    assert.deepEqual(sameOverlaps[0].matches, ["area:example/gap-closure", "file:docs/scorecard.md"]);
    const docOverlaps = findBoardOverlaps(realDocOverlap, [waitingClaim]);
    assert.equal(docOverlaps.length, 1);
    assert.deepEqual(docOverlaps[0].matches, ["file:docs/proof.md"]);
    assert.equal(findBoardOverlaps(unrelatedReady, [waitingClaim]).length, 0);
  });

  it("ignores shared queue file for in-progress synthetic claims, directory prefixes, and claimOwnsItem", () => {
    const inProgress = makeItem({
      id: "active-a",
      status: "in-progress",
      areas: ["cookbook/a"],
      ownedFiles: ["scripts/a.mjs", "docs/work-queue.json"],
    });
    const readyB = makeItem({
      id: "ready-b",
      status: "ready",
      areas: ["cookbook/b"],
      ownedFiles: ["scripts/b.mjs", "docs/work-queue.json"],
    });
    const picked = pickNextSlice({ queue: makeQueue([inProgress, readyB]), maxLanes: 4, boardClaims: [], budget: HEALTHY_BUDGET });
    assert.equal(picked.action, "launch");
    assert.equal(picked.item.id, "ready-b");
    assert.equal(picked.activeLanes, 1);

    // Waiting claim listing docs/work-queue.json must NOT falsely "own" an unrelated in-progress item.
    const unrelatedWaiting = {
      chat: "c-wait",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/other"],
      files: ["docs/work-queue.json", "scripts/other.mjs"],
      state: "waiting",
    };
    assert.equal(claimOwnsItem(unrelatedWaiting, inProgress), false);
    assert.equal(countQueueActiveLanes(makeQueue([inProgress]), [unrelatedWaiting]), 1);

    // A claim on `docs/**` does NOT block a slice whose only docs file is docs/work-queue.json,
    // but DOES still block a slice that owns another doc file like docs/vision-board.md.
    const docsDirClaim = {
      chat: "c-docs",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/docs-rewrite"],
      files: ["docs/**"],
      state: "working",
    };
    assert.equal(findBoardOverlaps(readyB, [docsDirClaim]).length, 0);
    const otherDocSlice = makeItem({
      id: "other-doc",
      areas: ["cookbook/c"],
      ownedFiles: ["docs/work-queue.json", "docs/vision-board.md"],
    });
    assert.equal(findBoardOverlaps(otherDocSlice, [docsDirClaim]).length, 1);

    // Explicit sharedFiles: [] opts out; traversal/absolute paths in options are rejected.
    assert.equal(findBoardOverlaps(readyB, [unrelatedWaiting], { sharedFiles: [] }).length, 1);
    const resolved = resolveSharedQueueFiles({ queueFile: "../escape/work-queue.json", sharedFiles: ["/etc/passwd", "C:/win.json", "./ops/queue.json"] });
    assert.deepEqual([...resolved], ["ops/queue.json"]);
  });

  it("ignores custom repo-relative --file queue paths in CLI next while blocking other files in the same dir", () => {
    withTempDir((dir) => {
      const queuePath = join(dir, "ops", "custom-queue.json");
      const boardPath = join(dir, "board.json");
      const budgetPath = join(dir, "budget.json");
      mkdirSync(join(dir, "ops"), { recursive: true });
      writeJsonAtomic(
        queuePath,
        makeQueue([
          makeItem({
            id: "blocked-sibling",
            areas: ["cookbook/blocked"],
            ownedFiles: ["ops/custom-queue.json", "ops/other.json"],
            priority: 10,
          }),
          makeItem({
            id: "runnable-custom",
            areas: ["cookbook/runnable"],
            ownedFiles: ["ops/custom-queue.json", "scripts/runnable.mjs"],
            priority: 20,
          }),
        ]),
      );
      writeFileSync(
        boardPath,
        JSON.stringify({
          claims: [
            {
              chat: "c-custom-wait",
              repo: "TOKYO-BEANS/claude-cookbook",
              areas: ["cookbook/waiting-lane"],
              files: ["ops/custom-queue.json", "ops/other.json"],
              waiting: "time: waiting on batch",
              updated: "2026-12-11T10:00:00Z",
            },
          ],
        }),
        "utf8",
      );
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ok",
            claude: {
              model: "opus",
              available: true,
              why: "ok",
              target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
            },
            gemini: { available: false, drained: true, why: "spent", target: null },
          },
        }),
        "utf8",
      );
      const res = runCli(
        ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--now", "2026-12-11T12:00:00Z", "--json"],
        { cwd: dir },
      );
      assert.equal(res.code, 0, res.out);
      const parsed = JSON.parse(res.out);
      assert.equal(parsed.action, "launch");
      assert.equal(parsed.item.id, "runnable-custom");
      assert.equal(parsed.skipped.length, 1);
      assert.equal(parsed.skipped[0].id, "blocked-sibling");
      assert.match(parsed.skipped[0].reason, /file:ops\/other\.json/);
      assert.doesNotMatch(parsed.skipped[0].reason, /custom-queue\.json/);

      // Running from a subdirectory (repo/ops) inside a git repo resolves --file relative to repo root,
      // so ops/custom-queue.json is excluded while an unrelated root-level custom-queue.json still blocks.
      mkdirSync(join(dir, ".git"), { recursive: true });
      const rootConflictQueue = join(dir, "ops", "subdir-queue.json");
      writeJsonAtomic(
        rootConflictQueue,
        makeQueue([
          makeItem({
            id: "root-collision",
            areas: ["cookbook/root-collision"],
            ownedFiles: ["subdir-queue.json"],
            priority: 10,
          }),
          makeItem({
            id: "subdir-runnable",
            areas: ["cookbook/subdir-runnable"],
            ownedFiles: ["ops/subdir-queue.json", "scripts/subdir.mjs"],
            priority: 20,
          }),
        ]),
      );
      writeFileSync(
        boardPath,
        JSON.stringify({
          claims: [
            {
              chat: "c-subdir-wait",
              repo: "TOKYO-BEANS/claude-cookbook",
              areas: ["cookbook/other-lane"],
              files: ["ops/subdir-queue.json", "subdir-queue.json"],
              waiting: "time: waiting",
              updated: "2026-12-11T10:00:00Z",
            },
          ],
        }),
        "utf8",
      );
      const subRes = runCli(
        ["next", "--file", "subdir-queue.json", "--board-json", boardPath, "--budget-json", budgetPath, "--now", "2026-12-11T12:00:00Z", "--json"],
        { cwd: join(dir, "ops") },
      );
      assert.equal(subRes.code, 0, subRes.out);
      const subParsed = JSON.parse(subRes.out);
      assert.equal(subParsed.action, "launch");
      assert.equal(subParsed.item.id, "subdir-runnable");
      assert.equal(subParsed.skipped.length, 1);
      assert.equal(subParsed.skipped[0].id, "root-collision");
      assert.match(subParsed.skipped[0].reason, /file:subdir-queue\.json/);
    });
  });
});

describe("work-queue.mjs waiting-claim future-wake staleness", () => {
  const NOW = Date.parse("2026-12-11T16:37:00.000Z");

  it("exports waiting-claim upper safety bounds", () => {
    assert.equal(WAITING_CLAIM_MAX_AGE_MS, 72 * 3_600_000);
    assert.equal(WAITING_CLAIM_MAX_FUTURE_MS, BOARD_DROP_MS);
    assert.ok(WAITING_CLAIM_MAX_AGE_MS > BOARD_STALE_MS);
    assert.ok(WAITING_CLAIM_MAX_AGE_MS < BOARD_DROP_MS);
  });

  it("parses strict UTC and explicit-offset wake timestamps and rejects malformed/ambiguous strings", () => {
    const expected = Date.UTC(2026, 11, 12, 4, 20, 0, 0);
    for (const valid of [
      "2026-12-12T04:20:00Z",
      "2026-12-12T04:20:00.000Z",
      "2026-12-12T04:20Z",
      "2026-12-12 04:20Z",
      "2026-12-12 04:20:00Z",
      "re-audit 2026-12-12 04:20Z (wake task)",
      "re-audit 2026-12-12 04:20 UTC",
      "ETA:2026-12-12T04:20Z.",
      "2026-12-12T05:20:00+01:00",
      "2026-12-11T23:20:00-05:00",
      "2026-12-12t04:20utc",
      "rescheduled 2026-12-11 18:00Z -> 2026-12-12 04:20Z",
    ]) {
      assert.equal(parseWakeTimestampMs(valid), expected, valid);
    }
    assert.equal(parseWakeTimestampMs("2026-12-12T04:20:00.5Z"), expected + 500);
    assert.equal(parseWakeTimestampMs("2026-12-12T04:20:00.123456Z"), expected + 123);
    assert.equal(parseWakeTimestampMs("2028-02-29T12:00Z"), Date.UTC(2028, 1, 29, 12, 0, 0, 0));

    // Adversarial & malformed ETA strings must all fail closed (return null)
    for (const bad of [
      "",
      "-",
      "30m",
      "3h",
      "after owner answer",
      "2026-12-12",
      "04:20Z",
      "2026-12-12 04:20",
      "2026-12-12T04:20:00",
      "2026-02-29T12:00Z", // non-leap year
      "2026-02-30T12:00Z", // calendar rollover
      "2026-04-31T00:00Z", // calendar rollover
      "2026-13-01T12:00Z",
      "2026-00-10T12:00Z",
      "2026-12-00T12:00Z",
      "2026-12-12T24:00Z",
      "2026-12-12T25:00Z",
      "2026-12-12T04:60Z",
      "2026-12-12T04:20:60Z",
      "2026-12-12T04:20+24:00",
      "2026-12-12T04:20+01:60",
      "2026-12-12T04:20:00.Z",
      "2026-12-12T04:20:00.1234567890Z",
      "2026-12-12T04:20Z+01:00",
      "2026-12-12T04:20Zabc",
      "foo2026-12-12T04:20Z",
      "2026-12-12T04:20Z / 2026-02-30T04:20Z", // valid + malformed fails closed
      "1969-12-31T23:59Z",
      "x".repeat(3000) + " 2026-12-12T04:20Z",
      null,
      undefined,
      12345,
    ]) {
      assert.equal(parseWakeTimestampMs(bad), null, String(bad));
    }

    // Precedence: explicit wakeAt > eta > waiting; past/malformed higher field never falls through.
    assert.equal(
      parseClaimWakeAtMs({ wakeAt: "2026-12-12T04:20Z", eta: "2026-12-13T00:00Z", waiting: "2026-12-14T00:00Z" }),
      expected,
    );
    assert.equal(parseClaimWakeAtMs({ wakeAt: "not-a-date", eta: "2026-12-12T04:20Z" }), null);
    assert.equal(parseClaimWakeAtMs({ wakeAt: expected }), expected);
    assert.equal(parseClaimWakeAtMs({ wakeAt: -1, eta: "2026-12-12T04:20Z" }), null);
    assert.equal(
      parseClaimWakeAtMs({ eta: "re-audit 2026-12-11 18:00Z", waiting: "deadline 2026-12-15 00:00Z" }),
      Date.UTC(2026, 11, 11, 18, 0, 0, 0),
    );
    assert.equal(parseClaimWakeAtMs({ eta: "2026-02-30 18:00Z", waiting: "wake 2026-12-12 04:20Z" }), null);
    assert.equal(parseClaimWakeAtMs({ eta: "2026-12-12 04:20", waiting: "wake 2026-12-12 04:20Z" }), null);
    assert.equal(parseClaimWakeAtMs({ eta: "2026-12-12T04:20", waiting: "wake 2026-12-12 04:20Z" }), null);
    assert.equal(parseClaimWakeAtMs({ eta: "x".repeat(3000), waiting: "wake 2026-12-12 04:20Z" }), null);
    assert.equal(parseClaimWakeAtMs({ eta: "-", waiting: "time: wake 2026-12-12 04:20Z" }), expected);

    // Dash placeholder waiting: "-" is treated as empty ("working") and counts as a working lane.
    assert.equal(claimState({ waiting: "-" }), "working");
    const dashBoard = normalizeBoardClaims(
      [{ chat: "c-dash", repo: "TOKYO-BEANS/claude-cookbook", areas: ["cookbook/dash"], waiting: "-", updated: NOW }],
      NOW,
    );
    assert.equal(dashBoard.active.length, 1);
    assert.equal(dashBoard.active[0].state, "working");
    assert.equal(dashBoard.active[0].waiting, "");
    assert.equal(countQueueActiveLanes(makeQueue([makeItem()]), dashBoard.active), 1);
  });

  it("honours waiting claims past 12h with a bounded future wake in both board JSON and board.mjs look", () => {
    // Exact spine incident: updated 04:33Z, snooze/ETA 18:04Z, checked at 16:37Z (12h04m old).
    const claims = [
      {
        chat: "c-waiting-future",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/gap-closure"],
        files: ["scripts/gap.mjs", "docs/work-queue.json"],
        eta: "re-audit 2026-12-11 18:04Z (wake task)",
        waiting: "time: >=20 samples",
        updated: "2026-12-11T04:33:00Z",
      },
      {
        chat: "c-waiting-past",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/past"],
        eta: "re-audit 2026-12-11 16:00Z",
        waiting: "time: expired wait",
        updated: "2026-12-11T02:00:00Z",
      },
      {
        chat: "c-working-future",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/working"],
        eta: "2026-12-11T18:04Z",
        waiting: "",
        updated: "2026-12-11T04:33:00Z",
      },
      {
        chat: "c-waiting-too-old",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/abandoned"],
        eta: "2026-12-12T04:20Z",
        waiting: "time: abandoned",
        updated: new Date(NOW - WAITING_CLAIM_MAX_AGE_MS).toISOString(),
      },
      {
        chat: "c-waiting-far-future",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/far-future"],
        eta: "2099-01-01T00:00Z",
        waiting: "time: bogus year",
        updated: "2026-12-11T04:00:00Z",
      },
      {
        chat: "c-waiting-explicit-stale",
        repo: "TOKYO-BEANS/claude-cookbook",
        areas: ["cookbook/explicit-stale"],
        eta: "2026-12-11T18:04Z",
        waiting: "time: explicit",
        updated: "2026-12-11T04:33:00Z",
        stale: true,
      },
    ];

    const norm = normalizeBoardClaims({ claims }, NOW);
    assert.deepEqual(
      norm.active.map((c) => c.chat),
      ["c-waiting-future"],
    );
    assert.equal(norm.active[0].honouredFutureWake, true);
    assert.equal(norm.active[0].wakeAt, "2026-12-11T18:04:00.000Z");
    assert.deepEqual(
      norm.stale.map((c) => c.chat).sort(),
      ["c-waiting-explicit-stale", "c-waiting-far-future", "c-waiting-past", "c-waiting-too-old", "c-working-future"],
    );

    // At exact wake timestamp (18:04:00Z), the wake is no longer in the future -> becomes stale!
    const atWake = normalizeBoardClaims({ claims: [claims[0]] }, Date.parse("2026-12-11T18:04:00.000Z"));
    assert.equal(atWake.active.length, 0);
    assert.equal(atWake.stale.length, 1);

    // Just under 72h age & exact +7d future horizon -> honoured; +7d+1ms -> stale.
    const edgeOk = normalizeBoardClaims(
      [
        {
          chat: "c-edge-ok",
          repo: "TOKYO-BEANS/claude-cookbook",
          areas: ["cookbook/edge"],
          waiting: "time: weekly reset",
          wakeAt: NOW + WAITING_CLAIM_MAX_FUTURE_MS,
          updated: NOW - (WAITING_CLAIM_MAX_AGE_MS - 1000),
        },
        {
          chat: "c-edge-over-horizon",
          repo: "TOKYO-BEANS/claude-cookbook",
          areas: ["cookbook/edge2"],
          waiting: "time: over 7d",
          wakeAt: NOW + WAITING_CLAIM_MAX_FUTURE_MS + 1,
          updated: NOW - 15 * 3_600_000,
        },
      ],
      NOW,
    );
    assert.deepEqual(edgeOk.active.map((c) => c.chat), ["c-edge-ok"]);
    assert.deepEqual(edgeOk.stale.map((c) => c.chat), ["c-edge-over-horizon"]);
  });

  it("parses board.mjs look STALE waiting claims, defeats spoofed pipes, and preserves 11h31m rounded fresh claims", () => {
    const lookText = [
      "Board (TOKYO-BEANS/Stack-Atlas, branch chat-board): 6 other active claims.",
      "- waiting, updated 15 h ago, STALE: may have ended without `done`, this machine. Says:",
      "  chat c-honoured | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/c4 | files scripts/c4.mjs, docs/work-queue.json",
      "  what Waiting on C4 | why C4 | ETA re-audit 2026-12-12 04:20Z (wake task) | waiting on time: >=20 samples",
      "- waiting, updated 2 days ago, STALE: may have ended without `done`. Says:",
      "  chat c-2days-ok | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/2d | files -",
      "  what Multi-day wait | why wait | ETA 2026-12-12T10:00Z | waiting on time: hold",
      "- waiting, updated 3 days ago, STALE: may have ended without `done`. Says:",
      "  chat c-3days-stale | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/3d | files -",
      "  what Abandoned | why wait | ETA 2026-12-13T10:00Z | waiting on time: hold",
      "- working, updated 12 h ago, this machine. Says:",
      "  chat c-11h31m-fresh | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/fresh | files -",
      "  what Almost 12h old | why test | ETA 10m | waiting on -",
      "- working, updated 15 h ago, STALE: may have ended without `done`. Says:",
      "  chat c-spoof | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/spoof | files -",
      "  what spoof | waiting on time: 2026-12-12 04:20Z | why test | ETA 2026-12-12 04:20Z | waiting on -",
      "- waiting, STALE: may have ended without `done`. Says:",
      "  chat c-no-age | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/no-age | files -",
      "  what Missing age | why test | ETA 2026-12-12 04:20Z | waiting on time: hold",
    ].join("\n");

    const live = loadLiveBoard(
      "unused",
      () => ({ status: 0, stdout: lookText, stderr: "", error: null }),
      {},
      { nowMs: NOW },
    );
    assert.equal(live.warning, null);
    assert.deepEqual(
      live.active.map((c) => c.chat),
      ["c-honoured", "c-2days-ok", "c-11h31m-fresh"],
    );
    assert.equal(live.active[0].honouredFutureWake, true);
    assert.equal(live.active[0].eta, "re-audit 2026-12-12 04:20Z (wake task)");
    assert.equal(live.active[2].state, "working");
    assert.equal(live.active[2].stale, false);
    assert.deepEqual(
      live.stale.map((c) => c.chat),
      ["c-3days-stale", "c-spoof", "c-no-age"],
    );
    // Spoofed `| waiting on ...` inside `what` must remain working and stale.
    const spoof = live.stale.find((c) => c.chat === "c-spoof");
    assert.equal(spoof.state, "working");
    assert.equal(spoof.waiting, "");
    assert.equal(spoof.stale, true);

    // ` | why ` inside `what` is preserved (lastIndexOf separator matching).
    const whyInWhat = parseBoardLookOutput(
      [
        "- working, updated 5 min ago. Says:",
        "  chat c-why | machine spine",
        "  repo TOKYO-BEANS/claude-cookbook | areas cookbook/why | files -",
        "  what fix | why not | why real reason | ETA - | waiting on -",
      ].join("\n"),
      NOW,
    );
    assert.equal(whyInWhat.length, 1);
    assert.equal(whyInWhat[0].what, "fix | why not");

    // End-to-end CLI next with live board + --now: c-honoured blocks cookbook/c4, launches unrelated slice sharing docs/work-queue.json
    withTempDir((dir) => {
      const queuePath = join(dir, "docs", "work-queue.json");
      const budgetPath = join(dir, "budget.json");
      writeJsonAtomic(
        queuePath,
        makeQueue([
          makeItem({ id: "c4-slice", areas: ["cookbook/c4"], ownedFiles: ["scripts/c4.mjs", "docs/work-queue.json"], priority: 10 }),
          makeItem({ id: "other-slice", areas: ["cookbook/other"], ownedFiles: ["scripts/other.mjs", "docs/work-queue.json"], priority: 20 }),
        ]),
      );
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ok",
            claude: {
              model: "opus",
              available: true,
              why: "ok",
              target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
            },
            gemini: { available: false, drained: true, why: "spent", target: null },
          },
        }),
        "utf8",
      );
      const res = runCli(
        ["next", "--file", queuePath, "--budget-json", budgetPath, "--now", "2026-12-11T16:37:00Z", "--json"],
        {
          cwd: dir,
          runScript: () => ({ status: 0, stdout: lookText, stderr: "", error: null }),
        },
      );
      assert.equal(res.code, 0, res.out);
      const parsed = JSON.parse(res.out);
      assert.equal(parsed.action, "launch");
      assert.equal(parsed.item.id, "other-slice");
      assert.equal(parsed.skipped.length, 1);
      assert.equal(parsed.skipped[0].id, "c4-slice");
    });
  });

  it("seeded property tests: parser round-trip, waiting staleness bounds, and shared-file overlap invariance", () => {
    // Deterministic xorshift32 PRNG (fixed seed for reproducible CI gate per recipes/property-tests.md)
    let seed = 0x51a7c0de;
    const nextU32 = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    };
    const pick = (arr) => arr[nextU32() % arr.length];
    const randInt = (min, max) => min + (nextU32() % (max - min + 1));

    // Property 1: valid UTC/offset timestamps round-trip to exact epoch ms across formats & leap years
    const pad2 = (n) => String(n).padStart(2, "0");
    const pad3 = (n) => String(n).padStart(3, "0");
    let validChecked = 0;
    for (let i = 0; i < 400; i += 1) {
      const year = randInt(1970, 2099);
      const month = randInt(1, 12);
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const day = randInt(1, maxDay);
      const hour = randInt(0, 23);
      const minute = randInt(0, 59);
      const hasSec = (nextU32() & 1) === 1;
      const sec = hasSec ? randInt(0, 59) : 0;
      const hasMs = hasSec && (nextU32() & 1) === 1;
      const ms = hasMs ? randInt(0, 999) : 0;
      const sep = pick(["T", " "]);
      const tzMode = pick(["Z", "UTC", " UTC", "offset"]);
      let tzStr = tzMode;
      let offsetMs = 0;
      if (tzMode === "offset") {
        const sign = pick(["+", "-"]);
        const tzH = randInt(0, 14);
        const tzM = pick([0, 15, 30, 45]);
        tzStr = `${sign}${pad2(tzH)}:${pad2(tzM)}`;
        offsetMs = (sign === "+" ? 1 : -1) * (tzH * 60 + tzM) * 60_000;
      }
      const prefix = pick(["", "re-audit ", "wake:", "ETA="]);
      const suffix = pick(["", " (wake task)", ".", ", next"]);
      const formatted = `${prefix}${year}-${pad2(month)}-${pad2(day)}${sep}${pad2(hour)}:${pad2(minute)}${hasSec ? `:${pad2(sec)}${hasMs ? `.${pad3(ms)}` : ""}` : ""}${tzStr}${suffix}`;
      const expectedMs = Date.UTC(year, month - 1, day, hour, minute, sec, ms) - offsetMs;
      assert.equal(parseWakeTimestampMs(formatted), expectedMs, formatted);
      validChecked += 1;
    }
    assert.equal(validChecked, 400);

    // Property 2: waiting staleness bounds hold for every generated (state, ageMs, wakeOffsetMs)
    const branchCounts = { working: 0, overAge: 0, pastWake: 0, overFuture: 0, honoured: 0 };
    const baseNow = Date.UTC(2026, 11, 11, 18, 0, 0, 0);
    for (let i = 0; i < 600; i += 1) {
      const state = pick(["working", "waiting"]);
      const ageHours = pick([0, 11, 12, 24, 48, 71, 72, 96, 167]);
      const ageMs = ageHours * 3_600_000 + randInt(0, 59_000);
      const wakeOffsetHours = pick([-48, -1, 0, 1, 12, 72, 167, 168, 200, 1000]);
      const wakeOffsetMs = wakeOffsetHours * 3_600_000;
      const claim = {
        state,
        waiting: state === "waiting" ? "time: wait" : "",
        wakeAt: baseNow + wakeOffsetMs,
      };
      const got = isWaitingWakeHonoured(claim, { nowMs: baseNow, ageMs });
      const expected =
        state === "waiting" &&
        ageMs < WAITING_CLAIM_MAX_AGE_MS &&
        wakeOffsetMs > 0 &&
        wakeOffsetMs <= WAITING_CLAIM_MAX_FUTURE_MS;
      assert.equal(got, expected, JSON.stringify({ state, ageMs, wakeOffsetMs }));
      if (state === "working") branchCounts.working += 1;
      else if (ageMs >= WAITING_CLAIM_MAX_AGE_MS) branchCounts.overAge += 1;
      else if (wakeOffsetMs <= 0) branchCounts.pastWake += 1;
      else if (wakeOffsetMs > WAITING_CLAIM_MAX_FUTURE_MS) branchCounts.overFuture += 1;
      else branchCounts.honoured += 1;
    }
    for (const [branch, count] of Object.entries(branchCounts)) {
      assert.ok(count > 0, `Property 2 branch '${branch}' never reached`);
    }

    // Property 3: adding/removing shared queue file never changes overlap or ownership verdict
    const areaPool = ["app/a", "app/b", "app/c", "cookbook/x", "cookbook/y"];
    const filePool = ["scripts/a.mjs", "scripts/b.mjs", "docs/proof.md", "packages/core/index.ts", "infra/steps.json"];
    const queueFiles = ["docs/work-queue.json", "ops/custom-queue.json"];
    let overlapHits = 0;
    let disjointHits = 0;
    for (let i = 0; i < 400; i += 1) {
      const qf = pick(queueFiles);
      const repoA = pick(["TOKYO-BEANS/example-repo", "TOKYO-BEANS/claude-cookbook"]);
      const repoB = pick(["TOKYO-BEANS/example-repo", "TOKYO-BEANS/claude-cookbook"]);
      const itemAreas = [pick(areaPool)];
      const claimAreas = [pick(areaPool)];
      const itemFiles = [pick(filePool)];
      const claimFiles = [pick(filePool)];
      const itemBase = makeItem({ repo: repoA, areas: itemAreas, ownedFiles: itemFiles });
      const claimBase = { chat: "c-prop", repo: repoB, areas: claimAreas, files: claimFiles, state: pick(["working", "waiting"]) };
      const itemWithShared = { ...itemBase, ownedFiles: [...itemFiles, qf, "docs/work-queue.json"] };
      const claimWithShared = { ...claimBase, files: [...claimFiles, qf, "docs/work-queue.json"] };

      const baseOv = findBoardOverlaps(itemBase, [claimBase], { queueFile: qf });
      const sharedOv = findBoardOverlaps(itemWithShared, [claimWithShared], { queueFile: qf });
      assert.deepEqual(sharedOv, baseOv);
      assert.equal(claimOwnsItem(claimWithShared, itemWithShared, { queueFile: qf }), claimOwnsItem(claimBase, itemBase, { queueFile: qf }));
      if (baseOv.length > 0) overlapHits += 1;
      else disjointHits += 1;
    }
    assert.ok(overlapHits > 0 && disjointHits > 0, `Expected both overlap (${overlapHits}) and disjoint (${disjointHits}) cases`);
  });

  it("does not sleep until week.resetsAt when Claude is held pending banked-reset redemption", () => {
    const nowMs = Date.parse("2026-12-14T20:00:00Z");
    const weekReset = nowMs + 5 * 24 * 3_600_000; // 5 days away
    const budget = interpretBudget({
      source: "live",
      usage: { week: { used: 100, resetsAt: weekReset }, session: null },
      decision: {
        model: "opus",
        held: true,
        redeem: { id: "g1", kind: "weekly" },
        wait: null,
        why: "the weekly reset refills Fable",
        claude: { model: "opus", available: false, why: "the weekly reset refills Fable", wait: null, target: null },
        gemini: { available: false, drained: true, why: "Gemini drained", wait: null, target: null },
      },
    });
    assert.equal(budget.claude.available, false);
    assert.equal(budget.claude.waitUntil, null, "pending redemption must not fall back to week.resetsAt");
    const picked = pickNextSlice({
      queue: makeQueue([makeItem({ id: "needs-claude", preferredTeammate: "claude" })]),
      maxLanes: 4,
      activeLanes: 0,
      boardClaims: [],
      budget,
      nowMs,
    });
    assert.equal(picked.action, "wait");
    assert.equal(picked.wakeSource, "fallback-30m");
    assert.equal(picked.wakeAt, new Date(nowMs + 30 * 60_000).toISOString());
  });

  it("parses colon-terminated waiting wake timestamps and supports symlinked queue parent dirs + lock deadline", () => {
    const nowMs = Date.parse("2026-12-14T20:00:00Z");
    const wakeMs = parseClaimWakeAtMs({
      state: "waiting",
      eta: "2026-12-15 04:20Z: safe-chain hold",
      waiting: "",
    });
    assert.equal(wakeMs, Date.parse("2026-12-15T04:20:00Z"));
    // Still rejects malformed extra seconds after explicit offset
    assert.equal(parseClaimWakeAtMs({ state: "waiting", eta: "2026-12-15T04:20+02:00:99", waiting: "" }), null);

    withTempDir((dir) => {
      const realSub = join(dir, "real-sub");
      const linkSub = join(dir, "link-sub");
      mkdirSync(realSub, { recursive: true });
      symlinkSync(realSub, linkSub);
      const qPath = join(linkSub, "work-queue.json");
      writeFileSync(qPath, JSON.stringify(makeQueue([makeItem({ id: "sym-item" })])), "utf8");
      const out = withQueueLock(qPath, () => "ok", { timeoutMs: 200 });
      assert.equal(out, "ok");

      // Held fresh lock triggers timeout strictly within bounded timeoutMs
      const lockPath = `${qPath}.lock`;
      writeFileSync(lockPath, "other-token\n999999\n1\n", "utf8");
      const start = Date.now();
      assert.throws(
        () => withQueueLock(qPath, () => "nope", { timeoutMs: 60, staleMs: 60_000 }),
        /timed out waiting for queue lock/,
      );
      assert.ok(Date.now() - start < 500, "lock timeout must not spin past deadline");
      rmSync(lockPath, { force: true });
    });
  });
});

describe("work-queue.mjs slice-ID board claims (slice:<id> / slice/<id>)", () => {
  const HEALTHY_BUDGET = interpretBudget({
    source: "live",
    decision: {
      model: "opus",
      held: false,
      why: "ok",
      claude: {
        model: "opus",
        available: true,
        why: "ok",
        target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
      },
      gemini: {
        available: true,
        drained: false,
        why: "Gemini has capacity",
        target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
      },
    },
  });

  it("parseSliceAreaTag accepts valid slice:<id> / slice/<id> tags and fails closed on malformed inputs", () => {
    const maxId = "a".repeat(80);
    assert.equal(parseSliceAreaTag("slice:my-slice"), "my-slice");
    assert.equal(parseSliceAreaTag("slice/my-slice"), "my-slice");
    assert.equal(parseSliceAreaTag("SLICE:My-Slice-01"), "my-slice-01");
    assert.equal(parseSliceAreaTag("  SLICE/01-ab  "), "01-ab");
    assert.equal(parseSliceAreaTag("slice:ab"), "ab");
    assert.equal(parseSliceAreaTag(`slice:${maxId}`), maxId);
    assert.equal(parseSliceAreaTag(`slice/${maxId}`), maxId);

    for (const bad of [
      "slice",
      "SLICE",
      " slice ",
      "slice:",
      "slice/",
      "slice: ",
      "slice/ ",
      "slice:*",
      "slice/*",
      "slice/**",
      "slice:foo*",
      "slice/foo*",
      "slice/a/b",
      "slice:a/b",
      "slice/my-slice/",
      "slice:my-slice/",
      "/slice/my-slice",
      "slice//my-slice",
      "slice\\my-slice",
      "slice:a",
      "slice:-abc",
      "slice:foo_bar",
      "slice:foo.bar",
      "slice:foo bar",
      "slice:foo:bar",
      `slice:${"a".repeat(81)}`,
      "slices:my-slice",
      "cookbook/slice",
      "my-slice",
      "",
      null,
      undefined,
      123,
      {},
      [],
    ]) {
      assert.equal(parseSliceAreaTag(bad), null, `Expected null for ${JSON.stringify(bad)}`);
    }
  });

  it("reserves slice and slice/* out of queue item areas in validateQueue and CLI add", () => {
    for (const badArea of ["slice", "slice/my-slice", "slice/a/b", "slice:my-slice"]) {
      const res = validateQueue(makeQueue([makeItem({ areas: [badArea] })]));
      assert.equal(res.ok, false, `Expected '${badArea}' to fail validation`);
      if (badArea.includes(":")) {
        assert.match(res.errors.join("\n"), /invalid area tag/i);
      } else {
        assert.match(res.errors.join("\n"), /reserved slice-claim tag/i);
      }
    }

    const mixed = validateQueue(makeQueue([makeItem({ areas: ["cookbook/work-queue", "slice/my-slice"] })]));
    assert.equal(mixed.ok, false);
    assert.match(mixed.errors.join("\n"), /reserved slice-claim tag/);

    // Non-reserved lookalikes remain valid
    for (const okArea of ["slices", "slice-tools", "cookbook/slice", "cookbook/slice/sub"]) {
      const res = validateQueue(makeQueue([makeItem({ areas: [okArea] })]));
      assert.equal(res.ok, true, `Expected '${okArea}' to pass validation: ${res.errors.join("; ")}`);
    }

    withTempDir((dir) => {
      const queuePath = join(dir, "work-queue.json");
      writeJsonAtomic(queuePath, makeQueue([]));
      for (const badArea of ["slice", "slice/my-slice"]) {
        const cli = runCli(
          [
            "add",
            "--file",
            queuePath,
            "--id",
            "slice-area-test",
            "--title",
            "Test",
            "--repo",
            "TOKYO-BEANS/claude-cookbook",
            "--areas",
            badArea,
            "--brief",
            "Must fail.",
          ],
          { cwd: dir },
        );
        assert.equal(cli.code, 1, `Expected CLI add with --areas ${badArea} to fail`);
        assert.match(cli.out, /reserved slice-claim tag/i);
      }
    });
  });

  it("matches slice:<id> / slice/<id> strictly by exact normalized item.id in same repo without cross-repo, prefix, or generic slice fallthrough", () => {
    const alpha = makeItem({
      id: "alpha-task",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/alpha"],
      ownedFiles: ["scripts/alpha.mjs"],
    });
    const alphaNext = makeItem({
      id: "alpha-task-2",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/alpha-2"],
      ownedFiles: ["scripts/alpha2.mjs"],
    });
    const shorter = makeItem({
      id: "alpha",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/short"],
      ownedFiles: ["scripts/short.mjs"],
    });

    // Exact match in the same repo (case + .git normalized); slice:<id> and slice/<id> deduplicate to one slice:<id> match
    const sameRepoClaim = {
      chat: "c-slice-same",
      repo: "tokyo-beans/Claude-Cookbook.git",
      areas: ["SLICE:Alpha-Task", "slice/alpha-task"],
      files: [],
      state: "waiting",
    };
    const overlaps = findBoardOverlaps(alpha, [sameRepoClaim]);
    assert.equal(overlaps.length, 1);
    assert.deepEqual(overlaps[0].matches, ["slice:alpha-task"]);
    assert.equal(claimOwnsItem(sameRepoClaim, alpha), true);

    // Different repo sharing the same slice ID must NOT block or falsely claim ownership
    const otherRepoClaim = {
      chat: "c-slice-other-repo",
      repo: "TOKYO-BEANS/other-repo",
      areas: ["slice:alpha-task"],
      files: [],
      state: "waiting",
    };
    assert.equal(findBoardOverlaps(alpha, [otherRepoClaim]).length, 0);
    assert.equal(claimOwnsItem(otherRepoClaim, alpha), false);
    const otherRepoInProgress = makeItem({
      id: "alpha-task",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["cookbook/alpha"],
      ownedFiles: ["scripts/alpha.mjs"],
      status: "in-progress",
    });
    // Parked chat on another repo with same ID must not hide this repo's unclaimed in-progress item
    assert.equal(countQueueActiveLanes(makeQueue([otherRepoInProgress]), [otherRepoClaim]), 1);

    // A claim with no repo set still blocks overlap by exact slice ID, while never falsely claiming ownership
    const repolessClaim = {
      chat: "c-slice-norepo",
      repo: "",
      areas: ["slice:alpha-task"],
      files: [],
      state: "waiting",
    };
    assert.deepEqual(findBoardOverlaps(alpha, [repolessClaim])[0].matches, ["slice:alpha-task"]);
    assert.equal(claimOwnsItem(repolessClaim, alpha), false);

    // Never prefix-matched in either direction
    assert.equal(findBoardOverlaps(alphaNext, [sameRepoClaim]).length, 0);
    assert.equal(findBoardOverlaps(shorter, [sameRepoClaim]).length, 0);
    assert.equal(claimOwnsItem(sameRepoClaim, alphaNext), false);
    assert.equal(claimOwnsItem(sameRepoClaim, shorter), false);

    // Malformed / bare / wildcard / nested slice tags never fall through to generic `slice` area-prefix overlap,
    // even against an unvalidated synthetic item whose areas list contains `slice` or `slice/*`.
    const unvalidatedItem = {
      ...alpha,
      areas: ["slice", "slice/alpha-task", "cookbook/alpha"],
    };
    for (const badTag of ["slice", "slice/*", "slice/**", "slice:", "slice/", "slice/a/b", "slice:a/b", "slice:bad_id", "slice:other-task", "slice/other-task"]) {
      const claim = { chat: "c-bad", repo: "TOKYO-BEANS/claude-cookbook", areas: [badTag], files: [] };
      assert.equal(findBoardOverlaps(unvalidatedItem, [claim]).length, 0, `Expected 0 overlaps for ${badTag}`);
      assert.equal(claimOwnsItem(claim, unvalidatedItem), false, `Expected claimOwnsItem=false for ${badTag}`);
    }

    // Board ingestion (normalizeBoardClaims) also preserves fail-closed rejection of slashed/backslashed slice tags
    const nowMs = Date.parse("2026-12-15T10:00:00Z");
    const { active: normalizedMalformed } = normalizeBoardClaims(
      [
        {
          chat: "c-malformed-slice",
          repo: "TOKYO-BEANS/claude-cookbook",
          areas: ["slice/alpha-task/", "slice:alpha-task/", "/slice/alpha-task", "slice\\alpha-task"],
          files: [],
          updated: nowMs,
        },
      ],
      nowMs,
    );
    assert.equal(normalizedMalformed.length, 1);
    assert.equal(findBoardOverlaps(unvalidatedItem, normalizedMalformed).length, 0);
    assert.equal(claimOwnsItem(normalizedMalformed[0], unvalidatedItem), false);
  });

  it("lets code-done waiting lanes drop shared ownedFiles while preventing duplicate launches and holding zero working lanes", () => {
    const waitingLook = [
      "Board (TOKYO-BEANS/Stack-Atlas, branch chat-board): 1 other active claim.",
      "- waiting, updated 2 h ago, this machine. Says:",
      "  chat c-wait-slice | machine spine",
      "  repo TOKYO-BEANS/claude-cookbook | areas slice:gap-closure | files -",
      "  what Code merged; waiting on soak epoch | why Prevent duplicate launch without blocking sibling files | ETA 2026-12-15 18:00Z | waiting on time: soak epoch",
    ].join("\n");

    const claims = parseBoardLookOutput(waitingLook, Date.parse("2026-12-15T10:00:00Z"));
    assert.equal(claims.length, 1);
    assert.equal(claims[0].state, "waiting");
    assert.deepEqual(claims[0].areas, ["slice:gap-closure"]);

    // Case 1: BEFORE dropping shared ownedFiles, holding scripts/shared.mjs blocks the sibling slice too.
    const gapReady = makeItem({
      id: "gap-closure",
      priority: 10,
      areas: ["cookbook/shared-area"],
      ownedFiles: ["scripts/shared.mjs"],
      status: "ready",
    });
    const siblingReady = makeItem({
      id: "gap-closure-followup",
      priority: 20,
      areas: ["cookbook/shared-area"],
      ownedFiles: ["scripts/shared.mjs"],
      status: "ready",
    });
    const claimWithSharedFile = [{ ...claims[0], files: ["scripts/shared.mjs"] }];
    assert.deepEqual(findBoardOverlaps(siblingReady, claimWithSharedFile)[0].matches, ["file:scripts/shared.mjs"]);
    const blockedBeforeDrop = pickNextSlice({
      queue: makeQueue([gapReady, siblingReady]),
      maxLanes: 4,
      boardClaims: claimWithSharedFile,
      budget: HEALTHY_BUDGET,
    });
    assert.equal(blockedBeforeDrop.action, "idle");
    assert.equal(blockedBeforeDrop.skipped.length, 2);

    // AFTER dropping shared ownedFiles (files: []) and keeping only `slice:gap-closure`,
    // `gap-closure` stays blocked while sibling sharing `scripts/shared.mjs` launches cleanly.
    assert.equal(findBoardOverlaps(siblingReady, claims).length, 0);
    assert.deepEqual(findBoardOverlaps(gapReady, claims)[0].matches, ["slice:gap-closure"]);
    const pick1 = pickNextSlice({
      queue: makeQueue([gapReady, siblingReady]),
      maxLanes: 4,
      boardClaims: claims,
      budget: HEALTHY_BUDGET,
    });
    assert.equal(pick1.action, "launch");
    assert.equal(pick1.item.id, "gap-closure-followup");
    assert.deepEqual(pick1.item.ownedFiles, ["scripts/shared.mjs"]);
    assert.equal(pick1.activeLanes, 0);
    assert.equal(pick1.waitingBoardClaims, 1);
    assert.equal(pick1.skipped.length, 1);
    assert.equal(pick1.skipped[0].id, "gap-closure");
    assert.match(pick1.skipped[0].reason, /slice:gap-closure/);

    // Case 2: slice is `in-progress` and owned by the waiting `slice:gap-closure` claim -> 0 active working lanes,
    // whereas an unclaimed `in-progress` slice with a similar prefix ID still counts as 1 working lane.
    const gapInProgress = makeItem({
      id: "gap-closure",
      areas: ["cookbook/shared-area"],
      ownedFiles: ["scripts/shared.mjs"],
      status: "in-progress",
    });
    const unclaimedPrefix = makeItem({
      id: "gap-closure-2",
      areas: ["cookbook/other"],
      ownedFiles: ["scripts/other.mjs"],
      status: "in-progress",
    });
    assert.equal(claimOwnsItem(claims[0], gapInProgress), true);
    assert.equal(claimOwnsItem(claims[0], unclaimedPrefix), false);
    assert.equal(countQueueActiveLanes(makeQueue([gapInProgress]), claims), 0);
    assert.equal(countQueueActiveLanes(makeQueue([gapInProgress, unclaimedPrefix]), claims), 1);

    // Same-repo working claim with slice/<id> counts as 1 active lane and does not double-count the in-progress item;
    // a cross-repo claim with the same slice ID does not interfere with this repo's queue lane count.
    const sameRepoWorking = {
      chat: "c-work-same",
      repo: "TOKYO-BEANS/claude-cookbook",
      areas: ["slice/gap-closure"],
      files: [],
      state: "working",
    };
    assert.equal(countQueueActiveLanes(makeQueue([gapInProgress]), [sameRepoWorking]), 1);
    const otherRepoWaiting = {
      chat: "c-wait-other-repo",
      repo: "TOKYO-BEANS/other-repo",
      areas: ["slice/gap-closure"],
      files: [],
      state: "waiting",
    };
    assert.equal(countQueueActiveLanes(makeQueue([gapInProgress]), [otherRepoWaiting]), 1);
  });

  it("seeded property test: slice-ID tags match iff exact normalized item.id and compatible repo, never leaking on malformed tags", () => {
    let seed = 0x51c31d01;
    const nextU32 = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    };
    const pick = (arr) => arr[nextU32() % arr.length];
    const ids = ["ab", "alpha", "alpha-1", "alpha-10", "beta-slice", "gamma-02"];
    const repos = ["TOKYO-BEANS/claude-cookbook", "TOKYO-BEANS/other-repo", ""];
    const cov = { exactSameRepo: 0, exactOtherRepo: 0, exactNoRepo: 0, differentId: 0, malformed: 0 };

    for (let i = 0; i < 400; i += 1) {
      const itemId = pick(ids);
      const item = makeItem({ id: itemId, repo: "TOKYO-BEANS/claude-cookbook", areas: ["cookbook/disjoint"], ownedFiles: [] });
      const claimRepo = pick(repos);
      const mode = pick(["colon", "slash", "malformed"]);
      let tag;
      let expectedId = null;
      if (mode === "malformed") {
        tag = pick(["slice", "slice:", "slice/", "slice/*", `slice/${itemId}/sub`, `slice:${itemId}_x`, `slice/${itemId}/`]);
        cov.malformed += 1;
      } else {
        const targetId = pick(ids);
        const prefix = mode === "colon" ? pick(["slice:", "SLICE:"]) : pick(["slice/", "SLICE/"]);
        tag = `${prefix}${targetId}`;
        expectedId = targetId;
        if (targetId === itemId) {
          if (claimRepo === "TOKYO-BEANS/claude-cookbook") cov.exactSameRepo += 1;
          else if (claimRepo === "") cov.exactNoRepo += 1;
          else cov.exactOtherRepo += 1;
        } else {
          cov.differentId += 1;
        }
      }
      assert.equal(parseSliceAreaTag(tag), expectedId, tag);
      const claim = { chat: "c-prop", repo: claimRepo, areas: [tag], files: [] };
      const ov = findBoardOverlaps(item, [claim]);
      const owns = claimOwnsItem(claim, item);
      const idMatches = expectedId !== null && expectedId === itemId;
      const shouldOverlap = idMatches && (claimRepo === "" || claimRepo === "TOKYO-BEANS/claude-cookbook");
      const shouldOwn = idMatches && claimRepo === "TOKYO-BEANS/claude-cookbook";
      assert.equal(ov.length, shouldOverlap ? 1 : 0, `${tag} (${claimRepo}) vs ${itemId}`);
      assert.equal(owns, shouldOwn, `claimOwnsItem(${tag}, ${claimRepo}, ${itemId})`);
      if (shouldOverlap) assert.deepEqual(ov[0].matches, [`slice:${itemId}`]);
    }
    for (const [k, v] of Object.entries(cov)) {
      assert.ok(v > 0, `Property branch ${k} never reached`);
    }
  });
});

describe("work-queue.mjs normalized raw quota telemetry (extractQuotaUsageRaw & interpretBudget.raw)", () => {
  it("preserves validated finite usage fields and strips unrelated extra properties", () => {
    const resetMs = Date.parse("2026-12-20T00:00:00Z");
    const rawPayload = {
      source: "live",
      at: Date.parse("2026-12-15T06:00:00Z"),
      usage: {
        week: { used: 42.5, resetsAt: resetMs, extra: "drop-me" },
        fable: { used: 18, usedOfWeek: 9, allowanceOfWeek: 50 },
        session: { used: 12, resetsAt: resetMs - 1000 },
        grants: [{ id: "g1", kind: "weekly", left: 1, endsAt: null }],
        credits: true,
      },
      gemini: {
        at: Date.parse("2026-12-15T06:00:00Z"),
        usage: {
          week: { used: 15, resetsAt: resetMs },
          session: { used: 0, resetsAt: resetMs - 5000 },
        },
      },
      decision: {
        model: "opus",
        held: false,
        why: "ok",
        claude: {
          model: "opus",
          available: true,
          why: "ok",
          target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
        },
        gemini: {
          available: true,
          drained: false,
          why: "ok",
          target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
        },
      },
    };

    const expectedRaw = {
      usage: {
        week: { used: 42.5, resetsAt: resetMs },
        fable: { used: 18 },
      },
      gemini: {
        usage: {
          week: { used: 15 },
          session: { used: 0 },
        },
      },
    };

    assert.deepEqual(extractQuotaUsageRaw(rawPayload), expectedRaw);
    const budget = interpretBudget(rawPayload);
    assert.deepEqual(budget.raw, expectedRaw);
    assert.equal(Object.hasOwn(budget.raw.usage, "session"), false);
    assert.equal(Object.hasOwn(budget.raw.usage, "grants"), false);
    assert.equal(Object.hasOwn(budget.raw.gemini.usage.week, "resetsAt"), false);
  });

  it("handles partial payloads, zero/-0 normalization, and exit-1 Gemini-only loadLiveBudget output", () => {
    // Zero and -0 preserved as 0
    assert.deepEqual(
      extractQuotaUsageRaw({
        usage: { week: { used: -0, resetsAt: 0 }, fable: { used: -0 } },
        gemini: { usage: { week: { used: -0 }, session: { used: 0 } } },
      }),
      {
        usage: { week: { used: 0, resetsAt: 0 }, fable: { used: 0 } },
        gemini: { usage: { week: { used: 0 }, session: { used: 0 } } },
      },
    );

    // Partial Claude week-only (used without resetsAt, and resetsAt without used)
    assert.deepEqual(extractQuotaUsageRaw({ usage: { week: { used: 33 } } }), { usage: { week: { used: 33 } } });
    assert.deepEqual(extractQuotaUsageRaw({ usage: { week: { resetsAt: 5000 } } }), { usage: { week: { resetsAt: 5000 } } });

    // Exit-1 model-budget.mjs output (Claude unknown, Gemini usage present)
    const exit1 = loadLiveBudget("unused", () => ({
      status: 1,
      stdout: JSON.stringify({
        error: "no Claude sign-in found",
        gemini: { usage: { week: { used: 21 }, session: { used: 7 } }, at: 1000 },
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
    assert.equal(exit1.claude.available, false);
    assert.equal(exit1.gemini.available, true);
    assert.deepEqual(exit1.raw, { gemini: { usage: { week: { used: 21 }, session: { used: 7 } } } });
  });

  it("filters out non-finite/negative/non-numeric/overflowing fields and omits interpretBudget().raw when none are valid", () => {
    // Mixed valid + invalid keeps only valid fields
    const mixed = extractQuotaUsageRaw({
      usage: {
        week: { used: 55, resetsAt: Number.NaN },
        fable: { used: -1 },
      },
      gemini: {
        usage: {
          week: { used: Infinity },
          session: { used: "12" },
        },
      },
    });
    assert.deepEqual(mixed, { usage: { week: { used: 55 } } });

    // Overflowing resetsAt (> MAX_DATE_MS) rejected
    assert.equal(extractQuotaUsageRaw({ usage: { week: { resetsAt: 1e20 } } }), null);

    // All invalid or missing -> null and `raw` omitted on interpretBudget
    for (const empty of [
      null,
      undefined,
      "bad",
      42,
      [],
      {},
      { source: "live", decision: { model: "opus", held: false } },
      {
        usage: { week: { used: Number.NaN, resetsAt: -5 }, fable: { used: Infinity } },
        gemini: { usage: { week: { used: -0.1 }, session: { used: null } } },
      },
      { usage: "not-an-object", gemini: { usage: [] } },
    ]) {
      assert.equal(extractQuotaUsageRaw(empty), null, JSON.stringify(empty));
      const budget = interpretBudget(empty);
      assert.equal(Object.hasOwn(budget, "raw"), false, `Expected raw to be omitted for ${JSON.stringify(empty)}`);
    }
  });

  it("supports 3-provider Codex GPT-6.3 Astra routing, failover, raw quota telemetry, and external-repo restriction", () => {
    const resetMs = Date.parse("2026-12-20T00:00:00Z");
    const codexRaw = {
      source: "live",
      usage: { week: { used: 100, resetsAt: resetMs } },
      gemini: { usage: { week: { used: 100 }, session: { used: 100 } } },
      codex: { usage: { week: { used: 2 }, session: { used: 8 } } },
      decision: {
        model: "codex",
        held: true,
        claude: { available: false, model: "wait", why: "week spent", wait: { until: resetMs }, target: null },
        gemini: { available: false, drained: true, why: "Gemini spent", wait: { until: resetMs - 1000 }, target: null },
        codex: {
          available: true,
          drained: false,
          why: "Codex has capacity",
          wait: null,
          target: { providerInstanceId: "codex", model: "gpt-6.3-astra", label: "GPT-6.3 Astra high", options: { reasoningEffort: "high" } },
        },
      },
    };
    const b = interpretBudget(codexRaw);
    assert.equal(b.codex.available, true);
    assert.equal(b.codex.target.model, "gpt-6.3-astra");
    assert.deepEqual(b.raw.codex, { usage: { week: { used: 2 }, session: { used: 8 } } });

    // auto & codex on TOKYO-BEANS/* route to Codex Astra when Gemini is drained
    const ownAuto = makeItem({ id: "own-auto", repo: "TOKYO-BEANS/claude-cookbook", preferredTeammate: "auto" });
    const ownCdx = makeItem({ id: "own-cdx", repo: "TOKYO-BEANS/claude-cookbook", preferredTeammate: "codex" });
    assert.equal(selectTeammate(ownAuto, b, 0, { caller: "codex" }).teammate, "codex");
    assert.equal(selectTeammate(ownAuto, b, 0, { caller: "codex" }).codexStartCheckRequired, true);
    assert.equal(selectTeammate(ownCdx, b, 0, { caller: "gemini" }).model, "gpt-6.3-astra");

    // caller=claude and non-TOKYO-BEANS/* NEVER route to Codex
    assert.equal(selectTeammate(ownAuto, b, 0, { caller: "claude" }).runnable, false);
    const ext = makeItem({ id: "ext-slice", repo: "external/repo", preferredTeammate: "auto" });
    assert.equal(selectTeammate(ext, b, 0).runnable, false);

    // validateQueue rejects preferredTeammate=codex on non-TOKYO-BEANS/* repos
    const badQ = makeQueue([makeItem({ id: "ext-cdx", repo: "external/repo", preferredTeammate: "codex" })]);
    const val = validateQueue(badQ);
    assert.equal(val.ok, false);
    assert.ok(val.errors.some((e) => /cannot be 'codex' for non-TOKYO-BEANS/.test(e)));

    // pickNextSlice budget summary exposes codexAvailable/codexModel/codexWhy
    const picked = pickNextSlice({ queue: makeQueue([ownCdx]), maxLanes: 4, boardClaims: [], budget: b });
    assert.equal(picked.action, "launch");
    assert.equal(picked.budget.codexAvailable, true);
    assert.equal(picked.budget.codexModel, "gpt-6.3-astra");
    assert.equal(picked.budget.codexWhy, "Codex has capacity");

    // Codex waitUntil is honored in auto/gemini waitCandidates even when drained is null
    const soonerCodexWait = interpretBudget({
      source: "live",
      decision: {
        model: "wait",
        held: true,
        claude: { available: false, model: "wait", why: "spent", wait: { until: resetMs }, target: null },
        gemini: { available: false, drained: true, why: "spent", wait: { until: resetMs - 1000 }, target: null },
        codex: { available: null, drained: null, why: "incomplete", wait: { until: resetMs - 5000 }, target: null },
      },
    });
    const waitAuto = selectTeammate(ownAuto, soonerCodexWait, 0);
    assert.equal(waitAuto.runnable, false);
    assert.equal(waitAuto.waitUntil, resetMs - 5000);

    // Codex concurrency cap (anti-stampede): when 1 Codex lane is already active, do NOT launch a 2nd Astra lane;
    // fail over to Gemini first, then Claude, else wait with concurrency cap reason.
    const allThreeOk = interpretBudget({
      source: "live",
      decision: {
        model: "opus",
        held: false,
        claude: { available: true, model: "opus", why: "ok", target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } } },
        gemini: { available: true, drained: false, why: "ok", target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } } },
        codex: { available: true, drained: false, why: "ok", target: { providerInstanceId: "codex", model: "gpt-6.3-astra", label: "GPT-6.3 Astra high", options: { reasoningEffort: "high" } } },
      },
    });
    const cdxCappedToGem = selectTeammate(ownCdx, allThreeOk, 1, { caller: "gemini", activeCodexLanes: 1 });
    assert.equal(cdxCappedToGem.runnable, true);
    assert.equal(cdxCappedToGem.teammate, "gemini");
    assert.match(cdxCappedToGem.reason, /Codex concurrency cap reached/);

    const cdxCappedWait = selectTeammate(ownAuto, b, 1, { caller: "gemini", activeCodexLanes: 1 });
    assert.equal(cdxCappedWait.runnable, false);
    assert.match(cdxCappedWait.reason, /Codex concurrency cap reached/);

    const pickedCapped = pickNextSlice({
      queue: makeQueue([ownCdx]),
      maxLanes: 4,
      activeLanes: 1,
      activeCodexLanes: 1,
      boardClaims: [],
      budget: allThreeOk,
    });
    assert.equal(pickedCapped.action, "launch");
    assert.equal(pickedCapped.teammate.teammate, "gemini");
  });
});

describe("work-queue.mjs canonical baseRef resolution, workspaceStrategy, and landMode", () => {
  const healthyBudget = interpretBudget({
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
  });

  it("resolves origin/spine-mirror/main when present and not behind origin/main, else falls back to origin/main", () => {
    assert.equal(CANONICAL_MIRROR_REF, "origin/spine-mirror/main");
    assert.equal(FALLBACK_MAIN_REF, "origin/main");

    // Mirror present and ahead/equal (merge-base --is-ancestor exits 0)
    const mirrorAhead = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes("rev-parse")) return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
        if (args.includes("merge-base")) return { status: 0, stdout: "", stderr: "", error: null };
        return { status: 1, stdout: "", stderr: "", error: null };
      },
    });
    assert.equal(mirrorAhead, CANONICAL_MIRROR_REF);

    // Mirror present but behind/diverged from origin/main (merge-base exits 1)
    const mirrorBehind = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes("rev-parse")) return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
        if (args.includes("merge-base")) return { status: 1, stdout: "", stderr: "", error: null };
        return { status: 1, stdout: "", stderr: "", error: null };
      },
    });
    assert.equal(mirrorBehind, FALLBACK_MAIN_REF);

    // Mirror missing -> fallback to origin/main
    const mirrorMissing = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes(CANONICAL_MIRROR_REF)) return { status: 128, stdout: "", stderr: "not found", error: null };
        return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
      },
    });
    assert.equal(mirrorMissing, FALLBACK_MAIN_REF);

    // Mirror present and origin/main missing -> mirror wins
    const mainMissing = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes(CANONICAL_MIRROR_REF)) return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
        if (args.includes(FALLBACK_MAIN_REF)) return { status: 128, stdout: "", stderr: "not found", error: null };
        return { status: 1, stdout: "", stderr: "", error: null };
      },
    });
    assert.equal(mainMissing, CANONICAL_MIRROR_REF);

    // Spawn error or signal-killed git process fails safe to origin/main even on main check
    const spawnErr = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes(CANONICAL_MIRROR_REF)) return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
        return { status: null, stdout: "", stderr: "", error: new Error("ETIMEDOUT") };
      },
    });
    assert.equal(spawnErr, FALLBACK_MAIN_REF);

    const signalKilled = resolveCanonicalBaseRef({
      repoDir: "/tmp/fake-cookbook",
      spawnFn: (_cmd, args) => {
        if (args.includes(CANONICAL_MIRROR_REF)) return { status: 0, stdout: "abcdef1\n", stderr: "", error: null };
        return { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: null };
      },
    });
    assert.equal(signalKilled, FALLBACK_MAIN_REF);

    // Invalid / missing / NUL repoDir falls back safely without calling spawnFn
    let called = 0;
    const noopSpawn = () => {
      called += 1;
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    assert.equal(resolveCanonicalBaseRef({ repoDir: "", spawnFn: noopSpawn }), FALLBACK_MAIN_REF);
    assert.equal(resolveCanonicalBaseRef({ repoDir: "   ", spawnFn: noopSpawn }), FALLBACK_MAIN_REF);
    assert.equal(resolveCanonicalBaseRef({ repoDir: "/tmp/bad\0dir", spawnFn: noopSpawn }), FALLBACK_MAIN_REF);
    assert.equal(resolveCanonicalBaseRef({ repoDir: null, spawnFn: noopSpawn }), FALLBACK_MAIN_REF);
    assert.equal(resolveCanonicalBaseRef({}), FALLBACK_MAIN_REF);
    assert.equal(called, 0);
  });

  it("verifies real git ref ancestry (ahead, equal, behind, missing) and arbitrary-dir origin matching", () => {
    withTempDir((dir) => {
      const repoDir = join(dir, "wt-arbitrary-name");
      mkdirSync(repoDir);
      const git = (...args) => {
        const r = spawnSync("git", ["-C", repoDir, ...args], { encoding: "utf8" });
        assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
        return r.stdout.trim();
      };
      git("init", "-b", "main");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test");
      git("remote", "add", "origin", "https://github.com/TOKYO-BEANS/claude-cookbook.git");
      writeFileSync(join(repoDir, "a.txt"), "v1\n", "utf8");
      git("add", "a.txt");
      git("commit", "-m", "c1");
      const c1 = git("rev-parse", "HEAD");

      writeFileSync(join(repoDir, "a.txt"), "v2\n", "utf8");
      git("add", "a.txt");
      git("commit", "-m", "c2");
      const c2 = git("rev-parse", "HEAD");

      // Only origin/main -> origin/main
      git("update-ref", "refs/remotes/origin/main", c1);
      assert.equal(resolveCanonicalBaseRef({ repoDir }), FALLBACK_MAIN_REF);

      // Mirror equal to origin/main -> origin/spine-mirror/main
      git("update-ref", "refs/remotes/origin/spine-mirror/main", c1);
      assert.equal(resolveCanonicalBaseRef({ repoDir }), CANONICAL_MIRROR_REF);

      // Mirror ahead of origin/main -> origin/spine-mirror/main
      git("update-ref", "refs/remotes/origin/spine-mirror/main", c2);
      assert.equal(resolveCanonicalBaseRef({ repoDir }), CANONICAL_MIRROR_REF);

      // pickNextSlice matches arbitrary checkout dir via remote.origin.url
      const queue = makeQueue([makeItem({ id: "real-git-slice", repo: "TOKYO-BEANS/claude-cookbook" })]);
      const picked = pickNextSlice({ queue, maxLanes: 4, boardClaims: [], budget: healthyBudget, repoDir });
      assert.equal(picked.action, "launch");
      assert.equal(picked.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
      assert.equal(picked.launchHint.landMode, "spine-change");

      // Mirror behind origin/main -> origin/main
      git("update-ref", "refs/remotes/origin/main", c2);
      git("update-ref", "refs/remotes/origin/spine-mirror/main", c1);
      assert.equal(resolveCanonicalBaseRef({ repoDir }), FALLBACK_MAIN_REF);

      // Non-git docs/work-queue.json (even inside a folder named claude-cookbook) falls through to --work-root real git checkout
      const workRootDir = join(dir, "real-work-root");
      const realCookbook = join(workRootDir, "claude-cookbook");
      mkdirSync(realCookbook, { recursive: true });
      const gitW = (...args) => {
        const r = spawnSync("git", ["-C", realCookbook, ...args], { encoding: "utf8" });
        assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
        return r.stdout.trim();
      };
      gitW("init", "-b", "main");
      gitW("config", "user.email", "test@example.com");
      gitW("config", "user.name", "Test");
      writeFileSync(join(realCookbook, "b.txt"), "x\n", "utf8");
      gitW("add", "b.txt");
      gitW("commit", "-m", "init");
      const headSha = gitW("rev-parse", "HEAD");
      gitW("update-ref", "refs/remotes/origin/main", headSha);
      gitW("update-ref", "refs/remotes/origin/spine-mirror/main", headSha);

      const nonGitExport = join(dir, "export", "claude-cookbook");
      const nonGitQueuePath = join(nonGitExport, "docs", "work-queue.json");
      const boardPath = join(dir, "real-board.json");
      const budgetPath = join(dir, "real-budget.json");
      writeJsonAtomic(nonGitQueuePath, queue);
      writeFileSync(boardPath, JSON.stringify({ claims: [] }), "utf8");
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ok",
            claude: { model: "opus", available: true, why: "ok", target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } } },
            gemini: { available: true, drained: false, why: "ok", target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } } },
          },
        }),
        "utf8",
      );

      // When cwd is realCookbook, findRepoRoot(cwd) beats non-git docs/..
      const viaCwd = runCli(["next", "--file", nonGitQueuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--json"], {
        cwd: realCookbook,
      });
      assert.equal(viaCwd.code, 0, viaCwd.out);
      assert.equal(JSON.parse(viaCwd.out).launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);

      // When cwd is non-git, non-git dir named claude-cookbook does NOT shadow --work-root
      const viaWorkRoot = runCli(
        ["next", "--file", nonGitQueuePath, "--board-json", boardPath, "--budget-json", budgetPath, "--work-root", workRootDir, "--json"],
        { cwd: dir },
      );
      assert.equal(viaWorkRoot.code, 0, viaWorkRoot.out);
      assert.equal(JSON.parse(viaWorkRoot.out).launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
    });
  });

  it("exposes workspaceStrategy, startFromOrigin, and landMode on launchHint and formatNextText for own-org vs external repos", () => {
    const seenDirs = [];
    const mockAhead = (_cmd, args) => {
      const cIdx = args.indexOf("-C");
      if (cIdx >= 0) seenDirs.push(args[cIdx + 1]);
      if (args.includes("rev-parse")) return { status: 0, stdout: "1111111\n", stderr: "", error: null };
      if (args.includes("merge-base")) return { status: 0, stdout: "", stderr: "", error: null };
      return { status: 1, stdout: "", stderr: "", error: null };
    };

    // Own-org repo via matching repoDir
    const ownQueue = makeQueue([
      makeItem({ id: "own-slice", repo: "TOKYO-BEANS/claude-cookbook", areas: ["cookbook/work-queue"] }),
    ]);
    const ownRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/work/claude-cookbook",
      spawnFn: mockAhead,
    });
    assert.equal(ownRes.action, "launch");
    assert.deepEqual(ownRes.launchHint.workspaceStrategy, {
      type: "worktree",
      baseRef: CANONICAL_MIRROR_REF,
      startFromOrigin: true,
    });
    assert.equal(ownRes.launchHint.startFromOrigin, true);
    assert.equal(ownRes.launchHint.landMode, "spine-change");
    assert.equal(seenDirs[0], resolve("/tmp/work/claude-cookbook"));

    const ownText = formatNextText(ownRes);
    assert.match(ownText, /Launch: top-level worktree thread \(baseRef: origin\/spine-mirror\/main, startFromOrigin: true, OMIT delegatedFrom\) \| landMode: spine-change \(Spine Change:/);

    // T3 worktree layout: <root>/<repoName>/<worktree-id> resolves against the worktree itself
    seenDirs.length = 0;
    const wtRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/.t3/worktrees/claude-cookbook/t3-abc12345",
      spawnFn: mockAhead,
    });
    assert.equal(wtRes.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
    assert.equal(seenDirs[0], resolve("/tmp/.t3/worktrees/claude-cookbook/t3-abc12345"));

    // Sibling repo lookup when repoDir is another repo, and workRoot override
    seenDirs.length = 0;
    const siblingRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/work/spine",
      spawnFn: mockAhead,
    });
    assert.equal(siblingRes.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
    assert.equal(seenDirs[0], resolve("/tmp/work/claude-cookbook"));

    seenDirs.length = 0;
    const workRootRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/other/spine",
      workRoot: "/tmp/custom-root",
      spawnFn: mockAhead,
    });
    assert.equal(workRootRes.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
    assert.equal(seenDirs[0], resolve("/tmp/custom-root/claude-cookbook"));

    // Standalone workRoot without repoDir
    seenDirs.length = 0;
    const rootOnlyRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      workRoot: "/tmp/solo-root",
      spawnFn: mockAhead,
    });
    assert.equal(rootOnlyRes.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
    assert.equal(seenDirs[0], resolve("/tmp/solo-root/claude-cookbook"));

    // Explicit baseRef overrides canonical git lookup without spawning git
    seenDirs.length = 0;
    const overrideRes = pickNextSlice({
      queue: ownQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/work/claude-cookbook",
      baseRef: "origin/release/v2",
      spawnFn: mockAhead,
    });
    assert.equal(overrideRes.launchHint.workspaceStrategy.baseRef, "origin/release/v2");
    assert.equal(seenDirs.length, 0);

    // Invalid baseRef (including empty string) fails closed in pickNextSlice
    for (const badRef of ["", "   ", "--upload-pack=x", "origin/../main", "origin/main.lock", "bad ref", "origin/.hidden"]) {
      assert.throws(
        () => pickNextSlice({ queue: ownQueue, maxLanes: 4, boardClaims: [], budget: healthyBudget, baseRef: badRef }),
        /baseRef must be a valid git ref/,
        JSON.stringify(badRef),
      );
    }

    // Protected Stack-Atlas repo passed directly to pickNextSlice stays github-pr / origin/main without probing git
    seenDirs.length = 0;
    const atlasQueue = makeQueue([
      makeItem({ id: "atlas-direct", repo: "TOKYO-BEANS/Stack-Atlas", preferredTeammate: "claude", areas: ["sa/a"] }),
    ]);
    const atlasRes = pickNextSlice({
      queue: atlasQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/work/Stack-Atlas",
      spawnFn: mockAhead,
    });
    assert.equal(atlasRes.action, "launch");
    assert.equal(atlasRes.launchHint.landMode, "github-pr");
    assert.equal(atlasRes.launchHint.workspaceStrategy.baseRef, FALLBACK_MAIN_REF);
    assert.equal(seenDirs.length, 0);

    // External (non-TOKYO-BEANS) repo uses github-pr and origin/main without running git mirror probe
    seenDirs.length = 0;
    const extQueue = makeQueue([
      makeItem({ id: "ext-slice", repo: "external-org/tool", preferredTeammate: "auto", areas: ["ext/a"] }),
    ]);
    const extRes = pickNextSlice({
      queue: extQueue,
      maxLanes: 4,
      boardClaims: [],
      budget: healthyBudget,
      repoDir: "/tmp/work/tool",
      spawnFn: mockAhead,
    });
    assert.equal(extRes.action, "launch");
    assert.equal(extRes.launchHint.landMode, "github-pr");
    assert.deepEqual(extRes.launchHint.workspaceStrategy, {
      type: "worktree",
      baseRef: FALLBACK_MAIN_REF,
      startFromOrigin: true,
    });
    assert.equal(extRes.launchHint.startFromOrigin, true);
    assert.equal(seenDirs.length, 0);

    const extText = formatNextText(extRes);
    assert.match(extText, /Launch: top-level worktree thread \(baseRef: origin\/main, startFromOrigin: true, OMIT delegatedFrom\) \| landMode: github-pr \(GitHub PR\)/);
  });

  it("accepts optional --repo-dir, --work-root, and --base-ref on CLI next and rejects invalid or misplaced flags", () => {
    withTempDir((dir) => {
      const queuePath = join(dir, "docs", "work-queue.json");
      const boardPath = join(dir, "board.json");
      const budgetPath = join(dir, "budget.json");
      writeJsonAtomic(
        queuePath,
        makeQueue([makeItem({ id: "cli-base-slice", repo: "TOKYO-BEANS/claude-cookbook", areas: ["cookbook/wq"] })]),
      );
      writeFileSync(boardPath, JSON.stringify({ claims: [] }), "utf8");
      writeFileSync(
        budgetPath,
        JSON.stringify({
          source: "live",
          decision: {
            model: "opus",
            held: false,
            why: "ok",
            claude: {
              model: "opus",
              available: true,
              why: "ok",
              target: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: { effort: "high" } },
            },
            gemini: {
              available: true,
              drained: false,
              why: "ok",
              target: { providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: { thought_level: "high" } },
            },
          },
        }),
        "utf8",
      );

      const mockAhead = (_cmd, args) => {
        if (args.includes("rev-parse")) return { status: 0, stdout: "9ccb1a5\n", stderr: "", error: null };
        if (args.includes("merge-base")) return { status: 0, stdout: "", stderr: "", error: null };
        return { status: 1, stdout: "", stderr: "", error: null };
      };

      const baseArgs = ["next", "--file", queuePath, "--board-json", boardPath, "--budget-json", budgetPath];

      // --repo-dir resolves canonical spine-mirror ref in JSON and text
      const byRepoDir = runCli([...baseArgs, "--repo-dir", "/tmp/work/claude-cookbook", "--json"], {
        cwd: dir,
        spawnFn: mockAhead,
      });
      assert.equal(byRepoDir.code, 0, byRepoDir.out);
      const repoDirJson = JSON.parse(byRepoDir.out);
      assert.equal(repoDirJson.launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
      assert.equal(repoDirJson.launchHint.startFromOrigin, true);
      assert.equal(repoDirJson.launchHint.landMode, "spine-change");

      // --work-root resolves repo checkout under root
      const seenRootDirs = [];
      const byWorkRoot = runCli([...baseArgs, "--work-root", "/tmp/custom-work", "--json"], {
        cwd: dir,
        spawnFn: (_cmd, args) => {
          const cIdx = args.indexOf("-C");
          if (cIdx >= 0) seenRootDirs.push(args[cIdx + 1]);
          return mockAhead(_cmd, args);
        },
      });
      assert.equal(byWorkRoot.code, 0, byWorkRoot.out);
      assert.equal(JSON.parse(byWorkRoot.out).launchHint.workspaceStrategy.baseRef, CANONICAL_MIRROR_REF);
      assert.equal(seenRootDirs[0], resolve("/tmp/custom-work/claude-cookbook"));

      // --base-ref overrides canonical ref in both JSON and text
      const byBaseRefText = runCli([...baseArgs, "--base-ref", "origin/custom-base"], {
        cwd: dir,
        spawnFn: mockAhead,
      });
      assert.equal(byBaseRefText.code, 0, byBaseRefText.out);
      assert.match(byBaseRefText.out, /baseRef: origin\/custom-base/);
      assert.match(byBaseRefText.out, /landMode: spine-change/);

      // Reject empty / NUL / invalid values and misplaced flags on non-next commands
      assert.equal(runCli([...baseArgs, "--repo-dir", ""], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--repo-dir", "/tmp/bad\0dir"], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--work-root", "   "], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--work-root", "/tmp/bad\0root"], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--base-ref", ""], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--base-ref", "origin/main\0x"], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--base-ref", "--bad-flag"], { cwd: dir }).code, 1);
      assert.equal(runCli([...baseArgs, "--base-ref", "origin/../main"], { cwd: dir }).code, 1);
      assert.equal(runCli(["status", "--file", queuePath, "--base-ref", "origin/main"], { cwd: dir }).code, 1);
      assert.equal(runCli(["validate", "--file", queuePath, "--work-root", dir], { cwd: dir }).code, 1);
    });
  });
});

describe("work-queue.mjs optional Spine symbol claims", () => {
  const { repo } = makeItem();
  const claim = { repo, changeId: "chg_1", actor: "agent-a", file: "scripts/sample.mjs", releasedAt: null };
  const rawBudget = { source: "live", decision: { model: "opus", claude: { model: "opus", available: true } } };
  const budget = interpretBudget(rawBudget);

  it("groups symbols by normalized repo and Change, deduplicates paths and ignores released or unusable rows", () => {
    const claims = normalizeSpineOverlapClaims({ claims: [
      claim,
      { ...claim, repo: repo.toLowerCase(), file: "./scripts\\sample.mjs", symbol: "second" },
      { ...claim, file: "lib/shared.mjs" },
      { ...claim, changeId: "chg_2" },
      { ...claim, repo: "example/other" },
      { ...claim, file: "old", releasedAt: "2026-12-16T00:00:00Z" },
      { repo, files: ["old"], releasedAt: 0 },
      null, {}, { repo, file: 4 }, { file: "no-repo" }, { repo, files: [] },
    ] });
    assert.equal(claims.length, 3);
    assert.equal(claims[0].chat, "spine-claim:chg_1(agent-a)");
    assert.deepEqual(claims[0].files, ["scripts/sample.mjs", "lib/shared.mjs"]);
    assert.equal(claims[1].chat, "spine-claim:chg_2(agent-a)");
    assert.equal(claims[2].repo, "example/other");
    assert.deepEqual(normalizeSpineOverlapClaims(claims), claims);
    assert.deepEqual(normalizeSpineOverlapClaims(null), []);
  });

  it("combines all three overlap sources without consuming lanes or blocking other repos and shared queues", () => {
    const queue = makeQueue([
      makeItem({ id: "busy", status: "in-progress", areas: ["busy"], ownedFiles: [] }),
      makeItem({ id: "board", areas: ["held"], ownedFiles: [] }),
      makeItem({ id: "queued", areas: ["busy/part"], ownedFiles: [] }),
      makeItem({ id: "symbol", ownedFiles: ["scripts"] }),
      makeItem({ id: "free", ownedFiles: ["docs/work-queue.json", "other"] }),
    ]);
    const result = pickNextSlice({
      queue, budget, baseRef: "origin/main",
      boardClaims: [{ chat: "on-board", repo, areas: ["held"] }],
      spineClaims: [claim, { ...claim, file: "docs/work-queue.json" }, { repo: "example/other", file: "other" }],
    });
    assert.equal(result.action, "launch");
    assert.equal(result.item.id, "free");
    assert.equal(result.activeLanes, 2);
    assert.equal(result.activeBoardClaims, 1);
    assert.equal(result.activeSpineClaims, 2);
    assert.deepEqual(result.skipped.map((s) => s.id), ["board", "queued", "symbol"]);
    assert.match(result.skipped[2].reason, /spine-claim:chg_1\(agent-a\).*file:scripts\/sample.mjs/);
    assert.match(formatNextText(result), /activeSpineClaims=2/);
  });

  it("does not spawn for a missing CLI or a directory and fails open on process and response errors", () => {
    withTempDir((dir) => {
      let calls = 0;
      for (const spineCliPath of [dir, join(dir, "absent.mjs")]) {
        const res = loadSpineActiveClaims({ spineCliPath, spawnFn: () => { calls++; } });
        assert.equal(res.ok, false);
        assert.deepEqual(res.claims, []);
        assert.ok(res.warning);
      }
      assert.equal(calls, 0);
    });
    for (const spawnFn of [
      () => { throw new Error("offline"); },
      () => ({ error: new Error("timeout") }),
      () => ({ status: null, signal: "SIGTERM" }),
      () => ({ status: 1, stderr: "private diagnostic" }),
      ...["", "private diagnostic", '{"error":"private diagnostic"}'].map((stdout) => () => ({ status: 0, stdout })),
    ]) {
      const res = loadSpineActiveClaims({ spineCliPath: WORK_QUEUE_SCRIPT, spawnFn });
      assert.equal(res.ok, false);
      assert.deepEqual(res.claims, []);
      assert.match(res.warning, /spine claims list/i);
      assert.doesNotMatch(res.warning, /private diagnostic/);
    }
  });

  it("reports partial coverage without dropping the returned claims", () => {
    const res = loadSpineActiveClaims({
      spineCliPath: WORK_QUEUE_SCRIPT,
      spawnFn: () => ({ status: 0, stdout: JSON.stringify({ claims: [claim], total: 2 }) }),
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.claims[0].files, [claim.file]);
    assert.match(res.warning, /only part/);
  });

  it("opts in by flag or environment, bounds the CLI call, and lets fixtures override both", () => {
    withTempDir((cwd) => {
      writeJsonAtomic(join(cwd, "queue.json"), makeQueue());
      writeJsonAtomic(join(cwd, "budget.json"), rawBudget);
      writeJsonAtomic(join(cwd, "board.json"), []);
      const args = ["next", "--file", "queue.json", "--budget-json", "budget.json", "--board-json", "board.json",
        "--base-ref", "origin/main", "--json"];
      const calls = [];
      const deps = {
        cwd, env: {}, spineCliPath: WORK_QUEUE_SCRIPT,
        spawnFn: (...params) => {
          calls.push(params);
          return { status: 0, stdout: JSON.stringify({ claims: [claim] }) };
        },
      };
      const run = (...extra) => {
        const res = runCli([...args, ...extra], deps);
        assert.equal(res.code, 0, res.out);
        return JSON.parse(res.out);
      };
      const off = run();
      assert.equal(off.action, "launch");
      assert.equal(off.activeSpineClaims, undefined);
      assert.equal(off.spineClaimsWarning, undefined);
      assert.equal(calls.length, 0);
      assert.equal(run("--spine-claims").action, "idle");
      deps.env = { SPINE_WORK_QUEUE_CLAIMS: "1" };
      assert.equal(run().activeSpineClaims, 1);
      const [node, argv, options] = calls[1];
      assert.equal(node, process.execPath);
      assert.deepEqual(argv, [WORK_QUEUE_SCRIPT, "claims", "list", "--active", "--limit", "1000"]);
      assert.equal(options.env, deps.env);
      assert.equal(options.shell, false);
      assert.ok(options.timeout > 0 && options.timeout <= 10000);

      const fixture = join(cwd, "claims.json");
      writeJsonAtomic(fixture, []);
      assert.equal(run("--spine-claims", "--spine-claims-json", "claims.json").action, "launch");
      writeJsonAtomic(fixture, { claims: [{ repo, files: ["scripts/**"], chat: "fixture" }] });
      const result = run("--spine-claims-json=claims.json");
      assert.equal(result.action, "idle");
      assert.match(result.skipped[0].reason, /fixture/);
      assert.equal(result.activeLanes, 0);
      writeJsonAtomic(fixture, {});
      for (const path of ["", "missing.json", "claims.json"]) {
        assert.equal(runCli([...args, "--spine-claims-json", path], deps).code, 1);
      }
      assert.equal(calls.length, 2);
      deps.spawnFn = () => ({ status: 1 });
      const offline = run();
      assert.equal(offline.action, "launch");
      assert.match(offline.spineClaimsWarning, /exited 1/);
      assert.match(formatNextText(offline), /Warning: spine claims list exited 1/);
    });
    for (const cmd of ["mark", "validate", "status", "add"]) {
      assert.match(runCli([cmd, "--spine-claims-json", "x"]).out, /unknown flag/);
      assert.match(runCli([cmd, "--spine-claims"]).out, /unknown flag/);
    }
  });
});
