import {
  AdaptiveBeatDetector,
  clamp,
  detectOpenPalm,
  detectPinch,
  frequencyRangeAverage,
  pointFromLandmark,
} from "./interaction-core.mjs";

const MEDIAPIPE_VERSION = "1.2.3";
const MEDIAPIPE_MODULE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`;
const MEDIAPIPE_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const COVER_SIZE = 1050;
const TAU = Math.PI * 2;

const stage = document.querySelector("[data-stage]");
const coverSource = document.querySelector("[data-cover-source]");
const canvas = document.querySelector("[data-cover-canvas]");
const context = canvas.getContext("2d", { alpha: false });
const canvasFallback = document.querySelector("[data-canvas-fallback]");
const video = document.querySelector("[data-video]");
const modeLabel = document.querySelector("[data-mode-label]");
const audioLabel = document.querySelector("[data-audio-label]");
const gestureLabel = document.querySelector("[data-gesture-label]");
const instructions = document.querySelector("[data-instructions]");
const liveStatus = document.querySelector("[data-live-status]");
const startCameraButton = document.querySelector("[data-start-camera]");
const usePointerButton = document.querySelector("[data-use-pointer]");
const trackingDot = document.querySelector("[data-tracking-dot]");
const audioFileInput = document.querySelector("[data-audio-file]");
const audioElement = document.querySelector("[data-audio]");
const playAudioButton = document.querySelector("[data-play-audio]");
const demoToggle = document.querySelector("[data-demo-toggle]");
const audioMeter = document.querySelector("[data-audio-meter]");
const fileStatus = document.querySelector("[data-file-status]");
const releaseButton = document.querySelector("[data-release]");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const originalCanvas = document.createElement("canvas");
const cleanCanvas = document.createElement("canvas");
const beatDetector = new AdaptiveBeatDetector({ cooldown: 155, sensitivity: 1.31 });

const LAYER_SPECS = [
  { id: "logo", kind: "logo", x: 62, y: 48, width: 926, height: 315, threshold: 116, saturation: 88, minArea: 52 },
  { id: "cross-left", kind: "cross", x: 78, y: 505, width: 225, height: 220, threshold: 145, saturation: 92, minArea: 56, depth: 1 },
  { id: "cross-back-left", kind: "cross", x: 275, y: 466, width: 122, height: 174, threshold: 150, saturation: 88, minArea: 34, depth: 0.55 },
  { id: "cross-center", kind: "cross", x: 374, y: 490, width: 304, height: 268, threshold: 142, saturation: 94, minArea: 72, depth: 1.15 },
  { id: "cross-back-right", kind: "cross", x: 651, y: 465, width: 121, height: 174, threshold: 150, saturation: 88, minArea: 34, depth: 0.55 },
  { id: "cross-right", kind: "cross", x: 748, y: 510, width: 224, height: 218, threshold: 145, saturation: 92, minArea: 56, depth: 1 },
  { id: "bottom-title", kind: "title", x: 82, y: 963, width: 875, height: 66, threshold: 135, saturation: 55, minArea: 40 },
];

const state = {
  canvasReady: false,
  layers: [],
  mode: "pointer",
  tracker: null,
  stream: null,
  trackingActive: false,
  trackingCallback: 0,
  trackingRaf: 0,
  lastVideoTime: -1,
  lastInference: 0,
  handVisible: false,
  lastHandSeen: Number.NEGATIVE_INFINITY,
  point: { x: 0.5, y: 0.46 },
  target: { x: 0.5, y: 0.46 },
  previousPoint: { x: 0.5, y: 0.46 },
  speed: 0,
  lastFrame: 0,
  lastInteraction: Number.NEGATIVE_INFINITY,
  pinching: false,
  openPalm: false,
  palmReleaseHeld: false,
  palmReleaseLevel: 0,
  lastOpenPalmRelease: Number.NEGATIVE_INFINITY,
  pendingRelease: null,
  releaseStart: Number.NEGATIVE_INFINITY,
  releaseSource: "",
  lastBeat: Number.NEGATIVE_INFINITY,
  beatImpulse: 0,
  demoEnabled: false,
  demoCycle: -1,
  audioUrl: null,
  audioLoaded: true,
  audioName: "Master of Puppets",
  audioSourceKind: "bundled",
  audioContext: null,
  audioSource: null,
  analyser: null,
  spectrum: null,
  bands: { bass: 0, mid: 0, treble: 0 },
  lastAnnouncement: "",
};

function announce(message) {
  if (!message || message === state.lastAnnouncement) return;
  state.lastAnnouncement = message;
  liveStatus.textContent = message;
}

function smoothstep(edge0, edge1, value) {
  const amount = clamp((value - edge0) / (edge1 - edge0));
  return amount * amount * (3 - 2 * amount);
}

function pixelStats(data, offset) {
  const red = data[offset];
  const green = data[offset + 1];
  const blue = data[offset + 2];
  return {
    luminance: red * 0.299 + green * 0.587 + blue * 0.114,
    saturation: Math.max(red, green, blue) - Math.min(red, green, blue),
  };
}

function buildCandidateMask(sourceData, spec) {
  const { width, height } = spec;
  const candidate = new Uint8Array(width * height);

  for (let localY = 0; localY < height; localY += 1) {
    for (let localX = 0; localX < width; localX += 1) {
      const sourceX = spec.x + localX;
      const sourceY = spec.y + localY;
      const sourceOffset = (sourceY * COVER_SIZE + sourceX) * 4;
      const { luminance, saturation } = pixelStats(sourceData, sourceOffset);
      const index = localY * width + localX;
      const verticalBias = spec.kind === "logo" ? localY / height : 0;
      const brightEnough = luminance > spec.threshold + verticalBias * 10;
      const neutralEnough = saturation < spec.saturation;
      candidate[index] = Number(brightEnough && neutralEnough);
    }
  }

  return candidate;
}

function keepLargeComponents(candidate, width, height, minimumArea) {
  const visited = new Uint8Array(candidate.length);
  const kept = new Uint8Array(candidate.length);
  const queue = new Int32Array(candidate.length);
  const component = [];

  for (let seed = 0; seed < candidate.length; seed += 1) {
    if (!candidate[seed] || visited[seed]) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = seed;
    tail += 1;
    visited[seed] = 1;
    component.length = 0;

    while (head < tail) {
      const index = queue[head];
      head += 1;
      component.push(index);
      const x = index % width;
      const y = Math.floor(index / width);
      const neighbors = [index - 1, index + 1, index - width, index + width];

      for (let neighborIndex = 0; neighborIndex < neighbors.length; neighborIndex += 1) {
        const neighbor = neighbors[neighborIndex];
        if (neighbor < 0 || neighbor >= candidate.length || visited[neighbor] || !candidate[neighbor]) continue;
        const neighborX = neighbor % width;
        if (Math.abs(neighborX - x) > 1) continue;
        const neighborY = Math.floor(neighbor / width);
        if (Math.abs(neighborY - y) > 1) continue;
        visited[neighbor] = 1;
        queue[tail] = neighbor;
        tail += 1;
      }
    }

    if (component.length >= minimumArea) {
      component.forEach((index) => {
        kept[index] = 1;
      });
    }
  }

  return kept;
}

function dilateMask(mask, width, height, radius) {
  let current = mask;
  for (let pass = 0; pass < radius; pass += 1) {
    const next = current.slice();
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const index = y * width + x;
        if (current[index]) continue;
        if (
          current[index - 1] ||
          current[index + 1] ||
          current[index - width] ||
          current[index + width]
        ) {
          next[index] = 1;
        }
      }
    }
    current = next;
  }
  return current;
}

function makeLayerCanvas(sourceData, spec) {
  const rawMask = buildCandidateMask(sourceData, spec);
  const componentMask = keepLargeComponents(rawMask, spec.width, spec.height, spec.minArea);
  const mask = dilateMask(componentMask, spec.width, spec.height, spec.kind === "logo" ? 3 : 2);
  const layerCanvas = document.createElement("canvas");
  const layerContext = layerCanvas.getContext("2d");
  const maskCanvas = document.createElement("canvas");
  const maskContext = maskCanvas.getContext("2d");
  layerCanvas.width = maskCanvas.width = spec.width;
  layerCanvas.height = maskCanvas.height = spec.height;
  layerContext.drawImage(originalCanvas, spec.x, spec.y, spec.width, spec.height, 0, 0, spec.width, spec.height);

  const maskImage = maskContext.createImageData(spec.width, spec.height);
  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    maskImage.data[offset] = 255;
    maskImage.data[offset + 1] = 255;
    maskImage.data[offset + 2] = 255;
    maskImage.data[offset + 3] = mask[index] ? 255 : 0;
  }
  maskContext.putImageData(maskImage, 0, 0);
  layerContext.globalCompositeOperation = "destination-in";
  layerContext.filter = "blur(0.65px)";
  layerContext.drawImage(maskCanvas, 0, 0);
  layerContext.filter = "none";
  layerContext.globalCompositeOperation = "source-over";

  return {
    ...spec,
    canvas: layerCanvas,
    mask,
    centerX: spec.x + spec.width / 2,
    centerY: spec.y + spec.height / 2,
  };
}

function findBackgroundPixel(data, occupied, sourceX, sourceY, kind) {
  const seed = (sourceX * 17 + sourceY * 29) % 8;
  const maximumLuminance = kind === "logo" || kind === "title" ? 132 : 158;

  for (let radius = 8; radius <= 112; radius += 8) {
    for (let step = 0; step < 8; step += 1) {
      const angle = ((step + seed) / 8) * TAU;
      const x = Math.round(sourceX + Math.cos(angle) * radius);
      const y = Math.round(sourceY + Math.sin(angle) * radius);
      if (x < 0 || x >= COVER_SIZE || y < 0 || y >= COVER_SIZE) continue;
      const pixelIndex = y * COVER_SIZE + x;
      if (occupied[pixelIndex]) continue;
      const offset = pixelIndex * 4;
      if (pixelStats(data, offset).luminance <= maximumLuminance) return offset;
    }
  }

  const fallbackOffset = kind === "logo" ? 270 : kind === "title" ? -60 : 72;
  const fallbackY = clamp(sourceY + fallbackOffset, 0, COVER_SIZE - 1);
  return (Math.round(fallbackY) * COVER_SIZE + sourceX) * 4;
}

function buildCleanPlate(sourceImageData, layers) {
  const cleanData = new Uint8ClampedArray(sourceImageData.data);
  const occupied = new Uint8Array(COVER_SIZE * COVER_SIZE);

  layers.forEach((layer) => {
    for (let localY = 0; localY < layer.height; localY += 1) {
      for (let localX = 0; localX < layer.width; localX += 1) {
        if (!layer.mask[localY * layer.width + localX]) continue;
        occupied[(layer.y + localY) * COVER_SIZE + layer.x + localX] = 1;
      }
    }
  });

  layers.forEach((layer) => {
    for (let localY = 0; localY < layer.height; localY += 1) {
      for (let localX = 0; localX < layer.width; localX += 1) {
        if (!layer.mask[localY * layer.width + localX]) continue;
        const x = layer.x + localX;
        const y = layer.y + localY;
        const destinationOffset = (y * COVER_SIZE + x) * 4;
        const sourceOffset = findBackgroundPixel(sourceImageData.data, occupied, x, y, layer.kind);
        cleanData[destinationOffset] = sourceImageData.data[sourceOffset];
        cleanData[destinationOffset + 1] = sourceImageData.data[sourceOffset + 1];
        cleanData[destinationOffset + 2] = sourceImageData.data[sourceOffset + 2];
        cleanData[destinationOffset + 3] = 255;
      }
    }
  });

  cleanCanvas.getContext("2d").putImageData(new ImageData(cleanData, COVER_SIZE, COVER_SIZE), 0, 0);
}

async function prepareCover() {
  try {
    if (!coverSource.complete) {
      await new Promise((resolve, reject) => {
        coverSource.addEventListener("load", resolve, { once: true });
        coverSource.addEventListener("error", reject, { once: true });
      });
    }
    if (coverSource.decode) await coverSource.decode();

    originalCanvas.width = cleanCanvas.width = canvas.width = COVER_SIZE;
    originalCanvas.height = cleanCanvas.height = canvas.height = COVER_SIZE;
    const originalContext = originalCanvas.getContext("2d", { willReadFrequently: true });
    originalContext.drawImage(coverSource, 0, 0, COVER_SIZE, COVER_SIZE);
    const sourceImageData = originalContext.getImageData(0, 0, COVER_SIZE, COVER_SIZE);
    state.layers = LAYER_SPECS.map((spec) => makeLayerCanvas(sourceImageData.data, spec));
    buildCleanPlate(sourceImageData, state.layers);
    context.drawImage(originalCanvas, 0, 0);
    state.canvasReady = true;
    stage.classList.add("is-canvas-ready");
  } catch (error) {
    console.error("The cover could not be separated:", error);
    canvasFallback.hidden = false;
    announce("The original cover is visible. Interactive separation is unavailable in this browser.");
  }
}

function normalizedPointer(event) {
  const bounds = stage.getBoundingClientRect();
  return {
    x: clamp((event.clientX - bounds.left) / bounds.width),
    y: clamp((event.clientY - bounds.top) / bounds.height),
  };
}

function setPointerTarget(point) {
  if (state.mode !== "pointer") return;
  state.target.x = point.x;
  state.target.y = point.y;
  state.lastInteraction = performance.now();
}

function updateModeUi() {
  const pointerMode = state.mode === "pointer";
  usePointerButton.setAttribute("aria-pressed", String(pointerMode));
  startCameraButton.setAttribute("aria-pressed", String(!pointerMode));
  startCameraButton.textContent = pointerMode ? "Start hand tracking" : "Stop hand tracking";
  startCameraButton.disabled = false;
  trackingDot.classList.toggle("is-active", !pointerMode);
  trackingDot.classList.remove("is-loading");
  modeLabel.textContent = pointerMode ? "Pointer tension" : "Hand tension";
  instructions.textContent = pointerMode
    ? "Move to bow the original strings and pull nearby crosses. Press and drag to tighten. Press Space to break control."
    : "Move your index finger to bow strings and pull crosses. Pinch to tighten. Keep your palm open to hold the break; close it to restore control.";
}

function stopTrackingLoop() {
  state.trackingActive = false;
  if (state.trackingCallback && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(state.trackingCallback);
  cancelAnimationFrame(state.trackingRaf);
  state.trackingCallback = 0;
  state.trackingRaf = 0;
}

function stopCamera({ keepStatus = false } = {}) {
  stopTrackingLoop();
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  video.srcObject = null;
  state.tracker?.close();
  state.tracker = null;
  state.handVisible = false;
  endPalmRelease({ announceClose: false });
  state.openPalm = false;
  state.pinching = false;
  if (!keepStatus) updateModeUi();
}

function usePointerMode(message = "Pointer mode is ready.") {
  stopCamera({ keepStatus: true });
  state.mode = "pointer";
  state.lastInteraction = performance.now();
  updateModeUi();
  announce(message);
}

function scheduleTrackingFrame() {
  if (!state.trackingActive || document.hidden) return;
  if (typeof video.requestVideoFrameCallback === "function") {
    state.trackingCallback = video.requestVideoFrameCallback(processTrackingFrame);
  } else {
    state.trackingRaf = requestAnimationFrame(processTrackingFrame);
  }
}

function handleTrackedHand(landmarks, timestamp) {
  const fingertip = pointFromLandmark(landmarks[8], true);
  const pinch = detectPinch(landmarks, { previous: state.pinching });
  const palm = detectOpenPalm(landmarks, { previous: state.openPalm });
  const wasVisible = state.handVisible;
  const wasOpen = state.openPalm;
  state.target.x = fingertip.x;
  state.target.y = fingertip.y;
  state.handVisible = true;
  state.lastHandSeen = timestamp;
  state.openPalm = palm.isOpen;
  state.pinching = palm.isOpen ? false : pinch.isPinching;
  if (!wasVisible) announce("Hand detected. Move, pinch, or open your palm.");
  if (state.openPalm && !wasOpen && timestamp - state.lastOpenPalmRelease > 650) {
    state.lastOpenPalmRelease = timestamp;
    queueRelease("Open palm");
  }
  if (wasOpen && !state.openPalm) endPalmRelease();
}

function processTrackingFrame(timestamp) {
  if (!state.trackingActive) return;
  if (
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.currentTime !== state.lastVideoTime &&
    timestamp - state.lastInference >= 40
  ) {
    state.lastVideoTime = video.currentTime;
    state.lastInference = timestamp;
    try {
      const result = state.tracker.detectForVideo(video, timestamp);
      if (result.landmarks?.[0]) {
        handleTrackedHand(result.landmarks[0], timestamp);
      } else if (timestamp - state.lastHandSeen > 480) {
        if (state.handVisible) announce("No hand detected. Hold one hand inside the camera view.");
        state.handVisible = false;
        state.pinching = false;
        endPalmRelease({ announceClose: false });
        state.openPalm = false;
      }
    } catch (error) {
      console.error("Hand tracking stopped:", error);
      usePointerMode("Hand tracking stopped unexpectedly. Pointer mode is still available.");
      return;
    }
  }
  scheduleTrackingFrame();
}

async function createHandTracker() {
  const { FilesetResolver, HandLandmarker } = await import(MEDIAPIPE_MODULE);
  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
  const options = {
    baseOptions: { modelAssetPath: HAND_MODEL, delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 1,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
  try {
    return await HandLandmarker.createFromOptions(vision, options);
  } catch (gpuError) {
    console.warn("GPU hand tracking was unavailable; retrying on CPU.", gpuError);
    options.baseOptions.delegate = "CPU";
    return HandLandmarker.createFromOptions(vision, options);
  }
}

async function startCamera() {
  if (state.mode === "camera") {
    usePointerMode("Hand tracking stopped. Pointer mode is ready.");
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    usePointerMode("Camera access needs HTTPS or localhost. Pointer mode is ready.");
    return;
  }

  startCameraButton.disabled = true;
  startCameraButton.textContent = "Loading hand tracker…";
  trackingDot.classList.add("is-loading");
  announce("Loading the hand-tracking model. This can take a few seconds the first time.");

  let tracker = null;
  try {
    tracker = await createHandTracker();
    state.tracker = tracker;
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    state.mode = "camera";
    state.handVisible = false;
    state.lastHandSeen = performance.now();
    video.srcObject = state.stream;
    await video.play();
    state.trackingActive = true;
    updateModeUi();
    scheduleTrackingFrame();
    announce("Hand tracking is active. Show one hand to the camera.");
  } catch (error) {
    console.error("Unable to start hand tracking:", error);
    if (state.tracker === tracker) state.tracker = null;
    tracker?.close();
    usePointerMode(
      error?.name === "NotAllowedError"
        ? "Camera permission was not granted. Pointer mode is ready."
        : "The hand tracker could not start. Pointer mode is ready.",
    );
  }
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.round(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remaining}`;
}

