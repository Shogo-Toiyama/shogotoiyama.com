// The flight: camera path, timing and framing. Shared by every renderer of the cloud
// world, so the layout greybox and the final render fly exactly the same move.
// Plain math with no dependencies, so any experiment can import it.
//
// Units: 1 unit is about 10 m. The valley floor sits near y = 0, the camera starts at the
// height of the nearby cloud tops, and the tallest towers rise about 4-5 km.

export type Vec3 = [number, number, number];

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3) => Math.sqrt(dot(a, a));
const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// A huge planet hangs in the upper right of the opening view, as in the reference.
export const PLANET_DISTANCE = 9000;
export const PLANET_CENTER = scale(normalize([0.42, 0.5, 1]), PLANET_DISTANCE);
export const PLANET_RADIUS = PLANET_DISTANCE * Math.sin(0.5);

// The sun is low on the horizon at the far end of the valley, slightly left of centre.
export const SUN_DIRECTION = normalize([-0.37, 0.02, 1]);

// The route: down the valley toward the sun, through a narrow gate between two towers,
// out where the valley opens, then a banking climb to the planet. Depth (z) only grows
// along the route, so the cloud layout can look up the valley centre by depth.
const CLIMB_START: Vec3 = [-150, 520, 2800];
const toPlanet = normalize(sub(PLANET_CENTER, CLIMB_START));
const ROUTE: Vec3[] = [
  [0, 50, 0],
  [-85, 48, 250],
  [-215, 52, 600], // grazing the inner edge of the big left mass
  [-345, 58, 950],
  [-465, 70, 1300], // through the gate
  [-520, 125, 1750], // the valley opens; bank right and climb
  CLIMB_START,
  sub(PLANET_CENTER, scale(toPlanet, PLANET_RADIUS * 1.35)),
];

// Catmull-Rom through the route, with mirrored end points.
function routePoint(u: number): Vec3 {
  const segments = ROUTE.length - 1;
  const x = Math.min(Math.max(u, 0), 1) * segments;
  const i = Math.min(Math.floor(x), segments - 1);
  const t = x - i;
  const p1 = ROUTE[i];
  const p2 = ROUTE[i + 1];
  const p0 = i > 0 ? ROUTE[i - 1] : sub(scale(p1, 2), p2);
  const p3 = i + 2 < ROUTE.length ? ROUTE[i + 2] : sub(scale(p2, 2), p1);
  const t2 = t * t;
  const t3 = t2 * t;
  const out: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] = 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  }
  return out;
}

// Arc-length table, so speed along the route is speed in world units.
const SAMPLES = 8192;
const arc = new Float64Array(SAMPLES + 1);
{
  let previous = routePoint(0);
  for (let i = 1; i <= SAMPLES; i++) {
    const point = routePoint(i / SAMPLES);
    arc[i] = arc[i - 1] + length(sub(point, previous));
    previous = point;
  }
}
export const PATH_LENGTH = arc[SAMPLES];

function parameterAt(distance: number) {
  const target = Math.min(Math.max(distance, 0), PATH_LENGTH);
  let low = 0;
  let high = SAMPLES;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (arc[middle] < target) low = middle;
    else high = middle;
  }
  const span = arc[high] - arc[low] || 1;
  return (low + (target - arc[low]) / span) / SAMPLES;
}

export function pointAt(distance: number): Vec3 {
  return routePoint(parameterAt(distance));
}

// Timing, as speed keys in seconds and units per second. Speed eases between keys, so
// the move never has a speed step: a slow start, gathering pace down the valley, a fast
// pass through the gate, a breath as the valley opens, then the long approach.
const SPEED_KEYS: [number, number][] = [
  [0, 0],
  [1.8, 80],
  [3.6, 150],
  [4.8, 290],
  [6.2, 290],
  [7.3, 120],
  [8.4, 150],
];
// After the keys, a Hermite curve that keeps the last speed and settles to rest in
// front of the planet.
const APPROACH_TIME = 4.6;

