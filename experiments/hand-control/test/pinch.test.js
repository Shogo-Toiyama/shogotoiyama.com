import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandSlots, createPinch, createSmoother, pinchRatio } from '../src/pinch.js';

test('the ratio depends neither on the size of the hand, nor its direction, nor the depth', () => {
  const aspect = 16 / 9;
  // A palm of 0.3 picture heights with the tips a fifth of that apart, turned by `angle`.
  const hand = (scale, angle, depth = 0) => {
    const at = (x, y, z = 0) => ({ z, x: 0.5 + scale * (x * Math.cos(angle) - y * Math.sin(angle)) / aspect,
      y: 0.5 + scale * (x * Math.sin(angle) + y * Math.cos(angle)) });
    const landmarks = Array.from({ length: 21 }, () => at(0, 0));
    landmarks[9] = at(0, -0.3);
    landmarks[4] = at(0.1, -0.3);
    landmarks[8] = at(0.1, -0.36, depth);
    return landmarks;
  };
  for (const landmarks of [hand(1, 0), hand(0.5, 0), hand(1, 1.2), hand(1, 0, 0.2)]) {
    assert.ok(Math.abs(pinchRatio(landmarks, aspect) - 0.2) < 1e-9);
  }
});

test('one press per pinch, ignoring single bad frames and the boundary', () => {
  const pinch = createPinch();
  const events = [0.8, 0.1, 0.8, 0.1, 0.1, 0.35, 0.29, 0.35, 0.8, 0.1, 0.8, 0.8]
    .map((ratio) => pinch.update(ratio, 0.28, 0.42)).filter(Boolean);
  assert.deepEqual(events, ['down', 'up']);
});

test('a hand that appears closed does not press', () => {
  const pinch = createPinch();
  assert.deepEqual([0.1, 0.1, 0.1].map((ratio) => pinch.update(ratio, 0.28, 0.42)), [null, null, null]);
});

test('hands keep their slots when the order of detection swaps', () => {
  const slots = createHandSlots();
  const left = { x: 0.3, y: 0.5 };
  const right = { x: 0.7, y: 0.5 };
  assert.deepEqual(slots.update([left, right], 0).assigned, [0, 1]);
  assert.deepEqual(slots.update([right, left], 33).assigned, [1, 0]);
  // A short dropout keeps the slot, a long one ends it.
  assert.deepEqual(slots.update([right], 66), { assigned: [1], ended: [] });
  assert.deepEqual(slots.update([right, left], 100).assigned, [1, 0]);
  slots.update([right], 250);
  assert.deepEqual(slots.update([right], 400).ended, [0]);
});

test('the smoother damps shaking and follows a fast move', () => {
  const smooth = createSmoother();
  let out;
  for (let i = 0; i < 60; i++) out = smooth({ x: 500 + (i % 2 ? 4 : -4), y: 300 }, i * 33);
  assert.ok(Math.abs(out.x - 500) < 2);
  for (let i = 60; i < 70; i++) out = smooth({ x: 1500, y: 300 }, i * 33);
  assert.ok(Math.abs(out.x - 1500) < 30);
});
