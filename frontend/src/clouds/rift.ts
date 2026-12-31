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
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type WebGLRenderer,
} from 'three';
import { crystalShards, type Shard } from './crystal';
import type { Vec3 } from './route';

// The rift. At rest it is eight slender crystals of very different sizes, set unevenly about
// an empty middle. Something beats there: it lights the cracks nearest to it and runs out along them,
// and now and then it discharges from stone to stone across the middle. Then space gives way in three strikes, each held for a moment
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
const CRYSTALS = [650, 470, 300, 390, 610, 530, 280, 430];
/** How far each stands from its even place round the star, in degrees. */
const ASKEW = [9, 4, -13, 6, 14, -4, -15, -3];
/** How stout each is, and how much further out or in it stands. */
const STOUT = [1.12, 0.85, 1.5, 1.2, 0.95, 0.8, 1.35, 1.1];
const OUT = [0, -20, 90, 15, -30, 25, 120, -10];
const PIECES = 28;
/** Small fragments thrown out of the tear itself. */
const DEBRIS = 90;
/** Rows of points down each side of the opening. */
const ROWS = 64;
/** How far from the middle of the star the crystals start. */
const STAR_GAP = 170;
/** Of each crystal's shards, the share that makes the frame; the others break off first. */
const FRAME_SHARE = 0.55;
/** The star does not go round, which would look like waiting; it only leans a little, to and fro, in radians. */
const LEAN = 0.07;
/** Discharges that can be under way at once: at rest, and just before the first strike. */
const BOLTS = [2, 4];
/** Each is a line of this many points, with two branches of so many. */
const BOLT_POINTS = 17;
const BRANCH_POINTS = 5;
/** Room for the points of all of them; flight.ts tells composite.frag. */
export const MOST_POINTS = BOLTS[1] * (BOLT_POINTS + 2 * BRANCH_POINTS);

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const phase = (x: number, from: number, to: number) => clamp01((x - from) / (to - from));
const easeOut = (x: number) => 1 - (1 - x) ** 3;
/** Runs a little past 1 and settles back: plates slam into place. */
const slam = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;

/** The beat of the light in the middle, 0 to 1: a push and a softer one after it. */
export const pulse = (time: number) => {
  const u = (time / 2.6) % 1;
  return Math.exp(-(((u - 0.18) / 0.10) ** 2)) + 0.55 * Math.exp(-(((u - 0.46) / 0.14) ** 2));
};
/** Some number from 0 to 1, always the same for the same n. */
const chance = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

