import { HalfFloatType, InstancedMesh, MathUtils, Mesh, PCFShadowMap, PerspectiveCamera, PointLight, Raycaster, Scene, Timer, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget, type Object3D } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { air, setHaze, SUN } from './air';
import { Clouds } from './clouds';
import { Deck } from './deck';
import { clamp01, DEFAULTS, ease, EYE, measure, type Dims, type Settings } from './dims';
import { FloorMesh, glow } from './detail';
import { Floors, KINDS, type Side } from './floors';
import { FinishPass, ScenePass } from './lens';
import { footing, type Space, Walker } from './body';
import { Rays } from './rays';
import { Smoke } from './smoke';
import { flow, surroundings, Tower } from './world';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const params = new URLSearchParams(location.search);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const container = $('#scene');
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
container.append(renderer.domElement);
const scene = new Scene();
const camera = new PerspectiveCamera(DEFAULTS.fov, 1, 0.2, 60000);
camera.rotation.order = 'YXZ';
const around = surroundings(scene, renderer);
const clouds = new Clouds();
const rays = new Rays();
scene.add(...clouds.parts, rays.mesh);
/** Warm light from inside whichever floor is open. */
const hearth = new PointLight(0xffb070, 0, 34, 0.9);
scene.add(hearth);

const composer = new EffectComposer(renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }));
const picture = new ScenePass(scene, camera);
const finish = new FinishPass();
composer.addPass(picture);
composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.32, 0.6, 1));
composer.addPass(finish);
finish.uniforms.depth.value = picture.uniforms.depth.value;

// ---------------------------------------------------------------- the tower, rebuilt when a measure changes

const settings: Settings = { ...DEFAULTS };
for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
  const value = Number(params.get(key));
  if (params.has(key) && Number.isFinite(value)) settings[key] = value;
}
let d: Dims;
const walker = new Walker();
let world: Tower;
let smoke: Smoke;
let floors: Floors;
let deck: Deck;
/** How fast time runs: below 1 to look closely at a movement. */
let pace = 1;

function dispose(object: Object3D) {
  scene.remove(object);
  object.traverse((child) => {
    if (child instanceof Mesh) child.geometry.dispose();
    if (child instanceof InstancedMesh) child.dispose();
  });
}

function build() {
  if (d) [world.root, floors.root, deck.root, smoke.mesh].forEach(dispose);
  shaded = '';
  d = measure(settings);
  world = new Tower(d);
  smoke = new Smoke(d);
  floors = new Floors(d);
  deck = new Deck(d);
  scene.add(world.root, floors.root, deck.root, smoke.mesh);
  clouds.bake(renderer, d);
  around.measure(d);
  rays.measure(d);
  const { deck: hull } = d;
  picture.uniforms.hull.value.set(hull.bow, hull.side, hull.back).addScalar(0.8);
  picture.uniforms.hole.value = d.corner + 0.25;
  picture.uniforms.tall.value.set(-hull.hull - 1, Math.max(4.5, settings.person + 2.5));
  // The heart, and the beam's mouth under the cloud.
  air.airLamps.value[0].set(0, d.a * 1.1, 0, 0.30);
  air.airLamps.value[1].set(0, d.top + d.s.floor * 0.9, 0, 0.08);
  walker.put(d.deck.visitor, 0, 0, true);
}

// ---------------------------------------------------------------- riding the deck

const BUILDING = () => settings.floors + 1;
let stop = 0;
let height = 0;
let speed = 0;
let ride: Glide | null = null;
let doorsOpen = true;
/** The deck's way round the tower: half turns made, even at the front and odd at the back. */
let half = 0;
let angle = 0;
let spin = 0;
let round: Glide | null = null;

/** A move that starts at the present speed and ends at rest. */
class Glide {
  private t = 0;
  private c: number[];
  constructor(from: number, v: number, readonly to: number, private time: number) {
    const span = to - from;
    v *= time;
    this.c = [from, v, 0, 10 * span - 6 * v, -15 * span + 8 * v, 6 * span - 3 * v];
  }
  /** Moves on, giving the new place and speed. */
  step(dt: number): [number, number] {
    this.t = Math.min(this.time, this.t + dt);
    if (this.done) return [this.to, 0];
    const u = this.t / this.time;
    const c = this.c;
    return [
      c[0] + u * (c[1] + u * (c[2] + u * (c[3] + u * (c[4] + u * c[5])))),
      (c[1] + u * (2 * c[2] + u * (3 * c[3] + u * (4 * c[4] + u * 5 * c[5])))) / this.time,
    ];
  }
  get done() {
    return this.t >= this.time;
  }
}

