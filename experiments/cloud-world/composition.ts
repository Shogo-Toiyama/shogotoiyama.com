// The cloud world, composed as separate cloud masses at several depths that overlap,
// end, and let the next layer show through their gaps. The masses themselves are data
// (layout.json, edited in the layout editor); this file turns them into the spheres every
// renderer draws, so each one shows exactly the same composition.
//
// Each mass is made of rounded heads packed under an outline that has a high part and
// steps down toward its ends, larger heads lower down. Every visible head carries smaller
// heads on its upper, camera-facing side, and those carry smaller ones again, as on a
// cauliflower. The columns reach far down, so no mass shows an underside. There is no
// floor: below and between the masses is open air.
//
// Coordinates: the flight starts at the origin looking along +z, pitched slightly up.
// 1 unit is about 10 m.

export const VIEW_FORWARD: [number, number, number] = normalize([0, 0.1, 1]);
export const VIEW_TAN_HALF = 0.6;

export const DEEP = -420;

export interface Mass {
  x: number;
  z: number;
  /** Height of the highest part. */
  top: number;
  width: number;
  depth: number;
  /** Where along the width the high part sits, -1 (left end) to 1 (right end). */
  peak: number;
  /** Seed for this mass's heads, so editing one mass leaves the others as they were. */
  seed: number;
}

export interface Planet {
  /** Direction of the planet from the start of the flight. */
  direction: [number, number, number];
  /** Distance of its centre from the start, before it begins to come closer. */
  startDistance: number;
  radius: number;
  /** Flight progress (0 to 1) at which the planet starts to come toward the camera. */
  approachStart: number;
}

export interface Layout {
  masses: Mass[];
  /** Points the camera path passes through, from the start of the flight to the landing. */
  route: [number, number, number][];
  planet: Planet;
}

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Vec4 = [number, number, number, number];

interface Built {
  bounds: Vec4[];
  massRanges: [number, number][];
  groupBounds: Vec4[];
  groupRanges: [number, number][];
  spheres: Vec4[];
}