function keyedSpeed(time: number) {
  for (let i = 1; i < SPEED_KEYS.length; i++) {
    const [t1, v1] = SPEED_KEYS[i];
    if (time <= t1) {
      const [t0, v0] = SPEED_KEYS[i - 1];
      return v0 + (v1 - v0) * smoothstep(t0, t1, time);
    }
  }
  return SPEED_KEYS[SPEED_KEYS.length - 1][1];
}

const STEP = 1 / 240;
const timeline: number[] = [0];
{
  const keysEnd = SPEED_KEYS[SPEED_KEYS.length - 1][0];
  let distance = 0;
  for (let time = STEP; time <= keysEnd + 1e-9; time += STEP) {
    distance += keyedSpeed(time - STEP / 2) * STEP;
    timeline.push(distance);
  }
  const start = distance;
  const remaining = PATH_LENGTH - start;
  const speed = SPEED_KEYS[SPEED_KEYS.length - 1][1];
  for (let time = STEP; time <= APPROACH_TIME + 1e-9; time += STEP) {
    const u = time / APPROACH_TIME;
    const h01 = -2 * u * u * u + 3 * u * u;
    const h10 = u * u * u - 2 * u * u + u;
    timeline.push(start + h01 * remaining + h10 * APPROACH_TIME * speed);
  }
}
export const FLIGHT_DURATION = (timeline.length - 1) * STEP;

/** Distance along the route, as a function of seconds since the flight began. */
export function distanceAt(time: number) {
  const index = Math.min(Math.max(time / STEP, 0), timeline.length - 1);
  const low = Math.floor(index);
  const high = Math.min(low + 1, timeline.length - 1);
  return timeline[low] + (timeline[high] - timeline[low]) * (index - low);
}

export interface Pose {
  position: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

const WORLD_UP: Vec3 = [0, 1, 0];
// At rest the camera looks almost straight ahead and a little up, so the valley vanishes
// left of centre as in the reference; once moving it turns to look along the route.
const START_LOOK: Vec3 = normalize([0.05, 0.1, 1]);

/** Camera pose at a distance along the route. */
export function poseAt(distance: number): Pose {
  const progress = Math.min(Math.max(distance / PATH_LENGTH, 0), 1);
  const position = pointAt(distance);
  const tangent = normalize(sub(pointAt(distance + 8), pointAt(distance - 8)));

  // Look along the route, a little up at the start, and turn to the planet at the end.
  let forward = normalize(mix(START_LOOK, tangent, smoothstep(0, 0.06, progress)));
  const planetward = normalize(sub(PLANET_CENTER, position));
  forward = normalize(mix(forward, planetward, smoothstep(0.45, 0.85, progress)));

  // Bank into turns: roll follows how fast the heading swings.
  const ahead = normalize(sub(pointAt(distance + 90), pointAt(distance + 70)));
  const behind = normalize(sub(pointAt(distance - 70), pointAt(distance - 90)));
  const swing = ahead[0] * behind[2] - ahead[2] * behind[0];
  const roll = Math.max(-0.3, Math.min(0.3, swing * 1.6));

  const flatRight = normalize(cross(WORLD_UP, forward));
  const flatUp = cross(forward, flatRight);
  const right = add(scale(flatRight, Math.cos(roll)), scale(flatUp, Math.sin(roll)));
  const up = cross(forward, right);
  return { position, right, up, forward };
}

/**
 * The route sampled at even steps of depth: [x, y] at z = i * step. The cloud layout uses
 * it to carve the valley along the route and keep the camera's way clear.
 */
export function corridorSamples(count: number, step: number): [number, number][] {
  const samples: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const z = i * step;
    let low = 0;
    let high = PATH_LENGTH;
    for (let k = 0; k < 40; k++) {
      const middle = (low + high) / 2;
      if (pointAt(middle)[2] < z) low = middle;
      else high = middle;
    }
    const point = pointAt(high);
    samples.push([point[0], point[1]]);
  }
  return samples;
}