const startRide = (to: number, time: number) => (ride = new Glide(height, speed, to, time));
const side = (): Side => (half % 2 ? 'back' : 'front');
const isProject = (at: number) => at > 0 && at < BUILDING();

/** Sends the deck to a stop. It keeps to its side of the tower unless told, or unless there is only a front. */
function goTo(next: number, to: Side = side()) {
  next = MathUtils.clamp(Math.round(next), 0, BUILDING());
  intro = null;
  if (!isProject(next)) to = 'front';
  if (next === stop && to === side()) return board();
  if (to !== side()) goRound(half > 0 ? -1 : 1, false);
  if (next !== stop) {
    stop = next;
    const y = d.stopY(stop);
    if (!calm) startRide(y, MathUtils.clamp(1.7 + Math.abs(y - height) / 62, 2, 6.5));
  }
  doorsOpen = true;
  if (calm) jump(stop);
  board();
  face();
  refresh();
}

/** Takes the deck half way round the tower: 1 to the visitor's right, -1 to their left. */
function goRound(way: 1 | -1, alone = true) {
  if (alone && !isProject(stop)) return;
  half += way;
  round = new Glide(angle, spin, half * Math.PI, 3.8);
  if (!alone) return;
  intro = null;
  doorsOpen = true;
  if (calm) jump(stop);
  board();
  face();
  refresh();
}

/** Straight to a stop, everything already open. */
function jump(to: number) {
  stop = to;
  if (!isProject(to)) half = 0;
  ride = round = null;
  speed = spin = 0;
  height = d.stopY(to);
  angle = half * Math.PI;
  floors.list.forEach((floor) => floor.snap(floor.index + 1 === to && doorsOpen ? side() : null));
  deck.place(height, angle);
}

function moveDeck(dt: number) {
  // Doors shut before the deck leaves. Over the core it stands out from the tower, so it has to be
  // back at the front before it goes there.
  if (floors.list.every((floor) => floor.closed)) {
    if (ride && !(round && stop === 0)) [height, speed] = ride.step(dt);
    if (round) [angle, spin] = round.step(dt);
    if (ride?.done) ride = null;
    if (round?.done) round = null;
  }
  for (const floor of floors.list) floor.open = !ride && !round && doorsOpen && floor.index + 1 === stop ? side() : null;
  deck.place(height, angle);
  // The map follows the deck itself, not where it is headed.
  deck.mark(height < d.floorY(0) - d.pitch / 2 ? 0 : MathUtils.clamp(Math.round((height - d.floorY(0)) / d.pitch) + 1, 1, BUILDING()));
}

// ---------------------------------------------------------------- the visitor's eye

type Mode = 'walk' | 'free';
let mode: Mode = 'walk';
/** The visitor on foot, and where they are when flying. */
const fly = new Vector3();
const drift = new Vector3();
const look = { yaw: 0, pitch: 0 };
let turnTo: { yaw: number; pitch: number } | null = null;
let blend: { pos: Vector3; yaw: number; pitch: number; t: number; time: number } | null = null;
let shot: { pos: Vector3; yaw: number; pitch: number } | null = null;

const forward = (yaw: number, pitch: number) =>
  new Vector3(-Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));

const restPitch = () => (stop === 0 ? 0.2 : 0.1);

function face() {
  // The short way round, however many turns were made in flight.
  look.yaw = MathUtils.euclideanModulo(look.yaw + Math.PI, Math.PI * 2) - Math.PI;
  turnTo = { yaw: 0, pitch: restPitch() };
}

/** On the deck the view turns with it: `look` is measured from the way to the tower. */
const aboard = () => mode === 'walk' && walker.aboard;
const heading = () => look.yaw + (aboard() ? angle : 0);

