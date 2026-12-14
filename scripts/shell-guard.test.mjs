// The shell guard (plugins/cookbook/hooks/shell-guard-lib.mjs, recipes/learning-loop.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { guard } from "../plugins/cookbook/hooks/shell-guard-lib.mjs";

const HOOK = fileURLToPath(new URL("../plugins/cookbook/hooks/sandbox-route.mjs", import.meta.url));
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const denied = (command) => guard(bash(command))?.hookSpecificOutput.permissionDecision === "deny";
const reason = (command) => guard(bash(command)).hookSpecificOutput.permissionDecisionReason;

test("a pkill -f that would kill its own shell is stopped, with the bracketed pattern", () => {
  for (const c of [
    'pkill -f "film.py -- roll phone" ; cd /x && python3 a.py',
    "pkill -f 'merge-when-green.sh repo 66'; sleep 1; pgrep -af merge",
    'pgrep -f "gh pr checks 36 --watch" | xargs -r kill 2>/dev/null; sleep 1',
    "for p in $(pgrep -f 'onboard.sh repo'); do kill -TERM $p; done",
    "kill $(pgrep -f astro.mjs)",
    'sudo pkill -9 -f "node --test scripts/a.test.mjs"',
    'pkill --full "x y"',
  ]) assert.ok(denied(c), c);
  assert.match(reason('pkill -f "film.py -- roll"'), /'\[f\]ilm\.py -- roll'/);
});

test("a pkill or pgrep that cannot kill its own shell runs", () => {
  for (const c of [
    'pkill -f "[f]ilm.py -- roll"; echo done',
    "pgrep -af 'merge-when-green' | cut -c1-120",
    "pkill node",
    "ps -eo pid,args | grep x",
    'grep -n "pkill -f x" notes.md',
    "git commit -qm 'note: pkill -f kills its own shell'",
    "python3 - <<'EOF'\nimport os\nos.system('pkill -f film.py')\nEOF",
  ]) assert.ok(!denied(c), c);
});

test("rm -rf is stopped with the next step; other removals run", () => {
  for (const c of [
    "S=/tmp/s; D=$S/t; rm -rf $D; mkdir -p $D",
    "cd x && rm -fr build",
    "timeout 5 rm -Rf out",
    "rm -r -f out",
    "rm --recursive --force out",
    "env A=1 rm -rf x",
  ]) assert.ok(denied(c), c);
  assert.match(reason("rm -rf $D"), /mktemp -d -p "\$S"/);
  assert.match(reason("rm -rf $D"), /~\/\.local\/share\/backups\//);
  for (const c of [
    "rm -f a.txt",
    "rm -r empty",
    "git rm -rf --cached x",
    'echo "never rm -rf"',
    "cat <<'EOF' > notes.md\nrm -rf is denied\nEOF",
  ]) assert.ok(!denied(c), c);
});

test("the next step also rides in additionalContext, which reaches the model when another hook's denial wins", () => {
  for (const c of ["rm -rf $D", "pkill -f 'a b'; echo"]) {
    const out = guard(bash(c)).hookSpecificOutput;
    assert.equal(out.additionalContext, out.permissionDecisionReason, c);
  }
  assert.match(guard(bash("rm -rf $D")).hookSpecificOutput.additionalContext, /mktemp -d -p "\$S"/);
});

test("only Bash is guarded, and nothing else is touched", () => {
  assert.equal(guard({ tool_name: "PowerShell", tool_input: { command: "pkill -f x; echo" } }), null);
  assert.equal(guard({ tool_name: "Bash", tool_input: {} }), null);
  assert.equal(guard(bash("ls -la")), null);
});

test("the hook process denies through the guard and still never fails the call", () => {
  const hook = (input) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8" });
  let r = hook({ ...bash("pkill -f 'a b'; echo"), cwd: "/" });
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
  r = hook({ ...bash("echo hi"), cwd: "/" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("npx and npm exec without --no/--no-install are denied; --no/--no-install and info flags run", () => {
  for (const c of [
    "npx cowsay hi",
    "npx -y tsx script.ts",
    "npx --yes create-app foo",
    "npx --no --yes foo",
    "npm exec -- foo",
    "npm x cowsay hi",
    "npm --prefix sub exec foo",
    "pnpm dlx cowsay hi",
    "yarn dlx cowsay hi",
    "env FOO=1 npx eslint .",
  ]) {
    assert.ok(denied(c), c);
    assert.match(reason(c), /--no-install|\b(?:pnpm|yarn) exec\b/, c);
  }
  for (const c of [
    "npx --no eslint .",
    "npx --no-install tsc --noEmit",
    "npm exec --no -- eslint .",
    "npm exec --no-install -- tsc",
    "npx --version",
    "npx -h",
    "npm run build",
    "npm ci --ignore-scripts",
    'echo "npx cowsay"',
    "cat <<'EOF'\nnpx cowsay\nEOF",
  ]) assert.ok(!denied(c), c);
});

test("absolute paths, wrappers, -- separators, and numeric/symbol pkill patterns are handled accurately", () => {
  for (const c of [
    "/bin/rm -rf build",
    "/usr/bin/pkill -f myworker",
    "command rm -rf dist",
    "time rm -rf out",
    "timeout -s KILL 30 rm -rf out",
    "nice -n 10 rm -rf out",
    "env -u PATH rm -rf out",
    "pkill -f -- -worker",
  ]) assert.ok(denied(c), c);

  // Stop scanning flags at -- so `rm -f -- -r` is not mistaken for `rm -rf`.
  assert.ok(!denied("rm -f -- -r"));

  // Numeric and symbol-only pkill patterns get a bracketed character so the suggestion does not self-kill.
  assert.match(reason("pkill -f 3000"), /'\[3\]000'/);
  assert.match(reason("pkill -f :8080"), /'\[:\]8080'|':\[8\]080'/);
});

test("review edge cases: npx -c/--call, env -S, pkill escapes and mixed alternatives, wrapper flags", () => {
  for (const c of [
    'npx -c "eslint ."',
    'npx --call "eslint ."',
    'npx --call=eslint',
    "env -S 'npx cowsay'",
    'env --split-string="npx cowsay"',
    'env -S "FOO=1 npx cowsay"',
    "time -p rm -rf dist",
    "nice -n5 rm -rf dist",
    "pkill -f '[a]bc|sleep 99'",
    "pkill -f '([a]bc|sleep 99)'",
    "pkill -f '\\bfoo'",
  ]) assert.ok(denied(c), c);

  // Mixed alternatives bracket the unbracketed branch; escaped regex letters are skipped.
  assert.match(reason("pkill -f '[a]bc|sleep 99'"), /'\[a\]bc\|\[s\]leep 99'/);
  assert.match(reason("pkill -f '\\bfoo'"), /'\\b\[f\]oo'/);

  // Fully bracketed alternatives and `--no` on `npx -c` are allowed.
  assert.ok(!denied("pkill -f '[a]bc|[s]leep 99'"));
  assert.ok(!denied('npx --no -c "eslint ."'));
  // `pnpm dlx` / `yarn dlx` denial advises `pnpm exec` / `yarn exec` rather than `--no` or `npm install`.
  assert.match(reason("pnpm dlx cowsay hi"), /pnpm exec/);
  assert.doesNotMatch(reason("pnpm dlx cowsay hi"), /Pass `--no`|npm install/);
  assert.match(reason("yarn dlx cowsay hi"), /yarn exec/);
  assert.doesNotMatch(reason("yarn dlx cowsay hi"), /npm install/);
});
