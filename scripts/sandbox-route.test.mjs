// The sandbox route hook (plugins/cookbook/hooks/sandbox-route*.mjs, recipes/sandboxes.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decide, find, instead, isOwnRepo, kind, marked, place, read, semgrepPin, sh, spineInstead } from "../plugins/cookbook/hooks/sandbox-route-lib.mjs";

const HOOK = fileURLToPath(new URL("../plugins/cookbook/hooks/sandbox-route.mjs", import.meta.url));
const read_ = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const kinds = (text, opts = {}) => find(text, { cwd: "/w", windows: false, ...opts }).runs.map((r) => r.kind);

test("the test runners and scans it stops, in command position", () => {
  assert.deepEqual(kinds("npm test"), ["npm"]);
  assert.deepEqual(kinds("npm run test:unit"), ["npm"]);
  assert.deepEqual(kinds("npm t -- --grep x"), ["npm"]);
  assert.deepEqual(kinds("pnpm test"), ["npm"]);
  assert.deepEqual(kinds("node --test"), ["node"]);
  assert.deepEqual(kinds("node --test-reporter=spec --test scripts/a.test.mjs"), ["node"]);
  assert.deepEqual(kinds('"C:/Program Files/nodejs/node.exe" --test'), ["node"]);
  assert.deepEqual(kinds("pytest -q tests/"), ["pytest"]);
  assert.deepEqual(kinds("python3 -m pytest"), ["pytest"]);
  assert.deepEqual(kinds("uv run --with pytest pytest"), ["pytest"]);
  assert.deepEqual(kinds("semgrep scan --config p/default ."), ["semgrep"]);
  assert.deepEqual(kinds("semgrep --config auto"), ["semgrep"]);
  assert.deepEqual(kinds("semgrep ci --dry-run"), ["semgrep-ci"]);
  assert.deepEqual(kinds("timeout 600 npm test 2>&1 | tail -20"), ["npm"]);
  assert.deepEqual(kinds("CI=1 npm test"), ["npm"]);
  assert.deepEqual(kinds("git status && npm test; echo done"), ["npm"]);
  assert.deepEqual(kinds("bash -c 'npm ci && npm test'"), ["npm"]);
  assert.deepEqual(kinds('pwsh -Command "npm test"'), ["npm"]);
  assert.deepEqual(kinds("node C:/x/with-key.mjs semgrep SEMGREP_APP_TOKEN semgrep scan ."), ["semgrep"]);
});

test("what it leaves alone: other commands, quoted words, scripts, here-documents", () => {
  for (const text of [
    'grep -n "npm test" README.md',
    "git commit -m 'run npm test in a sandbox'",
    "npm ci",
    "npm install --save-dev x",
    "npm run build",
    "node scripts/check.mjs --test",
    "node -e \"console.log('--test')\"",
    "semgrep --version",
    "echo pytest",
    "cat > notes.md <<'EOF'\nnpm test\npytest\nEOF\ngit status",
    "node plugins/cookbook/skills/cookbook/scripts/boat-run.mjs --timeout 1200 --push . -- npm test",
    "node sandbox-run.mjs --timeout 600 --push . -- bash -c 'npm ci && npm test'",
  ]) assert.deepEqual(kinds(text), [], text);
  assert.deepEqual(kinds("$x = @'\nnpm test\n'@\nWrite-Output $x", { shell: "powershell" }), []);
});

test("PowerShell: backslashes are literal, the backtick escapes", () => {
  const r = find("Set-Location C:\\Users\\me\\repo; npm test", { shell: "powershell", cwd: "C:/", windows: true }).runs;
  assert.deepEqual(r.map((x) => [x.kind, x.dir]), [["npm", "C:/Users/me/repo"]]);
  assert.deepEqual(read("echo `\"npm test`\"", "powershell").commands.map((c) => c.words), [["echo", '"npm', 'test"']]);
});

test("the folder: cd before it, npm --prefix, Git Bash drive paths and ~", () => {
  const dir = (text, opts) => find(text, { cwd: "C:/start", home: "C:/Users/me", windows: true, ...opts }).runs.map((r) => r.dir);
  assert.deepEqual(dir("cd /c/Users/me/repo && npm test"), ["C:/Users/me/repo"]);
  assert.deepEqual(dir("cd ~/repo && npm test"), ["C:/Users/me/repo"]);
  assert.deepEqual(dir("npm --prefix sub test"), ["C:/start/sub"]);
  assert.deepEqual(dir("npm --prefix=sub test"), ["C:/start/sub"]);
  assert.deepEqual(dir("pnpm --dir=apps/web test"), ["C:/start/apps/web"]);
  assert.deepEqual(dir("yarn --cwd=pkg test"), ["C:/start/pkg"]);
  assert.deepEqual(dir("npm test"), ["C:/start"]);
  assert.equal(place("/a", "../b", { windows: false }), "/b");
});