/** Lets the eye glide from where it is now to wherever it belongs. */
function glide(time: number) {
  if (!calm) blend = { pos: camera.position.clone(), yaw: heading(), pitch: look.pitch, t: 0, time };
}

/** Whether they stand where the deck can set off with them: not on a gangway, the stair or an arm that folds. */
function settled() {
  const { x, z } = walker.feet;
  const way = Math.atan2(z, x);
  const r = Math.hypot(x, z);
  return aboard() && r > d.deck.inner + 0.7 && r < d.deckRadius(way) - 0.2 && Math.abs(way) < 1.27;
}

/** Back to the visitor's place on the deck, from wherever they are; nothing if they are on it. */
function board() {
  if (settled() && !shot) return;
  glide(1.8);
  shot = null;
  walker.put(d.deck.visitor, 0, 0, true);
  look.yaw = 0;
  look.pitch = restPitch();
  turnTo = null;
  drift.set(0, 0, 0);
  mode = 'walk';
  refresh();
}

function takeOff() {
  if (mode === 'free') return;
  intro = null;
  look.yaw = heading();
  mode = 'free';
  shot = blend = turnTo = null;
  fly.copy(camera.position);
  drift.set(0, 0, 0);
  refresh();
}

/** Stops flying, right here: on their feet, or falling. */
function drop() {
  if (mode === 'walk') return;
  walker.put(fly.x, Math.max(0, fly.y - EYE), fly.z, false);
  shot = blend = turnTo = null;
  mode = 'walk';
  refresh();
}

/** Everything there is to walk on or into, where it is now. */
function spaces(): [Space[], Space] {
  const own = deck.space;
  return [[own, { solids: world.solids.list, turn: 0, x: 0, y: 0 }, ...floors.spaces()], own];
}

const SHOTS: Record<string, { name: string; at: () => [Vector3, Vector3] }> = {
  whole: { name: '全景', at: () => [new Vector3(d.top * 2.05, d.top * 0.22, d.top * 1.45), new Vector3(0, d.top * 0.74, 0)] },
  below: { name: '地上から見上げる', at: () => [new Vector3(d.a * 3.4, EYE, d.a * 1.9), new Vector3(0, d.top * 0.62, 0)] },
  core: { name: 'コアの前', at: () => [new Vector3(d.a * 2.2, EYE, d.a * 0.15), new Vector3(0, d.a * 0.8, 0)] },
  above: { name: '上から見下ろす', at: () => [new Vector3(d.a * 6.5, d.top * 0.93, d.a * 3), new Vector3(0, d.top * 0.2, 0)] },
  lock: { name: '扉の正面', at: () => {
    const y = d.floorY(MathUtils.clamp(stop, 1, settings.floors) - 1) + d.s.floor / 2;
    return [new Vector3(d.a + d.s.floor * 1.15, y + 0.4, 0), new Vector3(d.a, y, 0)];
  } },
  lab: { name: '裏側のラボ', at: () => {
    const y = d.floorY(MathUtils.clamp(stop, 1, settings.floors) - 1) + d.s.floor * 0.5;
    return [new Vector3(-d.a - d.s.floor * 1.5, y + 2.5, -d.a * 0.55), new Vector3(-d.a * 0.4, y - 0.8, 0)];
  } },
  side: { name: 'デッキを横から', at: () => {
    const x = deck.root.position.x + d.a * Math.cos(angle);
    return [new Vector3(x + d.a * 0.6 * Math.cos(angle), height + d.a * 0.9, d.a * 5.4), new Vector3(x, height + d.a * 0.1, 0)];
  } },
};

function view(name: string) {
  const [pos, target] = SHOTS[name].at();
  const to = target.clone().sub(pos).normalize();
  const from = camera.position.clone();
  const now = { yaw: heading(), pitch: look.pitch };
  intro = null;
  mode = 'free';
  shot = { pos, yaw: Math.atan2(to.z, -to.x), pitch: Math.asin(to.y) };
  fly.copy(pos);
  drift.set(0, 0, 0);
  look.yaw = shot.yaw;
  look.pitch = shot.pitch;
  turnTo = null;
  blend = calm ? null : { pos: from, ...now, t: 0, time: 2 };
  refresh();
}

