import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  ShapePath,
  Vector3,
  WebGLRenderTarget,
  type IUniform,
  type WebGLRenderer,
} from 'three';
import { VIEW_FORWARD, VIEW_TAN_HALF } from './composition';
import lettering from './lettering.json';
import type { Vec3 } from './route';

// "Welcome to the world of SHOGO", and the signature. The words condense out of the air one after
// another, then the signature is written. Until the visitor sets off nothing covers them and their
// thickness is hidden, so they look laid over the picture; in flight they turn out to be solid and to
// stand in the valley, with clouds in front of them and behind, and the way leads through the middle O. The letters and the pen strokes are made by scripts/lettering.py.

/** How far ahead of the opening view the words stand. */
const DISTANCE = 335;
/** The signature stands nearer, at this share of the way, in front of SHOGO. */
const NEARER = 0.6;
/** Seconds: when each part begins to show, and how long a letter takes. */
const TIMING = { Welcome: 0.1, to: 0.65, 'the world of': 0.95, SHOGO: 1.45, sign: 2.5 } as const;
/** How thick the letters are, in ems. */
const THICK = { SHOGO: 0.18, other: 0.1 };
const LETTER = 1.9;
const STAGGER = 0.09;
const SIGNING = 2.3;
/** Everything stands by then, and the ink has cooled. */
export const WRITTEN = TIMING.sign + SIGNING + 0.7;

type Word = keyof typeof lettering.words;
/** Where the left end of a word's baseline lies, and the height of its capitals. In halves of the picture's height, from its middle. */
type Place = [x: number, y: number, cap: number];

interface Layout {
  words: Record<Word, Place>;
  /** Left, bottom and width of the signature. */
  sign: [number, number, number];
}

const widthOf = (word: Word, cap: number) => (lettering.words[word].width * cap) / lettering.words[word].cap;
const capFor = (word: Word, width: number) => (width * lettering.words[word].cap) / lettering.words[word].width;

/** After the user's sketch (docs/opening-sketch.png): words flung to the top and the bottom edge, the middle left open. */
function layout(aspect: number): Layout {
  // On a very wide screen the words stop short of the sides.
  const half = Math.min(aspect, 2);
  if (aspect >= 1.15) {
    const k = Math.min(1, half / 1.78);
    const left = -half + 0.1;
    const shogo = capFor('SHOGO', half * 2 - 0.12);
    const top = -1.03 + shogo;
    return {
      words: {
        Welcome: [left, 0.68, 0.28 * k],
        to: [left + widthOf('Welcome', 0.28 * k) + 0.07 * k, 0.68, 0.17 * k],
        'the world of': [left + 0.02, top + 0.1, 0.2 * k],
        SHOGO: [-half + 0.05, -1.03, shogo],
      },
      sign: [half - 1.42 * k, -0.985, 1.4 * k],
    };
  }
  // Upright: the same, with room at the foot for the signature.
  const wide = half * 2;
  return {
    words: {
      Welcome: [-half + 0.05 * wide, 0.8, capFor('Welcome', wide * 0.74)],
      to: [-half + 0.83 * wide, 0.8, capFor('to', wide * 0.12)],
      'the world of': [-half + 0.05 * wide, -0.5 + 0.06 * wide, capFor('the world of', wide * 0.74)],
      SHOGO: [-half + 0.01 * wide, -0.5 - capFor('SHOGO', wide * 0.98), capFor('SHOGO', wide * 0.98)],
    },
    sign: [-half + 0.16 * wide, -0.86, wide * 0.82],
  };
}

const COMMON = /* glsl */ `precision highp float;
precision highp sampler3D;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform vec2 viewShift;`;

const VERTEX = /* glsl */ `${COMMON}
uniform mat4 place;
uniform float shown;
/** Where the flight begins, and how much further from there the back of the letter is than its front. */
uniform vec3 start;
uniform float deeper;
in vec3 position;
in vec3 normal;
out vec3 world;
out vec3 own;
out vec3 facing;
void main() {
  own = position;
  facing = normal;
  // It rises a little as it forms.
  float left = (1.0 - shown) * (1.0 - shown);
  world = (place * vec4(position.xy + vec2(0.0, -0.10) * left, 0.0, 1.0)).xyz;
  // The sides run along the lines of sight from the start, so from there the front hides them.
  world = start + (world - start) * (1.0 + deeper * position.z);
  vec3 v = (world - viewOrigin) * cameraBasis;
  gl_Position = vec4(v.xy / viewScale - viewShift * v.z, v.z * 1.0001 - 2.0, v.z);
}`;

