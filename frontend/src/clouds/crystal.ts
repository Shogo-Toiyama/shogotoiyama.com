import { Vector3 } from 'three';

// Crystals already cut into the shards they will break into. The shards fit together
// without gaps, so until they move apart they look like one whole crystal.

interface Face {
  points: Vector3[];
  normal: Vector3;
  /** 1 on a surface made by the break, 0 on the crystal's own facets. */
  inner: number;
}
interface Plane {
  normal: Vector3;
  offset: number;
}

export interface Shard {
  /** Its centre in the crystal, whose long axis is y, tip up. */
  center: Vector3;
  /** Roughly half its size. */
  size: number;
  faces: Face[];
}

/** Nearer to a plane than this is on it: the facets of a tip all meet in one point, and rounding must not decide its side. */
const ON = 1e-7;

/** The part of a convex solid behind a plane, closed with a new face. */
function clip(faces: Face[], { normal, offset }: Plane, inner: number): Face[] {
  const out: Face[] = [];
  const cut: Vector3[] = [];
  const mark = (p: Vector3) => {
    if (cut.every((other) => other.distanceTo(p) > ON * 10)) cut.push(p);
  };
  for (const face of faces) {
    const points: Vector3[] = [];
    face.points.forEach((a, i) => {
      const b = face.points[(i + 1) % face.points.length];
      const da = a.dot(normal) - offset;
      const db = b.dot(normal) - offset;
      if (da <= ON) points.push(a);
      if (Math.abs(da) <= ON) mark(a);
      if ((da < -ON && db > ON) || (da > ON && db < -ON)) {
        const p = a.clone().lerp(b, da / (da - db));
        points.push(p);
        mark(p);
      }
    });
    // What only touches the plane from beyond it is no part of the solid.
    if (points.length >= 3 && points.some((p) => p.dot(normal) - offset < -ON)) out.push({ ...face, points });
  }
  if (cut.length >= 3 && out.length) {
    const middle = cut.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(cut.length);
    const u = cut[0].clone().sub(middle).normalize();
    const v = new Vector3().crossVectors(normal, u);
    const angle = (p: Vector3) => Math.atan2(p.clone().sub(middle).dot(v), p.clone().sub(middle).dot(u));
    out.push({ points: cut.sort((a, b) => angle(a) - angle(b)), normal: normal.clone(), inner });
  }
  return out;
}

function box(size: number): Face[] {
  const faces: Face[] = [];
  for (const axis of [0, 1, 2]) {
    for (const sign of [-1, 1]) {
      const points = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
        const p = [0, 0, 0];
        p[axis] = sign * size;
        p[(axis + 1) % 3] = a * size;
        p[(axis + 2) % 3] = b * size;
        return new Vector3(...p);
      });
      faces.push({ points, normal: new Vector3().setComponent(axis, sign), inner: 0 });
    }
  }
  return faces;
}

/** A six-sided crystal pointed at both ends, longer at the top, broken into shards. */
export function crystalShards(length: number, radius: number, pieces: number, rand: () => number): Shard[] {
  const planes: Plane[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = ((i + (rand() - 0.5) * 0.35) / 6) * Math.PI * 2;
    const side = new Vector3(Math.cos(angle), 0, Math.sin(angle));
    planes.push({ normal: side, offset: radius * (0.78 + rand() * 0.22) });
    // Facets meeting at each point: slopes differ, so the tips are uneven like real quartz.
    for (const [end, slope] of [[1, 0.42 + rand() * 0.14], [-1, 0.75 + rand() * 0.3]]) {
      const normal = side.clone().setY(end * slope).normalize();
      planes.push({ normal, offset: (length / 2) * Math.abs(normal.y) });
    }
  }
  const whole = planes.reduce((faces, plane) => clip(faces, plane, 0), box(length));

  // Each shard is the part of the crystal nearest to one of these points.
  const seeds: Vector3[] = [];
  while (seeds.length < pieces) {
    const p = new Vector3((rand() * 2 - 1) * radius, (rand() - 0.5) * length, (rand() * 2 - 1) * radius);
    if (planes.every(({ normal, offset }) => p.dot(normal) < offset)) seeds.push(p);
  }
  return seeds.flatMap((seed) => {
    let faces = whole;
    for (const other of seeds) {
      if (other === seed) continue;
      const normal = other.clone().sub(seed).normalize();
      faces = clip(faces, { normal, offset: normal.dot(seed.clone().add(other).multiplyScalar(0.5)) }, 1);
    }
    const corners = faces.flatMap((face) => face.points);
    if (!corners.length) return [];
    const center = corners.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(corners.length);
    const size = corners.reduce((sum, p) => sum + p.distanceTo(center), 0) / corners.length;
    return [{ center, size, faces: faces.map((face) => ({ ...face, points: face.points.map((p) => p.clone().sub(center)) })) }];
  });
}
