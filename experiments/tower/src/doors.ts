import { type BufferGeometry, Color, CylinderGeometry, Group, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Shape, TorusGeometry, Vector3 } from 'three';
import { block, bolt, type FloorMesh, gear, Kit, machinery, metal, plate, polygon, shadowOnly, sign, trace } from './detail';
import { box, clamp01, ease, EIGHTH, rod, seeded, SILL, type Dims } from './dims';

// The armour of the project floors. The side facing the deck is a pair of leaves meeting at a stepped
// seam, held shut by a round lock. The left leaf carries the circuit that feeds the lock; the right
// one the clamps that grip it. The sides next to it are single panels of machinery that move whole;
// the two flanks are fixed walls the open doors stack behind.
//
// Leaves are drawn facing +x in (across, up): across runs to the right of someone facing them, and
// (0, 0) is the middle of the lock.

/** When each thing happens, in seconds from the moment the deck stops. */
export const T = {
  turn: [0.2, 0.44, 0.6, 1.2],
  clamps: 0.92,
  shift: [1.32, 1.7],
  slide: [2.4, 3.95],
  rise: [3.55, 4.55],
} as const;
export const OPEN_TIME = T.rise[1];

const GAP = 0.05;
const MARGIN = 0.12;
/** Depth of a moving leaf's body, and of the fixed walls the open doors stack behind. */
const THICK = 1.05;
const THIN = 0.5;
/** How far inside the side wall each of the front pair comes to rest, within the slanting door. */
const REST = { right: 3.25, left: 3.5 };
/** How far each front leaf draws aside before the smoke and the pause. */
const PART = 0.75;

const span = (t: number, [from, to]: readonly [number, number] | readonly number[]) => clamp01((t - from) / (to - from));
/** Quick off the mark, long to settle. */
const settle = (x: number) => 1 - (1 - x) ** 4 * (1 + 4 * x);

function sizes(d: Dims) {
  const w = d.a * Math.tan(EIGHTH / 2);
  const h = d.s.floor / 2 - SILL;
  const r = Math.min(w, h) * 0.34;
  return { w, h, r, notch: r * 1.25, bay: r * 1.9 };
}
type Sizes = ReturnType<typeof sizes>;

const onCircle = (r: number, angle: number): [number, number] => [Math.cos(angle) * r, Math.sin(angle) * r];
const sector = (inner: number, outer: number, from: number, to: number) => {
  const s = new Shape();
  s.absarc(0, 0, outer, from, to, false);
  s.absarc(0, 0, inner, to, from, true);
  return s;
};

/** The stepped seam: where it runs above and below the lock. */
const seam = ({ w, h }: Sizes) => ({
  above: [[0.02 * w, h], [0.02 * w, 0.66 * h], [0.1 * w, 0.54 * h]] as [number, number][],
  below: [[-0.08 * w, -0.58 * h], [0, -0.7 * h], [0, -h]] as [number, number][],
});

/** Points spread along the open gap between the front leaves, as (across, up): `t` runs from its foot (0) to its top (1). */
export function gapAt(d: Dims, t: number, right: boolean): [number, number] {
  const z = sizes(d);
  const { above, below } = seam(z);
  const v = MathUtils.lerp(-z.h, z.h, t);
  // Round the lock the gap forks and follows its rim.
  const round = Math.sqrt(Math.max(0, z.notch ** 2 - v ** 2)) * (right ? 1 : -1);
  const line = [...[...below].reverse(), ...[...above].reverse()];
  const i = Math.max(0, Math.min(line.length - 2, line.findIndex((_, k) => k < line.length - 1 && v <= line[k + 1][1])));
  const [a, b] = [line[i], line[i + 1]];
  return [round || MathUtils.lerp(a[0], b[0], clamp01((v - a[1]) / (b[1] - a[1]))), v];
}

