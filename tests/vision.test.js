const test = require("node:test");
const assert = require("node:assert/strict");
const FW = require("../vision.js");

// A synthetic camera: dark room, a bright square "guest" at (x, y), plus optional noise.
function frame(w, h, squares, noise, rand) {
  const g = new Uint8Array(w * h).fill(40);
  for (const [x0, y0, size] of squares) {
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) if (x >= 0 && y >= 0 && x < w && y < h) g[y * w + x] = 200;
  }
  if (noise) for (let i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(255, g[i] + Math.round((rand() - 0.5) * 2 * noise)));
  return g;
}

test("toGray uses luma weights", () => {
  const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  const g = FW.toGray(px, 4, 1);
  assert.deepEqual([...g], [76, 149, 28, 255]);
});

test("downsample averages blocks and drops a ragged edge", () => {
  const g = new Uint8Array([0, 100, 50, 50, 9,
                            100, 0, 50, 50, 9]);
  const d = FW.downsample(g, 5, 2, 2);
  assert.equal(d.w, 2); assert.equal(d.h, 1);
  assert.deepEqual([...d.data], [50, 50]);
});

test("findBlobs finds separate shapes with the right size, centre and box", () => {
  const w = 10, h = 6;
  const m = new Uint8Array(w * h);
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2], [8, 4], [8, 5], [9, 5]]) m[y * w + x] = 1;
  m[0 * w + 5] = 1; m[1 * w + 6] = 1; // diagonal neighbours are NOT joined (4-connectivity)
  const blobs = FW.findBlobs(m, w, h, 1);
  assert.equal(blobs.length, 4);
  assert.deepEqual(blobs[0], { x: 1.5, y: 1.5, area: 4, box: [1, 1, 2, 2] });
  assert.equal(blobs[1].area, 3);
  assert.deepEqual(FW.findBlobs(m, w, h, 3).map((b) => b.area), [4, 3], "minArea drops specks");
});

test("findBlobs handles a full-frame blob without blowing the stack", () => {
  const w = 400, h = 300;
  const blobs = FW.findBlobs(new Uint8Array(w * h).fill(1), w, h, 1);
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0].area, w * h);
});

test("detector: first frame learns the room, a moving guest is found and tracked", () => {
  const w = 80, h = 60;
  const det = FW.createDetector({ threshold: 28, minArea: 6 });
  assert.deepEqual(det.update(frame(w, h, []), w, h).blobs, []);
  const xs = [];
  for (let step = 0; step < 10; step++) {
    const x = 10 + step * 5;
    const { blobs } = det.update(frame(w, h, [[x, 20, 8]]), w, h);
    assert.ok(blobs.length >= 1, `found the guest at step ${step}`);
    xs.push(blobs[0].x);
    assert.ok(Math.abs(blobs[0].y - 23.5) < 1);
  }
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], "centre moves right with the guest");
});

test("detector ignores sensor noise below the threshold", () => {
  const w = 80, h = 60;
  const rand = FW.mulberry32(3);
  const det = FW.createDetector({ threshold: 28, minArea: 6 });
  det.update(frame(w, h, [], 10, rand), w, h);
  for (let i = 0; i < 20; i++) assert.deepEqual(det.update(frame(w, h, [], 10, rand), w, h).blobs, []);
});

test("detector finds a moving guest through noise", () => {
  const w = 80, h = 60;
  const rand = FW.mulberry32(5);
  const det = FW.createDetector({ threshold: 28, minArea: 6 });
  det.update(frame(w, h, [], 10, rand), w, h);
  const { blobs } = det.update(frame(w, h, [[40, 30, 10]], 10, rand), w, h);
  assert.equal(blobs.length, 1);
  assert.ok(Math.abs(blobs[0].x - 44.5) < 0.6 && Math.abs(blobs[0].y - 34.5) < 0.6);
});

test("detector finds two guests at once, biggest first", () => {
  const w = 80, h = 60;
  const det = FW.createDetector();
  det.update(frame(w, h, []), w, h);
  const { blobs } = det.update(frame(w, h, [[5, 5, 6], [50, 30, 12]]), w, h);
  assert.equal(blobs.length, 2);
  assert.equal(blobs[0].area, 144);
  assert.equal(blobs[1].area, 36);
});

