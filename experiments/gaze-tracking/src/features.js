export const eyes = [
  { corners: [362, 263], lids: [386, 374], iris: 473 },
  { corners: [33, 133], lids: [159, 145], iris: 468 },
];

export function eyeFeatures(points, eye, width, height) {
  const pixel = (index) => {
    const point = points[index];
    return point && { x: point.x * width, y: point.y * height };
  };
  const [a, b] = eye.corners.map(pixel);
  const [top, bottom] = eye.lids.map(pixel);
  const iris = pixel(eye.iris);
  if (!a || !b || !top || !bottom || !iris) return null;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const size = Math.hypot(dx, dy);
  if (!Number.isFinite(size) || size < 1) return null;
  const ex = dx / size;
  const ey = dy / size;
  const x = iris.x - (a.x + b.x) / 2;
  const y = iris.y - (a.y + b.y) / 2;

  return {
    u: (x * ex + y * ey) / size,
    v: (-x * ey + y * ex) / size,
    openness: Math.abs(-(bottom.x - top.x) * ey + (bottom.y - top.y) * ex) / size,
  };
}

export const patchSize = { width: 96, height: 40 };
const patchScale = 1.2; // The patch spans 1.2 eye widths.
let patchContext;

// Greyscale eye image, rotated and scaled so that the eye corners always land in the same place.
export function eyePatch(source, points, eye, width, height) {
  if (!patchContext) {
    const canvas = document.createElement('canvas');
    canvas.width = patchSize.width;
    canvas.height = patchSize.height;
    patchContext = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    patchContext.imageSmoothingQuality = 'high';
  }
  const [a, b] = eye.corners.map((index) => points[index]);
  const dx = (b.x - a.x) * width;
  const dy = (b.y - a.y) * height;
  const scale = patchSize.width / (Math.hypot(dx, dy) * patchScale);
  const context = patchContext;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.translate(patchSize.width / 2, patchSize.height / 2);
  context.scale(scale, scale);
  context.rotate(-Math.atan2(dy, dx));
  context.translate(-(a.x + b.x) / 2 * width, -(a.y + b.y) / 2 * height);
  context.drawImage(source, 0, 0);
  const { data } = context.getImageData(0, 0, patchSize.width, patchSize.height);
  const grey = new Uint8Array(patchSize.width * patchSize.height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  }
  return grey;
}

// Input of the gaze models: iris position, lid openness and head pose, plus both eye images.
export function gazeSample(result, source, width, height) {
  const points = result.faceLandmarks[0];
  const matrix = result.facialTransformationMatrixes[0]?.data;
  if (!points || !matrix) return null;
  const values = eyes.map((eye) => eyeFeatures(points, eye, width, height));
  if (values.some((value) => !value)) return null;
  const degrees = (y, x) => Math.atan2(y, x) * 180 / Math.PI;
  return {
    openness: Math.min(...values.map((value) => value.openness)),
    features: [
      ...values.flatMap(({ u, v }) => [u, v]),
      ...values.map(({ openness }) => openness),
      degrees(matrix[6], matrix[10]), degrees(matrix[8], matrix[10]), degrees(matrix[1], matrix[0]),
      matrix[12], matrix[13], matrix[14],
    ],
    patches: eyes.map((eye) => eyePatch(source, points, eye, width, height)),
    rotation: [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => matrix[i]),
    aspect: height / width,
  };
}
