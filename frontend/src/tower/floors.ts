import { Box3, BoxGeometry, type BufferGeometry, type Camera, Color, Frustum, Group, IcosahedronGeometry, MathUtils, Matrix4, Mesh, type Object3D, TorusGeometry, Vector3 } from 'three';
import { type Solid, Solids, type Space } from './body';
import { block, bolt, type FloorMesh, Kit, machinery, metal, shadowOnly } from './detail';
import { box, clamp01, ease, EIGHTH, flat, join, octagon, rod, seeded, SILL, type Dims } from './dims';
import { Doors, OPEN_TIME, T } from './doors';
import { lab, windows } from './lab';
import { person } from './person';

export const KINDS = ['舞台', 'ギャラリー', 'シアター', '実験室'] as const;

const around = (count: number, offset = 0) => Array.from({ length: count }, (_, i) => new Matrix4().makeRotationY(((i + offset) * Math.PI * 2) / count));

/** Floor and ceiling edges, and the band of armour up to the next floor: one unbroken tower. */
function ledges(d: Dims): Kit {
  const { a, corner, s } = d;
  const top = s.floor - SILL;
  const side = 2 * a * Math.tan(EIGHTH / 2);
  const kit = new Kit();
  kit.add('dark', octagon(a * 0.99, SILL * 0.7, 0.05), octagon(a * 0.99, SILL * 0.7, top + 0.15), octagon(a - 0.25, s.gap + 0.1, s.floor - 0.05));
  kit.add('hull', octagon(a + 0.22, SILL * 0.42, SILL * 0.5 - 0.02), octagon(a + 0.22, SILL * 0.42, top + 0.08));
  const piece = new Kit();
  for (const v of [0.02, top + SILL * 0.72]) piece.add('steel', box(0.4, 0.1, side * 0.99, a - 0.05, v, 0));
  piece.add('glow', box(0.04, 0.05, side * 0.86, a + 0.23, SILL * 0.68, 0));
  for (let i = 0; i < 7; i++) piece.add('dark', bolt((i / 6 - 0.5) * side * 0.94, top + 0.24, a + 0.22, 0.07, 0.05));
  // The band: three long plates, a groove of light between two rails.
  const mid = s.floor + s.gap / 2;
  const tall = s.gap * 0.36;
  for (const k of [-1, 0, 1]) {
    for (const v of [mid + s.gap * 0.27, mid - s.gap * 0.27]) piece.add('hull', block(side * (k ? 0.29 : 0.35), tall, 0.36, k * side * 0.335, v, a - 0.25));
    piece.add('dark', block(side * 0.12, tall * 0.5, 0.05, k * side * 0.335, mid + s.gap * 0.27, a + 0.11));
  }
  piece.add('glow', box(0.05, 0.07, side * 0.94, a - 0.17, mid - 0.035, 0));
  kit.put(piece, ...around(8));
  kit.put(new Kit().add('hull', box(0.5, s.gap * 0.96, 0.8, corner - 0.3, s.floor + s.gap * 0.02, 0)).add('steel', box(0.56, 0.12, 0.86, corner - 0.3, mid - 0.06, 0)), ...around(8, 0.5));
  return kit;
}

