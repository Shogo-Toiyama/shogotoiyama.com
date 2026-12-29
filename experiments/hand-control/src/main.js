import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { createHandSlots, createPinch, createSmoother, pinchPoint, pinchRatio } from './pinch.js';
import { createBoard, dealCards } from './board.js';
import { createCubeView } from './cube.js';
import { createRecorder } from './record.js';
import { createGrip, createTurnSmoother, handSize, palmTurn } from './turn.js';

const byId = (id) => document.getElementById(id);
const [setup, startButton, status, stage, video, tiles, overlay, score, stats, closeInput, openInput, showCamera] =
  ['setup', 'start', 'status', 'stage', 'video', 'tiles', 'overlay', 'score', 'stats', 'close', 'open', 'camera'].map(byId);
const recorder = createRecorder(byId('record'));
const meters = [...document.querySelectorAll('.hand')];
const context = overlay.getContext('2d');

// The middle of the camera picture covers the whole screen, so that small movements are enough.
const margin = 0.15;
// A pinch that travels further than this (in screen widths) is not a click. It will be a drag later.
const clickTravel = 0.05;
const colors = ['#7ce2aa', '#ffc085'];
colors.forEach((color, i) => { meters[i].querySelector('span').style.background = color; });

tiles.append(...Array.from({ length: 12 }, () => document.createElement('i')));
const targets = [...tiles.children];
let goal;
let hits = 0;
let misses = 0;

let task = 'turn'; // 'click' (the tiles), 'drag' (the cards) or 'turn' (the cube)
const [depthInput, twistInput] = [byId('depth'), byId('twist')];
const cube = byId('cube');
let drawCube;
let cubeSize;
let grip;
let board;
let rounds = 0;
let redeal;

const slots = createHandSlots();
let hands = [newHand(), newHand()];
let landmarker;
let delegate;
let stream;
let lastVideoTime = -1;
const times = []; // When each recent camera frame was processed, and how long the model took.

function newHand() {
  return { pinch: createPinch(), smooth: createSmoother(), trail: [],
    smoothDepth: createSmoother({ minCutoff: 1, beta: 0.004 }), smoothPalm: createTurnSmoother() };
}

function nextGoal() {
  const others = targets.filter((tile) => tile !== goal);
  goal?.classList.remove('goal');
  goal = others[Math.floor(Math.random() * others.length)];
  goal.classList.add('goal');
}

function showScore() {
  score.textContent = {
    click: `Pinch the green tile · ${hits} hits, ${misses} misses`,
    drag: `Pinch and drag each card to its color · ${rounds} rounds done`,
    turn: 'Pinch with both hands to scale and turn · with one hand on the cube to move it',
  }[task];
}

function deal() {
  clearTimeout(redeal);
  redeal = undefined;
  board = createBoard(dealCards(innerWidth, innerHeight));
}

function setTask(next) {
  task = next;
  tiles.hidden = task !== 'click';
  cube.hidden = task !== 'turn';
  if (task === 'drag') deal();
  if (task === 'turn') {
    drawCube ??= createCubeView(cube);
    cubeSize = Math.min(innerWidth, innerHeight) * 0.28;
    grip = createGrip({ radius: cubeSize * 0.75 });
  }
  hands = [newHand(), newHand()]; // Nothing stays pressed or held across tasks.
  showScore();
}

addEventListener('resize', () => { if (stream && task === 'drag') { deal(); hands = [newHand(), newHand()]; } });

async function loadLandmarker() {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  const create = (name) => HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/mediapipe/hand_landmarker.task', delegate: name },
    runningMode: 'VIDEO', numHands: 2,
  }).then((created) => { delegate = name; return created; });
  return create('GPU').catch(() => create('CPU'));
}

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  status.textContent = 'Getting the camera and model ready…';
  try {
    landmarker ??= await loadLandmarker();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
    });
    video.srcObject = stream;
    setup.hidden = true;
    stage.hidden = false;
    await video.play();
    nextGoal();
    setTask(task);
    requestAnimationFrame(processFrame);
  } catch (error) {
    stop();
    status.textContent = `Setup failed. ${error.message}`;
  }
});

function stop() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  recorder.stop();
  clearTimeout(redeal);
  hands = [newHand(), newHand()];
  targets.forEach((tile) => tile.classList.remove('over', 'down', 'wrong'));
  setup.hidden = false;
  stage.hidden = true;
  startButton.disabled = false;
}

addEventListener('keydown', (event) => {
  if (!stream) return;
  if (event.key === 'Escape') stop();
  if (event.key.toLowerCase() === 's') recorder.begin(performance.now());
  if (event.key.toLowerCase() === 'r') { hits = 0; misses = 0; rounds = 0; setTask(task); }
  if (event.key === '1') setTask('click');
  if (event.key === '2') setTask('drag');
  if (event.key === '3') setTask('turn');
});

