import { BufferGeometry, BoxGeometry, CylinderGeometry, MathUtils } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Every measure of the tower, in metres, from the few the panel can change.
// +x is the front: the side the deck's bow points to, and where the visitor stands.

export interface Settings {
  /** Tower, flat side to flat side. */
  width: number;
  /** One project floor. */
  floor: number;
  /** The band of armour between two floors. */
  gap: number;
  floors: number;
  /** Tower centre to the tip of the bow. */
  bow: number;
  /** Tower centre to the edge of the cloud. */
  cloud: number;
  /** Height of the person; the hologram is twice as tall. */
  person: number;
  fov: number;
  /** How far the view turns for a movement of the mouse; 1 is usual. */
  turn: number;
  /** How thick the mist is; 1 is usual, 0 none. */
  haze: number;
  /** How much contrast and colour distance takes; 0 none. */
  fade: number;
  /** How round and heaped the cloud is: 0 smooth, 1 billowing, 2 all round balls. */
  puff: number;
  /** How strongly the cloud is coloured: 0 white, 1 full. */
  tint: number;
  /** How strongly the wind and the smear of a ride show; 0 none. */
  wind: number;
  /** The shafts of light coming out of the cloud; 0 none. */
  rays: number;
  /** How far the energy's streaks melt into one another: 0 clear streaks, 1 only soft shades. And its speed. */
  coreBlur: number;
  coreSpeed: number;
  pipeBlur: number;
  pipeSpeed: number;
  /** The vapour of the opening doors: how thick, how hard it is blown out, how it curls, how wide it spreads,
   *  how long it stays, and how it goes: 0 fading evenly, 1 torn into wisps. */
  smoke: number;
  smokePush: number;
  smokeCurl: number;
  smokeSpread: number;
  smokeLast: number;
  smokeFray: number;
}

export const DEFAULTS: Settings = { width: 36, floor: 14, gap: 2, floors: 12, bow: 62, cloud: 270, person: 1.75, fov: 55, turn: 1, haze: 1.5, fade: 2, puff: 0.3, tint: 1, wind: 2, rays: 5, coreBlur: 0.75, coreSpeed: 1, pipeBlur: 0.75, pipeSpeed: 0.5, smoke: 1, smokePush: 1, smokeCurl: 1, smokeSpread: 1, smokeLast: 1.5, smokeFray: 0.5 };

export const EIGHTH = Math.PI / 4;
export const EYE = 1.65;
/** Height of the ledge under and over a floor's doors; its top is the floor people walk on. */
export const SILL = 0.8;

export type Dims = ReturnType<typeof measure>;

