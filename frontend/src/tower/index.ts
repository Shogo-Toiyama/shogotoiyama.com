import { MathUtils, PCFShadowMap, PerspectiveCamera, PointLight, Raycaster, Scene, Vector2, Vector3, type Object3D, type WebGLRenderer } from 'three';
import { air, setHaze, SUN } from './air';
import { DONE, pose, type Pose, STOOD } from './arrival';
import { Bloom } from './bloom';
import { Clouds } from './clouds';
import { Deck } from './deck';
import { clamp01, DEFAULTS, ease, EYE, measure, type Settings } from './dims';
import { FloorMesh, glow } from './detail';
import { Hologram } from '../hologram';
import { Floors, type Side } from './floors';
import { BehindGlass } from './glass';
import { FinishPass, ScenePass } from './lens';
import { footing, type Space, Walker } from './body';
import { Rays } from './rays';
import { FORMING, GONE, Shards } from './shards';
import { Smoke } from './smoke';
import { flow, surroundings, Tower } from './world';

// The world past the portal: one tower between an endless ground and a great cloud, and the deck
// that carries the visitor and the hologram up and down it.

export interface Place {
  /** 0 is the core, then the floors from the oldest up, and last the one being built. */
  stop: number;
  side: Side;
  /** Whether a project belongs here, so that there is another side to go to. */
  project: boolean;
}

export interface TowerEvents {
  move(place: Place): void;
  /** The mouse turns the view (true), or is free for the page. */
  play(playing: boolean): void;
  /** The visitor is on their feet and may move. */
  stood(): void;
  /** One more piece of the world is built. */
  built(): void;
}