/** Where the deck was a moment ago, to know the wind of the ride. */
const rode = { at: new Vector3(), angle: 0 };
const gust = new Vector3();
/** How far the visitor's knees give as the deck sets off or lands, in metres. */
let sink = 0;
let fell = 0;

/** The wind of moving: the world beyond the deck is smeared, hardest where a gust passes. */
function feel(dt: number) {
  // Only the deck's own movement counts, not a walk about on it.
  const spot = aboard() ? walker.feet : new Vector3(d.deck.visitor, 0, 0);
  const up = new Vector3(0, 1, 0);
  gust.copy(spot).applyAxisAngle(up, angle).add(deck.root.position).sub(spot.clone().applyAxisAngle(up, rode.angle).add(rode.at)).divideScalar(Math.max(dt, 1e-3));
  rode.at.copy(deck.root.position);
  rode.angle = angle;
  const riding = aboard() && !blend;
  // A jump is not a ride.
  if (gust.length() > 400 || dt === 0) gust.set(0, 0, 0);
  const push = MathUtils.clamp((gust.y - fell) / Math.max(dt, 1e-3) / 60, -1, 1);
  fell = gust.y;
  if (dt > 0) sink += (push * 0.07 * Number(riding && !calm) * Math.min(1, settings.wind) - sink) * (1 - Math.exp(-dt * 5));
  const u = picture.uniforms;
  const shutter = riding && !calm ? 0.009 * settings.wind : 0;
  u.move.value.copy(gust).multiplyScalar(shutter);
  u.turn.value = (round ? spin : 0) * shutter;
  const pace = gust.length();
  u.gust.value = shutter && 2.2 * MathUtils.smoothstep(pace, 6, 42);
  if (pace > 1) u.upright.value = Math.abs(gust.y) / pace;
  u.deck.value.copy(deck.root.position);
  u.points.value.set(Math.cos(angle), Math.sin(angle));
}

/** Finds the sun in the picture; its shafts fade as it leaves it. */
function shine() {
  const at = new Vector3().copy(camera.position).addScaledVector(SUN, 5000).project(camera);
  const ahead = camera.getWorldDirection(new Vector3()).dot(SUN);
  const out = Math.max(Math.abs(at.x), Math.abs(at.y));
  finish.uniforms.sun.value.set(at.x / 2 + 0.5, at.y / 2 + 0.5, ahead > 0.1 ? 0.9 * Math.min(1.5, settings.haze) * MathUtils.smoothstep(1.18 - out, 0, 0.3) : 0);
}

const keys = new Set<string>();

/** The floor that stood open a moment ago; -1 for none. */
let entered = -1;

