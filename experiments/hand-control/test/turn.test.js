import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { createGrip, handSize, palmTurn } from '../src/turn.js';

const hands = (...points) => points.map(([x, y, z = 0], id) => ({ id, x, y, z, steady: true }));
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} is not ${b}`);
const degrees = (radians) => radians * 180 / Math.PI;

test('spreading the hands scales without turning, even if their depths are measured unequal', () => {
  const grip = createGrip({ radius: 100 });
  grip.update(hands([-100, 0, 0], [100, 0, 60]));
  grip.update(hands([-200, 0, 0], [200, 0, 60]));
  near(grip.object.scale, 2);
  near(grip.object.quaternion.w, 1);
});

test('turning like a steering wheel goes past half a turn', () => {
  const grip = createGrip({ radius: 100 });
  for (let a = 0; a <= 270; a += 5) {
    const [x, y] = [200 * Math.cos(a * Math.PI / 180), 200 * Math.sin(a * Math.PI / 180)];
    grip.update(hands([-x, -y], [x, y]));
  }
  const side = new Vector3(1, 0, 0).applyQuaternion(grip.object.quaternion);
  near(side.x, 0); near(side.y, -1);
  near(grip.object.scale, 1);
});

test('one hand away from the person turns the object in the horizontal plane', () => {
  const grip = createGrip({ radius: 100 });
  grip.update(hands([-200, 0, 0], [200, 0, 0]));
  for (let z = 0; z <= 200; z += 10) grip.update(hands([-200, 0, z], [200, 0, -z]));
  const side = new Vector3(1, 0, 0).applyQuaternion(grip.object.quaternion);
  near(degrees(Math.atan2(-side.z, side.x)), 45);
  near(side.y, 0);
});

test('one hand moves the object only from on top of it, and the last hand of two does not', () => {
  const grip = createGrip({ radius: 100 });
  grip.update(hands([300, 0])); grip.update(hands([400, 0]));
  assert.equal(grip.object.position.x, 0);
  grip.update([]);
  grip.update(hands([50, 0])); grip.update(hands([80, 0]));
  assert.equal(grip.object.position.x, 30);
  grip.update(hands([80, 0], [280, 0])); grip.update(hands([90, 0]));
  assert.equal(grip.mode, 'spent');
  assert.equal(grip.object.position.x, 30);
});

test('swapped hands do not flip the object', () => {
  const grip = createGrip({ radius: 100 });
  grip.update(hands([-200, 0], [200, 0])); grip.update(hands([200, 0], [-200, 0]));
  near(grip.object.quaternion.w, 1);
});

test('the size of a hand grows as it comes closer, not as it tilts', () => {
  const shape = Array.from({ length: 21 }, (_, i) => ({ x: Math.sin(i) * 0.05, y: Math.cos(i * 2) * 0.08 }));
  const picture = (points, zoom) => points.map(({ x, y }) => ({ x: 0.5 + x * zoom / 1.5, y: 0.5 + y * zoom }));
  const tilted = shape.map(({ x, y }) => ({ x, y: y * 0.6 }));
  near(handSize(picture(shape, 3), shape, 1.5), 3);
  near(handSize(picture(tilted, 3), tilted, 1.5), 3);
});

test('twisting both wrists turns the object around the line between the hands, one wrist does not', () => {
  const palm = (angle) => {
    const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    // Leaning the fingers towards the camera (z down) as `angle` grows.
    [[0, 0, 0.05], [5, 0.03, -0.05], [17, -0.03, -0.05]].forEach(([i, x, y]) => {
      world[i] = { x, y: y * Math.cos(angle), z: y * Math.sin(angle) };
    });
    return palmTurn(world);
  };
  const run = (left, right) => {
    const grip = createGrip({ radius: 100 });
    for (let k = 0; k <= 10; k++) {
      const [a, b] = hands([-200, 0], [200, 0]);
      grip.update([{ ...a, palm: palm(left * k / 10) }, { ...b, palm: palm(right * k / 10) }]);
    }
    return new Vector3(0, 1, 0).applyQuaternion(grip.object.quaternion);
  };
  const both = run(0.8, 0.8);
  near(both.x, 0); near(both.y, Math.cos(0.8)); near(both.z, -Math.sin(0.8)); // The top goes into the screen.
  near(run(0.8, 0).y, 1);
  near(run(0.8, -0.8).y, 1);
});
