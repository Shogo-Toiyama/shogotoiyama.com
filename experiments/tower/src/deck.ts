import { BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, InstancedMesh, MathUtils, Matrix4, MeshBasicMaterial, OctahedronGeometry, TorusGeometry, Vector3 } from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Solid, Solids, STEP, type Space } from './body';
import { Kit, lightPath, machinery, plate, polygon } from './detail';
import { box, EIGHTH, flat, octagon, rod, type Dims } from './dims';
import { person } from './person';

// The lift: a ring round the tower drawn out into a bow, carrying the hologram, the map and the
// controls. Its origin is the tower's axis, at the height of the walking surface.

const BODY = 1.32;

/** The part of the ring between two directions: flat on top, flaring down to a thick root. */
function hull(d: Dims, from: number, to: number, inset: number, part: 'top' | 'shell'): BufferGeometry {
  const steps = Math.ceil(Math.abs(to - from) / 0.045);
  const loops: number[][][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    const inner = d.deck.inner + inset;
    const outer = d.deckRadius(angle) - inset;
    const profile: [number, number][] = [[inner, -inset], [outer, -inset], [outer + (inset ? 0 : 0.15), d.hullY(1) * 0.5], [outer, d.hullY(1)]];
    for (let k = 1; k <= 14; k++) {
      const u = 1 - k / 14;
      profile.push([inner + (outer - inner) * u, d.hullY(u) + inset]);
    }
    loops.push(profile.map(([r, y]) => [r * Math.cos(angle), y, -r * Math.sin(angle)]));
  }
  const position: number[] = [];
  const quad = (a: number[], b: number[], c: number[], e: number[]) => position.push(...a, ...b, ...c, ...a, ...c, ...e);
  const n = loops[0].length;
  for (let i = 0; i < steps; i++) {
    for (let k = part === 'top' ? 0 : 1; k < (part === 'top' ? 1 : n); k++) quad(loops[i][k], loops[i][(k + 1) % n], loops[i + 1][(k + 1) % n], loops[i + 1][k]);
  }
  if (part === 'shell') for (const [loop, first] of [[loops[0], true], [loops[steps], false]] as const) {
    for (let k = 1; k + 1 < n; k++) position.push(...loop[0], ...(first ? loop[k + 1] : loop[k]), ...(first ? loop[k] : loop[k + 1]));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  return toCreasedNormals(geometry, 0.6);
}

/** A line at a distance in from the outer edge, at a height. */
const rimLine = (d: Dims, inset: number, y: number, from = -BODY, to = BODY, steps = 60) =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps;
    const r = d.deckRadius(angle) - inset;
    return new Vector3(r * Math.cos(angle), y, -r * Math.sin(angle));
  });

