import {
  AdditiveBlending, BufferGeometry, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Fog, Group, HemisphereLight,
  IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, MeshStandardMaterial, PlaneGeometry, PointLight,
  Quaternion, RingGeometry, Scene, ShaderChunk, ShaderMaterial, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3, Vector4, type WebGLRenderer,
} from 'three';
import { air, airGLSL, planet, sky, SUN, surroundLight } from './air';
import { Solids } from './body';
import { AMBER, gear, glow, Kit, lightPath, machinery, plate, polygon, running } from './detail';
import { box, EIGHTH, flat, join, octagon, rod, seeded, SILL, type Dims } from './dims';
import { robotArm } from './lab';
import { person } from './person';

const around = (count: number, offset = 0) => Array.from({ length: count }, (_, i) => new Matrix4().makeRotationY(((i + offset) * Math.PI * 2) / count));
const side = (a: number) => 2 * a * Math.tan(EIGHTH / 2);
/** Turns a field drawn facing +x to face up or down. */
const facing = (up: 1 | -1) => new Matrix4().makeRotationZ((up * Math.PI) / 2);

// ---------------------------------------------------------------- what never changes

/** What the ground must know of the tower and the deck to work out their shadows. */
const cast = {
  /** Tower: half its width, its top, the height its legs reach, their spread at the ground. */
  castTower: { value: new Vector4() },
  /** Deck: where it stands (x, height, z), and the way it points. */
  castDeck: { value: new Vector3() },
  castWay: { value: new Vector2(1, 0) },
  /** Its reach: bow, side, back. */
  castHull: { value: new Vector3(1, 1, 1) },
};

/**
 * The ground: its shadows are worked out from the shapes, not drawn into a map. So they reach as far as
 * the tower is tall, sharp at its foot, and the higher the part that casts them the softer and fainter,
 * until nothing is left of them.
 */
function groundMaterial() {
  const material = new MeshStandardMaterial({ color: 0x343845, roughness: 0.62, metalness: 0.2, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air, cast);
    // Only the sun is held back; the heart's own light still falls everywhere.
    const lights = ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', '$&\n\t\tdirectLight.color *= 1.0 - shade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_fragment_begin>', `float shade = shadeAt(cameraPosition.xz + vAir.xz);\n${lights}`)
      // What stands there hides much of the sky as well.
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= 1.0 - 0.5 * shade;\nreflectedLight.indirectSpecular *= 1.0 - 0.6 * shade;')
      .replace('void main() {', /* glsl */ `
      uniform vec4 castTower;
      uniform vec3 castDeck;
      uniform vec2 castWay;
      uniform vec3 castHull;
      /** How blurred a shadow is, and how much is left of it, cast from a height. */
      float blurFrom(float y) { return 0.35 + y * 0.075; }
      float leftFrom(float y) { return 0.9 / (1.0 + pow(y / 105.0, 2.0)); }
      float shadeAt(vec2 g) {
        vec2 h = normalize(SUN.xz);
        float climb = SUN.y / length(SUN.xz);
        // The shaft: where the way to the sun passes its axis, and how wide of it.
        float past = -dot(g, h);
        float wide = abs(g.x * h.y - g.y * h.x);
        // Most of the ground lies nowhere near a shadow.
        if (past < -castTower.w || wide > castHull.x + 30.0) return 0.0;
        float y = past * climb;
        float dark = 0.0;
        if (past > 0.0) {
          float b = blurFrom(y);
          float body = smoothstep(b, -b, wide - castTower.x) * smoothstep(-castTower.x * 0.3, castTower.x * 0.3, y - castTower.z) * smoothstep(castTower.y + b, castTower.y - b, y);
          // The bright gaps between the legs are not all open: the heart and its coils stand there.
          float heart = smoothstep(b, -b, wide - castTower.x * mix(0.95, 0.3, smoothstep(0.0, castTower.x, y))) * step(y, castTower.z);
          dark = max(body, heart * 0.9) * leftFrom(y);
        }
        if (past < castTower.z / climb + castTower.w && wide < castTower.w + 8.0) for (int i = 0; i < 8; i++) {
          float turn = (float(i) + 0.5) * 0.7853982;
          vec2 u = vec2(cos(turn), -sin(turn));
          vec2 n = vec2(-u.y, u.x);
          float across = dot(h, n);
          float away = -dot(g, n) / (abs(across) < 0.02 ? 0.02 : across);
          float up = away * climb;
          if (away < 0.0 || up > castTower.z) continue;
          float b = blurFrom(up);
          float foot = castTower.x * 1.082 + (castTower.w - castTower.x * 1.082) * pow(1.0 - up / castTower.z, 2.2);
          float half_ = castTower.x * 0.1 * (1.0 + min(3.0, abs(dot(h, u) / max(abs(across), 0.05))));
          dark = max(dark, smoothstep(b, -b, abs(dot(g + h * away, u) - foot) - half_) * 0.9);
        }
        // The deck, seen from here against the sun.
        vec2 q = g + h * (castDeck.y / climb) - castDeck.xz;
        q = vec2(q.x * castWay.x - q.y * castWay.y, q.x * castWay.y + q.y * castWay.x);
        vec2 k = abs(q) / vec2(q.x > 0.0 ? castHull.x : castHull.z, castHull.y);
        float power = q.x > 0.0 ? 1.7 : 2.0;
        float b = blurFrom(castDeck.y);
        float out_ = (pow(pow(k.x, power) + pow(k.y, power), 1.0 / power) - 1.0) * castHull.y;
        return max(dark, smoothstep(b, -b, out_) * leftFrom(castDeck.y));
      }
      void main() {`);
  };
  return material;
}