function updateLoadedAudioStatus() {
  if (!state.audioLoaded) return;
  const duration = formatDuration(audioElement.duration);
  const durationText = duration ? ` (${duration})` : "";
  fileStatus.textContent = state.audioSourceKind === "bundled"
    ? `Master of Puppets is loaded${durationText}. Select Play audio to begin.`
    : `${state.audioName} is ready${durationText}. The file stays on this device.`;
}

async function setupAudioGraph() {
  if (!state.audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    state.audioContext = new AudioContextClass();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 1024;
    state.analyser.smoothingTimeConstant = 0.74;
    state.spectrum = new Uint8Array(state.analyser.frequencyBinCount);
    state.audioSource = state.audioContext.createMediaElementSource(audioElement);
    state.audioSource.connect(state.analyser);
    state.analyser.connect(state.audioContext.destination);
  }
  if (state.audioContext.state === "suspended") await state.audioContext.resume();
}

function loadAudioFile(event) {
  const [file] = event.target.files;
  if (!file) return;
  audioElement.pause();
  if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
  state.audioUrl = URL.createObjectURL(file);
  state.audioLoaded = true;
  state.audioName = file.name;
  state.audioSourceKind = "local";
  state.demoEnabled = false;
  audioElement.src = state.audioUrl;
  audioElement.load();
  playAudioButton.disabled = false;
  playAudioButton.textContent = "Play audio";
  audioLabel.textContent = "Master of Puppets ready";
  beatDetector.reset();
  updateDemoButton();
  updateLoadedAudioStatus();
  announce("Audio loaded. Select Play audio when you are ready.");
}