const LETTER_FRAGMENT = /* glsl */ `${COMMON}
uniform highp sampler3D billows;
uniform float shown;
uniform vec3 start;
in vec3 world;
in vec3 own;
in vec3 facing;
out vec4 outputColor;
void main() {
  // It condenses out of the air: thicker here, thinner there, all of it soft.
  float mist = texture(billows, vec3(own.xy, 0.0) * 0.45 + world / 900.0).r * 0.8 + texture(billows, vec3(own.xy, 0.0) * 1.3 + 0.4).r * 0.2;
  float solid = smoothstep(0.0, 1.0, shown * 1.9 - 0.9 * smoothstep(0.25, 0.8, mist));
  if (solid <= 0.002) discard;
  // Plain ivory, a breath warmer at the foot.
  vec3 color = mix(vec3(1.0, 0.90, 0.83), vec3(1.0, 0.965, 0.92), smoothstep(0.0, 0.6, own.y));
  // The sides hold the low sun. Before the camera moves they are as the front, or its edges would glint.
  vec3 side = mix(vec3(0.60, 0.22, 0.20), vec3(1.0, 0.58, 0.30), 0.5 + 0.5 * dot(facing.xy, vec2(-0.55, 0.83)));
  color = mix(color, side, (1.0 - smoothstep(0.3, 0.7, abs(facing.z))) * smoothstep(1.0, 25.0, distance(viewOrigin, start)));
  // Hot with the light of the gathering while it forms.
  color += vec3(0.35, 0.16, 0.07) * (1.0 - smoothstep(0.3, 1.0, shown));
  outputColor = vec4(color * solid, solid);
}`;

const SIGN_VERTEX = /* glsl */ `${COMMON}
uniform mat4 place;
/** How far the gold may reach out past the ink; 0 for the ink itself. */
uniform float rim;
uniform float clock;
in vec3 position;
in vec2 outward;
in float when;
out float moment;
out float light;
void main() {
  moment = when;
  // Slow waves of light wander along the line the way it was written, never two alike.
  light = 0.5 + 0.5 * sin(when * 21.0 - clock * 1.5 + 1.6 * sin(when * 47.0 + clock * 0.9));
  light *= 0.65 + 0.35 * sin(when * 90.0 - clock * 2.7);
  // Its brightness is its width: the strokes overlap themselves, so it cannot be transparent.
  vec2 at = position.xy + outward * rim * (0.10 + 0.90 * light);
  vec3 v = ((place * vec4(at, 0.0, 1.0)).xyz - viewOrigin) * cameraBasis;
  gl_Position = vec4(v.xy / viewScale - viewShift * v.z, v.z * 1.0001 - 2.0, v.z);
}`;

const SIGN_FRAGMENT = /* glsl */ `precision highp float;
uniform float shown;
uniform float rim;
in float moment;
in float light;
out vec4 outputColor;
void main() {
  float since = shown - moment;
  if (since <= 0.0) discard;
  // Written with light: white hot at the tip of the pen, through amber, to the deep plum of ink. At its
  // edge the gold stays.
  float hot = exp(-since * 26.0);
  float ember = exp(-since * 7.0);
  float solid = smoothstep(0.0, 0.035, since);
  vec3 cool = rim > 0.0 ? mix(vec3(0.55, 0.17, 0.05), vec3(1.35, 0.60, 0.07), light) : vec3(0.075, 0.018, 0.10);
  outputColor = vec4(mix(mix(cool, vec3(1.0, 0.30, 0.05), ember), vec3(3.2, 2.2, 1.3), hot) * solid, solid);
}`;

/** How much wider than it was written the signature is; the line keeps its thickness. */
const STRETCH = 1.2;
/** How far the gold light at the edge of the ink may reach, on the same scale. */
const GOLD = 0.0048;
/** The thinnest lines would be lost at this size. */
const heavier = (r: number) => r * 1.15 + 0.0011;