function fittings(d: Dims): Kit {
  const { a } = d;
  const kit = new Kit();
  // Handrail: posts, two rails and light under the top one.
  const line = rimLine(d, 0.5, 0);
  line.forEach((p, i) => {
    kit.add('steel', rod(0.035, 1.08, p.x, 0, p.z, 6)).add('dark', box(0.2, 0.08, 0.2, p.x, 0, p.z));
    if (i % 4 === 0) kit.add('hull', box(0.12, 1.12, 0.12, p.x, 0, p.z));
  });
  kit.add('steel', lightPath(rimLine(d, 0.5, 1.1), 0.05), lightPath(rimLine(d, 0.5, 0.55), 0.025)).add('glow', lightPath(rimLine(d, 0.54, 1.03), 0.018, 0.1));
  // Lights let into the walking surface, along the rim and out from the tower.
  kit.add('glow', lightPath(rimLine(d, 1.5, 0.005), 0.035, 0.7), lightPath(rimLine(d, 0.0, -0.35), 0.06, 0.2));
  const ring = (r: number, to: number) => Array.from({ length: 49 }, (_, i) => new Vector3(r * Math.cos((i / 24 - 1) * to), 0.005, -r * Math.sin((i / 24 - 1) * to)));
  kit.add('steel', lightPath(ring(d.deck.inner + 0.25, BODY), 0.06), lightPath(ring(a + d.s.floor * 0.75, 0.62), 0.04));
  for (const z of [-1, 1]) {
    kit.add('glow', lightPath([new Vector3(d.deck.inner + 0.9, 0.005, z * a * 0.24), new Vector3(d.deck.visitor - 8.5, 0.005, z * a * 0.24)], 0.03, z));
    for (let x = d.deck.inner + 1.4; x < d.deck.visitor - 8; x += 3.2) kit.add('hull', plate(polygon([[-1.4, -a * 0.1], [1.15, -a * 0.1], [1.4, -a * 0.08], [1.4, a * 0.1], [-1.15, a * 0.1], [-1.4, a * 0.08]]), 0, 0.05, 0.02).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(x + 1.5, 0, z * a * 0.115));
  }
  // Below: keels running out under the bow, lifters, and works round the root.
  const under = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    return d.hullY((r - d.deck.inner) / (d.deckRadius(Math.atan2(z, x)) - d.deck.inner));
  };
  for (const z of [-0.42, 0, 0.42]) {
    const reach = d.deck.bow * (z ? 0.72 : 0.9);
    const from = d.deck.inner + 1.5;
    const points: [number, number][] = [];
    for (let i = 0; i <= 12; i++) points.push([from + ((reach - from) * i) / 12, under(from + ((reach - from) * i) / 12, z * a) + 0.3]);
    for (let i = 12; i >= 0; i--) points.push([from + ((reach - from) * i) / 12, under(from + ((reach - from) * i) / 12, z * a) - 0.55 * (1 - i / 14)]);
    kit.add('steel', plate(polygon(points), -0.2, 0.2, 0.04).rotateY(Math.PI / 2).rotateY(Math.PI).scale(1, 1, 1).translate(0, 0, z * a));
  }
  for (const [x, z] of [[0.55, 0.62], [0.55, -0.62], [0.74, 0.3], [0.74, -0.3]]) {
    const y = under(d.deck.bow * x, z * a);
    const pod = new Kit().add('dark', new CylinderGeometry(a * 0.12, a * 0.1, 1.1, 32)).add('steel', new TorusGeometry(a * 0.1, 0.12, 8, 40).rotateX(Math.PI / 2).translate(0, -0.55, 0), new TorusGeometry(a * 0.055, 0.08, 8, 32).rotateX(Math.PI / 2).translate(0, -0.56, 0));
    pod.add('glow', new CylinderGeometry(a * 0.085, a * 0.085, 0.04, 32).translate(0, -0.53, 0));
    kit.put(pod, new Matrix4().makeTranslation(d.deck.bow * x, y - 0.3, z * a));
  }
  return kit.put(strakes(d, -BODY, BODY));
}

/** Bands along the flank of the hull, so its great depth reads as built up in courses. */
function strakes(d: Dims, from: number, to: number): Kit {
  const kit = new Kit();
  const steps = Math.ceil(Math.abs(to - from) / 0.05);
  const at = (u: number, angle: number, out = 0) => {
    const r = d.deck.inner + (d.deckRadius(angle) - d.deck.inner) * u + out;
    return new Vector3(r * Math.cos(angle), d.hullY(u) - out * 0.4, -r * Math.sin(angle));
  };
  const line = (u: number, out = 0) => Array.from({ length: steps + 1 }, (_, i) => at(u, from + ((to - from) * i) / steps, out));
  for (const u of [0.05, 0.13, 0.24, 0.4, 0.62]) kit.add('steel', lightPath(line(u, 0.04), 0.13));
  for (const u of [0.09, 0.31]) kit.add('glow', lightPath(line(u, 0.06), 0.06, u));
  // Ribs down the flank, and plates between them near the root.
  for (let i = 0; i <= steps; i += 3) {
    const angle = from + ((to - from) * i) / steps;
    kit.add('dark', lightPath([0.02, 0.06, 0.12, 0.2, 0.3, 0.42, 0.56, 0.74].map((u) => at(u, angle, 0.02)), 0.17));
  }
  kit.add('hull', lightPath(line(0.005, 0.1), 0.42));
  return kit;
}