async function toggleAudioPlayback() {
  if (!state.audioLoaded) return;
  try {
    await setupAudioGraph();
    if (audioElement.paused) {
      state.demoEnabled = false;
      updateDemoButton();
      await audioElement.play();
    } else {
      audioElement.pause();
    }
  } catch (error) {
    console.error("Audio playback failed:", error);
    announce("The selected audio could not play. Try another browser-supported audio file.");
  }
}

function updateAudioUi() {
  const playing = state.audioLoaded && !audioElement.paused;
  playAudioButton.textContent = playing ? "Pause audio" : "Play audio";
  audioLabel.textContent = playing
    ? "Audio tension live"
    : state.audioLoaded
      ? "Master of Puppets ready"
      : state.demoEnabled
        ? "Demo pulse"
        : "Audio off";
  if (!state.audioLoaded) return;
  const displayName = state.audioSourceKind === "bundled" ? "Master of Puppets" : state.audioName;
  if (playing) fileStatus.textContent = `${displayName} is driving the grave field.`;
  else if (audioElement.ended) fileStatus.textContent = `${displayName} ended. Select Play audio to replay.`;
  else if (audioElement.currentTime > 0) fileStatus.textContent = `${displayName} is paused at ${formatDuration(audioElement.currentTime)}.`;
  else updateLoadedAudioStatus();
}

