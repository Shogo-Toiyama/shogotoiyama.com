import {
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  FloatType,
  GLSL3,
  HalfFloatType,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  Quaternion,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type WebGLRenderer,
} from 'three';
import { crystalShards, type Shard } from './crystal';
import type { Vec3 } from '../../cloud-world/route';

// The rift. At rest it is eight slender crystals of different sizes, set like the rays of a
// star and slowly turning. Then space gives way in three strikes, each held for a moment
// before the next:
//   1. light fills the crystals, cracks run over them, and a short upright slit snaps open;
//   2. the slit tears further, half of each crystal breaks off, small fragments fly, and
//      what is left shakes violently;
//   3. it bursts open to its full shape, and the remaining shards slam into a jagged frame.
// A function of the time since each strike and of the clock, except that the shards pick
// their places in the frame before the first strike, from the way the star is turned then.
//
// It is drawn before the clouds into its own target: colour, and in alpha the distance
// from the camera, so the clouds in front cover it.

/** Half the width of the opening; it is taller than wide. */
export const RIFT_RADIUS = 480;
const TALL = 1.3;
const CORNERS = 15;
/** Length of each crystal, going round the star. */
const CRYSTALS = [580, 480, 540, 460, 570, 500, 530, 450];
const PIECES = 28;
/** Small fragments thrown out of the tear itself. */
const DEBRIS = 90;
/** Rows of points down each side of the opening. */
const ROWS = 64;
/** How far from the middle of the star the crystals start. */
const STAR_GAP = 170;
/** Of each crystal's shards, the share that makes the frame; the others break off first. */
const FRAME_SHARE = 0.55;
/** How fast the star turns, in radians a second. */
const TURN = 0.11;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const phase = (x: number, from: number, to: number) => clamp01((x - from) / (to - from));
const easeOut = (x: number) => 1 - (1 - x) ** 3;
/** Runs a little past 1 and settles back: plates slam into place. */
const slam = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;

/** From 0 to 1 almost at once, as something giving way. */
const snap = (x: number) => 1 - (1 - clamp01(x)) ** 4;
/** 1 at the moment of a strike, dying away; 0 before it. */
export const flare = (since: number, rate: number) => (since > 0 ? Math.exp(-since * rate) : 0);
/** As slam, but leaving gently: shards start from where they hang without a jump. */
const slamFromRest = (x: number) => {
  const s = x * x * (3 - 2 * x);
  return s + 0.35 * Math.sin(Math.PI * x) * x * x * (1 - x);
};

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

// Projects with the clouds' own camera basis, so both line up exactly.
const PROJECT = `
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform mat4 riftMatrix;
vec4 project(vec3 world) {
  vec3 v = (world - viewOrigin) * cameraBasis;
  return vec4(v.xy / viewScale, v.z * 1.0001 - 2.0, v.z);
}`;

const SHARD_VERTEX = `precision highp float;
precision highp sampler2D;
in vec3 position;
in vec3 normal;
/** Which shard, whether a broken surface, and 0 in the middle of a face to 1 at its edge. */
in vec3 part;
/** Per shard, the first three rows of its matrix, then its light: at the seams, and within. */
uniform sampler2D shardMatrices;
${PROJECT}
out vec3 world;
out vec3 facing;
out vec2 surface;
out vec2 light;
void main() {
  int shard = int(part.x + 0.5);
  mat3x4 rows = mat3x4(
    texelFetch(shardMatrices, ivec2(0, shard), 0),
    texelFetch(shardMatrices, ivec2(1, shard), 0),
    texelFetch(shardMatrices, ivec2(2, shard), 0));
  world = (riftMatrix * vec4(vec4(position, 1.0) * rows, 1.0)).xyz;
  facing = mat3(riftMatrix) * (vec4(normal, 0.0) * rows);
  surface = part.yz;
  light = texelFetch(shardMatrices, ivec2(3, shard), 0).xy;
  gl_Position = project(world);
}`;