export function surroundings(scene: Scene, renderer: WebGLRenderer) {
  // Any fog at all: its shader is replaced by the air (see air.ts).
  scene.fog = new Fog(0);
  scene.environment = surroundLight(renderer);
  scene.environmentIntensity = 0.42;
  const dome = sky(renderer);

  // Nothing is ever below the ground, so it is drawn first and never fights for depth.
  const ground = new Mesh(new PlaneGeometry(100000, 100000).rotateX(-Math.PI / 2), groundMaterial());
  ground.renderOrder = -3;

  const sun = new DirectionalLight(0xdce6ff, 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.12;
  const reach = 110;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 700 });
  const far = [dome, ...planet(1500, new Vector3(-6200, 700, -3600)), ground];
  scene.add(...far, new HemisphereLight(0x7f94e0, 0x1c1a30, 0.34), sun, sun.target);

  const toSun = SUN.clone().multiplyScalar(330);
  return {
    /** All that lies beyond the tower. */
    far,
    /** Tells the ground the shape of what stands on it. */
    measure(d: Dims) {
      cast.castTower.value.set(d.a, d.top, d.coreHeight, d.pillar.base);
      cast.castHull.value.set(d.deck.bow, d.deck.side, d.deck.back);
    },
    /** Keeps the sky round the camera and the shadows round the deck. */
    follow(camera: Vector3, deck: Vector3, angle: number) {
      cast.castDeck.value.copy(deck);
      cast.castWay.value.set(Math.cos(angle), Math.sin(angle));
      dome.position.copy(camera);
      sun.target.position.set(0, deck.y, 0);
      sun.position.copy(sun.target.position).add(toSun);
    },
  };
}

// ---------------------------------------------------------------- energy

/** How fast the beam climbs, in metres a second. The heart feeds it from rest at its rim. */
const BEAM = 130;
/** The same for the heart: at its rim, and at its top. */
const HEART = [52, 230];
/** Set from the panel: x how far the streaks melt together, y how fast it runs. */
export const flow = { core: { value: new Vector2(0, 1) }, pipe: { value: new Vector2(0, 1) } };

/**
 * Light streaming upwards. Everything is drawn in terms of when a point of the stream passes: `when`
 * is the seconds a spark needs to get there from the bottom, so where it runs faster its streaks grow
 * longer by themselves. `kind` 0 is the heart (a dome), 1 the beam, 2 the beam's end, dissolving
 * between two heights. The first two run inside a shell of amber glass.
 */