function updateDemoButton() {
  demoToggle.setAttribute("aria-pressed", String(state.demoEnabled));
  demoToggle.textContent = state.demoEnabled ? "Demo pulse on" : "Demo pulse off";
}

function toggleDemo() {
  state.demoEnabled = !state.demoEnabled;
  if (state.demoEnabled && !audioElement.paused) audioElement.pause();
  state.demoCycle = -1;
  beatDetector.reset();
  updateDemoButton();
  updateAudioUi();
  announce(state.demoEnabled ? "Generated demo pulse is on." : "Generated demo pulse is off.");
}

function triggerBeat(timestamp) {
  if (timestamp - state.lastBeat < 105) return;
  state.lastBeat = timestamp;
  state.beatImpulse = 1;
  if (state.pendingRelease) {
    const source = state.pendingRelease.source;
    state.pendingRelease = null;
    triggerRelease(`${source} + beat`);
  }
}

function analyzeAudio(timestamp) {
  let targetBass = 0;
  let targetMid = 0;
  let targetTreble = 0;
  let beat = false;
  if (state.analyser && state.audioLoaded && !audioElement.paused) {
    state.analyser.getByteFrequencyData(state.spectrum);
    const sampleRate = state.audioContext.sampleRate;
    const fftSize = state.analyser.fftSize;
    targetBass = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 40, 170);
    targetMid = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 170, 2200);
    targetTreble = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 2200, 9000);
    beat = beatDetector.update(targetBass, timestamp).isBeat;
  } else if (state.demoEnabled) {
    const seconds = timestamp / 1000;
    const cycle = Math.floor(seconds * 1.9);
    const phase = (seconds * 1.9) % 1;
    const pulse = Math.exp(-phase * 9);
    targetBass = 0.13 + pulse * 0.72;
    targetMid = 0.16 + (Math.sin(seconds * 3.9) * 0.5 + 0.5) * 0.28;
    targetTreble = 0.1 + (Math.sin(seconds * 11.8 + 0.8) * 0.5 + 0.5) * 0.22;
    if (cycle !== state.demoCycle) {
      state.demoCycle = cycle;
      beat = true;
    }
  }
  const smoothing = reducedMotion.matches ? 0.3 : 0.18;
  state.bands.bass += (targetBass - state.bands.bass) * smoothing;
  state.bands.mid += (targetMid - state.bands.mid) * smoothing;
  state.bands.treble += (targetTreble - state.bands.treble) * smoothing;
  if (beat) triggerBeat(timestamp);
}

