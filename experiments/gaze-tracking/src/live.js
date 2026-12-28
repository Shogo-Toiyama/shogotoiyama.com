import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { gazeSample } from './features.js';
import { averageSamples, createCalibrationOnlyEstimator, createEstimator, prepareModel } from './gaze-model.js';

const byId = (id) => document.getElementById(id);
const [setup, stage, preview, status, cameraButton, beginButton, cells, gaze, dot, message, keys, method] =
  ['setup', 'stage', 'preview', 'status', 'camera', 'begin', 'cells', 'gaze', 'dot', 'message', 'keys', 'method'].map(byId);
const grid = { columns: 12, rows: 8 };
cells.append(...Array.from({ length: grid.columns * grid.rows }, () => document.createElement('i')));

// Skip the eye movement, then average until just before the point goes away.
// The accuracy test and the still calibration use the timing of the training recording.
const recordedTiming = { settleMs: 700, collectMs: 900, restMs: 200 };
const collectMs = 400;
const restMs = 50;
const minimumOpenness = 0.12;
const stillPoints = [[0.5, 0.5], [0.05, 0.08], [0.95, 0.92], [0.95, 0.08], [0.05, 0.92],
  [0.5, 0.08], [0.95, 0.5], [0.5, 0.92], [0.05, 0.5]];
const movingPoints = [[0.5, 0.08], [0.95, 0.5], [0.05, 0.92], [0.5, 0.5], [0.95, 0.08], [0.5, 0.92],
  [0.05, 0.08], [0.95, 0.92], [0.05, 0.5]];
const methods = { trained: '学習データ＋合わせ', calibration: '合わせだけ', uncalibrated: '学習データだけ（合わせなし）' };

let stream;
let landmarker;
let model;
let run; // The current fullscreen session. Replaced or cleared to cancel everything it started.
let collecting;
let estimators;
let selected = 'trained';
let live = false;
let shown;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadModel() {
  const response = await fetch('/analysis/results/gaze-model.json');
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
    throw new Error('学習済みモデルがありません。README の「視線を試す」の手順で作成してください。');
  }
  const loaded = await response.json();
  prepareModel(loaded);
  return loaded;
}

async function loadLandmarker() {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/mediapipe/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true,
  });
}

function stopCamera() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  preview.srcObject = null;
  preview.hidden = true;
  cameraButton.disabled = false;
  beginButton.disabled = true;
}

cameraButton.addEventListener('click', async () => {
  cameraButton.disabled = true;
  status.textContent = 'カメラとモデルを準備しています…';
  try {
    [stream, landmarker, model] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      }),
      landmarker ?? loadLandmarker(),
      model ?? loadModel(),
    ]);
    preview.srcObject = stream;
    preview.hidden = false;
    await preview.play();
    beginButton.disabled = false;
    beginButton.focus();
    status.textContent = '両目がはっきり映っていれば始められます。';
    requestAnimationFrame(processFrame);
  } catch (error) {
    stopCamera();
    status.textContent = `準備できませんでした。 ${error.message}`;
  }
});

let lastVideoTime = -1;
function processFrame() {
  if (!stream) return;
  if (preview.currentTime !== lastVideoTime && preview.videoWidth) {
    lastVideoTime = preview.currentTime;
    const { videoWidth: width, videoHeight: height } = preview;
    const sample = gazeSample(landmarker.detectForVideo(preview, performance.now()), preview, width, height);
    const usable = sample && sample.openness >= minimumOpenness;
    if (usable) collecting?.push(sample);
    if (live) showGaze(usable ? estimators[selected](sample) : null);
  }
  requestAnimationFrame(processFrame);
}

function showGaze(point) {
  gaze.hidden = !point;
  if (!point) return;
  // Smooth small jitter only; follow large eye movements at once.
  const far = !shown || Math.hypot((point.x - shown.x) * innerWidth, (point.y - shown.y) * innerHeight) > 150;
  const follow = far ? 1 : 0.35;
  shown = far ? point : { x: shown.x + (point.x - shown.x) * follow, y: shown.y + (point.y - shown.y) * follow };
  gaze.style.left = `${shown.x * 100}%`;
  gaze.style.top = `${shown.y * 100}%`;
  const column = Math.floor(Math.min(Math.max(shown.x, 0), 0.999) * grid.columns);
  const row = Math.floor(Math.min(Math.max(shown.y, 0), 0.999) * grid.rows);
  [...cells.children].forEach((cell, i) => cell.classList.toggle('on', i === row * grid.columns + column));
}

function setLive(value) {
  live = value;
  shown = undefined;
  gaze.hidden = true;
  keys.hidden = !value;
  cells.hidden = !value;
  method.textContent = `方式：${methods[selected]}`;
}

function showMessage(text, detail = '') {
  message.replaceChildren(text);
  if (detail) message.append(Object.assign(document.createElement('small'), { textContent: detail }));
}

// Shows one point and returns its averaged sample. Repeats the point if the eyes were not visible.
async function lookAt(current, x, y, { settleMs, collectMs, restMs }) {
  while (run === current) {
    dot.style.left = `${x * 100}%`;
    dot.style.top = `${y * 100}%`;
    dot.hidden = false;
    dot.animate([{ boxShadow: '0 0 0 26px #7ce2aa58' }, { boxShadow: '0 0 0 4px #7ce2aa58' }],
      { duration: 450, easing: 'ease-out' });
    await wait(settleMs);
    const samples = [];
    collecting = samples;
    await wait(collectMs);
    collecting = undefined;
    await wait(restMs);
    if (samples.length >= 4) return { sample: averageSamples(samples), x, y };
  }
  return null;
}

