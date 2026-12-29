// Gaze as an angle from the line between the eyes and the camera, trained by analysis/train_angle.py.
// The model knows nothing about the screen. The calibration estimates the screen, the camera and the person,
// and geometry then finds the point where the line of sight meets the screen.
// The geometry must stay the same as in the training script. Lengths are in cm, x points right in the picture.

import { createRegression, imageComponents } from './gaze-model.js';

const halfView = Math.tan(31.5 * Math.PI / 180); // MediaPipe assumes a vertical field of view of 63 degrees.
const eyesInFace = [0, 2.66, 3.4]; // Between the eyes, in MediaPipe's face model.
const degree = Math.PI / 180;

// What to expect before the calibration: mean and spread of each value. The first seven describe the device,
// from a laptop to a large monitor, and the last four the person.
const expected = {
  focal: [Math.log(0.85), 0.25], // Logarithm of the focal length in picture widths.
  width: [Math.log(40), 0.5], // Logarithm of the screen width.
  shape: [Math.log(0.6), 0.01], // Logarithm of height / width. Replaced by the shape of the page.
  cameraX: [0, 2],
  cameraGap: [1.5, 3], // From the camera down to the top of the page.
  tilt: [0, 8 * degree],
  turn: [0, 4 * degree],
  offsetX: [0, 2.5 * degree],
  offsetY: [0, 2.5 * degree],
  gainX: [0, 0.08], // Logarithm.
  gainY: [0, 0.15],
};
const names = Object.keys(expected);

const rotate = ([a, b, c], [x, y, z]) => [0, 1, 2].map((i) => a[i] * x + b[i] * y + c[i] * z); // Columns a, b, c.
const unrotate = (columns, v) => columns.map((column) => column[0] * v[0] + column[1] * v[1] + column[2] * v[2]);
const unit = (v) => {
  const length = Math.hypot(...v);
  return v.map((value) => value / length);
};

// The parts of a sample that do not depend on the device.
function headPose({ features, rotation, aspect }) {
  const [x, y, z] = features.slice(9, 12);
  const columns = [rotation.slice(0, 3), rotation.slice(3, 6), rotation.slice(6, 9)];
  const roll = Math.atan2(columns[0][1], columns[0][0]);
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const level = columns.map(([a, b, c]) => [a * cos + b * sin, b * cos - a * sin, c]);
  const scale = aspect / (2 * halfView);
  return {
    x: x / -z * scale, y: y / -z * scale, size: -z / scale, cos, sin, eyes: rotate(level, eyesInFace),
    pitch: Math.asin(-level[2][1]) / degree, yaw: Math.atan2(level[2][0], level[2][2]) / degree,
  };
}

// Axes of the levelled view from the camera to the eyes, and the position of the eyes.
function eyeFrame(device, pose) {
  const focal = Math.exp(device.focal);
  const position = [pose.x * pose.size, pose.y * pose.size, -focal * pose.size];
  const back = unit(position.map((value) => -value));
  const right = unit([back[2], 0, -back[0]]);
  const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2],
    back[0] * right[1] - back[1] * right[0]];
  const axes = [right.map((value, i) => value * pose.cos + up[i] * pose.sin),
    up.map((value, i) => value * pose.cos - right[i] * pose.sin), back];
  return { axes, eyes: rotate(axes, pose.eyes).map((value, i) => value + position[i]) };
}

function screenPlane({ tilt, turn, width, shape }) {
  const [ct, st, cu, su] = [Math.cos(tilt), Math.sin(tilt), Math.cos(turn), Math.sin(turn)];
  return {
    plane: [[cu, 0, -su], [su * st, ct, cu * st], [su * ct, -st, cu * ct]],
    width: Math.exp(width), height: Math.exp(width + shape),
  };
}

function toScreen(device, pose, [angleX, angleY]) {
  const { axes, eyes } = eyeFrame(device, pose);
  const { plane, width, height } = screenPlane(device);
  const a = angleX * Math.exp(device.gainX) + device.offsetX;
  const b = angleY * Math.exp(device.gainY) + device.offsetY;
  const gaze = unrotate(plane, rotate(axes, [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)]));
  const from = unrotate(plane, eyes);
  const distance = -from[2] / Math.max(gaze[2], 0.05);
  return {
    x: 0.5 - (from[0] + gaze[0] * distance - device.cameraX) / width,
    y: -(from[1] + gaze[1] * distance + device.cameraGap) / height,
  };
}

