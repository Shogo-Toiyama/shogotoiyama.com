import { BufferGeometry, Float32BufferAttribute, MathUtils, Matrix4, Vector3 } from 'three';

// The shape of the low eight-sided stage under the hologram, in metres from the floor below its middle:
// a flat top, eight sloping faces with a stone let into each, a level rim, and a short bevel down to the
// floor. The deck builds it of metal; the stones and the light that is drawn on it follow the same shape.

/** From the middle to a flat side (r) and the height there (y), from the top outwards. */
export const DAIS = { top: { r: 0.72, y: 0.42 }, slope: { r: 2, y: 0.16 }, rim: { r: 2.72, y: 0.16 }, foot: { r: 2.86, y: 0 } };
const EIGHTH = Math.PI / 4;
/** Height at each distance, as pairs. */
const PROFILE = [{ r: 0, y: DAIS.top.y }, DAIS.top, DAIS.slope, DAIS.rim, DAIS.foot];

/** How far out a point is, measured to the flat side it lies towards. */
export function outward(x: number, z: number): number {
  const angle = Math.atan2(z, x);
  return Math.hypot(x, z) * Math.cos(angle - Math.round(angle / EIGHTH) * EIGHTH);
}

/** How high the stage is there; nothing beyond its foot. */
export function daisHeight(x: number, z: number): number {
  const r = outward(x, z);
  for (let i = 1; i < PROFILE.length; i++) {
    const [a, b] = [PROFILE[i - 1], PROFILE[i]];
    if (r <= b.r) return MathUtils.mapLinear(r, a.r, b.r, a.y, b.y);
  }
  return -Infinity;
}

/** The surface from one distance to another, both on the same part of it, or over all of it from the middle to `to`. */
export function daisSurface(from: number, to: number, lift = 0): BufferGeometry {
  const position: number[] = [];
  const stops = [from, ...PROFILE.map(({ r }) => r).filter((r) => r > from && r < to), to];
  const point = (r: number, corner: number) => {
    const angle = (corner + 0.5) * EIGHTH;
    const far = r / Math.cos(EIGHTH / 2);
    // On the flat side itself, so that no rounding puts it past the end.
    return [far * Math.cos(angle), daisHeight(r, 0) + lift, -far * Math.sin(angle)];
  };
  for (let i = 0; i + 1 < stops.length; i++) {
    for (let k = 0; k < 8; k++) {
      const [a, b, c, d] = [point(stops[i], k), point(stops[i + 1], k), point(stops[i + 1], k + 1), point(stops[i], k + 1)];
      if (stops[i] > 0) position.push(...a, ...b, ...c, ...a, ...c, ...d);
      else position.push(...a, ...b, ...c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The place of each stone, in the middle of its face: x stands out of the face, y points outwards down the slope. */
export const SOCKETS: Matrix4[] = Array.from({ length: 8 }, (_, i) => {
  const { top, slope } = DAIS;
  const out = new Vector3(slope.r - top.r, slope.y - top.y, 0).normalize();
  const up = new Vector3(-out.y, out.x, 0);
  return new Matrix4().makeRotationY(i * EIGHTH).multiply(new Matrix4().makeBasis(up, out, up.clone().cross(out)).setPosition((top.r + slope.r) / 2, (top.y + slope.y) / 2, 0));
});
