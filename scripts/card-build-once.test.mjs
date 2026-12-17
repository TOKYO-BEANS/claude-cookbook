// The steering card is built only when it will be shown (duplicate-work audit #6, 17 December
// 2026): a card already shown to the same session, of the same model and the same guidance
// files, inside REFRESH_MS, is neither read nor rendered; a shown card is the same text as before.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, utimesSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REFRESH_MS, identify, loadGuidance, render, select, sessionCard } from "../plugins/cookbook/skills/cookbook/scripts/guidance-lib.mjs";

const ROOT = fileURLToPath(new URL("../plugins/cookbook", import.meta.url));
const NOW = Date.parse("2026-12-17T20:00:00Z");
const MIN = 60_000;
const input = { model: "gpt-6.3-astra", reasoning_effort: "high" };
const base = { provider: "codex", input, threadId: "", home: "/nonexistent", sub: false };

// A copy of the plugin's guidance folder, so a test can change a file.
function copyRoot() {
  const root = mkdtempSync(join(tmpdir(), "card-once-"));
  cpSync(join(ROOT, "skills", "cookbook", "guidance"), join(root, "skills", "cookbook", "guidance"), { recursive: true });
  return root;
}
function counted() {
  const c = { n: 0, load: (root) => (c.n++, loadGuidance(root)) };
  return c;
}

test("a shown card is the same text the old build gave", async () => {
  const c = counted();
  const got = await sessionCard({ ...base, state: {}, root: ROOT, now: NOW, load: c.load });
  const { laws, profiles } = loadGuidance(ROOT);
  const who = identify({ provider: "codex", input, selection: null, sub: false });
  const today = render(select(profiles, who), laws, { finder: `node "${join(ROOT, "skills", "cookbook", "scripts", "guidance.mjs")}"` });
  assert.equal(got.text, today);
  assert.equal(c.n, 1);
});

test("a suppressed card does no build: prompts inside REFRESH_MS read no guidance file", async () => {
  const c = counted();
  let state = (await sessionCard({ ...base, state: {}, root: ROOT, now: NOW, load: c.load })).state;
  for (let i = 1; i <= 50; i++) {
    const r = await sessionCard({ ...base, state, root: ROOT, now: NOW + i * MIN, load: c.load });
    assert.equal(r, null);
  }
  assert.equal(c.n, 1, "one build for 51 prompts");
  // After REFRESH_MS the card is built and shown again, as before.
  const again = await sessionCard({ ...base, state, root: ROOT, now: NOW + REFRESH_MS, load: c.load });
  assert.ok(again?.text);
  assert.equal(c.n, 2);
  state = again.state;
});

test("a model or effort change (a failover) still builds and shows the card", async () => {
  const c = counted();
  const first = await sessionCard({ ...base, state: {}, root: ROOT, now: NOW, load: c.load });
  const switched = await sessionCard({ ...base, input: { ...input, reasoning_effort: "xhigh" }, state: first.state, root: ROOT, now: NOW + MIN, load: c.load });
  assert.equal(c.n, 2);
  assert.ok(switched?.text, "the card is shown again after an effort change");
  assert.notEqual(switched.state.guidance.mark, first.state.guidance.mark);
  const other = await sessionCard({ ...base, provider: "claude", input: { model: "claude-opus-5-5" }, state: first.state, root: ROOT, now: NOW + 2 * MIN, load: c.load });
  assert.equal(c.n, 3);
  assert.ok(other?.text);
});

test("a changed guidance file is read again; a touched but unchanged one keeps the card quiet and is not read twice", async () => {
  const root = copyRoot();
  try {
    const c = counted();
    const first = await sessionCard({ ...base, state: {}, root, now: NOW, load: c.load });
    const laws = join(root, "skills", "cookbook", "guidance", "laws.json");
    const later = new Date(NOW + 3 * MIN);
    utimesSync(laws, later, later); // same words, newer time
    const touched = await sessionCard({ ...base, state: first.state, root, now: NOW + 4 * MIN, load: c.load });
    assert.equal(c.n, 2);
    assert.equal(touched.text, "", "same card: nothing to add");
    assert.equal(await sessionCard({ ...base, state: touched.state, root, now: NOW + 5 * MIN, load: c.load }), null);
    assert.equal(c.n, 2, "the new mark is kept: no third build");
    const profile = join(root, "skills", "cookbook", "guidance", "profiles", "gpt-astra-high-xhigh.json");
    const p = JSON.parse(readFileSync(profile, "utf8"));
    p.label = `${p.label} (edited)`;
    writeFileSync(profile, JSON.stringify(p));
    const changed = await sessionCard({ ...base, state: touched.state, root, now: NOW + 6 * MIN, load: c.load });
    assert.equal(c.n, 3);
    assert.match(changed.text, /\(edited\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an old card state without the mark builds once and then keeps quiet", async () => {
  const c = counted();
  const first = await sessionCard({ ...base, state: {}, root: ROOT, now: NOW, load: c.load });
  const { mark, ...oldGuidance } = first.state.guidance;
  assert.ok(mark);
  const r = await sessionCard({ ...base, state: { guidance: oldGuidance }, root: ROOT, now: NOW + MIN, load: c.load });
  assert.deepEqual(r, { text: "", state: { guidance: { ...oldGuidance, mark } } });
  assert.equal(await sessionCard({ ...base, state: r.state, root: ROOT, now: NOW + 2 * MIN, load: c.load }), null);
  assert.equal(c.n, 2);
});
