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
const HAND_MODEL = "./assets/hand_landmarker.task";

const stage = document.querySelector("[data-stage]");
const portraitGrid = document.querySelector("[data-grid]");
const clockField = document.querySelector("[data-clock-field]");
const video = document.querySelector("[data-video]");
const trailCanvas = document.querySelector("[data-trail]");
const trailContext = trailCanvas.getContext("2d");
const handCursor = document.querySelector("[data-hand-cursor]");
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
const fileStatus = document.querySelector("[data-file-status]");
const releaseButton = document.querySelector("[data-release]");
const cleanPlate = document.querySelector("[data-clean-plate]");
const figureLayer = document.querySelector("[data-figure-layer]");
const artistTypeLayer = document.querySelector("[data-artist-type-layer]");
const albumTypeLayer = document.querySelector("[data-album-type-layer]");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const trackingTestMode =
  ["localhost", "127.0.0.1"].includes(window.location.hostname) &&
  new URLSearchParams(window.location.search).has("tracking-test");

const beatDetector = new AdaptiveBeatDetector();
const portraits = [];
const clocks = [];
const COVER_SIZE = 640;
const CLOCK_TILE_SIZE = 34;
const CLOCK_COUNT_PER_EDGE = 19;
const CLOCK_CENTER_START = 14;
const CLOCK_EDGE_SPAN = 612;
const CLOCK_PERIMETER = CLOCK_EDGE_SPAN * 4;
const PORTRAIT_CROPS = [
  { id: "r2-l1", x: 29, y: 132, width: 67, height: 95 },
  { id: "r2-l2", x: 96, y: 132, width: 81, height: 95 },
  { id: "r2-r2", x: 476, y: 132, width: 78, height: 94 },
  { id: "r2-r1", x: 541, y: 131, width: 72, height: 95 },
  { id: "r3-l1", x: 29, y: 226, width: 75, height: 78 },
  { id: "r3-l2", x: 102, y: 226, width: 80, height: 78 },
  { id: "r3-r2", x: 443, y: 225, width: 76, height: 78 },
  { id: "r3-r1", x: 535, y: 226, width: 77, height: 78 },
  { id: "r4-l1", x: 28, y: 348, width: 65, height: 70 },
  { id: "r4-l2", x: 85, y: 347, width: 80, height: 72 },
  { id: "r4-r2", x: 493, y: 347, width: 70, height: 72 },
  { id: "r4-r1", x: 552, y: 348, width: 61, height: 71 },
  { id: "r5-l1", x: 29, y: 412, width: 86, height: 97 },
  { id: "r5-l2", x: 111, y: 411, width: 83, height: 98 },
  { id: "r5-r2", x: 447, y: 411, width: 84, height: 100 },
  { id: "r5-r1", x: 527, y: 411, width: 85, height: 100 },
];

const state = {
  mode: "pointer",
  tracker: null,
  stream: null,
  trackingActive: false,
  trackingCallback: 0,
  trackingRaf: 0,
  lastVideoTime: -1,
  lastInference: 0,
  lastTrackingFrame: 0,
  trackingFrameCount: 0,
  inferenceCount: 0,
  handFrameCount: 0,
  handVisible: false,
  lastHandSeen: Number.NEGATIVE_INFINITY,
  point: { x: 0.5, y: 0.52 },
  target: { x: 0.5, y: 0.52 },
  motion: {
    previousX: 0.5,
    previousY: 0.52,
    lastTimestamp: 0,
    delta: 1 / 60,
    speed: 0,
  },
  lastInteraction: Number.NEGATIVE_INFINITY,
  pinching: false,
  openPalm: false,
  clockPalmActive: false,
  manualPalmOpen: false,
  clockMotion: 0,
  lastClockRender: Number.NEGATIVE_INFINITY,
  clockRenderedAtRest: true,
  clockRenderCount: 0,
  lastRelease: Number.NEGATIVE_INFINITY,
  releaseTimer: 0,
  beatTimer: 0,
  lastBeat: Number.NEGATIVE_INFINITY,
  demoEnabled: false,
  demoCycle: -1,
  audioUrl: null,
  audioLoaded: true,
  audioName: "Award Tour",
  audioSourceKind: "bundled",
  audioContext: null,
  audioSource: null,
  analyser: null,
  spectrum: null,
  lastAudioSample: Number.NEGATIVE_INFINITY,
  audioTargets: { bass: 0, mid: 0, treble: 0 },
  bands: { bass: 0, mid: 0, treble: 0 },
  trail: [],
  canvasWidth: 0,
  canvasHeight: 0,
  lastAnnouncement: "",
};

function announce(message) {
  if (!message || message === state.lastAnnouncement) return;
  state.lastAnnouncement = message;
  liveStatus.textContent = message;
}

