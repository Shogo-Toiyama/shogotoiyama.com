import {
  AddEquation, AdditiveBlending, BufferAttribute, BufferGeometry, CustomBlending, DataTexture, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, FloatType, Group, MathUtils, Matrix4, Mesh,
  NearestFilter, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, Quaternion, RGBAFormat, ShaderMaterial, SrcAlphaFactor, Vector3, ZeroFactor,
} from 'three';
import { crystalShards } from '../clouds/crystal';
import { daisHeight } from '../hologram/dais';
import { FALL, path } from './arrival';
import { clamp01, ease, seeded } from './dims';

// The pieces of the crystals that opened the rift. Part of the way down some overtake the visitor, lead
// them on, race ahead to catch them on the deck, and hover about them while they get up. All that time the
// many behind them keep coming down to the middle of the deck, where they circle and wait. Then those that
// caught the visitor glide over to them, and together they become the eight stones in the stage there
// (see hologram/stage.ts). Where each one is depends only on the seconds since the portal.

/** How many lead the way, and how many come after. */
const GUARDS = 46;
const REST = 170;
const COUNT = GUARDS + REST;
/** Points along a piece's tail. */
const TAIL = 11;
/** Seconds since landing: the first guards leave; the first and the last of the rest set out; they begin to go into the stones. */
const LEAVING = 5.9;
const COMING = [-1.6, 7.2];
const JOINING = 7.6;
/** Seconds since the portal when the stones begin to form, how long that takes, and when no piece is left. */
export const FORMING = { at: FALL + 7.5, time: 3.1 };
export const GONE = FALL + 11.6;

interface Piece {
  guard: boolean;
  size: number;
  angle: number;
  reach: number;
  lead: number;
  /** When a guard sets out to overtake the visitor from behind, in seconds since the portal; it is past them about a second later. */
  late: number;
  wave: number;
  way: number;
  /** Its place about the visitor on the deck, and in the stones. */
  ring: Vector3;
  home: Vector3;
  start: number;
  time: number;
  /** When one that came after goes from its circle into the stones. */
  join: number;
  bow: number;
  axis: Vector3;
}

export class Shards {
  /** To be put on the deck, at the spot where the visitor lands. */
  readonly root = new Group();
  /** The light they give: where, on the same terms, and how strong. */
  readonly light = { at: new Vector3(), power: 0 };
  private pieces: Piece[] = [];
  private sizes: number[] = [];
  private matrices = new DataTexture(new Float32Array(COUNT * 16), 4, COUNT, RGBAFormat, FloatType);
  private lines: BufferGeometry;
  private uniforms = { matrices: { value: this.matrices }, veil: { value: 0 }, strength: { value: 1 }, time: { value: 0 } };
  private cushion = { strength: { value: 0 }, time: this.uniforms.time };

