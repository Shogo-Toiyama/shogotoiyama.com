import { Vector3 } from 'three';
import { PATH_LENGTH, pointAtDistance } from './path';

export type Lobe = [x: number, y: number, z: number, radius: number];

const SEA_TOP = -4;
// Puffs never come closer than this to the flight path, so the camera stays in the clear.
const CLEARANCE = 5;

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

/**
 * A towering cumulus (入道雲): a broad, lumpy base on the sea of cloud, a column that
 * narrows in steps as it climbs, shoulders that bulge out at random heights, and a wide
 * cauliflower crown.
 */
function cumulus(lobes: Lobe[], rand: () => number, x: number, z: number, top: number, radius: number) {
  const leanX = (rand() - 0.5) * 0.3;
  const leanZ = (rand() - 0.5) * 0.3;
  const height = top - SEA_TOP;
  let y = SEA_TOP;
  while (y < top - radius * 0.5) {
    const rise = (y - SEA_TOP) / height;
    // Wide skirt at the base, then a column that narrows toward the crown.
    const ring = radius * (1.25 - 0.55 * Math.sqrt(rise)) * (0.85 + 0.3 * rand());
    const cx = x + leanX * (y - SEA_TOP);
    const cz = z + leanZ * (y - SEA_TOP);
    const count = 4 + Math.floor(rand() * 3);
    const turn = rand() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = turn + (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.9;
      const reach = ring * (0.45 + 0.45 * rand());
      const size = ring * (0.45 + 0.3 * rand());
      lobes.push([cx + Math.cos(angle) * reach, y + (rand() - 0.3) * ring * 0.4, cz + Math.sin(angle) * reach, size]);
    }
    // A shoulder now and then: a cluster that bulges out of the column.
    if (rand() < 0.45) {
      const angle = rand() * Math.PI * 2;
      const reach = ring * (0.9 + 0.4 * rand());
      const size = ring * (0.4 + 0.2 * rand());
      for (let i = 0; i < 3; i++) {
        lobes.push([
          cx + Math.cos(angle) * reach + (rand() - 0.5) * size,
          y + (rand() - 0.2) * size,
          cz + Math.sin(angle) * reach + (rand() - 0.5) * size,
          size * (0.7 + 0.3 * rand()),
        ]);
      }
    }
    y += ring * (0.4 + 0.2 * rand());
  }
  // Crown: wide cluster of rounded heads, smaller ones on top of bigger ones.
  const cx = x + leanX * height;
  const cz = z + leanZ * height;
  const crown = radius * 0.75;
  lobes.push([cx, top - crown * 0.7, cz, crown * 0.8]);
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2 + rand() * 0.6;
    const reach = crown * (0.55 + 0.4 * rand());
    lobes.push([cx + Math.cos(angle) * reach, top - crown * (0.75 + rand() * 0.5), cz + Math.sin(angle) * reach, crown * (0.4 + 0.25 * rand())]);
  }
  for (let i = 0; i < 3; i++) {
    const angle = rand() * Math.PI * 2;
    lobes.push([cx + Math.cos(angle) * crown * 0.3, top - crown * 0.25, cz + Math.sin(angle) * crown * 0.3, crown * (0.3 + 0.15 * rand())]);
  }
}

/** Distant clouds: masses behind the opening pair and towering cumulus along both sides of the route. */
export function createFarLobes(): Lobe[] {
  const rand = random(0x5eed1e);
  const clouds: Lobe[][] = [];
  const add = (x: number, z: number, top: number, radius: number) => {
    const cloud: Lobe[] = [];
    cumulus(cloud, rand, x, z, top, radius);
    clouds.push(cloud);
  };

  // The opening clouds continue into the distance behind the gap.
  add(-15, 34, 17, 8);
  add(17, 37, 12, 8);
  add(-30, 48, 26, 11);
  add(31, 52, 20, 10);

  // Along the route, alternating sides at irregular spacing; taller as the path climbs.
  const point = new Vector3();
  const ahead = new Vector3();
  for (let d = 45; d < PATH_LENGTH * 0.75; d += 16 + rand() * 14) {
    pointAtDistance(d, point);
    pointAtDistance(d + 1, ahead);
    const tx = ahead.x - point.x;
    const tz = ahead.z - point.z;
    const length = Math.hypot(tx, tz);
    for (const side of [-1, 1]) {
      if (rand() < 0.2) continue;
      const lateral = side * (26 + rand() * 30);
      const x = point.x + (tz / length) * lateral + (rand() - 0.5) * 8;
      const z = point.z - (tx / length) * lateral + (rand() - 0.5) * 8;
      const top = Math.max(14, point.y + 4 + rand() * 30);
      add(x, z, top, 9 + rand() * 7 + top * 0.1);
    }
  }

  // Keep the opening view open: the far end of the gap and most of the planet stay clear.
  // Directions are measured from the start camera as tangents (x / z, y / z).
  const inWindow = (x: number, y: number, z: number, r: number) => {
    if (z < 26) return false;
    const u = x / z;
    const v = y / z;
    const spread = r / z;
    // Near clouds may not block the middle of the gap; far ones may show through it.
    const gap = z < 70 && u > -0.2 - spread && u < 0.28 + spread && v < 0.22 + spread;
    // Most of the planet stays clear.
    const planet = Math.hypot(u - 0.34, v - 0.35) < 0.1 + spread;
    return gap || planet;
  };
  // Whole clouds go, so no crown is left floating without its column.
  const lobes = clouds.filter((cloud) => !cloud.some(([x, y, z, r]) => inWindow(x, y, z, r))).flat();

  // Keep the flight path clear: shrink or drop puffs that reach into it.
  const samples: Vector3[] = [];
  for (let d = 0; d <= PATH_LENGTH; d += 1.5) samples.push(pointAtDistance(d));
  const kept: Lobe[] = [];
  for (const lobe of lobes) {
    let nearest = Infinity;
    for (const s of samples) {
      const dx = s.x - lobe[0];
      const dy = s.y - lobe[1];
      const dz = s.z - lobe[2];
      nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
    }
    const room = Math.sqrt(nearest) - CLEARANCE;
    if (room < 1.5) continue;
    kept.push([lobe[0], lobe[1], lobe[2], Math.min(lobe[3], room)]);
  }
  return kept;
}
