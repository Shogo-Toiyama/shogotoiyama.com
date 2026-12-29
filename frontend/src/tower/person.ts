import { BufferGeometry, CapsuleGeometry, SphereGeometry } from 'three';
import { join } from './dims';

/** A plain figure, feet at the origin, facing +x. */
export function person(height: number, waving = false): BufferGeometry {
  const limb = (r: number, length: number, x: number, y: number, z: number, tilt = 0) =>
    new CapsuleGeometry(r, length, 3, 8).rotateX(tilt).translate(x, y, z);
  return join([
    new SphereGeometry(0.115, 14, 10).translate(0, 1.62, 0),
    new CapsuleGeometry(0.17, 0.36, 4, 12).scale(0.75, 1, 1).translate(0, 1.18, 0),
    limb(0.075, 0.7, 0, 0.43, 0.1),
    limb(0.075, 0.7, 0, 0.43, -0.1),
    limb(0.05, 0.5, 0, 1.1, 0.25, -0.12),
    waving ? limb(0.05, 0.5, 0, 1.62, -0.34, -0.45) : limb(0.05, 0.5, 0, 1.1, -0.25, 0.12),
  ]).scale(height / 1.75, height / 1.75, height / 1.75);
}