test("a guest who stands still fades into the background", () => {
  const w = 80, h = 60;
  const det = FW.createDetector({ learn: 0.05 });
  det.update(frame(w, h, []), w, h);
  let found = 0, last = null;
  for (let i = 0; i < 120; i++) {
    last = det.update(frame(w, h, [[30, 20, 10]]), w, h).blobs;
    if (last.length) found++;
  }
  assert.ok(found > 10, "seen at first");
  assert.deepEqual(last, [], "forgotten after a few seconds still");
});

test("reset forgets the background", () => {
  const w = 20, h = 20;
  const det = FW.createDetector();
  det.update(frame(w, h, []), w, h);
  det.reset();
  assert.deepEqual(det.update(frame(w, h, [[5, 5, 8]]), w, h).blobs, [], "first frame after reset only learns");
});

test("toSwarm mirrors x like a mirror and scales to the wall", () => {
  const t = FW.toSwarm([{ x: 0, y: 0, area: 1 }, { x: 79, y: 59, area: 1 }], 80, 60, 960, 540, true);
  assert.deepEqual(t.map((p) => [p.x, p.y]), [[960, 0], [0, 540]]);
  const n = FW.toSwarm([{ x: 0, y: 0, area: 1 }], 80, 60, 960, 540, false);
  assert.equal(n[0].x, 0);
});

const meanDist = (s, t) => s.flies.reduce((a, f) => a + Math.hypot(f.x - t.x, f.y - t.y), 0) / s.flies.length;

test("fireflies gather at a guest and spread out again when they leave", () => {
  const s = FW.createSwarm(150, 960, 540, 2);
  const target = { x: 700, y: 200 };
  const start = meanDist(s, target);
  for (let i = 0; i < 240; i++) FW.step(s, [target], 1 / 60);
  const gathered = meanDist(s, target);
  assert.ok(gathered < start * 0.35, `from ${start.toFixed(0)} to ${gathered.toFixed(0)}`);
  for (let i = 0; i < 900; i++) FW.step(s, [], 1 / 60);
  assert.ok(meanDist(s, target) > gathered * 1.5, "they drift away once nobody is there");
});

test("with two guests, each gets its own group", () => {
  const s = FW.createSwarm(200, 960, 540, 9);
  const a = { x: 150, y: 270 }, b = { x: 810, y: 270 };
  for (let i = 0; i < 300; i++) FW.step(s, [a, b], 1 / 60);
  const nearA = s.flies.filter((f) => Math.hypot(f.x - a.x, f.y - a.y) < 120).length;
  const nearB = s.flies.filter((f) => Math.hypot(f.x - b.x, f.y - b.y) < 120).length;
  assert.ok(nearA > 50 && nearB > 50, `${nearA} and ${nearB}`);
});

test("fireflies never leave the wall and never exceed the speed cap", () => {
  const s = FW.createSwarm(100, 300, 200, 4);
  const corner = { x: 0, y: 0 };
  for (let i = 0; i < 600; i++) {
    FW.step(s, i % 200 < 100 ? [corner] : [{ x: 300, y: 200 }], 1 / 30);
    for (const f of s.flies) {
      assert.ok(f.x >= 0 && f.x <= 300 && f.y >= 0 && f.y <= 200);
      assert.ok(Math.hypot(f.vx, f.vy) <= 160 + 1e-9);
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y));
    }
  }
});

test("calm mode caps speed lower and glows steadily", () => {
  const s = FW.createSwarm(50, 960, 540, 4);
  for (let i = 0; i < 300; i++) {
    FW.step(s, [{ x: 960, y: 540 }], 1 / 60, { reducedMotion: true });
    for (const f of s.flies) assert.ok(Math.hypot(f.vx, f.vy) <= 160 * 0.35 + 1e-9);
  }
  for (const f of s.flies) {
    const g = FW.glow(f, true);
    assert.ok(g >= 0.6 && g <= 0.8);
  }
  const lows = s.flies.map((f) => FW.glow(f, false));
  assert.ok(Math.min(...lows) >= 0.25 && Math.max(...lows) <= 1);
});

test("same seed gives the same swarm and the same motion", () => {
  const a = FW.createSwarm(20, 100, 100, 3), b = FW.createSwarm(20, 100, 100, 3);
  for (let i = 0; i < 50; i++) { FW.step(a, [{ x: 50, y: 50 }], 0.02); FW.step(b, [{ x: 50, y: 50 }], 0.02); }
  assert.deepEqual(a.flies, b.flies);
});