function moveEye(dt: number) {
  const side = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const ahead = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const sinking = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const lift = Number(keys.has('Space')) - Number(sinking);
  const flat = forward(heading(), 0);
  const right = new Vector3(-flat.z, 0, flat.x);
  const [around, own] = spaces();
  // Doors shutting on someone inside take them back to the deck.
  const open = floors.entered?.index ?? -1;
  if (entered >= 0 && open !== entered && mode === 'walk') {
    const at = walker.where(own);
    const up = at.y - floors.list[entered].y;
    if (up > 0 && up < d.s.floor && Math.hypot(at.x, at.z) < d.corner && !settled()) board();
  }
  entered = open;
  if (mode === 'walk') {
    const wish = flat.clone().multiplyScalar(ahead).addScaledVector(right, side);
    if (wish.length() > 1) wish.normalize();
    wish.multiplyScalar(keys.has('KeyE') ? 12 : 5.5);
    const was = aboard();
    const from = camera.position.clone();
    const thrown = walker.move(dt, blend ? new Vector2() : new Vector2(wish.x, wish.z), around, own);
    if (was !== aboard()) look.yaw += was ? angle : -angle;
    // Dropped inside something: let the eye travel out of it.
    if (thrown > 1.2 && !blend && !calm) blend = { pos: from, yaw: heading(), pitch: look.pitch, t: 0, time: 0.6 };
  } else {
    const pace = keys.has('KeyE') ? 170 : 45;
    const wish = forward(look.yaw, look.pitch).multiplyScalar(ahead).addScaledVector(right, side).add(new Vector3(0, lift * 0.7, 0)).multiplyScalar(pace);
    drift.lerp(wish, 1 - Math.exp(-dt * 4));
    const feet = fly.y - EYE;
    fly.addScaledVector(drift, dt);
    // Coming down onto anything lands on it.
    const under = footing(fly, feet + 0.01, around).y;
    if (sinking && !blend && fly.y - EYE <= under) {
      fly.y = under + EYE;
      drop();
    }
    fly.y = Math.max(EYE, fly.y);
  }
  if (turnTo) {
    const k = 1 - Math.exp(-dt * 2.6);
    look.yaw += (turnTo.yaw - look.yaw) * k;
    look.pitch += (turnTo.pitch - look.pitch) * k;
  }
  let { pitch } = look;
  let yaw = heading();
  const gait = mode === 'walk' ? walker.gait(!calm) : { up: 0, right: 0, lean: 0 };
  if (mode === 'free') camera.position.copy(fly);
  else {
    camera.position.copy(walker.where(own)).add(new Vector3(0, EYE + gait.up - (aboard() ? sink : 0), 0));
    const facing = forward(yaw, 0);
    camera.position.add(new Vector3(-facing.z, 0, facing.x).multiplyScalar(gait.right));
  }
  if (blend) {
    blend.t += dt;
    const k = ease(clamp01(blend.t / blend.time));
    camera.position.lerpVectors(blend.pos, camera.position.clone(), k);
    const around = MathUtils.euclideanModulo(yaw - blend.yaw + Math.PI, Math.PI * 2) - Math.PI;
    yaw = blend.yaw + around * k;
    pitch = MathUtils.lerp(blend.pitch, pitch, k);
    if (k === 1) blend = null;
  }
  // A camera at rest looks along -z; yaw 0 here is -x.
  camera.rotation.set(pitch, yaw + Math.PI / 2, gait.lean);
}

// ---------------------------------------------------------------- arriving

/** Out of the portal under the cloud, down past every work, to the core; then a look back up. */
let intro: { t: number; landed: number; /** False once the visitor looks round for themselves. */ led: boolean } | null = null;

function arrive() {
  doorsOpen = true;
  half = 0;
  jump(BUILDING());
  mode = 'walk';
  shot = blend = null;
  walker.put(d.deck.visitor, 0, 0, true);
  look.yaw = 0;
  look.pitch = 0.12;
  turnTo = null;
  if (calm) {
    jump(0);
    look.pitch = restPitch();
  } else {
    stop = 0;
    intro = { t: 0, landed: Infinity, led: true };
  }
  refresh();
}

function playIntro(dt: number) {
  if (!intro) return;
  const before = intro.t;
  intro.t += dt;
  if (before < 0.9 && intro.t >= 0.9) {
    startRide(d.stopY(0), 8);
    if (intro.led) turnTo = { yaw: 0, pitch: -0.02 };
  }
  if (intro.t > 1 && !ride && intro.landed === Infinity) {
    intro.landed = intro.t;
    if (intro.led) turnTo = { yaw: 0, pitch: 0.95 };
  }
  if (intro.t > intro.landed + 2.6) {
    if (intro.led) face();
    intro = null;
  }
}

// ---------------------------------------------------------------- input

const canvas = renderer.domElement;
/** Playing: the cursor is held in the middle and the mouse turns the view. Otherwise the menu is up. */
const playing = () => document.pointerLockElement === canvas;

async function play() {
  try {
    await canvas.requestPointerLock();
  } catch {
    // For about a second after Escape the browser refuses to take the cursor back.
    await new Promise((resolve) => setTimeout(resolve, 1300));
    if (!playing()) await Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  }
}

document.addEventListener('pointerlockchange', () => {
  document.body.classList.toggle('playing', playing());
  keys.clear();
  if (!playing()) $('#panel').hidden = false;
});

/** Turns the view by as much as the mouse moved, at once. */
function turnView(dx: number, dy: number) {
  const rate = 0.0022 * settings.turn;
  look.yaw -= dx * rate;
  look.pitch = MathUtils.clamp(look.pitch - dy * rate, -1.5, 1.5);
  turnTo = null;
  if (intro) intro.led = false;
}

