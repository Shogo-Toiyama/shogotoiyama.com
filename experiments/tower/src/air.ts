import {
  AdditiveBlending, BackSide, Color, CubeCamera, HalfFloatType, LinearFilter, Material, Mesh, PMREMGenerator, Scene, ShaderChunk, ShaderMaterial, SphereGeometry, Vector3, Vector4, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import { billowNoise } from '../../cloud-layout/src/noise';

// Space itself is empty; round the tower hangs a fine mist, let down by the cloud. It is thickest on
// the ground and under the cloud, and gone above it. Every material works out for itself how much of
// it lies before the eye, so edges stay clean and glass, smoke and light sit in it properly.

/** Towards the sun. */
export const SUN = new Vector3(0.75, 0.62, 0.55).normalize();
const vec3 = (v: Vector3 | Color) => `vec3(${v.toArray().map((x) => x.toFixed(4)).join(', ')})`;

/** Noise in packed round lumps, tiling, for cloud and planet. */
export const billows = { value: billowNoise() };

/** How far a lamp's glow reaches into the mist, in metres. */
const LAMP = 13;

/** Shared by every material: change a value here and the whole world follows. */
export const air = {
  /** Density on the ground, how high that reaches (m), density everywhere, density under the cloud. */
  airMist: { value: new Vector4() },
  /** Height of the cloud's underside. */
  airRoof: { value: 300 },
  /** Amber lights that glow into the mist: where, and how strongly. */
  airLamps: { value: [new Vector4(), new Vector4(), new Vector4()] },
  /** How much contrast and colour distance takes; 1 is usual. */
  airFade: { value: 1 },
};

/** How thick the mist is; 1 is usual. */
export function setHaze(amount: number) {
  air.airMist.value.set(0.0066 * amount, 26, 0.0005 * amount, 0.0016 * amount);
}
setHaze(1);

export const airGLSL = /* glsl */ `
uniform vec4 airMist;
uniform float airRoof;
uniform vec4 airLamps[3];
uniform float airFade;
const vec3 SUN = ${vec3(SUN)};
/** All the mist from the ground up to a height. */
float airBelow(float y) {
  float low = min(y, airRoof);
  float over = 45.0 * (1.0 - exp(-max(y - airRoof, 0.0) / 45.0));
  return -airMist.x * airMist.y * exp(-max(y, 0.0) / airMist.y) + airMist.z * (low + over) + airMist.w * (28.0 * exp((low - airRoof) / 28.0) + over);
}
/** How much of what lies \`far\` along a way still reaches the eye. */
float airClear(vec3 eye, vec3 way, float far) {
  float rise = way.y * far;
  if (abs(rise) < 0.05) rise = 0.05;
  return exp(-far * (airBelow(eye.y + rise) - airBelow(eye.y)) / rise);
}
/** The mist's own colour: indigo, silver towards the sun. */
vec3 airColor(vec3 way) {
  float c = max(0.0, dot(way, SUN) * 0.5 + 0.5);
  float c2 = c * c;
  float c8 = c2 * c2 * c2 * c2;
  return vec3(0.0145, 0.0250, 0.066) * (0.7 + 0.6 * c) + vec3(0.055, 0.080, 0.150) * c8 * c2 + vec3(0.30, 0.38, 0.55) * pow(c, 60.0);
}
/** Light scattered to the eye from the mist round the lamps, summed along the whole way. */
vec3 airGlow(vec3 eye, vec3 way, float far) {
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    if (airLamps[i].w <= 0.0) continue;
    vec3 q = eye - airLamps[i].xyz;
    float b = dot(way, q);
    // The light falls off fast past ${LAMP} m, so it stays a glow about its lamp and never tints the whole sky.
    float h2 = max(dot(q, q) - b * b, 0.0) + ${LAMP * LAMP}.0;
    float h = sqrt(h2);
    float e = far + b;
    sum += airLamps[i].w * ${LAMP ** 3}.0 * (0.5 / h2) * (e / (e * e + h2) - b / (b * b + h2) + (atan(e / h) - atan(b / h)) / h);
  }
  return vec3(1.0, 0.36, 0.075) * sum;
}
/**
 * What distance does to things, mist or none: the darks lift, the lights sink, and colours lean to the
 * blue of the air between. Lamps burn through it, so the amber stays amber.
 */
vec3 airPale(vec3 color, float far, float share) {
  float k = airFade * share * (1.0 - exp(-max(far - 45.0, 0.0) / 330.0));
  if (k <= 0.001) return color;
  k *= 1.0 - 0.85 * smoothstep(0.25, 0.9, color.r - color.b);
  const vec3 MIDDLE = vec3(0.092, 0.118, 0.190);
  float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
  vec3 pale = mix(color, light * vec3(0.86, 0.98, 1.36), min(0.45 * k, 0.9));
  return MIDDLE * pow(max(pale, 1e-4) / MIDDLE, vec3(1.0 - min(0.46 * k, 0.85)));
}
vec3 throughAir(vec3 color, vec3 eye, vec3 offset) {
  float far = max(length(offset), 1e-3);
  vec3 way = offset / far;
  return mix(airColor(way), color, airClear(eye, way, far)) + airGlow(eye, way, far);
}
`;

// Three's own fog is replaced: whatever would have had it is seen through this air instead.
ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vAir;\n#endif';
ShaderChunk.fog_vertex = '#ifdef USE_FOG\nvAir = mvPosition.xyz * mat3(viewMatrix);\n#endif';
ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\nvarying vec3 vAir;\n${airGLSL}\n#endif`;
ShaderChunk.fog_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb = throughAir(airPale(gl_FragColor.rgb, length(vAir), 1.0), cameraPosition, vAir);\n#endif';
Material.prototype.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, air);
};

