import assert from "node:assert/strict";
import test from "node:test";

import {
  AdaptiveBeatDetector,
  detectOpenPalm,
  detectPinch,
  frequencyRangeAverage,
  pointFromLandmark,
} from "../interaction-core.mjs";

function openHand() {
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  landmarks[0] = { x: 0.5, y: 0.9, z: 0 };
  landmarks[9] = { x: 0.5, y: 0.58, z: 0 };

  [
    [5, 6, 8, 0.28],
    [9, 10, 12, 0.43],
    [13, 14, 16, 0.58],
    [17, 18, 20, 0.74],
  ].forEach(([base, joint, tip, x]) => {
    landmarks[base] = { x, y: 0.63, z: 0 };
    landmarks[joint] = { x, y: 0.45, z: 0 };
    landmarks[tip] = { x, y: 0.14, z: 0 };
  });

  landmarks[4] = { x: 0.17, y: 0.52, z: 0 };
  return landmarks;
}

test("pointFromLandmark mirrors the camera x coordinate", () => {
  assert.deepEqual(pointFromLandmark({ x: 0.2, y: 0.7 }), { x: 0.8, y: 0.7 });
});

test("pinch detection uses hysteresis", () => {
  const landmarks = openHand();
  landmarks[4] = { ...landmarks[8], x: landmarks[8].x + 0.04 };
  assert.equal(detectPinch(landmarks).isPinching, true);

  landmarks[4] = { ...landmarks[8], x: landmarks[8].x + 0.13 };
  assert.equal(detectPinch(landmarks, { previous: true }).isPinching, true);
  assert.equal(detectPinch(landmarks, { previous: false }).isPinching, false);
});

test("open-palm detection recognizes four extended fingers", () => {
  const result = detectOpenPalm(openHand());
  assert.equal(result.extendedCount, 4);
  assert.equal(result.isOpen, true);
});

test("frequencyRangeAverage normalizes byte spectrum values", () => {
  const spectrum = new Uint8Array(16);
  spectrum.fill(255, 2, 5);
  const value = frequencyRangeAverage(spectrum, 16000, 32, 1000, 2000);
  assert.equal(value, 1);
});

test("adaptive beat detector fires on a cooled-down transient", () => {
  const detector = new AdaptiveBeatDetector({ cooldown: 180, sensitivity: 1.25 });
  detector.update(0.12, 0);
  detector.update(0.13, 100);
  assert.equal(detector.update(0.42, 220).isBeat, true);
  assert.equal(detector.update(0.44, 260).isBeat, false);
});