function leftLeaf(z: Sizes): Kit {
  const { w, h, notch } = z;
  const kit = new Kit();
  const { above, below } = seam(z);
  const edge = (points: [number, number][], by: number) => points.map(([u, v]) => [u - by, v] as [number, number]);
  const top = above[2][0] - GAP;
  const low = below[0][0] - GAP;

  const slab = new Shape();
  slab.moveTo(-w + 0.02, -h);
  for (const [u, v] of edge([...below].reverse(), GAP)) slab.lineTo(u, v);
  slab.absarc(0, 0, notch, Math.atan2(-Math.sqrt(notch ** 2 - low ** 2), low), Math.atan2(Math.sqrt(notch ** 2 - top ** 2), top), true);
  for (const [u, v] of edge([...above].reverse(), GAP)) slab.lineTo(u, v);
  slab.lineTo(-w + 0.02, h);
  kit.add('dark', plate(slab, -THICK, -0.3, 0.04, 40));

  const m = MARGIN;
  const x = -0.3;
  const right = 0.02 * w - GAP - m;
  // Top: armour, then the slanted vent by the seam.
  kit.add('hull', plate(polygon([[-w + m, 0.7 * h], [-0.5 * w, 0.7 * h], [-0.5 * w, h - m], [-w + m, h - m]]), x, 0, 0.06));
  kit.add('steel', plate(polygon([[-0.48 * w, 0.7 * h], [right, 0.7 * h], [right, 0.735 * h], [-0.48 * w, 0.735 * h]]), x, 0.04, 0.03));
  kit.add('steel', plate(polygon([[-0.48 * w, h - m - 0.2], [right, h - m - 0.2], [right, h - m], [-0.48 * w, h - m]]), x, 0.04, 0.03));
  const slats = 11;
  const lean = 0.07 * w;
  for (let i = 0; i < slats; i++) {
    const u = MathUtils.lerp(-0.47 * w, right - lean - 0.16, i / (slats - 1));
    kit.add('hull', plate(polygon([[u, 0.745 * h], [u + 0.16, 0.745 * h], [u + 0.16 + lean, h - m - 0.24], [u + lean, h - m - 0.24]]), x, -0.02, 0.03));
  }
  kit.add('glow', block(0.42 * w, 0.05, 0.02, -0.24 * w, 0.86 * h, x));

  // Shoulder over the lock, and the split armour under it.
  const jog = above[2][0] - GAP - m;
  kit.add('hull', plate(polygon([
    [-w + m, 0.4 * h], [-0.44 * w, 0.4 * h], [-0.34 * w, 0.52 * h], [jog, 0.52 * h], [jog, 0.535 * h], [right, 0.65 * h], [right, 0.67 * h], [-w + m, 0.67 * h],
  ]), x, 0.02, 0.07));
  kit.add('steel', plate(polygon([[-0.92 * w, 0.46 * h], [-0.52 * w, 0.46 * h], [-0.47 * w, 0.52 * h], [-0.92 * w, 0.52 * h]]), 0, 0.09, 0.03));
  kit.add('hull', plate(polygon([[-w + m, -0.72 * h], [-0.58 * w, -0.72 * h], [-0.42 * w, -0.4 * h], [-w + m, -0.4 * h]]), x, 0.02, 0.07));
  const lowJog = low - m;
  kit.add('hull', plate(polygon([[-0.52 * w, -0.72 * h], [-GAP - m, -0.72 * h], [-GAP - m, -0.71 * h], [lowJog, -0.59 * h], [lowJog, -0.47 * h], [-0.39 * w, -0.47 * h]]), x, 0.0, 0.07));
  kit.add('hull', plate(polygon([[-w + m, -h + m], [-GAP - m, -h + m], [-GAP - m, -0.75 * h], [-w + m, -0.75 * h]]), x, 0, 0.06));
  for (const [i, v] of [-0.8, -0.855, -0.91].entries()) kit.add(i === 1 ? 'glow' : 'steel', block(w * (0.62 - i * 0.12), 0.07, 0.06, -0.36 * w + i * 0.04 * w, v * h, 0));

  // The circuit: lanes leaving the lock, fanning out over a sunken panel.
  kit.add('dark', plate(polygon([[-w + m, -0.37 * h], [-0.4 * w, -0.37 * h], [-0.34 * w, -0.3 * h], [-0.34 * w, 0.33 * h], [-0.42 * w, 0.37 * h], [-w + m, 0.37 * h]]), x, x + 0.1, 0.03));
  const rand = seeded(41);
  const lanes = 15;
  const rim = notch + 0.3;
  for (let i = 0; i < lanes; i++) {
    const k = (i / (lanes - 1)) * 2 - 1;
    const v = k * 0.27 * h;
    const u = -Math.sqrt(rim ** 2 - v ** 2);
    // Outer lanes turn first, so none cross.
    const turn = -rim - 0.25 - (1 - Math.abs(k)) * (w - rim) * 0.42 - rand() * 0.1;
    const rise = k * 0.07 * h + Math.sign(k) * 0.05;
    const end = Math.max(-w + 0.35, turn - Math.abs(rise) - (0.25 + rand() * 0.75) * (w - rim) * 0.5);
    const points: [number, number][] = [[u, v], [turn, v], [turn - Math.abs(rise), v + rise], [end, v + rise]];
    kit.add('glow', ...trace(points, i % 3 ? 0.045 : 0.085, x + 0.13, rand(), 0));
  }
  for (let i = 0; i < 9; i++) {
    const v = (rand() * 2 - 1) * 0.31 * h;
    const u = -w + 0.5 + rand() * (w - rim) * 0.4;
    kit.add(i % 2 ? 'steel' : 'dark', block(0.25 + rand() * 0.3, 0.16 + rand() * 0.2, 0.12, u, v, x + 0.1));
  }
  kit.add('steel', plate(sector(notch + 0.02, notch + 0.26, 1.75, 4.45), -0.6, 0.12, 0.04, 48));
  for (let i = 0; i < 7; i++) kit.add('dark', bolt(...onCircle(notch + 0.14, 1.95 + i * 0.38), 0.12, 0.075));

  // What the open seam shows: a lit edge and the holes the lock rods sit in.
  for (const [v, tall] of [[0.83, 0.22], [-0.85, 0.2]]) kit.add('glow', block(0.05, tall * h, 0.12, (v > 0 ? 0.02 * w : 0) - GAP + 0.02, v * h, -0.62));
  for (let i = 0; i < 10; i++) kit.add('steel', block(0.12, 0.16, 0.24, top + 0.02, 0.44 * h + i * 0.0 + (i % 2) * 0.2 + 0.05, -0.95 + Math.floor(i / 2) * 0.13));

  corners(kit, [[-w + 0.35, 0.93 * h], [-0.56 * w, 0.93 * h], [-w + 0.35, 0.76 * h], [-0.56 * w, 0.76 * h], [-w + 0.35, 0.62 * h], [-w + 0.35, -0.46 * h], [-w + 0.35, -0.67 * h], [-w + 0.35, -0.8 * h], [-w + 0.35, -0.94 * h], [-0.35, -0.94 * h]]);
  return backing(kit, z, -1);
}

