import { HalfFloatType, MathUtils, NoToneMapping, PerspectiveCamera, Scene, Timer, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Avatar, slouch } from './avatar';
import { holo, PALETTES, setPalette } from './hologram-material';
import { personalModels } from './personal';
import type { Motion } from './retarget';
import { buildStage, stage } from './stage';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const params = new URLSearchParams(location.search);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const container = $('#scene');
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = NoToneMapping;
container.append(renderer.domElement);
const scene = new Scene();
const camera = new PerspectiveCamera(26, 1, 0.1, 100);
const { pedestal, star, sky } = buildStage();
scene.add(sky, pedestal);

const composer = new EffectComposer(renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.32, 0.55, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const message = (text: string) => ($('#message').textContent = text);

// ---------------------------------------------------------------- the character

let avatar: Avatar | null = null;
let loading = 0;

async function show(url: string) {
  const turn = ++loading;
  message('読み込み中…');
  try {
    const next = await Avatar.load(url);
    if (turn !== loading) return next.dispose();
    avatar?.dispose();
    avatar = next;
    scene.add(next.root);
    message(next.problem && `録画した動きは使えません: ${next.problem}`);
    await loadMotions(next);
    listActions();
    arrive();
  } catch (error) {
    if (turn === loading) message(`読み込めませんでした: ${(error as Error).message}`);
  }
}

/** Motions saved by the tracker. Only the dev server keeps them. */
async function loadMotions(target: Avatar) {
  if (!import.meta.env.DEV) return;
  const names: string[] = await fetch('/__motions/').then((response) => response.json());
  for (const name of names) {
    const motion: Motion = await fetch(`/__motions/${encodeURIComponent(name)}`).then((response) => response.json());
    target.addMotion({ ...motion, name });
  }
}

const LABELS: Record<string, string> = { idle: '待機', agree: 'うなずく', headShake: '首を振る', walk: '歩く', run: '走る', SambaDance: '踊る' };
function listActions() {
  $('#actions').replaceChildren(
    ...[...avatar!.clips.keys()].map((name) => {
      const button = document.createElement('button');
      button.textContent = LABELS[name] ?? name;
      button.dataset.name = name;
      button.addEventListener('click', () => act(name));
      return button;
    }),
  );
}

function act(name: string) {
  if (!avatar) return;
  avatar.play(name);
  glitch = calm ? 0 : 1;
}

// ---------------------------------------------------------------- arrival

/** Seconds since the arrival began: the shards gather, the circle lights, the body builds up. */
let since = 100;
let glitch = 0;
function arrive() {
  since = calm ? 100 : 0;
}
const span = (from: number, to: number) => MathUtils.clamp((since - from) / (to - from), 0, 1);
const smooth = (x: number) => x * x * (3 - 2 * x);

// ---------------------------------------------------------------- controls

$('#replay').addEventListener('click', arrive);
const model = $<HTMLSelectElement>('#model');
const personal = await personalModels(model);
const address = () => personal.find(m => m.id === model.value)?.url ?? `/models/${model.value}.glb`;
model.value = params.get('model') ?? '';
if (!model.value) model.selectedIndex = 0;
model.addEventListener('change', () => show(address()));

function open(file: File | undefined) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  show(url).finally(() => URL.revokeObjectURL(url));
}
$<HTMLInputElement>('#glb').addEventListener('change', (event) => open((event.target as HTMLInputElement).files?.[0]));
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  open(event.dataTransfer?.files[0]);
});

const palette = $<HTMLSelectElement>('#palette');
palette.append(...Object.keys(PALETTES).map((name) => new Option(name, name)));
palette.addEventListener('change', () => setPalette(palette.value));
if (params.has('palette')) setPalette((palette.value = params.get('palette')!));
const backdrop = $<HTMLSelectElement>('#backdrop');
backdrop.value = params.get('backdrop') ?? '0';
const setBackdrop = () => (stage.daylight.value = Number(backdrop.value));
backdrop.addEventListener('change', setBackdrop);
setBackdrop();

for (const [label, uniform, max] of [
  ['本人の色', holo.keepColor, 1],
  ['濃さ', holo.solidity, 1],
  ['走査線', holo.scan, 1],
  ['輪郭の光', holo.edge, 2],
  ['下からの光', holo.underlight, 2],
  ['首の前傾', slouch, 1],
] as const) {
  const row = document.createElement('label');
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: '0', max: String(max), step: '0.01' });
  input.value = String(uniform.value);
  input.addEventListener('input', () => (uniform.value = Number(input.value)));
  row.append(label, input);
  $('#sliders').append(row);
}

// Closing in on the face: the button goes all the way, the wheel (or a pinch on a trackpad) anywhere between.
const near = { goal: 0, now: 0 };
/** 0: the view narrows from where the camera stands. 1: the camera itself walks up. */
const walkUp = { goal: 0, now: 0 };
const lens = $<HTMLSelectElement>('#lens');
lens.value = '0';
lens.addEventListener('change', () => (walkUp.goal = Number(lens.value)));
const closeup = $<HTMLButtonElement>('#closeup');
function closeIn(goal: number) {
  near.goal = MathUtils.clamp(goal, 0, 1);
  closeup.setAttribute('aria-pressed', String(near.goal > 0.5));
  closeup.textContent = near.goal > 0.5 ? '全身に戻る' : '顔に寄る';
}
closeup.addEventListener('click', () => closeIn(near.goal > 0.5 ? 0 : 1));
container.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    closeIn(near.goal - MathUtils.clamp(pixels, -100, 100) * (event.ctrlKey ? 0.01 : 0.0015));
  },
  { passive: false },
);