const energy = (kind: 0 | 1 | 2, radius: number, from = 0, to = 1) => new ShaderMaterial({
  uniforms: { time: glow.time, strength: glow.strength, amber: { value: AMBER }, soft: kind ? flow.pipe : flow.core, ...air },
  defines: { KIND: kind, RADIUS: radius.toFixed(3), BEAM: BEAM.toFixed(1), SLOW: HEART[0].toFixed(1), FAST: HEART[1].toFixed(1), FROM: from.toFixed(1), TO: to.toFixed(1) },
  ...(kind > 1 && { transparent: true, depthWrite: false, blending: AdditiveBlending }),
  vertexShader: /* glsl */ `
    varying vec3 at;
    varying vec3 out_;
    varying vec3 eye;
    varying vec3 offset;
    void main() {
      at = position;
      out_ = normalize(normalMatrix * normal);
      vec4 view = modelViewMatrix * vec4(position, 1.0);
      eye = normalize(-view.xyz);
      offset = view.xyz * mat3(viewMatrix);
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: /* glsl */ `
    uniform float time;
    uniform float strength;
    uniform vec3 amber;
    uniform vec2 soft;
    varying vec3 at;
    varying vec3 out_;
    varying vec3 eye;
    varying vec3 offset;
    ${airGLSL}
    float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
    }
    /** Streaks: fine across the stream, long along it. */
    float streaks(vec2 around, float when, float fine, float rate) {
      return noise(vec3(around * fine, (when - time) * rate).xzy + fine);
    }
    /** Bolts shot up the stream in lanes, each to its own beat: a head, a tail burning out below. */
    float bolts(vec2 around, float when, float lanes, float every, float tail) {
      float lane = (atan(around.y, around.x) / 6.28319 + 0.5) * lanes;
      float own = hash(vec3(mod(floor(lane), lanes) + 1.0, lanes, 3.7));
      float beat = (when / (0.8 + 0.5 * own) - time) / (every * (0.75 + 0.6 * own)) + own * 17.0;
      float across = abs(fract(lane) - 0.5) * 2.0;
      // Pointed: the sides of a head lag behind its middle.
      float along = fract(beat + across * across * 0.09);
      // Seen through the shell: heads and sides are soft.
      float side = max(0.0, 1.0 - across * across);
      return pow(along, tail * 0.75) * side * side * smoothstep(1.0, 0.86, along) * 0.95;
    }
    /** The shell: amber filling it, thicker towards its edge, a bright rim, and one long gleam down its side. */
    vec3 glass(vec3 inside, float shell) {
      float rim = max(0.0, 1.0 - shell);
      float side = (shell - 0.52) / 0.07;
      float gleam = exp(-side * side) * step(0.0, dot(normalize(out_), vec3(-1.0, 0.0, 0.0)));
      // What shines inside is levelled off, so it glows through the amber and never burns it out.
      inside *= (0.45 + 1.15 * inside.r) / (1.0 + 0.62 * inside.r);
      return inside * vec3(1.0, 0.76, 0.50) + vec3(1.0, 0.20, 0.018) * (0.07 + 0.12 * rim + 0.55 * pow(rim, 5.0)) + vec3(1.0, 0.66, 0.42) * gleam * 0.22;
    }
    void main() {
      float facing = abs(dot(normalize(out_), normalize(eye)));
    #if KIND < 2
      // A shell of amber glass, but solid: where the eye's way through it meets the stream inside is worked
      // out here, and the stream is drawn there. So it has depth, and costs no see-through surface.
      float shell = facing;
      vec3 way = normalize(offset);
      #if KIND == 0
        const float INNER = RADIUS * 0.86;
        float b = dot(at, way), over_ = 1.0;
        float gap = dot(at, at) - INNER * INNER;
      #else
        const float INNER = RADIUS * 0.70;
        float b = dot(at.xz, way.xz), over_ = max(dot(way.xz, way.xz), 1e-3);
        float gap = dot(at.xz, at.xz) - INNER * INNER;
      #endif
      float cut = b * b - over_ * gap;
      vec3 seen = at + way * (-b - sqrt(max(cut, 0.0))) / over_;
      facing = sqrt(max(cut, 0.0) / over_) / INNER;
      // The stream has no hard edge: it thins out into the glow that fills the shell.
      // Melted together, it has no outline at all: one long shade from the middle to the shell.
      float filled = mix(smoothstep(0.0, 0.55, facing), facing * facing * (1.6 - 0.6 * facing), soft.x);
    #else
      vec3 seen = at;
    #endif
      vec2 around = normalize(seen.xz + 1e-5);
      vec3 hot = vec3(1.0, 0.68, 0.36);
    #if KIND == 0
      // Gathering speed up the dome.
      float up = INNER * asin(clamp(seen.y / INNER, 0.0, 1.0));
      float k = log(FAST / SLOW) / (INNER * 1.5708);
      float when = (1.0 - exp(-k * up)) / (SLOW * k) / soft.y;
      float rise = up / (INNER * 1.5708);
      vec3 p = seen * 0.3 - vec3(0.0, time * 7.0, 0.0);
      float bend = noise(p * 0.7 + time * 0.2);
      float n = noise(p + bend * 2.2) * 0.6 + noise(p * 2.3 - bend) * 0.4;
      // The streams waver near the rim and are drawn straight as they climb.
      float sway = (bend - 0.5) * 0.5 * (1.0 - rise);
      vec2 flow = mat2(cos(sway), -sin(sway), sin(sway), cos(sway)) * around;
      float jet = pow(streaks(flow, when, 4.5, 9.0), 1.9) * 1.0 + pow(streaks(flow, when, 8.0, 13.0), 2.4) * 0.9;
      vec3 color = amber * (0.08 + 0.3 * n);
      color += mix(amber * 1.3, hot, rise) * jet * (0.6 + 1.1 * rise);
      color += hot * (bolts(flow, when, 26.0, 0.32, 4.0) + bolts(flow, when * 0.8, 17.0, 0.25, 3.5)) * (0.45 + 0.9 * rise);
      // The same light with its streaks spread out: broad swells climbing through an even glow.
      float swell = noise(vec3(flow * 1.1, (when - time) * 2.6).xzy) * 0.6 + noise(vec3(flow * 1.7 + 5.0, (when - time) * 4.4).xzy) * 0.4;
      vec3 even = amber * 0.24 + mix(amber * 1.3, hot, rise) * (0.25 + 0.55 * swell) * (0.75 + 0.75 * rise) + hot * (0.10 + 0.35 * facing * facing * facing);
      color = mix(color, even, soft.x);
      color = glass(color * filled, shell);
      gl_FragColor = vec4(throughAir(color * strength, cameraPosition, offset), 1.0);
    #else
      float when = seen.y / (BEAM * soft.y);
      float wide = streaks(around, when, 2.4, 14.0);
      float fine = pow(streaks(around, when * 0.85, 5.0, 17.0), 2.0);
      float thread = pow(streaks(around, when * 0.7, 9.0, 12.0), 2.8);
      float shots = bolts(around, when, 9.0, 0.17, 7.0) + bolts(around, when * 0.75, 7.0, 0.23, 9.0) + bolts(around, when * 0.6, 13.0, 0.31, 12.0);
      float core = pow(facing, 9.0);
      // Light only adds to what is behind it, so the mist before it just dims it.
      float clear = airClear(cameraPosition, normalize(offset), length(offset));
        // White hot down the middle whatever passes, burning out to deep amber at the edge.
        vec3 deep = vec3(1.0, 0.24, 0.03);
        vec3 color = deep * (0.12 + 0.4 * wide * wide) * (0.35 + 0.65 * facing);
        color += hot * core * (0.2 + 0.5 * wide);
        color += mix(deep, hot, facing * 0.6) * (fine * 0.40 + thread * 1.2) * (0.3 + 0.7 * facing);
        color += hot * shots * (0.5 + 1.5 * facing);
        float swell = noise(vec3(around * 0.9, (when - time) * 5.0).xzy);
        vec3 even = deep * 0.2 + mix(deep, hot, facing * 0.7) * (0.25 + 0.6 * swell) * (0.35 + 0.65 * facing) + hot * core * 0.4;
        color = mix(color, even, soft.x);
      #if KIND == 1
        color = glass(color * filled, shell);
        gl_FragColor = vec4(throughAir(color * strength, cameraPosition, offset), 1.0);
      #else
        // Out in empty space nothing holds it together: it frays into sparks and is gone.
        float gone = clamp((at.y - FROM) / (TO - FROM), 0.0, 1.0);
        float left = 1.35 * pow(1.0 - gone, 1.2);
        color = mix(color * smoothstep(0.0, 0.75, facing + 0.5 * (1.0 - gone)), hot * (shots * 2.2 + thread * 0.8) * facing, smoothstep(0.12, 1.0, gone));
        gl_FragColor = vec4(color * left * strength * clear, 1.0);
      #endif
    #endif
    }`,
});

// ---------------------------------------------------------------- the core, at the bottom of the world

/** Things that turn for ever: about the tower's axis, at so many radians a second. */
type Turning = [object: Group, speed: number];

function core(d: Dims, turning: Turning[], solids: Solids): Group {
  const { a, coreHeight } = d;
  const root = new Group();
  const radius = a * 0.95;

  // Half sunk in the ground: only the upper half exists.
  root.add(new Mesh(new SphereGeometry(radius, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2), energy(0, radius)));
  const light = new PointLight(0xff8a3a, 130, 150, 1.05);
  light.position.set(0, radius * 1.5, 0);
  root.add(light);

  // The cage: ribs of armour over the heart, joined by hoops.
  const kit = new Kit();
  const rib = new Kit();
  const arc = (r: number, tube: number, from = 0.06) => new TorusGeometry(r, tube, 6, 36, Math.PI / 2 - from - 0.2).rotateZ(from);
  rib.add('steel', arc(radius * 1.07, a * 0.02), arc(radius * 1.17, a * 0.014).translate(0, 0, a * 0.03), arc(radius * 1.17, a * 0.014).translate(0, 0, -a * 0.03));
  for (let i = 0; i < 9; i++) {
    const angle = 0.1 + i * 0.145;
    const place = new Matrix4().makeRotationZ(angle);
    rib.add(i % 3 === 1 ? 'dark' : 'hull', plate(polygon([[-a * 0.055, -a * 0.055], [a * 0.055, -a * 0.055], [a * 0.055, a * 0.04], [a * 0.03, a * 0.06], [-a * 0.03, a * 0.06], [-a * 0.055, a * 0.04]]), radius * 1.05, radius * 1.05 + a * 0.12, 0.06).applyMatrix4(place));
    if (i % 3 === 1) rib.add('glow', box(0.06, 0.1, a * 0.07, radius * 1.05 + a * 0.12, -0.05, 0).applyMatrix4(place));
  }
  kit.put(rib, ...around(8));
  for (const [lift, thick] of [[0.3, 0.018], [0.62, 0.022], [0.86, 0.03]]) kit.add('steel', new TorusGeometry(radius * 1.08 * Math.sqrt(1 - lift * lift), a * thick, 8, 80).rotateX(Math.PI / 2).translate(0, radius * 1.08 * lift, 0));
  // The throat the energy leaves by.
  const throat = radius * 1.02;
  for (let i = 0; i < 6; i++) {
    const r = a * (0.36 - i * 0.028);
    kit.add(i % 2 ? 'steel' : 'hull', new CylinderGeometry(r * 0.96, r, a * 0.055, 32, 1, true).translate(0, throat + i * a * 0.075, 0));
    kit.add('dark', new TorusGeometry(r * 0.94, a * 0.018, 6, 40).rotateX(Math.PI / 2).translate(0, throat + i * a * 0.075 + a * 0.04, 0));
  }
  // Coils round the bare beam, up to the block.
  const coil = new Kit().add('steel', new TorusGeometry(a * 0.22, a * 0.016, 8, 48).rotateX(Math.PI / 2)).add('dark', new TorusGeometry(a * 0.26, a * 0.02, 6, 48).rotateX(Math.PI / 2));
  for (const m of around(8)) coil.add('brass', box(a * 0.09, a * 0.07, a * 0.05, a * 0.25, -a * 0.035, 0).applyMatrix4(m));
  const from = throat + a * 0.6;
  for (let i = 0; i < 6; i++) kit.put(coil, new Matrix4().makeTranslation(0, from + ((coreHeight - a * 0.15 - from) * i) / 5, 0));

  solids.octagon(a * 1.5, a * 0.07).octagon(a * 1.38, a * 0.1, a * 0.07).octagon(a * 1.3, a * 0.24).disc(a * 1.13, a * 0.6).disc(a * 0.8, a * 0.6, 0, a * 0.6).disc(a * 0.36, coreHeight);
  // Stepped machinery it stands on, fed from the foot of every pillar.
  kit.add('dark', octagon(a * 1.5, a * 0.07), octagon(a * 1.34, a * 0.1, a * 0.07)).add('hull', octagon(a * 1.2, a * 0.04, a * 0.17));
  const base = new Kit();
  base.put(machinery(side(a * 1.34) * 0.94, a * 0.095, 81, { cell: 1.1, out: 0.4, lights: 0.2 }), new Matrix4().makeTranslation(a * 1.34, a * 0.12, 0));
  base.put(machinery(side(a * 1.4) * 0.9, a * 0.14, 82, { cell: 1.2, out: 0.35, lights: 0 }), facing(1).setPosition(a * 1.42, a * 0.07, 0));
  base.add('steel', box(0.3, 0.3, side(a * 1.5) * 0.98, a * 1.49, a * 0.05, 0));
  kit.put(base, ...around(8));
  const feed = new Kit();
  for (const z of [-0.075, 0, 0.075]) {
    const path = [[1.4, 0.1], [1.6, 0.075], [1.9, 0.035], [2.3, 0.035], [2.42, 0.05]].map(([x, y]) => new Vector3(a * x, a * y, a * z));
    if (z) feed.add('steel', lightPath(path, a * 0.024));
    else feed.add('glow', lightPath(path, a * 0.011, 0.3));
  }
  for (let i = 0; i < 5; i++) feed.add('dark', box(a * 0.05, a * 0.07, a * 0.24, a * (1.62 + i * 0.16), 0, 0));
  kit.put(feed, ...around(8, 0.5));
  for (const m of around(8, 0.5)) solids.box(a * 0.4, a * 0.1, a * 0.22, a * 1.6, 0, 0, 0, m).box(a * 0.62, a * 0.06, a * 0.22, a * 2.11, 0, 0, 0, m);
  root.add(kit.group());

  // Two rings that turn round the heart, one each way.
  for (const [r, y, teeth, speed] of [[1.27, 0.24, 48, 0.12], [0.99, 0.74, 36, -0.2]]) {
    const ring = new Kit().add('steel', gear(a * r, a * 0.045, teeth, a * r * 0.85).rotateX(Math.PI / 2));
    const inner = new Kit();
    inner.add('brass', box(a * 0.1, a * 0.09, a * 0.16, a * r * 0.92, -a * 0.045, 0)).add('glow', box(a * 0.02, a * 0.02, a * 0.1, a * r * 0.98, a * 0.03, 0));
    ring.put(inner, ...around(8));
    const hoop = ring.group();
    hoop.position.y = radius * y;
    root.add(hoop);
    turning.push([hoop, speed]);
  }

  root.add(pillars(d, solids).group());
  root.add(library(d, solids));

  // What this world is, and a word to the visitor: two tall stones either side of the way in.
  const words = new Kit();
  for (const s of [1, -1]) {
    const stone = new Kit().add('dark', box(1, a * 0.5, a * 0.26)).add('lamp', box(0.05, a * 0.36, a * 0.2, 0.52, a * 0.08, 0));
    stone.add('hull', box(1.4, a * 0.04, a * 0.3), box(1.2, a * 0.02, a * 0.28, 0, a * 0.5, 0)).add('glow', box(0.05, 0.08, a * 0.2, 0.54, a * 0.055, 0));
    const place = new Matrix4().makeRotationY(s * 0.32).setPosition(a * 1.72, 0, s * a * 0.96);
    words.put(stone, place);
    solids.box(1.4, a * 0.52, a * 0.3, 0, 0, 0, 0, place);
  }
  words.add('hull', ...[0, 1, 2].map((i) => person(1.75).rotateY(i * 2).translate(a * (1.95 + i * 0.12), 0, (i - 1) * a * 0.28)));
  for (const i of [0, 1, 2]) solids.disc(0.28, 1.75, a * (1.95 + i * 0.12), 0, (i - 1) * a * 0.28);
  root.add(words.group());
  return root;
}

/** Eight legs in armour, jointed, with a cable down the back and light along the front. */
function pillars(d: Dims, solids: Solids): Kit {
  const { coreHeight, pillar, a } = d;
  const kit = new Kit();
  const leg = new Kit();
  const thick = (t: number) => pillar.thick * (1.1 - 0.35 * t);
  const strip = (from: number, to: number, front: number, behind: number, wide: number) => {
    const steps = 14;
    const shape = new Shape();
    const at = (i: number) => from + ((to - from) * i) / steps;
    for (let i = 0; i <= steps; i++) {
      const [x, y] = [d.pillarRadius(at(i) * coreHeight) - thick(at(i)) * front, at(i) * coreHeight];
      if (i) shape.lineTo(x, y);
      else shape.moveTo(x, y);
    }
    for (let i = steps; i >= 0; i--) shape.lineTo(d.pillarRadius(at(i) * coreHeight) - thick(at(i)) * behind, at(i) * coreHeight);
    return flat(new ExtrudeGeometry(shape, { depth: wide, bevelEnabled: false })).translate(0, 0, -wide / 2);
  };
  const w = pillar.width;
  leg.add('dark', strip(0, 1, 0.12, 0.9, w * 0.72));
  // Plates in lengths, with a joint between each pair.
  const cuts = [0.02, 0.1, 0.2, 0.32, 0.46, 0.62, 0.8, 0.98];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i] + 0.006, cuts[i + 1] - 0.006];
    leg.add('hull', strip(from, to, 0.0, 0.34, w), strip(from + 0.01, to - 0.01, 0.62, 1, w * 0.9));
    leg.add('steel', strip(from + 0.02, to - 0.02, 0.42, 0.54, w * 0.8));
    const y = cuts[i + 1] * coreHeight;
    const r = d.pillarRadius(y);
    const t = thick(cuts[i + 1]);
    const lean = Math.atan2(d.pillarRadius(y + 0.5) - d.pillarRadius(y - 0.5), 1);
    const joint = new Kit().add('steel', rod(t * 0.2, w * 1.08, 0, -w * 0.54, 0, 20).rotateX(Math.PI / 2)).add('dark', rod(t * 0.1, w * 1.16, 0, -w * 0.58, 0, 6).rotateX(Math.PI / 2));
    joint.add('brass', box(t * 0.86, 0.16, w * 0.8, 0, -0.08, 0));
    if (i + 2 < cuts.length) leg.put(joint, new Matrix4().makeRotationZ(-lean).setPosition(r - t * 0.5, y, 0));
  }
  const line = (front: number, z: number) => Array.from({ length: 24 }, (_, i) => {
    const t = 0.03 + (i / 23) * 0.94;
    return new Vector3(d.pillarRadius(t * coreHeight) - thick(t) * front, t * coreHeight, z);
  });
  for (const z of [-1, 1]) leg.add('glow', lightPath(line(0.48, z * w * 0.415), 0.05, 0.5 + z * 0.2)).add('steel', lightPath(line(1.06, z * w * 0.2), 0.14));
  // The foot: a stepped block with rams either side.
  const foot = pillar.base - pillar.thick * 0.5;
  leg.add('dark', box(pillar.thick * 2.3, a * 0.05, w * 2.4, foot, 0, 0)).add('hull', box(pillar.thick * 1.9, a * 0.05, w * 2, foot, a * 0.05, 0)).add('steel', box(pillar.thick * 1.5, a * 0.03, w * 1.5, foot, a * 0.1, 0));
  for (const z of [-1, 1]) {
    leg.add('steel', rod(0.22, a * 0.3, 0, 0, 0, 12).rotateZ(0.5).translate(foot + pillar.thick * 0.75, a * 0.05, z * w * 0.8));
    leg.add('dark', rod(0.36, a * 0.16, 0, 0, 0, 12).rotateZ(0.5).translate(foot + pillar.thick * 0.75, a * 0.05, z * w * 0.8));
    for (const x of [-0.95, 0, 0.95]) leg.add('steel', rod(0.16, 0.2, foot + x * pillar.thick, a * 0.05, z * w * 1.08, 6));
  }
  for (const m of around(8, 0.5)) {
    solids.box(pillar.thick * 2.3, a * 0.05, w * 2.4, foot, 0, 0, 0, m).box(pillar.thick * 1.9, a * 0.1, w * 2, foot, 0, 0, 0, m).box(pillar.thick * 1.5, a * 0.13, w * 1.5, foot, 0, 0, 0, m);
    // The leaning leg, as a pile of blocks.
    for (let i = 0; i < 16; i++) {
      const [low, high] = [(i / 16) ** 1.4, ((i + 1) / 16) ** 1.4];
      const out = d.pillarRadius(low * coreHeight);
      const back = d.pillarRadius(high * coreHeight) - thick(high) * 1.05;
      solids.box(out - back, (high - low) * coreHeight, w, (out + back) / 2, low * coreHeight, 0, 0, m);
    }
  }
  return kit.put(leg, ...around(8, 0.5));
}

/** Shelves in the seven bays between the pillars; the eighth, at the front, is the way in. */
function library(d: Dims, solids: Solids): Group {
  const { a, pillar } = d;
  const root = new Group();
  const r = pillar.base * 0.8;
  const width = 2 * r * Math.sin(EIGHTH / 2) - pillar.width * 2;
  const tiers = 5;
  const tier = a * 0.105;
  const deep = a * 0.09;
  const shelf: BufferGeometry[] = [];
  const rand = seeded(3);
  const books: Matrix4[] = [];
  const turn = new Quaternion();
  for (let bay = 1; bay < 8; bay++) {
    const angle = bay * EIGHTH;
    const place = (g: BufferGeometry) => g.translate(r, 0, 0).rotateY(angle);
    solids.box(deep, tiers * tier + tier * 0.08, width, r, 0, 0, 0, new Matrix4().makeRotationY(angle));
    for (let t = 0; t <= tiers; t++) shelf.push(place(box(deep, tier * 0.08, width, 0, t * tier, 0)));
    for (let k = 0; k <= 4; k++) shelf.push(place(box(deep, tiers * tier, tier * 0.1, 0, 0, (k / 4 - 0.5) * width)));
    shelf.push(place(box(0.1, tiers * tier, width, 0, 0, 0)));
    turn.setFromAxisAngle(new Vector3(0, 1, 0), angle);
    for (let t = 0; t < tiers; t++) {
      for (const side of [-1, 1]) {
        for (let z = -width / 2 + tier * 0.12; z < width / 2 - tier * 0.2; ) {
          const thick = tier * (0.09 + rand() * 0.12);
          const tall = tier * (0.6 + rand() * 0.28);
          if (rand() > 0.06) {
            const at = new Vector3(r + side * deep * 0.27, t * tier + tier * 0.08 + tall / 2, z + thick / 2).applyQuaternion(turn);
            books.push(new Matrix4().compose(at, turn, new Vector3(deep * 0.42, tall, thick * 0.9)));
          }
          z += thick;
        }
      }
    }
  }
  const all = new InstancedMesh(box(1, 1, 1, 0, -0.5, 0), new MeshStandardMaterial({ roughness: 0.75 }), books.length);
  const tone = new Color();
  books.forEach((m, i) => {
    all.setMatrixAt(i, m);
    all.setColorAt(i, tone.setHSL(0.07 + rand() * 0.04, 0.12 + rand() * 0.3, 0.2 + rand() * 0.45));
  });
  all.receiveShadow = true;
  root.add(new Kit().add('dark', ...shelf).group(), all);
  return root;
}

/** Eight shallow channels running from the pillars to the horizon, with light in the bottom of each. */
function channels(d: Dims): Group {
  const root = new Group();
  const material = new MeshLambertMaterial({ color: 0x191b24, depthWrite: false, depthTest: false });
  const from = d.a * 1.32;
  const length = 7000;
  const strip = (wide: number) => Array.from({ length: 8 }, (_, i) =>
    new PlaneGeometry(length, wide, 60, 1).rotateX(-Math.PI / 2).translate(from + length / 2, 0, 0).rotateY((i + 0.5) * EIGHTH));
  const rings = [1.32, 2.95, 5.2].map((r, i) => new RingGeometry(d.a * r, d.a * (r + [0.1, 0.12, 0.06][i]), 8, 1, EIGHTH / 2).rotateX(-Math.PI / 2));
  const mesh = new Mesh(join([...strip(d.a * 0.2), ...rings]), material);
  mesh.renderOrder = -2;
  const lit = strip(d.a * 0.035).map((g) => {
    // Measured inwards, so the light runs to the core.
    const { position: p, uv } = g.attributes;
    for (let i = 0; i < p.count; i++) uv.setXY(i, Math.hypot(p.getX(i), p.getZ(i)) * -0.12, 0);
    return g;
  });
  const flow = running(0.35, 1.8);
  flow.depthTest = flow.depthWrite = false;
  for (const g of lit) {
    const line = new Mesh(g, flow);
    line.renderOrder = -1;
    root.add(line);
  }
  root.add(mesh);
  return root;
}

// ---------------------------------------------------------------- between and above the floors

function spine(d: Dims): Group {
  const { a, s } = d;
  const root = new Group();
  // Energy from the core up through the cloud, out of its top and into space.
  const roof = d.top + s.floor * 1.1 + s.cloud * 0.62;
  const end = roof + s.cloud * 0.75;
  const beam = (r: number, kind: 1 | 2, from = a, to = roof, wide = r) =>
    new Mesh(new CylinderGeometry(wide, r, to - from, 40, 1, true).translate(0, (from + to) / 2, 0), energy(kind, r, from, to));
  root.add(beam(a * 0.16, 1), beam(a * 0.12, 2, roof, end, a * 0.3));

  // The heavy block the pillars carry.
  const low = d.coreHeight;
  const tall = d.floorY(0) - low;
  const kit = new Kit();
  kit.add('hull', octagon(a * 0.99, tall * 0.1, low)).add('dark', octagon(a * 0.95, tall * 0.12, low - tall * 0.12, a * 0.99), octagon(a * 0.86, tall * 0.8, low + tall * 0.1));
  kit.add('hull', octagon(a * 0.97, tall * 0.05, low + tall * 0.47), octagon(a * 0.99, tall * 0.08, low + tall * 0.92)).add('steel', octagon(a * 0.9, tall * 0.03, low + tall * 0.13), octagon(a * 0.9, tall * 0.03, low + tall * 0.86));
  const wide = side(a * 0.86);
  const face = new Kit();
  face.put(machinery(wide * 0.92, tall * 0.31, 101, { cell: 2, out: 0.95, lights: 0.2 }), new Matrix4().makeTranslation(a * 0.86, low + tall * 0.29, 0));
  face.put(machinery(wide * 0.92, tall * 0.31, 102, { cell: 1.7, out: 0.95, lights: 0.2 }), new Matrix4().makeTranslation(a * 0.86, low + tall * 0.69, 0));
  face.add('glow', box(0.05, 0.08, side(a * 0.97) * 0.8, a * 0.97, low + tall * 0.49, 0));
  face.put(machinery(a * 0.5, side(a * 0.6) * 0.9, 103, { cell: 2, out: 0.8, lights: 0.1 }), new Matrix4().makeRotationX(Math.PI / 2).premultiply(facing(-1)).setPosition(a * 0.6, low - tall * 0.12, 0));
  kit.put(face, ...around(8));
  const buttress = new Kit().add('hull', box(a * 0.13, tall * 0.82, a * 0.12, a * 0.95, low + tall * 0.1, 0)).add('steel', box(a * 0.15, tall * 0.06, a * 0.15, a * 0.95, low + tall * 0.28, 0), box(a * 0.15, tall * 0.06, a * 0.15, a * 0.95, low + tall * 0.68, 0));
  kit.put(buttress, ...around(8, 0.5));
  root.add(kit.group());
  return root;
}

/** The floor being built: a bare frame, two walls hung so far, arms at work, the intake above. */
function building(d: Dims, turning: Turning[], solids: Solids): Group {
  const { a, corner, s, top } = d;
  const root = new Group();
  const h = s.floor;
  const wide = side(a);
  const kit = new Kit();
  kit.add('dark', octagon(a * 0.955, SILL - 0.05)).add('hull', octagon(a * 0.9, 0.05, SILL - 0.05));
  const edge = new Kit().add('steel', box(0.3, 0.3, wide * 0.95, a * 0.95, SILL - 0.3, 0)).add('glow', box(0.05, 0.05, wide * 0.7, a * 0.96, 0.3, 0));
  kit.put(edge, ...around(8));
  // A sill out to where the deck's gangways reach.
  for (const i of [0, 1, -1]) kit.add('hull', box(a * 0.09, 0.1, wide * 0.86, a * 0.975, SILL - 0.1, 0).rotateY(i * EIGHTH));
  solids.disc(a * 0.165, h * 3, 0, top);
  for (let i = 0; i < 8; i++) {
    const height = [1, 1, 1, 0.75, 1, 0.55, 0.85, 1][i] * h;
    const post = new Kit();
    // Lattice posts: four rails and the lacing between them.
    for (const [x, z] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) post.add('steel', box(0.16, height - SILL, 0.16, x, SILL, z));
    for (let y = SILL; y + 1 < height; y += 1) {
      const lean = Math.round(y) % 2 ? 0.67 : -0.67;
      for (const z of [-0.4, 0.4]) post.add('dark', box(0.07, 1.25, 0.07, 0, -0.6, 0).rotateZ(lean).translate(0, y + 0.5, z));
      for (const x of [-0.4, 0.4]) post.add('dark', box(0.07, 1.25, 0.07, 0, -0.6, 0).rotateX(lean).translate(x, y + 0.5, 0));
    }
    post.add('hull', box(1.3, 0.5, 1.3, 0, SILL, 0), box(1.15, 0.25, 1.15, 0, height - 0.25, 0));
    const place = new Matrix4().makeRotationY((i + 0.5) * EIGHTH).multiply(new Matrix4().makeTranslation(corner - 0.9, 0, 0));
    kit.put(post, place);
    solids.box(1.3, SILL + 0.5, 1.3, 0, top, 0, 0, place).box(1, height, 1, 0, top, 0, 0, place);
    const beam = new Kit();
    for (const y of [0, 0.7]) beam.add('steel', box(0.14, 0.14, wide * 0.94, a - 0.7, h - 0.9 + y, 0));
    for (let k = 0; k < 12; k++) beam.add('dark', box(0.07, 0.95, 0.07, 0, -0.47, 0).rotateX(k % 2 ? 0.85 : -0.85).translate(a - 0.7, h - 0.5, ((k + 0.5) / 12 - 0.5) * wide * 0.9));
    if (i !== 5 && i !== 4 && i !== 2) kit.put(beam, new Matrix4().makeRotationY(i * EIGHTH));
    if (i % 2) kit.add('steel', box(0.2, 0.2, wide * 0.94, a - 0.8, h * 0.5, 0).rotateY(i * EIGHTH));
  }
  for (const i of [3, 4]) {
    const wall = new Kit().add('dark', box(0.4, h - SILL, wide * 0.94, a - 0.6, SILL, 0));
    wall.put(machinery(wide * 0.9, h * 0.9, 110 + i, { cell: 2.4, out: 0.4 }), new Matrix4().makeRotationY(Math.PI).setPosition(a - 0.8, h * 0.52, 0));
    kit.put(wall, new Matrix4().makeRotationY(i * EIGHTH));
    solids.box(1.2, h, wide * 0.94, a - 0.9, top, 0, 0, new Matrix4().makeRotationY(i * EIGHTH));
  }

  const arm = (angle: number, shoulder: number, elbow: number) => {
    const turn = new Matrix4().makeRotationY(angle).multiply(new Matrix4().makeTranslation(a * 0.6, SILL + 1.2, 0));
    kit.put(robotArm(h, shoulder, elbow), turn);
    solids.disc(1.7, SILL + 1.2, Math.cos(angle) * a * 0.6, top, -Math.sin(angle) * a * 0.6).disc(1, SILL + 4, Math.cos(angle) * a * 0.6, top, -Math.sin(angle) * a * 0.6);
  };
  arm(0.35, -0.5, 1.5);
  arm(-0.95, 0.25, -1.35);
  arm(2.5, -0.35, -0.9);
  root.add(kit.group());

  // Loose pieces on their way in, and the rings that draw the cloud down.
  const rand = seeded(23);
  const loose = new Kit();
  for (let i = 0; i < 34; i++) {
    const size = 0.4 + rand() * 1.3;
    const angle = rand() * Math.PI * 2;
    const r = a * (0.3 + rand() * 0.8);
    loose.add(i % 4 ? 'hull' : 'brass', flat(new IcosahedronGeometry(size, 0)).scale(0.6, 1.3, 0.6).rotateZ(rand() * 3).translate(Math.cos(angle) * r, h * (0.85 + rand() * 0.9), Math.sin(angle) * r));
  }
  const drift = loose.group();
  root.add(drift);
  turning.push([drift, 0.1]);
  [0.5, 0.78, 1.15, 1.7].forEach((r, i) => {
    const ring = new Kit().add('steel', new TorusGeometry(a * r, a * 0.018, 8, 96).rotateX(Math.PI / 2)).add('glow', new TorusGeometry(a * r * 0.975, a * 0.005, 5, 96).rotateX(Math.PI / 2));
    const node = new Kit().add('dark', box(a * 0.07, a * 0.06, a * 0.1, a * r, -a * 0.03, 0)).add('brass', box(a * 0.08, a * 0.02, a * 0.05, a * r, -a * 0.01, 0));
    ring.put(node, ...around(8 + i * 4));
    const hoop = ring.group();
    hoop.position.y = h * (1.12 + i * 0.27);
    root.add(hoop);
    turning.push([hoop, (i % 2 ? -1 : 1) * (0.5 - i * 0.1)]);
  });
  root.position.y = top;
  root.userData.stop = s.floors + 1;
  return root;
}

export class Tower {
  readonly root = new Group();
  private turning: Turning[] = [];
  /** What stands on the ground and on the floor being built. */
  readonly solids = new Solids();

  constructor(d: Dims) {
    this.root.add(channels(d), core(d, this.turning, this.solids), spine(d), building(d, this.turning, this.solids));
  }

  update(dt: number) {
    glow.time.value += dt;
    for (const [object, speed] of this.turning) object.rotation.y += speed * dt;
  }
}
