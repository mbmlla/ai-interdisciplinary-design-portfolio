# Master of Puppets — interactive cover prototype

This is a hand- and audio-reactive study of Metallica's 1986 *Master of Puppets* cover. The interaction is built from the supplied cover's own pixels: the logo, grave markers, puppet strings, field, and horizon separate or distort inside one canvas, so the result still reads as the album rather than an effect placed over it.

The page is published as the third study on `interactive-albums.html`, which is linked from the portfolio home page.

## Run locally

Camera access requires `https://` or `localhost`; opening `index.html` directly will not enable the webcam.

From the portfolio root, run:

```sh
python3 -m http.server 4173
```

Then open:

```text
http://localhost:4173/master-of-puppets/
```

## Supplied audio

The supplied “Master of Puppets” MP3 is bundled at `assets/master-of-puppets.mp3` for this classroom portfolio project. Playback starts only after **Play audio** is selected, in line with browser autoplay rules. **Replace audio file** lets a reviewer test another track using a temporary local object URL.

The recording is included in this classroom portfolio at the user's direction. Confirm the relevant music rights before reusing or redistributing the audio beyond this project; the user-selected file workflow remains available as an alternative.

## Interaction map

- Move the pointer or tracked index fingertip across the cover to bow the printed puppet strings and pull nearby grave markers upward.
- Press and drag, or pinch, to tighten the string field and compress both isolated typographic elements inward from every side: the Metallica logo and the bottom “Master of Puppets” title.
- Open a tracked palm to break the strings, spread and lift the grave field, and hold that released state until the palm closes. Double-click, press Space, or use **Break the strings** for a brief version of the same expanded release.
- Bass lifts the grave field and warms the horizon, mids sway the strings and markers, treble adds a restrained surface shimmer, and detected beats snap the printed strings while the graves spread, rock, and land a short physical impact.

The unmodified cover remains available as a fallback. If pixel separation or canvas rendering is unavailable, the page keeps the original artwork visible and retains the non-camera controls where possible.

## Controls and privacy

Select **Start hand tracking** and allow camera access to use MediaPipe's hand landmarks. Camera frames stay in the browser, are never displayed, and are not uploaded. If the model or permission fails, the page returns to pointer mode.

Pointer and keyboard fallbacks are always available:

- Move or drag across the focused cover.
- Press and drag to simulate a pinch.
- Double-click or press Space to trigger a release.
- Use Arrow keys to move the interaction point; hold Enter or Shift to pinch.

Reduced-motion preferences keep the supplied cover visually stable while preserving essential controls.

## Files

```text
master-of-puppets/
  assets/master-of-puppets-cover.webp
  assets/master-of-puppets.mp3
  tests/core-smoke.html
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
```

Open `tests/core-smoke.html` through the local server to run the gesture, audio-band, and beat-detection checks in a browser. A browser review should also cover the original cover at rest, pointer and keyboard motion, audio playback and replacement, camera accepted/denied, pinch hysteresis, open-palm release, reduced motion, narrow/mobile layouts, and all review/portfolio navigation links.
