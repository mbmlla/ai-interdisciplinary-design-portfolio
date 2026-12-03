# Midnight Marauders — Interactive Cover Prototype

This is a standalone, browser-based interaction study for *Midnight Marauders* by A Tribe Called Quest. The cover is rebuilt from a registered clock-free clean plate, 72 independent frame clocks, the striped figure, printed artist lettering, and the printed album-title layer. Hand tracking, local audio analysis, and spring-loaded portrait cutouts respond only inside the album cover; the page heading remains static.

## Run locally

Camera access requires `https://` or `localhost`; opening `index.html` directly will not enable the webcam.

From the portfolio root, run:

```sh
python3 -m http.server 4173
```

Then open:

```text
http://localhost:4173/midnight-marauders/
```

## Award Tour audio

The supplied `Award Tour` MP3 is bundled at `assets/award-tour.mp3` for this local/classroom prototype. Playback still begins only after **Play audio** is selected, in line with browser autoplay rules. Use **Replace the Award Tour audio file** to test another track; replacement files remain on the device through a temporary browser object URL.

Do not publish or redistribute the bundled recording without the relevant music rights. Remove the MP3 or return to the local-file chooser workflow before deploying publicly unless those rights are in place.

The Web Audio analyser maps:

- bass to background depth and a larger top artist-lettering bounce;
- mids to the artist lettering's lateral sway and the background's slight rotation;
- treble to grain intensity;
- bass transients to a stronger background and artist-lettering punch.

Hand speed and proximity control a shallow, feathered portrait lift and restrained figure parallax. Pinching compresses only the printed “Midnight Marauders” layer, so the figure and clean portrait field remain undistorted. Opening the palm latches the separated frame clocks into perimeter motion; some clocks fluctuate in size until a closed palm returns all 72 to their exact registered positions. These hand-controlled layers remain separate from the audio-only clean-plate depth and top artist-lettering movement.

The generated demo pulse makes the visual system testable before a song is selected.

## Registered artwork layer proof

`layer-preview.html` documents the registered artwork now used by the current interaction. The proof includes full-canvas transparent layers for the striped figure, top artist lettering, and album-title lettering, plus a clock-free background plate, a transparent clock sprite sheet, and a reassembled resting-state check.

Visible cutout pixels come from the supplied 640 × 640 cover. Because the flattened cover contains no portrait pixels behind the figure or printed type, the clean plate uses a matched portrait-field reconstruction only inside those hidden regions. Rebuild the proof assets with:

```sh
python3 tools/build_registered_layers.py
```

## Controls

### Camera

- Select **Start hand tracking** and allow camera access.
- Sweep the index fingertip across the cover to lift nearby portraits and shift the striped figure.
- Pinch the thumb and index finger to compress only the printed album title.
- Open the hand to move and resize the frame clocks. The motion stays latched until the palm is closed.

The camera image is processed locally and is intentionally not displayed. If model loading, camera access, or permission fails, the experience returns to pointer mode.

### Pointer and keyboard fallback

- Sweep the pointer or drag a finger across nearby faces on the square cover.
- Press and drag to compress the printed album title.
- Select **Preview open-palm clocks** to hold the clock motion without a camera; select it again to return the clocks.
- Double-click to release the full cover field.
- With the cover focused, use the Arrow keys to move, hold Enter or Shift to pinch, and press Space to release.

## Hand-tracking implementation

The prototype uses MediaPipe Tasks Vision `HandLandmarker` 1.2.3 in `VIDEO` mode with one hand, GPU-first initialization, and a CPU fallback. The 7.8 MB FP16 task model is stored locally at `assets/hand_landmarker.task`; the pinned JavaScript and WASM runtime loads from jsDelivr.

Camera inference is scheduled independently from the video callback and gated to one fresh frame about every 50 ms. Audio FFT sampling and active clock transforms run at roughly 30 fps, while resting clocks do no per-frame work. This keeps gesture input responsive when Award Tour and the 72-clock frame are active together.

Official references:

- [MediaPipe Hand Landmarker for web](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web)
- [MediaPipe web setup](https://developers.google.com/edge/mediapipe/solutions/setup_web)
- [Official hand-landmark model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task)

## Files

```text
midnight-marauders/
  assets/award-tour.mp3
  assets/hand_landmarker.task
  assets/midnight-marauders-cover.jpeg
  assets/registered-layers/midnight-clean-plate.png
  assets/registered-layers/midnight-clock-sheet.png
  assets/registered-layers/midnight-striped-body.png
  assets/registered-layers/midnight-type-top.png
  assets/registered-layers/midnight-type-bottom.png
  assets/registered-layers/midnight-reassembled-proof.png
  assets/registered-layers/midnight-layer-proof.png
  tools/build_registered_layers.py
  tools/reference/midnight-clean-reconstruction.png
  tools/reference/midnight-clockless-border-reference.png
  tests/interaction-core.test.mjs
  tests/core-smoke.html
  tests/tracking-audio-smoke.html
  tests/model-smoke.html
  layer-preview.html
  index.html
  styles.css
  app.js
  interaction-core.mjs
  README.md
```

## Checks

When Node.js is available:

```sh
node --check app.js
node --check interaction-core.mjs
node --test tests/interaction-core.test.mjs
```

The browser test pass should cover camera accepted/denied, pointer fallback, audio replacement, playback, pinch hysteresis, held open-palm clock motion and closed-palm return, hidden-tab pause behavior, reduced motion, and narrow/mobile layouts.

Open `tests/core-smoke.html` through the local server to run the core gesture/audio checks in a browser. Open `tests/tracking-audio-smoke.html` and select **Run combined interaction test** to verify real or generated audio with synthetic move, pinch, open-palm, and closed-palm input. Open `tests/model-smoke.html` to verify that the pinned MediaPipe runtime and local model initialize without requesting camera access.