canvas.addEventListener('click', () => (playing() ? pick() : play()));
document.addEventListener('mousemove', (event) => {
  if (playing()) turnView(event.movementX, event.movementY);
});
// There is no cursor to hold on a touch screen: a finger pushes the view instead.
let finger: { x: number; y: number } | null = null;
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'touch') return;
  if (finger) turnView((finger.x - event.clientX) * 2, (finger.y - event.clientY) * 2);
  finger = { x: event.clientX, y: event.clientY };
});
for (const end of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(end, () => (finger = null));
// Once used, the panel gives the keyboard back.
// The keys go back to the tower once the mouse lets go; a slider moved by the arrow keys keeps them.
const letGo = (event: Event) => event.target instanceof HTMLInputElement && event.target.blur();
$('#panel').addEventListener('pointerup', letGo);
$('#panel').addEventListener('change', (event) => (event.target as HTMLInputElement).type === 'range' || letGo(event));
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (mode === 'free') drift.addScaledVector(forward(look.yaw, look.pitch), -event.deltaY * 0.5);
}, { passive: false });

const ray = new Raycaster();
/** A click with the map, or a floor of the tower itself, in the middle of the view calls the deck there. */
function pick() {
  ray.setFromCamera(new Vector2(0, 0), camera);
  const [hit] = ray.intersectObjects([deck.root, world.root, floors.root], true);
  if (!hit) return;
  if (hit.object === deck.map) return goTo(hit.instanceId!);
  if (hit.object instanceof FloorMesh) return goTo(hit.object.floorOf(hit.instanceId!) + 1, hit.object.userData.side);
  for (let o: Object3D | null = hit.object; o; o = o.parent) if (o.userData.stop) return goTo(o.userData.stop);
}

let tapped = -Infinity;
addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Space') {
    if (event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
  }
  keys.add(event.code);
  if (event.repeat) return;
  if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
    event.preventDefault();
    goTo(stop + (event.code === 'ArrowUp' ? 1 : -1));
  }
  if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
    event.preventDefault();
    goRound(event.code === 'ArrowRight' ? 1 : -1);
  }
  if (event.code === 'KeyR') goRound(1);
  if (event.code === 'KeyO') openAgain();
  if (event.code === 'KeyF') mode === 'walk' ? takeOff() : drop();
  if (event.code === 'Space') {
    // Once to jump, twice to fly.
    if (event.timeStamp - tapped < 320) takeOff();
    else if (mode === 'walk' && !blend) walker.jump();
    tapped = event.timeStamp;
  }
  if (event.code === 'KeyH') $('#panel').hidden = !$('#panel').hidden;
});
addEventListener('keyup', (event) => keys.delete(event.code));
addEventListener('blur', () => {
  keys.clear();
});

/** Shuts the doors at once and plays the opening from its start. */
function openAgain() {
  doorsOpen = true;
  floors.list[stop - 1]?.snap(null);
}

// ---------------------------------------------------------------- the panel

function button(parent: string, text: string, act: () => void, key = '') {
  const b = document.createElement('button');
  b.textContent = text;
  b.dataset.key = key;
  b.onclick = () => {
    act();
    b.blur();
  };
  $(parent).append(b);
}

function listStops() {
  $('#stops').replaceChildren();
  button('#stops', '建設中', () => goTo(BUILDING()), `stop${BUILDING()}`);
  for (let i = settings.floors; i >= 1; i--) button('#stops', String(i), () => goTo(i), `stop${i}`);
  button('#stops', 'コア階', () => goTo(0), 'stop0');
}

function refresh() {
  document.querySelectorAll<HTMLButtonElement>('button[data-key]').forEach((b) => {
    const on = b.dataset.key === `stop${stop}` || b.dataset.key === `mode-${mode}`;
    b.setAttribute('aria-pressed', String(on));
  });
  $('#where').textContent =
    stop === 0 ? 'コア階：図書館と案内' : stop === BUILDING() ? '建設中の階' : side() === 'back' ? `${stop}階の裏側：ラボ` : `${stop}階：${KINDS[(stop - 1) % KINDS.length]}型`;
}