// ---------------------------------------------------------------- space

const noiseGLSL = /* glsl */ `
float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float sum = 0.0, size = 0.5;
  for (int i = 0; i < 6; i++) { sum += noise(p) * size; p = p.yzx * 2.03 + 7.1; size *= 0.5; }
  return sum;
}`;

const wayVertex = /* glsl */ `
varying vec3 way;
void main() {
  way = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Space with its drifts of dust and gas, painted once into a cube. */
function paintSpace(renderer: WebGLRenderer) {
  const target = new WebGLCubeRenderTarget(1024, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
  const scene = new Scene();
  const ball = new Mesh(new SphereGeometry(10, 48, 32), new ShaderMaterial({
    side: BackSide,
    vertexShader: wayVertex,
    fragmentShader: /* glsl */ `
      varying vec3 way;
      ${noiseGLSL}
      void main() {
        vec3 d = normalize(way);
        // One long river of light across the sky, broken by dark dust.
        vec3 pole = normalize(vec3(0.42, 0.62, -0.66));
        float off = dot(d, pole);
        vec3 warp = vec3(fbm(d * 2.1), fbm(d * 2.1 + 9.0), fbm(d * 2.1 + 21.0)) - 0.5;
        float gas = fbm(d * 2.6 + warp * 2.4);
        float fine = fbm(d * 7.0 + warp * 3.0 + 4.0);
        float river = exp(-pow(off + (gas - 0.5) * 0.5, 2.0) * 9.0);
        float dust = smoothstep(0.46, 0.66, fbm(d * 4.2 + warp * 3.2 + 31.0)) * exp(-off * off * 14.0);
        vec3 color = vec3(0.0035, 0.0050, 0.0135);
        color += vec3(0.020, 0.032, 0.085) * river * (0.25 + 1.5 * gas * fine * 2.0);
        color += vec3(0.055, 0.038, 0.105) * pow(max(gas - 0.42, 0.0) * 3.0, 2.0) * river;
        color += vec3(0.012, 0.050, 0.085) * pow(max(fbm(d * 1.7 + 50.0) - 0.48, 0.0) * 4.0, 2.0) * (0.3 + fine);
        color *= 1.0 - 0.8 * dust;
        gl_FragColor = vec4(color, 1.0);
      }`,
  }));
  scene.add(ball);
  const eye = new CubeCamera(0.1, 100, target);
  eye.update(renderer, scene);
  ball.geometry.dispose();
  ball.material.dispose();
  return target.texture;
}

/** The dome of space: the painted dust, stars, and the sun, all seen through the air. */
export function sky(renderer: WebGLRenderer) {
  const dome = new Mesh(new SphereGeometry(9000, 48, 32), new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { space: { value: paintSpace(renderer) } },
    vertexShader: wayVertex,
    fragmentShader: /* glsl */ `
      uniform samplerCube space;
      varying vec3 way;
      ${airGLSL}
      vec3 hash3(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yxx) * p.zyx);
      }
      /** One layer of stars: few bright, many faint, none quite the same white. */
      vec3 stars(vec3 d, float scale, float share, float size) {
        vec3 p = d * scale;
        vec3 cell = floor(p);
        vec3 pick = hash3(cell);
        if (pick.x > share) return vec3(0.0);
        vec3 own = hash3(cell + 71.0);
        float near = length(fract(p) - 0.3 - 0.4 * own);
        float bright = 0.08 + 1.6 * pow(pick.y, 7.0);
        return mix(vec3(1.0, 0.82, 0.62), vec3(0.62, 0.76, 1.0), pick.z) * bright * smoothstep(size, 0.0, near);
      }
      void main() {
        vec3 d = normalize(way);
        // The cube is painted from inside, as three reads its own cubes.
        vec3 dust = textureCube(space, vec3(-d.x, d.yz)).rgb;
        float thick = 0.02 + dot(dust, vec3(1.6));
        vec3 color = dust + stars(d, 95.0, 0.045, 0.10) * 1.5 + stars(d, 210.0, thick, 0.2) * 0.6;
        float c = dot(d, SUN);
        color += vec3(0.92, 0.96, 1.06) * (22.0 * smoothstep(0.99974, 0.99986, c) + 0.55 * exp((c - 1.0) * 900.0) + 0.09 * exp((c - 1.0) * 60.0));
        // The mist's far edge, seen flat on: from high up it still softens the horizon.
        color = mix(color, airColor(d), exp(-max(d.y, 0.0) * 13.0));
        gl_FragColor = vec4(throughAir(color, cameraPosition, d * 30000.0), 1.0);
      }`,
  }));
  Object.assign(dome.material.uniforms, air);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  return dome;
}

/** The planet: banded, half in its own night, with a lit skin of air. */
export function planet(radius: number, place: Vector3) {
  const material = (skin: boolean) => new ShaderMaterial({
    depthWrite: false,
    transparent: false,
    ...(skin && { side: BackSide, blending: AdditiveBlending }),
    uniforms: { billows, ...air },
    vertexShader: /* glsl */ `
      varying vec3 at;
      varying vec3 seen;
      void main() {
        at = normalize(position);
        seen = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * vec4(seen + cameraPosition, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform highp sampler3D billows;
      varying vec3 at;
      varying vec3 seen;
      ${airGLSL}
      const vec3 DAY = normalize(vec3(-0.02, 0.62, 0.78));
      void main() {
        vec3 n = normalize(at);
        vec3 way = normalize(seen);
        float day = dot(n, DAY);
        float rim = 1.0 - abs(dot(n, way));
      ${skin ? /* glsl */ `
        // Seen from inside: the skin is brightest just off the planet's edge and fades outward.
        float edge = pow(max(0.0, 1.0 - rim) * 3.4, 2.2);
        vec3 color = vec3(0.16, 0.30, 0.75) * min(edge, 1.4) * smoothstep(-0.35, 0.6, day) * 0.55;
        gl_FragColor = vec4(color * airClear(cameraPosition, way, length(seen)), 1.0);
      ` : /* glsl */ `
        vec3 q = vec3(n.x, n.y * 1.0, n.z);
        float bend = texture(billows, q * 0.9 + 0.2).r;
        float band = n.y * 5.0 + n.x * 1.2 + bend * 1.5;
        float a = texture(billows, vec3(n.xz * 0.55 + bend * 0.12, band * 0.21)).r;
        float b = texture(billows, vec3(n.xz * 1.7 + a * 0.25, band * 0.7)).r;
        float tone = smoothstep(0.25, 0.8, a * 0.65 + b * 0.35);
        vec3 ground = mix(vec3(0.045, 0.065, 0.16), vec3(0.30, 0.37, 0.58), tone);
        ground = mix(ground, vec3(0.42, 0.34, 0.42), 0.35 * smoothstep(0.35, 0.8, 0.5 + 0.5 * sin(band * 1.7)));
        vec3 color = ground * (0.95 * smoothstep(-0.08, 0.9, day) + 0.012);
        color += vec3(0.14, 0.27, 0.70) * pow(rim, 3.2) * smoothstep(-0.25, 0.55, day) * 0.9;
        gl_FragColor = vec4(throughAir(airPale(color, 900.0, 0.6), cameraPosition, seen), 1.0);
      `}
      }`,
  });
  const body = new Mesh(new SphereGeometry(radius, 96, 64), material(false));
  const skin = new Mesh(new SphereGeometry(radius * 1.045, 96, 64), material(true));
  body.renderOrder = -5;
  skin.renderOrder = -6;
  for (const mesh of [body, skin]) mesh.position.copy(place);
  return [skin, body];
}

/** What polished metal has to mirror: this world, not a studio. Space, the pale cloud above, the dark ground, the sun. */
export function surroundLight(renderer: WebGLRenderer) {
  const scene = new Scene();
  const ball = new Mesh(new SphereGeometry(10, 48, 32), new ShaderMaterial({
    side: BackSide,
    vertexShader: wayVertex,
    fragmentShader: /* glsl */ `
      varying vec3 way;
      ${noiseGLSL}
      void main() {
        vec3 d = normalize(way);
        float c = dot(d, ${vec3(SUN)});
        vec3 color = mix(vec3(0.10, 0.13, 0.26), vec3(0.03, 0.04, 0.10), smoothstep(0.0, 0.5, d.y));
        // The lit cloud overhead, its near edge and its folds.
        float folds = fbm(d * 3.0);
        color += vec3(0.80, 0.62, 1.05) * smoothstep(0.32, 0.75, d.y + (folds - 0.5) * 0.5) * (0.35 + 1.3 * folds);
        // A broad soft light on the sun's side, and the sun.
        color += vec3(0.95, 1.0, 1.15) * (1.5 * pow(max(c, 0.0), 5.0) + 9.0 * pow(max(c, 0.0), 70.0));
        // The planet's glow, low on the far side.
        color += vec3(0.22, 0.30, 0.62) * 1.6 * smoothstep(0.90, 0.99, dot(d, normalize(vec3(-0.86, 0.06, -0.5))));
        color = mix(color, vec3(0.022, 0.026, 0.045), smoothstep(0.02, -0.12, d.y));
        // The heart lights the world a little from below.
        color += vec3(0.50, 0.17, 0.03) * 0.35 * smoothstep(-0.2, -1.0, d.y);
        gl_FragColor = vec4(color, 1.0);
      }`,
  }));
  scene.add(ball);
  const maker = new PMREMGenerator(renderer);
  const { texture } = maker.fromScene(scene, 0.02);
  maker.dispose();
  ball.geometry.dispose();
  ball.material.dispose();
  return texture;
}