// The camera picture is shown mirrored, stretched so that its middle part fills the screen.
function toScreen({ x, y }) {
  return { x: (1 - x - margin) / (1 - 2 * margin) * innerWidth, y: (y - margin) / (1 - 2 * margin) * innerHeight };
}

const clamp = (value, max) => Math.min(Math.max(value, 0), max);

function tileAt({ x, y }) {
  return targets.find((tile) => {
    const box = tile.getBoundingClientRect();
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  });
}

function click(tile) {
  if (!tile) return;
  if (tile === goal) {
    hits++;
    nextGoal();
  } else {
    misses++;
    tile.classList.add('wrong');
    setTimeout(() => tile.classList.remove('wrong'), 250);
  }
  showScore();
}

function updateHand(hand, index, landmarks, world, now) {
  const raw = toScreen(pinchPoint(landmarks));
  const point = hand.smooth({ x: clamp(raw.x, innerWidth), y: clamp(raw.y, innerHeight) }, now);
  hand.cursor = point;
  hand.landmarks = landmarks;
  const aspect = video.videoWidth / video.videoHeight;
  hand.ratio = pinchRatio(landmarks, aspect);
  // A hand twice as close looks twice as large. Near a given distance, the logarithm times the focal
  // length is therefore depth in the same pixels as x and y. Towards the camera is into the screen.
  hand.depth = hand.smoothDepth({ x: -Math.log(handSize(landmarks, world, aspect)) * focalLength(), y: 0 }, now).x;
  hand.palm = hand.smoothPalm(palmTurn(world), now);
  hand.trail.push({ ...raw, now });
  while (now - hand.trail[0].now > 1000) hand.trail.shift();
  const event = hand.pinch.update(hand.ratio, Number(closeInput.value), Number(openInput.value));
  if (task === 'click') clickTask(hand, event);
  if (task === 'drag') dragTask(hand, index, event);
}

// In screen pixels, for the 63 degree vertical field of view that MediaPipe assumes.
function focalLength() {
  return innerHeight / (1 - 2 * margin) / 2 / Math.tan(31.5 * Math.PI / 180);
}

function turnTask() {
  grip.update(hands.flatMap((hand, id) => (hand.pinch.pressed ? [{
    id, x: hand.cursor.x - innerWidth / 2, y: innerHeight / 2 - hand.cursor.y, z: hand.depth, palm: hand.palm,
    steady: hand.visible && hand.ratio < Number(closeInput.value),
  }] : [])), Number(depthInput.value), Number(twistInput.value));
}

function clickTask(hand, event) {
  const point = hand.cursor;
  if (event === 'down') hand.start = { point, tile: tileAt(point), travel: 0 };
  if (hand.pinch.pressed) {
    hand.start.travel = Math.max(hand.start.travel, Math.hypot(point.x - hand.start.point.x, point.y - hand.start.point.y));
  }
  if (event === 'up' && hand.start.travel < clickTravel * innerWidth) click(hand.start.tile);
}

function dragTask(hand, index, event) {
  if (event === 'down') board.grab(index, hand.cursor);
  // Once the fingers start to open the point drifts, so the card stays where it was.
  if (hand.pinch.pressed && hand.ratio < Number(closeInput.value)) board.move(index, hand.cursor);
  if (event === 'up') drop(index);
}

function drop(index) {
  if (!board.drop(index) || !board.cards.every((card) => card.done)) return;
  rounds++;
  showScore();
  redeal = setTimeout(deal, 800);
}

// How far the unsmoothed point wandered over the last second. Meaningful while holding still.
function shake(trail) {
  const mean = (key) => trail.reduce((sum, point) => sum + point[key], 0) / trail.length;
  const [x, y] = [mean('x'), mean('y')];
  return Math.sqrt(trail.reduce((sum, point) => sum + (point.x - x) ** 2 + (point.y - y) ** 2, 0) / trail.length);
}

function detect(now) {
  const result = landmarker.detectForVideo(video, now);
  times.push({ now, cost: performance.now() - now });
  while (now - times[0].now > 1000) times.shift();
  recorder.frame(result, video, now);
  const { assigned, ended } = slots.update(result.landmarks.map((landmarks) => landmarks[0]), now);
  // A lost hand never clicks, and lets go of its card where it was.
  ended.forEach((slot) => { if (task === 'drag') drop(slot); hands[slot] = newHand(); });
  hands.forEach((hand) => { hand.visible = false; });
  assigned.forEach((slot, i) => {
    if (slot < 0) return;
    hands[slot].visible = true;
    updateHand(hands[slot], slot, result.landmarks[i], result.worldLandmarks[i], now);
  });
  if (task === 'turn') turnTask();
}

