import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { gazeSample } from './features.js';
import { createKeyboard } from './keyboard.js';
import { createAngleEstimator } from './angle-model.js';
import { averageSamples, createCalibrationOnlyEstimator, createEstimator, prepareModel } from './gaze-model.js';

const byId = (id) => document.getElementById(id);
const [setup, stage, preview, status, cameraButton, beginButton, cells, gaze, dot, message, keys, method] =
  ['setup', 'stage', 'preview', 'status', 'camera', 'begin', 'cells', 'gaze', 'dot', 'message', 'keys', 'method'].map(byId);
const typing = byId('typing');
const [guide, place, face] = ['guide', 'place', 'face'].map(byId);
const keyboard = createKeyboard(byId('keyboard'), byId('typed'));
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
const realignPoints = [[0.5, 0.5], [0.2, 0.12], [0.8, 0.88]];
const innerPoints = [[0.275, 0.29], [0.725, 0.71], [0.725, 0.29], [0.275, 0.71]];
const methods = { angle: 'Angle + setup correction', trained: 'Trained model + calibration', calibration: 'Calibration only',
  uncalibrated: 'Trained model only (no calibration)' };

let stream;
let landmarker;
let model;
let angleModel;
let run; // The current fullscreen session. Replaced or cleared to cancel everything it started.
let collecting;
let followHead; // Receives the head position of every frame while the guide is shown.
let calibrationPoints;
let estimators;
let selected = 'angle';
let live = false;
let typingMode = false;
let closedBelow = 0.12; // Eyes less open than this are closed. Set for each person by the calibration.
let audio;
let shown;
let proceed; // Continues past an instruction that waits for the space key.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadModel(name) {
  const response = await fetch(`/analysis/results/${name}.json`);
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
    throw new Error('The trained model is missing. See the README for how to create it.');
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
  status.textContent = 'Getting the camera and model ready…';
  try {
    [stream, landmarker, model, angleModel] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      }),
      landmarker ?? loadLandmarker(),
      model ?? loadModel('gaze-model'),
      angleModel ?? loadModel('angle-model'),
    ]);
    preview.srcObject = stream;
    preview.hidden = false;
    await preview.play();
    beginButton.disabled = false;
    beginButton.focus();
    status.textContent = 'If both eyes are clearly visible, you’re ready to start.';
    requestAnimationFrame(processFrame);
  } catch (error) {
    stopCamera();
    status.textContent = `Setup failed. ${error.message}`;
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
    if (sample) followHead?.(headPosition(sample));
    if (live) {
      const point = usable ? estimators[selected](sample) : null;
      if (point) smooth(point);
      if (typingMode) {
        const closed = Boolean(sample) && lidOpenness(sample) < closedBelow;
        if (keyboard.update({ closed, point: point && shown, now: performance.now() })) clickSound();
      } else {
        showGaze(point);
      }
    }
  }
  requestAnimationFrame(processFrame);
}

// In cm, as MediaPipe estimates it: x to the right in the picture, y up, z towards the camera (always negative).
function headPosition({ features }) {
  return features.slice(9, 12);
}

// Of the eye that is more open, so that a wink does not count as closed eyes.
function lidOpenness({ features }) {
  return Math.max(features[4], features[5]);
}

function clickSound() {
  const oscillator = audio.createOscillator();
  const volume = audio.createGain();
  oscillator.frequency.value = 880;
  volume.gain.setValueAtTime(0.12, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.12);
  oscillator.connect(volume).connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + 0.12);
}

function smooth(point) {
  // Smooth small jitter only; follow large eye movements at once.
  const far = !shown || Math.hypot((point.x - shown.x) * innerWidth, (point.y - shown.y) * innerHeight) > 150;
  const follow = far ? 1 : 0.35;
  shown = far ? point : { x: shown.x + (point.x - shown.x) * follow, y: shown.y + (point.y - shown.y) * follow };
}

