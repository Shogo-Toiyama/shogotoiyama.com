import { GLSL3, Matrix3, Mesh, OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import layoutData from '../../cloud-world/layout.json';
import { VIEW_FORWARD, VIEW_TAN_HALF, compositionGLSL, type Layout } from '../../cloud-world/composition';
import { SUN_DIRECTION } from '../../cloud-world/path';
import { flight, type Vec3 } from '../../cloud-world/route';
import { CoarseField } from './coarse-field';
import { billowNoise } from './noise';
import { flare, Rift } from './rift';
import cloudsShader from './clouds.frag?raw';
import starVisibilityShader from './star-visibility.vert?raw';
import './flight.css';

// Flight test: the layout as single-colour translucent clouds, with a frame-rate readout.
// At rest the clouds drift; a tap, click or the space key starts the flight, which only
// ever speeds up: down the valley, through the rift that tears open ahead, into white. The resolution at rest and in flight, and the number of
// steps a ray may take, can be changed to see what each costs.

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const layout = layoutData as Layout;
const path = flight(layout);
const phone = matchMedia('(pointer: coarse)').matches;
/** How far along the route the rift opens; the flight ends as the camera passes it. */
const RIFT_DISTANCE = 6170;
const END = RIFT_DISTANCE / path.length;
/** How far above the route the rift hangs, so its crystals show over the clouds from the start. */
const RIFT_LIFT = 800;
const ramp = (x: number, from: number, to: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};
/** Camera position at a fraction of the flight's distance: the route, rising to the rift. */
const cameraAt = (s: number): Vec3 => {
  const [x, y, z] = path.pointAt(s * END);
  return [x, y + RIFT_LIFT * ramp(s, 0.25, 1), z];
};
/** When space gives way, as fractions of the flight's time: a slit, a tear, the whole rift. */
const STRIKES = [0.4, 0.56, 0.74];
/** How far each strike turns the camera, in radians, and how fast that dies away. */
const SHAKE = [0.007, 0.016, 0.04];
const SHAKE_DECAY = [8, 6, 4];
/** Speed of the shock waves, and how far each pushes the clouds. */
const WAVE_SPEED = 4200;
const WAVE_PUSH = [45, 110, 240];
/**
 * The great star that puts rainbow ghosts in the lens. It hangs over the clouds on the left:
 * they hide it for the first half of the flight, and it comes out around the second strike.
 */
const STAR_DIRECTION: Vec3 = [-0.622, 0.396, 0.965];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX_PIXELS = 1920 * 1080;

const container = $('#scene');
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.domElement.setAttribute('aria-hidden', 'true');
container.append(renderer.domElement);

const bakeStart = performance.now();
const field = new CoarseField(renderer, phone ? 45 : 30);
field.build(layout.masses, false);
const bakeMs = performance.now() - bakeStart;

const resolution = new Vector2();
const viewScale = new Vector2();
const cameraBasis = new Matrix3();
const material = new RawShaderMaterial({
  glslVersion: GLSL3,
  vertexShader: `precision highp float;\nprecision highp sampler3D;\n${compositionGLSL()}\n${starVisibilityShader}`,
  fragmentShader: `precision highp float;\nprecision highp sampler3D;\n${compositionGLSL()}\n${cloudsShader}`,
  uniforms: {
    ...field.uniforms,
    resolution: { value: resolution },
    viewOrigin: { value: new Vector3() },
    cameraBasis: { value: cameraBasis },
    viewScale: { value: viewScale },
    planetCenter: { value: new Vector3() },
    planetRadius: { value: layout.planet.radius },
    sunDirection: { value: new Vector3(...SUN_DIRECTION) },
    billows: { value: billowNoise() },
    time: { value: 0 },
    frame: { value: 0 },
    maxSteps: { value: 160 },
    riftLayer: { value: null },
    riftCenter: { value: new Vector3(...cameraAt(1)) },
    riftLight: { value: 0 },
    waveRadius: { value: new Vector3() },
    wavePush: { value: new Vector3() },
    whiteout: { value: 0 },
    ghosts: { value: 0 },
    starDirection: { value: new Vector3(...STAR_DIRECTION).normalize() },
  },
  depthTest: false,
  depthWrite: false,
});
const { viewOrigin, cameraBasis: basisUniform, viewScale: scaleUniform } = material.uniforms;
const rift = new Rift(cameraAt(1), VIEW_FORWARD, { viewOrigin, cameraBasis: basisUniform, viewScale: scaleUniform });
material.uniforms.riftLayer.value = rift.target.texture;
// Draw it once now, so its shaders are ready and the flight does not stall as it opens.
rift.render(renderer, [2, 2, 2], 0, 16, 16);
const quad = new Mesh(new PlaneGeometry(2, 2), material);
quad.frustumCulled = false;
const scene = new Scene();
scene.add(quad);
const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

// ---------------------------------------------------------------- settings

function fillSelect(select: HTMLSelectElement, options: [string, number][], initial: number) {
  for (const [label, value] of options) {
    const option = document.createElement('option');
    option.textContent = label;
    option.value = String(value);
    option.selected = value === initial;
    select.append(option);
  }
}
const scales: [string, number][] = [
  ['100%', 1],
  ['75%', 0.75],
  ['50%', 0.5],
  ['35%', 0.35],
  ['25%', 0.25],
];
fillSelect($('#rest-scale'), scales, phone ? 0.5 : 1);
fillSelect($('#flight-scale'), scales, phone ? 0.35 : 0.5);
fillSelect(
  $('#steps'),
  [
    ['高 (240)', 240],
    ['中 (160)', 160],
    ['低 (96)', 96],
  ],
  phone ? 96 : 160,
);
fillSelect(
  $('#seconds'),
  [
    ['4秒', 4],
    ['4.5秒', 4.5],
    ['5秒', 5],
    ['6秒', 6],
  ],
  5,
);
const setting = (id: string) => Number($<HTMLSelectElement>(id).value);
// ?steps= overrides the step limit, beyond the menu's choices, for tests.
const stepsOverride = Number(new URLSearchParams(location.search).get('steps') ?? 0);

// ---------------------------------------------------------------- flight state

let flying = false;
let flightStart = 0;
/** Time through the flight, 0 to 1. ?u= holds one moment of it, for tests. */
const held = new URLSearchParams(location.search).get('u');
let moment = Number(held ?? 0);
let flightFrames: number[] = [];
/** ?t= holds the clock, in seconds, for tests of the idle motion. */
const heldTime = new URLSearchParams(location.search).get('t');

/** From rest, ever faster: the camera is at top speed as it enters the rift. */
const easeFlight = (u: number) => u * u;

function fly() {
  if (flying) return;
  if (moment >= 1) reset();
  flying = true;
  flightStart = performance.now();
  flightFrames = [];
  $('#summary').textContent = '';
}

function reset() {
  flying = false;
  moment = 0;
}

function finish() {
  flying = false;
  const sorted = [...flightFrames].sort((a, b) => b - a);
  const average = flightFrames.reduce((sum, ms) => sum + ms, 0) / flightFrames.length;
  const worst = sorted.slice(0, Math.max(1, Math.floor(sorted.length / 100)));
  const worstAverage = worst.reduce((sum, ms) => sum + ms, 0) / worst.length;
  $('#summary').textContent =
    `飛行の結果 (${setting('#seconds')}秒, ${flightFrames.length}フレーム)\n` +
    `平均 ${(1000 / average).toFixed(1)} fps (${average.toFixed(1)} ms)\n` +
    `遅い1% ${(1000 / worstAverage).toFixed(1)} fps (${worstAverage.toFixed(1)} ms)`;
}

renderer.domElement.addEventListener('pointerdown', fly);
$('#fly').addEventListener('click', fly);
$('#reset').addEventListener('click', () => {
  reset();
  $('#summary').textContent = '';
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'Space') {
    event.preventDefault();
    fly();
  } else if (event.key === 'r') reset();
});