const SHARD_FRAGMENT = `precision highp float;
uniform vec3 viewOrigin;
uniform mat4 riftMatrix;
in vec3 world;
in vec3 facing;
in vec2 surface;
in vec2 light;
out vec4 outputColor;
void main() {
  vec3 toCamera = viewOrigin - world;
  float t = length(toCamera);
  vec3 v = toCamera / t;
  vec3 n = normalize(facing);
  if (dot(n, v) < 0.0) n = -n;
  // Glass, without seeing through it: each facet shows the sky bent through it, darker or
  // lighter by the way it is turned, a glint, and a bright rim.
  vec3 bent = refract(-v, n, 0.65);
  float through = 0.5 + 0.5 * sin(dot(bent, vec3(5.0, 7.0, 3.0)));
  float sky = 0.5 + 0.5 * n.y;
  float glint = pow(max(dot(reflect(-v, n), normalize(vec3(-0.45, 0.6, -0.65))), 0.0), 24.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float tone = through * 0.6 + sky * 0.4;
  vec3 color = mix(vec3(0.17, 0.06, 0.17), vec3(0.90, 0.33, 0.22), smoothstep(0.1, 0.6, tone));
  color = mix(color, vec3(1.0, 0.74, 0.58), smoothstep(0.6, 1.0, tone));
  color += vec3(1.0, 0.85, 0.70) * glint * 0.9 + vec3(1.0, 0.55, 0.32) * rim * 0.45;
  // The light of the opening, and the light inside: broken surfaces glow, and it leaks out
  // along the seams.
  vec3 center = (riftMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float heat = light.x;
  color += light.y * vec3(1.1, 0.42, 0.12) * (0.4 + 0.6 * through);
  color += vec3(1.3, 0.36, 0.08) * heat * 0.28 * max(dot(n, normalize(center - world)), 0.0);
  // Hot glass is deep amber in the middle of a face and molten along its edges.
  color = mix(color, color * vec3(0.95, 0.52, 0.34), min(heat, 1.0));
  float edge = surface.y;
  color += vec3(2.0, 0.60, 0.12) * heat * (0.10 * surface.x + 0.30 * edge * edge * through + 1.25 * pow(edge, 14.0));
  color = mix(color, vec3(0.86, 0.45, 0.32), 1.0 - exp(-t / 22000.0));
  outputColor = vec4(color, t);
}`;

const LIGHT_VERTEX = `precision highp float;
in vec3 position;
in float along;
${PROJECT}
uniform float spread;
out vec3 world;
out float reveal;
void main() {
  world = (riftMatrix * vec4(position.xy * spread, position.z, 1.0)).xyz;
  reveal = along;
  gl_Position = project(world);
}`;

const LIGHT_FRAGMENT = `precision highp float;
uniform vec3 viewOrigin;
uniform float shown;
uniform vec3 tint;
in vec3 world;
in float reveal;
out vec4 outputColor;
void main() {
  if (reveal > shown) discard;
  outputColor = vec4(tint, length(world - viewOrigin));
}`;

interface Crystal {
  /** Direction from the middle of the star, clockwise from up. */
  angle: number;
  length: number;
  tilt: number;
  bob: number;
}

/** A shard's place in the open rift. */
interface Place {
  position: Vector3;
  rotation: Quaternion;
  size: number;
}

interface Piece {
  /** Which crystal it is part of; -1 for the small fragments out of the tear. */
  crystal: number;
  /** Where it sits in its crystal, or where in the tear it comes from. */
  center: Vector3;
  size: number;
  /** Its place among the frame's, before the star's turn is allowed for; -1 if thrown out. */
  slot: number;
  /** For those thrown out: how far, and to which side of the crystal. */
  reach: number;
  side: number;
  depth: number;
  axis: Vector3;
  turns: number;
  delay: number;
  /** Whether the first strike cracks it. */
  cracked: boolean;
}

const Z = new Vector3(0, 0, 1);

export class Rift {
  readonly target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly crystals: Crystal[] = [];
  private readonly pieces: Piece[] = [];
  private readonly places: Place[] = [];
  /** How many places round the frame the shards are shifted, to suit the star's turn. */
  private shift: number | null = null;
  private readonly matrices: DataTexture;
  /** The opening's edge at each strike: x and y, left and right, row by row from the top. */
  private readonly edges: { slit: number[]; tear: number[]; portal: number[] };
  private readonly openingShape: Float32BufferAttribute;
  private readonly opening: RawShaderMaterial;
  private readonly cracks: RawShaderMaterial;

