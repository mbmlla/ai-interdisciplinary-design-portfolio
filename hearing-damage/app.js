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

const stage = document.querySelector("[data-stage]");
const signalField = document.querySelector("[data-signal-field]");
const spectrumElement = document.querySelector("[data-spectrum]");
const video = document.querySelector("[data-video]");
const trailCanvas = document.querySelector("[data-trail]");
const trailContext = trailCanvas.getContext("2d");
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

const beatDetector = new AdaptiveBeatDetector({ cooldown: 320, sensitivity: 1.3 });
const signalSlices = [];
const titleLetters = [];
const spectrumBars = [];
const SLICE_COUNT = 24;
const SPECTRUM_COUNT = 34;
const HAND_LINE_MOTION_SCALE = 0.8;

const state = {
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
  point: { x: 0.5, y: 0.52 },
  target: { x: 0.5, y: 0.52 },
  motion: {
    previousX: 0.5,
    previousY: 0.52,
    lastTimestamp: 0,
    velocityX: 0,
    velocityY: 0,
    speed: 0,
    strength: 0,
    wakeX: 0.5,
    wakeY: 0.52,
  },
  lastInteraction: Number.NEGATIVE_INFINITY,
  lastMotionInput: Number.NEGATIVE_INFINITY,
  pinching: false,
  openPalm: false,
  lastRelease: Number.NEGATIVE_INFINITY,
  releaseTimer: 0,
  beatTimer: 0,
  lastBeat: Number.NEGATIVE_INFINITY,
  beatPulse: 0,
  beatCount: 0,
  beatLevel: 0,
  demoEnabled: false,
  demoCycle: -1,
  audioUrl: null,
  audioLoaded: true,
  audioName: "Hearing Damage",
  audioSourceKind: "bundled",
  audioContext: null,
  audioSource: null,
  analyser: null,
  spectrum: null,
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

function buildSignalField() {
  for (let index = 0; index < SLICE_COUNT; index += 1) {
    const slice = document.createElement("span");
    const normalizedY = 0.5 + ((index + 0.5) / SLICE_COUNT) * 0.5;
    slice.className = "signal-slice";
    slice.style.top = `${(index / SLICE_COUNT) * 100}%`;
    slice.style.setProperty("--slice-index", index);
    slice.style.setProperty("--ridge-offset", `${Math.sin(index * 1.7) * 8}%`);
    signalField.append(slice);
    signalSlices.push({ element: slice, index, y: normalizedY });
  }
}

function buildTitle() {
  document.querySelectorAll("[data-word]").forEach((word, wordIndex) => {
    const text = word.dataset.word;
    [...text].forEach((character, characterIndex) => {
      const letter = document.createElement("span");
      const x = 0.135 + ((characterIndex + 0.5) / text.length) * 0.73;
      letter.className = "title-letter";
      letter.textContent = character;
      letter.style.setProperty("--letter-index", titleLetters.length);
      word.append(letter);
      titleLetters.push({
        element: letter,
        index: titleLetters.length,
        x,
        y: wordIndex === 0 ? 0.45 : 0.535,
        wordIndex,
      });
    });
  });
}

function buildSpectrum() {
  for (let index = 0; index < SPECTRUM_COUNT; index += 1) {
    const bar = document.createElement("span");
    bar.className = "spectrum-bar";
    spectrumElement.append(bar);
    spectrumBars.push({ element: bar, index });
  }
}

function resizeStage() {
  const stageWidth = stage.clientWidth;
  const stageHeight = stage.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  state.canvasWidth = stageWidth;
  state.canvasHeight = stageHeight;
  trailCanvas.width = Math.max(1, Math.round(stageWidth * ratio));
  trailCanvas.height = Math.max(1, Math.round(stageHeight * ratio));
  trailContext.setTransform(ratio, 0, 0, ratio, 0, 0);

  signalSlices.forEach((slice) => {
    const side = slice.index % 2 === 0 ? -1 : 1;
    const distanceFromCenter = Math.abs(slice.y - 0.5);
    const fieldTop = stageHeight * 0.5;
    const fieldHeight = stageHeight * 0.5;
    const sliceTop = (slice.index / SLICE_COUNT) * fieldHeight;
    slice.element.style.setProperty("--slice-bg-size", `${stageWidth}px ${stageHeight}px`);
    slice.element.style.setProperty("--slice-bg-y", `${-(fieldTop + sliceTop)}px`);
    slice.element.style.setProperty(
      "--rupture-x",
      `${side * stageWidth * (0.28 + distanceFromCenter * 0.92)}px`,
    );
    slice.element.style.setProperty(
      "--rupture-y",
      `${(slice.y - 0.5) * stageHeight * 1.05}px`,
    );
    slice.element.style.setProperty(
      "--rupture-skew",
      `${side * (12 + (slice.index % 5) * 4)}deg`,
    );
  });

  titleLetters.forEach((letter) => {
    const dx = letter.x - 0.5;
    const dy = letter.y - 0.5;
    letter.element.style.setProperty("--release-x", `${dx * stageWidth * 1.35}px`);
    letter.element.style.setProperty("--release-y", `${dy * stageHeight * 1.8}px`);
    letter.element.style.setProperty(
      "--release-rotation",
      `${(letter.index % 2 === 0 ? -1 : 1) * (8 + letter.index * 1.8)}deg`,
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
  state.lastMotionInput = state.lastInteraction;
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
    ? "Move to push nearby white lines and leave a short elastic wake. Press and drag to compress only the lettering. Keyboard: arrows move, Enter or Shift compresses the text, and Space expands the lines."
    : "Move your index fingertip to repel nearby white lines and leave an elastic wake. Pinch to compress only the lettering. Hold your palm open to keep the white lines expanded, then close it to retract them.";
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

function setOpenPalmState(open) {
  const wasOpen = state.openPalm;
  state.openPalm = Boolean(open);
  stage.classList.toggle(
    "is-open-palm",
    state.mode === "camera" && state.openPalm,
  );

  if (state.openPalm && !wasOpen) {
    clearTimeout(state.releaseTimer);
    stage.classList.remove("is-releasing");
  }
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
  setOpenPalmState(false);
  state.pinching = false;
  if (!keepStatus) updatePointerModeUi();
}

function usePointerMode(message = "Pointer mode is ready.") {
  stopCamera({ keepStatus: true });
  state.mode = "pointer";
  state.lastInteraction = Number.NEGATIVE_INFINITY;
  state.lastMotionInput = Number.NEGATIVE_INFINITY;
  state.motion.velocityX = 0;
  state.motion.velocityY = 0;
  state.motion.speed = 0;
  state.motion.strength = 0;
  state.motion.wakeX = state.point.x;
  state.motion.wakeY = state.point.y;
  updatePointerModeUi();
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
  setOpenPalmState(palm.isOpen);
  state.pinching = palm.isOpen ? false : pinch.isPinching;

  if (!wasVisible) announce("Hand detected. Move, pinch, or open your palm.");

  if (state.openPalm && !wasOpen) {
    announce("Open palm detected. The white lines will stay expanded until your palm closes.");
  } else if (!state.openPalm && wasOpen) {
    announce("Palm closed. The white lines returned to the lower half of the cover.");
  }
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
        setOpenPalmState(false);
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
    ? `Hearing Damage is loaded${durationText}. Select Play audio to begin.`
    : `${state.audioName} is ready${durationText}. The file stays on this device.`;
}

async function setupAudioGraph() {
  if (!state.audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    state.audioContext = new AudioContextClass();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 2048;
    state.analyser.smoothingTimeConstant = 0.68;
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
  audioLabel.textContent = "Hearing Damage ready";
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
    : state.demoEnabled
      ? "Demo pulse"
      : state.audioLoaded
        ? "Hearing Damage ready"
        : "Audio off";

  if (state.audioLoaded) {
    const displayName = state.audioSourceKind === "bundled" ? "Hearing Damage" : state.audioName;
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
  if (state.demoEnabled && !audioElement.paused) audioElement.pause();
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
    state.analyser.getByteFrequencyData(state.spectrum);
    const sampleRate = state.audioContext.sampleRate;
    const fftSize = state.analyser.fftSize;
    targetBass = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 35, 155);
    targetMid = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 155, 2000);
    targetTreble = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 2000, 9500);
    const beatBass = frequencyRangeAverage(state.spectrum, sampleRate, fftSize, 45, 120);
    state.beatLevel = Math.pow(clamp((beatBass - 0.68) / 0.32), 2);
    beat = beatDetector.update(state.beatLevel, timestamp).isBeat;
  } else if (state.demoEnabled) {
    const seconds = timestamp / 1000;
    const cycle = Math.floor(seconds * 1.48);
    const phase = (seconds * 1.48) % 1;
    const pulse = Math.exp(-phase * 7.2);
    targetBass = 0.11 + pulse * 0.72;
    targetMid = 0.13 + (Math.sin(seconds * 2.7) * 0.5 + 0.5) * 0.3;
    targetTreble = 0.08 + (Math.sin(seconds * 12.7 + 0.8) * 0.5 + 0.5) * 0.29;
    state.beatLevel = pulse;
    if (cycle !== state.demoCycle) {
      state.demoCycle = cycle;
      beat = true;
    }
  } else {
    state.beatLevel = 0;
  }

  const smoothing = reducedMotion.matches ? 0.28 : 0.15;
  state.bands.bass += (targetBass - state.bands.bass) * smoothing;
  state.bands.mid += (targetMid - state.bands.mid) * smoothing;
  state.bands.treble += (targetTreble - state.bands.treble) * smoothing;

  if (beat) triggerBeat(timestamp);
}

function triggerBeat(timestamp) {
  if (timestamp - state.lastBeat < 120) return;
  state.lastBeat = timestamp;
  state.beatPulse = 1;
  state.beatCount += 1;
  stage.dataset.beatCount = String(state.beatCount);
  stage.classList.remove("is-beat");
  void stage.offsetWidth;
  stage.classList.add("is-beat");
  clearTimeout(state.beatTimer);
  state.beatTimer = window.setTimeout(() => stage.classList.remove("is-beat"), 240);
}

function triggerRelease(source = "Release") {
  if (state.mode === "camera" && state.openPalm) return;
  const now = performance.now();
  if (now - state.lastRelease < 760 && stage.classList.contains("is-releasing")) return;
  state.lastRelease = now;
  stage.classList.remove("is-releasing");
  void stage.offsetWidth;
  stage.classList.add("is-releasing");
  gestureLabel.textContent = `${source} / white lines expanded`;
  clearTimeout(state.releaseTimer);
  state.releaseTimer = window.setTimeout(() => {
    stage.classList.remove("is-releasing");
  }, 1120);
  announce(`${source} expanded the white lines across the cover.`);
}

function activeInteraction(timestamp) {
  if (state.mode === "camera") return state.handVisible && timestamp - state.lastHandSeen < 520;
  return timestamp - state.lastInteraction < 2600;
}

function updateHandMotion(timestamp, active) {
  const motion = state.motion;
  const elapsed = motion.lastTimestamp
    ? clamp((timestamp - motion.lastTimestamp) / 1000, 1 / 120, 0.08)
    : 1 / 60;
  const normalizedVelocityX = clamp(
    ((state.point.x - motion.previousX) / elapsed) / 2.2,
    -1,
    1,
  );
  const normalizedVelocityY = clamp(
    ((state.point.y - motion.previousY) / elapsed) / 2.2,
    -1,
    1,
  );
  const velocityEase = reducedMotion.matches ? 1 : 0.28;
  const targetVelocityX = active ? normalizedVelocityX : 0;
  const targetVelocityY = active ? normalizedVelocityY : 0;

  motion.velocityX += (targetVelocityX - motion.velocityX) * velocityEase;
  motion.velocityY += (targetVelocityY - motion.velocityY) * velocityEase;
  const targetSpeed = active
    ? clamp(Math.hypot(motion.velocityX, motion.velocityY))
    : 0;
  motion.speed += (targetSpeed - motion.speed) * (active ? 0.24 : 0.12);

  const pointerMotionIsFresh =
    state.mode === "camera" || timestamp - state.lastMotionInput < 720;
  const gestureOverridesMagnet =
    state.pinching ||
    state.openPalm ||
    stage.classList.contains("is-releasing");
  const magnetEligible =
    active &&
    pointerMotionIsFresh &&
    !gestureOverridesMagnet &&
    !reducedMotion.matches;
  const targetStrength = magnetEligible ? 1 : 0;
  if (gestureOverridesMagnet) {
    motion.strength = 0;
  } else {
    motion.strength +=
      (targetStrength - motion.strength) * (targetStrength ? 0.24 : 0.13);
  }

  if (reducedMotion.matches) {
    motion.velocityX = 0;
    motion.velocityY = 0;
    motion.speed = 0;
    motion.strength = 0;
  }

  const wakeEase = reducedMotion.matches
    ? 1
    : active
      ? 0.075 + (1 - motion.speed) * 0.085
      : 0.18;
  motion.wakeX += (state.point.x - motion.wakeX) * wakeEase;
  motion.wakeY += (state.point.y - motion.wakeY) * wakeEase;

  motion.previousX = state.point.x;
  motion.previousY = state.point.y;
  motion.lastTimestamp = timestamp;

  const pressureOpacity = motion.strength * (0.28 + motion.speed * 0.42);
  const pressureScale = 0.82 + motion.speed * 0.3;
  const pressureStretch = 1 + motion.speed * 0.42;
  const motionAngle = Math.atan2(motion.velocityY, motion.velocityX) * (180 / Math.PI);
  stage.style.setProperty("--pressure-opacity", pressureOpacity.toFixed(3));
  stage.style.setProperty("--pressure-scale", pressureScale.toFixed(3));
  stage.style.setProperty("--pressure-stretch", pressureStretch.toFixed(3));
  stage.style.setProperty("--motion-angle", `${motionAngle.toFixed(2)}deg`);
  stage.style.setProperty("--hand-speed", motion.speed.toFixed(3));
  stage.dataset.handSpeed = motion.speed.toFixed(3);
  stage.dataset.magnetStrength = motion.strength.toFixed(3);
  stage.dataset.wakeX = motion.wakeX.toFixed(3);
  stage.dataset.wakeY = motion.wakeY.toFixed(3);
}

function updateLionMotion(timestamp) {
  const audioActive =
    state.demoEnabled || (state.audioLoaded && !audioElement.paused);
  const motionAmount = audioActive && !reducedMotion.matches ? 1 : 0;
  const stageScale = Math.max(0.55, state.canvasWidth / 960);
  const midWave = Math.sin(timestamp * 0.0022) * state.bands.mid;
  const x = midWave * 4.5 * stageScale * motionAmount;
  const lift =
    -(state.bands.bass * 3 + state.beatPulse * 9) *
    stageScale *
    motionAmount;
  const rotation =
    (midWave * 1.1 - state.beatPulse * 0.7) * motionAmount;
  const scaleX =
    1 +
    (state.bands.bass * 0.03 + state.beatPulse * 0.012) * motionAmount;
  const scaleY =
    1 +
    (state.bands.bass * 0.065 + state.beatPulse * 0.025) * motionAmount;
  const opacity =
    audioActive && !reducedMotion.matches
      ? clamp(
          0.82 +
            state.bands.bass * 0.1 +
            state.beatPulse * 0.08,
          0.82,
          1,
        )
      : 0;
  const plateOpacity = motionAmount;
  const glow =
    audioActive && !reducedMotion.matches
      ? (0.8 + state.bands.bass * 1.8 + state.beatPulse * 2.4) * stageScale
      : 0;

  stage.style.setProperty("--lion-plate-opacity", plateOpacity.toFixed(3));
  stage.style.setProperty("--lion-opacity", opacity.toFixed(3));
  stage.style.setProperty("--lion-x", `${x.toFixed(2)}px`);
  stage.style.setProperty("--lion-y", `${lift.toFixed(2)}px`);
  stage.style.setProperty("--lion-scale-x", scaleX.toFixed(4));
  stage.style.setProperty("--lion-scale-y", scaleY.toFixed(4));
  stage.style.setProperty("--lion-rotation", `${rotation.toFixed(3)}deg`);
  stage.style.setProperty("--lion-glow", `${glow.toFixed(2)}px`);
  stage.dataset.lionActive = String(audioActive);
  stage.dataset.lionScaleX = scaleX.toFixed(4);
  stage.dataset.lionScaleY = scaleY.toFixed(4);
  stage.dataset.lionLift = lift.toFixed(2);
  stage.dataset.lionPlateOpacity = plateOpacity.toFixed(3);
}

function updateSignalSlices(timestamp, active) {
  const motionScale = reducedMotion.matches ? 0.16 : 1;
  const beatKick = reducedMotion.matches ? 0 : state.beatPulse;

  signalSlices.forEach((slice) => {
    const verticalDistance = Math.abs(slice.y - state.point.y);
    const rawProximity = clamp(1 - verticalDistance / 0.3) * state.motion.strength;
    const proximity = rawProximity * rawProximity * (3 - 2 * rawProximity);
    const wakeDistance = Math.abs(slice.y - state.motion.wakeY);
    const rawWakeProximity =
      clamp(1 - wakeDistance / 0.34) * state.motion.strength;
    const wakeProximity =
      rawWakeProximity * rawWakeProximity * (3 - 2 * rawWakeProximity);
    const direction = slice.index % 2 === 0 ? -1 : 1;
    const horizontalRepel = (0.5 - state.point.x) * proximity * 110;
    const velocityWake =
      -state.motion.velocityX * proximity * state.motion.speed * 14;
    const trailingRepel =
      (0.5 - state.motion.wakeX) * wakeProximity * state.motion.speed * 28;
    const elasticRipple =
      Math.sin(slice.index * 0.9 - timestamp * 0.008) *
      wakeProximity *
      state.motion.speed *
      7;
    const contourPush =
      clamp(horizontalRepel + velocityWake + trailingRepel + elasticRipple, -52, 52) *
      motionScale *
      HAND_LINE_MOTION_SCALE;
    const midWave =
      Math.sin(timestamp * 0.0045 + slice.index * 0.72) *
      state.bands.mid *
      9 *
      motionScale;
    const trebleJitter =
      Math.sin(timestamp * 0.016 + slice.index * 2.4) *
      state.bands.treble *
      4.5 *
      motionScale;
    const bassRoll =
      Math.sin(timestamp * 0.006 + slice.index * 0.58) *
      state.bands.bass *
      8 *
      motionScale;
    const beatSpread =
      direction * beatKick * (5 + verticalDistance * 7) * motionScale;
    const x = contourPush + midWave + trebleJitter + bassRoll + beatSpread;
    const bassLift =
      Math.sin(timestamp * 0.004 + slice.index * 0.82) *
      state.bands.bass *
      7 *
      motionScale;
    const beatLift =
      -beatKick * (4 + clamp(1 - verticalDistance * 2) * 5) * motionScale;
    const verticalDirection = slice.y >= state.point.y ? 1 : -1;
    const wakeVerticalDirection = slice.y >= state.motion.wakeY ? 1 : -1;
    const verticalRepel =
      verticalDirection *
      proximity *
      (5 + state.motion.speed * 10) *
      motionScale *
      HAND_LINE_MOTION_SCALE;
    const elasticLift =
      wakeVerticalDirection *
      wakeProximity *
      state.motion.speed *
      6 *
      motionScale *
      HAND_LINE_MOTION_SCALE;
    const y = clamp(bassLift + beatLift + verticalRepel + elasticLift, -24, 24);
    const skew =
      state.motion.velocityX * proximity * 11 * HAND_LINE_MOTION_SCALE +
      direction * state.bands.treble * 3.4 +
      Math.sin(timestamp * 0.008 + slice.index) * state.bands.bass * 1.8 +
      elasticRipple * 0.18 * HAND_LINE_MOTION_SCALE;
    const scaleX =
      1 +
      state.bands.bass * 0.05 +
      beatKick * 0.055 +
      proximity * (0.03 + state.motion.speed * 0.04) * HAND_LINE_MOTION_SCALE;
    const opacity = clamp(
      0.08 +
        proximity * 0.68 +
        wakeProximity * state.motion.speed * 0.18 +
        state.bands.mid * 0.28 +
        state.bands.bass * 0.16 +
        beatKick * 0.1,
      0.06,
      1,
    );

    slice.element.style.setProperty("--slice-x", `${x.toFixed(2)}px`);
    slice.element.style.setProperty("--slice-y", `${y.toFixed(2)}px`);
    slice.element.style.setProperty("--slice-skew", `${skew.toFixed(2)}deg`);
    slice.element.style.setProperty("--slice-scale-x", scaleX.toFixed(3));
    slice.element.style.setProperty("--slice-opacity", opacity.toFixed(3));
    slice.element.style.setProperty(
      "--oxide-level",
      (0.025 + proximity * 0.13 + state.bands.treble * 0.12).toFixed(3),
    );
  });
}

function updateTypography(timestamp, active) {
  const motionScale = reducedMotion.matches ? 0.16 : 1;
  const pinchAmount = state.pinching ? 1 : 0;
  const compressionDistance = Math.min(32, state.canvasWidth * 0.043);

  titleLetters.forEach((letter) => {
    const distance = Math.hypot(letter.x - state.point.x, (letter.y - state.point.y) * 1.4);
    const influence = active ? clamp(1 - distance / 0.36) : 0;
    const pullX = (state.point.x - letter.x) * 42 * influence * motionScale;
    const pullY = (state.point.y - letter.y) * 58 * influence * motionScale;
    const wave = Math.sin(timestamp * 0.0055 + letter.index * 1.22) * state.bands.mid * 8 * motionScale;
    const compression = (0.5 - letter.x) * compressionDistance * pinchAmount;
    const rotation =
      (state.point.x - letter.x) * influence * 13 * motionScale +
      Math.sin(timestamp * 0.003 + letter.index) * state.bands.treble * 2.8 * motionScale;
    const scaleX = 1 + state.bands.bass * 0.09 + influence * 0.035 - pinchAmount * 0.2;

    letter.element.style.setProperty("--letter-x", `${(pullX + compression).toFixed(2)}px`);
    letter.element.style.setProperty("--letter-y", `${(pullY + wave).toFixed(2)}px`);
    letter.element.style.setProperty("--letter-rotation", `${rotation.toFixed(2)}deg`);
    letter.element.style.setProperty("--letter-scale-x", scaleX.toFixed(3));
  });

  const motionAmount = active && !state.pinching ? 1 : 0;
  const audioMotion = state.pinching || reducedMotion.matches ? 0 : 1;
  const beatKick = state.pinching || reducedMotion.matches ? 0 : state.beatPulse;
  const titleAudioX =
    (Math.sin(timestamp * 0.0065) * state.bands.mid * 5 +
      Math.sin(timestamp * 0.014) * state.bands.treble * 2.5) *
    audioMotion;
  const titleAudioY =
    (Math.cos(timestamp * 0.0052) * state.bands.bass * 3 - beatKick * 2) *
    audioMotion;
  const artistAudioX =
    (Math.cos(timestamp * 0.0062 + 0.8) * state.bands.mid * -3.8 + beatKick * 1.6) *
    audioMotion;
  const artistAudioY =
    (Math.sin(timestamp * 0.0055 + 1.4) * state.bands.bass * 2.2 - beatKick * 1.2) *
    audioMotion;
  const titleGhostX =
    (state.point.x - 0.5) * 13 * motionAmount +
    titleAudioX;
  const titleGhostY = (state.point.y - 0.34) * 8 * motionAmount + titleAudioY;
  const artistGhostX = (state.point.x - 0.5) * -8 * motionAmount + artistAudioX;
  const artistGhostY = (state.point.y - 0.14) * -5 * motionAmount + artistAudioY;
  const ghostOpacity = state.pinching
    ? 1
    : clamp(
        motionAmount * 0.34 +
          state.bands.bass * 0.16 +
          state.bands.mid * 0.32 +
          beatKick * 0.16,
        0,
        0.64,
      );

  stage.style.setProperty("--title-ghost-x", `${titleGhostX.toFixed(2)}px`);
  stage.style.setProperty("--title-ghost-y", `${titleGhostY.toFixed(2)}px`);
  stage.style.setProperty("--artist-ghost-x", `${artistGhostX.toFixed(2)}px`);
  stage.style.setProperty("--artist-ghost-y", `${artistGhostY.toFixed(2)}px`);
  stage.style.setProperty(
    "--title-ghost-scale-x",
    (
      1 -
      pinchAmount * 0.36 +
      (state.pinching ? 0 : state.bands.bass * 0.05 + beatKick * 0.04)
    ).toFixed(3),
  );
  stage.style.setProperty(
    "--artist-ghost-scale-x",
    (
      1 -
      pinchAmount * 0.3 +
      (state.pinching ? 0 : state.bands.bass * 0.04 + beatKick * 0.03)
    ).toFixed(3),
  );
  stage.style.setProperty("--plaque-ghost-opacity", ghostOpacity.toFixed(3));
  stage.style.setProperty("--text-mask-opacity", pinchAmount);
}

function updateSpectrum(timestamp, active) {
  spectrumBars.forEach((bar) => {
    const position = bar.index / Math.max(1, SPECTRUM_COUNT - 1);
    const bassShape = Math.max(0, 1 - position * 1.4) * state.bands.bass;
    const midShape = Math.sin(position * Math.PI) * state.bands.mid;
    const trebleShape = position * state.bands.treble;
    const texture = Math.sin(timestamp * 0.008 + bar.index * 1.7) * 0.08;
    const height = clamp(0.08 + bassShape * 0.75 + midShape * 0.52 + trebleShape * 0.44 + texture, 0.04, 1);
    const handInfluence = active ? clamp(1 - Math.abs(position - state.point.x) / 0.22) : 0;
    const x = (state.point.x - position) * handInfluence * 8;
    bar.element.style.setProperty("--bar-height", `${(height * 100).toFixed(1)}%`);
    bar.element.style.setProperty("--bar-x", `${x.toFixed(2)}px`);
  });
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
    if (state.trail.length > 30) state.trail.shift();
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
      ? `rgba(217, 56, 39, ${point.life * 0.72})`
      : `rgba(255, 255, 255, ${point.life * 0.56})`;
    trailContext.lineWidth = 0.8 + point.life * 1.8;
    trailContext.stroke();

    if (!point.pinching) {
      trailContext.beginPath();
      trailContext.moveTo(previous.x + 4, previous.y - 2);
      trailContext.lineTo(point.x + 4, point.y - 2);
      trailContext.strokeStyle = `rgba(217, 56, 39, ${point.life * 0.25})`;
      trailContext.lineWidth = 0.7;
      trailContext.stroke();
    }
  }

  state.trail = state.trail.filter((point) => point.life > 0.06);
}

function updateGestureUi(active) {
  const palmHeld = state.mode === "camera" && active && state.openPalm;
  stage.classList.toggle("is-idle", !active);
  stage.classList.toggle("is-pinching", active && state.pinching);
  stage.classList.toggle("is-open-palm", palmHeld);
  if (palmHeld) {
    gestureLabel.textContent = "Open palm / lines held open";
    return;
  }
  if (stage.classList.contains("is-releasing")) return;
  gestureLabel.textContent = !active
    ? state.mode === "camera"
      ? "Show one hand"
      : "Move to push the white lines"
    : state.pinching
      ? "Pinch / compress lettering"
      : state.mode === "camera"
        ? "Track / repel nearby contours"
        : "Move / repel nearby contours";
}

function render(timestamp) {
  state.beatPulse *= reducedMotion.matches ? 0 : 0.86;
  analyzeAudio(timestamp);

  const smoothing = reducedMotion.matches ? 0.42 : 0.23;
  state.point.x += (state.target.x - state.point.x) * smoothing;
  state.point.y += (state.target.y - state.point.y) * smoothing;
  const active = activeInteraction(timestamp);
  const pinchAmount = state.pinching ? 1 : 0;

  updateHandMotion(timestamp, active);
  updateLionMotion(timestamp);

  stage.style.setProperty("--hand-x", `${(state.point.x * 100).toFixed(2)}%`);
  stage.style.setProperty("--hand-y", `${(state.point.y * 100).toFixed(2)}%`);
  stage.style.setProperty("--bass", state.bands.bass.toFixed(3));
  stage.style.setProperty("--mid", state.bands.mid.toFixed(3));
  stage.style.setProperty("--treble", state.bands.treble.toFixed(3));
  stage.style.setProperty("--beat-pulse", state.beatPulse.toFixed(3));
  stage.dataset.beatLevel = state.beatLevel.toFixed(3);
  stage.style.setProperty("--pinch", pinchAmount);
  stage.style.setProperty("--core-x", `${((state.point.x - 0.5) * (active ? 18 : 0)).toFixed(2)}px`);
  stage.style.setProperty("--core-y", `${((state.point.y - 0.5) * (active ? 13 : 0)).toFixed(2)}px`);
  stage.style.setProperty(
    "--core-scale-x",
    (1 + state.bands.bass * 0.11 - pinchAmount * 0.3).toFixed(3),
  );
  stage.style.setProperty(
    "--core-scale-y",
    (1 + state.bands.mid * 0.08 + pinchAmount * 0.15).toFixed(3),
  );
  stage.style.setProperty(
    "--core-rotation",
    `${(((state.point.x - 0.5) * (active ? 8 : 0)) + Math.sin(timestamp * 0.003) * state.bands.mid * 2).toFixed(2)}deg`,
  );
  stage.style.setProperty("--artist-x", `${((state.point.x - 0.5) * (active ? -7 : 0)).toFixed(2)}px`);
  stage.style.setProperty("--artist-y", `${((state.point.y - 0.5) * (active ? -5 : 0)).toFixed(2)}px`);
  stage.style.setProperty("--grain-opacity", (0.16 + state.bands.treble * 0.46).toFixed(3));
  stage.style.setProperty("--membrane-scale", (1 + state.bands.bass * 0.42).toFixed(3));
  stage.style.setProperty("--cover-saturation", (1 + state.bands.bass * 0.14).toFixed(3));
  stage.style.setProperty("--cover-contrast", (1 + state.bands.treble * 0.08).toFixed(3));
  const bassMeter = clamp((state.bands.bass - 0.5) / 0.5);
  audioMeter.style.transform = `scaleX(${(0.08 + bassMeter * 0.92).toFixed(3)})`;

  updateSignalSlices(timestamp, active);
  updateTypography(timestamp, active);
  updateSpectrum(timestamp, active);
  updateGestureUi(active);
  addTrailPoint(active);
  drawTrail(active);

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
    if (event.key.startsWith("Arrow")) state.lastMotionInput = state.lastInteraction;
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
  announce("Hearing Damage is playing and driving the cover.");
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
    setOpenPalmState(false);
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

new ResizeObserver(resizeStage).observe(stage);

buildSignalField();
buildTitle();
buildSpectrum();
resizeStage();
updatePointerModeUi();
updateDemoButton();
updateAudioUi();
updateLoadedAudioStatus();
requestAnimationFrame(render);

window.__hearingDamage = {
  getState() {
    return {
      mode: state.mode,
      handVisible: state.handVisible,
      pinching: state.pinching,
      openPalm: state.openPalm,
      audioLoaded: state.audioLoaded,
      audioPlaying: state.audioLoaded && !audioElement.paused,
      demoEnabled: state.demoEnabled,
      bands: { ...state.bands },
      beatCount: state.beatCount,
      beatLevel: state.beatLevel,
      handSpeed: state.motion.speed,
      magnetStrength: state.motion.strength,
      wake: { x: state.motion.wakeX, y: state.motion.wakeY },
    };
  },
  triggerRelease,
  usePointerMode,
};
