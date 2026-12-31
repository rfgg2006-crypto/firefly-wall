// Firefly Wall page: camera or pointer in, fireflies out.
(function () {
  "use strict";
  const FW = window.FireflyWall;
  const $ = (id) => document.getElementById(id);
  const sky = $("sky");
  const ctx = sky.getContext && sky.getContext("2d"); // null in test browsers without canvas: logic still runs
  const CAM_W = 160, CAM_H = 120, SHRINK = 2;

  const reducedPref = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : false;
  $("reduced").checked = reducedPref;

  const state = {
    swarm: FW.createSwarm(160, sky.width, sky.height, 7),
    detector: FW.createDetector({ threshold: 28 }),
    targets: [],
    pointer: null,       // {x, y, at}
    camera: null,        // {stream, video, grab, grabCtx}
    last: null,
    raf: null,
    reduced: reducedPref,
  };

  const status = (t) => { $("status").textContent = t; };

  function setCount(n) {
    const count = Math.max(10, Math.min(600, Math.round(Number(n) || 160)));
    $("count").value = String(count);
    state.swarm = FW.createSwarm(count, sky.width, sky.height, 7);
    return count;
  }

  // One camera frame (already gray, CAM_W x CAM_H) -> targets for the swarm.
  function feedFrame(gray, w, h) {
    const small = FW.downsample(gray, w, h, SHRINK);
    const { mask, blobs } = state.detector.update(small.data, small.w, small.h);
    state.targets = FW.toSwarm(blobs.slice(0, 4), small.w, small.h, sky.width, sky.height, true);
    if ($("showMask").checked) drawMask(mask, small.w, small.h);
    return { blobs, targets: state.targets };
  }

  function drawMask(mask, w, h) {
    const c = $("mask");
    const mctx = c.getContext && c.getContext("2d");
    if (!mctx) return;
    const img = mctx.createImageData(w, h);
    for (let i = 0; i < mask.length; i++) {
      const v = mask[i] ? 255 : 0;
      img.data.set([v * 0.5, v, v * 0.8, 255], i * 4);
    }
    mctx.putImageData(img, 0, 0);
  }

  function pointerAt(clientX, clientY) {
    const r = sky.getBoundingClientRect();
    const x = r.width ? (clientX - r.left) / r.width * sky.width : clientX;
    const y = r.height ? (clientY - r.top) / r.height * sky.height : clientY;
    state.pointer = { x, y, at: performance.now() };
  }

  function currentTargets(now) {
    const out = state.targets.slice();
    if (state.pointer && now - state.pointer.at < 1500) out.push(state.pointer);
    return out;
  }

  function draw() {
    if (!ctx) return;
    ctx.fillStyle = "rgba(5, 8, 23, 0.35)"; // leaves short trails behind each firefly
    if (state.reduced) ctx.fillStyle = "#050817";
    ctx.fillRect(0, 0, sky.width, sky.height);
    for (const f of state.swarm.flies) {
      const g = FW.glow(f, state.reduced);
      ctx.beginPath();
      ctx.fillStyle = `rgba(255, 210, 122, ${(g * 0.25).toFixed(3)})`;
      ctx.arc(f.x, f.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = `rgba(255, 240, 200, ${g.toFixed(3)})`;
      ctx.arc(f.x, f.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function stepOnce(dt, now) {
    FW.step(state.swarm, currentTargets(now === undefined ? performance.now() : now), dt, { reducedMotion: state.reduced });
    draw();
  }

  function frame(now) {
    const dt = state.last === null ? 1 / 60 : Math.min(0.05, (now - state.last) / 1000);
    state.last = now;
    if (state.camera && state.camera.video.readyState >= 2) {
      const g = state.camera.grabCtx;
      g.save();
      g.drawImage(state.camera.video, 0, 0, CAM_W, CAM_H);
      g.restore();
      const px = g.getImageData(0, 0, CAM_W, CAM_H).data;
      feedFrame(FW.toGray(px, CAM_W, CAM_H), CAM_W, CAM_H);
    }
    stepOnce(dt, now);
    if (state.raf !== null) state.raf = requestAnimationFrame(frame);
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status("This browser can't use a camera here. Pointer and touch still work.");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      const grab = document.createElement("canvas");
      grab.width = CAM_W; grab.height = CAM_H;
      state.camera = { stream, video, grab, grabCtx: grab.getContext("2d", { willReadFrequently: true }) };
      state.detector.reset();
      $("camera").disabled = true;
      $("stopCamera").disabled = false;
      status("Camera on. Move in front of it and the fireflies follow. Stand still and they drift off.");
      return true;
    } catch (err) {
      status(`The camera didn't start (${err.name || "error"}). Pointer and touch still work.`);
      return false;
    }
  }

  function stopCamera() {
    if (state.camera) for (const t of state.camera.stream.getTracks()) t.stop();
    state.camera = null;
    state.targets = [];
    $("camera").disabled = false;
    $("stopCamera").disabled = true;
    status("Camera off.");
  }

  $("camera").addEventListener("click", startCamera);
  $("stopCamera").addEventListener("click", stopCamera);
  $("showMask").addEventListener("change", (e) => { $("mask").hidden = !e.target.checked; });
  $("sensitivity").addEventListener("input", (e) => {
    // Higher sensitivity means a smaller change counts as movement.
    state.detector.options.threshold = 68 - Number(e.target.value);
  });
  $("count").addEventListener("change", (e) => setCount(e.target.value));
  $("reduced").addEventListener("change", (e) => { state.reduced = e.target.checked; });
  sky.addEventListener("pointermove", (e) => pointerAt(e.clientX, e.clientY));
  sky.addEventListener("pointerdown", (e) => pointerAt(e.clientX, e.clientY));

  function destroy() {
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = null;
    if (state.camera) stopCamera();
  }

  window.__fireflyWall = { state, feedFrame, stepOnce, pointerAt, setCount, startCamera, stopCamera, currentTargets, destroy };
  state.raf = requestAnimationFrame(frame);
  window.addEventListener("pagehide", destroy);
})();