function rightLeaf(z: Sizes): Kit {
  const { w, h, r, notch, bay } = z;
  const kit = new Kit();
  const { above, below } = seam(z);
  const top = above[2][0] + GAP;
  const low = below[0][0] + GAP;

  const slab = new Shape();
  slab.moveTo(w - 0.02, -h);
  slab.lineTo(w - 0.02, h);
  for (const [u, v] of above) slab.lineTo(u + GAP, v);
  slab.absarc(0, 0, bay, Math.atan2(Math.sqrt(bay ** 2 - top ** 2), top), Math.atan2(-Math.sqrt(bay ** 2 - low ** 2), low), true);
  for (const [u, v] of below) slab.lineTo(u + GAP, v);
  kit.add('dark', plate(slab, -THICK, -0.3, 0.04, 40));
  // The sunken bay the clamps work in.
  kit.add('dark', plate(sector(notch, bay + 0.05, -1.62, 1.35), -THICK, -0.62, 0.02, 40));

  const m = MARGIN;
  const x = -0.3;
  const left = 0.02 * w + GAP + m;
  const clear = bay + 0.14;
  kit.add('hull', plate(polygon([[left, 0.7 * h], [0.62 * w, 0.7 * h], [0.67 * w, 0.76 * h], [0.67 * w, h - m], [left, h - m]]), x, 0.02, 0.07));
  kit.add('hull', plate(polygon([[0.66 * w, 0.7 * h], [w - m, 0.7 * h], [w - m, h - m], [0.71 * w, h - m], [0.71 * w, 0.75 * h]]), x, 0, 0.05));
  kit.add('steel', block(0.36 * w, 0.09, 0.07, 0.3 * w, 0.78 * h, 0.02), block(0.2 * w, 0.09, 0.07, 0.22 * w, 0.83 * h, 0.02));

  // Armour shaped round the bay, above and below.
  for (const s of [1, -1]) {
    const from = 1.02;
    const to = Math.asin(Math.min(0.9, (0.31 * h) / clear));
    const limit = s > 0 ? 0.67 * h : 0.72 * h;
    const [pu] = onCircle(clear, from);
    const shape = new Shape();
    shape.moveTo(pu, s * limit);
    shape.lineTo(w - m, s * limit);
    shape.lineTo(w - m, s * 0.31 * h);
    shape.lineTo(onCircle(clear, to)[0], s * 0.31 * h);
    shape.absarc(0, 0, clear, s * to, s * from, s < 0);
    kit.add('hull', plate(shape, x, 0.02, 0.07, 24));
    kit.add('steel', plate(polygon([[0.72 * w, s * 0.42 * h], [0.93 * w, s * 0.42 * h], [0.93 * w, s * 0.5 * h], [0.67 * w, s * 0.5 * h]]), 0.02, 0.1, 0.03));
    kit.add('glow', block(0.16 * w, 0.05, 0.04, 0.82 * w, s * 0.58 * h, 0.02));
  }
  kit.add('hull', plate(polygon([[GAP + m, -h + m], [w - m, -h + m], [w - m, -0.75 * h], [GAP + m, -0.75 * h]]), x, 0, 0.06));

  // The heavy lock: a curved yoke behind the clamps, tied back by two rails with machinery between.
  kit.add('steel', plate(sector(r * 1.72, bay + 0.02, -1.5, 1.25), -0.02, 0.16, 0.04, 48));
  kit.add('steel', plate(sector(bay + 0.34, bay + 0.86, -0.62, 0.62), x, 0.34, 0.07, 32));
  kit.add('brass', plate(sector(bay + 0.5, bay + 0.7, -0.5, 0.5), 0.34, 0.42, 0.03, 32));
  for (const s of [1, -1]) {
    const end = onCircle(bay + 0.6, s * 0.64);
    kit.add('dark', block(0.95, 0.5, 0.75, end[0], end[1], x), block(0.5, 0.26, 0.12, end[0], end[1], 0.45));
    const v = s * 0.25 * h;
    const from = bay * 0.96;
    kit.add('steel', rod(0.15, w - from - 0.1, 0, 0, 0, 14).rotateX(-Math.PI / 2).translate(0.02, v, -from));
    for (const k of [0.45, 0.8]) kit.add('dark', block(0.3, 0.5, 0.5, MathUtils.lerp(from, w, k), v, x));
  }
  for (let i = 0; i < 9; i++) kit.add('dark', bolt(...onCircle(r * 1.81, -1.35 + i * 0.32), 0.16, 0.07));
  const room = w - bay - 1.05;
  if (room > 0.6) kit.put(machinery(room, 0.38 * h, 6, { cell: 0.8, out: 0.24, lights: 0.25 }), new Matrix4().makeTranslation(x, 0, -(w - room / 2 - 0.12)));

  // Rack teeth down the open edge.
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    kit.add('steel', block(0.14, 0.13, 0.4, 0.02 * w + GAP - 0.03, MathUtils.lerp(0.69, 0.97, t) * h, -0.85));
    kit.add('steel', block(0.14, 0.13, 0.4, GAP - 0.03, MathUtils.lerp(-0.73, -0.97, t) * h, -0.85));
  }
  corners(kit, [[0.09 * w, 0.93 * h], [0.6 * w, 0.93 * h], [w - 0.35, 0.93 * h], [w - 0.35, 0.76 * h], [w - 0.35, 0.62 * h], [w - 0.35, 0.36 * h], [w - 0.35, -0.36 * h], [w - 0.35, -0.67 * h], [w - 0.35, -0.94 * h], [0.4, -0.94 * h], [0.4, -0.8 * h]]);
  return backing(kit, z, 1);
}