/** The pen strokes as a flat band as wide as they were drawn: a row of discs, each joined to the next. */
function penStrokes() {
  const position: number[] = [];
  const when: number[] = [];
  /** Which way is out of the line, for its gold edge. */
  const outward: number[] = [];
  const add = (time: number, ...points: [x: number, y: number, outX: number, outY: number][]) => {
    for (const [x, y, outX, outY] of points) {
      position.push(x, y, 0);
      outward.push(outX, outY);
      when.push(time);
    }
  };
  const SIDES = 14;
  for (const stroke of lettering.signature.strokes) {
    stroke.forEach(([across, y, drawnAs, t], i) => {
      const x = across * STRETCH;
      const r = heavier(drawnAs);
      const rim = (k: number): [number, number, number, number] => {
        const [cos, sin] = [Math.cos((k / SIDES) * Math.PI * 2), Math.sin((k / SIDES) * Math.PI * 2)];
        return [x + r * cos, y + r * sin, cos, sin];
      };
      for (let k = 0; k < SIDES; k++) add(t, [x, y, 0, 0], rim(k), rim(k + 1));
      if (!i) return;
      const [px, py] = [stroke[i - 1][0] * STRETCH, stroke[i - 1][1]];
      const pr = heavier(stroke[i - 1][2]);
      const long = Math.hypot(x - px, y - py) || 1;
      const [nx, ny] = [-(y - py) / long, (x - px) / long];
      const [a, b, c, d]: [number, number, number, number][] = [[px + nx * pr, py + ny * pr, nx, ny], [px - nx * pr, py - ny * pr, -nx, -ny], [x + nx * r, y + ny * r, nx, ny], [x - nx * r, y - ny * r, -nx, -ny]];
      add(t, a, b, c, c, b, d);
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('outward', new BufferAttribute(new Float32Array(outward), 2));
  geometry.setAttribute('when', new BufferAttribute(new Float32Array(when), 1));
  return geometry;
}

/** One letter, an em high, its front at z = 0 and its back at 1. */
function letterShape(path: (string | number)[][]) {
  const shape = new ShapePath();
  for (const [op, ...points] of path) {
    const p = points as number[];
    if (op === 'M') shape.moveTo(p[0], p[1]);
    else if (op === 'L') shape.lineTo(p[0], p[1]);
    else if (op === 'Q') shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else if (op === 'C') shape.bezierCurveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
  }
  const geometry = new ExtrudeGeometry(shape.toShapes(), { depth: 1, curveSegments: 32, bevelEnabled: false });
  geometry.deleteAttribute('uv');
  return geometry;
}

export class Title {
  /** The words with nothing behind them, already multiplied by how solid they are; the small sizes serve for their shadow on the clouds. */
  readonly target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    format: RGBAFormat,
    samples: 4,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  /** The middle of the O, for the flight to go through. */
  readonly gate = new Vector3();
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly letters: { mesh: Mesh<BufferGeometry, RawShaderMaterial>; word: Word; x: number; from: number }[] = [];
  /** The signature: its gold edge, and the ink over it. */
  private readonly sign: Mesh<BufferGeometry, RawShaderMaterial>[];
  private readonly right: Vector3;
  private readonly up: Vector3;
  private readonly forward = new Vector3(...VIEW_FORWARD).normalize();
  private readonly start: Vector3;
  private aspect = 0;

  /** `view` holds the uniforms the words share with the clouds. `start` is where the flight begins. */
  constructor(start: Vec3, private readonly view: Record<string, IUniform>) {
    this.start = new Vector3(...start);
    this.right = new Vector3().crossVectors(new Vector3(0, 1, 0), this.forward).normalize();
    this.up = new Vector3().crossVectors(this.forward, this.right);
    const mesh = (geometry: BufferGeometry, vertexShader: string, fragmentShader: string) => {
      const material = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: { ...view, shown: { value: 0 }, start: { value: this.start }, deeper: { value: 0 }, rim: { value: 0 }, clock: { value: 0 }, place: { value: new Matrix4() } },
        transparent: true,
        premultipliedAlpha: true,
        // The picture's depth runs the other way than three's, which turns the faces inside out.
        side: DoubleSide,
      });
      const made = new Mesh(geometry, material);
      made.frustumCulled = false;
      this.scene.add(made);
      return made;
    };
    const shapes = new Map<string, BufferGeometry>();
    for (const word of Object.keys(TIMING) as (keyof typeof TIMING)[]) {
      if (word === 'sign') continue;
      lettering.words[word].letters.forEach(({ x, path }, i) => {
        const key = JSON.stringify(path);
        const geometry = shapes.get(key) ?? letterShape(path);
        shapes.set(key, geometry);
        const letter = mesh(geometry, VERTEX, LETTER_FRAGMENT);
        this.letters.push({ mesh: letter, word, x, from: TIMING[word] + i * STAGGER });
      });
    }
    const strokes = penStrokes();
    this.sign = [GOLD, 0].map((rim, i) => {
      const line = mesh(strokes, SIGN_VERTEX, SIGN_FRAGMENT);
      line.material.uniforms.rim.value = rim;
      // Over the letters it crosses, and over itself.
      line.material.depthTest = false;
      line.renderOrder = 1 + i;
      return line;
    });
  }

  /** Whether any of it is still ahead of the camera. */
  get ahead() {
    return this.distance > 4;
  }

  /** From the camera straight ahead to the plane the words stand on. */
  private get distance() {
    return this.gate.clone().sub(this.view.viewOrigin.value).dot(this.forward);
  }

  /** Sets the words out for a shape of picture. */
  arrange(aspect: number) {
    if (aspect === this.aspect) return;
    this.aspect = aspect;
    const { words, sign } = layout(aspect);
    const unit = DISTANCE * VIEW_TAN_HALF;
    /** `share` of the way there, and smaller by as much, it looks the same from the start. */
    const put = (at: Matrix4, x: number, y: number, size: number, share: number) => {
      const origin = this.start.clone().addScaledVector(this.forward, DISTANCE * share).addScaledVector(this.right, x * unit * share).addScaledVector(this.up, y * unit * share);
      const basis = [this.right, this.up, this.forward].map((v) => v.clone().multiplyScalar(size * unit * share));
      at.makeBasis(basis[0], basis[1], basis[2]).setPosition(origin);
    };
    for (const { mesh, word, x } of this.letters) {
      const [left, base, cap] = words[word];
      const size = cap / lettering.words[word].cap;
      put(mesh.material.uniforms.place.value, left + x * size, base, size, 1);
      mesh.material.uniforms.deeper.value = size * VIEW_TAN_HALF * (word === 'SHOGO' ? THICK.SHOGO : THICK.other);
    }
    for (const line of this.sign) put(line.material.uniforms.place.value, sign[0], sign[1], sign[2] / STRETCH, NEARER);

    const [left, base, cap] = words.SHOGO;
    const size = cap / lettering.words.SHOGO.cap;
    const { x, path } = lettering.words.SHOGO.letters[2];
    const across = path.flatMap((command) => (command.length > 1 ? [Number(command[command.length - 2])] : []));
    const middle = x + (Math.min(...across) + Math.max(...across)) / 2;
    this.gate.copy(this.start).addScaledVector(this.forward, DISTANCE).addScaledVector(this.right, (left + middle * size) * unit).addScaledVector(this.up, (base + cap / 2) * unit);
  }

  /** `seconds` since the words began to show. */
  render(renderer: WebGLRenderer, seconds: number, width: number, height: number) {
    this.target.setSize(width, height);
    for (const { mesh, from } of this.letters) {
      const t = Math.min(Math.max((seconds - from) / LETTER, 0), 1);
      mesh.material.uniforms.shown.value = 1 - (1 - t) ** 2;
      mesh.visible = t > 0;
    }
    // The hand sets off and comes to rest gently.
    const t = Math.min(Math.max((seconds - TIMING.sign) / SIGNING, 0), 1);
    const drawn = (0.7 * t + 0.3 * t * t * (3 - 2 * t)) * 1.02 + Math.max(0, seconds - TIMING.sign - SIGNING) * 0.6;
    for (const line of this.sign) {
      line.material.uniforms.shown.value = drawn;
      line.material.uniforms.clock.value = seconds;
      line.visible = t > 0;
    }
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
  }

  dispose() {
    this.target.dispose();
    for (const mesh of [...this.sign, ...this.letters.map((letter) => letter.mesh)]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
