import { Vector3 } from 'three';

// The planet is a real sphere far behind the clouds. From the start it fills the same
// part of the sky as in the still study: direction (0.34, 0.35, 1), angular radius 0.174.
const PLANET_DISTANCE = 420;
export const PLANET_CENTER = new Vector3(0.34, 0.35, 1).normalize().multiplyScalar(PLANET_DISTANCE);
export const PLANET_RADIUS = PLANET_DISTANCE * Math.sin(0.174);

// A cubic Bézier: straight through the gap between the towers, then a long climb that
// ends in front of the planet. Checked to clear the towers at depth 15 to 19.
const P0 = new Vector3(0, 0, 0);
const P1 = new Vector3(0.8, 0.9, 46);
const P2 = new Vector3(30, 34, 110);
const P3 = PLANET_CENTER.clone().sub(
  PLANET_CENTER.clone().sub(P2).normalize().multiplyScalar(PLANET_RADIUS * 1.45),
);

function bezier(s: number, target: Vector3) {
  const u = 1 - s;
  return target
    .copy(P0)
    .multiplyScalar(u * u * u)
    .addScaledVector(P1, 3 * s * u * u)
    .addScaledVector(P2, 3 * s * s * u)
    .addScaledVector(P3, s * s * s);
}

// Arc-length table, so speed along the path is speed in world units.
const SAMPLES = 2048;
const arcLength = new Float64Array(SAMPLES + 1);
{
  const previous = bezier(0, new Vector3());
  const point = new Vector3();
  for (let i = 1; i <= SAMPLES; i++) {
    bezier(i / SAMPLES, point);
    arcLength[i] = arcLength[i - 1] + point.distanceTo(previous);
    previous.copy(point);
  }
}
export const PATH_LENGTH = arcLength[SAMPLES];

function parameterAt(distance: number) {
  const target = Math.min(Math.max(distance, 0), PATH_LENGTH);
  let low = 0;
  let high = SAMPLES;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (arcLength[middle] < target) low = middle;
    else high = middle;
  }
  const span = arcLength[high] - arcLength[low] || 1;
  return (low + (target - arcLength[low]) / span) / SAMPLES;
}

// Timing: ease in from rest, cruise through the clouds, then a long Hermite curve that
// starts at cruise speed and settles to zero speed in front of the planet, so the move
// has no speed step anywhere.
const CRUISE_SPEED = 9;
const RAMP_TIME = 1.6;
const CLOUD_EXIT = 34;
const APPROACH_TIME = 4.8;

const TIMELINE_STEP = 1 / 240;
const timeline: number[] = [0];
{
  let distance = 0;
  let time = 0;
  while (distance < CLOUD_EXIT) {
    time += TIMELINE_STEP;
    const ramp = Math.min(time / RAMP_TIME, 1);
    distance += CRUISE_SPEED * ramp * ramp * (3 - 2 * ramp) * TIMELINE_STEP;
    timeline.push(distance);
  }
  const remaining = PATH_LENGTH - distance;
  const start = distance;
  for (let t = TIMELINE_STEP; t <= APPROACH_TIME + 1e-9; t += TIMELINE_STEP) {
    const u = t / APPROACH_TIME;
    const h01 = -2 * u * u * u + 3 * u * u;
    const h10 = u * u * u - 2 * u * u + u;
    timeline.push(start + h01 * remaining + h10 * APPROACH_TIME * CRUISE_SPEED);
  }
}
export const FLIGHT_DURATION = (timeline.length - 1) * TIMELINE_STEP;

/** Distance travelled along the path, as a function of seconds since the flight began. */
export function distanceAt(time: number) {
  const index = Math.min(Math.max(time / TIMELINE_STEP, 0), timeline.length - 1);
  const low = Math.floor(index);
  const high = Math.min(low + 1, timeline.length - 1);
  return timeline[low] + (timeline[high] - timeline[low]) * (index - low);
}

/** Position on the path at a distance along it. */
export function pointAtDistance(distance: number, target = new Vector3()) {
  return bezier(parameterAt(distance), target);
}

const START_PITCH = new Vector3(0, 0.09, 0);
const WORLD_UP = new Vector3(0, 1, 0);

export interface CameraPose {
  position: Vector3;
  right: Vector3;
  up: Vector3;
  forward: Vector3;
}

export function createPose(): CameraPose {
  return { position: new Vector3(), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1) };
}

const ahead = new Vector3();
const behind = new Vector3();
const toPlanet = new Vector3();

/** Camera pose at a distance along the path: looks along the path, then turns to the planet. */
export function poseAt(distance: number, pose: CameraPose) {
  const progress = Math.min(Math.max(distance / PATH_LENGTH, 0), 1);
  const s = parameterAt(distance);
  bezier(s, pose.position);
  bezier(Math.min(s + 0.002, 1), ahead);
  const tangent = ahead.sub(bezier(Math.max(s - 0.002, 0), behind)).normalize();

  toPlanet.copy(PLANET_CENTER).sub(pose.position).normalize();
  const lookAtPlanet = smoothstep(0.08, 0.6, progress);
  pose.forward
    .copy(tangent)
    .addScaledVector(START_PITCH, 1 - smoothstep(0, 0.1, progress))
    .lerp(toPlanet, lookAtPlanet)
    .normalize();
  pose.right.crossVectors(WORLD_UP, pose.forward).normalize();
  pose.up.crossVectors(pose.forward, pose.right);
  return pose;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}
