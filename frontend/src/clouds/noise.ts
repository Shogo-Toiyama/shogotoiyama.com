import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, UnsignedByteType } from 'three';

/**
 * A tiling 3D texture of billow noise for cloud edges: inverted cellular (Worley) noise at
 * two scales, so it reads as packed round lumps. Seeded, so every load is the same.
 */
function billowNoise(size = 64) {
  let state = 0x5eed1234;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };

  /** Inverted distance to the nearest feature point, in a grid of cells^3 that tiles. */
  const worley = (cells: number) => {
    const points = new Float32Array(cells * cells * cells * 3);
    for (let i = 0; i < points.length; i++) points[i] = random();
    const out = new Float32Array(size * size * size);
    const scale = cells / size;
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const px = (x + 0.5) * scale;
          const py = (y + 0.5) * scale;
          const pz = (z + 0.5) * scale;
          const cx = Math.floor(px);
          const cy = Math.floor(py);
          const cz = Math.floor(pz);
          let best = 9;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const ix = (cx + dx + cells) % cells;
                const iy = (cy + dy + cells) % cells;
                const iz = (cz + dz + cells) % cells;
                const k = ((iz * cells + iy) * cells + ix) * 3;
                const fx = cx + dx + points[k] - px;
                const fy = cy + dy + points[k + 1] - py;
                const fz = cz + dz + points[k + 2] - pz;
                best = Math.min(best, fx * fx + fy * fy + fz * fz);
              }
            }
          }
          out[(z * size + y) * size + x] = 1 - Math.min(Math.sqrt(best), 1);
        }
      }
    }
    return out;
  };

  const large = worley(4);
  const small = worley(9);
  const data = new Uint8Array(size * size * size);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(255 * Math.min(Math.max(large[i] * 0.7 + small[i] * 0.3, 0), 1));
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RedFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** One for the clouds of both worlds. */
export const billows = { value: billowNoise() };
