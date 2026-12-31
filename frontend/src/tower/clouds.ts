import {
  CustomBlending, Data3DTexture, GLSL3, HalfFloatType, LinearFilter, MathUtils, Matrix4, Mesh, NoBlending, OneFactor, OrthographicCamera, PlaneGeometry, RGBAFormat,
  Scene, ShaderMaterial, SrcAlphaFactor, UnsignedByteType, Vector2, Vector3, Vector4, WebGL3DRenderTarget, WebGLRenderTarget, ZeroFactor, Frustum, Box3,
  type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { billows } from '../clouds/noise';
import { air, airGLSL } from './air';
import { glow } from './detail';
import type { Dims } from './dims';

// The one great cloud over the tower: a real volume, seen by walking rays through it. Its shape and how
// the sun and the sky reach into it are worked out once, into a 3D texture; each frame only adds the
// fine billows. It is drawn small, as it is soft, and laid into the picture in two parts: what lies
// beyond the tower goes in behind everything, what lies before it goes over, at its own depth.

/** Voxels of the baked shape. */
const GRID = [160, 72, 160] as const;
/** Distances to the cloud's skin are kept up to this far, in metres. */
const REACH = 44;

const flatVertex = /* glsl */ `
out vec2 at;
void main() {
  at = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

/** The same for only a part of the picture: left, bottom, right and top, 0 to 1. */
const partVertex = /* glsl */ `
uniform vec4 part;
out vec2 at;
void main() {
  at = mix(part.xy, part.zw, position.xy * 0.5 + 0.5);
  gl_Position = vec4(at * 2.0 - 1.0, 1.0, 1.0);
}`;

const bakeHead = /* glsl */ `
uniform float layer;
uniform vec3 grid;
uniform vec3 boxMin;
uniform vec3 boxSize;
uniform float wide;
layout(location = 0) out vec4 made;
vec3 place() { return boxMin + vec3(gl_FragCoord.xy, layer + 0.5) / grid * boxSize; }
`;

/** Turns the noise's pointed bumps into balls of the same height on average. */
const roundGLSL = 'float round_(float b) { return 1.0 - (1.0 - b) * (1.0 - b) * 1.15 - 0.20; }';

const shapeGLSL = /* glsl */ `
${bakeHead}
uniform highp sampler3D billows;
uniform float puff;
${roundGLSL}
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
mat2 turn(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
/** Metres inside the cloud's skin; below zero outside it. Heights are from the cloud's base. */
float inside(vec3 p) {
  float r = length(p.xz);
  float t = r / wide;
  // Everything is wound about the tower, more so further in.
  vec3 q = p;
  q.xz = turn(1.1 * log((r + 40.0) / wide)) * p.xz;
  float heaps = texture(billows, q / vec3(430.0, 360.0, 430.0) + vec3(0.13, 0.4, 0.71)).r;
  float lumps = texture(billows, q.zyx / 170.0 + 0.37).r;
  float knots = texture(billows, q.yxz / 78.0 + 0.11).r;
  // Puffier: each lump a full round ball, with a tight crease to the next.
  float full = clamp(puff - 1.0, 0.0, 1.0);
  lumps = mix(lumps, round_(lumps), full);
  knots = mix(knots, round_(knots), full);
  float under = wide * 0.30 * pow(t, 1.45);
  float roof = wide * (0.24 + 0.46 * sqrt(max(0.0, 1.0 - t * t)));
  // Towers of cloud of different heights stand on it.
  roof += wide * 0.30 * (heaps - 0.52) * (1.0 - 0.6 * t);
  float low = p.y - under;
  // Three arms wind in to the tower along the underside.
  float angle = atan(p.z, p.x);
  float arms = 0.5 + 0.5 * cos(3.0 * angle + 4.2 * log(r + 12.0));
  low += (arms - 0.62) * 26.0 * smoothstep(18.0, 70.0, r) * smoothstep(1.05, 0.5, t);
  float d = smin(low * 0.8, (roof - p.y) * 0.75, 30.0);
  d = smin(d, (1.02 - t) * wide * 0.8, 40.0);
  float calm = min(puff, 1.0);
  float swell = (heaps - 0.5) * 62.0 + (lumps - 0.5) * (14.0 + 26.0 * calm + 16.0 * full) + (knots - 0.5) * (3.0 + 12.0 * calm + 9.0 * full);
  // Lumps swell out of the body; they do not hang about on their own beside it.
  d += swell > 0.0 ? swell * smoothstep(-30.0, -4.0, d) : swell;
  // Open in the middle, narrow, all the way up: the beam goes through it and out of the top.
  float hole = mix(33.0, 13.0, smoothstep(0.0, wide * 0.30, p.y)) + 26.0 * smoothstep(wide * 0.34, wide * 0.72, p.y);
  d = smin(d, r - hole + (knots - 0.5) * 9.0, 14.0);
  // From its rim a thin funnel is drawn down into the tower.
  float down = clamp((p.y + 16.0) / 52.0, 0.0, 1.0);
  float wall = 5.0 - abs(r - mix(13.0, 40.0, down * down * (1.6 - 0.6 * down)));
  if (p.y > -16.0 && p.y < 44.0) d = max(d, min(wall, min(p.y + 16.0, 44.0 - p.y)));
  return d;
}
void main() { made = vec4(clamp(inside(place()) / ${REACH}.0 * 0.5 + 0.5, 0.0, 1.0), 0.0, 0.0, 1.0); }
`;

const lightGLSL = /* glsl */ `
${bakeHead}
uniform highp sampler3D shape;
${airGLSL}
float thick(vec3 p) {
  vec3 u = (p - boxMin) / boxSize;
  if (any(lessThan(u, vec3(0.0))) || any(greaterThan(u, vec3(1.0)))) return 0.0;
  return smoothstep(-5.0, 9.0, (texture(shape, u).r * 2.0 - 1.0) * ${REACH}.0);
}
/** Cloud met along a way, in metres. */
float met(vec3 p, vec3 way, float first, float growth, int steps) {
  float sum = 0.0, t = first, size = first;
  for (int i = 0; i < steps; i++) { sum += thick(p + way * t) * size; size *= growth; t += size; }
  return sum;
}
void main() {
  vec3 p = place();
  float sun = met(p, SUN, 5.0, 1.13, 18);
  float up = met(p, vec3(0.0, 1.0, 0.0), 8.0, 1.3, 8);
  float round_ = 0.0;
  for (int i = 0; i < 6; i++) { float a = float(i) * 1.0472 + 0.4; round_ += exp(-met(p, normalize(vec3(cos(a), -0.25, sin(a))), 7.0, 1.4, 6) * 0.03); }
  // Light that has bounced many times goes further than light that comes straight.
  made = vec4(texture(shape, (p - boxMin) / boxSize).r, 0.72 * exp(-sun * 0.042) + 0.28 * exp(-sun * 0.010), exp(-up * 0.016), round_ / 6.0);
}
`;

const marchGLSL = /* glsl */ `
in vec2 at;
layout(location = 0) out vec4 back;
layout(location = 1) out vec4 front;
layout(location = 2) out vec4 depth;
uniform highp sampler3D shape;
uniform highp sampler3D billows;
uniform vec3 boxMin;
uniform vec3 boxSize;
uniform float base;
uniform float wide;
uniform float time;
uniform vec3 eye;
uniform mat4 unproject;
uniform float steps;
uniform float heat;
uniform float puff;
uniform float tint;
${roundGLSL}
${airGLSL}
const float THICK = 0.085;
const vec3 WARM = vec3(1.42, 0.60, 0.20);
/** Thin edges let the warm light behind them through: strongest where the cloud is half clear. */
vec3 lining(float clear, float gone) { return WARM * clear * (1.0 - clear) * 1.1 * exp(-gone * 1.1) * heat; }
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float lobe(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (k * sqrt(k)); }

/** The colours the cloud is spun in, from the tower's tip outward. */
vec3 candy(float s) {
  const vec3 C[7] = vec3[7](vec3(0.50, 0.20, 1.00), vec3(0.24, 0.42, 1.00), vec3(0.22, 0.80, 1.00), vec3(0.72, 0.95, 0.72), vec3(1.00, 0.80, 0.34), vec3(1.00, 0.40, 0.58), vec3(1.00, 0.26, 0.36));
  const float AT[7] = float[7](0.12, 0.30, 0.45, 0.53, 0.61, 0.76, 0.97);
  vec3 c = C[0];
  for (int i = 1; i < 7; i++) c = mix(c, C[i], clamp((s - AT[i - 1]) / (AT[i] - AT[i - 1]), 0.0, 1.0));
  return c;
}

void main() {
  vec4 h = unproject * vec4(at * 2.0 - 1.0, 1.0, 1.0);
  vec3 way = normalize(h.xyz / h.w - eye);
  back = front = vec4(0.0, 0.0, 0.0, 1.0);
  depth = vec4(0.0);
  vec3 from = eye - vec3(0.0, base, 0.0);
  vec3 inv = 1.0 / way;
  vec3 a = (boxMin - from) * inv, b = (boxMin + boxSize - from) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  float t = max(max(lo.x, lo.y), max(lo.z, 0.0));
  float end = min(hi.x, min(hi.y, hi.z));
  if (t >= end) return;

  // Where the ray passes the tower, and the beam that goes on through the cloud above it.
  float split = -dot(from.xz, way.xz) / max(dot(way.xz, way.xz), 1e-4);
  // Looking down from within the cloud, all of it lies before the tower and the deck.
  if (from.y > 0.0 && way.y < 0.0) split = 1e9;

  float c = dot(way, SUN);
  float shine = 0.62 * lobe(c, 0.55) + 0.55 * lobe(c, -0.15);
  float turn_ = time * 0.011;
  mat2 spin = mat2(cos(turn_), -sin(turn_), sin(turn_), cos(turn_));
  float jitter = grain(gl_FragCoord.xy);

  vec3 color = vec3(0.0);
  float clear = 1.0;
  float far = 0.0, weight = 0.0;
  bool past = false;
  bool met = false;
  for (float i = 0.0; i < steps; i++) {
    if (!past && t >= split) {
      if (weight > 0.0) { front = vec4(color, clear); depth.r = far / weight; }
      color = vec3(0.0); far = weight = 0.0; clear = 1.0; past = true;
    }
    if (t >= end || clear * front.a < 0.015) break;
    vec3 p = from + way * t;
    vec4 s = texture(shape, (p - boxMin) / boxSize);
    float d = (s.r * 2.0 - 1.0) * ${REACH}.0;
    float size = clamp(t * 0.0065, 2.6, 8.0) * (1.0 + 1.6 * i / steps) * mix(1.6, 1.0, clear * front.a);
    if (d < -11.0) { t += max((-d - 10.0) * 0.7, size); met = false; continue; }
    if (!met) { met = true; t += size * jitter; continue; }
    vec3 q = p;
    q.xz = spin * p.xz;
    q.y += time * 0.9;
    float fine = texture(billows, q / 58.0).r;
    float finer = t < 420.0 ? texture(billows, q.zxy / 21.0 + time * 0.004).r : 0.5;
    // Puffier: rounder billows with tighter creases between them.
    float full = clamp(puff - 1.0, 0.0, 1.0);
    fine = mix(fine, round_(fine), full);
    float relief = 6.0 + 15.0 * min(puff, 1.0) + 5.0 * full;
    float skin = d + (fine - 0.52) * relief + (finer - 0.5) * 7.5 * mix(1.0, 0.5, full);
    float body = clamp(skin / 8.0, 0.0, 1.0);
    // The funnel is only a veil, in threads.
    float r = length(p.xz);
    float veil = smoothstep(6.0, 50.0, p.y + max(0.0, r - 36.0));
    float sigma = body * THICK * mix(0.22, 1.0, veil);
    if (sigma > 0.0002) {
      // A look a little way to the sun draws every billow's lit and shaded side.
      vec3 toward = q; toward.xz += spin * SUN.xz * 9.0; toward.y += SUN.y * 9.0;
      float next = texture(billows, toward / 58.0).r;
      float ahead = d + (mix(next, round_(next), full) - 0.52) * relief;
      float lit = s.g * exp(-clamp(ahead + 2.0, 0.0, 14.0) * 0.125);
      float hollow = 0.45 + 0.55 * smoothstep(14.0, -2.0, skin);
      // A white cloud first; colour is only laid over it, by the way from the tower's tip, wound along the
      // arms like spun sugar. Its bands run into each other, so they never read as rings.
      float reach = length(vec3(p.x, p.y * 0.42, p.z));
      float wound = cos(3.0 * atan(p.z, p.x) + 4.2 * log(r + 12.0));
      vec3 hue = candy(reach / wide + 0.075 * wound + (fine - 0.5) * 0.24);
      // The top, open to the sky, stays nearly white.
      vec3 wash = mix(vec3(1.0), hue, tint * mix(mix(1.0, 0.4, s.b), 1.0, tint));
      vec3 light = vec3(1.04, 1.01, 1.00) * 2.1 * lit * shine;
      // Shade is lavender, never dark.
      light += vec3(0.72, 0.68, 0.84) * (0.35 + 0.65 * s.b) + vec3(0.66, 0.61, 0.76) * s.a;
      light *= mix(1.0, hollow, 0.75);
      // Bright sides level off at white, so the billows keep their relief there and do not glare.
      light = wash * light * 1.45 / (1.0 + 0.62 * light);
      // The beam: it gilds the walls of the shaft it climbs, and its strength goes out along the arms in slow waves.
      float near = r / 15.0;
      float gild = 1.1 / (1.0 + near * near * near);
      float wave = pow(0.5 + 0.5 * sin(reach * 0.040 - time * 1.0), 5.0);
      light += wash * wave * (0.55 + 0.45 * wound) * exp(-reach / 130.0) * 0.30 * heat;
      light += vec3(1.0, 0.42, 0.08) * gild * heat * (0.2 + 0.8 * hollow);
      // Warm light from its heart shows through where the cloud is thin: in the creases between billows, and in
      // broad patches. It turns the colour there and never darkens the rest, so the cloud gets no heavy shade.
      vec3 out_ = p - vec3(0.0, wide * 0.2, 0.0);
      float gone = length(out_) / wide;
      float patch_ = smoothstep(0.34, 0.76, texture(billows, q / 210.0 + 0.37).r);
      float crease = smoothstep(0.74, 0.22, fine);
      float through = (0.18 + 0.82 * patch_) * (0.22 + 0.78 * crease) * exp(-gone * 0.9) + 0.25 * exp(-gone * 8.0);
      light = mix(light, WARM * (1.0 + 0.25 * exp(-gone * 5.0)), 0.78 * (1.0 - exp(-through * 2.1)) * min(heat, 1.0));
      float held = clear * (1.0 - exp(-sigma * size));
      color += held * light;
      far += held * t;
      weight += held;
      clear *= exp(-sigma * size);
    }
    t += size;
  }
  // The lining goes by both parts together: taken one by one, the cut between them would count as an edge
  // of the cloud, and show as a ring in the sky.
  float total = clear * front.a;
  float before = past ? 1.0 - front.a : 0.0, after = (past ? front.a : 1.0) * (1.0 - clear);
  float mid = (before * depth.r + after * (weight > 0.0 ? far / weight : 0.0)) / max(before + after, 1e-4);
  vec3 lit_ = lining(total, length(from + way * mid - vec3(0.0, wide * 0.2, 0.0)) / wide);
  // Shared out by how much of the cloud each part holds; what lies behind is dimmed by what is before it.
  float share = after / max(before + after, 1e-4);
  color += lit_ * share / (past ? max(front.a, 0.02) : 1.0);
  front.rgb += lit_ * (1.0 - share);
  // Rays stop a little short of black: what is behind a thick cloud must not glimmer through.
  clear = max(0.0, clear - 0.02) / 0.98;
  front.a = max(0.0, front.a - 0.02) / 0.98;
  if (past) back = vec4(color, clear);
  else { front = vec4(color, clear); if (weight > 0.0) depth.r = far / weight; }
  float backFar = past && weight > 0.0 ? far / weight : 0.0;
  // The mist between here and there. The cloud is left out of the paling of distance,
  // and takes only half the mist: enough to sit in the same air, not enough to grey it.
  if (back.a < 1.0) {
    float seen = sqrt(airClear(eye, way, backFar));
    back.rgb = back.rgb * seen + (airColor(way) * (1.0 - seen) + airGlow(eye, way, backFar)) * (1.0 - back.a);
  }
  if (front.a < 1.0) {
    float seen = sqrt(airClear(eye, way, depth.r));
    front.rgb = front.rgb * seen + (airColor(way) * (1.0 - seen) + airGlow(eye, way, depth.r)) * (1.0 - front.a);
    depth = vec4(depth.r * (1.0 - front.a), 0.0, 0.0, 1.0);
  }
  // Where the near part hides the far one, the far one was never worked out. It takes the near one's colour, or
  // the gap would show as a dark line along the cut when this small picture is stretched.
  float hidden = smoothstep(0.25, 0.03, front.a);
  back = mix(back, vec4(front.rgb / max(1.0 - front.a, 0.5), 0.0), hidden);
}
`;

const over = { blending: CustomBlending, blendSrc: OneFactor, blendDst: SrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, depthWrite: false } as const;

/** Reads a small picture softly: four taps, each already between four texels. */
const softGLSL = /* glsl */ `
vec4 soft(sampler2D map, vec2 p) {
  vec2 o = 0.75 / vec2(textureSize(map, 0));
  return 0.25 * (texture(map, p + o) + texture(map, p - o) + texture(map, p + vec2(o.x, -o.y)) + texture(map, p + vec2(-o.x, o.y)));
}`;

export class Clouds {
  /** The two parts, to be put in the scene. */
  readonly parts: Mesh[];
  /** Pixels of the picture to one of the cloud's, along a side; and the most steps a ray takes. */
  coarse = 2;
  steps = 96;
  private target = new WebGLRenderTarget(1, 1, { count: 3, type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  private screen = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private stage = new Scene();
  private quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private march: ShaderMaterial;
  private baked: WebGL3DRenderTarget | null = null;
  private bounds = new Box3();
  private frustum = new Frustum();
  private m = new Matrix4();
  private size = new Vector2();
  /** The part of the picture the cloud can be in: left, bottom, right and top, 0 to 1. */
  private part = new Vector4(0, 0, 1, 1);
  private before = '';
  private upper = false;

  constructor() {
    this.march = new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: flatVertex, fragmentShader: marchGLSL, depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: {
        ...air, billows, time: glow.time, heat: glow.strength, shape: { value: null as Texture | null }, boxMin: { value: new Vector3() }, boxSize: { value: new Vector3() },
        base: { value: 0 }, wide: { value: 1 }, eye: { value: new Vector3() }, unproject: { value: new Matrix4() }, steps: { value: 72 }, puff: { value: 1 }, tint: { value: 0 },
      },
    });
    const triangle = new PlaneGeometry(2, 2);
    this.quad = new Mesh(triangle, this.march);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
    const maps = { part: { value: this.part }, behind: { value: this.target.textures[0] }, before: { value: this.target.textures[1] }, away: { value: this.target.textures[2] } };
    const beyond = new Mesh(triangle, new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: partVertex, depthTest: false, ...over, uniforms: maps,
      fragmentShader: `in vec2 at;\nout vec4 made;\nuniform sampler2D behind;\n${softGLSL}\nvoid main() { made = soft(behind, at); if (made.a > 0.999) discard; }`,
    }));
    // After the ground, which keeps no depth, and before everything that stands on it.
    beyond.renderOrder = -0.5;
    const nearer = new Mesh(triangle, new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: partVertex, transparent: true, ...over, uniforms: { ...maps, lens: { value: new Vector2() }, slope: { value: new Vector2() } },
      fragmentShader: /* glsl */ `
        in vec2 at;
        out vec4 made;
        uniform sampler2D before;
        uniform sampler2D away;
        uniform vec2 lens;
        uniform vec2 slope;
        ${softGLSL}
        void main() {
          made = soft(before, at);
          if (made.a > 0.999) discard;
          float far = soft(away, at).r / max(1.0 - made.a, 1e-4);
          // From metres along the ray to the depth everything else is sorted by.
          float z = max(far / length(vec3((at * 2.0 - 1.0) * slope, 1.0)), lens.x);
          gl_FragDepth = clamp((lens.y / (lens.y - lens.x)) * (1.0 - lens.x / z), 0.0, 1.0);
        }`,
    }));
    nearer.renderOrder = 50;
    this.parts = [beyond, nearer];
    for (const part of this.parts) {
      part.frustumCulled = false;
      part.raycast = () => {};
    }
  }

  /** How strongly the colours lie over the white: 0 none, 1 full. */
  set tint(amount: number) {
    this.march.uniforms.tint.value = amount;
  }

  /** Works out the cloud's shape and light for a tower. */
  bake(renderer: WebGLRenderer, d: Dims) {
    const wide = d.s.cloud;
    const base = d.top + d.s.floor * 1.1;
    const u = this.march.uniforms;
    u.wide.value = wide;
    u.puff.value = d.s.puff;
    u.base.value = air.airRoof.value = base;
    const low = -24;
    u.boxMin.value.set(-wide * 1.16, low, -wide * 1.16);
    u.boxSize.value.set(wide * 2.32, wide * 0.98 - low, wide * 2.32);
    this.bounds.min.copy(u.boxMin.value).y += base;
    this.bounds.max.copy(this.bounds.min).add(u.boxSize.value);

    const volume = () => {
      const target = new WebGL3DRenderTarget(...GRID, { format: RGBAFormat, type: UnsignedByteType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
      return target;
    };
    const shape = volume();
    const lit = volume();
    const shared = { layer: { value: 0 }, grid: { value: new Vector3(...GRID) }, boxMin: u.boxMin, boxSize: u.boxSize, wide: u.wide, puff: u.puff, billows, shape: { value: null as Data3DTexture | null }, ...air };
    const paint = (fragmentShader: string, into: WebGL3DRenderTarget) => {
      const material = new ShaderMaterial({ glslVersion: GLSL3, vertexShader: flatVertex, fragmentShader, uniforms: shared, depthTest: false, depthWrite: false, blending: NoBlending });
      this.quad.material = material;
      for (let z = 0; z < GRID[2]; z++) {
        shared.layer.value = z;
        renderer.setRenderTarget(into, z);
        renderer.render(this.stage, this.screen);
      }
      material.dispose();
    };
    paint(shapeGLSL, shape);
    shared.shape.value = shape.texture;
    paint(lightGLSL, lit);
    renderer.setRenderTarget(null);
    shape.dispose();
    this.baked?.dispose();
    this.baked = lit;
    u.shape.value = lit.texture;
    this.quad.material = this.march;
  }

  /** Finds the part of the picture the cloud can be in, from the corners of its box. */
  private frame() {
    const { min, max } = this.bounds;
    const corners = Array.from({ length: 8 }, (_, i) => new Vector4(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z, 1).applyMatrix4(this.m));
    let [left, low, right, high] = [1, 1, -1, -1];
    const take = ({ x, y, w }: Vector4) => {
      left = Math.min(left, x / w);
      right = Math.max(right, x / w);
      low = Math.min(low, y / w);
      high = Math.max(high, y / w);
    };
    // What is behind the eye is cut off along the edges.
    const NEAR = 0.1;
    corners.forEach((a, i) => {
      if (a.w >= NEAR) take(a);
      for (const bit of [1, 2, 4]) {
        const b = corners[i | bit];
        if (!(i & bit) && a.w < NEAR !== b.w < NEAR) take(a.clone().lerp(b, (NEAR - a.w) / (b.w - a.w)));
      }
    });
    // In whole pixels of the cloud's own picture, with a few to spare for reading it softly.
    const { width, height } = this.target;
    const out = (at: number, size: number, way: number) => MathUtils.clamp((way < 0 ? Math.floor : Math.ceil)((at * 0.5 + 0.5) * size) + 2 * way, 0, size) / size;
    this.part.set(out(left, width, -1), out(low, height, -1), out(right, width, 1), out(high, height, 1));
    // The rays are cast a little further than the picture is used.
    const from = [Math.max(this.part.x * width - 2, 0), Math.max(this.part.y * height - 2, 0)];
    const to = [Math.min(this.part.z * width + 2, width), Math.min(this.part.w * height + 2, height)];
    // Seen from one place the cloud changes too slowly to tell: then the upper and the lower half take turns.
    const view = [...this.m.elements, ...this.part.toArray(), width, height, this.steps].join();
    if (view === this.before) {
      const middle = Math.round((from[1] + to[1]) / 2);
      if ((this.upper = !this.upper)) from[1] = middle;
      else to[1] = middle;
    }
    this.before = view;
    this.target.scissorTest = true;
    this.target.scissor.set(from[0], from[1], to[0] - from[0], to[1] - from[1]);
  }

  /** Draws the cloud for this frame, unless none of it is in view. */
  render(renderer: WebGLRenderer, camera: PerspectiveCamera) {
    camera.updateMatrixWorld();
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const seen = this.frustum.setFromProjectionMatrix(this.m).intersectsBox(this.bounds);
    for (const part of this.parts) part.visible = seen;
    if (!seen) return void (this.before = '');
    renderer.getDrawingBufferSize(this.size);
    this.target.setSize(Math.ceil(this.size.x / this.coarse), Math.ceil(this.size.y / this.coarse));
    this.frame();
    const u = this.march.uniforms;
    u.eye.value.copy(camera.position);
    u.unproject.value.copy(this.m).invert();
    u.steps.value = this.steps;
    const nearer = (this.parts[1].material as ShaderMaterial).uniforms;
    nearer.lens.value.set(camera.near, camera.far);
    nearer.slope.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
    renderer.setRenderTarget(this.target);
    renderer.render(this.stage, this.screen);
    renderer.setRenderTarget(null);
  }
}

