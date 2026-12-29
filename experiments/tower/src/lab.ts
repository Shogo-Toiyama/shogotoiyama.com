import { BoxGeometry, CylinderGeometry, IcosahedronGeometry, Matrix4, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import type { Solids } from './body';
import { block, Kit, lightPath, machinery, plate, polygon } from './detail';
import { box, EIGHTH, flat, octagon, rod, seeded, SILL, type Dims } from './dims';
import { person } from './person';

// The back half of every floor: part office, part laboratory, seen through the frosted glass. It is
// the same on every floor. Heights here are measured from the walking surface; -x is the window.

const at = (x: number, y: number, z: number, turn = 0) => new Matrix4().makeRotationY(turn).setPosition(x, y, z);
const around = (count: number) => Array.from({ length: count }, (_, i) => new Matrix4().makeRotationY((i * Math.PI * 2) / count));

/** Where the walls beside the open doors stand, measured from the tower's axis. */
export const pocketWall = (d: Dims) => d.a - 3.6;

/** An arm on its shoulder joint, in the plane z = 0, sized for a room `h` high. */
export function robotArm(h: number, shoulder: number, elbow: number): Kit {
  const upper = h * 0.62;
  const fore = h * 0.5;
  const joint = new Kit().add('steel', new CylinderGeometry(0.85, 0.85, 1.7, 24).rotateX(Math.PI / 2)).add('brass', new CylinderGeometry(0.5, 0.5, 1.85, 16).rotateX(Math.PI / 2)).add('dark', new CylinderGeometry(0.2, 0.2, 2, 6).rotateX(Math.PI / 2));
  const hand = new Kit().add('steel', rod(0.4, 0.35, 0, 0, 0, 16), rod(0.55, 0.2, 0, 0.35, 0, 16));
  for (const m of around(3)) hand.add('hull', box(0.22, 0.8, 0.3, 0, 0, 0).rotateZ(-0.5).translate(0.4, 0.5, 0).applyMatrix4(m), box(0.18, 0.75, 0.24, 0, 0, 0).rotateZ(0.45).translate(0.78, 1.15, 0).applyMatrix4(m));
  hand.add('glow', new SphereGeometry(0.2, 12, 8).translate(0, 0.75, 0));
  const lower = new Kit().add('hull', box(0.7, fore * 0.5, 0.8, 0, 0.6, 0)).add('dark', rod(0.28, fore, 0, 0, 0, 14)).add('steel', rod(0.09, fore * 0.75, 0.5, 0.5, 0, 8)).put(hand, new Matrix4().makeTranslation(0, fore, 0));
  const whole = new Kit().add('hull', box(0.95, upper * 0.62, 1.05, 0, upper * 0.16, 0)).add('dark', rod(0.42, upper, 0, 0, 0, 14)).add('steel', rod(0.13, upper * 0.8, -0.75, 0.7, 0.3, 8), rod(0.13, upper * 0.8, -0.75, 0.7, -0.3, 8));
  whole.put(joint, new Matrix4(), new Matrix4().makeTranslation(0, upper, 0)).put(lower, new Matrix4().makeRotationZ(elbow).setPosition(0, upper, 0));
  return new Kit()
    .add('dark', rod(1.7, 0.5, 0, -1.2, 0, 32)).add('hull', rod(1.4, 0.7, 0, -0.7, 0, 32)).add('steel', box(0.4, 1.1, 0.3, 0, -0.3, 0.95), box(0.4, 1.1, 0.3, 0, -0.3, -0.95))
    .put(whole, new Matrix4().makeRotationZ(shoulder));
}

/** A server cabinet, its front facing -x and its back at x = 0. */
function rack(tall: number, wide: number, seed: number): Kit {
  const rand = seeded(seed * 31 + 7);
  const kit = new Kit().add('dark', box(1.5, tall, wide * 0.96, -0.75, 0, 0));
  for (const s of [-1, 1]) kit.add('hull', box(0.12, tall, 0.1, -1.54, 0, s * wide * 0.43));
  kit.add('hull', box(0.14, 0.3, wide * 0.94, -1.54, tall - 0.3, 0), box(0.14, 0.25, wide * 0.94, -1.54, 0, 0));
  const rows = Math.floor((tall - 0.8) / 0.42);
  for (let i = 0; i < rows; i++) {
    const y = 0.35 + i * 0.42;
    if (rand() < 0.12) continue;
    kit.add('steel', box(0.06, 0.32, wide * 0.76, -1.51, y, 0));
    const long = wide * (0.08 + rand() * 0.34);
    kit.add(rand() < 0.3 ? 'lamp' : 'glow', box(0.03, 0.055, long, -1.555, y + 0.13, wide * 0.34 - long / 2));
  }
  return kit;
}

/** A desk with its screens turned to the window, and a chair before it. */
function desk(seed: number): Kit {
  const kit = new Kit();
  kit.add('hull', box(1.3, 0.07, 3.4, 0, 0.74, 0));
  for (const z of [-1.5, 1.5]) kit.add('dark', box(1.1, 0.74, 0.08, 0, 0, z));
  kit.add('dark', box(0.55, 0.5, 0.24, 0.2, 0.08, 1.2)).add('glow', box(0.02, 0.3, 0.03, -0.09, 0.18, 1.2));
  [[-1.08, 0.42], [0, 0], [1.08, -0.42]].forEach(([z, turn]) => {
    const screen = new Kit().add('dark', box(0.06, 0.62, 1.04, 0.02, 0.95, 0), box(0.05, 0.25, 0.08, 0.06, 0.8, 0), box(0.25, 0.02, 0.4, 0.05, 0.81, 0)).add('lamp', box(0.02, 0.54, 0.96, -0.02, 0.99, 0));
    kit.put(screen, at(0.3 - Math.abs(z) * 0.25, 0, z, turn));
  });
  kit.add('dark', box(0.2, 0.03, 0.6, -0.35, 0.81, 0));
  const chair = new Kit().add('dark', box(0.5, 0.09, 0.52, 0, 0.45, 0), rod(0.035, 0.42, 0, 0.05, 0, 8), box(0.6, 0.05, 0.08, 0, 0.03, 0), box(0.08, 0.05, 0.6, 0, 0.03, 0)).add('hull', box(0.07, 0.62, 0.48, -0.28, 0.6, 0));
  return kit.put(chair, at(-1.1, 0, seed % 2 ? 0.35 : -0.25, seed % 2 ? 0.5 : -0.3));
}

/** The wall that parts the stage from the lab, open round the energy in the middle. */
function divide(d: Dims, solids: Solids): Kit {
  const { a } = d;
  const h = d.s.floor - SILL * 2;
  const kit = new Kit();
  const [from, to] = [a * 0.175, pocketWall(d)];
  const wide = to - from;
  for (const side of [-1, 1]) {
    const mid = (side * (from + to)) / 2;
    kit.add('dark', box(0.5, h, wide, 0, 0, mid));
    solids.box(0.7, h, wide, 0.1, 0, mid);
    // The side the visitor sees is calm: tall panels and a line of light.
    const count = 4;
    for (let i = 0; i < count; i++) {
      const u = -(mid + ((i + 0.5) / count - 0.5) * wide);
      const p = wide / count / 2 - 0.07;
      kit.add('hull', plate(polygon([[u - p, 0.5], [u + p - 0.35, 0.5], [u + p, 0.85], [u + p, h - 1.1], [u - p + 0.35, h - 1.1], [u - p, h - 1.45]]), 0.25, 0.42, 0.05));
      kit.add('steel', block(p * 1.2, 0.08, 0.06, u, 1.4, 0.42));
    }
    kit.add('glow', box(0.06, 0.06, wide * 0.94, 0.3, 0.3, mid));
    // Behind it, the wall of the recess the slanting door slides into.
    const long = a * Math.tan(EIGHTH / 2) - 0.3;
    kit.add('hull', box(long, h, 0.2, -long / 2, 0, side * (to - 0.1)));
    solids.box(long + 0.4, h, a - to + 0.2, -long / 2, 0, (side * (a + to - 0.2)) / 2);
    for (let i = 0; i < 3; i++) kit.add('steel', box(0.1, h, 0.12, -long * (0.3 + i * 0.33), 0, side * (to - 0.24)));
  }
  for (let i = 0; i < 5; i++) kit.add('steel', new TorusGeometry(a * 0.165, 0.1, 8, 40).rotateX(Math.PI / 2).translate(0, h * (0.1 + i * 0.19), 0));
  kit.add('dark', new CylinderGeometry(a * 0.17, a * 0.2, 0.7, 32).translate(0, 0.35, 0));
  solids.disc(a * 0.2, 0.7).disc(a * 0.175, h);
  return kit;
}

/** `solids` is given what stands in the way of someone walking, in the same measures. */
export function lab(d: Dims, solids: Solids): Kit {
  const { a } = d;
  const h = d.s.floor - SILL * 2;
  const wall = pocketWall(d);
  const kit = new Kit().put(divide(d, solids));
  kit.add('hull', octagon(a * 0.97, 0.03, 0));

  // Cabinets on two levels along the dividing wall, a walkway between them.
  const deckAt = h * 0.45;
  const from = a * 0.22;
  const count = Math.max(2, Math.round((wall - 0.5 - from) / 1.45));
  const step = (wall - 0.5 - from) / count;
  const kinds = [0, 1, 2].map((seed) => [rack(deckAt - 0.35, step, seed), rack(h - deckAt - 1.9, step, seed + 9)]);
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const z = side * (from + (i + 0.5) * step);
      kinds[(i * 2 + (side > 0 ? 1 : 0)) % 3].forEach((one, level) => kit.put(one, at(-0.25, level ? deckAt : 0, z)));
    }
    const [mid, long] = [(side * (from + wall - 0.5)) / 2, wall - 0.5 - from];
    solids.box(1.6, h - 1.9, long, -1.05, 0, mid).box(3.4, 0.14, long, -1.95, deckAt - 0.16, mid).box(0.1, 1.1, long, -3.55, deckAt, mid);
    for (const s of [-0.98, 0, 0.98]) solids.box(0.16, deckAt - 0.16, 0.16, -3.5, 0, mid + (s * long) / 2);
    kit.add('steel', box(3.4, 0.14, long, -1.95, deckAt - 0.16, mid)).add('glow', box(0.04, 0.05, long * 0.96, -3.66, deckAt - 0.1, mid));
    for (const y of [0.55, 1.05]) kit.add('steel', box(0.05, 0.05, long, -3.55, deckAt + y, mid));
    for (let i = 0; i <= 6; i++) kit.add('steel', box(0.06, 1.05, 0.06, -3.55, deckAt, mid + (i / 6 - 0.5) * long * 0.99));
    for (const s of [-0.98, 0, 0.98]) kit.add('dark', box(0.16, deckAt - 0.16, 0.16, -3.5, 0, mid + (s * long) / 2));

    // A block of free-standing cabinets on each flank, aisle between.
    const row = rack(h * 0.36, 1.3, 20 + side);
    for (let i = 0; i < 3; i++) {
      const x = -5.6 - i * 1.32;
      for (const z of [0.8, 0.58]) {
        const place = at(x, 0, side * a * z, -side * Math.PI * 0.5);
        kit.put(row, place);
        solids.box(1.6, h * 0.36, 1.3, -0.77, 0, 0, 0, place);
      }
    }

    // Screens hung over the floor.
    const screen = new Kit().add('dark', box(0.2, 2.7, 4.6, 0, 0, 0)).add('lamp', box(0.04, 0.9, 2.6, -0.12, 1.5, -0.7)).add('steel', rod(0.05, h * 0.22, 0, 2.7, 1.6, 8), rod(0.05, h * 0.22, 0, 2.7, -1.6, 8));
    for (let i = 0; i < 9; i++) screen.add('glow', box(0.03, 0.3 + ((i * 7) % 5) * 0.32, 0.16, -0.12, 0.25, 1 + i * 0.13 - 0.1));
    for (let i = 0; i < 4; i++) screen.add('glow', box(0.03, 0.05, 2.4 - i * 0.4, -0.12, 0.3 + i * 0.25, -0.8 + i * 0.2));
    kit.put(screen, at(-a * 0.36, h * 0.56, side * a * 0.42, side * 0.28));

    // An arm at the bench, reaching over it.
    kit.put(robotArm(12, 0.62, -1.75 + side * 0.12), at(-a * 0.45, 0.62, side * a * 0.27, side * Math.PI * 0.5).scale(new Vector3(0.5, 0.5, 0.5)));

    solids.disc(0.85, 4, -a * 0.45, 0, side * a * 0.27);

    // Cables from the energy out to the cabinets.
    for (const [y, r, seed] of [[h - 1.1, 0.07, 0.2], [h - 1.35, 0.05, 0.7]]) {
      kit.add('glow', lightPath([new Vector3(-0.8, y - 1, side * a * 0.15), new Vector3(-1.4, y, side * a * 0.24), new Vector3(-1.7, y, side * a * 0.45), new Vector3(-1.7, y, side * (wall - 1))], r, seed));
    }
    kit.add('dark', box(0.9, 0.1, wall - a * 0.24, -1.7, h - 1.6, (side * (wall + a * 0.24)) / 2));
  }

  // The bench in the middle, with the piece being made on it.
  const bench = -a * 0.45;
  kit.add('dark', rod(1.25, 0.8, bench, 0, 0, 32)).add('hull', rod(1.5, 0.12, bench, 0.8, 0, 48)).add('glow', new TorusGeometry(1.4, 0.03, 6, 64).rotateX(Math.PI / 2).translate(bench, 0.94, 0));
  kit.add('brass', flat(new IcosahedronGeometry(0.62, 1)).translate(bench, 1.75, 0)).add('steel', new TorusGeometry(0.85, 0.04, 8, 48).rotateX(1.2).translate(bench, 1.75, 0));

  solids.disc(1.5, 0.92, bench).disc(0.7, 1.5, bench, 0.92);

  // Desks by the window.
  [[-a * 0.73, 0, 0], [-a * 0.7, a * 0.25, 0.25], [-a * 0.7, -a * 0.25, -0.25], [-a * 0.56, a * 0.48, 0.6], [-a * 0.56, -a * 0.48, -0.6]].forEach(([x, z, turn], i) => {
    const place = at(x, 0, z, -turn);
    kit.put(desk(i), place);
    solids.box(1.3, 0.81, 3.4, 0, 0, 0, 0, place).box(0.3, 0.76, 3.1, 0.15, 0.81, 0, 0, place).box(0.6, 0.5, 0.55, -1.1, 0, i % 2 ? 0.35 : -0.25, 0, place);
    kit.add('steel', rod(0.02, h * 0.36, x, h * 0.62, z, 6)).add('hull', new CylinderGeometry(0.12, 0.55, 0.3, 24).translate(x, h * 0.61, z)).add('lamp', new CylinderGeometry(0.45, 0.45, 0.04, 24).translate(x, h * 0.595, z));
  });

  // Overhead: beams out to the window and long lamps between them.
  for (const angle of [2.5, 3.5, 4.5, 5.5]) {
    const beam = new Kit().add('hull', box(a * 0.78, 0.45, 0.36, a * 0.56, h - 0.5, 0)).add('steel', box(a * 0.78, 0.07, 0.54, a * 0.56, h - 0.56, 0));
    kit.put(beam, new Matrix4().makeRotationY(angle * EIGHTH));
  }
  for (const i of [3, 4, 5]) {
    const bay = new Kit().add('lamp', box(a * 0.4, 0.06, 0.3, a * 0.66, h - 0.12, -1.3), box(a * 0.4, 0.06, 0.3, a * 0.66, h - 0.12, 1.3));
    bay.put(machinery(a * 0.24, a * 0.3, 80 + i, { cell: 1.7, out: 0.4, lights: 0 }), new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(a * 0.4, h, 0));
    kit.put(bay, new Matrix4().makeRotationY(i * EIGHTH));
  }

  // People, for the size of it.
  for (const [x, y, z, turn] of [[bench - 2.1, 0, 0.7, 0], [-2.7, deckAt, a * 0.5, 2.6], [-a * 0.62, 0, -a * 0.37, 2.2], [-4.4, 0, -a * 0.68, 1.2]]) {
    kit.add('hull', person(1.75).rotateY(turn).translate(x, y, z));
    solids.disc(0.28, 1.75, x, y, z);
  }
  kit.add('hull', new BoxGeometry(0.5, 0.5, 0.5).translate(-a * 0.5, 0.25, a * 0.15));
  solids.box(0.5, 0.5, 0.5, -a * 0.5, 0, a * 0.15);
  for (const i of [2.5, 5.5]) solids.disc(0.4, h, Math.cos(i * EIGHTH) * (d.corner - 0.32), 0, -Math.sin(i * EIGHTH) * (d.corner - 0.32));
  return kit;
}