function buildPortraitGrid() {
  PORTRAIT_CROPS.forEach((crop, index) => {
    const tile = document.createElement("span");
    const face = document.createElement("span");
    const image = document.createElement("img");
    const x = (crop.x + crop.width / 2) / COVER_SIZE;
    const y = (crop.y + crop.height / 2) / COVER_SIZE;

    tile.className = "portrait-tile";
    tile.dataset.portraitId = crop.id;
    tile.style.setProperty("--portrait-left", `${(crop.x / COVER_SIZE) * 100}%`);
    tile.style.setProperty("--portrait-top", `${(crop.y / COVER_SIZE) * 100}%`);
    tile.style.setProperty("--portrait-width", `${(crop.width / COVER_SIZE) * 100}%`);
    tile.style.setProperty("--portrait-height", `${(crop.height / COVER_SIZE) * 100}%`);
    tile.style.setProperty("--portrait-image-width", `${(COVER_SIZE / crop.width) * 100}%`);
    tile.style.setProperty("--portrait-image-height", `${(COVER_SIZE / crop.height) * 100}%`);
    tile.style.setProperty("--portrait-image-left", `${(-crop.x / crop.width) * 100}%`);
    tile.style.setProperty("--portrait-image-top", `${(-crop.y / crop.height) * 100}%`);

    face.className = "portrait-face";
    image.src = "assets/registered-layers/midnight-clean-plate.png";
    image.alt = "";
    image.width = COVER_SIZE;
    image.height = COVER_SIZE;
    image.draggable = false;
    image.setAttribute("aria-hidden", "true");
    face.append(image);
    tile.append(face);
    portraitGrid.append(tile);
    portraits.push({
      element: tile,
      face,
      x,
      y,
      index,
      lift: 0,
      liftVelocity: 0,
      previousProximity: 0,
      lastImpulse: Number.NEGATIVE_INFINITY,
    });
  });
}

function clockPointAt(distance) {
  const position = ((distance % CLOCK_PERIMETER) + CLOCK_PERIMETER) % CLOCK_PERIMETER;
  const start = CLOCK_CENTER_START;
  const end = start + CLOCK_EDGE_SPAN;

  if (position <= CLOCK_EDGE_SPAN) {
    return { x: start + position, y: start, normalX: 0, normalY: 1 };
  }
  if (position <= CLOCK_EDGE_SPAN * 2) {
    return {
      x: end,
      y: start + position - CLOCK_EDGE_SPAN,
      normalX: -1,
      normalY: 0,
    };
  }
  if (position <= CLOCK_EDGE_SPAN * 3) {
    return {
      x: end - (position - CLOCK_EDGE_SPAN * 2),
      y: end,
      normalX: 0,
      normalY: -1,
    };
  }
  return {
    x: start,
    y: end - (position - CLOCK_EDGE_SPAN * 3),
    normalX: 1,
    normalY: 0,
  };
}

function addClock({ sheetRow, sheetColumn, baseDistance }) {
  const element = document.createElement("span");
  const index = clocks.length;
  const restingPoint = clockPointAt(baseDistance);
  element.className = "frame-clock";
  element.dataset.clockIndex = String(index);
  element.style.left = `${(restingPoint.x / COVER_SIZE) * 100}%`;
  element.style.top = `${(restingPoint.y / COVER_SIZE) * 100}%`;
  element.style.backgroundPosition = `${(sheetColumn / (CLOCK_COUNT_PER_EDGE - 1)) * 100}% ${(sheetRow / 3) * 100}%`;
  clockField.append(element);
  clocks.push({
    element,
    baseDistance,
    restingPoint,
    index,
    phase: index * 0.91 + sheetRow * 0.63,
    travel: 14 + (index % 6) * 4.2,
    travelSpeed: 0.00072 + (index % 5) * 0.00007,
    scaleSpeed: 0.00145 + (index % 4) * 0.00012,
    scaleAmplitude: index % 4 === 0 ? 0.24 : index % 7 === 0 ? 0.15 : 0.045,
  });
}

function buildClockField() {
  for (let index = 0; index < CLOCK_COUNT_PER_EDGE; index += 1) {
    addClock({
      sheetRow: 0,
      sheetColumn: index,
      baseDistance: index * CLOCK_TILE_SIZE,
    });
  }
  for (let index = 1; index < CLOCK_COUNT_PER_EDGE; index += 1) {
    addClock({
      sheetRow: 1,
      sheetColumn: index,
      baseDistance: CLOCK_EDGE_SPAN + index * CLOCK_TILE_SIZE,
    });
  }
  for (let index = CLOCK_COUNT_PER_EDGE - 2; index >= 0; index -= 1) {
    addClock({
      sheetRow: 2,
      sheetColumn: index,
      baseDistance:
        CLOCK_EDGE_SPAN * 2 +
        (CLOCK_COUNT_PER_EDGE - 1 - index) * CLOCK_TILE_SIZE,
    });
  }
  for (let index = CLOCK_COUNT_PER_EDGE - 2; index >= 1; index -= 1) {
    addClock({
      sheetRow: 3,
      sheetColumn: index,
      baseDistance:
        CLOCK_EDGE_SPAN * 3 +
        (CLOCK_COUNT_PER_EDGE - 1 - index) * CLOCK_TILE_SIZE,
    });
  }
  stage.dataset.clockCount = String(clocks.length);
  stage.dataset.clockRenderCount = String(state.clockRenderCount);
}

function clockMotionActive() {
  return state.clockPalmActive || state.manualPalmOpen;
}

function updateClockPreviewButton() {
  releaseButton.setAttribute("aria-pressed", String(state.manualPalmOpen));
  releaseButton.textContent = state.manualPalmOpen
    ? "Return clocks to frame"
    : "Preview open-palm clocks";
}

function setManualClockPreview(active) {
  state.manualPalmOpen = Boolean(active);
  updateClockPreviewButton();
  announce(
    state.manualPalmOpen
      ? "Open-palm preview is holding the frame clocks in motion."
      : "The frame clocks are returning to their original positions.",
  );
}