// Drag turns the character, with some follow-through; a click asks for an action.
let turn = 0;
let spin = 0;
let grab: { x: number; moved: number } | null = null;
container.addEventListener('pointerdown', (event) => {
  grab = { x: event.clientX, moved: 0 };
  container.setPointerCapture(event.pointerId);
});
addEventListener('pointermove', (event) => {
  if (avatar) avatar.target = { x: (event.clientX / innerWidth) * 2 - 1, y: 1 - (event.clientY / innerHeight) * 2 };
  if (!grab) return;
  const dx = event.clientX - grab.x;
  grab.x = event.clientX;
  grab.moved += Math.abs(dx);
  turn += dx * MathUtils.lerp(0.008, 0.005, near.now);
  spin = dx * MathUtils.lerp(0.4, 0.03, near.now);
});
addEventListener('pointerup', () => {
  if (grab && grab.moved < 4 && avatar) {
    const others = [...avatar.clips.keys()].filter((name) => name !== avatar!.current);
    if (others.length) act(others[Math.floor(Math.random() * others.length)]);
  }
  grab = null;
});

// ---------------------------------------------------------------- frame loop

let lastSize = '';
function resize() {
  const { clientWidth: width, clientHeight: height } = container;
  const ratio = Math.min(devicePixelRatio, 2, Math.sqrt((2560 * 1440) / (width * height)));
  const size = `${width}x${height}@${ratio}`;
  if (size === lastSize) return;
  lastSize = size;
  renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  composer.setPixelRatio(ratio);
  composer.setSize(width, height);
  camera.aspect = width / height;
}

const timer = new Timer();
timer.connect(document);
let seconds = 0;
let frames = 0;
let counted = performance.now();
const eye = { x: 0, y: 0 };
const face = new Vector3(0, 1.6, 0);
const aim = new Vector3();

function step(delta: number) {
  seconds += delta;
  since += delta;
  stage.time.value = holo.time.value = seconds;
  stage.gather.value = span(0, 1.5);
  stage.power.value = smooth(span(1.1, 1.9)) + 1.4 * Math.exp(-Math.max(since - 1.5, 0) * 3) * span(1.35, 1.5);
  holo.reveal.value = 1 - (1 - span(1.6, 3.4)) ** 2;
  glitch = MathUtils.damp(glitch, 0, 7, delta);
  holo.glitch.value = glitch + 0.25 * (1 - span(3.2, 3.7)) * span(1.6, 1.7);
  star.rotation.y = -seconds * 0.11;

  if (!grab) {
    turn += spin * delta;
    spin = MathUtils.damp(spin, 0, 3, delta);
    // Left alone, it comes back to face you; close up it stays as you turned it.
    if (near.goal < 0.5 && Math.abs(spin) < 0.05) turn = MathUtils.damp(turn, Math.round(turn / (Math.PI * 2)) * Math.PI * 2, 0.8, delta);
  }
  if (avatar) {
    avatar.root.rotation.y = turn;
    avatar.update(delta);
    eye.x = MathUtils.damp(eye.x, avatar.target.x, 2.5, delta);
    eye.y = MathUtils.damp(eye.y, avatar.target.y, 2.5, delta);
  }
  // Room for the panel on wide screens; further back on narrow ones, so the star still fits.
  const back = Math.max(5.6, 4.6 / camera.aspect);
  camera.position.set(eye.x * 0.35, 1.25 + eye.y * 0.15, back);
  // On a phone the panel takes the bottom of the screen, so the body stands higher.
  const phone = innerWidth <= 640;
  aim.set(0, phone ? 0.2 : 0.86, 0);
  // From nearer by the face changes shape, so by default the camera stays and only its view narrows.
  near.now = calm ? near.goal : MathUtils.damp(near.now, near.goal, 4, delta);
  const head = avatar?.retargeter?.bone('Head');
  if (head) face.lerp(head.getWorldPosition(new Vector3()).add(new Vector3(0, 0.06, 0)), 1 - Math.exp(-8 * delta));
  const full = 2 * back * Math.tan(MathUtils.degToRad(13));
  const tight = Math.max(0.46, 0.36 / camera.aspect);
  const tall = full * (tight / full) ** near.now;
  // How far the aim has to move for the face to glide in evenly as the view narrows.
  const share = (full - tall) / (full - tight);
  aim.lerp(phone ? new Vector3(face.x, face.y - 0.17 * tight, face.z) : face, share);
  // Either way the face is as large, and seen from the same angle.
  walkUp.now = calm ? walkUp.goal : MathUtils.damp(walkUp.now, walkUp.goal, 4, delta);
  const closer = (tall / full) ** walkUp.now;
  camera.position.sub(aim).multiplyScalar(closer).add(aim);
  camera.fov = MathUtils.radToDeg(2 * Math.atan(tall / 2 / (back * closer)));
  camera.lookAt(aim);
  camera.updateProjectionMatrix();
}

function frame() {
  timer.update();
  resize();
  step(Math.min(timer.getDelta(), 0.1));
  composer.render();
  frames++;
  const now = performance.now();
  if (now - counted > 500) {
    $('#stats').textContent = `${((frames * 1000) / (now - counted)).toFixed(0)} fps  ${renderer.domElement.width}×${renderer.domElement.height}`;
    frames = 0;
    counted = now;
  }
}
renderer.setAnimationLoop(frame);

if (import.meta.env.DEV) {
  // Tests stop the clock and step it themselves.
  Object.assign(window, {
    hologram: {
      hold: () => renderer.setAnimationLoop(null),
      step(delta: number) {
        resize();
        step(delta);
        composer.render();
      },
      arrive,
      act,
      get avatar() {
        return avatar;
      },
    },
  });
}
show(address());