test("monorepo value-taking flags and wrapper options still route test commands", () => {
  for (const text of [
    "npm -w web test",
    "npm --workspace pkg test",
    "pnpm --filter app test",
    "npm --loglevel verbose test",
    "timeout -k 10 600 npm test",
    "timeout -s TERM 600 npm test",
    "env -u FOO npm test",
    "nice -n 10 npm test",
  ]) assert.deepEqual(kinds(text), ["npm"], text);
});

test("kind reads only the command word", () => {
  assert.equal(kind(["echo", "npm", "test"]), null);
  assert.deepEqual(kind(["CI=1", "timeout", "60", "npm", "--prefix", "sub", "test"]), { kind: "npm", dir: "sub", env: ["CI=1"], envTyped: ["CI=1"], words: ["npm", "test"], typed: ["npm", "test"] });
});

test("the marker keeps a run local only with a reason", () => {
  assert.equal(marked(read("npm test # local-run: needs DPAPI on Windows").comments), true);
  assert.equal(marked(read("npm test # local-run:").comments), false);
  assert.equal(marked(read("npm test # local-run: x").comments), false);
  assert.equal(marked(read('echo "# local-run: in a string is not a comment"; npm test').comments), false);
});

const REPO = { listed: true, key: "github.com/o/r", top: "C:/w/r", prefix: "", deps: false, lock: true, requirements: false, semgrep: null };
const deps = (repo = REPO) => ({ cwd: (i) => i.cwd, home: "C:/Users/me", windows: true, script: "C:/p/sandbox-run.mjs", repo: () => repo });
const ask = (command, tool = "Bash") => ({ tool_name: tool, cwd: "C:/w/r", tool_input: { command } });

