// Firefly Wall core: find where guests are moving in a camera feed, and move a swarm of fireflies toward them.
// Pure functions on plain arrays, so they run in the browser (window.FireflyWall) and in Node tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FireflyWall = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- vision ----------
  // RGBA pixels (as from a canvas) to brightness 0-255, using the usual luma weights.
  function toGray(rgba, w, h) {
    const out = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) {
      out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    }
    return out;
  }

  // Average every block of f x f pixels. Fewer pixels means faster and less noisy.
  function downsample(gray, w, h, f) {
    const W = Math.floor(w / f), H = Math.floor(h / f);
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let dy = 0; dy < f; dy++) {
          const row = (y * f + dy) * w + x * f;
          for (let dx = 0; dx < f; dx++) sum += gray[row + dx];
        }
        out[y * W + x] = Math.round(sum / (f * f));
      }
    }
    return { data: out, w: W, h: H };
  }

  // Motion detector with a slowly learning background.
  // A guest standing still fades into the background after a while; anything that moves stands out.
  function createDetector(options) {
    const o = Object.assign({ threshold: 28, learn: 0.05, minArea: 6 }, options);
    let bg = null;
    return {
      options: o,
      reset() { bg = null; },
      // Returns the motion mask and the blobs (moving areas) for one frame.
      update(gray, w, h) {
        if (!bg || bg.length !== gray.length) {
          bg = Float32Array.from(gray);
          return { mask: new Uint8Array(gray.length), blobs: [] };
        }
        const mask = new Uint8Array(gray.length);
        for (let i = 0; i < gray.length; i++) {
          if (Math.abs(gray[i] - bg[i]) > o.threshold) mask[i] = 1;
          bg[i] += (gray[i] - bg[i]) * o.learn;
        }
        return { mask, blobs: findBlobs(mask, w, h, o.minArea) };
      },
    };
  }

  // Connected groups of motion pixels (4-neighbour), biggest first.
  // Iterative flood fill with an explicit stack, so a big blob can't overflow the call stack.
  function findBlobs(mask, w, h, minArea) {
    const seen = new Uint8Array(mask.length);
    const blobs = [];
    const stack = new Int32Array(mask.length);
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || seen[start]) continue;
      let top = 0, area = 0, sx = 0, sy = 0;
      let minX = w, minY = h, maxX = 0, maxY = 0;
      stack[top++] = start;
      seen[start] = 1;
      while (top) {
        const i = stack[--top];
        const x = i % w, y = (i - x) / w;
        area++; sx += x; sy += y;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        const push = (j) => { if (mask[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; } };
        if (x > 0) push(i - 1);
        if (x < w - 1) push(i + 1);
        if (y > 0) push(i - w);
        if (y < h - 1) push(i + w);
      }
      if (area >= (minArea || 1)) {
        blobs.push({ x: sx / area, y: sy / area, area, box: [minX, minY, maxX, maxY] });
      }
    }
    return blobs.sort((a, b) => b.area - a.area);
  }

  // ---------- fireflies ----------
  function createSwarm(n, w, h, seed) {
    const rand = mulberry32(seed || 1);
    const flies = [];
    for (let i = 0; i < n; i++) {
      flies.push({ x: rand() * w, y: rand() * h, vx: 0, vy: 0, phase: rand() * Math.PI * 2, wander: rand() * Math.PI * 2 });
    }
    return { w, h, flies, rand };
  }

  // Move every firefly one step. targets are points in swarm coordinates (guests' moving areas).
  // Each fly heads for its nearest target, or drifts when there are none. Speed is capped.
  function step(swarm, targets, dt, options) {
    const o = Object.assign({ pull: 220, maxSpeed: 160, drag: 2.2, drift: 40, reducedMotion: false }, options);
    const maxSpeed = o.reducedMotion ? o.maxSpeed * 0.35 : o.maxSpeed;
    const { w, h, rand } = swarm;
    for (const f of swarm.flies) {
      let ax = 0, ay = 0;
      if (targets && targets.length) {
        let best = null, bestD = Infinity;
        for (const t of targets) {
          const d = (t.x - f.x) ** 2 + (t.y - f.y) ** 2;
          if (d < bestD) { bestD = d; best = t; }
        }
        const d = Math.sqrt(bestD) || 1;
        // Stop pulling once close, so they hover around a guest instead of piling on one point.
        const k = d < 12 ? 0 : o.pull / d;
        ax += (best.x - f.x) * k;
        ay += (best.y - f.y) * k;
      }
      f.wander += (rand() - 0.5) * 2 * dt * 3;
      ax += Math.cos(f.wander) * o.drift;
      ay += Math.sin(f.wander) * o.drift;
      f.vx += (ax - f.vx * o.drag) * dt;
      f.vy += (ay - f.vy * o.drag) * dt;
      const sp = Math.hypot(f.vx, f.vy);
      if (sp > maxSpeed) { f.vx *= maxSpeed / sp; f.vy *= maxSpeed / sp; }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      // Soft walls: bounce back in.
      if (f.x < 0) { f.x = -f.x; f.vx = Math.abs(f.vx); }
      if (f.x > w) { f.x = 2 * w - f.x; f.vx = -Math.abs(f.vx); }
      if (f.y < 0) { f.y = -f.y; f.vy = Math.abs(f.vy); }
      if (f.y > h) { f.y = 2 * h - f.y; f.vy = -Math.abs(f.vy); }
      f.x = Math.min(w, Math.max(0, f.x));
      f.y = Math.min(h, Math.max(0, f.y));
      f.phase += dt * (o.reducedMotion ? 1 : 4);
    }
  }

  // Glow from 0.25 to 1. With reduced motion the glow changes slowly instead of flickering.
  function glow(f, reducedMotion) {
    const s = (Math.sin(f.phase) + 1) / 2;
    return reducedMotion ? 0.6 + 0.2 * s : 0.25 + 0.75 * s * s;
  }

  // Blob centres from camera pixels to swarm space. The camera image is mirrored, like a mirror.
  function toSwarm(blobs, camW, camH, w, h, mirror) {
    return blobs.map((b) => ({ x: (mirror ? camW - 1 - b.x : b.x) / Math.max(1, camW - 1) * w, y: b.y / Math.max(1, camH - 1) * h, area: b.area }));
  }

  return { mulberry32, toGray, downsample, createDetector, findBlobs, createSwarm, step, glow, toSwarm };
});