function showGaze(point) {
  gaze.hidden = !point;
  if (!point) return;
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
  cells.hidden = !value || typingMode;
  typing.hidden = !value || !typingMode;
  keyboard.reset();
  method.textContent = `Method: ${methods[selected]}`;
}

function showMessage(text, detail = '') {
  message.replaceChildren(text);
  if (detail) message.append(Object.assign(document.createElement('small'), { textContent: detail }));
}

// Shows one point and returns its averaged samples: one, or two if `split`, so that one average does not mix
// the poses of a moving head. Repeats the point if the eyes were not visible.
async function lookAt(current, x, y, { settleMs, collectMs, restMs }, split) {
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
    if (samples.length < 4) continue;
    const half = samples.length >> 1;
    const parts = split && half >= 4 ? [samples.slice(0, half), samples.slice(half)] : [samples];
    return parts.map((part) => ({ sample: averageSamples(part), x, y }));
  }
  return null;
}

// Shows where the head should go, `shift` cm to the side and up from `start`, next to where it is now.
// Resolves once the head has stayed there for a moment. What counts as there widens slowly, so that nobody gets
// stuck, and the space key skips the wait.
function reachPosition(start, shift) {
  const drawn = (element, [x, y], scale = 1) => {
    element.style.transform = `translate(${x * vhPerCm}vh, ${-y * vhPerCm}vh) scale(${scale})`;
  };
  drawn(place, shift);
  drawn(face, [0, 0]);
  guide.className = '';
  guide.hidden = false;
  const began = performance.now();
  let reachedAt;
  let position = start;
  return new Promise((resolve) => {
    const finish = () => {
      followHead = undefined;
      proceed = undefined;
      guide.hidden = true;
      resolve();
    };
    proceed = finish;
    followHead = (measured) => {
      position = position.map((value, i) => value + (measured[i] - value) * 0.4);
      const moved = [start[0] - position[0], position[1] - start[1]]; // As in a mirror.
      drawn(face, moved, start[2] / position[2]);
      const now = performance.now();
      const allowed = 2 + Math.max(0, now - began - 5000) / 1000 * 0.6;
      const reached = Math.hypot(moved[0] - shift[0], moved[1] - shift[1]) < allowed;
      reachedAt = reached ? reachedAt ?? now : undefined;
      guide.className = reached ? 'reached' : '';
      if (reached && now - reachedAt > 500) finish();
    };
  });
}

// Goes through groups of points, each after its own message: for `readMs`, until the head has moved by `shift`
// from where it was in the first group, or else until the space key. Returns null if cancelled.
async function measurePoints(groups) {
  const current = {};
  run = current;
  setLive(false);
  const results = [];
  let start;
  for (const { points, text, detail, readMs, timing, motion, shift } of groups) {
    dot.hidden = true;
    showMessage(text, detail);
    message.classList.toggle('top', Boolean(shift));
    if (motion) message.prepend(Object.assign(document.createElement('div'), { id: 'head', className: motion }));
    if (shift) {
      start ??= headPosition(averageSamples(results.map(({ sample }) => sample)));
      await reachPosition(start, shift);
    } else if (readMs) await wait(readMs);
    else await new Promise((resolve) => { proceed = resolve; });
    if (run !== current) return null;
    message.replaceChildren();
    message.classList.remove('top');
    for (const [index, [x, y]] of points.entries()) {
      const result = await lookAt(current, x, y, timing(index / (points.length - 1)), Boolean(motion));
      if (run !== current) return null;
      results.push(...result);
    }
  }
  dot.hidden = true;
  return results;
}