function build(masses: Mass[], detail: boolean): Built {
  let rand = random(1);
  const out: Built = { bounds: [], massRanges: [], groupBounds: [], groupRanges: [], spheres: [] };

  // Smaller heads on the upper, camera-facing side of a head: cauliflower.
  const children = (c: Vec4, count: number, into: Vec4[], depth: number) => {
    for (let k = 0; k < count; k++) {
      const toCamera = [-c[0], -c[1], -c[2]];
      const tl = Math.hypot(...toCamera) || 1;
      let dx = (rand() - 0.5) * 1.6 + (toCamera[0] / tl) * 0.5;
      let dy = 0.9 + rand() * 0.6;
      let dz = (rand() - 0.5) * 1.6 + (toCamera[2] / tl) * 0.5;
      const dl = Math.hypot(dx, dy, dz);
      dx /= dl;
      dy /= dl;
      dz /= dl;
      const r = c[3] * (0.5 + 0.15 * rand());
      const child: Vec4 = [c[0] + dx * c[3] * 0.62, c[1] + dy * c[3] * 0.62, c[2] + dz * c[3] * 0.62, r];
      into.push(child);
      if (depth > 1) children(child, 4, into, depth - 1);
    }
  };

  for (const mass of masses) {
    rand = random(mass.seed);
    const head = mass.width * 0.07;
    const span = 1 + Math.abs(mass.peak);
    const envelope = (u: number) => mass.top - (mass.top - DEEP) * 0.55 * Math.pow(Math.abs(u - mass.peak) / span, 1.7);
    const groupStart = out.groupBounds.length;
    let y = mass.top;
    let level = 0;
    while (y > DEEP + 60) {
      const r = head * Math.min(1 + (mass.top - y) / (head * 2.2), 2.5);
      const sink = (mass.top - y) / (mass.top - DEEP);
      const step = (r * 1.15 * 2) / mass.width;
      const offset = (level % 2) * step * 0.5;
      for (let u = -1 - offset; u <= 1 + step; u += step) {
        if (envelope(u) - r * 0.55 < y) continue;
        // Two rows: the front edge, which leads and spreads as it descends, and one behind.
        for (const row of [-1, 0.1]) {
          const lead = row < 0 ? 0.5 + 0.5 * sink : 0;
          const lobe: Vec4 = [
            mass.x + (u * mass.width) / 2 + (rand() - 0.5) * r * 0.5,
            y + (rand() - 0.5) * r * 0.4,
            mass.z + row * (mass.depth / 2) * (row < 0 ? lead : 1) + (rand() - 0.5) * r * 0.5,
            r * (0.8 + 0.4 * rand()),
          ];
          const group: Vec4[] = [lobe];
          // Only heads that can be seen get smaller heads: the front row and the top levels.
          const exposed = row < 0 || envelope(u) - y < r * 2.5;
          if (exposed && detail) children(lobe, 6, group, 2);
          let reach = 0;
          for (const g of group) reach = Math.max(reach, Math.hypot(g[0] - lobe[0], g[1] - lobe[1], g[2] - lobe[2]) + g[3] * 1.5);
          out.groupBounds.push([lobe[0], lobe[1], lobe[2], reach]);
          out.groupRanges.push([out.spheres.length, group.length]);
          out.spheres.push(...group);
        }
      }
      y -= r * 0.95;
      level++;
    }
    let reach = 0;
    const cy = (mass.top + DEEP) / 2;
    for (const g of out.groupBounds.slice(groupStart)) reach = Math.max(reach, Math.hypot(g[0] - mass.x, g[1] - cy, g[2] - mass.z) + g[3]);
    out.bounds.push([mass.x, cy, mass.z, reach]);
    out.massRanges.push([groupStart, out.groupBounds.length - groupStart]);
  }
  return out;
}

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : n.toFixed(2));
const DATA_WIDTH = 1024;
/** Size of a grid cell seen from above. */
const CELL_SIZE = 125;
/** A cell lists every head group within this distance, so unlisted ones are at least this far. */
const CELL_MARGIN = 200;

/**
 * The composition as one float RGBA texture, DATA_WIDTH texels wide, for the shader:
 *
 * - texel 0: grid origin x and z, cell size, height of the top of all clouds;
 *   texel 1: cells across x, cells along z, the cell margin.
 * - one texel per grid cell: where its list starts and how many groups it holds.
 * - the lists: the texel index of each group near the cell, grouped by mass.
 * - per group (a head and its smaller heads), two texels: its bounding sphere; and where
 *   its spheres start, how many there are, and which mass it belongs to.
 * - every sphere.
 *
 * The grid is what keeps this fast: a point only looks at the groups listed for the cell it
 * is in, instead of every group of the layout.
 *
 * Without detail, each head is left without its smaller heads: the same masses with far
 * fewer spheres, for the layout editor.
 */
