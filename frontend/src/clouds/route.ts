// The flight through a layout: the camera path as a smooth curve through the layout's
// route points, measured by distance so progress moves at an even speed, the camera's
// view direction along it, and the planet, which comes toward the camera during the
// second part of the flight so the empty sky before the landing stays short.
//
// Pure math with no renderer, shared by the layout editor and the final scene.

import { VIEW_FORWARD, type Layout } from './composition';

export type Vec3 = [number, number, number];

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
export const length = (a: Vec3) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

const SAMPLES = 2048;

export interface Flight {
  /** Length of the camera path. */
  length: number;
  /** Camera position at progress 0 to 1, evenly spaced by distance. */
  pointAt(progress: number): Vec3;
  /** The camera's view direction at progress 0 to 1. */
  forwardAt(progress: number): Vec3;
  /** The planet's centre at progress 0 to 1. */
  planetAt(progress: number): Vec3;
}

/** Catmull-Rom through the points, with the end points repeated. */
function curveAt(points: Vec3[], u: number): Vec3 {
  const segments = points.length - 1;
  const s = Math.min(Math.max(u, 0), 1) * segments;
  const i = Math.min(Math.floor(s), segments - 1);
  const t = s - i;
  const p0 = points[Math.max(i - 1, 0)];
  const p1 = points[i];
  const p2 = points[i + 1];
  const p3 = points[Math.min(i + 2, segments)];
  const t2 = t * t;
  const t3 = t2 * t;
  return [0, 1, 2].map(
    (k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3),
  ) as Vec3;
}

export function flight(layout: Layout): Flight {
  const points = layout.route.length >= 2 ? layout.route : [[0, 0, 0] as Vec3, [0, 0, 100] as Vec3];

  // Distance along the curve at evenly spaced curve parameters, to move at even speed.
  const distances = new Float64Array(SAMPLES + 1);
  let previous = curveAt(points, 0);
  for (let i = 1; i <= SAMPLES; i++) {
    const next = curveAt(points, i / SAMPLES);
    distances[i] = distances[i - 1] + length(sub(next, previous));
    previous = next;
  }
  const total = distances[SAMPLES];

  const parameterAt = (progress: number) => {
    const target = Math.min(Math.max(progress, 0), 1) * total;
    let low = 0;
    let high = SAMPLES;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (distances[middle] < target) low = middle;
      else high = middle;
    }
    const span = distances[high] - distances[low] || 1;
    return (low + (target - distances[low]) / span) / SAMPLES;
  };

  const pointAt = (progress: number) => curveAt(points, parameterAt(progress));

  const { planet } = layout;
  const direction = normalize(planet.direction);
  const planetStart = scale(direction, planet.startDistance);
  // At the landing the planet's surface is at the end of the route.
  const planetEnd = add(points[points.length - 1], scale(direction, planet.radius * 1.02));
  const planetAt = (progress: number) => mix(planetStart, planetEnd, smoothstep(planet.approachStart, 1, progress));

  const forwardAt = (progress: number) => {
    const step = 2 / total;
    const a = pointAt(Math.max(progress - step, 0));
    const b = pointAt(Math.min(progress + step, 1));
    let forward = normalize(sub(b, a));
    // The opening view, then along the path, then turning to the planet before the landing.
    forward = normalize(mix(VIEW_FORWARD, forward, smoothstep(0, 0.06, progress)));
    const toPlanet = normalize(sub(planetAt(progress), pointAt(progress)));
    return normalize(mix(forward, toPlanet, smoothstep(0.75, 0.98, progress)));
  };

  return { length: total, pointAt, forwardAt, planetAt };
}