/** What is still being judged by eye. The sizes are settled: they can only be changed in the URL (see `DEFAULTS`). */
const SLIDERS: [title: string, rows: [keyof Settings, string, number, number, number][]][] = [
  ['扉の煙：動き', [
    ['smokePush', '吹き出す勢い', 0, 3, 0.1],
    ['smokeCurl', 'うねり', 0, 3, 0.1],
    ['smokeSpread', '広がり', 0.3, 3, 0.1],
  ]],
  ['扉の煙：見た目', [
    ['smoke', '濃さ', 0, 4, 0.1],
    ['smokeLast', '残る長さ', 0.3, 3, 0.1],
    ['smokeFray', 'ちぎれ具合', 0, 1, 0.05],
  ]],
  ['操作', [['turn', '視点の感度', 0.2, 3, 0.1]]],
];

function remember() {
  const url = new URL(location.href);
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (settings[key] === DEFAULTS[key]) url.searchParams.delete(key);
    else url.searchParams.set(key, String(settings[key]));
  }
  history.replaceState(null, '', url);
}

let rebuild = 0;
for (const [title, rows] of SLIDERS) {
  $('#sliders').append(Object.assign(document.createElement('h3'), { textContent: title }));
  for (const [key, name, min, max, step] of rows) {
    const row = document.createElement('label');
    const value = document.createElement('output');
    const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String(step) });
    const show = () => {
      input.value = String(settings[key]);
      value.textContent = max === 1 ? `${Math.round(settings[key] * 100)}%` : `${settings[key]}倍`;
    };
    input.oninput = () => {
      settings[key] = Number(input.value);
      show();
      remember();
      tune();
      if (key !== 'puff') return;
      cancelAnimationFrame(rebuild);
      rebuild = requestAnimationFrame(() => clouds.bake(renderer, d));
    };
    // The vapour is only seen as the doors open: let go of its slider, and they open again.
    if (key.startsWith('smoke')) input.onchange = () => { if (mode === 'walk' && !ride && side() === 'front') openAgain(); };
    $('#reset').addEventListener('click', () => {
      settings[key] = DEFAULTS[key];
      show();
      input.dispatchEvent(new Event('input'));
    });
    show();
    row.append(name, input, value);
    $('#sliders').append(row);
  }
}

$<HTMLInputElement>('#slow').onchange = (event) => (pace = (event.target as HTMLInputElement).checked ? 0.25 : 1);
button('#views', 'デッキに戻る', board);
for (const [key, { name }] of Object.entries(SHOTS)) button('#views', name, () => view(key));
button('#acts', '裏側へ回る / 正面へ戻る (R)', () => goRound(1));
button('#acts', 'もう一度開く (O)', openAgain);
button('#acts', '開く / 閉じる', () => (doorsOpen = !doorsOpen));
button('#acts', '登場シーンを再生', arrive);

// ---------------------------------------------------------------- running

/** What can change without building anything again. */
function tune() {
  resize();
  setHaze(settings.haze);
  air.airFade.value = settings.fade;
  clouds.tint = settings.tint;
  rays.amount.value = settings.rays;
  flow.core.value.set(settings.coreBlur, Math.max(0.05, settings.coreSpeed));
  flow.pipe.value.set(settings.pipeBlur, Math.max(0.05, settings.pipeSpeed));
  smoke.tune(settings);
}

/** Finest first: most pixels to a point of the screen, the cloud's pixels, and the steps of its rays. */
const QUALITY = [[1.5, 2, 96], [1.25, 2.5, 72], [1, 3, 56], [0.75, 3, 44]] as const;
let quality = 0;
let slowFor = 0;

/** Steps the picture down when this computer cannot keep up with it for a while. Never back up, so it does not waver. */
function watch(seconds: number) {
  if (document.hidden || seconds > 0.25) return void (slowFor = 0);
  slowFor = seconds > 1 / 42 ? slowFor + seconds : Math.max(0, slowFor - seconds * 2);
  if (slowFor < 2.5 || quality === QUALITY.length - 1) return;
  slowFor = 0;
  quality++;
  resize();
}