/** A side without a lock: works from edge to edge, between bands of armour. `flip` mirrors it. */
function panel({ w, h, ...z }: Sizes, flip: 1 | -1, seed: number, thin: boolean): Kit {
  const kit = new Kit();
  const m = MARGIN;
  const x = -0.3;
  const shape = (...points: [number, number][]) => polygon(points.map(([u, v]) => [flip * u * w, v * h]));
  const edge = 1 - m / w;
  const rim = 1 - m / h;
  kit.add('dark', plate(shape([-1 + 0.02 / w, -1], [1 - 0.02 / w, -1], [1 - 0.02 / w, 1], [-1 + 0.02 / w, 1]), thin ? -THIN : -THICK, x, 0.04));
  // Armour above and below, in the courses of the front doors.
  kit.add('hull', plate(shape([-edge, 0.7], [-0.2, 0.7], [-0.13, 0.78], [-0.13, rim], [-edge, rim]), x, 0, 0.06), plate(shape([-0.15, 0.7], [edge, 0.7], [edge, rim], [-0.08, rim], [-0.08, 0.77]), x, 0.02, 0.06));
  kit.add('hull', plate(shape([-edge, -rim], [0.3, -rim], [0.3, -0.83], [0.24, -0.75], [-edge, -0.75]), x, 0.02, 0.06), plate(shape([0.35, -rim], [edge, -rim], [edge, -0.75], [0.29, -0.75], [0.35, -0.82]), x, 0, 0.06));
  for (const [i, v] of [0.79, 0.845, 0.9].entries()) kit.add(i === 1 ? 'glow' : 'steel', block(w * (0.6 - i * 0.1), 0.07, 0.06, flip * w * (0.4 - i * 0.04), v * h, 0.02));
  kit.add('steel', block(0.5 * w, 0.09, 0.07, flip * -0.55 * w, -0.87 * h, 0.02));

  // Three fields of works, a leaning post between the upper two.
  const field = (from: number, to: number, low: number, high: number, k: number, cell: number, out: number) =>
    kit.put(machinery((to - from) * w, (high - low) * h, seed + k, { cell, out, lights: 0.35 }), new Matrix4().makeTranslation(x, ((low + high) / 2) * h, (-flip * (from + to) * w) / 2));
  field(-edge, 0.2, -0.28, 0.67, 0, 1.75, 0.5);
  field(0.52, edge, -0.28, 0.67, 1, 1, 0.42);
  field(-0.3, edge, -0.72, -0.33, 2, 1.25, 0.4);
  kit.add('hull', plate(shape([0.24, -0.28], [0.36, -0.28], [0.47, 0.2], [0.47, 0.67], [0.35, 0.67], [0.24, 0.2]), x, 0.12, 0.07));
  kit.add('steel', plate(shape([0.3, -0.2], [0.34, -0.2], [0.42, 0.22], [0.42, 0.6], [0.39, 0.6], [0.39, 0.23]), 0.12, 0.2, 0.03));
  kit.add('hull', plate(shape([-edge, -0.72], [-0.45, -0.72], [-0.34, -0.55], [-0.34, -0.33], [-edge, -0.33]), x, 0.04, 0.07));
  kit.add('steel', block(2 * w * edge, 0.12, 0.2, 0, -0.29 * h, x), block(2 * w * edge, 0.12, 0.2, 0, 0.685 * h, x));

  // Light running through the works, in lanes that step round the post.
  const rand = seeded(seed + 5);
  for (let i = 0; i < 5; i++) {
    const v = -0.12 + i * 0.15;
    const at = -0.9 + rand() * 0.3;
    const path: [number, number][] = [[at, v], [-0.1 - i * 0.05, v], [0.02 - i * 0.05, v + 0.07], [0.22, v + 0.07]];
    kit.add('glow', ...trace(path.map(([u, up]) => [flip * u * w, up * h]), i % 2 ? 0.05 : 0.085, 0.24, rand()));
  }
  corners(kit, ([[-0.94, 0.93], [-0.94, 0.76], [0.94, 0.93], [0.94, 0.76], [-0.94, -0.94], [-0.94, -0.8], [0.94, -0.94], [0.94, -0.8], [-0.94, -0.38], [-0.94, -0.67]] as [number, number][]).map(([u, v]) => [flip * u * w, v * h]));
  return thin ? kit : backing(backing(kit, { w, h, ...z }, 1), { w, h, ...z }, -1);
}

