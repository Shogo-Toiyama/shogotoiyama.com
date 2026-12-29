import { Matrix4, Vector2, Vector3 } from 'three';
import { EIGHTH } from './dims';

// Walking, and what stops it. Nothing drawn is ever tested: every part that should be solid adds an unseen
// box or round block to a `Solids` where it is built, and those few are all that is looked at.

/** The visitor's half width and height. */
const GIRTH = 0.35;
const TALL = 1.75;
/** Whatever is no higher than this is simply stepped onto. */
export const STEP = 0.46;
const GRAVITY = 19;
/** A jump lifts the feet 1.2 m, and they catch on what is a step higher: the deck's rail, or a table. */
const LEAP = Math.sqrt(2 * GRAVITY * 1.2);
const FASTEST_FALL = 70;

type Push = readonly [x: number, z: number] | null;

export interface Solid {
  /** The least move that takes someone `r` wide at (x, z), from `feet` to `head`, out of it. */
  push(x: number, z: number, r: number, feet: number, head: number): Push;
  /** The height of its top there, if it is something to stand on. */
  top(x: number, z: number, r: number): number;
}

/** An upright block; `out` is the way out of its outline. */
const block = (low: number, high: number, out: (x: number, z: number, r: number) => Push): Solid => ({
  push: (x, z, r, feet, head) => (feet >= high - STEP || head <= low ? null : out(x, z, r)),
  top: (x, z, r) => (out(x, z, r) ? high : -Infinity),
});

export class Solids {
  readonly list: Solid[] = [];

  /** The same measures as `box` in dims.ts: (x, y, z) is the middle of its foot. `place` moves it, turned only about the upright. */
  box(dx: number, dy: number, dz: number, x = 0, y = 0, z = 0, turn = 0, place?: Matrix4): this {
    const m = new Matrix4().makeRotationY(turn).setPosition(x, y, z);
    if (place) m.premultiply(place);
    const e = m.elements;
    const size = Math.hypot(e[0], e[8]);
    const [c, s, cx, cz] = [e[0] / size, e[8] / size, e[12], e[14]];
    const [hx, hz] = [(dx / 2) * size, (dz / 2) * size];
    this.list.push(block(e[13], e[13] + dy * size, (px, pz, r) => {
      const [ox, oz] = [px - cx, pz - cz];
      const lx = c * ox - s * oz;
      const lz = s * ox + c * oz;
      const [ax, az] = [Math.abs(lx) - hx, Math.abs(lz) - hz];
      if (ax >= r || az >= r) return null;
      let [mx, mz] = [0, 0];
      if (ax > 0 && az > 0) {
        const far = Math.hypot(ax, az);
        if (far >= r) return null;
        [mx, mz] = [(ax / far) * (r - far), (az / far) * (r - far)];
      } else if (ax > az) mx = r - ax;
      else mz = r - az;
      mx *= lx < 0 ? -1 : 1;
      mz *= lz < 0 ? -1 : 1;
      return [c * mx + s * mz, -s * mx + c * mz];
    }));
    return this;
  }

  /** A round block. */
  disc(radius: number, height: number, x = 0, y = 0, z = 0): this {
    this.list.push(block(y, y + height, (px, pz, r) => {
      const [ox, oz] = [px - x, pz - z];
      const far = Math.hypot(ox, oz);
      const by = radius + r - far;
      if (by <= 0) return null;
      return far < 1e-3 ? [by, 0] : [(ox / far) * by, (oz / far) * by];
    }));
    return this;
  }

  /** An eight-sided block about the axis, like `octagon` in dims.ts. */
  octagon(apothem: number, height: number, y = 0): this {
    this.list.push(block(y, y + height, (x, z, r) => {
      const i = Math.round(Math.atan2(-z, x) / EIGHTH);
      const [nx, nz] = [Math.cos(i * EIGHTH), -Math.sin(i * EIGHTH)];
      const by = apothem + r - (x * nx + z * nz);
      return by > 0 ? [nx * by, nz * by] : null;
    }));
    return this;
  }
}

/** Solids, and where they are now: turned about the upright, then moved. */
export interface Space {
  solids: readonly Solid[];
  turn: number;
  x: number;
  y: number;
}

const inward = (at: Vector3, { turn, x, y }: Space) => {
  const [c, s, ox] = [Math.cos(turn), Math.sin(turn), at.x - x];
  return new Vector3(c * ox - s * at.z, at.y - y, s * ox + c * at.z);
};
const outward = (at: Vector3, { turn, x, y }: Space) => {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return new Vector3(c * at.x + s * at.z + x, at.y + y, -s * at.x + c * at.z);
};

/** Moves `at` clear of everything it is in; the result says how far it had to go. */
function clear(at: Vector3, spaces: Space[]): number {
  let moved = 0;
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const space of spaces) {
      const p = inward(at, space);
      let touched = false;
      for (const solid of space.solids) {
        const out = solid.push(p.x, p.z, GIRTH, p.y, p.y + TALL);
        if (!out) continue;
        p.x += out[0];
        p.z += out[1];
        moved += Math.hypot(...out);
        touched = true;
      }
      if (touched) at.copy(outward(p, space));
      any ||= touched;
    }
    if (!any) break;
  }
  return moved;
}