test("the command it names instead, rebuilt from the parsed words", () => {
  const as = (text, repo = REPO, shell = "bash") => {
    const [run] = find(text, { shell: shell === "powershell" ? "powershell" : "bash", cwd: "C:/w/r", windows: true }).runs;
    return instead(run, repo, { script: "s", shell });
  };
  assert.equal(as("npm test"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test'`);
  assert.equal(as("npm test", { ...REPO, deps: true, prefix: "sub/" }),
    `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'cd sub && npm ci --ignore-scripts && npm test'`);
  // The folder option is not passed on: the folder is the run's own (review of #108).
  assert.equal(as("npm --prefix sub test", { ...REPO, prefix: "sub/" }), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'cd sub && npm test'`);
  assert.equal(as("pytest -q", { ...REPO, requirements: true }),
    `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'uv run --with pytest --with-requirements requirements.txt pytest -q'`);
  // Variables stay in front; a timeout wrapper is dropped (sandbox-run has its own).
  assert.equal(as("PYTHONPATH=. pytest -q"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'PYTHONPATH=. uv run --with pytest pytest -q'`);
  assert.equal(as("SEMGREP_SEND_METRICS=off semgrep scan --config p/default", { ...REPO, semgrep: "1.140.0" }),
    `node "s" --type default --timeout 1800 --push "C:/w/r" -- bash -c 'SEMGREP_SEND_METRICS=off uvx semgrep@1.140.0 scan --config p/default'`);
  assert.equal(as("timeout 600 semgrep scan ."), `node "s" --type default --timeout 1800 --push "C:/w/r" -- bash -c 'uvx semgrep scan .'`);
  assert.equal(as("python -m pytest"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'uv run --with pytest python3 -m pytest'`);
  // Quoted words keep their quotes; PowerShell gets its own outer quoting.
  assert.equal(as(`semgrep scan --config "p/a b"`), `node "s" --type default --timeout 1800 --push "C:/w/r" -- bash -c 'uvx semgrep scan --config "p/a b"'`);
  assert.equal(as("npm test -- 'it''s'", REPO, "powershell"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test -- "it''s"'`);
  assert.equal(sh("$x"), "'$x'");
  // Second review of #108: redirections are dropped; globs, $VAR and ~ keep their meaning.
  assert.equal(as("npm test 2>&1 | tail -20"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test'`);
  assert.equal(as("pytest tests/ > out.txt"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'uv run --with pytest pytest tests/'`);
  assert.equal(as("pytest tests/test_*.py ~/x"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'uv run --with pytest pytest tests/test_*.py ~/x'`);
  assert.equal(as(`npm test -- --grep "$PAT"`), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test -- --grep "$PAT"'`);
  assert.equal(as(`FOO="a b" npm test`), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'FOO="a b" npm test'`);
  assert.equal(as("npm test -- $env:FOO", REPO, "powershell"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test -- ''$env:FOO'''`);
  assert.deepEqual(kinds("cat <<\\EOF\nnpm test\nEOF"), []);
  // Third review: a quoted argument that looks like a redirection stays; PowerShell's *> goes.
  assert.equal(as(`npm test -- --grep "<x>" 2>&1`), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test -- --grep "<x>"'`);
  assert.equal(as("npm test *> out.txt", REPO, "powershell"), `node "s" --type default --timeout 1200 --push "C:/w/r" -- bash -c 'npm test'`);
});

test("fourth review of #108: the Semgrep pin is read from the hash-locked requirements file", () => {
  const sampleRequirements = "certifi==2026.2.25 \\\n    --hash=sha256:aaa\nsemgrep==1.182.0 \\\n    --hash=sha256:bbb\n";
  assert.equal(semgrepPin(sampleRequirements), "1.182.0");
  assert.equal(semgrepPin("semgrep==1.182.0 \\\n    --hash=sha256:abc"), "1.182.0");
  assert.equal(semgrepPin("semgrep==1.90.0\n"), "1.90.0");
  assert.equal(semgrepPin("semgrep-extra==1.0\n"), null);
  assert.equal(semgrepPin(null), null);
});

test("third review of #108: what the reader does not model is let through; pytest only as the program", () => {
  // Command substitutions, here-documents, block comments and here-strings: unread, allowed.
  assert.deepEqual(kinds(`git commit -m "$(echo "Fix flake; pytest now green")"`), []);
  assert.deepEqual(kinds(`gh pr comment 108 --body "$(printf '%s\\n' "Ran it; npm test passed")"`), []);
  assert.deepEqual(kinds("x=`npm test`"), []);
  assert.deepEqual(kinds("<#\nnpm test\n#>\nGet-Date", { shell: "powershell" }), []);
  assert.deepEqual(kinds("Write-Output $(npm test)", { shell: "powershell" }), []);
  // Installs that name pytest are not test runs.
  for (const text of ["uv pip install pytest", "uv add --dev pytest", "poetry add --group dev pytest", "pipenv install pytest", "uv run --with pytest python script.py", "uvx --from pytest ruff"]) {
    assert.deepEqual(kinds(text), [], text);
  }
  assert.deepEqual(kinds("uv run --with pytest pytest -q"), ["pytest"]);
  assert.deepEqual(kinds("uvx pytest"), ["pytest"]);
  assert.deepEqual(kinds("poetry run pytest"), ["pytest"]);
  // bash keywords before a runner.
  assert.deepEqual(kinds("for f in a b; do npm test; done"), ["npm"]);
  assert.deepEqual(kinds("if true; then npm test; fi"), ["npm"]);
});

test("review of #108: an odd quote in a commit message's here-document, and a quoted Windows folder", () => {
  const msg = "git commit -m \"$(cat <<'EOF'\nHook: a 6\" timeout\nnpm test now runs in a sandbox\nEOF\n)\"";
  assert.deepEqual(kinds(msg), []);
  assert.equal(decide({ input: ask(msg), deps: deps() }), null);
  const r = find(String.raw`cd "C:\r\sub" && npm test`, { cwd: "C:/", windows: true }).runs;
  assert.deepEqual(r.map((x) => x.dir), ["C:/r/sub"]);
});

test("decide: a listed or TOKYO-BEANS/* repository is denied with the Spine route; others run", () => {
  const out = decide({ input: ask("npm test"), deps: deps() });
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /github\.com\/o\/r routes tests and scans/);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /Depot sandboxes were retired on 17 December 2026/);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /# local-run: <why>/);
  // The escape is a closed list of three cases, and names nothing of Windows.
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /only when it needs this PC itself: its key store, its display, or an app installed on it/);
  assert.doesNotMatch(out.hookSpecificOutput.permissionDecisionReason, /DPAPI|PowerShell|Windows/);
  assert.equal(decide({ input: ask("npm test"), deps: deps({ ...REPO, listed: false }) }), null);
  assert.equal(decide({ input: ask("npm test"), deps: deps(null) }), null);
  assert.equal(decide({ input: ask("npm test # local-run: the DPAPI tests need Windows"), deps: deps() }), null);
  assert.equal(decide({ input: ask("git status"), deps: deps() }), null);
  assert.equal(decide({ input: { tool_name: "Read", tool_input: { file_path: "npm test" } }, deps: deps() }), null);
  assert.equal(decide({ input: ask("npm test", "PowerShell"), deps: deps() }).hookSpecificOutput.permissionDecision, "deny");
  assert.match(decide({ input: ask("semgrep ci"), deps: deps() }).hookSpecificOutput.permissionDecisionReason, /Semgrep was retired on 17 December 2026.*Spine Atlas Guard & Dep Watch/);
  assert.match(decide({ input: ask("semgrep scan --config p/default ."), deps: deps() }).hookSpecificOutput.permissionDecisionReason, /Semgrep was retired on 17 December 2026/);

  // TOKYO-BEANS/* own repos route tests strictly to zero-flag $0 Spine local rootless sandbox (zero Depot fallback).
  const ownRepo = { ...REPO, listed: false, key: "github.com/tokyo-beans/claude-cookbook", top: "/home/agent/work/claude-cookbook" };
  assert.equal(isOwnRepo(ownRepo.key), true);
  assert.equal(isOwnRepo(REPO.key), false);
  assert.equal(spineInstead(ownRepo, { spineScript: "/s/spine-sandbox.mjs" }), 'node "/s/spine-sandbox.mjs" --push "/home/agent/work/claude-cookbook"');
  const ownOut = decide({
    input: ask("npm test"),
    deps: { ...deps(ownRepo), spineScript: "/s/spine-sandbox.mjs" },
  });
  assert.equal(ownOut.hookSpecificOutput.permissionDecision, "deny");
  assert.match(ownOut.hookSpecificOutput.permissionDecisionReason, /Spine's \$0 local rootless sandbox/);
  assert.match(ownOut.hookSpecificOutput.permissionDecisionReason, /node "\/s\/spine-sandbox\.mjs" --push "\/home\/agent\/work\/claude-cookbook"/);
  assert.doesNotMatch(ownOut.hookSpecificOutput.permissionDecisionReason, /Warm backup|Depot/);
});

test("decide: while memory is short, a run waits in any folder, past # local-run", () => {
  const short = ["memory available 9% (1.3 GB), under 25%"];
  const withLoad = (repo, load) => ({ ...deps(repo), load: () => load });
  for (const [command, repo] of [["npm test", null], ["npm test", { ...REPO, listed: false }], ["npm test # local-run: needs the key store here", REPO], ["node /h/with-key.mjs semgrep SEMGREP_APP_TOKEN semgrep ci --supply-chain", null]]) {
    const out = decide({ input: ask(command), deps: withLoad(repo, short) });
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny", command);
    const why = out.hookSpecificOutput.permissionDecisionReason;
    assert.match(why, /^Not run now: this laptop is short of memory \(memory available 9% \(1\.3 GB\), under 25%\)/);
    assert.match(why, /spine-sandbox\.mjs --push <dir>/);
    assert.match(why, /Semgrep and Depot sandboxes were retired/);
  }
  // Enough memory: the route as before. No reading: the same.
  assert.equal(decide({ input: ask("npm test"), deps: withLoad(null, []) }), null);
  assert.equal(decide({ input: ask("npm test"), deps: deps(null) }), null);
  // A command that runs nothing heavy is never held.
  assert.equal(decide({ input: ask("git status"), deps: withLoad(REPO, short) }), null);
});

// The hook as a process, on a repository made here and on the real upload list: a folder
// that is no repository, and one whose origin is not listed, both run.
test("the hook process lets unlisted folders run unless memory is short, and never fails the call", () => {
  const tmp = mkdtempSync(join(tmpdir(), "sandbox-route-"));
  try {
    // A stand-in /proc with plenty of memory, then one that is short.
    const proc = (avail) => {
      const dir = join(tmp, `proc-${avail}`);
      mkdirSync(join(dir, "pressure"), { recursive: true });
      writeFileSync(join(dir, "meminfo"), `MemTotal: 16000000 kB\nMemAvailable: ${avail} kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n`);
      return dir;
    };
    const calm = proc(8000000);
    const hook = (input, dir = calm) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, COOKBOOK_LAPTOP_PROC: dir } });
    let r = hook({ tool_name: "Bash", cwd: tmp, tool_input: { command: "npm test" } }, proc(1000000));
    assert.equal(r.status, 0);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /short of memory \(memory available 6\.3%/);
    r = hook({ tool_name: "Bash", cwd: tmp, tool_input: { command: "npm test" } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    spawnSync("git", ["init", "-q", tmp]);
    spawnSync("git", ["-C", tmp, "remote", "add", "origin", "https://example.invalid/nobody/not-listed.git"]);
    writeFileSync(join(tmp, "package.json"), "{}");
    r = hook({ tool_name: "Bash", cwd: tmp, tool_input: { command: "npm test" } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    r = spawnSync(process.execPath, [HOOK], { input: "not json", encoding: "utf8", env: { ...process.env, COOKBOOK_LAPTOP_PROC: calm } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("wrapper edge cases: time -p, nice -n5, env -S, and env -C effective directory", () => {
  assert.equal(kind(["time", "-p", "npm", "test"])?.kind, "npm");
  assert.equal(kind(["command", "-p", "npm", "test"])?.kind, "npm");
  assert.equal(kind(["exec", "-a", "runner", "npm", "test"])?.kind, "npm");
  assert.equal(kind(["nice", "-n5", "npm", "test"])?.kind, "npm");
  assert.equal(kind(["nice", "--", "npm", "test"])?.kind, "npm");
  assert.equal(kind(["env", "-S", "npm test"])?.kind, "npm");
  assert.equal(kind(["env", "--split-string=FOO=1 npm test"])?.kind, "npm");
  assert.deepEqual(kind(["env", "--split-string=FOO=1 npm test"])?.env, ["FOO=1"]);

  // env -C / --chdir must update the effective run directory so listed repos cannot be bypassed.
  const runs = find('env -C /listed npm test', { cwd: "/unlisted", windows: false }).runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].dir, "/listed");
  const runsEq = find('env --chdir=/listed/sub npm --prefix pkg test', { cwd: "/unlisted", windows: false }).runs;
  assert.equal(runsEq.length, 1);
  assert.equal(runsEq[0].dir, "/listed/sub/pkg");
  const runsShell = find('env -C /listed bash -c "npm test"', { cwd: "/unlisted", windows: false }).runs;
  assert.equal(runsShell.length, 1);
  assert.equal(runsShell[0].dir, "/listed");

  // Full decide() check: cwd is unlisted, env -C targets listed repo -> denied & routed to sandbox.
  const listedRepo = { top: "/listed", prefix: "", repo: "github.com/o/r", listed: true, deps: true, lock: true, requirements: false, semgrep: null };
  const decision = decide({
    input: { tool_name: "Bash", cwd: "/unlisted", tool_input: { command: "env -C /listed npm test" } },
    deps: {
      repo: (d) => (d === "/listed" ? listedRepo : null),
      cwd: () => "/unlisted",
      script: "sandbox-run.mjs",
      home: "/home/user",
      windows: false,
      load: () => [],
    },
  });
  assert.ok(decision?.hookSpecificOutput?.permissionDecision === "deny", "env -C into listed repo must be routed");

  // Targeted single-file node --test and pytest runs route to 2-vCPU `small` (--timeout 600) for 50% cost cut;
  // multi-file/dir/xdist runs stay on `default` (--timeout 1200).
  const asCmd = (cmd) => {
    const [r] = find(cmd, { cwd: "/listed", windows: false }).runs;
    return instead(r, listedRepo, { script: "s" });
  };
  assert.match(asCmd("node --test scripts/foo.test.mjs"), /--type small --timeout 600/);
  assert.match(asCmd("pytest -q tests/test_foo.py"), /--type small --timeout 600/);
  assert.match(asCmd("pytest tests/test_foo.py::test_bar"), /--type small --timeout 600/);
  assert.match(asCmd("pytest -n auto tests/test_foo.py"), /--type default --timeout 1200/);
  assert.match(asCmd("pytest -n=4 tests/test_foo.py"), /--type default --timeout 1200/);
  assert.match(asCmd("node --test --test-name-pattern foo.mjs"), /--type default --timeout 1200/);
  assert.match(asCmd("node --test"), /--type default --timeout 1200/);
});