/** An open flight from the inner edge of the deck down to the ground it stands on. */
function stair(d: Dims, solids: Solids): Group {
  const kit = new Kit();
  const wide = d.a * 0.4;
  const count = Math.round(d.deck.hull / 0.32);
  const [rise, run] = [d.deck.hull / count, 0.46];
  const start = d.deck.inner + 0.1;
  for (let i = 0; i < count; i++) {
    solids.box(run + 0.06, 0.5, wide, start - (i + 0.5) * run, -rise * i - 0.5, 0);
    if (i % 2 === 0) for (const z of [-1, 1]) solids.box(run * 2, 1.5, 0.1, start - (i + 1) * run, -rise * i - 0.7, (z * wide) / 2);
    kit.add('hull', box(run + 0.06, 0.12, wide, -(i + 0.5) * run, -rise * i - 0.12, 0));
    kit.add('glow', box(0.03, 0.04, wide * 0.9, -(i + 1) * run - 0.03, -rise * i - 0.09, 0));
  }
  const slope = Math.atan2(rise, run);
  const long = Math.hypot(rise, run) * count;
  for (const z of [-1, 1]) {
    const rail = (tall: number, thick: number, up: number, made: 'hull' | 'steel') => kit.add(made, box(long, tall, thick, -long / 2, 0, 0).rotateZ(slope).translate(0, up, (z * wide) / 2));
    rail(0.5, 0.2, -0.55, 'hull');
    rail(0.06, 0.06, 1.05, 'steel');
    for (let i = 0; i <= count; i += 4) kit.add('steel', rod(0.03, 1.1, -i * run, -rise * i, (z * wide) / 2, 6));
  }
  const group = kit.group();
  group.position.x = start;
  return group;
}

/** What holds the ring to the tower: a housing with two rollers. */
function gripper(d: Dims): Kit {
  const r = d.deck.inner;
  const kit = new Kit();
  kit.add('hull', plate(polygon([[-1.2, 0], [1.2, 0], [1, 0.42], [-1, 0.42]]), r + 0.35, r + 1.9, 0.05)).add('dark', box(1.2, 0.3, 1.5, r + 0.1, 0.02, 0));
  kit.add('steel', ...[-0.4, 0.4].map((z) => rod(0.26, 0.55, r - 0.45, -0.1, z, 18))).add('brass', box(0.7, 0.08, 1.1, r - 0.3, 0.4, 0));
  kit.add('glow', box(0.05, 0.05, 1.2, r + 1.93, 0.2, 0));
  return kit;
}

/** The body of the deck: a floor on top, and a thick root to walk into from below. `folded`: its arms are away. */
function body(d: Dims, folded: () => boolean): Solid {
  const { inner } = d.deck;
  const [lip, thick] = [-d.hullY(1), d.deck.hull + d.hullY(1)];
  const outer = (x: number, z: number) => {
    const angle = Math.atan2(z, x);
    return folded() && Math.abs(angle) > BODY ? 0 : d.deckRadius(angle);
  };
  return {
    top: (x, z, r) => {
      const far = Math.hypot(x, z);
      return far > inner - r && far < outer(x, z) + r ? 0 : -Infinity;
    },
    push: (x, z, r, feet, head) => {
      if (feet >= -STEP || head <= -d.deck.hull) return null;
      const far = Math.hypot(x, z);
      const rim = outer(x, z);
      if (!rim) return null;
      // How far out the hull still reaches down to the head.
      const reach = inner + (rim - inner) * (head >= -lip ? 1 : 1 - ((-lip - head) / thick) ** (1 / 2.4));
      const [out, back] = [reach + r - far, far - (inner - r)];
      if (out <= 0 || back <= 0) return null;
      const by = out < back ? out : -back;
      return [(x / far) * by, (z / far) * by];
    },
  };
}

export class Deck {
  readonly root = new Group();
  /** The small tower on the console; each instance is a stop. */
  readonly map: InstancedMesh;
  private arms: Group[] = [];
  private bridges: Group[] = [];
  private stair: Group;
  private marked = -1;
  private fixed = new Solids();
  private steps = new Solids();
  private ways = new Solids();
  private folded = false;
  private down = false;
  private across = false;