function resize() {
  const [ratio, coarse, steps] = QUALITY[quality];
  clouds.coarse = coarse;
  clouds.steps = steps;
  renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

/** What the shadows were last drawn for, and how many frames ago. */
let shaded = '';
let stale = 0;

/** Shadows are drawn again only when something that casts one moves. */
function shade() {
  const now = [height, angle, ...floors.list.map((floor) => floor.at)].join();
  // The rings round the heart never stop turning, slowly.
  if (now === shaded && (stop !== 0 || ++stale < 3)) return;
  shaded = now;
  stale = 0;
  renderer.shadowMap.needsUpdate = true;
}

/** Draws everything once, seen or not, so nothing has to be made ready at the moment it first appears. */
function warm() {
  const hidden: Object3D[] = [];
  const culled: Object3D[] = [];
  scene.traverse((object) => {
    if (object instanceof FloorMesh) object.show([0]);
    if (!object.visible) hidden.push(object);
    if (object.frustumCulled) culled.push(object);
    object.visible = true;
    object.frustumCulled = false;
  });
  renderer.shadowMap.needsUpdate = true;
  clouds.render(renderer, camera);
  composer.render(0);
  for (const object of hidden) object.visible = false;
  for (const object of culled) object.frustumCulled = true;
}

let roofed = 0;
function step(real: number) {
  const dt = real * pace;
  playIntro(dt);
  moveDeck(dt);
  floors.update(dt);
  world.update(calm ? dt * 0.15 : dt);
  const floor = floors.list.find((one) => !one.closed);
  const lit = ease(floor?.way ?? 0);
  hearth.intensity = 26 * lit;
  air.airLamps.value[2].w = 0.05 * lit;
  if (floor) air.airLamps.value[2].set(d.a * (floor.glass ? -0.8 : 0.8) , floor.y + d.s.floor * 0.5, 0, 0.05 * lit);
  if (floor) hearth.position.set(d.a * (floor.glass ? -0.72 : 0.72), floor.y + d.s.floor * 0.6, 0);
  // The floor being built has no doors to wait for.
  roofed = MathUtils.clamp(roofed + (stop === BUILDING() && !ride && !round ? dt : -dt * 2), 0, 1);
  deck.reach(Math.max(lit, ease(roofed)));
  smoke.update(floor?.y ?? 0, floor?.since ?? 0, floor?.open === 'front' ? 1 : 0);
  moveEye(real);
  feel(dt);
  around.follow(camera.position, deck.root.position, angle);
  rays.follow(camera.position);
  floors.cull(camera);
  shade();
  finish.uniforms.time.value = glow.time.value;
  shine();
  clouds.render(renderer, camera);
  composer.render(dt);
}

build();
listStops();
tune();
warm();
const first = Number(params.get('stop') ?? NaN);
if (Number.isFinite(first)) {
  half = params.get('side') === 'back' ? 1 : 0;
  jump(MathUtils.clamp(Math.round(first), 0, BUILDING()));
  look.pitch = restPitch();
  refresh();
} else arrive();
if (params.get('view')! in SHOTS) view(params.get('view')!);

const timer = new Timer();
timer.connect(document);
let frames = 0;
let since = performance.now();
if (params.has('manual')) {
  // Tests advance time themselves: `await step(seconds)`.
  Object.assign(window, { lookAt: (x: number, y: number, z: number, yaw: number, pitch: number) => { takeOff(); shot = blend = null; fly.set(x, y, z); look.yaw = yaw; look.pitch = pitch; turnTo = null; }, step: (seconds: number) => { for (let t = 0; t < seconds - 1e-6; t += 1 / 60) step(1 / 60); }, goTo, goRound, view, openAgain, state: () => ({ stop, side: side(), angle, height, speed, slide: deck.root.position.x, mode, aboard: walker.aboard, grounded: walker.grounded, feet: walker.where(deck.space).toArray(), eye: camera.position.toArray(), yaw: camera.rotation.y, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }) });
  step(0);
} else {
  renderer.setAnimationLoop((now) => {
    timer.update(now);
    watch(timer.getDelta());
    step(Math.min(timer.getDelta(), 0.05));
    frames++;
    if (now - since > 500) {
      $('#stats').textContent = `高さ ${height.toFixed(0)}m / 全高 ${d.top.toFixed(0)}m · ${Math.round((frames * 1000) / (now - since))} fps · 画質 ${quality + 1}/${QUALITY.length}`;
      frames = 0;
      since = now;
    }
  });
}