export function compositionData(masses: Mass[], detail = true) {
  const { massRanges, groupBounds, groupRanges, spheres } = build(masses, detail);
  const groupMass = new Float32Array(groupBounds.length);
  massRanges.forEach(([start, count], mass) => groupMass.fill(mass, start, start + count));

  // The grid covers every group's reach seen from above, with the margin around it.
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let top = DEEP;
  for (const [x, y, z, reach] of groupBounds) {
    x0 = Math.min(x0, x - reach);
    x1 = Math.max(x1, x + reach);
    z0 = Math.min(z0, z - reach);
    z1 = Math.max(z1, z + reach);
    top = Math.max(top, y + reach);
  }
  if (groupBounds.length === 0) [x0, x1, z0, z1] = [0, CELL_SIZE, 0, CELL_SIZE];
  x0 -= CELL_MARGIN;
  z0 -= CELL_MARGIN;
  const across = Math.max(1, Math.ceil((x1 + CELL_MARGIN - x0) / CELL_SIZE));
  const along = Math.max(1, Math.ceil((z1 + CELL_MARGIN - z0) / CELL_SIZE));

  const cellOffset = 2;
  const groupOffset = cellOffset + across * along;
  const lists: number[][] = Array.from({ length: across * along }, () => []);
  groupBounds.forEach(([x, , z, reach], group) => {
    const extent = reach + CELL_MARGIN;
    const cx0 = Math.max(0, Math.floor((x - extent - x0) / CELL_SIZE));
    const cx1 = Math.min(across - 1, Math.floor((x + extent - x0) / CELL_SIZE));
    const cz0 = Math.max(0, Math.floor((z - extent - z0) / CELL_SIZE));
    const cz1 = Math.min(along - 1, Math.floor((z + extent - z0) / CELL_SIZE));
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) lists[cz * across + cx].push(groupOffset + group * 2);
    }
  });
  const listOffset = groupOffset + groupBounds.length * 2;
  const listTexels = lists.reduce((sum, list) => sum + list.length, 0);
  const sphereOffset = listOffset + listTexels;

  const texels = sphereOffset + spheres.length;
  const height = Math.ceil(texels / DATA_WIDTH);
  const data = new Float32Array(DATA_WIDTH * height * 4);
  const put = (index: number, v: ArrayLike<number>) => data.set(v, index * 4);
  put(0, [x0, z0, CELL_SIZE, top]);
  put(1, [across, along, CELL_MARGIN, 0]);
  let listIndex = listOffset;
  let longest = 0;
  lists.forEach((list, cell) => {
    put(cellOffset + cell, [listIndex, list.length, 0, 0]);
    for (const group of list) put(listIndex++, [group, 0, 0, 0]);
    longest = Math.max(longest, list.length);
  });
  groupBounds.forEach((bound, i) => {
    put(groupOffset + i * 2, bound);
    put(groupOffset + i * 2 + 1, [sphereOffset + groupRanges[i][0], groupRanges[i][1], groupMass[i], 0]);
  });
  spheres.forEach((v, i) => put(sphereOffset + i, v));
  // The box every cloud lies in, for the coarse distance field.
  const boxMin: [number, number, number] = [x0, DEEP - 150, z0];
  const boxSize: [number, number, number] = [across * CELL_SIZE, top - boxMin[1], along * CELL_SIZE];
  return { data, width: DATA_WIDTH, height, sphereCount: spheres.length, longestList: longest, boxMin, boxSize };
}

/**
 * GLSL for the composition: defines float worldShape(vec3 p), negative inside cloud, from
 * the texture compositionData() makes, so the layout can change without compiling again.
 */