  /**
   * @param center where the camera passes through
   * @param forward the direction it passes through in
   * @param view the clouds' viewOrigin, cameraBasis and viewScale uniforms, shared
   */
  constructor(center: Vec3, forward: Vec3, view: Record<string, IUniform>) {
    const f = new Vector3(...forward).normalize();
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), f).normalize();
    const up = new Vector3().crossVectors(f, right);
    const shared = { ...view, riftMatrix: { value: new Matrix4().makeBasis(right, up, f).setPosition(...center) } };
    const rand = random(0x71f7);

    // The jagged outline: corners alternate in and out, unevenly.
    const outline: [number, number][] = [];
    for (let i = 0; i < CORNERS; i++) {
      const angle = ((i + (rand() - 0.5) * 0.55) / CORNERS) * Math.PI * 2;
      const radius = RIFT_RADIUS * ((i % 2 ? 0.8 : 1.06) + (rand() - 0.5) * 0.2);
      outline.push([Math.sin(angle) * radius, Math.cos(angle) * radius * TALL]);
    }

    // The frame: places for shards all along the outline, going round clockwise.
    const frameCount = CRYSTALS.length * Math.round(PIECES * FRAME_SHARE);
    const lengths = outline.map(([x, y], i) => Math.hypot(outline[(i + 1) % CORNERS][0] - x, outline[(i + 1) % CORNERS][1] - y));
    const around = lengths.reduce((sum, l) => sum + l, 0);
    for (let i = 0; i < frameCount; i++) {
      let along = ((i + 0.5) / frameCount) * around;
      let edge = 0;
      while (along > lengths[edge]) along -= lengths[edge++];
      const [ax, ay] = outline[edge];
      const [bx, by] = outline[(edge + 1) % CORNERS];
      const s = along / lengths[edge];
      const out = 1.02 + rand() * 0.12;
      this.places.push({
        position: new Vector3((ax + (bx - ax) * s) * out, (ay + (by - ay) * s) * out, (rand() - 0.5) * 90),
        rotation: new Quaternion().setFromAxisAngle(new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), rand() * 6),
        size: 48 + rand() * 34,
      });
    }

    // The crystals, already in shards, as one mesh; each shard has its own matrix.
    const positions: number[] = [];
    const normals: number[] = [];
    const parts: number[] = [];
    const addFaces = (id: number, shard: Shard) => {
      for (const face of shard.faces) {
        const middle = face.points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(face.points.length);
        face.points.forEach((a, k) => {
          const b = face.points[(k + 1) % face.points.length];
          positions.push(...middle.toArray(), ...a.toArray(), ...b.toArray());
          for (const rim of [0, 1, 1]) {
            normals.push(...face.normal.toArray());
            parts.push(id, face.inner, rim);
          }
        });
      }
    };
    CRYSTALS.forEach((length, c) => {
      const angle = ((c + (rand() - 0.5) * 0.25) / CRYSTALS.length) * Math.PI * 2;
      this.crystals.push({ angle, length, tilt: (rand() - 0.5) * 0.7, bob: rand() * 6 });
      const cut = crystalShards(length, length * (0.115 + rand() * 0.02), PIECES, rand);
      const framed = Math.round(PIECES * FRAME_SHARE);
      cut.forEach((shard, i) => {
        const id = this.pieces.length;
        this.pieces.push({
          crystal: c,
          center: shard.center,
          size: shard.size,
          // Each crystal fills the stretch of frame on its own side.
          slot: i < framed ? (((c - 0.5) * framed + i + frameCount) | 0) % frameCount : -1,
          reach: RIFT_RADIUS * (1.45 + rand() ** 1.5 * 1.7),
          side: (rand() - 0.5) * 1.3,
          depth: (rand() - 0.6) * 800,
          axis: new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
          turns: (rand() - 0.5) * 8,
          // The break starts at the middle of the star and runs out to the tips.
          cracked: rand() < 0.45,
          delay: (shard.center.y / length + 0.5) * 0.75 + rand() * 0.25,
        });
        addFaces(id, shard);
      });
    });
    crystalShards(300, 75, DEBRIS, rand).forEach((shard, i) => {
      const id = this.pieces.length;
      const y = (rand() - 0.5) * 900;
      this.pieces.push({
        crystal: -1,
        center: new Vector3((rand() - 0.5) * 60, y, 0),
        size: shard.size,
        slot: -1,
        reach: RIFT_RADIUS * (0.8 + rand() * 2.2),
        // Mostly sideways, away from the upright tear.
        side: (rand() < 0.5 ? -1 : 1) * (Math.PI / 2 - (y / 450) * 0.7 + (rand() - 0.5) * 1.2),
        depth: -rand() * 900,
        axis: new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        turns: (rand() - 0.5) * 20,
        // Two in three come out with the second strike, the rest with the third.
        cracked: i % 3 !== 0,
        delay: rand(),
      });
      addFaces(id, shard);
    });
    this.matrices = new DataTexture(new Float32Array(this.pieces.length * 16), 4, this.pieces.length, RGBAFormat, FloatType);
    this.matrices.minFilter = this.matrices.magFilter = NearestFilter;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('part', new Float32BufferAttribute(parts, 3));
    const shardMaterial = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: SHARD_VERTEX,
      fragmentShader: SHARD_FRAGMENT,
      uniforms: { ...shared, shardMatrices: { value: this.matrices } },
      side: DoubleSide,
    });
    const shardMesh = new Mesh(geometry, shardMaterial);
    shardMesh.frustumCulled = false;
    this.scene.add(shardMesh);

    const light = (geometry: BufferGeometry, tint: Vector3) => {
      const material = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: LIGHT_VERTEX,
        fragmentShader: LIGHT_FRAGMENT,
        uniforms: { ...shared, spread: { value: 1 }, shown: { value: 1 }, tint: { value: tint } },
        side: DoubleSide,
      });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      return material;
    };

    // The opening itself: for now plain light, later the world behind. The same rows of
    // points make the slit, the wider tear and the full shape, so each grows into the next.
    const bends = Array.from({ length: 12 }, (_, i) => (i % 2 ? 1 : -1) * (0.4 + rand() * 0.6));
    const bend = (s: number) => {
      const x = s * (bends.length - 1);
      const i = Math.min(Math.floor(x), bends.length - 2);
      return bends[i] + (bends[i + 1] - bends[i]) * (x - i);
    };
    /** The outline's point in a direction, clockwise from up. */
    const outlineAt = (angle: number) => {
      const dx = Math.sin(angle);
      const dy = Math.cos(angle);
      for (let i = 0; i < CORNERS; i++) {
        const [ax, ay] = [outline[i][0], outline[i][1] / TALL];
        const next = outline[(i + 1) % CORNERS];
        const [ex, ey] = [next[0] - ax, next[1] / TALL - ay];
        const det = ex * dy - ey * dx;
        const reach = (ex * ay - ey * ax) / det;
        const s = (dx * ay - dy * ax) / det;
        if (reach > 0 && s >= 0 && s <= 1) return [dx * reach, dy * reach * TALL];
      }
      return [dx * RIFT_RADIUS, dy * RIFT_RADIUS * TALL];
    };
    this.edges = { slit: [], tear: [], portal: [] };
    for (let row = 0; row <= ROWS; row++) {
      const s = row / ROWS;
      const taper = Math.sin(Math.PI * s) ** 0.8;
      for (const side of [-1, 1]) {
        const rough = taper * (0.65 + rand() * 0.5);
        this.edges.slit.push(bend(s) * 26 * taper + side * 24 * rough, 340 * (1 - 2 * s));
        this.edges.tear.push(bend(s) * 62 * taper + side * 88 * rough, 660 * (1 - 2 * s));
        this.edges.portal.push(...outlineAt(side * Math.PI * s));
      }
    }
    const openingGeometry = new BufferGeometry();
    this.openingShape = new Float32BufferAttribute(new Float32Array((ROWS + 1) * 6), 3);
    openingGeometry.setAttribute('position', this.openingShape);
    openingGeometry.setAttribute('along', new Float32BufferAttribute(new Float32Array((ROWS + 1) * 2), 1));
    openingGeometry.setIndex(Array.from({ length: ROWS }, (_, i) => [0, 1, 2, 1, 3, 2].map((k) => i * 2 + k)).flat());
    this.opening = light(openingGeometry, new Vector3(3, 2.8, 2.5));

    // Cracks: jagged ribbons from the centre outward, with branches, thinning to a point.
    const ribbon: number[] = [];
    const along: number[] = [];
    const crack = (x: number, y: number, heading: number, from: number, to: number, width: number) => {
      const steps = Math.max(3, Math.round((to - from) * 14));
      let direction = heading;
      for (let i = 0; i < steps; i++) {
        const s0 = from + ((to - from) * i) / steps;
        const s1 = from + ((to - from) * (i + 1)) / steps;
        direction = heading + (rand() - 0.5) * 1.3;
        const step = (s1 - s0) * RIFT_RADIUS * 2.3;
        const nx = x + Math.sin(direction) * step;
        const ny = y + Math.cos(direction) * step * 1.15;
        const w0 = width * (1 - i / steps);
        const w1 = width * (1 - (i + 1) / steps);
        const px = Math.cos(direction);
        const py = -Math.sin(direction);
        ribbon.push(x - px * w0, y - py * w0, 8, x + px * w0, y + py * w0, 8, nx + px * w1, ny + py * w1, 8);
        ribbon.push(x - px * w0, y - py * w0, 8, nx + px * w1, ny + py * w1, 8, nx - px * w1, ny - py * w1, 8);
        along.push(s0, s0, s1, s0, s1, s1);
        x = nx;
        y = ny;
        if (width > 5 && i > 1 && rand() < 0.3) crack(x, y, heading + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5), s1, Math.min(s1 + 0.35, 1), width * 0.5);
      }
    };
    for (let i = 0; i < 11; i++) crack(0, 0, ((i + rand() * 0.7) / 11) * Math.PI * 2, 0, 0.65 + rand() * 0.35, 9);
    const crackGeometry = new BufferGeometry();
    crackGeometry.setAttribute('position', new Float32BufferAttribute(ribbon, 3));
    crackGeometry.setAttribute('along', new Float32BufferAttribute(along, 1));
    this.cracks = light(crackGeometry, new Vector3(2.4, 0.72, 0.16));
  }

  /**
   * Draws the rift into the target, at twice the given size: the clouds average four of its
   * pixels into each of theirs. since: seconds since each of the three strikes, negative
   * before it.
   */
  render(renderer: WebGLRenderer, since: number[], time: number, width: number, height: number) {
    this.target.setSize(width * 2, height * 2);
    const [first, second, third] = since;

    // Each strike is over almost at once; then the tear only strains, until the next.
    const slit = snap(first / 0.13) * (1 + 0.06 * phase(first, 0, 0.8));
    const tear = snap(second / 0.16) * (1 + 0.05 * phase(second, 0, 0.9));
    const portal = third > 0 ? Math.max(slam(phase(third, 0, 0.34)), 0) : 0;
    /** How hard the crystals shake, in world units: ever harder as the last strike nears. */
    const tremor =
      (first > 0 ? 2.5 + 7 * Math.exp(-first * 7) : 0) +
      (second > 0 ? 6 + 14 * Math.exp(-second * 6) + 9 * phase(second, 0.35, 0.9) : 0);
    const strain = 1 + (Math.sin(time * 71) + Math.sin(time * 43)) * 0.006 * tremor * (1 - Math.min(portal, 1));
    const shape = this.openingShape.array as Float32Array;
    for (let i = 0; i < (ROWS + 1) * 2; i++) {
      for (const axis of [0, 1]) {
        const k = i * 2 + axis;
        const torn = this.edges.slit[k] * slit * (1 - Math.min(tear, 1)) + this.edges.tear[k] * tear;
        shape[i * 3 + axis] = torn * (axis ? 1 : strain) * (1 - portal) + this.edges.portal[k] * portal;
      }
    }
    this.openingShape.needsUpdate = true;
    this.opening.uniforms.shown.value = first > 0 ? 1 : -1;
    // Cracks through the air: a few short ones with the second strike, all of them with the third.
    this.cracks.uniforms.shown.value = second > 0 ? 0.3 * snap(second / 0.2) + 0.06 * phase(second, 0.2, 0.9) + 0.7 * snap(third / 0.3) : -1;

    const turn = time * TURN;
    if (first <= 0 || this.shift === null) this.shift = Math.round(((turn + 0.4) / (Math.PI * 2)) * this.places.length);

    const swell = 1 + 0.03 * snap(first / 0.1) + 0.09 * snap(second / 0.12);
    const shake = (seed: number, amount: number) =>
      new Vector3(Math.sin(time * 83 + seed * 7), Math.sin(time * 97 + seed * 13), Math.sin(time * 61 + seed * 5)).multiplyScalar(amount);
    const poses = this.crystals.map(({ angle, length, tilt, bob }) => {
      const direction = angle + turn;
      const reach = STAR_GAP + length / 2 + Math.sin(time * 0.45 + bob) * 24;
      // The long axis points away from the middle; it leans a little and rolls on itself.
      const rotation = new Quaternion().setFromAxisAngle(Z, -direction + Math.sin(time * 77 + bob * 9) * tremor * 0.003);
      rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt + Math.sin(time * 0.31 + bob * 2) * 0.12));
      rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), time * 0.22 + bob));
      const position = new Vector3(Math.sin(direction) * reach, Math.cos(direction) * reach, 0).add(shake(bob, tremor));
      return { direction, rotation, position };
    });
    // Light gathers in the crystals just before the first strike, and flares with each one.