function toAngles(device, pose, { x, y }) {
  const { axes, eyes } = eyeFrame(device, pose);
  const { plane, width, height } = screenPlane(device);
  const point = rotate(plane, [(0.5 - x) * width + device.cameraX, -y * height - device.cameraGap, 0]);
  const gaze = unrotate(axes, unit(point.map((value, i) => value - eyes[i])));
  return [(Math.atan2(gaze[0], gaze[2]) - device.offsetX) / Math.exp(device.gainX),
    (Math.asin(gaze[1]) - device.offsetY) / Math.exp(device.gainY)];
}

function solveLinear(matrix, values) {
  const rows = matrix.map((row, i) => [...row, values[i]]);
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    for (let j = i + 1; j < n; j++) {
      const factor = rows[j][i] / rows[i][i];
      for (let k = i; k <= n; k++) rows[j][k] -= factor * rows[i][k];
    }
  }
  const result = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = rows[i][n];
    for (let k = i + 1; k < n; k++) sum -= rows[i][k] * result[k];
    result[i] = sum / rows[i][i];
  }
  return result;
}

// The most likely device and person for these points. Levenberg-Marquardt, with values in units of their spread.
function fitDevice(points, shape) {
  const deviceAt = (z) => Object.fromEntries(names.map((name, i) => {
    const [mean, spread] = expected[name];
    return [name, (name === 'shape' ? Math.log(shape) : mean) + z[i] * spread];
  }));
  const residualsAt = (z) => {
    const device = deviceAt(z);
    return [...points.flatMap(({ pose, angles, x, y }) => {
      const point = toScreen(device, pose, angles);
      const errors = [(point.x - x) * 1920 / 70, (point.y - y) * 1205 / 70]; // In units of a typical error.
      const size = Math.max(Math.hypot(...errors), 1e-9);
      const weight = Math.sqrt(2 * (Math.sqrt(1 + size ** 2) - 1)) / size; // Large errors count less.
      return errors.map((error) => error * weight);
    }), ...z];
  };
  const cost = (residuals) => residuals.reduce((sum, value) => sum + value ** 2, 0);
  let z = names.map(() => 0);
  let residuals = residualsAt(z);
  let damping = 1e-3;
  for (let step = 0; step < 60 && damping < 1e8; step++) {
    const slopes = z.map((value, i) => {
      const moved = residualsAt(z.with(i, value + 1e-5));
      return moved.map((after, k) => (after - residuals[k]) / 1e-5);
    });
    const dot = (a, b) => a.reduce((sum, value, k) => sum + value * b[k], 0);
    const change = solveLinear(slopes.map((a, i) => slopes.map((b, j) => dot(a, b) * (i === j ? 1 + damping : 1))),
      slopes.map((a) => -dot(a, residuals)));
    const next = z.map((value, i) => value + change[i]);
    const nextResiduals = residualsAt(next);
    if (cost(nextResiduals) < cost(residuals)) {
      const finished = Math.max(...change.map(Math.abs)) < 1e-4;
      z = next;
      residuals = nextResiduals;
      damping /= 5;
      if (finished) break;
    } else {
      damping *= 5;
    }
  }
  return deviceAt(z);
}

function encode(model, sample, pose) {
  const values = [...sample.features.slice(0, 6), pose.pitch, pose.yaw, pose.x, pose.y, pose.size];
  return [...values.map((value, i) => (value - model.featureMean[i]) / model.featureScale[i]),
    ...imageComponents(model, sample.patches)];
}

// Calibration points are { sample, x, y } with x and y as fractions of the page; `shape` is its height / width.
// They first give the device and the person. Then they join the training points, each counting as much as
// `weight` of them, for what is special about these eyes.
export function createAngleEstimator(model, calibration, shape, weight = 2) {
  const points = calibration.map(({ sample, x, y }) => {
    const pose = headPose(sample);
    return { x, y, pose, input: encode(model, sample, pose) };
  });
  const general = createRegression(model);
  const device = fitDevice(points.map((point) => ({ ...point, angles: general(point.input) })), shape);
  const personal = createRegression(model, points.map(({ input }) => input),
    points.map((point) => toAngles(device, point.pose, point)), weight);
  return (sample) => {
    const pose = headPose(sample);
    return toScreen(device, pose, personal(encode(model, sample, pose)));
  };
}