// The points speed up within a group: the first ones allow for getting used to it.
const speedUp = (progress) => ({ settleMs: 850 - 300 * progress, collectMs, restMs });
const vhPerCm = 2; // Size of the head guide on the screen.
const movements = [
  ['yaw', 'Look while slowly turning your head left and right', 'Keep turning, 2–3 s each way'],
  ['slide', 'Look while swaying your body left and right', 'Keep shifting your weight in your chair, 2–3 s each way'],
  ['pitch', 'Look while slowly tilting your head up and down', 'Keep nodding gently, 2–3 s each way'],
  ['depth', 'Look while rocking forward and back', 'Keep moving toward and away from the screen, 2–3 s each way'],
];
const calibrations = {
  // From one head position, the calibration cannot tell the direction of the camera from the habits of the eyes.
  // A few points from other positions can, which keeps the estimate in place when the head moves later.
  // The shifts, in cm, are those of the photos this was tested on. Much smaller ones helped far less.
  positions: [
    { points: [[0.5, 0.5], [0.05, 0.08], [0.95, 0.92], [0.95, 0.08], [0.05, 0.92]], timing: speedUp, readMs: 3000,
      text: 'Look at the center of each dot', detail: 'Keep your head relaxed for the first 5 dots · About 30 s in total' },
    ...[
      [[-12, 0], 'Move your whole body to the left', [[0.05, 0.08], [0.95, 0.92]]],
      [[12, 0], 'Move your whole body to the right', [[0.95, 0.08], [0.05, 0.92]]],
      [[0, 5], 'Sit up tall to raise your head', [[0.05, 0.92], [0.95, 0.08]]],
      [[0, -5], 'Slouch a little to lower your head', [[0.95, 0.92], [0.05, 0.08]]],
    ].map(([shift, text, points]) => ({ points, shift, text, timing: speedUp,
      detail: 'Line up with the dashed face and 2 dots will appear · Hold that position as you look · Stuck? Press Space' })),
  ],
  still: [
    { points: stillPoints, timing: () => recordedTiming, readMs: 3000,
      text: 'Look at the center of each dot', detail: '9 dots · About 17 s · Keep your head relaxed and blink freely' },
  ],
  // Fewer still points set the offset, then a moving head teaches the model this place.
  moving: [
    { points: stillPoints.slice(0, 5), timing: speedUp, readMs: 3000,
      text: 'Look at the center of each dot', detail: 'For the first 5 dots, just relax your head and look · About 22 s in total' },
    { points: movingPoints, timing: speedUp, readMs: 2500,
      text: 'Now keep moving your head slowly', detail: 'Keep your eyes on the dot as you turn your head side to side and up and down' },
  ],
  // For new people and places: every kind of head movement on its own, at the pace of the training recording.
  thorough: [
    { points: [...stillPoints, ...innerPoints], timing: () => recordedTiming,
      text: 'Look at the center of each dot', detail: '1/5 · 13 dots · Keep your head relaxed and blink freely · Press Space to start' },
    ...movements.map(([motion, text, detail], i) => ({
      points: i % 2 ? stillPoints : movingPoints, timing: () => recordedTiming, motion,
      text, detail: `${i + 2}/5 · 9 dots · ${detail} · Press Space to start`,
    })),
  ],
};

async function calibrate() {
  const points = await measurePoints(calibrations[byId('calibration').value]);
  if (!points) return;
  keyboard.clear();
  const openness = points.map(({ sample }) => lidOpenness(sample)).sort((a, b) => a - b);
  closedBelow = 0.43 * openness[openness.length >> 1];
  calibrationPoints = points;
  estimators = {
    angle: createAngleEstimator(angleModel, points, innerHeight / innerWidth),
    trained: createEstimator(model, points),
    calibration: createCalibrationOnlyEstimator(points),
    uncalibrated: createEstimator(model),
  };
  setLive(true);
}

function withoutOffset(estimate, points) {
  const missed = points.map(({ sample, x, y }) => {
    const point = estimate(sample);
    return { x: point.x - x, y: point.y - y };
  });
  const mean = (axis) => missed.reduce((sum, error) => sum + error[axis], 0) / missed.length;
  const offset = { x: mean('x'), y: mean('y') };
  return (sample) => {
    const point = estimate(sample);
    return { x: point.x - offset.x, y: point.y - offset.y };
  };
}