// At rest they glow faintly, as if breathing.
        const within = 0.24 + 0.07 * Math.sin(time * 0.8) + (first > -0.45 ? 0.55 * phase(first, -0.45, 0) + 0.7 * flare(first, 5) + 0.7 * flare(second, 5) : 0);
    // Seams blaze as each strike lands, then dim, so the tear itself stays the brightest.
    const brightness = 0.5 + 0.5 * Math.max(flare(first, 5), flare(second, 7), flare(third, 7));
    const settled = 1 - 0.25 * phase(third, 0.1, 0.7);

    const matrix = new Matrix4();
    const position = new Vector3();
    const target = new Vector3();
    const rotation = new Quaternion();
    const spin = new Quaternion();
    const scale = new Vector3();
    const count = this.places.length;
    const data = this.matrices.image.data as Float32Array;
    this.pieces.forEach((piece, i) => {
      const pose = piece.crystal >= 0 ? poses[piece.crystal] : null;
      let size = 1;
      if (pose) {
        position.copy(piece.center).multiplyScalar(swell).applyQuaternion(pose.rotation).add(pose.position);
        rotation.copy(pose.rotation);
      } else {
        position.copy(piece.center);
        rotation.identity();
      }
      if (piece.slot >= 0) {
        const place = this.places[(((piece.slot + this.shift!) % count) + count) % count];
        const local = phase(third, piece.delay * 0.05, 0.42 + piece.delay * 0.16);
        position.add(shake(i, tremor * 0.3 * (1 - local)));
        if (local > 0) {
          // Blown outward first, then pulled into the frame.
          position.lerp(place.position, slamFromRest(local));
          position.addScaledVector(piece.axis, Math.sin(Math.PI * local) * 190);
          rotation.slerp(place.rotation, easeOut(local));
          rotation.multiply(spin.setFromAxisAngle(piece.axis, Math.sin(Math.PI * local) * piece.turns * 0.4));
          size = 1 + (place.size / piece.size - 1) * easeOut(local);
        }
      } else {
        // Thrown clear by the second strike, left hanging, and blasted away by the third.
        const start = pose ? second - piece.delay * 0.08 : piece.cracked ? second : third;
        const hang = pose || piece.cracked ? 0.36 * easeOut(phase(start, 0, 0.4)) + 0.05 * phase(start, 0.3, 1) : 0;
        const away = hang + (1 - hang) * easeOut(phase(third, 0, 0.9)) + 0.12 * Math.max(third, 0);
        const direction = (pose ? pose.direction : 0) + piece.side;
        target.set(Math.sin(direction) * piece.reach, Math.cos(direction) * piece.reach * 1.1, piece.depth);
        position.lerp(target, away);
        if (start > 0) position.add(shake(i, tremor * 0.4 * (1 - phase(third, 0, 0.2))));
        rotation.multiply(spin.setFromAxisAngle(piece.axis, piece.turns * away));
        size = pose ? 1 + 0.9 * phase(third, 0, 0.6) : start > 0 ? 0.6 + piece.delay * 0.9 : 0;
      }
      const e = matrix.compose(position, rotation, scale.setScalar(size)).elements;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[i * 16 + row * 4 + column] = e[column * 4 + row];
      const seams = Math.max(piece.cracked ? snap((first - piece.delay * 0.1) / 0.08) : 0, snap(second / 0.08));
      data[i * 16 + 12] = seams * settled * brightness;
      data[i * 16 + 13] = within * settled;
    });
    this.matrices.needsUpdate = true;

    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
  }
}