// ---------------------------------------------------------------- frame loop

let lastTime = performance.now();
const recent: number[] = [];
let frame = 0;
let hudTimer = 0;

let lastSize = '';

function resize(scale: number) {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (width * height))) * scale;
  const size = `${width}x${height}@${ratio}`;
  if (size !== lastSize) {
    lastSize = size;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
  }
  renderer.getDrawingBufferSize(resolution);
  // Keep the opening view's vertical field of view; wider screens see more at the sides.
  viewScale.set(VIEW_TAN_HALF * (resolution.x / resolution.y), VIEW_TAN_HALF);
}

function tick(now: number) {
  const delta = now - lastTime;
  lastTime = now;
  recent.push(delta);
  if (recent.length > 60) recent.shift();

  if (flying) {
    flightFrames.push(delta);
    moment = Math.min((now - flightStart) / 1000 / setting('#seconds'), 1);
    if (moment >= 1) finish();
  }
  const seconds = heldTime === null ? now / 1000 : Number(heldTime);
const since = STRIKES.map((strike) => (moment - strike) * setting('#seconds'));

  const uniforms = material.uniforms;
  const position = cameraAt(easeFlight(moment));
  // The camera never turns: it looks the way the opening view does, all the way in.
  const forward = new Vector3(...VIEW_FORWARD);
  const right = new Vector3().crossVectors(new Vector3(0, 1, 0), forward).normalize();
  const up = new Vector3().crossVectors(forward, right);
  // Only the strikes jolt it: hardest at first, and between the last two a low rumble.
  let jolt = since[1] > 0 && since[2] < 0 ? 0.0016 : 0;
  since.forEach((s, i) => (jolt += SHAKE[i] * flare(s, SHAKE_DECAY[i])));
  if (calm) jolt *= 0.15;
  if (jolt > 1e-5) {
    const beat = moment * setting('#seconds');
    const roll = jolt * 0.8 * Math.sin(beat * 53 + 1);
    forward.addScaledVector(right, jolt * (0.7 * Math.sin(beat * 71) + 0.4 * Math.sin(beat * 113 + 2)));
    forward.addScaledVector(up, jolt * (0.8 * Math.cos(beat * 63) + 0.4 * Math.sin(beat * 127))).normalize();
    right.addScaledVector(up, roll).addScaledVector(forward, -right.dot(forward)).normalize();
    up.crossVectors(forward, right);
  }
  cameraBasis.set(right.x, up.x, forward.x, right.y, up.y, forward.y, right.z, up.z, forward.z);
  uniforms.viewOrigin.value.set(...position);
  // The planet stays where it is, part of the sky.
  uniforms.planetCenter.value.set(...path.planetAt(0));
  uniforms.riftLight.value =
    0.2 * Math.min(Math.max(since[0] * 10, 0), 1) + 0.25 * Math.min(Math.max(since[1] * 10, 0), 1) + 0.55 * Math.min(Math.max(since[2] * 5, 0), 1) +
    0.4 * flare(since[0], 6) + 0.7 * flare(since[1], 6) + 1.2 * flare(since[2], 4) + 1.6 * flare(since[2], 11);
  uniforms.waveRadius.value.fromArray(since.map((s) => Math.max(s, 0) * WAVE_SPEED));
  uniforms.wavePush.value.fromArray(since.map((s, i) => WAVE_PUSH[i] * flare(s, 1.1)));
  // Only in flight: between the clouds, until the rift outshines them.
  uniforms.ghosts.value = ramp(moment, 0.12, 0.3) * (1 - ramp(moment, 0.8, 0.92));
  uniforms.whiteout.value = ramp(moment, 0.91, 0.99);
  uniforms.time.value = seconds;
  uniforms.frame.value = frame++ % 64;
  uniforms.maxSteps.value = stepsOverride || setting('#steps');

  resize(flying ? setting('#flight-scale') : setting('#rest-scale'));
  // The view widens with speed.
  viewScale.multiplyScalar((1 + 0.3 * moment ** 3) * (1 + (calm ? 0 : 0.07) * flare(since[2], 6)));
  rift.render(renderer, since, seconds, resolution.x, resolution.y);
  renderer.render(scene, camera);

  if (now - hudTimer > 250) {
    hudTimer = now;
    const average = recent.reduce((sum, ms) => sum + ms, 0) / recent.length;
    $('#stats').textContent =
      `${(1000 / average).toFixed(1)} fps  ${average.toFixed(1)} ms\n` +
      `${resolution.x}x${resolution.y}  ${flying ? '飛行中' : moment >= 1 ? '到着' : '静止'}  ${(moment * 100).toFixed(0)}%\n` +
      `雲 ${layout.masses.length} 個  焼き込み ${bakeMs.toFixed(0)} ms`;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
