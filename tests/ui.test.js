const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const dir = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["vision.js", "app.js"].map((f) => fs.readFileSync(path.join(dir, f), "utf8"));

const opened = [];
test.after(() => { for (const w of opened) { w.__fireflyWall.destroy(); w.close(); } });

function open(opts = {}) {
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => null; // no canvas engine in tests: logic only
  w.matchMedia = () => ({ matches: Boolean(opts.reduced) });
  if (opts.camera) {
    w.navigator.mediaDevices = { getUserMedia: opts.camera };
    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  }
  for (const s of scripts) w.eval(s);
  opened.push(w);
  const d = w.document;
  const $ = (id) => d.getElementById(id);
  const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  return { w, d, $, click, app: w.__fireflyWall };
}

function camFrame(w, h, square) {
  const g = new Uint8Array(w * h).fill(40);
  if (square) {
    const [x0, y0, s] = square;
    for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) g[y * w + x] = 220;
  }
  return g;
}

test("starts with 160 fireflies and the pointer hint", () => {
  const p = open();
  assert.equal(p.app.state.swarm.flies.length, 160);
  assert.match(p.$("status").textContent, /pointer or finger/);
  assert.equal(p.$("reduced").checked, false);
});

test("respects the device's reduced-motion setting", () => {
  const p = open({ reduced: true });
  assert.equal(p.$("reduced").checked, true);
  assert.equal(p.app.state.reduced, true);
});

test("the pointer pulls fireflies in, and they let go 1.5 s after it stops", () => {
  const p = open();
  const target = { x: 800, y: 100 };
  const dist = () => p.app.state.swarm.flies.reduce((a, f) => a + Math.hypot(f.x - target.x, f.y - target.y), 0) / 160;
  const start = dist();
  for (let i = 0; i < 360; i++) { p.app.pointerAt(800, 100); p.app.stepOnce(1 / 60); } // six seconds of a hand held there
  assert.ok(dist() < start * 0.4, `${start.toFixed(0)} -> ${dist().toFixed(0)}`);
  const t0 = p.app.state.pointer.at;
  assert.equal(p.app.currentTargets(t0 + 1400).length, 1, "still held just before the timeout");
  assert.equal(p.app.currentTargets(t0 + 1600).length, 0, "let go after 1.5 s");
});

test("a camera frame with a moving guest becomes a target on the mirrored side", () => {
  const p = open();
  const W = 160, H = 120;
  p.app.feedFrame(camFrame(W, H), W, H);                     // learns the room
  const out = p.app.feedFrame(camFrame(W, H, [20, 40, 20]), W, H); // guest on the camera's left
  assert.equal(out.blobs.length, 1);
  assert.equal(out.targets.length, 1);
  assert.ok(out.targets[0].x > 960 * 0.7, "mirrored: shows up on the wall's right, like a mirror");
});

test("sensitivity slider changes the detection threshold", () => {
  const p = open();
  assert.equal(p.app.state.detector.options.threshold, 28, "default slider matches the default threshold");
  p.$("sensitivity").value = "60";
  p.$("sensitivity").dispatchEvent(new p.w.Event("input"));
  assert.equal(p.app.state.detector.options.threshold, 8);
});

test("firefly count is kept between 10 and 600", () => {
  const p = open();
  p.$("count").value = "5000";
  p.$("count").dispatchEvent(new p.w.Event("change"));
  assert.equal(p.app.state.swarm.flies.length, 600);
  assert.equal(p.$("count").value, "600");
  p.$("count").value = "abc";
  p.$("count").dispatchEvent(new p.w.Event("change"));
  assert.equal(p.app.state.swarm.flies.length, 160);
});

test("camera on and off: buttons swap, tracks are stopped, privacy kept", async () => {
  let stopped = 0;
  const stream = { getTracks: () => [{ stop: () => stopped++ }] };
  let asked = null;
  const p = open({ camera: async (c) => { asked = c; return stream; } });
  assert.equal(await p.app.startCamera(), true);
  assert.equal(asked.audio, false, "never asks for the microphone");
  assert.equal(p.$("camera").disabled, true);
  assert.equal(p.$("stopCamera").disabled, false);
  assert.match(p.$("status").textContent, /Camera on/);
  p.click(p.$("stopCamera"));
  assert.equal(stopped, 1);
  assert.equal(p.app.state.camera, null);
  assert.equal(p.$("camera").disabled, false);
});

test("a refused camera keeps the wall working with the pointer", async () => {
  const p = open({ camera: async () => { const e = new Error("no"); e.name = "NotAllowedError"; throw e; } });
  assert.equal(await p.app.startCamera(), false);
  assert.match(p.$("status").textContent, /didn't start \(NotAllowedError\)\. Pointer and touch still work/);
});

test("with no camera support the page says so", async () => {
  const p = open();
  assert.equal(await p.app.startCamera(), false);
  assert.match(p.$("status").textContent, /can't use a camera/);
});

test("Show what the wall detects toggles the small motion view", () => {
  const p = open();
  assert.equal(p.$("mask").hidden, true);
  p.$("showMask").checked = true;
  p.$("showMask").dispatchEvent(new p.w.Event("change"));
  assert.equal(p.$("mask").hidden, false);
});