function draw() {
  const scale = devicePixelRatio;
  if (overlay.width !== Math.round(innerWidth * scale) || overlay.height !== Math.round(innerHeight * scale)) {
    overlay.width = Math.round(innerWidth * scale);
    overlay.height = Math.round(innerHeight * scale);
  }
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, innerWidth, innerHeight);
  video.style.visibility = showCamera.checked ? 'visible' : 'hidden';
  // The same mapping as toScreen(), so that the drawn hands lie on the picture.
  const zoom = 1 / (1 - 2 * margin);
  video.style.transform = `scale(${-zoom}, ${zoom})`;
  if (task === 'drag') drawBoard();
  if (task === 'turn') drawCube(grip.object, cubeSize, grip.mode === 'one' || grip.mode === 'two');
  if (task === 'turn' && grip.mode === 'two') {
    context.strokeStyle = '#ffffff99';
    context.lineWidth = 2;
    context.beginPath();
    hands.forEach(({ cursor }) => context.lineTo(cursor.x, cursor.y));
    context.stroke();
  }
  hands.forEach((hand, i) => {
    if (!hand.visible) return;
    const points = hand.landmarks.map(toScreen);
    context.strokeStyle = context.fillStyle = colors[i];
    context.lineWidth = 3;
    context.beginPath();
    HandLandmarker.HAND_CONNECTIONS.forEach(({ start, end }) => {
      context.moveTo(points[start].x, points[start].y);
      context.lineTo(points[end].x, points[end].y);
    });
    context.stroke();
    points.forEach(({ x, y }) => { context.beginPath(); context.arc(x, y, 5, 0, 7); context.fill(); });
    context.strokeStyle = '#fff';
    context.beginPath();
    context.arc(hand.cursor.x, hand.cursor.y, hand.pinch.pressed ? 12 : 24, 0, 7);
    context.stroke();
    if (hand.pinch.pressed) context.fill();
  });
  const visible = hands.filter((hand) => hand.visible);
  targets.forEach((tile) => {
    tile.classList.toggle('over', visible.some((hand) => tileAt(hand.cursor) === tile));
    tile.classList.toggle('down', visible.some((hand) => hand.pinch.pressed && hand.start?.tile === tile));
  });
}

function drawBoard() {
  const square = ({ x, y }, size) => {
    context.beginPath();
    context.roundRect(x - size / 2, y - size / 2, size, size, 18);
  };
  board.cards.forEach((card) => {
    context.strokeStyle = card.color;
    context.lineWidth = 4;
    context.setLineDash([12, 10]);
    square(card.slot, card.size * 1.15);
    context.stroke();
  });
  context.setLineDash([]);
  board.cards.forEach((card) => {
    const held = hands.findIndex((_, i) => board.held(i) === card);
    context.fillStyle = card.color;
    context.globalAlpha = card.done ? 0.55 : 0.9;
    square(card, card.size * (held < 0 ? 1 : 1.08));
    context.fill();
    context.globalAlpha = 1;
    if (held < 0) return;
    context.strokeStyle = '#fff';
    context.stroke();
  });
}

function showPanel() {
  const cost = times.reduce((sum, time) => sum + time.cost, 0) / times.length;
  stats.textContent = `${times.length} fps · model ${cost.toFixed(0)} ms (${delegate}) · camera ${video.videoWidth}×${video.videoHeight}`;
  meters.forEach((row, i) => {
    const hand = hands[i];
    row.querySelector('meter').value = hand.visible ? hand.ratio : 0;
    row.querySelector('output').textContent = hand.visible
      ? `${hand.ratio.toFixed(2)} · shake ${shake(hand.trail).toFixed(0)} px` : 'not seen';
  });
}

function showThresholds() {
  [closeInput, openInput, depthInput, twistInput].forEach((input) => { input.nextElementSibling.textContent = Number(input.value).toFixed(2); });
}
closeInput.addEventListener('input', () => {
  openInput.value = Math.max(Number(openInput.value), Number(closeInput.value) + 0.05);
  showThresholds();
});
openInput.addEventListener('input', () => {
  closeInput.value = Math.min(Number(closeInput.value), Number(openInput.value) - 0.05);
  showThresholds();
});
depthInput.addEventListener('input', showThresholds);
twistInput.addEventListener('input', showThresholds);
showThresholds();

function processFrame() {
  if (!stream) return;
  if (video.currentTime !== lastVideoTime && video.videoWidth) {
    lastVideoTime = video.currentTime;
    detect(performance.now());
    draw();
    showPanel();
  }
  requestAnimationFrame(processFrame);
}