  /** `out`: how far the landing is from the tower's axis. `middle`: where the stones are to stand, from the landing. */
  constructor(private out: number, private middle: Vector3) {
    const rand = seeded(97);
    this.matrices.minFilter = this.matrices.magFilter = NearestFilter;
    const position: number[] = [];
    const normal: number[] = [];
    const part: number[] = [];
    while (this.sizes.length < COUNT) {
      for (const { size, faces } of crystalShards(1, 0.17 + rand() * 0.06, 28, rand)) {
        const id = this.sizes.length;
        if (id >= COUNT) break;
        this.sizes.push(size);
        for (const face of faces) {
          const middle_ = face.points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(face.points.length);
          face.points.forEach((a, k) => {
            position.push(...middle_.toArray(), ...a.toArray(), ...face.points[(k + 1) % face.points.length].toArray());
            for (const rim of [0, 1, 1]) {
              normal.push(...face.normal.toArray());
              part.push(id, face.inner, rim);
            }
          });
        }
      }
    }
    for (let i = 0; i < COUNT; i++) {
      const guard = i < GUARDS;
      const angle = guard ? i * 2.39996 + rand() * 0.6 : rand() * Math.PI * 2;
      const about = ((i + 0.5 * rand()) / GUARDS) * Math.PI * 2 * 3;
      const far = 1.8 + rand() * 2.1;
      const [turn, place] = [Math.floor(rand() * 8) * (Math.PI / 4), 0.85 + rand()];
      const start = guard ? LEAVING + rand() * 0.9 : MathUtils.lerp(COMING[0], COMING[1], (i - GUARDS + rand()) / REST);
      const time = guard ? 1.8 + rand() * 0.5 : 2.7 + rand() * 0.8;
      this.pieces.push({
        guard,
        size: guard ? 0.2 + 0.26 * rand() ** 1.6 : 0.12 + 0.2 * rand() ** 2,
        angle,
        reach: guard ? 3.8 + rand() * 7.5 : 3 + rand() * 14,
        lead: guard ? 9 + rand() * 24 : 48 + rand() * 80,
        late: 1.1 + 1.9 * rand() ** 0.7,
        wave: rand() * 20,
        way: rand() < 0.5 ? -1 : 1,
        ring: new Vector3(-0.7 + Math.cos(about) * far, 0.22 + rand() * 0.95, Math.sin(about) * far),
        home: new Vector3(middle.x + Math.cos(turn) * place, daisHeight(place, 0) + 0.1 * rand(), middle.z + Math.sin(turn) * place),
        start,
        time,
        join: Math.max(start + time - 0.5, JOINING + rand() * 1.9),
        bow: (rand() - 0.5) * 7,
        axis: new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
      });
    }

    const stones = new BufferGeometry();
    stones.setAttribute('position', new Float32BufferAttribute(position, 3));
    stones.setAttribute('normal', new Float32BufferAttribute(normal, 3));
    stones.setAttribute('part', new Float32BufferAttribute(part, 3));
    // Glass lit from within, like the stones they make. In the great cloud only their light comes through.
    // They leave the picture's alpha empty, which keeps the wind from smearing what flies along (see lens.ts).
    const body = new Mesh(stones, new ShaderMaterial({
      uniforms: this.uniforms, side: DoubleSide, transparent: true,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      depthWrite: true,
      vertexShader: /* glsl */ `
        attribute vec3 part;
        uniform highp sampler2D matrices;
        varying vec3 facing, world;
        varying vec2 surface;
        void main() {
          int id = int(part.x + 0.5);
          mat3x4 rows = mat3x4(texelFetch(matrices, ivec2(0, id), 0), texelFetch(matrices, ivec2(1, id), 0), texelFetch(matrices, ivec2(2, id), 0));
          world = (modelMatrix * vec4(vec4(position, 1.0) * rows, 1.0)).xyz;
          facing = mat3(modelMatrix) * (vec4(normal, 0.0) * rows);
          surface = part.yz;
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float veil, strength;
        varying vec3 facing, world;
        varying vec2 surface;
        void main() {
          vec3 to = cameraPosition - world;
          float far = length(to);
          vec3 v = to / far;
          vec3 n = normalize(facing);
          if (dot(n, v) < 0.0) n = -n;
          float tone = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.8, 0.5)));
          float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
          float through = 0.5 + 0.5 * sin(dot(refract(-v, n, 0.7), vec3(5.0, 7.0, 3.0)));
          float glint = pow(max(dot(reflect(-v, n), normalize(vec3(-0.45, 0.7, 0.5))), 0.0), 24.0);
          vec3 color = mix(vec3(0.16, 0.03, 0.05), vec3(0.85, 0.22, 0.06), smoothstep(0.1, 0.9, tone));
          color += vec3(0.9, 0.34, 0.08) * (through * through * 0.6 + rim * 0.7) + vec3(1.0, 0.85, 0.7) * glint * 1.4;
          // Multisampling carries it a little past 1 on small faces, and a power of that would blaze.
          float edge = clamp(surface.y, 0.0, 1.0);
          color += vec3(2.0, 0.62, 0.13) * (0.22 * surface.x + 0.35 * edge * edge * through + 1.1 * pow(edge, 12.0)) * strength;
          gl_FragColor = vec4(color, exp(-far * veil));
        }`,
    }));
    body.renderOrder = 60;

    // Tails, and a soft glow about each piece, as one mesh that is laid out afresh for every picture.
    const each = TAIL * 2 + 4;
    const kinds = new Float32Array(COUNT * each * 3);
    const index: number[] = [];
    for (let i = 0; i < COUNT; i++) {
      const first = i * each;
      for (let k = 0; k < TAIL; k++) {
        kinds.set([-1, k / (TAIL - 1), 0, 1, k / (TAIL - 1), 0], (first + k * 2) * 3);
        if (k < TAIL - 1) index.push(...[0, 1, 2, 1, 3, 2].map((c) => first + k * 2 + c));
      }
      const glow = first + TAIL * 2;
      kinds.set([-1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1], glow * 3);
      index.push(...[0, 1, 2, 1, 3, 2].map((c) => glow + c));
    }
    this.lines = new BufferGeometry();
    this.lines.setAttribute('position', new BufferAttribute(new Float32Array(COUNT * each * 3), 3).setUsage(DynamicDrawUsage));
    this.lines.setAttribute('bright', new BufferAttribute(new Float32Array(COUNT * each), 1).setUsage(DynamicDrawUsage));
    this.lines.setAttribute('kind', new BufferAttribute(kinds, 3));
    this.lines.setIndex(index);
    const tails = new Mesh(this.lines, new ShaderMaterial({
      uniforms: this.uniforms, side: DoubleSide, transparent: true, depthWrite: false,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
      vertexShader: /* glsl */ `
        attribute vec3 kind;
        attribute float bright;
        varying vec3 at;
        varying float light, far;
        void main() {
          at = kind;
          light = bright;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          far = length(view.xyz);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform float veil, strength;
        varying vec3 at;
        varying float light, far;
        void main() {
          float shape;
          if (at.z > 0.5) shape = 0.22 * pow(max(1.0 - length(at.xy), 0.0), 2.4);
          else {
            // A bright thread in a softer sheath, thinning out behind.
            float gone = 1.0 - at.y;
            shape = gone * gone * (0.30 * exp(-at.x * at.x * 5.0) + 0.85 * exp(-at.x * at.x * 60.0)) * (1.0 - at.x * at.x);
          }
          // Not a wall of light where one passes the eye.
          float close = smoothstep(0.5, 4.0, far);
          gl_FragColor = vec4(mix(vec3(1.0, 0.30, 0.05), vec3(1.0, 0.62, 0.30), shape) * shape * light * strength * close * exp(-far * veil * 0.6), 0.0);
        }`,
    }));
    tails.renderOrder = 61;

    // The light they catch the visitor on.
    const pad = new Mesh(new PlaneGeometry(18, 18).rotateX(-Math.PI / 2), new ShaderMaterial({
      uniforms: this.cushion, transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: 'varying vec2 at; void main() { at = position.xz / 9.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float strength, time;
        varying vec2 at;
        void main() {
          float r = length(at);
          float ring = exp(-pow((r - 0.38) / 0.035, 2.0)) + 0.4 * exp(-pow((r - 0.55) / 0.02, 2.0));
          float beat = 0.9 + 0.1 * sin(time * 2.4);
          gl_FragColor = vec4(vec3(1.0, 0.38, 0.09) * strength * beat * (0.9 * exp(-r * r * 9.0) + 0.7 * ring) * (1.0 - smoothstep(0.7, 1.0, r)), 1.0);
        }`,
    }));
    pad.position.set(-0.7, 0.03, 0);
    pad.renderOrder = 3;
    this.root.add(body, tails, pad);
    for (const mesh of [body, tails, pad]) {
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
    }
  }

  /** Where a piece is, `t` seconds after the portal. */
  private place(p: Piece, t: number, to: Vector3): Vector3 {
    const s = t - FALL;
    if (!p.guard) {
      const u = clamp01((s - p.start) / p.time);
      const near = 1 - (1 - u) ** 2.3;
      const wide = p.reach * (1 - u) ** 1.3;
      // Down in a widening turn, which goes over into a slow circle about the middle.
      const angle = p.angle + 1.6 * near + 0.55 * s;
      const about = wide + 0.8 + 0.9 * Math.abs(Math.sin(p.wave));
      const high = 0.25 + 0.75 * Math.abs(Math.cos(p.wave * 1.7)) + 0.08 * Math.sin(s * 1.1 + p.wave);
      to.set(this.middle.x + Math.cos(angle) * about, this.middle.y + high + p.lead * (1 - near), this.middle.z + Math.sin(angle) * about);
      return to.lerp(p.home, ease(clamp01((s - p.join) / 1.1)));
    }
    const held = ease(clamp01((t - (FALL - 1.15 - 0.15 * Math.sin(p.wave))) / 0.95));
    to.copy(p.ring);
    to.y += 0.05 * Math.sin(t * 1.3 + p.wave) + 0.3 * MathUtils.smoothstep(s, 3.6, 5.4);
    if (held < 1) {
      // Out of sight above the visitor at first, then past them, one after another, and on down before them in wide easy bends.
      const [x, y, z] = path(t, this.out);
      const lead = MathUtils.lerp(-26, p.lead, ease(clamp01((t - p.late) / 1.7))) + 1.6 * Math.sin(t * 1.1 + p.wave * 3);
      const angle = p.angle + p.way * 0.26 * t + 0.35 * Math.sin(t * 0.9 + p.wave);
      const wide = p.reach * (1 + 0.2 * Math.sin(t * 1.2 + p.wave * 2));
      const way = new Vector3(x + Math.cos(angle) * wide, Math.max(y - lead, p.ring.y), z + Math.sin(angle) * wide);
      to.lerpVectors(way, to, held);
    }
    const gone = ease(clamp01((s - p.start) / p.time));
    if (gone > 0) {
      to.lerp(p.home, gone);
      to.z += Math.sin(Math.PI * gone) * p.bow * 0.5;
      to.y += Math.sin(Math.PI * gone) * 0.7;
    }
    return to;
  }

  private grown(p: Piece, t: number): number {
    const u = (t - FALL - p.start) / p.time;
    if (!p.guard) return p.size * MathUtils.smoothstep(u, 0, 0.12) * (1 - MathUtils.smoothstep(t - FALL - p.join, 0.75, 1.1));
    if (u >= 1) return 0;
    const landed = MathUtils.lerp(1, 0.42, MathUtils.smoothstep(t, FALL - 1, FALL - 0.2));
    return p.size * landed * (1 - MathUtils.smoothstep(u, 0.84, 1));
  }

  /** `eye` is on the same terms as `root`; `veil` how thick the cloud is about it; `strength` fades them all out. */
  update(t: number, eye: Vector3, veil: number, strength: number) {
    const s = t - FALL;
    this.root.visible = t < GONE && strength > 0;
    const gathered = MathUtils.smoothstep(s, 6.4, 8.8);
    this.light.at.set(-0.7, 1.1, 0).lerp(new Vector3(this.middle.x, 1.6, this.middle.z), gathered);
    const caught = MathUtils.smoothstep(t, FALL - 0.8, FALL);
    const pad = s < 0 ? 1.6 * caught * caught : (0.3 + 1.3 * Math.exp(-s * 2.2)) * (1 - MathUtils.smoothstep(s, LEAVING, LEAVING + 1.3));
    this.light.power = (s < 0 ? 32 * caught * caught : MathUtils.lerp(11 + 21 * Math.exp(-s * 2.2), 7.5, gathered)) * strength;
    if (!this.root.visible) return;
    this.cushion.strength.value = pad * strength;
    Object.assign(this.uniforms.veil, { value: veil });
    this.uniforms.strength.value = strength;
    this.uniforms.time.value = t;

    const data = this.matrices.image.data as Float32Array;
    const line = this.lines.attributes.position as BufferAttribute;
    const bright = this.lines.attributes.bright as BufferAttribute;
    const each = TAIL * 2 + 4;
    /** Seconds of its way that a tail shows. */
    const span = t < FALL ? 0.12 : 0.42;
    const [here, back, was, along, side, up, m] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Matrix4()];
    const turn = new Quaternion();
    this.pieces.forEach((p, i) => {
      const size = this.grown(p, t) * strength;
      const first = i * each;
      this.place(p, t, here);
      turn.setFromAxisAngle(p.axis, p.wave + t * (1.1 + 0.9 * Math.sin(p.wave)) * p.way);
      m.makeRotationFromQuaternion(turn).scale(side.setScalar(size / this.sizes[i])).setPosition(here);
      const e = m.elements;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[i * 16 + row * 4 + column] = e[column * 4 + row];
      if (size === 0) {
        for (let k = 0; k < each; k++) line.setXYZ(first + k, 0, -1000, 0);
        return;
      }
      was.copy(here);
      let long = 0;
      for (let k = 0; k < TAIL; k++) {
        if (k) this.place(p, t - (span * k) / (TAIL - 1), back);
        else back.copy(here);
        if (k) {
          along.subVectors(back, was);
          long += along.length();
        } else along.subVectors(this.place(p, t - span / (TAIL - 1), side), here);
        side.crossVectors(along, up.subVectors(eye, back));
        const across = side.length();
        side.multiplyScalar(across > 1e-6 ? (size * 0.62 * (1 - (0.75 * k) / (TAIL - 1))) / across : 0);
        line.setXYZ(first + k * 2, back.x - side.x, back.y - side.y, back.z - side.z);
        line.setXYZ(first + k * 2 + 1, back.x + side.x, back.y + side.y, back.z + side.z);
        was.copy(back);
      }
      // One that hangs still has none.
      const shown = 1.5 * MathUtils.smoothstep(long, 0.15, 2.5);
      for (let k = 0; k < TAIL * 2; k++) bright.setX(first + k, shown);
      along.subVectors(eye, here).normalize();
      side.crossVectors(along, up.set(0, 0, 1)).normalize().multiplyScalar(size * 4.5);
      up.crossVectors(side, along);
      for (let k = 0; k < 4; k++) {
        const [a, b] = [k % 2 ? 1 : -1, k > 1 ? 1 : -1];
        line.setXYZ(first + TAIL * 2 + k, here.x + side.x * a + up.x * b, here.y + side.y * a + up.y * b, here.z + side.z * a + up.z * b);
        bright.setX(first + TAIL * 2 + k, 1);
      }
    });
    this.matrices.needsUpdate = line.needsUpdate = bright.needsUpdate = true;
  }
}