/** From 0 to 1 almost at once, as something giving way. */
export const snap = (x: number) => 1 - (1 - clamp01(x)) ** 4;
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
uniform vec2 viewShift;
uniform mat4 riftMatrix;
/** From the whole picture to the part of it that is drawn. */
uniform vec4 windowMap;
vec4 project(vec3 world) {
  vec3 v = (world - viewOrigin) * cameraBasis;
  return vec4((v.xy / viewScale - viewShift * v.z) * windowMap.xy + windowMap.zw * v.z, v.z * 1.0001 - 2.0, v.z);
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
  color += light.y * vec3(1.5, 0.26, 0.02) * (0.4 + 0.6 * through);
  color += vec3(1.3, 0.36, 0.08) * heat * 0.28 * max(dot(n, normalize(center - world)), 0.0);
  // Hot glass is deep amber in the middle of a face and molten along its edges.
  color = mix(color, color * vec3(0.95, 0.36, 0.16), min(max(heat, light.y * 1.2), 1.0));
  float edge = surface.y;
  color += vec3(2.0, 0.60, 0.12) * heat * (0.10 * surface.x + 0.30 * edge * edge * through + 1.25 * pow(edge, 14.0));
  // The light within is hottest where a facet is seen straight on, deep orange at a slant.
  float straight = max(dot(n, v), 0.0);
  color += light.y * vec3(1.5, 0.42, 0.04) * pow(straight, 5.0) * through;
  color = mix(color, vec3(0.86, 0.45, 0.32), 1.0 - exp(-t / 45000.0));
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
precision highp sampler3D;
uniform vec3 viewOrigin;
uniform float shown;
uniform float lit;
uniform float time;
uniform sampler3D billows;
in vec3 world;
in float reveal;
out vec4 outputColor;
void main() {
  if (reveal > shown) discard;
  // Blinding when it tears; then the eye gets used to it, and there are the clouds of the other side: the
  // great cloud over the tower, seen in three depths that slide over one another as the camera comes near.
  vec3 way = normalize(world - viewOrigin);
  float relief = 0.0;
  float share = 0.5;
  float far = 260.0;
  for (int i = 0; i < 3; i++) {
    vec3 p = world + way * far;
    p.y += time * 40.0;
    float puff = texture(billows, p / (far * 3.4) + float(i) * 0.37).r * 0.68 + texture(billows, p / (far * 1.15) + float(i) * 0.61).r * 0.32;
    relief += share * smoothstep(0.22, 0.78, puff);
    share *= 0.6;
    far *= 2.5;
  }
  vec3 hue = mix(vec3(0.80, 0.56, 0.95), vec3(1.0, 0.52, 0.52), smoothstep(0.3, 0.7, texture(billows, (world + way * 1500.0) / 5200.0).r));
  vec3 cloud = mix(hue * 0.42, vec3(1.0, 0.80, 0.80), smoothstep(0.15, 1.0, relief));
  outputColor = vec4(mix(cloud, vec3(3.0, 2.8, 2.5), lit), length(world - viewOrigin));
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
  /** The picture of it: one as large as the whole picture for when it breaks, and until then a small one round the star. */
  private readonly targets = [0, 1].map(
    () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter }),
  );
  /** The one last drawn, and which part of the picture it shows, in the picture's pixels: left, bottom, width, height. */
  readonly layer = { value: this.targets[0].texture };
  readonly window = { value: new Vector4(0, 0, 1, 1) };
  private readonly windowMap = { value: new Vector4(1, 1, 0, 0) };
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
  /** The discharges, as points on the rift's plane: x, y and how bright, below 0 where a new line begins. */
  readonly bolts = Array.from({ length: MOST_POINTS }, () => new Vector3());
  boltPoints = 0;
  /** How much light they give off in all, and at each stone. */
  spark = 0;
  private readonly struck = CRYSTALS.map(() => 0);

  /**
   * @param center where the camera passes through
   * @param forward the direction it passes through in
   * @param view the clouds' viewOrigin, cameraBasis, viewScale and viewShift uniforms, shared
   */
  constructor(center: Vec3, forward: Vec3, view: Record<string, IUniform>) {
    const f = new Vector3(...forward).normalize();
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), f).normalize();
    const up = new Vector3().crossVectors(f, right);
    const shared = { ...view, windowMap: this.windowMap, riftMatrix: { value: new Matrix4().makeBasis(right, up, f).setPosition(...center) } };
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
      const angle = ((c + (rand() - 0.5) * 0.25) / CRYSTALS.length) * Math.PI * 2 + (ASKEW[c] * Math.PI) / 180;
      this.crystals.push({ angle, length, tilt: (rand() - 0.5) * 1.1, bob: rand() * 6 });
      const cut = crystalShards(length, length * (0.115 + rand() * 0.02) * STOUT[c], PIECES, rand);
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

    const light = (geometry: BufferGeometry) => {
      const material = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: LIGHT_VERTEX,
        fragmentShader: LIGHT_FRAGMENT,
        uniforms: { ...shared, spread: { value: 1 }, shown: { value: 1 }, lit: { value: 1 }, time: { value: 0 } },
        side: DoubleSide,
      });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      return material;
    };

    // The opening itself. The same rows of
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
    this.opening = light(openingGeometry);
  }

  /**
   * Draws the rift into the target, at twice the given size: the clouds average four of its
   * pixels into each of theirs. since: seconds since each of the three strikes, negative
   * before it. around: the part of the picture it is sure to lie in, as `window`; none for all of it.
   */
  render(renderer: WebGLRenderer, since: number[], time: number, width: number, height: number, around: Vector4 | null = null) {
    const target = this.targets[around ? 1 : 0];
    const { x, y, z: wide, w: high } = around ?? new Vector4(0, 0, width, height);
    this.window.value.set(x, y, wide, high);
    this.windowMap.value.set(width / wide, height / high, (width - 2 * x) / wide - 1, (height - 2 * y) / high - 1);
    this.layer.value = target.texture;
    target.setSize(wide * 2, high * 2);
    const [first, second, third] = since;

    // Each strike is over almost at once; then the tear only strains, until the next.
    /** The light gathering before the first strike. */
    const charge = phase(first, -1.7, 0);
    const beat = pulse(time);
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
    this.opening.uniforms.lit.value = third > 0 ? 0.04 + 0.96 * Math.exp(-third * 4.5) : 1;
    this.opening.uniforms.time.value = Math.max(third, 0);

    const turn = LEAN * Math.sin(time * 0.23);
    if (first <= 0 || this.shift === null) this.shift = Math.round(((turn + 0.4) / (Math.PI * 2)) * this.places.length);

    const swell = 1 + 0.03 * snap(first / 0.1) + 0.09 * snap(second / 0.12);
    const shake = (seed: number, amount: number) =>
      new Vector3(Math.sin(time * 83 + seed * 7), Math.sin(time * 97 + seed * 13), Math.sin(time * 61 + seed * 5)).multiplyScalar(amount);
    const poses = this.crystals.map(({ angle, length, tilt, bob }, c) => {
      const direction = angle + turn;
      const reach = STAR_GAP + OUT[c] + length / 2 + Math.sin(time * 0.45 + bob) * 14;
      // The long axis points away from the middle; it leans a little and rolls on itself.
      const rotation = new Quaternion().setFromAxisAngle(Z, -direction + Math.sin(time * 77 + bob * 9) * tremor * 0.003);
      rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt + Math.sin(time * 0.31 + bob * 2) * 0.12));
      rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.sin(time * 0.17 + bob) * 0.5 + bob));
      const position = new Vector3(Math.sin(direction) * reach, Math.cos(direction) * reach, 0).add(shake(bob, tremor));
      return { direction, rotation, position };
    });
    this.discharge(poses, time, charge, first > 0);
    // Light gathers in the crystals just before the first strike, and flares with each one.
    // They glow from the start, with the beat.
    const within = 0.62 + 0.10 * beat + (first > -0.45 ? 0.15 * phase(first, -0.45, 0) + 0.7 * flare(first, 5) + 0.7 * flare(second, 5) : 0);
    // Seams blaze as each strike lands, then dim, so the tear itself stays the brightest.
    const brightness = 0.5 + 0.5 * Math.max(flare(first, 5), flare(second, 7), flare(third, 7));
    const settled = 1 - 0.25 * phase(third, 0.1, 0.7);

    const matrix = new Matrix4();
    const position = new Vector3();
    const thrown = new Vector3();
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
        thrown.set(Math.sin(direction) * piece.reach, Math.cos(direction) * piece.reach * 1.1, piece.depth);
        position.lerp(thrown, away);
        if (start > 0) position.add(shake(i, tremor * 0.4 * (1 - phase(third, 0, 0.2))));
        rotation.multiply(spin.setFromAxisAngle(piece.axis, piece.turns * away));
        size = pose ? 1 + 0.9 * phase(third, 0, 0.6) : start > 0 ? 0.6 + piece.delay * 0.9 : 0;
      }
      const e = matrix.compose(position, rotation, scale.setScalar(size)).elements;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[i * 16 + row * 4 + column] = e[column * 4 + row];
      const seams = Math.max(piece.cracked ? snap((first - piece.delay * 0.1) / 0.08) : 0, snap(second / 0.08));
      // At rest the cracks nearest the middle glow, and with some beats the light runs out along a stone.
      let glow = 0;
      if (pose && first <= 0) {
        const out = clamp01(piece.center.y / CRYSTALS[piece.crystal] + 0.5);
        const turnOf = Math.floor(time / 2.6) * 8 + piece.crystal;
        const front = ((time / 2.6) % 1) * 1.9 - 0.25;
        const runs = chance(turnOf) < 0.4 ? Math.exp(-(((out - front) / 0.16) ** 2)) : 0;
        glow = Math.min((1 - out) ** 2.2 * (0.5 + 0.3 * beat) + runs * 0.6 * (1 - 0.5 * out) + this.struck[piece.crystal] * 0.9 * (1 - out) + charge * charge * (1 - 0.6 * out), 1);
      }
      data[i * 16 + 12] = Math.max(seams * settled * brightness, glow);
      data[i * 16 + 13] = within * settled;
    });
    this.matrices.needsUpdate = true;

    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
  }

  dispose() {
    for (const target of this.targets) target.dispose();
  }

  /**
   * Discharges between the stones, mostly right across the middle. Each strikes, dies away within a few
   * hundredths of a second and strikes again a few times along nearly the same way, as real ones do. They come
   * here and there, never in turn round the star, which would look like waiting.
   */
  private discharge(poses: { direction: number; position: Vector3 }[], time: number, charge: number, over: boolean) {
    this.boltPoints = 0;
    this.spark = 0;
    this.struck.fill(0);
    if (over) return;
    /** A point on a stone: 0 at its inner end, 1 at its tip. */
    const on = (c: number, share: number): [number, number] => {
      const { direction, position } = poses[c];
      const y = (share - 0.5) * CRYSTALS[c];
      return [position.x + Math.sin(direction) * y, position.y + Math.cos(direction) * y];
    };
    /** A ragged line: the middle of every stretch is pushed aside, by less and less. */
    const line = (from: [number, number], to: [number, number], points: number, ragged: number, seed: number, moving: number, bright: number, end: number) => {
      const xs = new Array<number>(points);
      const ys = new Array<number>(points);
      [xs[0], ys[0]] = from;
      [xs[points - 1], ys[points - 1]] = to;
      for (let step = points - 1, level = 0; step > 1; step /= 2, level++) {
        for (let i = step / 2; i < points; i += step) {
          const [a, b] = [i - step / 2, i + step / 2];
          const [dx, dy] = [xs[b] - xs[a], ys[b] - ys[a]];
          // The large bends stay from one strike to the next, the small ones do not.
          const push = (chance((level < 2 ? seed : moving) + i * 0.713 + level * 5.31) - 0.5) * 2 * ragged;
          xs[i] = (xs[a] + xs[b]) / 2 - dy * push;
          ys[i] = (ys[a] + ys[b]) / 2 + dx * push;
        }
      }
      for (let i = 0; i < points; i++) {
        const b = bright * (1 + (end - 1) * (i / (points - 1))) * (0.7 + 0.6 * chance(moving + i * 1.31));
        this.bolts[this.boltPoints++].set(xs[i], ys[i], i ? b : -b - 1e-4);
      }
      return (i: number): [number, number] => [xs[i], ys[i]];
    };
    for (let k = 0; k < BOLTS[1]; k++) {
      const eager = k >= BOLTS[0];
      const round = eager ? 0.52 + k * 0.07 : 2.9 + k * 1.9;
      const n = Math.floor(time / round);
      const key = k * 97 + n;
      if (eager && chance(key + 0.5) > charge * 1.3) continue;
      const since = time - n * round - chance(key) * (round - 0.5);
      if (since < 0 || since > 0.5) continue;
      let strength = 0;
      let strike = 0;
      for (let s = 0, at = 0; s < 4; s++) {
        if (since >= at) {
          strength += (s ? 0.35 + 0.65 * chance(key + s * 0.17) : 1) * Math.exp(-(since - at) / 0.032);
          strike = s;
        }
        at += 0.05 + 0.10 * chance(key + s * 0.29);
      }
      if (strength < 0.02) continue;
      const a = Math.floor(chance(key + 0.1) * poses.length);
      const across = chance(key + 0.3) < 0.8 ? 3 + Math.floor(chance(key + 0.2) * 3) : 1;
      const b = (a + across) % poses.length;
      const moving = key * 31 + strike * 7;
      const at = line(on(a, 0.02 + 0.06 * chance(key + 0.4)), on(b, 0.02 + 0.06 * chance(key + 0.6)), BOLT_POINTS, 0.17, key * 13, moving, strength, 1);
      for (const [i, sign] of [[4 + Math.floor(chance(key + 0.8) * 4), 1], [9 + Math.floor(chance(key + 0.9) * 4), -1]]) {
        const [x, y] = at(i);
        const [nx, ny] = at(i + 2);
        const reach = 1.2 + 1.6 * chance(moving + i);
        const [dx, dy] = [nx - x, ny - y];
        line([x, y], [x + (dx - dy * sign * 0.9) * reach, y + (dy + dx * sign * 0.9) * reach], BRANCH_POINTS, 0.2, key * 17 + i, moving + 3, strength * 0.4, 0);
      }
      this.spark += strength * (across > 1 ? 1 : 0.4);
      this.struck[a] += strength;
      this.struck[b] += strength;
    }
  }
}