/** One course of the glass, right across the three back sides. `travel` is how far it goes to be open. */
export interface Course {
  kit: Kit;
  travel: number;
}

/**
 * The three glass sides. They part along the middle: the upper half goes up and the lower one down,
 * each in courses that slide one behind another until they fit in the band between two floors.
 */
export function windows(d: Dims): { posts: Kit; courses: Course[] } {
  const { a, corner, s } = d;
  const h = s.floor - SILL * 2;
  const posts = new Kit();
  for (const i of [2.5, 5.5]) posts.put(new Kit().add('hull', box(0.5, h, 0.62, corner - 0.32, 0, 0)).add('glow', box(0.04, h * 0.9, 0.05, corner - 0.05, h * 0.05, 0)), new Matrix4().makeRotationY(i * EIGHTH));

  const count = Math.max(2, Math.ceil(h / 2 / (s.gap + SILL * 2 - 0.1)));
  const tall = h / 2 / count;
  const courses: Course[] = [];
  for (const up of [1, -1]) {
    // Counted from the seam outwards; the one at the seam goes furthest, innermost.
    for (let k = 0; k < count; k++) {
      const kit = new Kit();
      const out = a - 0.32 - (count - 1 - k) * 0.2;
      const wide = 2 * out * Math.tan(EIGHTH / 2);
      const low = h / 2 + (up > 0 ? k : -k - 1) * tall;
      const face = new Kit().add('glass', box(0.08, tall, wide * 0.99, out, low, 0));
      for (const u of [-0.25, 0.25]) face.add('hull', box(0.16, tall, 0.14, out, low, u * wide));
      for (const v of [low, low + tall - 0.07]) face.add('steel', box(0.14, 0.07, wide, out, v, 0));
      if (k === 0) {
        // The lips that meet at the seam, with a line of light along each.
        face.add('hull', box(0.2, 0.3, wide, out, up > 0 ? low + 0.02 : low + tall - 0.32, 0));
        face.add('steel', box(0.24, 0.05, wide * 0.94, out, up > 0 ? low + 0.26 : low + tall - 0.31, 0));
        face.add('glow', box(0.22, 0.05, wide * 0.98, out, up > 0 ? low + 0.01 : low + tall - 0.06, 0));
      }
      for (const i of [3, 4, 5]) kit.put(face, new Matrix4().makeRotationY(i * EIGHTH));
      for (const i of [3.5, 4.5]) kit.put(new Kit().add('hull', box(0.2, tall, 0.3, out / Math.cos(EIGHTH / 2) - 0.06, low, 0)), new Matrix4().makeRotationY(i * EIGHTH));
      courses.push({ kit, travel: (up * (count - k) * h) / 2 / count });
    }
  }
  return { posts, courses };
}
