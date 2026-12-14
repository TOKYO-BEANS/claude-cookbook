import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../plugins/cookbook/skills/cookbook/scripts/watch-video.py", import.meta.url));
const HAS_PYTHON3 = spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0;

function runPy(code, args = []) {
  return spawnSync("python3", ["-I", "-c", code, SCRIPT, ...args], { encoding: "utf8", timeout: 10_000 });
}

test("watch-video.py: parses MM:SS.mmm and HH:MM:SS.mmm WebVTT, deduplicates lines, formats chapters, validates fetch/sheet/frame args", { skip: !HAS_PYTHON3 && "python3 not installed" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "watch-video-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1. Transcript: both MM:SS.mmm and HH:MM:SS.mmm cues, tag stripping, HTML entity unescape, rolling dedup, chapters.
  writeFileSync(join(dir, "v.en.vtt"), [
    "WEBVTT",
    "Kind: captions",
    "Language: en",
    "",
    "00:05.000 --> 00:10.000",
    "Hello &amp; <c>welcome</c>",
    "",
    "00:10.000 --> 00:15.000",
    "Hello &amp; welcome",
    "",
    "01:05.500 --> 01:10.000",
    "Second minute cue",
    "",
    "01:02:03.250 --> 01:02:08.000",
    "Hour-long cue",
    "",
  ].join("\n"));
  writeFileSync(join(dir, "v.info.json"), JSON.stringify({
    title: "Demo Talk",
    channel: "Example Channel",
    upload_date: "20261214",
    duration_string: "1:02:10",
    chapters: [{ start_time: 0, title: "Intro" }, { start_time: 65, title: "Deep Dive" }],
  }));

  const tr = spawnSync("python3", ["-I", SCRIPT, "transcript", dir], { encoding: "utf8", timeout: 10_000 });
  assert.equal(tr.status, 0, tr.stderr);
  const out = readFileSync(join(dir, "transcript.txt"), "utf8");
  assert.match(out, /Title: Demo Talk/);
  assert.match(out, /Chapter \[0:00\] Intro/);
  assert.match(out, /Chapter \[1:05\] Deep Dive/);
  assert.match(out, /\[0:05\] Hello & welcome /);
  assert.equal(out.split("Hello & welcome").length - 1, 1, "rolling duplicate line deduplicated");
  assert.match(out, /\[1:05\] Second minute cue /);
  assert.match(out, /\[62:03\] Hour-long cue/);

  // 2. fetch rejects arbitrary typo 3rd flag and non-https URLs.
  const badFlag = spawnSync("python3", ["-I", SCRIPT, "fetch", "https://example.com/v", dir, "--vidoe"], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(badFlag.status, 0, "typo 3rd arg must fail");
  const badScheme = spawnSync("python3", ["-I", SCRIPT, "fetch", "http://example.com/v", dir], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(badScheme.status, 0, "non-https URL must fail");

  // 3. sheet rejects step <= 0 and negative start; frame rejects negative t.
  const zeroStep = spawnSync("python3", ["-I", SCRIPT, "sheet", "v.mp4", "out.jpg", "0", "0"], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(zeroStep.status, 0, "step=0 must fail");
  assert.match(zeroStep.stderr, /step_s must be a positive finite number/);
  const negStep = spawnSync("python3", ["-I", SCRIPT, "sheet", "v.mp4", "out.jpg", "0", "-5"], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(negStep.status, 0, "step<0 must fail");
  const negStart = spawnSync("python3", ["-I", SCRIPT, "sheet", "v.mp4", "out.jpg", "-1", "5"], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(negStart.status, 0, "start<0 must fail");
  const negFrame = spawnSync("python3", ["-I", SCRIPT, "frame", "v.mp4", "out.jpg", "-2"], { encoding: "utf8", timeout: 10_000 });
  assert.notEqual(negFrame.status, 0, "frame t<0 must fail");

  // 4. Verify mocked fetch (--video and captions-only), sheet, and frame argv construction without running yt-dlp/ffmpeg.
  const probe = runPy(`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("wv", sys.argv[1])
wv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wv)
calls = []
wv.run = lambda argv: calls.append(argv)
wv.main(["watch-video.py", "fetch", "https://example.com/v", sys.argv[2]])
wv.main(["watch-video.py", "fetch", "https://example.com/v", sys.argv[2], "--video"])
wv.main(["watch-video.py", "sheet", "in.mp4", "sheet.jpg", "10", "5"])
wv.main(["watch-video.py", "frame", "in.mp4", "frame.jpg", "42.5"])
print(json.dumps(calls))
`, [dir]);
  assert.equal(probe.status, 0, probe.stderr);
  const calls = JSON.parse(probe.stdout);
  assert.equal(calls.length, 5);
  assert.equal(calls[0][0], "yt-dlp");
  assert.ok(calls[0].includes("--skip-download"));
  assert.equal(calls[2][0], "yt-dlp");
  assert.ok(calls[2].includes("--merge-output-format"));
  assert.equal(calls[3][0], "ffmpeg");
  assert.ok(calls[3].includes("40.0"), "sheet -t equals step * 8");
  assert.equal(calls[4][0], "ffmpeg");
  assert.ok(calls[4].includes("42.5"));
});