function queueRelease(source) {
  state.pendingRelease = { source, deadline: performance.now() + 480 };
  gestureLabel.textContent = "Open palm / waiting for impact";
  announce("Tension is ready to break on the next beat.");
}

function endPalmRelease({ announceClose = true } = {}) {
  const pendingPalm = state.pendingRelease?.source.startsWith("Open palm");
  if (pendingPalm) state.pendingRelease = null;

  const wasPalmRelease =
    state.palmReleaseHeld || pendingPalm || state.palmReleaseLevel > 0.01;
  state.palmReleaseHeld = false;

  if (wasPalmRelease && announceClose) {
    gestureLabel.textContent = "Palm closed / control restored";
    announce("Palm closed. The strings returned to tension.");
  }
}

function triggerRelease(source = "Release") {
  const now = performance.now();
  const palmSource = source.startsWith("Open palm");

  if (palmSource && (!state.openPalm || state.mode !== "camera")) {
    endPalmRelease({ announceClose: false });
    return;
  }

  state.pendingRelease = null;
  if (palmSource) {
    state.palmReleaseHeld = true;
    state.releaseStart = Number.NEGATIVE_INFINITY;
  } else {
    state.releaseStart = now;
  }
  state.releaseSource = source;
  if (palmSource) state.lastOpenPalmRelease = now;
  gestureLabel.textContent = palmSource
    ? `${source} / held until palm closes`
    : `${source} / strings released`;
  announce(
    palmSource
      ? `${source} broke the tension. Close your palm to restore control.`
      : `${source} broke the tension across the cover.`,
  );
}