  constructor(private d: Dims) {
    const { a } = d;
    this.root.add(new Kit().add('walk', hull(d, -BODY, BODY, 0, 'top')).add('hull', hull(d, -BODY, BODY, 0, 'shell')).put(fittings(d)).group());
    this.root.add((this.stair = stair(d, this.steps)));
    this.fixed.list.push(body(d, () => this.folded));
    const rail = rimLine(d, 0.5, 0);
    for (let i = 0; i + 1 < rail.length; i++) {
      const [p, q] = [rail[i], rail[i + 1]];
      this.fixed.box(p.distanceTo(q) + 0.1, 1.12, 0.2, (p.x + q.x) / 2, 0, (p.z + q.z) / 2, Math.atan2(p.z - q.z, q.x - p.x));
    }
    const grip = gripper(d);
    const at = (eighths: number) => new Matrix4().makeRotationY(eighths * EIGHTH);
    for (const side of [1, -1]) {
      const [from, to] = side > 0 ? [BODY - 0.05, Math.PI] : [-Math.PI, -BODY + 0.05];
      const arm = new Kit().add('walk', hull(d, from, to, 0.12, 'top')).add('hull', hull(d, from, to, 0.12, 'shell'));
      arm.put(side > 0 ? strakes(d, BODY, Math.PI) : strakes(d, -Math.PI, -BODY));
      const works = machinery(3, 2.2, 140 + side, { cell: 1, out: 0.16, lights: 0 });
      for (let i = 0; i < 5; i++) arm.put(works, new Matrix4().makeRotationY(side * (1.75 + i * 0.3)).multiply(new Matrix4().makeRotationZ(Math.PI / 2).setPosition(d.deck.inner + 1.9, -0.14, 0)));
      const group = arm.group();
      this.arms.push(group);
      this.root.add(group);
    }
    this.root.add(new Kit().put(grip, at(1.5), at(-1.5)).group());

    // Gangways that reach across to an open floor.
    for (const face of [0, 1, -1]) {
      const wide = 2 * a * Math.tan(EIGHTH / 2) * 0.86;
      const [from, to] = [a + 0.26, d.deck.inner + 0.5];
      const deep = to - from;
      this.ways.box(deep, 0.5, wide, (from + to) / 2, -0.5, 0, 0, new Matrix4().makeRotationY(face * EIGHTH));
      const way = new Kit().add('hull', box(deep, 0.12, wide, (from + to) / 2, -0.14, 0)).add('steel', ...[-1, 1].map((s) => box(deep, 0.2, 0.16, (from + to) / 2, -0.16, s * wide / 2)));
      way.add('glow', box(0.05, 0.04, wide * 0.9, from + 0.2, -0.04, 0));
      for (let i = 0; i < 9; i++) way.add('dark', box(deep * 0.8, 0.03, 0.12, (from + to) / 2, -0.02, ((i + 0.5) / 9 - 0.5) * wide * 0.92));
      const group = way.group(false);
      const turn = new Group();
      turn.rotation.y = face * EIGHTH;
      turn.add(group);
      this.bridges.push(group);
      this.root.add(turn);
    }

    // The visitor looks towards -x, so their right hand is -z.
    const stand = d.deck.visitor;
    const console = new Kit();
    const desk = new Kit().add('dark', plate(polygon([[-0.62, -0.26], [0.62, -0.26], [0.5, 0.26], [-0.5, 0.26]]), 0, 0.07, 0.02)).add('steel', box(0.03, 0.03, 1.1, 0.07, 0.24, 0));
    desk.add('lamp', box(0.01, 0.2, 0.44, 0.075, -0.02, 0));
    for (let i = 0; i < 8; i++) desk.add(i ? 'hull' : 'brass', box(0.035, 0.07, 0.07, 0.07, -0.18, 0.42 - i * 0.12));
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) desk.add('steel', box(0.03, 0.03, 0.16, 0.07, 0.0 + i * 0.06, s * 0.38));
    desk.add('glow', box(0.02, 0.015, 1, 0.075, -0.235, 0));
    console.put(desk, new Matrix4().makeRotationZ(1.2).setPosition(0, 0.95, 0));
    console.add('hull', plate(polygon([[-0.2, 0], [0.2, 0], [0.32, 0.9], [-0.32, 0.9]]), -0.18, 0.12, 0.03)).add('dark', box(0.7, 0.08, 0.9)).add('glow', box(0.02, 0.6, 0.02, 0.14, 0.15, 0));

