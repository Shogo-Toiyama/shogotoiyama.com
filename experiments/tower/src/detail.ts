import { BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, DataTexture, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, RGBAFormat, Shape, SRGBColorSpace, LinearMipmapLinearFilter, LinearFilter, TubeGeometry, Vector2, Vector3, type Material, DynamicDrawUsage, InstancedBufferAttribute } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, rod, seeded } from './dims';
import { air } from './air';

// Detail comes at three sizes: shapes, small machinery (`machinery` below) and, on every surface,
// a drawn sheet of panel lines, rivets and slots.

// ---------------------------------------------------------------- the sheet

const SHEET = 1024;

/** One repeating sheet of plating: how high each point stands, and how its tone and gloss vary. */
function plating(seed: number, smallest: number, groove: number, contrast: number) {
  const rand = seeded(seed);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SHEET;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  // Red is height, green gloss, blue tone.
  const fill = (h: number, gloss: number, tone: number) => (c.fillStyle = `rgb(${h * 255} ${gloss * 255} ${tone * 255})`);
  fill(0.32, 0.8, 1 - contrast * 1.6);
  c.fillRect(0, 0, SHEET, SHEET);
  const plate = (x: number, y: number, w: number, h: number) => {
    const g = groove;
    const height = 0.62 + rand() * 0.1;
    const gloss = 0.35 + rand() * 0.4;
    const tone = 1 - rand() * contrast;
    const cut = Math.min(w, h) * (rand() < 0.4 ? 0.22 : 0.05);
    fill(height, gloss, tone);
    c.beginPath();
    c.moveTo(x + g + cut, y + g);
    c.lineTo(x + w - g, y + g);
    c.lineTo(x + w - g, y + h - g - cut);
    c.lineTo(x + w - g - cut, y + h - g);
    c.lineTo(x + g, y + h - g);
    c.lineTo(x + g, y + g + cut);
    c.fill();
    const kind = rand();
    if (w > 60 && h > 60) {
      fill(height - 0.22, 0.8, tone * (1 - contrast));
      for (const [px, py] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        c.beginPath();
        c.arc(x + 14 + px * (w - 28), y + 14 + py * (h - 28), 3.2, 0, 7);
        c.fill();
      }
    }
    if (kind < 0.2 && w > 70 && h > 50) {
      const n = Math.floor((h * 0.5) / 9);
      fill(0.25, 0.9, 1 - contrast * 2.4);
      for (let i = 0; i < n; i++) c.fillRect(x + w * 0.25, y + h * 0.25 + i * 9, w * 0.5, 4);
    } else if (kind < 0.38 && w > 50 && h > 50) {
      fill(height + 0.16, 0.25, tone);
      c.fillRect(x + w * 0.3, y + h * 0.3, w * 0.4, h * 0.4);
    } else if (kind < 0.5) {
      fill(0.4, 0.7, 1 - contrast * 2);
      if (w > h) c.fillRect(x + w * 0.15, y + h * 0.5, w * 0.7, 2.5);
      else c.fillRect(x + w * 0.5, y + h * 0.15, 2.5, h * 0.7);
    }
  };
  const split = (x: number, y: number, w: number, h: number) => {
    if ((w < smallest * 2 && h < smallest * 2) || (Math.max(w, h) < smallest * 4 && rand() < 0.3)) return plate(x, y, w, h);
    const at = Math.round((0.3 + rand() * 0.4) * 16) / 16;
    if (w * (0.8 + rand() * 0.4) > h) {
      split(x, y, w * at, h);
      split(x + w * at, y, w * (1 - at), h);
    } else {
      split(x, y, w, h * at);
      split(x, y + h * at, w, h * (1 - at));
    }
  };
  split(0, 0, SHEET, SHEET);

  const source = c.getImageData(0, 0, SHEET, SHEET).data;
  const normal = new Uint8Array(SHEET * SHEET * 4);
  const surface = new Uint8ClampedArray(SHEET * SHEET * 4);
  const tone = new Uint8ClampedArray(SHEET * SHEET * 4);
  const high = (x: number, y: number) => source[(((y + SHEET) % SHEET) * SHEET + ((x + SHEET) % SHEET)) * 4];
  for (let y = 0; y < SHEET; y++) {
    for (let x = 0; x < SHEET; x++) {
      const i = (y * SHEET + x) * 4;
      const dx = (high(x - 1, y) - high(x + 1, y)) / 90;
      const dy = (high(x, y + 1) - high(x, y - 1)) / 90;
      const k = 127 / Math.hypot(dx, dy, 1);
      normal.set([128 + dx * k, 128 - dy * k, 128 + k, 255], i);
      surface.set([255, source[i + 1], 255, 255], i);
      tone.set([source[i + 2], source[i + 2], source[i + 2], 255], i);
    }
  }
  const texture = (data: Uint8Array | Uint8ClampedArray, colour = false) => {
    const t = new DataTexture(new Uint8Array(data.buffer), SHEET, SHEET, RGBAFormat);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.anisotropy = 8;
    if (colour) t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { normalMap: texture(normal), roughnessMap: texture(surface), map: texture(tone, true) };
}

const broad = plating(5, 150, 1.4, 0.1);
const fine = plating(19, 44, 2.4, 0.28);

export const AMBER = new Color(1, 0.36, 0.07);

/** Time and overall strength of everything that glows. */
export const glow = { time: { value: 0 }, strength: { value: 1 } };

/** Light running along a line: uv.x is the distance along it in metres, uv.y sets lines apart. */
export function running(rest: number, pulse: number) {
  const material = new MeshBasicMaterial({ color: AMBER, toneMapped: false });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow, air);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLine;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLine = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLine;\nuniform float time;\nuniform float strength;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wave = 0.5 + 0.5 * sin(vLine.x * 0.9 - time * 5.0 + vLine.y * 37.0);
        diffuseColor.rgb *= strength * (${rest.toFixed(2)} + ${pulse.toFixed(2)} * pow(wave, 10.0));`);
  };
  material.customProgramCacheKey = () => `running${rest}/${pulse}`;
  return material;
}

export const metal = {
  hull: new MeshStandardMaterial({ color: 0xd4d2ce, metalness: 0.3, roughness: 0.75, normalScale: new Vector2(0.4, 0.4), ...broad }),
  /** Underfoot: the armour's sheet, greyer and matt. */
  walk: new MeshPhysicalMaterial({ color: 0x565b69, metalness: 0, specularIntensity: 0.25, roughness: 1, normalScale: new Vector2(0.45, 0.45), ...broad }),
  dark: new MeshStandardMaterial({ color: 0x3a3d47, metalness: 0.6, roughness: 0.9, normalScale: new Vector2(0.7, 0.7), ...fine }),
  steel: new MeshStandardMaterial({ color: 0x8d919b, metalness: 0.85, roughness: 0.42 }),
  brass: new MeshStandardMaterial({ color: 0xc08a4c, metalness: 0.95, roughness: 0.36 }),
  glow: running(1.1, 3.2),
  /** White frosted glass: what is behind shows as soft shapes and light. */
  glass: new MeshPhysicalMaterial({ color: 0xf4f6fb, roughness: 0.42, metalness: 0, transmission: 0.94, thickness: 0.6, ior: 1.2, emissive: 0xdfe6f5, emissiveIntensity: 0.035 }),
  /** Lamps and blank screens. */
  lamp: new MeshBasicMaterial({ color: new Color(0.82, 0.86, 0.95) }),
};
export type Metal = keyof typeof metal;
const unlit = (made: Metal) => made === 'glow' || made === 'lamp' || made === 'glass';
/** Pipes, rails and bolts are finer than the shadow map can show, so only these cast. */
const casts = (made: Metal) => made === 'hull' || made === 'dark' || made === 'walk';

/** Draws nothing itself: for plain shapes that stand in for detailed ones when shadows are made. */
const caster = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
export function shadowOnly<M extends Mesh>(mesh: M): M {
  mesh.material = caster;
  mesh.castShadow = true;
  mesh.raycast = () => {};
  return mesh;
}

/**
 * Copies of one shape up the tower, `each` to a floor. All of them are kept here, but only those of
 * the floors on screen are handed to the graphics card.
 */
export class FloorMesh extends InstancedMesh {
  private places: Float32Array;
  private tints: Float32Array | null = null;
  private stale = true;
  private floors: number[] = [];

  constructor(geometry: BufferGeometry, material: Material, count: number, readonly each: number) {
    super(geometry, material, count * each);
    this.places = new Float32Array(count * each * 16);
    this.instanceMatrix.setUsage(DynamicDrawUsage);
    this.frustumCulled = false;
    this.count = 0;
  }
  put(i: number, place: Matrix4) {
    place.toArray(this.places, i * 16);
    this.stale = true;
  }
  /** Only for what glows. */
  tint(i: number, color: Color) {
    if (!this.tints) {
      this.tints = new Float32Array((this.places.length / 16) * 3).fill(1);
      this.instanceColor = new InstancedBufferAttribute(new Float32Array(this.tints.length), 3).setUsage(DynamicDrawUsage);
    }
    color.toArray(this.tints, i * 3);
    this.stale = true;
  }
  /** Draws these floors and no others. */
  show(floors: number[]) {
    this.visible = floors.length > 0;
    if (!this.visible || (!this.stale && floors.length === this.floors.length && floors.every((floor, i) => floor === this.floors[i]))) return;
    this.floors = floors;
    this.stale = false;
    this.count = floors.length * this.each;
    const pack = (from: Float32Array, to: InstancedBufferAttribute, size: number) => {
      const part = size * this.each;
      floors.forEach((floor, i) => to.array.set(from.subarray(floor * part, (floor + 1) * part), i * part));
      to.clearUpdateRanges();
      to.addUpdateRange(0, floors.length * part);
      to.needsUpdate = true;
    };
    pack(this.places, this.instanceMatrix, 16);
    if (this.tints) pack(this.tints, this.instanceColor!, 3);
    // Worked out again when something next asks what is under the cursor.
    this.boundingSphere = null;
  }
  /** The floor a copy belongs to, counted from 0. */
  floorOf(instance: number) {
    return this.floors[Math.floor(instance / this.each)];
  }
}

// ---------------------------------------------------------------- collecting parts by material

/** Lays the sheet flat on every face, in metres, so no part needs its own mapping. */
function sheetUV(g: BufferGeometry, size: number) {
  const { position: p, normal: n } = g.attributes;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [nx, ny, nz] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    if (ny > nx && ny > nz) uv.set([x / size, z / size], i * 2);
    else if (nx > nz) uv.set([z / size, y / size], i * 2);
    else uv.set([x / size, y / size], i * 2);
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
}

/** Parts sorted by what they are made of, merged at the end. */
export class Kit {
  private parts: Partial<Record<Metal, BufferGeometry[]>> = {};

  add(made: Metal, ...list: BufferGeometry[]) {
    (this.parts[made] ??= []).push(...list);
    return this;
  }
  /** Adds a copy of another kit at each place, or as it stands. */
  put(kit: Kit, ...places: Matrix4[]) {
    if (!places.length) places = [new Matrix4()];
    for (const [made, list] of Object.entries(kit.parts) as [Metal, BufferGeometry[]][]) {
      for (const place of places) this.add(made, ...list.map((g) => g.clone().applyMatrix4(place)));
    }
    return this;
  }
  geometries(): [Metal, BufferGeometry][] {
    return (Object.entries(this.parts) as [Metal, BufferGeometry[]][]).map(([made, list]) => {
      const ready = list.map((part) => {
        const g = part.index ? part.toNonIndexed() : part;
        const drawn = made === 'glow' && part.userData.line;
        for (const name of Object.keys(g.attributes)) if (!['position', 'normal', ...(drawn ? ['uv'] : [])].includes(name)) g.deleteAttribute(name);
        if (!drawn) sheetUV(g, made === 'glow' ? 1 : made === 'dark' ? 5 : 9);
        return g;
      });
      return [made, mergeGeometries(ready)!];
    });
  }
  group(shadows = true): Group {
    const root = new Group();
    for (const [made, geometry] of this.geometries()) {
      const mesh = new Mesh(geometry, metal[made]);
      mesh.castShadow = shadows && casts(made);
      mesh.receiveShadow = !unlit(made);
      root.add(mesh);
    }
    return root;
  }
  instanced(count: number): InstancedMesh[] {
    return this.geometries().map(([made, geometry]) => {
      const mesh = new InstancedMesh(geometry, metal[made] as Material, count);
      mesh.receiveShadow = !unlit(made);
      mesh.frustumCulled = false;
      return mesh;
    });
  }
  /** One set for every floor. These cast no shadows: plain shapes do it for them. */
  stacked(floors: number, each = 1): FloorMesh[] {
    return this.geometries().map(([made, geometry]) => {
      const mesh = new FloorMesh(geometry, metal[made] as Material, floors, each);
      mesh.receiveShadow = !unlit(made);
      return mesh;
    });
  }
}

// ---------------------------------------------------------------- parts

/**
 * A flat plate with bevelled edges. Its outline is in (across, up), across running to the right of
 * someone facing it; it lies on the plane x = `from` and stands out to x = `to`.
 */
export function plate(outline: Shape, from: number, to: number, bevel = 0.05, curve = 20): BufferGeometry {
  return new ExtrudeGeometry(outline, {
    depth: Math.max(0.001, to - from - bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: curve,
  }).rotateY(Math.PI / 2).translate(from, 0, 0);
}

export const polygon = (points: [number, number][]) => new Shape(points.map(([x, y]) => new Vector2(x, y)));

/** A box on the plane facing +x, placed by (across, up). */
export const block = (across: number, up: number, out: number, u: number, v: number, x = 0) => box(out, up, across, x + out / 2, v - up / 2, -u);

export function bolt(u: number, v: number, x: number, r = 0.09, out = 0.07): BufferGeometry {
  return new CylinderGeometry(r, r, out, 6).rotateZ(Math.PI / 2).translate(x + out / 2, v, -u);
}

/** A ribbon of light along a path of (across, up) points, ending in a small ring. */
export function trace(points: [number, number][], width: number, x: number, seed: number, start = 0): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  let along = start;
  const mark = (g: BufferGeometry, at: (u: number, v: number) => number) => {
    const p = g.attributes.position;
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) uv.set([at(-p.getZ(i), p.getY(i)), seed], i * 2);
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.userData.line = true;
    out.push(g);
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const [[u, v], [u2, v2]] = [points[i], points[i + 1]];
    const length = Math.hypot(u2 - u, v2 - v);
    if (length < 1e-6) continue;
    const [du, dv] = [(u2 - u) / length, (v2 - v) / length];
    const g = box(0.03, width, length + width * 0.8, 0, -width / 2, 0).rotateX(Math.atan2(dv, du)).translate(x, (v + v2) / 2, -(u + u2) / 2).toNonIndexed();
    const from = along;
    mark(g, (pu, pv) => from + (pu - u) * du + (pv - v) * dv);
    along += length;
  }
  const [u, v] = points[points.length - 1];
  const end = along;
  mark(new CylinderGeometry(width * 1.7, width * 1.7, 0.03, 12).rotateZ(Math.PI / 2).translate(x, v, -u).toNonIndexed(), () => end);
  return out;
}

/** A toothed wheel about the z axis: with five round holes, or open in the middle out to `inner`. */
export function gear(radius: number, thick: number, teeth: number, inner = 0): BufferGeometry {
  const shape = new Shape();
  const deep = inner ? (radius - inner) * 0.35 : radius * 0.13;
  for (let i = 0; i < teeth; i++) {
    for (const [k, r] of [[0, radius - deep], [0.2, radius], [0.5, radius], [0.7, radius - deep]]) {
      const angle = ((i + k) / teeth) * Math.PI * 2;
      const p: [number, number] = [Math.cos(angle) * r, Math.sin(angle) * r];
      if (i || k) shape.lineTo(...p);
      else shape.moveTo(...p);
    }
  }
  if (inner) {
    const hole = new Shape();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const holes = inner ? 0 : 5;
  for (let i = 0; i < holes; i++) {
    const angle = (i / holes) * Math.PI * 2;
    const hole = new Shape();
    hole.absarc(Math.cos(angle) * radius * 0.52, Math.sin(angle) * radius * 0.52, radius * 0.19, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  return new ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: inner ? 48 : 6 }).translate(0, 0, -thick / 2);
}

/**
 * A field of small machinery on the plane facing +x, `wide` by `tall` metres about the origin:
 * raised plates of many sizes, slotted vents, tanks, pipes and a few lit windows.
 */
export function machinery(wide: number, tall: number, seed: number, { cell = 1.6, out = 0.35, lights = 0.05 } = {}): Kit {
  const kit = new Kit();
  const rand = seeded(seed * 7919 + 13);
  const piece = (u: number, v: number, w: number, h: number) => {
    const g = cell * 0.05;
    const [cu, cv, pw, ph] = [u + w / 2, v + h / 2, w - g * 2, h - g * 2];
    const kind = rand();
    const lift = out * (0.25 + rand() * 0.6);
    if (kind < 0.45) {
      const cut = Math.min(pw, ph) * 0.18;
      kit.add(rand() < 0.35 ? 'hull' : 'dark', plate(polygon([
        [cu - pw / 2 + cut, cv - ph / 2], [cu + pw / 2, cv - ph / 2], [cu + pw / 2, cv + ph / 2 - cut],
        [cu + pw / 2 - cut, cv + ph / 2], [cu - pw / 2, cv + ph / 2], [cu - pw / 2, cv - ph / 2 + cut],
      ]), 0, lift, Math.min(0.05, cut * 0.5)));
      if (rand() < 0.5) kit.add('steel', block(pw * 0.4, ph * 0.22, lift * 0.5, cu, cv, lift), bolt(cu - pw * 0.38, cv - ph * 0.3, lift), bolt(cu + pw * 0.38, cv + ph * 0.3, lift));
    } else if (kind < 0.65) {
      const n = Math.max(3, Math.round((pw > ph ? pw : ph) / 0.28));
      kit.add('dark', block(pw, ph, lift * 0.35, cu, cv));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n - 0.5;
        kit.add('steel', pw > ph ? block((pw / n) * 0.45, ph * 0.8, lift * 0.7, cu + t * pw, cv) : block(pw * 0.8, (ph / n) * 0.45, lift * 0.7, cu, cv + t * ph));
      }
    } else if (kind < 0.82) {
      // Pipes run the long way, held by clips.
      const along = pw > ph;
      const n = Math.max(1, Math.floor((along ? ph : pw) / 0.42));
      for (let i = 0; i < n; i++) {
        const r = 0.07 + rand() * 0.1;
        const at = ((i + 0.5) / n - 0.5) * (along ? ph : pw);
        const pipe = rod(r, along ? w : h, 0, -(along ? w : h) / 2, 0, 8);
        if (along) pipe.rotateX(Math.PI / 2);
        kit.add(rand() < 0.2 ? 'brass' : 'steel', pipe.translate(r + 0.05, along ? cv + at : cv, along ? -cu : -(cu + at)));
      }
      kit.add('dark', along ? block(0.18, ph, 0.32, cu - pw * 0.25, cv) : block(pw, 0.18, 0.32, cu, cv + ph * 0.25));
    } else {
      const r = Math.min(pw, ph) * 0.4;
      kit.add('dark', new CylinderGeometry(r, r * 1.08, lift, 16).rotateZ(-Math.PI / 2).translate(lift / 2, cv, -cu));
      kit.add('steel', new CylinderGeometry(r * 0.62, r * 0.62, lift * 0.5, 12).rotateZ(-Math.PI / 2).translate(lift * 1.2, cv, -cu));
    }
    if (rand() < lights) kit.add('glow', block(Math.min(0.5, pw * 0.4), 0.07, 0.05, cu, cv - ph * 0.42, lift));
  };
  const split = (u: number, v: number, w: number, h: number) => {
    if (w < cell * 1.6 && h < cell * 1.6) return piece(u, v, w, h);
    const at = 0.3 + rand() * 0.4;
    if (w > h) {
      split(u, v, w * at, h);
      split(u + w * at, v, w * (1 - at), h);
    } else {
      split(u, v, w, h * at);
      split(u, v + h * at, w, h * (1 - at));
    }
  };
  split(-wide / 2, -tall / 2, wide, tall);
  return kit;
}

/** A tube of light through points in space. */
export function lightPath(points: Vector3[], radius: number, seed = 0, closed = false): BufferGeometry {
  const curve = new CatmullRomCurve3(points, closed);
  const length = curve.getLength();
  const g = new TubeGeometry(curve, points.length * 2, radius, 5, closed);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * length, seed);
  g.userData.line = true;
  return g;
}

/** A drawn sign: white on nothing. */
export function sign(text: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.font = '300 158px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 128, 138);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
