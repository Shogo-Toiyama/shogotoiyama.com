// Gaussian process regression on landmarks, head pose and eye images. Trained by analysis/train.py.

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// One fixation: median of the features and mean of the eye images over its frames.
export function averageSamples(samples) {
  return {
    features: samples[0].features.map((_, i) => median(samples.map((sample) => sample.features[i]))),
    patches: samples[0].patches.map((patch, eye) => Float64Array.from(patch, (_, i) =>
      samples.reduce((sum, sample) => sum + sample.patches[eye][i], 0) / samples.length)),
    rotation: samples[0].rotation.map((_, i) => median(samples.map((sample) => sample.rotation[i]))),
    aspect: samples[0].aspect,
  };
}

function shrinkAndNormalise(patch, { width, height, factor }) {
  const columns = width / factor;
  const rows = height / factor;
  const small = new Float64Array(columns * rows);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      small[Math.floor(y / factor) * columns + Math.floor(x / factor)] += patch[y * width + x] / factor ** 2;
    }
  }
  const mean = small.reduce((sum, value) => sum + value, 0) / small.length;
  const deviation = Math.sqrt(small.reduce((sum, value) => sum + (value - mean) ** 2, 0) / small.length) || 1;
  return small.map((value) => (value - mean) / deviation);
}

export function imageComponents(model, patches) {
  const image = patches.flatMap((patch) => [...shrinkAndNormalise(patch, model.patch)]);
  return model.components.map((component) => component.reduce(
    (sum, weight, i) => sum + weight * (image[i] - model.imageMean[i]), 0) / model.imageScale);
}

function encode(model, { features, patches }) {
  const landmarks = features.map((value, i) => (value - model.featureMean[i]) / model.featureScale[i]);
  return [...landmarks, ...imageComponents(model, patches)];
}

function kernel({ linear, bias, amplitude, length }, a, b) {
  let dot = 0;
  let squared = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    squared += (a[i] - b[i]) ** 2;
  }
  return linear * (dot + bias) + amplitude * Math.exp(-squared / (2 * length ** 2));
}

// Cholesky factor of the symmetric positive definite matrix with the given entries.
// Continues from `start`, the factor of its first rows.
function factorise(size, entry, start = []) {
  const lower = [...start];
  for (let i = start.length; i < size; i++) {
    const row = new Float64Array(i + 1);
    for (let j = 0; j <= i; j++) {
      const other = i === j ? row : lower[j];
      let sum = entry(i, j);
      for (let k = 0; k < j; k++) sum -= row[k] * other[k];
      row[j] = i === j ? Math.sqrt(sum) : sum / other[j];
    }
    lower.push(row);
  }
  return lower;
}

// Solves matrix * x = columns, given the Cholesky factor of the matrix.
function solve(lower, columns) {
  const n = lower.length;
  return columns.map((column) => {
    const x = Float64Array.from(column);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < i; k++) x[i] -= lower[i][k] * x[k];
      x[i] /= lower[i][i];
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let k = i + 1; k < n; k++) x[i] -= lower[k][i] * x[k];
      x[i] /= lower[i][i];
    }
    return x;
  });
}

// The training part of the system never changes, so it is factorised once per model.
// Call this early: it takes about a second.
const factors = new WeakMap();
export function prepareModel(model) {
  if (!factors.has(model)) {
    factors.set(model, factorise(model.inputs.length, (i, j) =>
      kernel(model.kernel, model.inputs[i], model.inputs[j]) + (i === j ? model.kernel.noise : 0)));
  }
  return factors.get(model);
}

// Maps an encoded input to the two target values. The extra points join the training points,
// and each one counts as much as `weight` of them.
export function createRegression(model, extraInputs = [], extraTargets = [], weight = 1) {
  const inputs = [...model.inputs, ...extraInputs];
  const targets = [...model.targets, ...extraTargets];
  const lower = factorise(inputs.length, (i, j) => kernel(model.kernel, inputs[i], inputs[j])
    + (i === j ? model.kernel.noise / weight : 0), prepareModel(model));
  const weights = solve(lower, [0, 1].map((axis) =>
    targets.map((target) => (target[axis] - model.targetMean[axis]) / model.targetScale[axis])));
  return (input) => {
    const similarity = inputs.map((other) => kernel(model.kernel, input, other));
    return weights.map((values, axis) => model.targetMean[axis] + model.targetScale[axis]
      * similarity.reduce((sum, value, i) => sum + value * values[i], 0));
  };
}

// Calibration points are { sample, x, y } with x and y as fractions of the screen.
export function createEstimator(model, calibration = [], calibrationWeight = 3) {
  const regression = createRegression(model, calibration.map(({ sample }) => encode(model, sample)),
    calibration.map(({ x, y }) => [x, y]), calibrationWeight);
  return (sample) => {
    const [x, y] = regression(encode(model, sample));
    return { x, y };
  };
}

// Ridge regression on landmarks and head pose, from this calibration alone.
export function createCalibrationOnlyEstimator(calibration, alpha = 0.1) {
  const rows = calibration.map(({ sample }) => sample.features);
  const count = rows.length;
  const means = rows[0].map((_, i) => rows.reduce((sum, row) => sum + row[i], 0) / count);
  const scales = means.map((mean, i) =>
    Math.sqrt(rows.reduce((sum, row) => sum + (row[i] - mean) ** 2, 0) / count) || 1);
  const standardise = (features) => features.map((value, i) => (value - means[i]) / scales[i]);
  const inputs = rows.map(standardise);
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const lower = factorise(count, (i, j) => dot(inputs[i], inputs[j]) + (i === j ? alpha : 0));
  const centre = ['x', 'y'].map((axis) => calibration.reduce((sum, point) => sum + point[axis], 0) / count);
  const weights = solve(lower, ['x', 'y'].map((axis, i) => calibration.map((point) => point[axis] - centre[i])));
  return ({ features }) => {
    const input = standardise(features);
    const [x, y] = weights.map((weight, axis) => centre[axis] + dot(inputs.map((other) => dot(input, other)), weight));
    return { x, y };
  };
}