    // The map: the whole tower at about a metre and a half.
    const scale = 1.35 / d.top;
    const base = new Vector3(-0.7, 0.95, 1.6);
    console.put(new Kit().add('dark', rod(0.1, 0.9, 0, -0.95, 0, 20), rod(0.42, 0.05, 0, -0.07, 0, 48), rod(0.3, 0.06, 0, -0.95, 0, 32)).add('steel', new TorusGeometry(0.42, 0.018, 8, 64).rotateX(Math.PI / 2).translate(0, -0.03, 0)).add('glow', new TorusGeometry(0.34, 0.008, 6, 64).rotateX(Math.PI / 2).translate(0, -0.018, 0)), new Matrix4().setPosition(base));
    const post = console.group();
    post.position.set(stand - 2.1, 0, 0);
    this.root.add(post);
    // Round and a little off the middle: someone setting off straight ahead slides past it.
    this.fixed.disc(0.62, 1.1, stand - 2.1, 0, 0.12).disc(0.42, 2.3, stand - 2.8, 0, 1.6);
    this.map = new InstancedMesh(octagon(1, 1), new MeshBasicMaterial({ transparent: true, opacity: 0.85 }), d.s.floors + 2);
    this.map.position.copy(base);
    const m = new Matrix4();
    const wide = a * scale * 1.5;
    m.makeScale(wide * 1.7, d.coreHeight * scale, wide * 1.7);
    this.map.setMatrixAt(0, m);
    for (let stop = 1; stop <= d.s.floors + 1; stop++) {
      m.makeScale(wide, d.s.floor * scale, wide).setPosition(0, d.stopY(stop) * scale, 0);
      this.map.setMatrixAt(stop, m);
    }
    post.add(this.map);
    this.mark(0);

    // The hologram on the eight crystals.
    const size = d.s.person / 1.75;
    const plinth = new Kit().add('dark', new CylinderGeometry(1.2 * size, 1.3 * size, 0.1, 64).translate(0, 0.05, 0)).add('hull', new CylinderGeometry(1.05 * size, 1.1 * size, 0.08, 64).translate(0, 0.13, 0));
    plinth.add('steel', new TorusGeometry(1.16 * size, 0.025, 8, 80).rotateX(Math.PI / 2).translate(0, 0.11, 0)).add('glow', new TorusGeometry(0.98 * size, 0.012, 6, 80).rotateX(Math.PI / 2).translate(0, 0.175, 0));
    for (let i = 0; i < 8; i++) {
      plinth.add('lamp', flat(new OctahedronGeometry(1)).scale(0.3 * size, 0.06 * size, 0.07 * size).translate(0.6 * size, 0.24, 0).rotateY(i * EIGHTH));
      plinth.add('brass', box(0.12, 0.06, 0.2, 1.12 * size, 0.1, 0).rotateY((i + 0.5) * EIGHTH));
    }
    plinth.add('glow', person(d.s.person, true).translate(0, 0.32, 0));
    const hologram = plinth.group();
    hologram.position.set(stand - 5.6 - d.s.person * 0.4, 0, -1.6 - d.s.person * 0.75);
    hologram.rotation.y = -0.45;
    this.fixed.disc(1.25 * size, 0.17, hologram.position.x, 0, hologram.position.z).disc(0.4 * size, d.s.person + 0.3, hologram.position.x, 0, hologram.position.z);
    this.root.add(hologram);
  }

  /** What there is to stand on and bump into, where the deck is now. */
  get space(): Space {
    const solids = [...this.fixed.list, ...(this.down ? this.steps.list : []), ...(this.across ? this.ways.list : [])];
    return { solids, turn: this.root.rotation.y, x: this.root.position.x, y: this.root.position.y };
  }

  /** Moves the deck to a height and round the tower to an angle, sliding out over the core and folding its arms as it must. */
  place(y: number, angle: number) {
    this.root.rotation.y = angle;
    this.root.position.set(this.d.deckSlide(y), y, 0);
    const fold = this.d.armsFolded(y) * (Math.PI - BODY + 0.05);
    this.folded = fold > 0.02;
    this.arms[0].rotation.y = -fold;
    this.arms[1].rotation.y = fold;
    // The stair runs out as the deck comes down to the ground.
    const out = 1 - MathUtils.smoothstep(y - this.d.deck.hull, 0, 7);
    this.down = out > 0.995;
    this.stair.visible = out > 0;
    this.stair.scale.set(Math.max(out, 0.001), Math.max(out, 0.001), 1);
  }

  /** Reaches the gangways out to the floor: 0 is away, 1 across. */
  reach(out: number) {
    this.across = out > 0.9;
    for (const way of this.bridges) {
      way.position.set((1 - out) * (this.d.deck.inner - this.d.a + 0.2), -0.25 * Math.min(1, (1 - out) * 6), 0);
      way.visible = out > 0;
    }
  }

  /** Lights a stop on the map. */
  mark(current: number) {
    if (current === this.marked) return;
    this.marked = current;
    const color = new Color();
    for (let stop = 0; stop < this.map.count; stop++) this.map.setColorAt(stop, stop === current ? color.setRGB(1.6, 0.8, 0.3) : color.setHex(0x59617a));
    this.map.instanceColor!.needsUpdate = true;
  }
}