/** The ceiling over the stage. It stays clear of the way the doors go: only drawn while a floor is open. */
function room(d: Dims): Kit {
  const { a } = d;
  const top = d.s.floor - SILL;
  const kit = new Kit();
  const beam = new Kit().add('hull', box(a * 0.4, 0.5, 0.42, a * 0.37, top - 0.5, 0)).add('steel', box(a * 0.4, 0.08, 0.6, a * 0.37, top - 0.56, 0));
  for (let i = 0; i < 4; i++) beam.add('dark', box(0.12, 0.34, 0.5, a * (0.22 + i * 0.1), top - 0.44, 0));
  for (const i of [-1.5, -0.5, 0.5, 1.5]) kit.put(beam, new Matrix4().makeRotationY(i * EIGHTH));
  const bay = new Kit().put(machinery(a * 0.2, a * 0.24, 71, { cell: 1.7, out: 0.4, lights: 0 }), new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(a * 0.4, top, 0));
  bay.add('lamp', box(a * 0.04, 0.08, a * 0.36, a * 0.56, top - 0.1, 0));
  for (const i of [-1, 0, 1]) kit.put(bay, new Matrix4().makeRotationY(i * EIGHTH));
  const half = (r: number, t: number, y: number) => new TorusGeometry(r, t, 8, 48, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(0, y, 0);
  kit.add('steel', half(a * 0.3, 0.16, top - 0.62), half(a * 0.52, 0.09, top - 0.62));
  kit.add('glow', half(a * 0.62, 0.035, SILL + 0.03));
  return kit;
}

// What stands on the stage is still a stand-in for the work itself. It keeps between the doors
// stacked at either side.

function front(d: Dims, kind: number, solids: Solids): Kit {
  const { a } = d;
  const h = d.s.floor - SILL * 2;
  const kit = new Kit().add('hull', person(1.75).translate(a * 0.86, 0, a * 0.2));
  solids.disc(0.28, 1.75, a * 0.86, 0, a * 0.2);
  const framed = (wide: number, tall: number, x: number, y: number, z: number, turn: number) => {
    const f = new Kit();
    f.add('dark', box(0.22, tall + 0.3, wide + 0.3, 0, -0.15, 0)).add('lamp', box(0.05, tall, wide, 0.12, 0, 0));
    for (const s of [-1, 1]) f.add('steel', box(0.34, tall + 0.5, 0.12, 0, -0.25, s * (wide / 2 + 0.2)), box(0.34, 0.12, wide * 0.3, 0, s > 0 ? tall + 0.15 : -0.27, 0));
    kit.put(f, new Matrix4().makeRotationY(turn).setPosition(x, y, z));
    solids.box(0.34, tall + 0.5, wide + 0.5, x, y - 0.25, z, turn);
  };
  if (kind === 0) {
    solids.disc(a * 0.36, h * 0.03, a * 0.5).disc(a * 0.3, h * 0.065, a * 0.5);
    kit.add('dark', rod(a * 0.36, h * 0.03, a * 0.5, 0, 0, 64)).add('hull', rod(a * 0.3, h * 0.035, a * 0.5, h * 0.03, 0, 64));
    kit.add('glow', new TorusGeometry(a * 0.33, 0.05, 6, 80).rotateX(Math.PI / 2).translate(a * 0.5, h * 0.035, 0));
    kit.add('hull', flat(new IcosahedronGeometry(h * 0.25, 1)).translate(a * 0.5, h * 0.5, 0));
    kit.add('brass', new TorusGeometry(h * 0.37, h * 0.01, 8, 80).rotateX(1.25).translate(a * 0.5, h * 0.5, 0), new TorusGeometry(h * 0.33, h * 0.007, 8, 80).rotateX(1.9).rotateY(0.6).translate(a * 0.5, h * 0.5, 0));
    for (const s of [1, -1]) framed(a * 0.25, h * 0.56, a * 0.26, h * 0.14, s * a * 0.49, -s * 0.5);
  } else if (kind === 1) {
    [[-0.51, 0.42, 0.2], [-0.27, 0.62, 0.17], [0, 0.46, 0.26], [0.27, 0.66, 0.17], [0.51, 0.46, 0.2]].forEach(([z, tall, wide], i) => {
      const x = a * (0.26 + 0.3 * Math.abs(z) + (i % 2) * 0.12);
      framed(a * wide, h * tall, x, h * (0.5 - tall / 2) + h * 0.03, a * z, -z * 0.7);
      solids.box(0.9, h * 0.07 + 0.06, a * 0.14, x + 1.4, 0, a * z, -z * 0.7);
      kit.add('dark', box(0.8, h * 0.07, a * 0.13, x + 1.4, 0, a * z, -z * 0.7)).add('steel', box(0.9, 0.06, a * 0.14, x + 1.4, h * 0.07, a * z, -z * 0.7));
    });
  } else if (kind === 2) {
    for (let i = 0; i < 9; i++) {
      const angle = ((i - 4) / 4) * 0.39;
      const [x, z] = [a * 1.72 - Math.cos(angle) * a * 1.42, Math.sin(angle) * a * 1.42];
      framed(a * 0.13, h * 0.64, x, h * 0.16, z, angle);
    }
    for (const row of [0, 1, 2]) for (const s of [-1, 1]) {
      const [x, z, turn] = [a * (0.5 + row * 0.13), s * a * 0.32, s * 0.16];
      solids.box(a * 0.07, 0.45 + row * 0.35, a * 0.42, x, 0, z, turn).box(0.12, 1.05 + row * 0.35, a * 0.42, a * (0.535 + row * 0.13), 0, z, turn);
      kit.add('dark', box(a * 0.07, 0.45 + row * 0.35, a * 0.42, a * (0.5 + row * 0.13), 0, s * a * 0.32, s * 0.16)).add('steel', box(0.12, 0.6, a * 0.42, a * (0.535 + row * 0.13), 0.45 + row * 0.35, s * a * 0.32, s * 0.16));
    }
  } else {
    const rand = seeded(11);
    [[0.44, -0.5], [0.44, 0.5], [0.68, -0.24], [0.68, 0.28], [0.38, 0]].forEach(([x, z], i) => {
      const size = h * (0.08 + rand() * 0.05);
      const thing: BufferGeometry = [flat(new IcosahedronGeometry(size, 0)), new BoxGeometry(size * 1.3, size * 1.3, size * 1.3).rotateY(0.6), new TorusGeometry(size, size * 0.3, 12, 40).rotateY(1.2)][i % 3];
      solids.box(2.2, 0.98, a * 0.24, a * x, 0, a * z);
      kit.add('dark', box(2, 0.9, a * 0.22, a * x, 0, a * z)).add('steel', box(2.2, 0.08, a * 0.24, a * x, 0.9, a * z));
      kit.add('glow', box(0.04, 0.05, a * 0.18, a * x + 1.02, 0.6, a * z));
      kit.add(i % 2 ? 'brass' : 'hull', thing.translate(a * x, h * 0.33, a * z));
      kit.add('steel', rod(0.07, h * 0.4, a * x, h * 0.56, a * z, 8), new TorusGeometry(size * 1.5, 0.05, 6, 40).rotateX(Math.PI / 2).translate(a * x, h * 0.33, a * z));
    });
  }
  return kit;
}

/** When the glass opens, in seconds: its seam lights, cracks apart and waits, then both halves fly. */
export const GLASS = { light: [0, 0.4], crack: [0.35, 0.6], part: [0.95, 2.25] } as const;
export const GLASS_TIME = GLASS.part[1];
const span = (t: number, [from, to]: readonly [number, number]) => clamp01((t - from) / (to - from));

/** How far apart the halves are: 0 shut, 1 stowed. */
function parted(at: number) {
  const crack = 1 - (1 - span(at, GLASS.crack)) ** 3;
  return 0.03 * crack + 0.97 * ease(span(at, GLASS.part) ** 0.8);
}

/** Which way a floor is open: to the stage, or to the lab behind it. */
export type Side = 'front' | 'back';

export class Floors {
  readonly root = new Group();
  readonly list: Floor[] = [];
  readonly doors: Doors;
  private bands: FloorMesh[];
  private posts: FloorMesh[];
  private behind: FloorMesh[];
  private courses: { meshes: FloorMesh[]; travel: number }[];
  private shown: number[] = [];
  /** Boxes round the floors in view whose glass is not all open, and whether the eye is inside the tower with them. */
  glazed: Box3[] = [];
  within = false;
  /** Plain slabs in place of the front doors, for when only their backs could be seen. */
  private slabs: Group;

  /** What stands on each kind of stage, in the lab, and beside a stage: the doors stacked at its flanks. */
  private stages: Solids[] = KINDS.map(() => new Solids());
  private labs = new Solids();
  private flanks = new Solids();
  private wall: { of: string; solids: readonly Solid[] } = { of: '', solids: [] };

  constructor(private d: Dims) {
    const shared = { room: room(d).group(false), fronts: KINDS.map((_, kind) => front(d, kind, this.stages[kind]).group()) };
    for (let i = 0; i < d.s.floors; i++) this.list.push(new Floor(d, i, shared));
    this.doors = new Doors(d, d.s.floors);
    const { posts, courses } = windows(d);
    const place = (kit: Kit, up: number, side?: Side) => {
      const meshes = kit.stacked(d.s.floors);
      for (const mesh of meshes) {
        for (let i = 0; i < d.s.floors; i++) mesh.put(i, new Matrix4().makeTranslation(0, d.floorY(i) + up, 0));
        mesh.userData.side = side;
      }
      return meshes;
    };
    this.bands = place(ledges(d), 0);
    this.posts = place(posts, SILL, 'back');
    this.behind = place(lab(d, this.labs), SILL, 'back');
    this.courses = courses.map(({ kit, travel }) => ({ travel, meshes: place(kit, SILL, 'back') }));
    const deep = d.a * 0.26;
    for (const side of [-1, 1]) this.flanks.box(d.a * Math.tan(EIGHTH / 2) + 1.2, d.s.floor - SILL * 2, deep, d.a * 0.24, 0, side * (d.a - deep / 2 + 0.2));
    const tall = d.top - d.floorY(0);
    this.slabs = new Kit().add('dark', ...[0, 1, -1].map((i) => box(0.3, tall, 2 * d.a * Math.tan(EIGHTH / 2), d.a - 0.6, d.floorY(0), 0).rotateY(i * EIGHTH))).group(false);

    // What the bands between the floors cast.
    const { a, s } = d;
    const shade = shadowOnly(new Mesh(join(this.list.flatMap(({ y }) => [
      octagon(a + 0.2, SILL * 0.9, y),
      octagon(a + 0.2, SILL * 0.6, y + s.floor - SILL + 0.08),
      octagon(a + 0.05, s.gap + SILL * 0.4, y + s.floor - SILL * 0.4),
    ]))));
    this.root.add(this.slabs, this.doors.root, shade, ...this.bands, ...this.posts, ...this.behind, ...this.courses.flatMap((one) => one.meshes), ...this.list.map((floor) => floor.root));
  }

  /** What is seen through the glass. */
  get behindGlass(): Object3D[] {
    return [this.slabs, ...this.bands, ...this.behind, ...this.list.map((floor) => floor.root)];
  }

  update(dt: number) {
    for (const floor of this.list) floor.update(dt);
    this.doors.update(this.list);
    this.list.forEach((floor, i) => {
      if (this.shown[i] === floor.glass) return;
      this.shown[i] = floor.glass;
      this.part(floor, i);
    });
  }

  /** The floor that can be walked into, if one is open far enough. */
  get entered(): Floor | null {
    return this.list.find((floor) => floor.clear) ?? null;
  }

  /** What there is to bump into: the whole tower as one block, but for the inside of the open floor. */
  spaces(): Space[] {
    const { d } = this;
    const floor = this.entered;
    const key = floor ? String(floor.index) : 'shut';
    if (this.wall.of !== key) {
      const [low, high] = [d.coreHeight - (d.floorY(0) - d.coreHeight) * 0.12, d.top + SILL];
      const wall = new Solids();
      if (floor) {
        const [from, to] = [floor.y + SILL + 0.03, floor.y + d.s.floor - SILL];
        wall.octagon(d.a + 0.2, from - low, low).octagon(d.a + 0.2, high - to, to);
      } else wall.octagon(d.a + 0.2, high - low, low);
      this.wall = { of: key, solids: wall.list };
    }
    const spaces: Space[] = [{ solids: this.wall.solids, turn: 0, x: 0, y: 0 }];
    if (!floor) return spaces;
    const y = floor.y + SILL + 0.03;
    spaces.push({ solids: this.labs.list, turn: 0, x: 0, y });
    if (floor.at > 0) spaces.push({ solids: this.flanks.list, turn: 0, x: 0, y });
    if (floor.at >= T.rise[1] - 0.3) spaces.push({ solids: this.stages[floor.index % KINDS.length].list, turn: 0, x: 0, y });
    return spaces;
  }

  /** Leaves out what this eye cannot see: floors off the screen, and the far side of the tower. */
  cull(camera: Camera) {
    camera.updateMatrixWorld();
    const view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const { a, corner, pitch } = this.d;
    const r = corner + 1.5;
    const near = this.list.filter(({ y }) => view.intersectsBox(new Box3(new Vector3(-r, y - 1, -r), new Vector3(r, y + pitch + 1, r)))).map((floor) => floor.index);

    const eye = camera.position;
    const past = (i: number, by: number) => eye.x * Math.cos(i * EIGHTH) - eye.z * Math.sin(i * EIGHTH) > by;
    const inside = !past(0, a) && Math.hypot(eye.x, eye.z) < a * 1.1;
    const seen = inside || [3, 4, 5].some((i) => past(i, a));
    const back = eye.x < 0 && ![0, 1, -1].some((i) => past(i, a * 0.6));
    this.slabs.visible = back;
    this.doors.show(back ? [] : near, near);
    // What is behind the glass is drawn a second time for it, so it matters most to leave it out.
    const glass = seen ? near : [];
    this.glazed = glass.filter((i) => this.list[i].glass < GLASS_TIME).map((i) => new Box3(new Vector3(-corner, this.list[i].y, -corner), new Vector3(corner, this.list[i].y + this.d.s.floor, corner)));
    this.within = inside;
    // From the front the lab shows only past the energy of a floor that is open.
    const labs = seen ? near : near.filter((i) => this.list[i].root.visible);
    // Behind glass that is shut there is only the picture on it (see glass.ts): the lab itself is not to be seen.
    const bare = inside || labs.some((i) => !seen || this.list[i].glass > 0);
    for (const mesh of this.behind) bare ? mesh.layers.enable(0) : mesh.layers.disable(0);
    const show = (meshes: FloorMesh[], floors: number[]) => meshes.forEach((mesh) => mesh.show(floors));
    show([...this.bands, ...this.posts], near);
    show(this.behind, labs);
    for (const { meshes } of this.courses) show(meshes, glass);
  }

  private part({ y, glass }: Floor, i: number) {
    const by = parted(glass);
    const light = new Color().setScalar(0.5 + 1.6 * ease(span(glass, GLASS.light)) * (1 - 0.7 * ease(span(glass, GLASS.part))));
    for (const { meshes, travel } of this.courses) {
      for (const mesh of meshes) {
        mesh.put(i, new Matrix4().makeTranslation(0, y + SILL + travel * by, 0));
        if (mesh.material === metal.glow) mesh.tint(i, light);
      }
    }
  }
}

interface Shared {
  room: Group;
  fronts: Group[];
}

export class Floor {
  readonly root = new Group();
  readonly y: number;
  open: Side | null = null;
  /** Seconds into the opening of the front doors, and of the glass behind. */
  at = 0;
  glass = 0;
  /** Seconds since the front last began to open, running on after it has finished. */
  since = 0;
  private stage: Group;

  constructor(d: Dims, readonly index: number, shared: Shared) {
    this.y = this.root.position.y = d.floorY(index);
    this.root.userData.stop = index + 1;
    this.root.visible = false;
    this.stage = shared.fronts[index % KINDS.length].clone();
    this.stage.position.y = SILL + 0.03;
    this.root.add(shared.room.clone(), this.stage);
  }

  get closed() {
    return this.at === 0 && this.glass === 0;
  }

  /** How far the way in is clear, on whichever side is open. */
  get way() {
    return Math.max(span(this.at, [T.slide[0], T.slide[0] + 1]), span(this.glass, [GLASS.part[0], GLASS.part[0] + 1]));
  }

  /** Whether there is a way in: nothing left moving across it. */
  get clear() {
    return (this.open === 'front' && this.at >= T.slide[1] - 0.25) || (this.open === 'back' && this.glass >= GLASS_TIME - 0.35);
  }

  /** Skips the movement: straight to fully open or shut. */
  snap(open: Side | null) {
    this.open = open;
    this.at = open === 'front' ? OPEN_TIME : 0;
    this.glass = open === 'back' ? GLASS_TIME : 0;
    this.since = open === 'front' ? 100 : 0;
  }

  update(dt: number) {
    if (this.open === 'front' && this.at === 0) this.since = 0;
    this.at = MathUtils.clamp(this.at + (this.open === 'front' ? dt : -dt * 3), 0, OPEN_TIME);
    this.glass = MathUtils.clamp(this.glass + (this.open === 'back' ? dt : -dt * 2), 0, GLASS_TIME);
    this.since += dt;
    this.root.visible = this.at > T.shift[0];
    // What is on the stage comes up through the floor as the doors clear it.
    this.stage.visible = this.at > T.rise[0];
    this.stage.scale.y = Math.max(0.001, ease(clamp01((this.at - T.rise[0]) / (T.rise[1] - T.rise[0]))));
  }
}