/** The highest thing to stand on that is no higher than `from`, and which space it belongs to; else the ground. */
export function footing(at: Vector3, from: number, spaces: Space[]): { y: number; space: Space | null } {
  let best: { y: number; space: Space | null } = { y: 0, space: null };
  for (const space of spaces) {
    const p = inward(at, space);
    for (const solid of space.solids) {
      const y = solid.top(p.x, p.z, GIRTH * 0.6) + space.y;
      if (y <= from && y > best.y) best = { y, space };
    }
  }
  return best;
}

export class Walker {
  /** Where the feet are: on the deck, measured from it, so that it carries them along; otherwise in the world. */
  readonly feet = new Vector3();
  aboard = true;
  grounded = true;
  private rise = 0;
  private readonly going = new Vector2();
  /** Seconds a jump asked for a little too early, or a little too late, still counts. */
  private asked = 0;
  private late = 0;
  /** The steps: how far through a pair of them, and how strongly they show. */
  private stride = 0;
  private sway = 0;
  /** What is left of a stair or a landing for the eye to catch up with. */
  private lag = 0;
  private dip = 0;
  private dipping = 0;

  /** Puts them somewhere at once, standing still. */
  put(x: number, y: number, z: number, aboard: boolean) {
    this.feet.set(x, y, z);
    this.aboard = aboard;
    this.grounded = aboard;
    this.rise = this.lag = this.dip = this.dipping = this.sway = this.asked = 0;
    this.going.set(0, 0);
  }

  jump() {
    this.asked = 0.14;
  }

  where(deck: Space): Vector3 {
    return this.aboard ? outward(this.feet, deck) : this.feet.clone();
  }

  /** `wish` is the way to go across the ground, in metres a second. Returns how far a solid threw them aside. */
  move(dt: number, wish: Vector2, spaces: Space[], deck: Space): number {
    const at = this.where(deck);
    const k = 1 - Math.exp(-dt * (this.grounded ? 14 : 4));
    this.going.lerp(wish, k);

    this.asked -= dt;
    this.late = this.grounded ? 0.09 : this.late - dt;
    if (this.asked > 0 && this.late > 0) {
      this.rise = LEAP;
      this.grounded = false;
      this.asked = this.late = 0;
    }

    // In short enough steps never to pass through a thin wall.
    const count = Math.max(1, Math.ceil((this.going.length() * dt) / 0.15));
    const before = at.clone();
    let thrown = 0;
    for (let i = 0; i < count; i++) {
      at.x += (this.going.x * dt) / count;
      at.z += (this.going.y * dt) / count;
      thrown = Math.max(thrown, clear(at, spaces));
      // Steps are climbed one at a time, however fast they are taken.
      if (this.grounded) {
        const under = footing(at, at.y + STEP, spaces);
        if (under.y > at.y) {
          this.lag += under.y - at.y;
          at.y = under.y;
        }
      }
    }
    const walked = Math.hypot(at.x - before.x, at.z - before.z);

    const from = at.y;
    if (!this.grounded) {
      this.rise = Math.max(-FASTEST_FALL, this.rise - GRAVITY * dt);
      at.y += this.rise * dt;
    }
    const under = footing(at, from + (this.rise > 0 ? 0 : STEP), spaces);
    if (this.grounded && at.y - under.y <= STEP) {
      this.lag += under.y - at.y;
      at.y = under.y;
    } else if (this.grounded) {
      this.grounded = false;
      this.rise = 0;
    } else if (this.rise <= 0 && at.y <= under.y) {
      this.lag += Math.max(0, under.y - from);
      at.y = under.y;
      this.dipping -= Math.min(2.6, 0.09 * -this.rise);
      this.rise = 0;
      this.grounded = true;
    }
    // In the air they stay with what they jumped from: a jump on a moving deck comes down on it.
    if (this.grounded) this.aboard = under.space === deck;
    this.feet.copy(this.aboard ? inward(at, deck) : at);

    const pace = this.grounded ? walked / Math.max(dt, 1e-4) : 0;
    this.stride += (walked / (1.7 + 0.12 * pace)) * Math.PI;
    this.sway += (Math.min(1, pace / 5) - this.sway) * (1 - Math.exp(-dt * 8));
    this.lag *= Math.exp(-dt * 13);
    this.dipping += (-150 * this.dip - 20 * this.dipping) * dt;
    this.dip += this.dipping * dt;
    return thrown;
  }

  /** The eye's way from where it would be if the visitor glided: up, to the right, and its lean. */
  gait(steps: boolean): { up: number; right: number; lean: number } {
    const by = steps ? this.sway : 0;
    return {
      up: -this.lag + (steps ? this.dip : 0) + 0.034 * by * Math.cos(this.stride * 2) * 0.6,
      right: 0.02 * by * Math.sin(this.stride),
      lean: -0.0024 * by * Math.sin(this.stride),
    };
  }
}