export function compositionGLSL() {
  return `
uniform highp sampler2D compositionData;
const float DEEP = ${f(DEEP)};

vec4 fetchData(int index) {
  return texelFetch(compositionData, ivec2(index % ${DATA_WIDTH}, index / ${DATA_WIDTH}), 0);
}

/** Height of the top of all clouds. */
float cloudTop() {
  return fetchData(0).w;
}

float smoothUnion(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

/**
 * Exact distance to the cloud masses, for points less than limit from a cloud; groups
 * farther than limit are skipped.
 */
float cloudShapeWithin(vec3 p, float limit) {
  vec4 grid = fetchData(0);
  vec4 size = fetchData(1);
  float above = p.y - grid.w;

  // Outside the grid no cloud is closer than the grid's edge.
  vec2 cellPosition = (p.xz - grid.xy) / grid.z;
  vec2 outside = max(max(-cellPosition, cellPosition - size.xy), 0.0) * grid.z;
  if (outside.x > 0.0 || outside.y > 0.0) return max(length(outside), above);

  // Groups not listed for this cell are at least the margin beyond the cell's edge.
  ivec2 cell = ivec2(min(floor(cellPosition), size.xy - 1.0));
  vec2 inCell = cellPosition - vec2(cell);
  float edge = min(min(inCell.x, 1.0 - inCell.x), min(inCell.y, 1.0 - inCell.y)) * grid.z;
  float clouds = max(size.z + edge, above);

  vec4 list = fetchData(2 + cell.y * int(size.x) + cell.x);
  int start = int(list.x);
  int count = int(list.y);
  float mass = 1e5;
  float currentMass = -1.0;
  for (int g = 0; g < count; g++) {
    int index = int(fetchData(start + g).x);
    vec4 range = fetchData(index + 1);
    // Masses stay distinct: one in front hides the next instead of melting into it.
    if (range.z != currentMass) {
      clouds = min(clouds, mass);
      mass = 1e5;
      currentMass = range.z;
    }
    vec4 bound = fetchData(index);
    if (length(p - bound.xyz) - bound.w > min(min(mass, clouds), limit)) continue;
    int first = int(range.x);
    int spheres = int(range.y);
    for (int i = 0; i < spheres; i++) {
      vec4 s = fetchData(first + i);
      // Each head blends in by an amount that matches its own size.
      mass = smoothUnion(mass, length(p - s.xyz) - s.w, s.w * 0.45);
    }
  }
  return min(clouds, mass);
}

// The coarse distance field: cloudShape baked into a 3D texture over the box the clouds lie
// in, each time the layout changes. Reading it is one texture fetch, so rays cross open
// air in long steps and only evaluate the heads exactly close to a surface.
uniform highp sampler3D coarseField;
uniform vec3 coarseMin;
uniform vec3 coarseSize;
/** How far the coarse field can be off: half a voxel's diagonal, and a little more. */
uniform float coarseError;

/** Distance from p to the box the clouds lie in, 0 inside it. */
float coarseBox(vec3 p) {
  vec3 halfSize = coarseSize * 0.5;
  return length(max(abs(p - coarseMin - halfSize) - halfSize, 0.0));
}

float coarseDistance(vec3 p) {
  return texture(coarseField, (p - coarseMin) / coarseSize).r;
}

/** Exact distance to the clouds; the coarse field tells which heads are too far to matter. */
float cloudShape(vec3 p) {
  float box = coarseBox(p);
  return cloudShapeWithin(p, box > 0.0 ? 1e5 : coarseDistance(p) + coarseError);
}

/** Which mass (its index in the layout) is closest to p, for telling masses apart. */
float cloudMassAt(vec3 p) {
  vec4 grid = fetchData(0);
  vec4 size = fetchData(1);
  vec2 cellPosition = (p.xz - grid.xy) / grid.z;
  if (any(lessThan(cellPosition, vec2(0.0))) || any(greaterThanEqual(cellPosition, size.xy))) return -1.0;
  ivec2 cell = ivec2(floor(cellPosition));
  vec4 list = fetchData(2 + cell.y * int(size.x) + cell.x);
  int start = int(list.x);
  int count = int(list.y);
  float best = 1e5;
  float bestMass = -1.0;
  for (int g = 0; g < count; g++) {
    int index = int(fetchData(start + g).x);
    vec4 range = fetchData(index + 1);
    int first = int(range.x);
    int spheres = int(range.y);
    for (int i = 0; i < spheres; i++) {
      vec4 s = fetchData(first + i);
      float d = length(p - s.xyz) - s.w;
      if (d < best) {
        best = d;
        bestMass = range.z;
      }
    }
  }
  return bestMass;
}

/** Exact distance to the cloud world, negative inside cloud. */
float worldShape(vec3 p) {
  return cloudShape(p);
}

/**
 * A distance no larger than the true one, for marching: one texture read in open air, and
 * exact within near of a cloud, where the ray may stop.
 */
float marchShape(vec3 p, float near) {
  float box = coarseBox(p);
  if (box > 0.0) return box;
  float coarse = coarseDistance(p);
  if (coarse - coarseError > near) return coarse - coarseError;
  return cloudShapeWithin(p, coarse + coarseError);
}
`;
}