function updatePalmReleaseLevel() {
  const target = state.palmReleaseHeld && state.openPalm ? 1 : 0;
  const easing = reducedMotion.matches
    ? 1
    : target > state.palmReleaseLevel
      ? 0.18
      : 0.1;
  state.palmReleaseLevel += (target - state.palmReleaseLevel) * easing;
  if (Math.abs(target - state.palmReleaseLevel) < 0.001) {
    state.palmReleaseLevel = target;
  }
}

function releaseAmount(timestamp) {
  const elapsed = timestamp - state.releaseStart;
  let timedRelease = 0;
  if (elapsed >= 0 && elapsed <= 1050) {
    const progress = elapsed / 1050;
    timedRelease = Math.sin(progress * Math.PI) * (1 - progress * 0.12);
  }
  return Math.max(timedRelease, state.palmReleaseLevel);
}

function activeInteraction(timestamp) {
  if (state.mode === "camera") return state.handVisible && timestamp - state.lastHandSeen < 520;
  return timestamp - state.lastInteraction < 900;
}

function updateMotion(timestamp, active) {
  const elapsed = state.lastFrame ? clamp((timestamp - state.lastFrame) / 1000, 1 / 120, 0.05) : 1 / 60;
  const rawSpeed = Math.hypot(state.point.x - state.previousPoint.x, state.point.y - state.previousPoint.y) / elapsed;
  const targetSpeed = active && !reducedMotion.matches ? clamp((rawSpeed - 0.04) / 1.2) : 0;
  state.speed += (targetSpeed - state.speed) * (reducedMotion.matches ? 1 : 0.24);
  state.previousPoint.x = state.point.x;
  state.previousPoint.y = state.point.y;
  state.lastFrame = timestamp;
}

function stringWarpOffset(y, timestamp, active, release) {
  const normalizedY = y / COVER_SIZE;
  const stringZone = smoothstep(0.19, 0.28, normalizedY) * (1 - smoothstep(0.62, 0.7, normalizedY));
  if (!stringZone) return 0;
  const verticalDistance = Math.abs(normalizedY - state.point.y);
  const proximity = active ? clamp(1 - verticalDistance / 0.43) : 0;
  const tension = state.pinching ? 0.2 : 1;
  const handBow = (state.point.x - 0.5) * 28 * proximity * (0.28 + state.speed * 0.72) * tension;
  const midRipple = Math.sin(y * 0.036 + timestamp * 0.0042) * state.bands.mid * 3.8 * tension;
  const beatSnap = Math.sin(y * 0.045 + timestamp * 0.011) * state.beatImpulse * 4;
  const slack = Math.sin(y * 0.027 + timestamp * 0.008) * release * 24;
  return (handBow + midRipple + beatSnap + slack) * stringZone;
}

function drawWarpedBase(timestamp, active, release) {
  context.fillStyle = "#17100d";
  context.fillRect(0, 0, COVER_SIZE, COVER_SIZE);
  const stripHeight = 5;
  for (let y = 0; y < COVER_SIZE; y += stripHeight) {
    const height = Math.min(stripHeight + 1, COVER_SIZE - y);
    const offset = stringWarpOffset(y + height / 2, timestamp, active, release);
    const overscan = offset ? Math.abs(offset) + 1 : 0;
    context.drawImage(
      cleanCanvas,
      0,
      y,
      COVER_SIZE,
      height,
      offset - overscan,
      y,
      COVER_SIZE + overscan * 2,
      height,
    );
  }
}

