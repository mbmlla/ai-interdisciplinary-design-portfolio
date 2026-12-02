export const clamp = (value, minimum = 0, maximum = 1) =>
  Math.min(maximum, Math.max(minimum, value));

export function distance(first, second) {
  if (!first || !second) return Number.POSITIVE_INFINITY;
  return Math.hypot(
    (first.x ?? 0) - (second.x ?? 0),
    (first.y ?? 0) - (second.y ?? 0),
    (first.z ?? 0) - (second.z ?? 0),
  );
}

export function pointFromLandmark(landmark, mirrorX = true) {
  return {
    x: clamp(mirrorX ? 1 - landmark.x : landmark.x),
    y: clamp(landmark.y),
  };
}

export function pinchRatio(landmarks) {
  if (!landmarks || landmarks.length < 10) return Number.POSITIVE_INFINITY;
  const palmSize = Math.max(distance(landmarks[0], landmarks[9]), 0.0001);
  return distance(landmarks[4], landmarks[8]) / palmSize;
}

export function detectPinch(
  landmarks,
  { previous = false, enterThreshold = 0.38, exitThreshold = 0.5 } = {},
) {
  const ratio = pinchRatio(landmarks);
  return {
    ratio,
    isPinching: previous ? ratio < exitThreshold : ratio < enterThreshold,
  };
}

const FINGERS = [
  { tip: 8, joint: 6, base: 5 },
  { tip: 12, joint: 10, base: 9 },
  { tip: 16, joint: 14, base: 13 },
  { tip: 20, joint: 18, base: 17 },
];

export function openPalmMetrics(landmarks) {
  if (!landmarks || landmarks.length < 21) {
    return { extendedCount: 0, spread: 0, score: 0 };
  }

  const wrist = landmarks[0];
  const palmSize = Math.max(distance(wrist, landmarks[9]), 0.0001);
  const extendedCount = FINGERS.reduce((count, finger) => {
    const tipDistance = distance(wrist, landmarks[finger.tip]);
    const jointDistance = distance(wrist, landmarks[finger.joint]);
    const baseDistance = distance(wrist, landmarks[finger.base]);
    const extended =
      tipDistance > jointDistance * 1.14 &&
      tipDistance > baseDistance * 1.45;
    return count + Number(extended);
  }, 0);

  const spread = distance(landmarks[8], landmarks[20]) / palmSize;
  const score = clamp(extendedCount / 4 * 0.78 + clamp(spread / 2.15) * 0.22);
  return { extendedCount, spread, score };
}

export function detectOpenPalm(
  landmarks,
  { previous = false, enterScore = 0.86, exitScore = 0.68 } = {},
) {
  const metrics = openPalmMetrics(landmarks);
  const threshold = previous ? exitScore : enterScore;
  return {
    ...metrics,
    isOpen: metrics.extendedCount >= (previous ? 3 : 4) && metrics.score >= threshold,
  };
}

export function frequencyRangeAverage(
  spectrum,
  sampleRate,
  fftSize,
  minimumFrequency,
  maximumFrequency,
) {
  if (!spectrum?.length || !sampleRate || !fftSize) return 0;
  const binWidth = sampleRate / fftSize;
  const firstBin = clamp(
    Math.floor(minimumFrequency / binWidth),
    0,
    spectrum.length - 1,
  );
  const lastBin = clamp(
    Math.ceil(maximumFrequency / binWidth),
    firstBin,
    spectrum.length - 1,
  );

  let total = 0;
  let count = 0;
  for (let index = firstBin; index <= lastBin; index += 1) {
    total += spectrum[index] / 255;
    count += 1;
  }
  return count ? total / count : 0;
}

export class AdaptiveBeatDetector {
  constructor({ cooldown = 190, sensitivity = 1.36 } = {}) {
    this.cooldown = cooldown;
    this.sensitivity = sensitivity;
    this.average = 0;
    this.previous = 0;
    this.lastBeat = Number.NEGATIVE_INFINITY;
  }

  reset() {
    this.average = 0;
    this.previous = 0;
    this.lastBeat = Number.NEGATIVE_INFINITY;
  }

  update(level, timestamp) {
    const value = clamp(level);
    this.average = this.average
      ? this.average * 0.94 + value * 0.06
      : value;
    const threshold = Math.max(0.095, this.average * this.sensitivity);
    const rising = value >= this.previous * 0.96;
    const cooledDown = timestamp - this.lastBeat >= this.cooldown;
    const isBeat = value > threshold && rising && cooledDown;

    if (isBeat) this.lastBeat = timestamp;
    this.previous = value;

    return { isBeat, threshold, average: this.average };
  }
}