function updateClocks(timestamp) {
  const target = clockMotionActive() && !reducedMotion.matches ? 1 : 0;
  const easing = target > state.clockMotion ? 0.085 : 0.12;
  state.clockMotion += (target - state.clockMotion) * easing;
  if (Math.abs(target - state.clockMotion) < 0.001) state.clockMotion = target;
  const amount = state.clockMotion;

  stage.classList.toggle("is-palm-open", clockMotionActive());
  const clockMotionValue = amount.toFixed(3);
  if (stage.dataset.clockMotion !== clockMotionValue) {
    stage.dataset.clockMotion = clockMotionValue;
  }

  if (target === 0 && amount === 0) {
    if (state.clockRenderedAtRest) return;
    clocks.forEach((clock) => {
      clock.element.style.transform = "translate(-50%, -50%)";
    });
    state.clockRenderedAtRest = true;
    state.lastClockRender = timestamp;
    state.clockRenderCount += 1;
    stage.dataset.clockRenderCount = String(state.clockRenderCount);
    return;
  }

  state.clockRenderedAtRest = false;
  if (timestamp - state.lastClockRender < 32) return;
  state.lastClockRender = timestamp;
  const pixelsPerCoverUnit = state.canvasWidth / COVER_SIZE;

  clocks.forEach((clock) => {
    const travelWave = Math.sin(timestamp * clock.travelSpeed + clock.phase);
    const distance = clock.baseDistance + travelWave * clock.travel * amount;
    const point = clockPointAt(distance);
    const normalOffset =
      Math.sin(timestamp * 0.0011 + clock.phase * 1.7) * 2.8 * amount;
    const scaleWave = Math.sin(timestamp * clock.scaleSpeed + clock.phase * 1.31);
    const scale = clamp(
      1 + scaleWave * clock.scaleAmplitude * amount,
      0.76,
      1.28,
    );
    const rotation =
      Math.sin(timestamp * 0.001 + clock.phase * 0.72) * 5.5 * amount;
    const x = point.x + point.normalX * normalOffset;
    const y = point.y + point.normalY * normalOffset;
    const offsetX = (x - clock.restingPoint.x) * pixelsPerCoverUnit;
    const offsetY = (y - clock.restingPoint.y) * pixelsPerCoverUnit;

    clock.element.style.transform =
      `translate(-50%, -50%) translate(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px) ` +
      `rotate(${rotation.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
  });
  state.clockRenderCount += 1;
  stage.dataset.clockRenderCount = String(state.clockRenderCount);
}

function resizeStage() {
  const bounds = stage.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  state.canvasWidth = bounds.width;
  state.canvasHeight = bounds.height;
  trailCanvas.width = Math.max(1, Math.round(bounds.width * ratio));
  trailCanvas.height = Math.max(1, Math.round(bounds.height * ratio));
  trailContext.setTransform(ratio, 0, 0, ratio, 0, 0);

  const burstDistance = bounds.width * 0.19;
  portraits.forEach((portrait) => {
    const dx = portrait.x - 0.5;
    const dy = portrait.y - 0.5;
    portrait.element.style.setProperty("--burst-x", `${dx * burstDistance * 2}px`);
    portrait.element.style.setProperty("--burst-y", `${dy * burstDistance * 2}px`);
    portrait.element.style.setProperty(
      "--burst-rotation",
      `${(portrait.index % 2 ? 1 : -1) * (4 + (portrait.index % 5) * 1.5)}deg`,
    );
  });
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

function updatePointerModeUi() {
  const pointerMode = state.mode === "pointer";
  usePointerButton.setAttribute("aria-pressed", String(pointerMode));
  startCameraButton.setAttribute("aria-pressed", String(!pointerMode));
  startCameraButton.textContent = pointerMode ? "Start hand tracking" : "Stop hand tracking";
  startCameraButton.disabled = false;
  trackingDot.classList.toggle("is-active", !pointerMode);
  trackingDot.classList.remove("is-loading");
  modeLabel.textContent = pointerMode ? "Pointer signal" : "Hand signal";
  instructions.textContent = pointerMode
    ? "Sweep to lift portraits and move the figure. Press and drag to compress the printed album title. Use the open-palm preview to move the frame clocks."
    : "Sweep your index fingertip to lift portraits and move the figure. Pinch to compress the printed album title. Open your palm to move the frame clocks; close it to return them.";
}

function stopTrackingLoop() {
  state.trackingActive = false;
  if (state.trackingCallback && video.cancelVideoFrameCallback) {
    video.cancelVideoFrameCallback(state.trackingCallback);
  }
  cancelAnimationFrame(state.trackingRaf);
  state.trackingCallback = 0;
  state.trackingRaf = 0;
}

function stopCamera({ keepStatus = false } = {}) {
  stopTrackingLoop();
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  video.srcObject = null;
  if (state.tracker) {
    state.tracker.close();
    state.tracker = null;
  }
  state.handVisible = false;
  state.openPalm = false;
  state.clockPalmActive = false;
  state.pinching = false;
  if (!keepStatus) updatePointerModeUi();
}

function usePointerMode(message = "Pointer mode is ready.") {
  stopCamera({ keepStatus: true });
  state.mode = "pointer";
  state.lastInteraction = performance.now();
  updatePointerModeUi();
  announce(message);
}

function scheduleTrackingFrame() {
  if (!state.trackingActive || document.hidden) return;
  state.trackingRaf = requestAnimationFrame(processTrackingFrame);
}

function handleTrackedHand(landmarks, timestamp) {
  const fingertip = pointFromLandmark(landmarks[8], true);
  const pinch = detectPinch(landmarks, { previous: state.pinching });
  const palm = detectOpenPalm(landmarks, { previous: state.openPalm });
  const wasVisible = state.handVisible;
  const wasClockPalmActive = state.clockPalmActive;

  state.target.x = fingertip.x;
  state.target.y = fingertip.y;
  state.handVisible = true;
  state.lastHandSeen = timestamp;
  state.openPalm = palm.isOpen;
  state.pinching = palm.isOpen ? false : pinch.isPinching;

  if (!wasVisible) announce("Hand detected. Move, pinch, or open your palm.");

  if (state.openPalm && !wasClockPalmActive) {
    state.clockPalmActive = true;
    announce("Open palm detected. The frame clocks will stay in motion until you close your palm.");
  } else if (
    wasClockPalmActive &&
    !state.openPalm &&
    palm.extendedCount <= 1 &&
    palm.score < 0.5
  ) {
    state.clockPalmActive = false;
    announce("Closed palm detected. The frame clocks are returning to the cover.");
  }
}

function processTrackingFrame(timestamp) {
  if (!state.trackingActive) return;
  state.lastTrackingFrame = timestamp;
  state.trackingFrameCount += 1;

  if (
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.currentTime !== state.lastVideoTime &&
    timestamp - state.lastInference >= 50
  ) {
    state.lastVideoTime = video.currentTime;
    state.lastInference = timestamp;
    state.inferenceCount += 1;
    try {
      const result = state.tracker.detectForVideo(video, timestamp);
      if (result.landmarks?.[0]) {
        state.handFrameCount += 1;
        handleTrackedHand(result.landmarks[0], timestamp);
      } else if (timestamp - state.lastHandSeen > 480) {
        if (state.handVisible) announce("No hand detected. Hold one hand inside the camera view.");
        state.handVisible = false;
        state.pinching = false;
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
    baseOptions: {
      modelAssetPath: HAND_MODEL,
      delegate: "GPU",
    },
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
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });
    state.stream = stream;
    state.mode = "camera";
    state.handVisible = false;
    state.lastHandSeen = performance.now();
    video.srcObject = stream;
    await video.play();
    state.lastVideoTime = -1;
    state.lastInference = 0;
    state.lastTrackingFrame = 0;
    state.trackingFrameCount = 0;
    state.inferenceCount = 0;
    state.handFrameCount = 0;
    state.motion.previousX = state.point.x;
    state.motion.previousY = state.point.y;
    state.motion.lastTimestamp = 0;
    state.motion.speed = 0;
    state.trackingActive = true;
    updatePointerModeUi();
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

function updateDemoButton() {
  demoToggle.setAttribute("aria-pressed", String(state.demoEnabled));
  demoToggle.textContent = state.demoEnabled ? "Demo pulse on" : "Demo pulse off";
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

function updateLoadedAudioStatus() {
  if (!state.audioLoaded) return;
  const duration = formatDuration(audioElement.duration);
  const durationText = duration ? ` (${duration})` : "";
  fileStatus.textContent = state.audioSourceKind === "bundled"
    ? `Award Tour is loaded${durationText}. Select Play audio to begin.`
    : `${state.audioName} is ready${durationText}. The file stays on this device.`;
}

async function setupAudioGraph() {
  if (!state.audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    state.audioContext = new AudioContextClass();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 1024;
    state.analyser.smoothingTimeConstant = 0.78;
    state.spectrum = new Uint8Array(state.analyser.frequencyBinCount);
    state.audioSource = state.audioContext.createMediaElementSource(audioElement);
    state.audioSource.connect(state.analyser);
    state.analyser.connect(state.audioContext.destination);
  }

  if (state.audioContext.state === "suspended") {
    await state.audioContext.resume();
  }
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
  updateLoadedAudioStatus();
  audioLabel.textContent = "Award Tour ready";
  beatDetector.reset();
  updateDemoButton();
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
    ? "Audio signal live"
    : state.audioLoaded
      ? "Award Tour ready"
      : state.demoEnabled
        ? "Demo pulse"
        : "Audio off";

  if (state.audioLoaded) {
    const displayName = state.audioSourceKind === "bundled" ? "Award Tour" : state.audioName;
    if (playing) {
      fileStatus.textContent = `${displayName} is playing and driving the cover.`;
    } else if (audioElement.ended) {
      fileStatus.textContent = `${displayName} ended. Select Play audio to replay.`;
    } else if (audioElement.currentTime > 0) {
      fileStatus.textContent = `${displayName} is paused at ${formatDuration(audioElement.currentTime)}. Select Play audio to continue.`;
    } else {
      updateLoadedAudioStatus();
    }
  }
}

function toggleDemo() {
  state.demoEnabled = !state.demoEnabled;
  state.demoCycle = -1;
  beatDetector.reset();
  updateDemoButton();
  updateAudioUi();
  announce(state.demoEnabled ? "Generated demo pulse is on." : "Generated demo pulse is off.");
}

function analyzeAudio(timestamp) {
  let targetBass = 0;
  let targetMid = 0;
  let targetTreble = 0;
  let beat = false;

  if (state.analyser && state.audioLoaded && !audioElement.paused) {
    if (timestamp - state.lastAudioSample >= 32) {
      state.lastAudioSample = timestamp;
      state.analyser.getByteFrequencyData(state.spectrum);
      const sampleRate = state.audioContext.sampleRate;
      const fftSize = state.analyser.fftSize;
      state.audioTargets.bass = frequencyRangeAverage(
        state.spectrum,
        sampleRate,
        fftSize,
        40,
        170,
      );
      state.audioTargets.mid = frequencyRangeAverage(
        state.spectrum,
        sampleRate,
        fftSize,
        170,
        2200,
      );
      state.audioTargets.treble = frequencyRangeAverage(
        state.spectrum,
        sampleRate,
        fftSize,
        2200,
        9000,
      );
      beat = beatDetector.update(state.audioTargets.bass, timestamp).isBeat;
    }
    targetBass = state.audioTargets.bass;
    targetMid = state.audioTargets.mid;
    targetTreble = state.audioTargets.treble;
  } else if (state.demoEnabled) {
    const seconds = timestamp / 1000;
    const cycle = Math.floor(seconds * 1.72);
    const phase = (seconds * 1.72) % 1;
    const pulse = Math.exp(-phase * 8.5);
    targetBass = 0.12 + pulse * 0.68;
    targetMid = 0.15 + (Math.sin(seconds * 3.1) * 0.5 + 0.5) * 0.24;
    targetTreble = 0.1 + (Math.sin(seconds * 10.4 + 1.2) * 0.5 + 0.5) * 0.23;
    if (cycle !== state.demoCycle) {
      state.demoCycle = cycle;
      beat = true;
    }
  } else {
    state.audioTargets.bass = 0;
    state.audioTargets.mid = 0;
    state.audioTargets.treble = 0;
    state.lastAudioSample = Number.NEGATIVE_INFINITY;
  }

  const smoothing = reducedMotion.matches ? 0.28 : 0.16;
  state.bands.bass += (targetBass - state.bands.bass) * smoothing;
  state.bands.mid += (targetMid - state.bands.mid) * smoothing;
  state.bands.treble += (targetTreble - state.bands.treble) * smoothing;

  if (beat) triggerBeat(timestamp);
}

function triggerBeat(timestamp) {
  if (timestamp - state.lastBeat < 120) return;
  state.lastBeat = timestamp;
  stage.classList.add("is-beat");
  clearTimeout(state.beatTimer);
  state.beatTimer = window.setTimeout(() => {
    stage.classList.remove("is-beat");
  }, 105);
}

function resetPortraitMotion() {
  portraits.forEach((portrait) => {
    portrait.lift = 0;
    portrait.liftVelocity = 0;
    portrait.previousProximity = 0;
    portrait.element.style.setProperty("--tile-x", "0px");
    portrait.element.style.setProperty("--tile-y", "0px");
    portrait.element.style.setProperty("--tile-rotation", "0deg");
    portrait.element.style.setProperty("--tile-opacity", "0");
  });
}

function triggerRelease(source = "Release") {
  const now = performance.now();
  if (now - state.lastRelease < 760 && stage.classList.contains("is-releasing")) return;
  state.lastRelease = now;
  resetPortraitMotion();
  stage.classList.remove("is-releasing");
  void stage.offsetWidth;
  stage.classList.add("is-releasing");
  gestureLabel.textContent = `${source} / full cover field`;
  clearTimeout(state.releaseTimer);
  state.releaseTimer = window.setTimeout(() => {
    stage.classList.remove("is-releasing");
  }, 820);
  announce(`${source} released the full cover field.`);
}

function activeInteraction(timestamp) {
  if (state.mode === "camera") return state.handVisible && timestamp - state.lastHandSeen < 520;
  return timestamp - state.lastInteraction < 880;
}

function updateHandMotion(timestamp, active) {
  const motion = state.motion;
  const elapsed = motion.lastTimestamp
    ? clamp((timestamp - motion.lastTimestamp) / 1000, 1 / 120, 0.05)
    : 1 / 60;
  const rawSpeed =
    Math.hypot(
      state.point.x - motion.previousX,
      state.point.y - motion.previousY,
    ) / elapsed;
  const targetSpeed =
    active && !reducedMotion.matches
      ? clamp((rawSpeed - 0.04) / 1.15)
      : 0;
  const speedEase = reducedMotion.matches ? 1 : 0.25;

  motion.speed += (targetSpeed - motion.speed) * speedEase;
  motion.previousX = state.point.x;
  motion.previousY = state.point.y;
  motion.lastTimestamp = timestamp;
  motion.delta = elapsed;
  stage.dataset.handSpeed = motion.speed.toFixed(3);
}

function updatePortraits(timestamp, active) {
  const stageScale = Math.max(0.42, state.canvasWidth / 960);
  const maxLift = 10 * stageScale;
  const motion = state.motion;
  const releasing = stage.classList.contains("is-releasing");
  let activePortraits = 0;
  let strongestLift = 0;

  portraits.forEach((portrait) => {
    const dx = portrait.x - state.point.x;
    const dy = portrait.y - state.point.y;
    const distance = Math.hypot(dx, dy);
    const rawProximity = active ? clamp(1 - distance / 0.29) : 0;
    const proximity = rawProximity * rawProximity * (3 - 2 * rawProximity);
    const approaching = proximity - portrait.previousProximity;

    if (reducedMotion.matches || releasing) {
      portrait.lift = 0;
      portrait.liftVelocity = 0;
    } else {
      if (
        active &&
        !state.pinching &&
        motion.speed > 0.045 &&
        proximity > 0.07 &&
        (approaching > 0.022 || timestamp - portrait.lastImpulse > 220)
      ) {
        const impulse = (58 + motion.speed * 112) * proximity * stageScale;
        portrait.liftVelocity = Math.min(portrait.liftVelocity, -impulse);
        portrait.lastImpulse = timestamp;
      }

      portrait.liftVelocity +=
        (-portrait.lift * 110 - portrait.liftVelocity * 13) * motion.delta;
      portrait.lift += portrait.liftVelocity * motion.delta;

      if (portrait.lift > 0) {
        portrait.lift = 0;
        portrait.liftVelocity = 0;
      } else {
        portrait.lift = Math.max(-maxLift, portrait.lift);
      }
    }

    const liftRatio = clamp(-portrait.lift / Math.max(maxLift, 1));
    const motionAmount = reducedMotion.matches || releasing ? 0 : 1;
    const horizontalDrift =
      (dx / Math.max(distance, 0.03)) *
      proximity *
      motion.speed *
      1.2 *
      stageScale *
      motionAmount;
    const horizontal = horizontalDrift;
    const vertical = portrait.lift;
    const rotation =
      (portrait.index % 2 ? 1 : -1) * liftRatio * 1.15 * motionAmount;
    const scale = 1 + liftRatio * 0.03 * motionAmount;
    const brightness = 1 + proximity * 0.025 + liftRatio * 0.07;
    const contrast = 1 + liftRatio * 0.045;
    const opacity = clamp(liftRatio * 0.54 + proximity * motion.speed * 0.12, 0, 0.6);

    if (liftRatio > 0.08) activePortraits += 1;
    strongestLift = Math.max(strongestLift, -portrait.lift);
    portrait.previousProximity = releasing ? 0 : proximity;
    portrait.element.style.zIndex = String(10 + Math.round(liftRatio * 90));
    portrait.element.style.setProperty("--proximity", proximity.toFixed(3));
    portrait.element.style.setProperty("--tile-x", `${horizontal.toFixed(2)}px`);
    portrait.element.style.setProperty("--tile-y", `${vertical.toFixed(2)}px`);
    portrait.element.style.setProperty(
      "--tile-rotation",
      `${rotation.toFixed(2)}deg`,
    );
    portrait.element.style.setProperty("--tile-scale", scale.toFixed(3));
    portrait.element.style.setProperty("--tile-opacity", opacity.toFixed(3));
    portrait.element.style.setProperty("--tile-brightness", brightness.toFixed(3));
    portrait.element.style.setProperty("--tile-contrast", contrast.toFixed(3));
    portrait.element.style.setProperty("--shadow-opacity", (liftRatio * 0.28).toFixed(3));
  });

  stage.dataset.activePortraits = String(activePortraits);
  stage.dataset.maxPortraitLift = strongestLift.toFixed(2);
}

function updateCoverLayers(timestamp, active) {
  const motionAmount = reducedMotion.matches ? 0 : 1;
  const pinchAmount = state.pinching && active && !reducedMotion.matches ? 1 : 0;
  const handInfluence = active && !state.pinching
    ? clamp(0.28 + state.motion.speed * 0.72)
    : 0;
  const beatAge = timestamp - state.lastBeat;
  const beatPulse = !reducedMotion.matches && beatAge >= 0 && beatAge < 280
    ? Math.exp(-beatAge / 78)
    : 0;

  const figureX = (state.point.x - 0.5) * 5 * handInfluence * motionAmount;
  const figureY =
    (state.point.y - 0.5) * 3 * handInfluence * motionAmount;
  const figureScale = 1;
  const plateY =
    (state.bands.bass * 9 + beatPulse * 5) * motionAmount;
  const plateScale = clamp(
    1 + state.bands.bass * 0.045 * motionAmount + beatPulse * 0.05,
    1,
    1.07,
  );
  const plateRotation =
    Math.sin(timestamp * 0.0024) * state.bands.mid * 0.42 * motionAmount;
  const artistX =
    Math.sin(timestamp * 0.0037) * state.bands.mid * 4.5 * motionAmount;
  const artistY =
    -(state.bands.bass * 14 + beatPulse * 7) * motionAmount;
  const artistRotation =
    Math.sin(timestamp * 0.003) * state.bands.mid * 1.05 * motionAmount;
  const artistScaleX = clamp(
    1 + state.bands.bass * 0.09 * motionAmount + beatPulse * 0.07,
    1,
    1.12,
  );
  const artistScaleY = clamp(
    1 + state.bands.bass * 0.045 * motionAmount + beatPulse * 0.045,
    1,
    1.085,
  );
  const printedTitleX =
    (state.point.x - 0.5) * 2.4 * handInfluence * motionAmount;
  const printedTitleY =
    (state.point.y - 0.5) * 1.6 * handInfluence * motionAmount;
  const printedTitleScaleX = clamp(
    1 - pinchAmount * 0.24,
    0.72,
    1,
  );
  const printedTitleScaleY = clamp(
    1 - pinchAmount * 0.08,
    0.9,
    1,
  );

  stage.style.setProperty("--figure-x", `${figureX.toFixed(2)}px`);
  stage.style.setProperty("--figure-y", `${figureY.toFixed(2)}px`);
  stage.style.setProperty("--figure-scale", figureScale.toFixed(3));
  stage.style.setProperty("--plate-y", `${plateY.toFixed(2)}px`);
  stage.style.setProperty("--plate-scale", plateScale.toFixed(3));
  stage.style.setProperty("--plate-rotation", `${plateRotation.toFixed(2)}deg`);
  stage.style.setProperty("--artist-type-x", `${artistX.toFixed(2)}px`);
  stage.style.setProperty("--artist-type-y", `${artistY.toFixed(2)}px`);
  stage.style.setProperty("--artist-type-rotation", `${artistRotation.toFixed(2)}deg`);
  stage.style.setProperty("--artist-type-scale-x", artistScaleX.toFixed(3));
  stage.style.setProperty("--artist-type-scale-y", artistScaleY.toFixed(3));
  stage.style.setProperty("--printed-title-x", `${printedTitleX.toFixed(2)}px`);
  stage.style.setProperty("--printed-title-y", `${printedTitleY.toFixed(2)}px`);
  stage.style.setProperty("--printed-title-scale-x", printedTitleScaleX.toFixed(3));
  stage.style.setProperty("--printed-title-scale-y", printedTitleScaleY.toFixed(3));
  stage.dataset.artScaleX = printedTitleScaleX.toFixed(3);
  stage.dataset.coverTitleScaleX = printedTitleScaleX.toFixed(3);
  stage.dataset.coverTitleScaleY = printedTitleScaleY.toFixed(3);
  stage.dataset.figureX = figureX.toFixed(2);
  stage.dataset.figureY = figureY.toFixed(2);
  stage.dataset.figureScale = figureScale.toFixed(3);
  stage.dataset.plateScale = plateScale.toFixed(3);
  stage.dataset.plateY = plateY.toFixed(2);
  stage.dataset.artistTypeScaleX = artistScaleX.toFixed(3);
  stage.dataset.artistTypeY = artistY.toFixed(2);
}

function addTrailPoint(active) {
  if (!active || reducedMotion.matches) return;
  const previous = state.trail.at(-1);
  const point = {
    x: state.point.x * state.canvasWidth,
    y: state.point.y * state.canvasHeight,
    life: 1,
    pinching: state.pinching,
  };
  if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > 2.5) {
    state.trail.push(point);
    if (state.trail.length > 28) state.trail.shift();
  }
}

function drawTrail(active) {
  trailContext.clearRect(0, 0, state.canvasWidth, state.canvasHeight);
  if (!active || reducedMotion.matches || state.trail.length < 2) {
    if (!active) state.trail.length = 0;
    return;
  }

  for (let index = 1; index < state.trail.length; index += 1) {
    const previous = state.trail[index - 1];
    const point = state.trail[index];
    point.life *= 0.92;
    trailContext.beginPath();
    trailContext.moveTo(previous.x, previous.y);
    trailContext.lineTo(point.x, point.y);
    trailContext.strokeStyle = point.pinching
      ? `rgba(239, 63, 56, ${point.life * 0.62})`
      : `rgba(53, 212, 106, ${point.life * 0.48})`;
    trailContext.lineWidth = 1 + point.life * 2;
    trailContext.stroke();
  }

  state.trail = state.trail.filter((point) => point.life > 0.06);
}

function updateGestureUi(active) {
  stage.classList.toggle("is-idle", !active);
  stage.classList.toggle("is-pinching", active && state.pinching);
  if (stage.classList.contains("is-releasing")) return;
  if (clockMotionActive()) {
    gestureLabel.textContent = state.clockPalmActive
      ? "Open palm / frame clocks in motion"
      : "Open-palm preview / frame clocks in motion";
    return;
  }
  gestureLabel.textContent = !active
    ? state.mode === "camera"
      ? "Show one hand"
      : "Move into the signal"
    : state.pinching
      ? "Pinch / compress printed title"
      : state.mode === "camera"
        ? "Track / portraits + figure"
        : "Move / portraits + figure";
}

function render(timestamp) {
  analyzeAudio(timestamp);

  const smoothing = reducedMotion.matches ? 0.42 : 0.24;
  state.point.x += (state.target.x - state.point.x) * smoothing;
  state.point.y += (state.target.y - state.point.y) * smoothing;
  const active = activeInteraction(timestamp);
  updateHandMotion(timestamp, active);

  stage.style.setProperty("--hand-x", `${(state.point.x * 100).toFixed(2)}%`);
  stage.style.setProperty("--hand-y", `${(state.point.y * 100).toFixed(2)}%`);
  stage.style.setProperty("--bass", state.bands.bass.toFixed(3));
  stage.style.setProperty("--mid", state.bands.mid.toFixed(3));
  stage.style.setProperty("--treble", state.bands.treble.toFixed(3));
  stage.style.setProperty(
    "--signal-strength",
    (active ? clamp(0.24 + state.motion.speed * 0.72, 0.24, 0.78) : 0).toFixed(3),
  );
  stage.style.setProperty(
    "--cover-scale",
    "1",
  );
  stage.style.setProperty("--art-x", "0px");
  stage.style.setProperty("--art-y", "0px");
  stage.style.setProperty("--art-rotation", "0deg");
  stage.style.setProperty("--art-scale-x", "1");
  stage.style.setProperty("--art-scale-y", "1");
  stage.style.setProperty("--cover-saturation", (1 + state.bands.bass * 0.08).toFixed(3));
  stage.style.setProperty("--cover-contrast", (1 + state.bands.treble * 0.05).toFixed(3));
  stage.style.setProperty("--grain-opacity", (0.08 + state.bands.treble * 0.22).toFixed(3));
  handCursor.hidden = false;

  updatePortraits(timestamp, active);
  updateCoverLayers(timestamp, active);
  updateClocks(timestamp);
  updateGestureUi(active);
  state.trail.length = 0;

  requestAnimationFrame(render);
}

stage.addEventListener("pointerenter", (event) => {
  setPointerTarget(normalizedPointer(event));
});

stage.addEventListener("pointermove", (event) => {
  setPointerTarget(normalizedPointer(event));
});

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
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "Enter", "Shift"].includes(event.key)) {
    event.preventDefault();
  }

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
releaseButton.addEventListener("click", () => {
  setManualClockPreview(!state.manualPalmOpen);
});

audioElement.addEventListener("play", () => {
  updateAudioUi();
  announce("Audio is playing and driving the cover.");
});

audioElement.addEventListener("pause", () => {
  updateAudioUi();
  if (state.audioLoaded && audioElement.currentTime > 0 && !audioElement.ended) {
    announce("Audio paused.");
  }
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
  fileStatus.textContent = "The audio could not load. Choose another audio file or use the demo pulse.";
  updateDemoButton();
  updateAudioUi();
  announce("The audio could not load. The generated demo pulse is available.");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!audioElement.paused) audioElement.pause();
    stopTrackingLoop();
  } else if (state.mode === "camera" && state.tracker && state.stream) {
    state.lastVideoTime = -1;
    state.lastInference = 0;
    state.trackingActive = true;
    scheduleTrackingFrame();
  }
});

window.addEventListener("pagehide", () => {
  stopCamera({ keepStatus: true });
  if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
  state.audioContext?.close();
});

new ResizeObserver(resizeStage).observe(stage);

buildPortraitGrid();
buildClockField();
resizeStage();
updatePointerModeUi();
updateDemoButton();
updateClockPreviewButton();
updateAudioUi();
updateLoadedAudioStatus();
requestAnimationFrame(render);

window.__midnightMarauders = {
  getState() {
    return {
      mode: state.mode,
      trackingActive: state.trackingActive,
      handVisible: state.handVisible,
      openPalm: state.openPalm,
      pinching: state.pinching,
      clockPalmActive: state.clockPalmActive,
      manualPalmOpen: state.manualPalmOpen,
      clockMotion: state.clockMotion,
      clockCount: clocks.length,
      clockRenderCount: state.clockRenderCount,
      audioLoaded: state.audioLoaded,
      audioPlaying: state.audioLoaded && !audioElement.paused,
      demoEnabled: state.demoEnabled,
      bands: { ...state.bands },
      handSpeed: state.motion.speed,
      point: { ...state.point },
      target: { ...state.target },
      trackingHeartbeat: {
        lastFrame: state.lastTrackingFrame,
        callbacks: state.trackingFrameCount,
        inferences: state.inferenceCount,
        hands: state.handFrameCount,
      },
      activePortraits: Number(stage.dataset.activePortraits || 0),
      maxPortraitLift: Number(stage.dataset.maxPortraitLift || 0),
      artScaleX: Number(stage.dataset.artScaleX || 1),
      coverTitleScaleX: Number(stage.dataset.coverTitleScaleX || 1),
      coverTitleScaleY: Number(stage.dataset.coverTitleScaleY || 1),
      figureX: Number(stage.dataset.figureX || 0),
      figureY: Number(stage.dataset.figureY || 0),
      figureScale: Number(stage.dataset.figureScale || 1),
      plateScale: Number(stage.dataset.plateScale || 1),
      plateY: Number(stage.dataset.plateY || 0),
      artistTypeScaleX: Number(stage.dataset.artistTypeScaleX || 1),
      artistTypeY: Number(stage.dataset.artistTypeY || 0),
      registeredLayers: {
        cleanPlate: Boolean(cleanPlate),
        figure: Boolean(figureLayer),
        artistType: Boolean(artistTypeLayer),
        albumType: Boolean(albumTypeLayer),
      },
    };
  },
  triggerRelease,
  setClockPreview: setManualClockPreview,
  usePointerMode,
};

if (trackingTestMode) {
  let trackingTestTimestamp = performance.now();
  Object.assign(window.__midnightMarauders, {
    injectHand(landmarks, timestamp = performance.now()) {
      state.mode = "camera";
      state.trackingActive = true;
      state.handFrameCount += 1;
      trackingTestTimestamp = Math.max(trackingTestTimestamp, timestamp) + 1000 / 60;
      handleTrackedHand(landmarks, trackingTestTimestamp);
      updatePointerModeUi();
    },
    stepTestFrames(count = 1) {
      trackingTestTimestamp = Math.max(trackingTestTimestamp, performance.now());
      for (let index = 0; index < count; index += 1) {
        trackingTestTimestamp += 1000 / 60;
        analyzeAudio(trackingTestTimestamp);
        state.point.x += (state.target.x - state.point.x) * 0.24;
        state.point.y += (state.target.y - state.point.y) * 0.24;
        const active = activeInteraction(trackingTestTimestamp);
        updateHandMotion(trackingTestTimestamp, active);
        updateCoverLayers(trackingTestTimestamp, active);
        updateClocks(trackingTestTimestamp);
        updateGestureUi(active);
      }
      return window.__midnightMarauders.getState();
    },
    clearInjectedHand() {
      state.trackingActive = false;
      state.handVisible = false;
      state.openPalm = false;
      state.clockPalmActive = false;
      state.pinching = false;
      state.mode = "pointer";
      updatePointerModeUi();
    },
  });
}