export type TowerWorld = Awaited<ReturnType<typeof createTower>>;

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Builds the world without showing it: until `enter`, the canvas is somebody else's. */
export async function createTower(renderer: WebGLRenderer, on: TowerEvents) {
  /** Lets the picture on screen move on between two long pieces of work. */
  const breathe = () => {
    on.built();
    return new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  };
  const canvas = renderer.domElement;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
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

  const picture = new ScenePass(scene, camera);
  const finish = new FinishPass();
  const bloom = new Bloom(new Vector2(256, 256), 0.32, 0.6, 1);
  const paint = () => {
    if (floors.glazed.length) behind.render(renderer, floors.glazed, floors.within);
    const drawn = picture.render(renderer);
    finish.render(renderer, drawn.texture, bloom.spill(renderer, drawn.texture));
  };
  finish.uniforms.depth.value = picture.uniforms.depth.value;
  await breathe();

  // ---------------------------------------------------------------- the tower

  const settings: Settings = { ...DEFAULTS };
  const d = measure(settings);
  const walker = new Walker();
  const world = new Tower(d);
  await breathe();
  const smoke = new Smoke(d);
  const floors = new Floors(d);
  await breathe();
  const deck = new Deck(d);
  // Twice life size.
  const hologram = new Hologram(calm, 2);
  deck.plinth.add(hologram.root);
  /** Where the visitor lands and gets up, out from the tower's axis on the deck: just inside the rail of the bow. */
  const spot = d.deck.bow - 3.6;
  const shards = new Shards(d.deckSlide(d.stopY(0)) + spot, new Vector3(d.deck.heart - spot, 0.5, 0));
  shards.root.position.x = spot;
  deck.root.add(shards.root);
  scene.add(world.root, floors.root, deck.root, smoke.mesh);
  const behind = new BehindGlass(scene, camera, [...floors.behindGlass, world.root], around.far);
  await breathe();
  clouds.bake(renderer, d);
  around.measure(d);
  rays.measure(d);
  picture.uniforms.hull.value.set(d.deck.bow, d.deck.side, d.deck.back).addScalar(0.8);
  picture.uniforms.hole.value = d.corner + 0.25;
  picture.uniforms.tall.value.set(-d.deck.hull - 1, 6);
  // The heart, and the beam's mouth under the cloud.
  air.airLamps.value[0].set(0, d.a * 1.1, 0, 0.30);
  air.airLamps.value[1].set(0, d.top + d.s.floor * 0.9, 0, 0.08);
  picture.uniforms.ceiling.value = d.top;
  walker.put(d.deck.visitor, 0, 0, true);
  await Promise.all([breathe(), hologram.load(settings.person)]);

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
    if (!live) return;
    next = MathUtils.clamp(Math.round(next), 0, BUILDING());
    intro = null;
    furnish();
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
    if (!live || (alone && !isProject(stop))) return;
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
    if (settled()) return;
    glide(1.8);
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
    blend = turnTo = null;
    fly.copy(camera.position);
    drift.set(0, 0, 0);
    refresh();
  }

  /** Stops flying, right here: on their feet, or falling. */
  function drop() {
    if (mode === 'walk') return;
    walker.put(fly.x, Math.max(0, fly.y - EYE), fly.z, false);
    blend = turnTo = null;
    mode = 'walk';
    refresh();
  }

  /** Everything there is to walk on or into, where it is now. */
  function spaces(): [Space[], Space] {
    const own = deck.space;
    return [[own, { solids: world.solids.list, turn: 0, x: 0, y: 0 }, ...floors.spaces()], own];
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

  /** Seconds since the portal, for the shards of the rift; they go their way whatever the visitor does. */
  let since = Infinity;
  /** How much of them is left once the visitor has gone off to a floor, and whether they have made its stones. */
  let left = 1;
  let formed = false;
  /** How far the lamp belongs to the stones: only at the core, as on a floor it is wanted for the open doors. */
  let lamp = 1;
  /** Whether the console is to be there, how far the power for it has come, and how far it is up. */
  let wanted = false;
  let charge = 0;
  let furnished = 0;

  function furnish() {
    wanted = true;
  }

  /** The shards on their way, the stones they become for good, the hologram over them, which is only ever at the core, and the light of it all. */
  function project(dt: number) {
    since += dt;
    const core = stop === 0 && !ride && !round;
    // Whoever sets off before they are made takes the stones along, made a little faster.
    const early = live && !core;
    if (!formed && (early || since >= FORMING.at)) {
      formed = true;
      hologram.form(early ? 1.2 : FORMING.time);
    }
    hologram.show(core && furnished > 0);
    left = clamp01(left - (core ? 0 : dt * 2));
    lamp = clamp01(lamp + (core ? dt : -dt) * 2);
    hologram.update(dt);
    finish.uniforms.inside.value = hologram.surround(camera.position, dt);
    if (since < GONE + 1) {
      const eye = camera.position.clone().sub(deck.root.position);
      eye.x -= spot;
      shards.update(since, eye, 0.075 * MathUtils.smoothstep(camera.position.y, d.top + 6, d.top + 30), left);
    }
    // One lamp does for the stones and for whichever floor is open: they are never lit together.
    if (floors.list.some((one) => !one.closed)) return;
    const coming = since < GONE - 0.8 && !hologram.whole;
    hearth.intensity = coming ? shards.light.power : 15 * lamp * hologram.light;
    if (coming) hearth.position.copy(shards.light.at).x += spot;
    else hearth.position.set(d.deck.heart, 1.6, 0);
    hearth.position.applyAxisAngle(new Vector3(0, 1, 0), angle).add(deck.root.position);
  }

  /** There are only the stones until the visitor comes up to them, or asks to go somewhere: then the console and the hologram rise. */
  function furnishing(dt: number) {
    if (hologram.founded && Math.hypot(camera.position.x - deck.root.position.x, camera.position.z) < d.deck.visitor + 6) furnish();
    // Nothing runs before the stones are whole; from then on they feed the console for good.
    const fed = wanted && hologram.founded;
    charge = calm ? Number(fed) : clamp01(charge + (fed ? dt / 1.3 : 0));
    // It sets off as the light reaches it.
    furnished = calm ? Number(fed) : clamp01(furnished + (charge > 0.8 ? dt / 1.7 : 0));
    deck.furnish(ease(furnished));
    deck.lines.charge.value = charge;
    deck.lines.bright.value = hologram.stones;
  }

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

  /** The way in: the fall, the landing, getting up and a look up at the tower. Gone once the visitor does something of their own. */
  let intro: { t: number; now: Pose } | null = null;

  function arrive() {
    doorsOpen = true;
    half = 0;
    jump(0);
    mode = 'walk';
    blend = turnTo = null;
    walker.put(spot, 0, 0, true);
    look.yaw = 0;
    look.pitch = restPitch();
    wanted = formed = false;
    furnished = charge = 0;
    left = 1;
    since = calm ? GONE + 1 : 0;
    if (calm) stand();
    else intro = { t: 0, now: pose(0, deck.root.position.x + spot) };
    refresh();
  }

  /** From here on the visitor may move. */
  function stand() {
    live = true;
    on.stood();
  }

  /** Moves the way in on. Until they stand it also holds the camera. */
  function playIntro(dt: number) {
    if (!intro) return;
    intro.t += dt;
    intro.now = pose(intro.t, deck.root.position.x + spot);
    look.yaw = intro.now.yaw;
    look.pitch = intro.now.pitch;
    if (!live && intro.t >= STOOD) stand();
    if (intro.t >= DONE) intro = null;
  }

  /** The eye while falling and getting up. */
  function fallEye({ x, y, z, yaw, pitch, roll }: Pose) {
    camera.position.set(deck.root.position.x + spot + x, deck.root.position.y + y, z);
    camera.rotation.set(pitch, yaw + Math.PI / 2, roll);
  }

  /** What the fall and the blow do to the eyes: the rush of air, the wider view, the dark. */
  function sense() {
    const now = intro?.now;
    finish.uniforms.lids.value = now?.lids ?? 0;
    finish.uniforms.daze.value = now?.daze ?? 0;
    const speed = now?.speed ?? 0;
    const u = picture.uniforms;
    // Only once they are out of the great cloud.
    u.sheets.value = speed && 0.6 * (1 - MathUtils.smoothstep(camera.position.y, d.top + 4, d.top + 26));
    // Falling, the deck rushes at them like everything else, and is not left sharp.
    u.tall.value.x = speed ? 1e9 : -d.deck.hull - 1;
    if (speed) {
      u.move.value.set(0, -speed * 0.009 * settings.wind, 0);
      u.gust.value = 2.2;
      u.upright.value = 1;
    }
    const fov = lens() + 16 * MathUtils.smoothstep(speed, 0, 96);
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- input

  /** Whether the visitor is on their feet; until then nothing here listens. */
  let live = false;
  /** Whether the canvas is this world's. */
  let shown = false;
  const touch = matchMedia('(pointer: coarse)').matches;
  /** Playing: the cursor is held in the middle and the mouse turns the view. Otherwise it is free for the page. */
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
    keys.clear();
    on.play(playing());
  });

  /** Turns the view by as much as the mouse moved, at once. */
  function turnView(dx: number, dy: number) {
    const rate = 0.0022 * settings.turn;
    looking = 0.4;
    look.yaw -= dx * rate;
    look.pitch = MathUtils.clamp(look.pitch - dy * rate, -1.5, 1.5);
    turnTo = null;
    intro = null;
  }

  canvas.addEventListener('click', (event) => {
    if (!live) return;
    if (playing()) pick(0, 0);
    // There is no cursor to hold on a touch screen: a tap chooses, and a finger pushes the view.
    else if (touch) dragged < 10 && pick((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
    else void play();
  });
  document.addEventListener('mousemove', (event) => {
    if (live && playing()) turnView(event.movementX, event.movementY);
  });
  let finger: { x: number; y: number } | null = null;
  let dragged = 0;
  canvas.addEventListener('pointerdown', () => (dragged = 0));
  canvas.addEventListener('pointermove', (event) => {
    if (!live || event.pointerType !== 'touch') return;
    if (finger) {
      const [dx, dy] = [finger.x - event.clientX, finger.y - event.clientY];
      dragged += Math.hypot(dx, dy);
      turnView(dx * 2, dy * 2);
    }
    finger = { x: event.clientX, y: event.clientY };
  });
  for (const end of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(end, () => (finger = null));
  canvas.addEventListener('wheel', (event) => {
    if (!live) return;
    event.preventDefault();
    if (mode === 'free') drift.addScaledVector(forward(look.yaw, look.pitch), -event.deltaY * 0.5);
  }, { passive: false });

  const ray = new Raycaster();
  /** Choosing the map, or a floor of the tower itself, calls the deck there. The place is from -1 to 1 each way. */
  function pick(x: number, y: number) {
    ray.setFromCamera(new Vector2(x, y), camera);
    const hit = ray.intersectObjects([deck.root, world.root, floors.root], true).find(({ object }) => object !== hologram.body || hologram.whole);
    if (!hit) return;
    if (hit.object === hologram.body) return hologram.touch();
    if (hit.object === deck.map) return goTo(hit.instanceId!);
    if (hit.object instanceof FloorMesh) return goTo(hit.object.floorOf(hit.instanceId!) + 1, hit.object.userData.side);
    for (let o: Object3D | null = hit.object; o; o = o.parent) if (o.userData.stop) return goTo(o.userData.stop);
  }

  let tapped = -Infinity;
  addEventListener('keydown', (event) => {
    if (!live || event.metaKey || event.ctrlKey || event.altKey) return;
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

  /** Tells the page where the deck stands or is headed. */
  function refresh() {
    on.move({ stop, side: side(), project: isProject(stop) });
  }

  // ---------------------------------------------------------------- running

  /** Finest first: most pixels to a point of the screen, the cloud's pixels, and the steps of its rays. */
  const QUALITY = [[1.5, 2, 96], [1.25, 2.5, 72], [1, 3, 56], [0.75, 3, 44]] as const;
  let quality = 0;
  let slowFor = 0;
  /** Milliseconds a picture took at the finest, and how many are few enough. */
  let gauged = 0;
  const ENOUGH = 15;

  /** Steps the picture down when this computer cannot keep up with it for a while. Never back up, so it does not waver. */
  function watch(seconds: number) {
    if (document.hidden || seconds > 0.25) return void (slowFor = 0);
    slowFor = seconds > 1 / 42 ? slowFor + seconds : Math.max(0, slowFor - seconds * 2);
    if (slowFor < 2.5 || quality === QUALITY.length - 1) return;
    slowFor = 0;
    quality++;
    resize();
  }

  /**
   * Finds the quality to begin with, by how long this computer takes for a picture. A frame lasts 16.7 ms, and a
   * graphics card that is busy for all of it runs hot and has nothing left for the rest of the computer.
   */
  function gauge() {
    const gl = renderer.getContext();
    const pixel = new Uint8Array(4);
    const time = () => {
      const start = performance.now();
      clouds.render(renderer, camera);
      paint();
      // Reading from it waits until it is there.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return performance.now() - start;
    };
    time();
    gauged = Math.min(time(), time(), time());
    const pixels = ([ratio]: (typeof QUALITY)[number]) => Math.min(devicePixelRatio, ratio) ** 2;
    // A part of the work is the same for any size.
    while (quality < QUALITY.length - 1 && gauged * (0.2 + 0.8 * (pixels(QUALITY[quality]) / pixels(QUALITY[0]))) > ENOUGH) quality++;
    if (quality) resize();
  }

  /** The view's usual angle. An upright screen would see too little to the sides. */
  const lens = () => (camera.aspect < 1 ? 70 : settings.fov);

  /** Sets the picture's size. Before the visitor is here, the canvas itself still belongs to the way in. */
  function resize() {
    const [ratio, coarse, steps] = QUALITY[quality];
    clouds.coarse = coarse;
    clouds.steps = steps;
    const pixels = Math.min(devicePixelRatio, ratio);
    if (shown) {
      renderer.setPixelRatio(pixels);
      renderer.setSize(innerWidth, innerHeight, false);
    }
    const [width, height] = [Math.floor(innerWidth * pixels), Math.floor(innerHeight * pixels)];
    picture.setSize(width, height);
    bloom.setSize(width, height);
    behind.setSize(width, height);
    camera.aspect = innerWidth / innerHeight;
    finish.uniforms.aspect.value = camera.aspect;
    camera.fov = lens();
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
    // As if in motion, so that the smear is made ready too.
    picture.uniforms.move.value.set(0, 1, 0);
    paint();
    picture.uniforms.move.value.set(0, 0, 0);
    for (const object of hidden) object.visible = false;
    for (const object of culled) object.frustumCulled = true;
  }

  /** Lets the browser make the materials ready in its own time, while the way in is still on screen. */
  async function prepare() {
    const hidden: Object3D[] = [];
    scene.traverse((object) => {
      if (!object.visible) hidden.push(object);
      object.visible = true;
    });
    // Materials are made for where they will be drawn, which is not the screen.
    renderer.setRenderTarget(picture.target);
    const ready = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    for (const object of hidden) object.visible = false;
    await ready;
  }

  /** Seconds the world is still to be drawn as often as the screen allows, since the visitor last turned their head. */
  let looking = 0;

  let roofed = 0;
  function step(dt: number) {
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
    if (intro && !live) fallEye(intro.now);
    else moveEye(dt);
    feel(dt);
    sense();
    project(dt);
    furnishing(dt);
    around.follow(camera.position, deck.root.position, angle);
    rays.follow(camera.position);
    floors.cull(camera);
    shade();
    finish.uniforms.time.value = glow.time.value;
    shine();
    clouds.render(renderer, camera);
    paint();
    looking -= dt;
  }

  finish.uniforms.stir.value = Number(!calm);
  setHaze(settings.haze);
  air.airFade.value = settings.fade;
  clouds.tint = settings.tint;
  rays.amount.value = settings.rays;
  flow.core.value.set(settings.coreBlur, Math.max(0.05, settings.coreSpeed));
  flow.pipe.value.set(settings.pipeBlur, Math.max(0.05, settings.pipeSpeed));
  smoke.tune(settings);
  resize();
  jump(BUILDING());
  await prepare();
  warm();
  gauge();

  return {
    floors: settings.floors,
    enter() {
      shown = true;
      resize();
      arrive();
    },
    draw(delta: number) {
      step(Math.min(delta, 0.05));
    },
    watch,
    /** How many steps below the finest this computer began. */
    eased: quality,
    /** Whether the visitor is turning their head: that shows fewer pictures a second most. */
    get looking() {
      return looking > 0;
    },
    goTo,
    goRound: () => goRound(1),
    ...(import.meta.env.DEV && {
      test: {
        step,
        skip(to: number, back = false) {
          half = back ? 1 : 0;
          intro = null;
          wanted = formed = true;
          furnished = charge = 1;
          since = GONE + 1;
          if (!live) stand();
          walker.put(d.deck.visitor, 0, 0, true);
          jump(to);
          hologram.form(0);
          look.pitch = restPitch();
          look.yaw = 0;
          turnTo = null;
          refresh();
        },
        /** Holds the way in at a moment, in seconds since the portal. */
        at(t: number) {
          intro ??= { t, now: pose(t, 0) };
          intro.t = since = t;
        },
        falling: () => intro !== null,
        look,
        pick,
        hologram,
        scene,
        picture,
        bloom,
        finish,
        clouds,
        state: () => ({ stop, height, angle, mode, quality, gauged, eye: camera.position.toArray(), feet: walker.feet.toArray(), calls: renderer.info.render.calls }),
      },
    }),
  };
}