export function measure(s: Settings) {
  const a = s.width / 2;
  const corner = a / Math.cos(EIGHTH / 2);
  const pitch = s.floor + s.gap;
  const coreHeight = pitch * 2 + a * 0.75;
  // At its root the deck is as tall as a whole floor: seen from the side, it is the tower's emblem.
  const hull = s.floor;
  // Room under the first floor for the deck's arms to fold before it meets the pillars.
  const firstFloor = coreHeight + hull + 15;
  const floorY = (index: number) => firstFloor + index * pitch;
  const pillar = { base: a * 2.6, thick: a * 0.2, width: a * 0.2 };
  /** Outer face of the eight pillars at a height. */
  const pillarRadius = (y: number) =>
    corner + (pillar.base - corner) * Math.pow(1 - MathUtils.clamp(y / coreHeight, 0, 1), 2.2);

  const deck = {
    inner: a * 1.13,
    side: a * 1.5,
    back: a * 1.4,
    bow: Math.max(s.bow, a * 1.8),
    hull,
    visitor: 0,
    /** Where the hologram stands, behind the console. */
    heart: 0,
  };
  deck.visitor = Math.min(deck.bow - 4, Math.max(deck.bow * 0.72, a + s.floor + 9));
  deck.heart = deck.visitor - 7.6;

  /** Outer edge of the deck in a direction from the tower. */
  const deckRadius = (angle: number) => {
    const c = Math.cos(angle);
    const power = c > 0 ? 1.7 : 2;
    const along = Math.abs(c) / (c > 0 ? deck.bow : deck.back);
    return Math.pow(along ** power + (Math.abs(Math.sin(angle)) / deck.side) ** power, -1 / power);
  };

  /** The underside of the deck, from its root (0) to its edge (1), below the walking surface. */
  const lip = a * 0.045;
  const hullY = (u: number) => -lip - (hull - lip) * (1 - MathUtils.clamp(u, 0, 1)) ** 2.4;

  /** The least the deck must stand forward at a height to clear the two front pillars. */
  const needed = (y: number) => {
    const under = y - hull;
    if (under >= coreHeight) return 0;
    const r = pillarRadius(under);
    const z = Math.min(r * Math.sin(EIGHTH / 2) + pillar.width / 2, deck.inner * 0.97);
    const margin = a * 0.14 * MathUtils.smoothstep(coreHeight - under, 0, coreHeight * 0.4);
    return Math.max(0, r * Math.cos(EIGHTH / 2) + margin - Math.sqrt(deck.inner ** 2 - z ** 2));
  };
  // The same with its corners rounded, so the deck never lurches. Taking the most within a reach
  // before averaging over that reach keeps the curve from ever falling below what is needed.
  const reach = 4;
  const notch = 0.25;
  const n = Math.round(reach / notch);
  const spread = Array.from({ length: 2 * n + 1 }, (_, i) => 1 + Math.cos(((i - n) / (n + 1)) * Math.PI));
  const total = spread.reduce((sum, k) => sum + k, 0);
  const slides: number[] = [];
  {
    const count = Math.ceil((firstFloor - hull) / notch) + 1;
    const raw = Array.from({ length: count + 4 * n }, (_, i) => needed(Math.max(hull, hull + (i - 2 * n) * notch)));
    const most = raw.map((_, i) => Math.max(...raw.slice(Math.max(0, i - n), i + n + 1)));
    for (let i = 0; i < count; i++) slides.push(spread.reduce((sum, k, j) => sum + k * most[i + n + j], 0) / total);
  }
  /** How far forward the deck stands: 0 along the tower, sliding out over the core. */
  const deckSlide = (y: number) => {
    const at = MathUtils.clamp((y - hull) / notch, 0, slides.length - 1);
    const i = Math.min(slides.length - 2, Math.floor(at));
    return MathUtils.lerp(slides[i], slides[i + 1], at - i);
  };
  /** 0: the arms close the ring round the tower. 1: folded into the hull. */
  const armsFolded = (y: number) => 1 - MathUtils.smoothstep(y, coreHeight + hull + reach * 2, firstFloor - 0.2);

  return {
    s, a, corner, pitch, coreHeight, floorY, pillar, pillarRadius, deck, deckRadius, hullY, deckSlide, armsFolded,
    /** Where the deck rests: 0 the core, 1..n the projects, n + 1 the floor being built. */
    stopY: (stop: number) => (stop === 0 ? hull : floorY(stop - 1) + SILL),
    top: floorY(s.floors),
  };
}

// ---------------------------------------------------------------- small geometry helpers

/** Joins shapes into one, each with its own flat or smooth normals. */
export function join(parts: BufferGeometry[]): BufferGeometry {
  const ready = parts.map((part) => {
    const g = part.index ? part.toNonIndexed() : part;
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    return g;
  });
  return mergeGeometries(ready)!;
}

export function flat(geometry: BufferGeometry): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeVertexNormals();
  return g;
}

/** A box standing on (x, y, z), turned about its own upright axis. */
export function box(dx: number, dy: number, dz: number, x = 0, y = 0, z = 0, turn = 0): BufferGeometry {
  return new BoxGeometry(dx, dy, dz).rotateY(turn).translate(x, y + dy / 2, z);
}

/** An upright eight-sided block with a flat side to the front. `apothem` is centre to flat side. */
export function octagon(apothem: number, height: number, y = 0, topApothem = apothem): BufferGeometry {
  const k = 1 / Math.cos(EIGHTH / 2);
  return flat(new CylinderGeometry(topApothem * k, apothem * k, height, 8).rotateY(EIGHTH / 2)).translate(0, y + height / 2, 0);
}

export function rod(radius: number, height: number, x = 0, y = 0, z = 0, sides = 12): BufferGeometry {
  return new CylinderGeometry(radius, radius, height, sides).translate(x, y + height / 2, z);
}

export function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
}

export const clamp01 = (x: number) => MathUtils.clamp(x, 0, 1);
export const ease = (x: number) => MathUtils.smootherstep(x, 0, 1);