function drawHorizonGlow(release) {
  const strength = reducedMotion.matches ? 0 : clamp(state.bands.bass * 0.72 + state.beatImpulse * 0.55 + release * 0.55);
  if (strength <= 0.005) return;
  const gradient = context.createRadialGradient(525, 470, 8, 525, 470, 340);
  gradient.addColorStop(0, `rgba(255, 184, 76, ${strength * 0.3})`);
  gradient.addColorStop(0.35, `rgba(193, 44, 36, ${strength * 0.16})`);
  gradient.addColorStop(1, "rgba(40, 0, 0, 0)");
  context.save();
  context.globalCompositeOperation = "screen";
  context.fillStyle = gradient;
  context.fillRect(180, 245, 690, 430);
  context.restore();
}

function drawRegisteredLayer(layer, transform) {
  context.save();
  context.translate(layer.centerX + transform.x, layer.centerY + transform.y);
  context.rotate(transform.rotation);
  context.scale(transform.scaleX, transform.scaleY);
  context.drawImage(layer.canvas, -layer.width / 2, -layer.height / 2);
  context.restore();
}

function drawLayers(timestamp, active, release) {
  state.layers.forEach((layer, index) => {
    const warpX = stringWarpOffset(layer.centerY, timestamp, active, release);
    if (layer.kind === "logo") {
      const pinch = active && state.pinching ? 1 : 0;
      drawRegisteredLayer(layer, {
        x: warpX * 0.35,
        y: -release * 8 - state.beatImpulse * 3.5,
        rotation: (state.point.x - 0.5) * (active ? 0.006 : 0) + Math.sin(timestamp * 0.002) * state.bands.mid * 0.002,
        scaleX: 1 - pinch * 0.115 + release * 0.035 + state.beatImpulse * 0.022,
        scaleY: 1 - pinch * 0.115 + release * 0.018 + state.beatImpulse * 0.016,
      });
      return;
    }

    if (layer.kind === "title") {
      const pinch = active && state.pinching ? 1 : 0;
      drawRegisteredLayer(layer, {
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1 - pinch * 0.115,
        scaleY: 1 - pinch * 0.115,
      });
      return;
    }

    const centerX = layer.centerX / COVER_SIZE;
    const centerY = layer.centerY / COVER_SIZE;
    const dx = state.point.x - centerX;
    const dy = state.point.y - centerY;
    const distance = Math.hypot(dx, dy);
    const proximity = active ? smoothstep(0.4, 0.02, distance) : 0;
    const pull = proximity * (0.3 + state.speed * 0.7);
    const pinchRise = state.pinching ? proximity * (8 + layer.depth * 5) : 0;
    const bassHeave = state.bands.bass * (7 + layer.depth * 10);
    const beatHeave = state.beatImpulse * (5 + layer.depth * 8);
    const beatSpread = (centerX - 0.5) * state.beatImpulse * (12 + layer.depth * 10);
    const releaseRise = release * (12 + layer.depth * 14);
    const releaseSpread = (centerX - 0.5) * release * (36 + layer.depth * 18);
    const sidePull = dx * pull * 18;
    const upwardPull = -Math.max(0, -dy + 0.25) * pull * 10;
    const direction = index % 2 ? 1 : -1;
    const sway = Math.sin(timestamp * 0.0036 + index * 1.2) * state.bands.mid * 0.014;
    const releaseRock = direction * release * (0.042 + layer.depth * 0.018);
    const beatRock = direction * state.beatImpulse * (0.012 + layer.depth * 0.006);
    drawRegisteredLayer(layer, {
      x: warpX + sidePull + releaseSpread + beatSpread,
      y: upwardPull - pinchRise - bassHeave - beatHeave - releaseRise,
      rotation: direction * pull * 0.018 + sway + releaseRock + beatRock,
      scaleX: 1 + state.bands.bass * 0.006 + state.beatImpulse * 0.01 + release * 0.008,
      scaleY: 1 + state.bands.bass * 0.013 + state.beatImpulse * 0.018,
    });
  });
}

function drawCover(timestamp, active) {
  if (!state.canvasReady) return;
  if (reducedMotion.matches) {
    context.drawImage(originalCanvas, 0, 0);
    return;
  }
  const release = releaseAmount(timestamp);
  drawWarpedBase(timestamp, active, release);
  drawHorizonGlow(release);
  drawLayers(timestamp, active, release);
}

function updateGestureUi(active, timestamp) {
  const releasing = releaseAmount(timestamp) > 0;
  stage.classList.toggle("is-idle", !active && !releasing && state.bands.bass < 0.03);
  if (state.pendingRelease || releasing) return;
  gestureLabel.textContent = !active
    ? state.mode === "camera"
      ? "Show one hand"
      : "Move into the strings"
    : state.pinching
      ? "Pinch / tension locked"
      : state.mode === "camera"
        ? "Hand / strings + graves"
        : "Move / strings + graves";
}