// Goes through groups of points, each after its own message. Returns null if cancelled.
async function measurePoints(groups) {
  const current = {};
  run = current;
  setLive(false);
  const results = [];
  for (const { points, text, detail, readMs, timing } of groups) {
    dot.hidden = true;
    showMessage(text, detail);
    await wait(readMs);
    if (run !== current) return null;
    message.replaceChildren();
    for (const [index, [x, y]] of points.entries()) {
      const result = await lookAt(current, x, y, timing(index / (points.length - 1)));
      if (run !== current) return null;
      results.push(result);
    }
  }
  dot.hidden = true;
  return results;
}

// The points speed up within a group: the first ones allow for getting used to it.
const speedUp = (progress) => ({ settleMs: 850 - 300 * progress, collectMs, restMs });
const calibrations = {
  still: [
    { points: stillPoints, timing: () => recordedTiming, readMs: 3000,
      text: '点の中心を見てください', detail: '9点 · 約17秒 · 頭は楽にして、まばたきは自由' },
  ],
  // Fewer still points set the offset, then a moving head teaches the model this place.
  moving: [
    { points: stillPoints.slice(0, 5), timing: speedUp, readMs: 3000,
      text: '点の中心を見てください', detail: 'はじめの5点は、頭を楽にして見るだけ · 全部で約22秒' },
    { points: movingPoints, timing: speedUp, readMs: 2500,
      text: '次は、頭をゆっくり動かしながら', detail: '目は点を見たまま、首を左右や上下に動かし続ける' },
  ],
};

async function calibrate() {
  const points = await measurePoints(calibrations[byId('calibration').value]);
  if (!points) return;
  estimators = {
    trained: createEstimator(model, points),
    calibration: createCalibrationOnlyEstimator(points),
    uncalibrated: createEstimator(model),
  };
  setLive(true);
}

function shuffledTestPoints() {
  const points = Array.from({ length: 12 }, (_, i) => [
    0.03 + 0.94 * (i % 4 + Math.random()) / 4,
    0.05 + 0.9 * (Math.floor(i / 4) + Math.random()) / 3,
  ]);
  return points.map((point) => [Math.random(), point]).sort((a, b) => a[0] - b[0]).map(([, point]) => point);
}

async function test() {
  const points = await measurePoints([{ points: shuffledTestPoints(), timing: () => recordedTiming, readMs: 3000,
    text: '精度を測ります', detail: '12点 · 約22秒 · 点の中心を見てください' }]);
  if (!points) return;
  const table = document.createElement('table');
  table.innerHTML = '<tr><th>方式</th><th>中央値</th><th>横</th><th>縦</th><th>最大</th></tr>';
  const middle = (values) => values.sort((a, b) => a - b).slice(5, 7).reduce((sum, value) => sum + value / 2, 0);
  for (const [id, name] of Object.entries(methods)) {
    const errors = points.map(({ sample, x, y }) => {
      const point = estimators[id](sample);
      return [Math.abs(point.x - x) * innerWidth, Math.abs(point.y - y) * innerHeight];
    });
    const distances = errors.map(([x, y]) => Math.hypot(x, y));
    const row = table.insertRow();
    row.append(Object.assign(document.createElement('th'), { textContent: name }));
    for (const value of [middle([...distances]), middle(errors.map(([x]) => x)), middle(errors.map(([, y]) => y)),
      Math.max(...distances)]) row.insertCell().textContent = `${Math.round(value)}px`;
  }
  message.replaceChildren(table);
  message.append(Object.assign(document.createElement('small'), { textContent: 'スペースキーで視線の表示に戻る' }));
}

beginButton.addEventListener('click', async () => {
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    status.textContent = '全画面に切り替えられませんでした。もう一度お試しください。';
    return;
  }
  setup.hidden = true;
  stage.hidden = false;
  calibrate();
});

function leave() {
  run = undefined;
  collecting = undefined;
  setLive(false);
  dot.hidden = true;
  message.replaceChildren();
  stage.hidden = true;
  setup.hidden = false;
  stopCamera();
  status.textContent = 'カメラを停止しました。もう一度試すには「カメラを確認」を押してください。';
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && !stage.hidden) leave();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !stream) return;
  if (document.fullscreenElement) document.exitFullscreen();
  else leave();
});
document.addEventListener('keydown', (event) => {
  if (stage.hidden || event.repeat || event.metaKey || event.ctrlKey || !estimators) return;
  const showingResult = message.querySelector('table');
  if (event.code === 'Space' && showingResult) {
    event.preventDefault();
    message.replaceChildren();
    setLive(true);
  } else if (live || showingResult) {
    if (event.code === 'KeyC') calibrate();
    if (event.code === 'KeyT') test();
    if (event.code === 'KeyM' && live) {
      const ids = Object.keys(methods);
      selected = ids[(ids.indexOf(selected) + 1) % ids.length];
      setLive(true);
    }
  }
});
