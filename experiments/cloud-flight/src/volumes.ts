import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, Vector3 } from 'three';

function volumeTexture(bytes: Uint8Array, width: number, height: number, depth: number, repeat: boolean) {
  const texture = new Data3DTexture(bytes, width, height, depth);
  texture.format = RedFormat;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  const wrap = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  texture.wrapS = texture.wrapT = texture.wrapR = wrap;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** Tileable value noise for slow flow, the sea surface, the sky and the planet. */
export function createNoiseVolume() {
  const size = 32;
  const bytes = new Uint8Array(size ** 3);
  let seed = 0x721c3ba5;
  for (let i = 0; i < bytes.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    bytes[i] = seed >>> 24;
  }
  return volumeTexture(bytes, size, size, size, true);
}

/**
 * Tileable inverted cellular (Worley) noise with a dome profile: 1 at feature points,
 * 0 between them. Eroding cloud surfaces with it leaves many small rounded billows.
 */
export function createBillowVolume() {
  const size = 64;
  const cells = 8;
  const cellSize = size / cells;
  const points = new Float32Array(cells ** 3 * 3);
  let seed = 0x2f6b9a13;
  for (let i = 0; i < points.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    points[i] = (seed >>> 8) / 16_777_216;
  }

  const bytes = new Uint8Array(size ** 3);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) / cellSize;
        const py = (y + 0.5) / cellSize;
        const pz = (z + 0.5) / cellSize;
        const cx = Math.floor(px);
        const cy = Math.floor(py);
        const cz = Math.floor(pz);
        let nearest = Infinity;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const ix = (cx + dx + cells) % cells;
              const iy = (cy + dy + cells) % cells;
              const iz = (cz + dz + cells) % cells;
              const index = ((iz * cells + iy) * cells + ix) * 3;
              const ox = cx + dx + points[index] - px;
              const oy = cy + dy + points[index + 1] - py;
              const oz = cz + dz + points[index + 2] - pz;
              nearest = Math.min(nearest, ox * ox + oy * oy + oz * oz);
            }
          }
        }
        bytes[(z * size + y) * size + x] = Math.round(Math.sqrt(Math.max(0, 1 - nearest / 0.5)) * 255);
      }
    }
  }
  return volumeTexture(bytes, size, size, size, true);
}

// Near volume: the opening composition, fine voxels. Far volume: the cumulus along the
// route, coarse voxels, plus a much coarser grid of safe distances for skipping empty
// space. Distances are stored as half floats; 8-bit steps showed up in the shading.
export const NEAR_MIN = new Vector3(-24, -10.5, 2);
export const NEAR_MAX = new Vector3(24, 17.5, 28);
export const NEAR_LIMIT = 5;
export const FAR_LIMIT = 8;
const NEAR_VOXEL = 0.32;
const FAR_VOXEL = 1.0;
const SKIP_VOXEL = 4.0;
const BLEND = 1.5;

function halfFloatVolume(values: Float32Array, width: number, height: number, depth: number) {
  const data = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) data[i] = DataUtils.toHalfFloat(values[i]);
  const texture = new Data3DTexture(data, width, height, depth);
  texture.format = RedFormat;
  texture.type = HalfFloatType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = ClampToEdgeWrapping;
  texture.unpackAlignment = 2;
  texture.needsUpdate = true;
  return texture;
}

interface Grid {
  min: Vector3;
  size: Vector3;
  width: number;
  height: number;
  depth: number;
  voxel: number;
}

function grid(min: Vector3, max: Vector3, voxel: number): Grid {
  const size = max.clone().sub(min);
  const width = Math.ceil(size.x / voxel);
  const height = Math.ceil(size.y / voxel);
  const depth = Math.ceil(size.z / voxel);
  // Snap the box to whole voxels so the texture maps exactly onto it.
  size.set(width * voxel, height * voxel, depth * voxel);
  return { min, size, width, height, depth, voxel };
}

/**
 * Smooth union of the puffs, clamped to [-limit, limit]. Each puff only touches the voxels
 * within its reach, so the cost grows with the puffs, not with the box.
 */