function render(timestamp) {
  analyzeAudio(timestamp);
  if (state.pendingRelease && timestamp >= state.pendingRelease.deadline) {
    const source = state.pendingRelease.source;
    state.pendingRelease = null;
    triggerRelease(source);
  }
  updatePalmReleaseLevel();
  const smoothing = reducedMotion.matches ? 0.5 : 0.22;
  state.point.x += (state.target.x - state.point.x) * smoothing;
  state.point.y += (state.target.y - state.point.y) * smoothing;
  const active = activeInteraction(timestamp);
  updateMotion(timestamp, active);
  state.beatImpulse *= reducedMotion.matches ? 0 : 0.88;
  drawCover(timestamp, active);
  updateGestureUi(active, timestamp);
  audioMeter.style.transform = `scaleX(${clamp(0.08 + state.bands.bass * 1.18).toFixed(3)})`;
  requestAnimationFrame(render);
}

stage.addEventListener("pointerenter", (event) => setPointerTarget(normalizedPointer(event)));
stage.addEventListener("pointermove", (event) => setPointerTarget(normalizedPointer(event)));
stage.addEventListener("pointerdown", (event) => {
  if (state.mode !== "pointer") return;
  stage.setPointerCapture(event.pointerId);
  setPointerTarget(normalizedPointer(event));
  state.pinching = true;
});

function endPointerPinch(event) {
  if (state.mode !== "pointer") return;
  state.pinching = false;
  if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
}

stage.addEventListener("pointerup", endPointerPinch);
stage.addEventListener("pointercancel", endPointerPinch);
stage.addEventListener("dblclick", () => triggerRelease("Double click"));
stage.addEventListener("keydown", (event) => {
  const movement = 0.045;
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "Enter", "Shift"].includes(event.key)) event.preventDefault();
  if (event.key === "ArrowLeft") state.target.x = clamp(state.target.x - movement);
  if (event.key === "ArrowRight") state.target.x = clamp(state.target.x + movement);
  if (event.key === "ArrowUp") state.target.y = clamp(state.target.y - movement);
  if (event.key === "ArrowDown") state.target.y = clamp(state.target.y + movement);
  if (event.key === "Enter" || event.key === "Shift") state.pinching = true;
  if (event.key === " " && !event.repeat) triggerRelease("Keyboard release");
  if (event.key.startsWith("Arrow") || event.key === "Enter" || event.key === "Shift") {
    if (state.mode !== "pointer") usePointerMode("Keyboard control switched the prototype to pointer mode.");
    state.lastInteraction = performance.now();
  }
});
stage.addEventListener("keyup", (event) => {
  if (event.key === "Enter" || event.key === "Shift") state.pinching = false;
});

startCameraButton.addEventListener("click", startCamera);
usePointerButton.addEventListener("click", () => usePointerMode());
audioFileInput.addEventListener("change", loadAudioFile);
playAudioButton.addEventListener("click", toggleAudioPlayback);
demoToggle.addEventListener("click", toggleDemo);
releaseButton.addEventListener("click", () => triggerRelease("Control release"));

audioElement.addEventListener("play", () => {
  updateAudioUi();
  announce("Audio is playing and driving the cover.");
});
audioElement.addEventListener("pause", () => {
  updateAudioUi();
  if (state.audioLoaded && audioElement.currentTime > 0 && !audioElement.ended) announce("Audio paused.");
});
audioElement.addEventListener("ended", () => {
  updateAudioUi();
  announce("Audio ended. Replay it or turn on the demo pulse.");
});
audioElement.addEventListener("loadedmetadata", updateLoadedAudioStatus);
audioElement.addEventListener("error", () => {
  state.audioLoaded = false;
  state.demoEnabled = true;
  playAudioButton.disabled = true;
  fileStatus.textContent = "The audio could not load. Choose another file or use the demo pulse.";
  updateDemoButton();
  updateAudioUi();
  announce("The audio could not load. The generated demo pulse is available.");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!audioElement.paused) audioElement.pause();
    stopTrackingLoop();
  } else if (state.mode === "camera" && state.tracker && state.stream) {
    state.trackingActive = true;
    scheduleTrackingFrame();
  }
});

window.addEventListener("pagehide", () => {
  stopCamera({ keepStatus: true });
  if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
  state.audioContext?.close();
});

updateModeUi();
updateDemoButton();
updateAudioUi();
updateLoadedAudioStatus();
prepareCover();
requestAnimationFrame(render);

window.__masterOfPuppets = {
  getState() {
    return {
      canvasReady: state.canvasReady,
      extractedLayers: state.layers.length,
      mode: state.mode,
      handVisible: state.handVisible,
      pinching: state.pinching,
      openPalm: state.openPalm,
      palmReleaseHeld: state.palmReleaseHeld,
      audioLoaded: state.audioLoaded,
      audioPlaying: state.audioLoaded && !audioElement.paused,
      demoEnabled: state.demoEnabled,
      bands: { ...state.bands },
      handSpeed: state.speed,
      pendingRelease: Boolean(state.pendingRelease),
      releaseAmount: releaseAmount(performance.now()),
      releasing: releaseAmount(performance.now()) > 0,
    };
  },
  triggerRelease,
  usePointerMode,
};
