# Firefly Wall

An interactive wall for a queue. Guests wave, walk or roll past, and a swarm of fireflies gathers wherever they move. There's no button, no phone and nothing to learn.

**Why it exists:** Imagineering's R&D Creative Technologist internship lists OpenCV and prototypes that "demonstrate user interaction and interfaces". Interactive queues are where that work meets guests. This is a working prototype plus the UX thinking behind it.

## The UX case

- **Problem:** long waits feel longer when there's nothing to do, and phones pull families apart.
- **Who it's for:** kids at any height, adults, wheelchair users, groups, and people who don't want to be on camera.
- **Design rules I set:**
  1. **Works the moment you move.** No instructions, no gesture to learn.
  2. **Everyone counts the same.** It reacts to movement anywhere in the frame, so height and posture don't matter.
  3. **Several guests at once.** Up to four moving areas each get their own group of fireflies.
  4. **Privacy first.** The camera picture never leaves the page and is never stored or shown, only where something moved. The microphone is never asked for.
  5. **Calm mode.** Slower fireflies and no flicker, on by default when the device asks for reduced motion.
  6. **It lets go.** Someone who stands still fades into the background after a few seconds, so the wall doesn't fixate on one person.
- **What I'd test with real guests:** do people notice it without a sign? Does it work at night with low light? How many guests before it gets confusing?

## Run it

Open `index.html` in a browser. Use the mouse or a finger, or press **Use the camera** (the browser asks first). The camera needs the page served over https or from `localhost`; opening the file works for pointer and touch.

## How it's built

- `vision.js`: camera pixels to brightness, averaging into 80 x 60 blocks, a background model that slowly learns the room, a motion threshold, and connected-component labelling (iterative flood fill) to find each moving area's centre. Then the swarm: each firefly heads for its nearest guest with a speed cap, drifts when nobody's there, and bounces off the edges.
- `app.js`: the page: camera, pointer, settings, drawing.

## Hardware (optional, yours to test)

A webcam and a screen or projector. A short-throw projector on a wall is the theme-park version.

## Tests

```bash
npm install   # once, installs jsdom for the page tests
npm test
```

- `tests/vision.test.js` (16): luma weights, block averaging, blob size, centre and box, a full-frame blob without stack overflow, a synthetic guest tracked across frames, sensor noise ignored, two guests at once, a guest who stands still being forgotten, mirroring, fireflies gathering and leaving, two groups for two guests, bounds and speed cap over 600 steps, calm mode, and same seed same motion.
- `tests/ui.test.js` (10): the real page in jsdom: reduced-motion setting, pointer pull and release, a camera frame turning into a mirrored target, sensitivity, firefly count limits, camera on and off (tracks stopped, no microphone), a refused camera, and the detection view.

## What I'd build next

Sound that swells as more fireflies gather, and a test with real people in a hallway.