function bakeUnion(lobes: readonly (readonly number[])[], g: Grid, limit: number) {
  const values = new Float32Array(g.width * g.height * g.depth).fill(limit + BLEND);
  for (const [lx, ly, lz, radius] of lobes) {
    const reach = radius + limit + BLEND;
    const x0 = Math.max(0, Math.floor((lx - reach - g.min.x) / g.voxel));
    const x1 = Math.min(g.width - 1, Math.ceil((lx + reach - g.min.x) / g.voxel));
    const y0 = Math.max(0, Math.floor((ly - reach - g.min.y) / g.voxel));
    const y1 = Math.min(g.height - 1, Math.ceil((ly + reach - g.min.y) / g.voxel));
    const z0 = Math.max(0, Math.floor((lz - reach - g.min.z) / g.voxel));
    const z1 = Math.min(g.depth - 1, Math.ceil((lz + reach - g.min.z) / g.voxel));
    for (let z = z0; z <= z1; z++) {
      const dz = g.min.z + (z + 0.5) * g.voxel - lz;
      for (let y = y0; y <= y1; y++) {
        const dy = g.min.y + (y + 0.5) * g.voxel - ly;
        let index = (z * g.height + y) * g.width + x0;
        for (let x = x0; x <= x1; x++, index++) {
          const dx = g.min.x + (x + 0.5) * g.voxel - lx;
          const b = Math.sqrt(dx * dx + dy * dy + dz * dz) - radius;
          const a = values[index];
          // A puff farther than the blend width leaves the union unchanged.
          if (b - a >= BLEND) continue;
          const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / BLEND));
          values[index] = b + (a - b) * h - BLEND * h * (1 - h);
        }
      }
    }
  }
  for (let i = 0; i < values.length; i++) values[i] = Math.min(limit, Math.max(-limit, values[i]));
  return values;
}

export function bakeNearVolume(lobes: readonly (readonly number[])[]) {
  const g = grid(NEAR_MIN, NEAR_MAX, NEAR_VOXEL);
  return { texture: halfFloatVolume(bakeUnion(lobes, g, NEAR_LIMIT), g.width, g.height, g.depth), min: g.min, size: g.size };
}

export function bakeFarVolume(lobes: readonly (readonly number[])[]) {
  const margin = FAR_LIMIT + 2;
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const [x, y, z, r] of lobes) {
    min.min(new Vector3(x - r - margin, y - r - margin, z - r - margin));
    max.max(new Vector3(x + r + margin, y + r + margin, z + r + margin));
  }
  const g = grid(min, max, FAR_VOXEL);
  const texture = halfFloatVolume(bakeUnion(lobes, g, FAR_LIMIT), g.width, g.height, g.depth);

  // Skip grid over the same box: a lower bound of the distance anywhere in each cell.
  // The smooth union is never more than BLEND / 4 below the plain minimum.
  const s = grid(min.clone(), max.clone(), SKIP_VOXEL);
  const skip = new Float32Array(s.width * s.height * s.depth);
  const cellDiagonal = SKIP_VOXEL * Math.sqrt(3);
  const flat = Float64Array.from(lobes.flat());
  for (let z = 0; z < s.depth; z++) {
    const pz = s.min.z + (z + 0.5) * SKIP_VOXEL;
    for (let y = 0; y < s.height; y++) {
      const py = s.min.y + (y + 0.5) * SKIP_VOXEL;
      for (let x = 0; x < s.width; x++) {
        const px = s.min.x + (x + 0.5) * SKIP_VOXEL;
        let nearest = Infinity;
        for (let i = 0; i < flat.length; i += 4) {
          const dx = px - flat[i];
          const dy = py - flat[i + 1];
          const dz = pz - flat[i + 2];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - flat[i + 3];
          if (d < nearest) nearest = d;
        }
        // Linear filtering mixes cell centres up to one diagonal away from the sample.
        skip[(z * s.height + y) * s.width + x] = Math.max(0, nearest - BLEND * 0.25 - cellDiagonal);
      }
    }
  }
  return {
    texture,
    skipTexture: halfFloatVolume(skip, s.width, s.height, s.depth),
    min: g.min,
    size: g.size,
    skipSize: s.size,
  };
}