const corners = (kit: Kit, at: [number, number][]) => kit.add('steel', ...at.map(([u, v]) => bolt(u, v, 0.0, 0.085, 0.08)));

/** The inner side, seen as a leaf folds: ribs, rams and the works between them. */
function backing(kit: Kit, { w, h, bay }: Sizes, side: number): Kit {
  const across = (u: number) => side * u;
  for (const v of [-0.94, -0.6, 0.6, 0.94]) kit.add('steel', block(w * 0.9, 0.28, 0.4, across(w * 0.52), v * h, -THICK - 0.4));
  kit.add('steel', block(0.3, h * 1.9, 0.4, across(w * 0.94), 0, -THICK - 0.4));
  const works = machinery(w - bay - 0.8, h * 1.1, side > 0 ? 31 : 32, { cell: 1.7, out: 0.3, lights: 0.2 });
  kit.put(works, new Matrix4().makeRotationY(Math.PI).setPosition(-THICK, 0, -across((w + bay) / 2 - 0.1)));
  for (const s of [1, -1]) {
    kit.add('brass', rod(0.11, w * 0.42, 0, 0, 0, 10).rotateX(-side * Math.PI / 2).translate(-THICK - 0.22, s * 0.77 * h, -across(w * 0.12)));
    kit.add('dark', rod(0.19, w * 0.38, 0, 0, 0, 10).rotateX(-side * Math.PI / 2).translate(-THICK - 0.22, s * 0.77 * h, -across(w * 0.5)));
  }
  return kit;
}

/** The turning heart of the lock; the emblem lies on it. */
function lockFace({ r }: Sizes): Kit {
  const kit = new Kit();
  const drum = (radius: number, from: number, to: number, sides = 64) =>
    new CylinderGeometry(radius, radius, to - from, sides).rotateZ(-Math.PI / 2).translate((from + to) / 2, 0, 0);
  kit.add('dark', drum(r, -0.95, 0.04));
  const ring = (inner: number, outer: number, from: number, to: number) => {
    const s = new Shape();
    s.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new Shape();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    s.holes.push(hole);
    return plate(s, from, to, 0.035, 72);
  };
  kit.add('steel', ring(r * 0.86, r * 0.99, 0, 0.2));
  kit.add('glow', ring(r * 0.8, r * 0.83, 0, 0.1));
  kit.add('hull', drum(r * 0.76, 0, 0.12), ring(r * 0.6, r * 0.75, 0.1, 0.2));
  kit.add('dark', drum(r * 0.58, 0.1, 0.14));
  // Eight marks, for the eight crystals.
  for (let i = 0; i < 8; i++) {
    const turn = new Matrix4().makeRotationX((i * Math.PI) / 4);
    kit.add('brass', plate(polygon([[-0.055 * r, 0.63 * r], [0, 0.58 * r], [0.055 * r, 0.63 * r], [0, 0.735 * r]]), 0.2, 0.25, 0.015).applyMatrix4(turn));
    kit.add('dark', block(r * 0.1, r * 0.1, 0.05, 0, r * 0.925, 0.2).applyMatrix4(new Matrix4().makeRotationX(((i + 0.5) * Math.PI) / 4)));
  }
  return kit;
}

function lockRing({ r }: Sizes): Kit {
  const kit = new Kit();
  const s = new Shape();
  s.absarc(0, 0, r * 1.15, 0, Math.PI * 2, false);
  const hole = new Shape();
  hole.absarc(0, 0, r * 1.015, 0, Math.PI * 2, true);
  s.holes.push(hole);
  kit.add('steel', plate(s, -0.7, 0.08, 0.04, 72));
  for (let i = 0; i < 8; i++) {
    const turn = new Matrix4().makeRotationX((i * Math.PI) / 4);
    kit.add('brass', block(r * 0.24, r * 0.15, 0.2, 0, r * 1.09, 0.02).applyMatrix4(turn));
    kit.add('dark', bolt(0, r * 1.09, 0.22, 0.07).applyMatrix4(turn));
  }
  for (let i = 0; i < 40; i++) if (i % 5) kit.add('dark', block(0.05, r * 0.08, 0.04, 0, r * 1.09, 0.08).applyMatrix4(new Matrix4().makeRotationX((i * Math.PI) / 20)));
  return kit;
}

