import { EYE } from './dims';

// The visitor's way into this world: falling face down out of the cloud onto the bow of the deck, a moment
// of dark, and getting to their feet again. Everything is a function of the seconds since the portal.

/** Seconds of falling. */
export const FALL = 5.2;
/** Metres a second, at the portal and on landing. */
const PACE = [42, 96] as const;
/** When they stand, and may move; and when they have also looked up at the tower and seen the hologram form. */
export const STOOD = FALL + 5.7;
export const DONE = FALL + 12;
/** How far from the tower's axis the fall begins: just outside the cloud's inner opening, with the tower close by. */
const FROM = 62;

export interface Pose {
  /** The eye: across the deck from where the visitor will stand, and above its floor. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** The head's lean. */
  roll: number;
  /** How far the eyes are shut, and how blurred they see, 0 to 1. */
  lids: number;
  daze: number;
  /** Metres a second downwards. */
  speed: number;
}

/** A smooth way through moments and values. It never goes past a value, and rests where the way turns back. */
function track(...keys: [at: number, value: number][]) {
  const slope = (i: number) => (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
  const lean = keys.map((_, i) => {
    if (i === 0 || i === keys.length - 1) return 0;
    const [a, b] = [slope(i - 1), slope(i)];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    const i = keys.findIndex(([at]) => at > t) - 1;
    if (i < 0) return keys[keys.length - 1][1];
    const span = keys[i + 1][0] - keys[i][0];
    const u = (t - keys[i][0]) / span;
    const v = 1 - u;
    return keys[i][1] * v * v * (1 + 2 * u) + keys[i + 1][1] * u * u * (1 + 2 * v) + lean[i] * span * u * v * v - lean[i + 1] * span * u * u * v;
  };
}

// Falling: seconds since the portal. The view turns a little with the wind, and looks out along the tower on the way.
const falling = {
  pitch: track([0, -1.42], [1.7, -1.3], [3.3, -1.02], [FALL, -1.3]),
  yaw: track([0, 0.42], [2, -0.12], [3.7, 0.08], [FALL, 0]),
  roll: track([0, -0.34], [1.6, 0.2], [3.2, -0.13], [FALL, 0.05]),
  /** From above the start (0) to above the landing (1). */
  over: track([0, 0], [1.4, 0.06], [FALL - 0.5, 1], [FALL, 1]),
};

// Getting up: seconds since landing. The head falls to one side in the dark. Lying with the head to one side; pushed up on the hands; on one knee; standing.
const rising = {
  y: track([0, 0.3], [1.9, 0.3], [2.6, 0.54], [2.85, 0.52], [3.7, 1], [4.1, 0.97], [5.2, EYE + 0.02], [5.6, EYE]),
  x: track([0, -1.3], [1.9, -1.3], [2.7, -1.1], [3.7, -0.55], [4.2, -0.62], [5.3, 0.04], [5.65, 0]),
  z: track([0, 0], [1.9, 0], [2.7, 0.1], [3.7, -0.08], [4.7, 0.06], [5.6, 0]),
  pitch: track([0, -1.3], [0.1, -1.3], [0.5, -0.3], [1.9, -0.26], [2.6, -0.85], [3.6, -0.5], [4.2, -0.66], [5.3, -0.04], [6.7, -0.02], [7.9, 0.47], [8.4, 0.45], [10, 0.07], [12, 0.12]),
  yaw: track([0, 0], [0.1, 0], [0.5, 0.12], [1.9, 0.1], [2.7, -0.1], [3.7, 0.07], [4.7, -0.05], [5.6, 0]),
  roll: track([0, 0.05], [0.1, 0.05], [0.5, 0.5], [1.9, 0.46], [2.75, -0.07], [3.7, 0.08], [4.6, -0.05], [5.3, 0.02], [5.7, 0]),
  lids: track([0, 0], [0.06, 1], [0.8, 1], [1.15, 0.5], [1.3, 0.52], [1.5, 1], [1.65, 1], [2.1, 0.08], [2.7, 0], [3.8, 0], [3.9, 1], [4.08, 0]),
  daze: track([0, 1], [1.2, 1], [2.2, 0.45], [3.6, 0]),
  /** How hard it is on the arms and legs: they tremble a little. */
  strain: track([1.9, 0], [2.3, 1], [2.85, 0.3], [3.4, 1], [4.1, 0.3], [4.6, 0.8], [5.4, 0]),
};

/** The way down without the shaking, from the landing spot: x, y, z. `out`: how far from the tower's axis that is. */
export function path(t: number, out: number): [number, number, number] {
  const left = FALL - t;
  const over = falling.over(t);
  return [(FROM - out) * (1 - over) + rising.x(0) * over, rising.y(0) + PACE[1] * left - (0.5 * (PACE[1] - PACE[0]) * left * left) / FALL, 7 * (1 - over)];
}

/** `out`: how far from the tower's axis the landing is. */
export function pose(t: number, out: number): Pose {
  if (t < FALL) {
    const [x, y, z] = path(t, out);
    // The wind shakes them, harder the faster they go.
    const speed = PACE[1] - ((PACE[1] - PACE[0]) * (FALL - t)) / FALL;
    const shake = 0.0075 * (speed / PACE[1]) ** 2 * (1 + 0.6 * Math.sin(t * 2.3) * Math.sin(t * 3.7 + 1));
    return {
      x,
      y,
      z,
      yaw: falling.yaw(t) + shake * (Math.sin(t * 37) + 0.6 * Math.sin(t * 61 + 2)),
      pitch: falling.pitch(t) + shake * (Math.sin(t * 43 + 1) + 0.6 * Math.sin(t * 71)),
      roll: falling.roll(t) + 1.4 * shake * Math.sin(t * 29 + 3),
      lids: 0,
      daze: 0,
      speed,
    };
  }
  const s = t - FALL;
  const tremble = 0.0035 * rising.strain(s);
  // The blow, gone before the eyes open.
  const blow = 0.09 * Math.exp(-s * 16) * Math.sin(s * 95);
  return {
    x: rising.x(s),
    y: rising.y(s) + tremble * Math.sin(s * 47),
    z: rising.z(s),
    yaw: rising.yaw(s),
    pitch: rising.pitch(s) + tremble * Math.sin(s * 53 + 1) + blow,
    roll: rising.roll(s) + tremble * Math.sin(s * 41 + 2) + blow,
    lids: rising.lids(s),
    daze: rising.daze(s),
    speed: 0,
  };
}