// The head sinks or leans after a while, which moves the whole estimate, mostly up or down. A few new points
// teach the model the new posture, and what they still miss by on average is taken off everywhere.
async function realign() {
  const points = await measurePoints([{ points: realignPoints, timing: () => recordedTiming, readMs: 1500,
    text: 'Fixing drift', detail: '3 dots · Stay as you are and look at the center of each dot' }]);
  if (!points) return;
  const all = [...calibrationPoints, ...points];
  estimators.angle = withoutOffset(createAngleEstimator(angleModel, all, innerHeight / innerWidth), points);
  estimators.trained = withoutOffset(createEstimator(model, all), points);
  estimators.calibration = createCalibrationOnlyEstimator(all);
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
    text: 'Testing accuracy', detail: '12 dots · About 22 s · Look at the center of each dot' }]);
  if (!points) return;
  const table = document.createElement('table');
  table.innerHTML = '<tr><th>Method</th><th>Median error</th><th>Horizontal</th><th>Vertical</th><th>Vertical bias</th><th>Max</th></tr>';
  const middle = (values) => values.sort((a, b) => a - b).slice(5, 7).reduce((sum, value) => sum + value / 2, 0);
  for (const [id, name] of Object.entries(methods)) {
    const errors = points.map(({ sample, x, y }) => {
      const point = estimators[id](sample);
      return [(point.x - x) * innerWidth, (point.y - y) * innerHeight];
    });
    const distances = errors.map(([x, y]) => Math.hypot(x, y));
    const row = table.insertRow();
    row.append(Object.assign(document.createElement('th'), { textContent: name }));
    const bias = Math.round(middle(errors.map(([, y]) => y)));
    for (const text of [`${Math.round(middle([...distances]))}px`, `${Math.round(middle(errors.map(([x]) => Math.abs(x))))}px`,
      `${Math.round(middle(errors.map(([, y]) => Math.abs(y))))}px`, `${Math.abs(bias)}px ${bias < 0 ? 'up' : 'down'}`,
      `${Math.round(Math.max(...distances))}px`]) row.insertCell().textContent = text;
  }
  message.replaceChildren(table);
  message.append(Object.assign(document.createElement('small'), { textContent: 'Press Space to go back to the gaze view · Press R to fix vertical bias' }));
}

beginButton.addEventListener('click', async () => {
  audio ??= new AudioContext();
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    status.textContent = 'Couldn’t switch to full screen. Please try again.';
    return;
  }
  setup.hidden = true;
  stage.hidden = false;
  calibrate();
});

function leave() {
  run = undefined;
  collecting = undefined;
  proceed?.();
  proceed = undefined;
  message.classList.remove('top');
  setLive(false);
  dot.hidden = true;
  message.replaceChildren();
  stage.hidden = true;
  setup.hidden = false;
  stopCamera();
  status.textContent = 'The camera is off. To try again, click “Check camera”.';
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
  if (stage.hidden || event.repeat || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Space' && proceed) {
    event.preventDefault();
    proceed();
    proceed = undefined;
    return;
  }
  if (!estimators) return;
  const showingResult = message.querySelector('table');
  if (event.code === 'Space' && showingResult) {
    event.preventDefault();
    message.replaceChildren();
    setLive(true);
  } else if (live || showingResult) {
    if (event.code === 'KeyC') calibrate();
    if (event.code === 'KeyT') test();
    if (event.code === 'KeyR') realign();
    if (event.code === 'KeyK' && live) {
      typingMode = !typingMode;
      keyboard.clear();
      setLive(true);
    }
    if (event.code === 'KeyM' && live) {
      const ids = Object.keys(methods);
      selected = ids[(ids.indexOf(selected) + 1) % ids.length];
      setLive(true);
    }
  }
});