const CLAMPS = [1.05, 0.52, 0, -0.52, -1.05];
/** One clamp, reaching in from the right to the lock's ring. */
function clamp({ r }: Sizes): Kit {
  const kit = new Kit();
  kit.add('hull', plate(polygon([[r * 1.2, -r * 0.13], [r * 1.34, -r * 0.2], [r * 1.66, -r * 0.2], [r * 1.66, r * 0.2], [r * 1.34, r * 0.2], [r * 1.2, r * 0.13]]), -0.56, -0.06, 0.04));
  kit.add('brass', block(r * 0.07, r * 0.2, 0.36, r * 1.215, 0, -0.5));
  kit.add('steel', rod(r * 0.055, r * 0.5, 0, 0, 0, 10).rotateX(-Math.PI / 2).translate(-0.36, 0, -r * 1.6));
  kit.add('glow', block(r * 0.14, 0.05, 0.03, r * 1.5, 0, -0.06));
  return kit;
}

const RODS = [0.84, 0.76, -0.79, -0.9];
function lockRod(): Kit {
  const kit = new Kit();
  kit.add('steel', rod(0.17, 1.7, 0, -0.85, 0, 14).rotateX(-Math.PI / 2).translate(-0.68, 0, 0));
  kit.add('brass', rod(0.2, 0.16, 0, 0, 0, 14).rotateX(-Math.PI / 2).translate(-0.68, 0, 0.72));
  return kit;
}

/** Wheels behind the lock, seen through the gap once the leaves part. They turn as one, like planets. */
function works({ r }: Sizes): Kit {
  const kit = new Kit();
  const wheel = (radius: number, teeth: number, u: number, v: number, x: number, made: 'brass' | 'steel') =>
    kit.add(made, gear(radius, 0.18, teeth).rotateY(Math.PI / 2).translate(x, v, -u));
  wheel(r * 0.95, 30, 0, 0, -1.25, 'brass');
  wheel(r * 0.5, 16, r * 0.3, r * 1.36, -1.25, 'steel');
  wheel(r * 0.42, 14, -r * 0.35, -r * 1.27, -1.25, 'steel');
  kit.add('dark', new TorusGeometry(r * 1.2, 0.09, 8, 48).rotateY(Math.PI / 2).translate(-1.45, 0, 0));
  return kit;
}

/** The upright gearbox behind the front seam: what shows when the leaves first part. */
function gearbox({ h, r }: Sizes): Kit {
  const kit = new Kit();
  const x = -1.75;
  const wide = 1.5;
  for (const s of [-1, 1]) kit.add('dark', block(0.3, h * 1.94, 0.35, s * wide, 0, x - 0.35)).add('steel', block(0.1, h * 1.94, 0.1, s * (wide - 0.28), 0, x - 0.1));
  kit.add('dark', block(wide * 2, h * 1.94, 0.06, 0, 0, x - 0.62));
  const rand = seeded(9);
  for (const s of [-1, 1]) {
    let v = r * 1.45;
    for (let i = 0; v < h * 0.92; i++) {
      const radius = 0.34 + rand() * 0.34;
      const u = (i % 2 ? 1 : -1) * (0.3 + rand() * 0.45);
      kit.add(i % 2 ? 'steel' : 'brass', gear(radius, 0.16, Math.round(radius * 28)).rotateY(Math.PI / 2).translate(x - 0.12 - (i % 2) * 0.2, s * (v + radius * 0.6), -u));
      kit.add('dark', bolt(u, s * (v + radius * 0.6), x - 0.04, 0.12, 0.12));
      // A ram beside each wheel, and a lamp on it.
      kit.add('steel', block(0.13, radius * 1.7, 0.13, -u * 1.25, s * (v + radius * 0.6), x - 0.3)).add('glow', block(0.05, radius * 1.1, 0.05, -u * 1.25, s * (v + radius * 0.6), x - 0.17));
      kit.add('dark', block(wide * 1.9, 0.12, 0.2, 0, s * (v + radius * 1.45), x - 0.45));
      v += radius * 1.6;
    }
  }
  for (const u of [-1.12, 1.12]) kit.add('brass', rod(0.05, h * 1.9, x - 0.05, -h * 0.95, u, 8));
  return kit;
}

export interface DoorState {
  /** Height of the floor's underside. */
  y: number;
  /** Seconds into the opening; 0 is shut. */
  at: number;
}

export class Doors {
  readonly root = new Group();
  private z: Sizes;
  private left: FloorMesh[];
  private right: FloorMesh[];
  /** The panels either side of the front pair: to the visitor's right, then left. */
  private slants: { side: 1 | -1; meshes: FloorMesh[] }[];
  private face: FloorMesh[];
  private ring: FloorMesh[];
  private clamps: FloorMesh[];
  private rods: FloorMesh[];
  /** One set each: only one floor is ever open. */
  private works: InstancedMesh[];
  private gearbox: InstancedMesh[];
  private walls: FloorMesh[];
  /** Plain shapes that cast the shadows of the leaves, the panels beside them and the lock. */
  private shades: { left: InstancedMesh; right: InstancedMesh; slants: InstancedMesh[]; lock: InstancedMesh };
  private signs: Mesh[] = [];
  private shown: number[] = [];
  private light = new Color();

  constructor(private d: Dims, floors: number) {
    const z = (this.z = sizes(d));
    this.left = leftLeaf(z).stacked(floors);
    this.right = rightLeaf(z).stacked(floors);
    this.slants = ([1, -1] as const).map((side) => ({ side, meshes: panel(z, side, 200, false).stacked(floors) }));
    this.face = lockFace(z).stacked(floors);
    this.ring = lockRing(z).stacked(floors);
    this.clamps = clamp(z).stacked(floors, CLAMPS.length);
    this.rods = lockRod().stacked(floors, RODS.length);
    this.works = works(z).instanced(1);
    this.gearbox = gearbox(z).instanced(1);
    const moving = this.moving();
    // The flanks never move.
    const flanks = ([1, -1] as const).map((side) => ({ side, meshes: panel(z, side, 230, true).stacked(floors) }));
    this.walls = flanks.flatMap((one) => one.meshes);
    for (const mesh of [...moving, ...this.walls]) if (mesh.material === metal.glow) for (let i = 0; i < floors * mesh.each; i++) mesh.tint(i, this.light.setScalar(0.5));

    const shade = (geometry: BufferGeometry) => {
      const mesh = shadowOnly(new InstancedMesh(geometry, undefined, floors));
      mesh.frustumCulled = false;
      return mesh;
    };
    const slab = (deep: number, from: number, to: number) => shade(box(deep, z.h * 2, to - from, -deep / 2 - 0.04, -z.h, (from + to) / 2));
    this.shades = {
      left: slab(THICK, 0, z.w),
      right: slab(THICK, -z.w, 0),
      slants: this.slants.map(() => slab(THICK, -z.w, z.w)),
      lock: shade(new CylinderGeometry(z.r * 1.2, z.r * 1.2, 1.1, 24).rotateZ(Math.PI / 2).translate(-0.4, 0, 0)),
    };
    const fixed = flanks.map(({ side, meshes }) => {
      const mesh = slab(THIN, -z.w, z.w);
      for (let i = 0; i < floors; i++) {
        const home = this.home(side * 2, d.floorY(i));
        for (const one of meshes) one.put(i, home);
        mesh.setMatrixAt(i, home);
      }
      return mesh;
    });

    const plane = new PlaneGeometry(z.r * 1.05, z.r * 1.05).rotateY(Math.PI / 2).translate(0.16, 0, 0);
    for (let i = 0; i < floors; i++) {
      const mesh = new Mesh(plane, new MeshBasicMaterial({ map: sign(String(i + 1)), transparent: true, depthWrite: false, color: new Color(1.7, 1.25, 0.9), toneMapped: false }));
      mesh.matrixAutoUpdate = false;
      mesh.userData.stop = i + 1;
      this.signs.push(mesh);
    }
    this.root.add(...moving, ...this.walls, ...fixed, ...this.shading(), ...this.works, ...this.gearbox, ...this.signs);
  }

  private moving() {
    return [this.left, this.right, ...this.slants.map((one) => one.meshes), this.face, this.ring, this.clamps, this.rods].flat();
  }

  private shading() {
    return [this.shades.left, this.shades.right, ...this.shades.slants, this.shades.lock];
  }

  /** Where a side of a floor stands when shut. */
  private home(place: number, y: number) {
    const angle = place * EIGHTH;
    return new Matrix4().makeRotationY(angle).setPosition(Math.cos(angle) * this.d.a, y + SILL + this.z.h, -Math.sin(angle) * this.d.a);
  }

  update(floors: DoorState[]) {
    const open = floors.some(({ at }) => at > T.shift[0] - 0.1);
    for (const mesh of [...this.works, ...this.gearbox]) mesh.visible = open;
    let moved = false;
    floors.forEach((state, floor) => {
      if (this.shown[floor] === state.at) return;
      this.shown[floor] = state.at;
      this.place(state, floor);
      moved = true;
    });
    if (!moved) return;
    for (const mesh of [...this.shading(), ...this.works, ...this.gearbox]) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Draws the front sides of some floors, and the flanks of some. */
  show(fronts: number[], flanks: number[]) {
    for (const mesh of this.moving()) mesh.show(fronts);
    for (const mesh of this.walls) mesh.show(flanks);
    for (const mesh of this.signs) mesh.visible = fronts.length > 0;
    if (!fronts.length) for (const mesh of [...this.works, ...this.gearbox]) mesh.visible = false;
  }

  private place({ y, at }: DoorState, floor: number) {
    const { r, h, w } = this.z;
    const [t0, t1, t2, t3] = T.turn;
    const set = (meshes: FloorMesh[], i: number, m: Matrix4) => {
      for (const mesh of meshes) mesh.put(i, m);
    };
    const home = this.home(0, y);
    const left = this.leaf(-1, at, y);
    const right = this.leaf(1, at, y);
    set(this.left, floor, left);
    set(this.right, floor, right);
    this.shades.left.setMatrixAt(floor, left);
    this.shades.right.setMatrixAt(floor, right);
    this.slants.forEach(({ side, meshes }, i) => {
      const slant = this.slant(side, at, y);
      set(meshes, floor, slant);
      this.shades.slants[i].setMatrixAt(floor, slant);
    });

    // The lock: a feint one way, then the real turn. It stays put as the leaves part around it, then
    // settles into the left one and goes with it.
    const angle = -0.6 * settle(span(at, [t0, t1])) + (Math.PI * 2 + 0.6) * ease(span(at, [t2, t3]));
    const push = 0.22 * settle(span(at, [t0 - 0.06, t0 + 0.12]));
    const dock = ease(span(at, [T.slide[0] - 0.18, T.slide[0] + 0.02]));
    const lock = left.clone();
    lock.setPosition(new Vector3().setFromMatrixPosition(home).lerp(new Vector3().setFromMatrixPosition(left), dock));
    const face = lock.clone().multiply(new Matrix4().makeRotationX(-angle).setPosition(push, 0, 0));
    set(this.face, floor, face);
    this.shades.lock.setMatrixAt(floor, face);
    set(this.ring, floor, lock.clone().multiply(new Matrix4().makeRotationX(angle / 2).setPosition(push * 0.4, 0, 0)));
    this.signs[floor].matrix.copy(face);
    this.signs[floor].matrixWorldNeedsUpdate = true;

    CLAMPS.forEach((direction, k) => {
      const from = T.clamps + k * 0.05;
      const pull = settle(span(at, [from, from + 0.2])) * r * 0.36;
      set(this.clamps, floor * CLAMPS.length + k, right.clone().multiply(new Matrix4().makeRotationX(direction)).multiply(new Matrix4().makeTranslation(0, 0, -pull)));
    });
    RODS.forEach((v, k) => {
      const from = T.shift[1] + 0.06 + k * 0.05;
      const pull = settle(span(at, [from, from + 0.25])) * 1.25;
      set(this.rods, floor * RODS.length + k, right.clone().multiply(new Matrix4().makeTranslation(0, v * h, -pull - (v > 0 ? 0.02 * w : 0))));
    });
    if (at > 0) {
      const turning = lock.clone().multiply(new Matrix4().makeRotationX(Math.min(at, T.slide[1]) * 1.6));
      for (const mesh of this.works) mesh.setMatrixAt(0, turning);
      for (const mesh of this.gearbox) mesh.setMatrixAt(0, lock);
    }

    this.light.setScalar(0.4 + 0.75 * ease(span(at, [t0, t3])) + 1.6 * span(at, [T.shift[0] - 0.05, T.shift[0]]) * (1 - ease(span(at, [T.shift[0], T.slide[0]]))));
    for (const mesh of this.moving()) if (mesh.material === metal.glow) for (let i = 0; i < mesh.each; i++) mesh.tint(floor * mesh.each + i, this.light);
  }

  /** A door `turn` round from the front, sunk `deep` into the tower and moved `across` to its right. */
  private pose(turn: number, deep: number, across: number, y: number) {
    return new Matrix4()
      .makeRotationY(turn)
      .setPosition(Math.cos(turn) * this.d.a, y + SILL + this.z.h, -Math.sin(turn) * this.d.a)
      .multiply(new Matrix4().makeTranslation(-deep, 0, -across));
  }

  /** How deep a slanting door must sit, `turned` round from its place, for its leading corner to pass the side wall. */
  private clear(turned: number) {
    const { a } = this.d;
    const left = EIGHTH - turned;
    return a + 0.3 - (a - 0.85 - (this.z.w + 0.02) * Math.sin(left)) / Math.cos(left);
  }

  /**
   * Doors swing round the tower's axis to its flanks. The slanting pair, whole, goes an eighth of a
   * turn, sinking just enough to pass the wall it ends up lying against.
   */
  private slant(side: number, at: number, y: number) {
    const part = settle(span(at, T.shift));
    const turned = EIGHTH * ease(span(at, [T.slide[0], T.slide[0] + 0.8]) ** 0.85);
    return this.pose(side * (EIGHTH + turned), this.clear(turned) * part, 0, y);
  }

  /** Half of the front pair: a quarter turn, ending inside the slanting door and edge-on to the deck. */
  private leaf(side: -1 | 1, at: number, y: number) {
    const { w } = this.z;
    const part = settle(span(at, T.shift));
    const run = ease(span(at, [T.slide[0] + 0.3, T.slide[1]]) ** 0.85);
    // One leaf comes forward, the other sinks back; then both go in.
    const start = (side < 0 ? -0.5 : 0.45) * part;
    const deep = MathUtils.lerp(start, side < 0 ? REST.left : REST.right, ease(clamp01(run * 2.2)));
    const across = MathUtils.lerp(PART * part, -(w + 0.8), ease(clamp01((run - 0.3) / 0.7)));
    return this.pose(side * EIGHTH * 2 * run, deep, side * across, y);
  }
}
