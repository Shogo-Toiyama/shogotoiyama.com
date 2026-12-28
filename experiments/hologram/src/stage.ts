import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { crystalShards } from '../../cloud-layout/src/crystal';

// What projects the body: the eight crystals of the rift, the star that broke on the way in,
// come back together lying flat under its feet. Their light draws a circle and a beam.

export const stage = {
  time: { value: 0 },
  /** 0: the shards hang scattered. 1: the star is whole. */
  gather: { value: 1 },
  /** How bright the circle and the beam are. */
  power: { value: 1 },
  /** 0: night sky. 1: sunset clouds, the hardest place to see light in. */
  daylight: { value: 0 },
};

const LENGTHS = [0.6, 0.48, 0.56, 0.46, 0.6, 0.5, 0.54, 0.45];

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
}

function crystals() {
  const rand = random(7);
  const position: number[] = [];
  const normal: number[] = [];
  const center: number[] = [];
  const away: number[] = [];
  const surface: number[] = [];
  LENGTHS.forEach((length, i) => {
    const angle = (i / LENGTHS.length) * Math.PI * 2;
    const out = new Vector3(Math.cos(angle), 0.1, Math.sin(angle)).normalize();
    const lie = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), out);
    const middle = out.clone().multiplyScalar(0.36 + length / 2);
    for (const shard of crystalShards(length, 0.062, 11, rand)) {
      const at = shard.center.clone().applyQuaternion(lie).add(middle);
      const scatter = [out.x * (0.5 + rand() * 1.5) + rand() - 0.5, 0.3 + rand() * 2.1, out.z * (0.5 + rand() * 1.5) + rand() - 0.5];
      const spin = rand();
      for (const face of shard.faces) {
        const n = face.normal.clone().applyQuaternion(lie);
        for (let k = 1; k + 1 < face.points.length; k++) {
          for (const p of [face.points[0], face.points[k], face.points[k + 1]]) {
            position.push(...p.clone().applyQuaternion(lie).toArray());
            normal.push(...n.toArray());
            center.push(...at.toArray());
            away.push(...scatter);
            surface.push(face.inner, spin, i);
          }
        }
      }
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('center', new Float32BufferAttribute(center, 3));
  geometry.setAttribute('away', new Float32BufferAttribute(away, 3));
  geometry.setAttribute('surface', new Float32BufferAttribute(surface, 3));
  const material = new ShaderMaterial({
    uniforms: stage,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 center, away, surface;
      uniform float time, gather;
      varying vec3 vNormalWorld, vWorld;
      varying float vInner, vCrystal;
      mat3 turn(float a, float b) {
        float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
        return mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca) * mat3(1.0, 0.0, 0.0, 0.0, cb, sb, 0.0, -sb, cb);
      }
      void main() {
        // Each shard sets off at its own moment and arrives without a bump.
        float t = clamp((gather * 1.5 - surface.y * 0.5), 0.0, 1.0);
        float home = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
        float loose = 1.0 - home;
        mat3 spin = turn(loose * (4.0 + surface.y * 5.0) + loose * time * 0.3, loose * (surface.y * 9.0 - 4.0));
        vec3 local = spin * position;
        vec3 at = center + away * loose + vec3(0.0, sin(time * 0.7 + surface.y * 20.0) * 0.06 * loose, 0.0);
        at.y += 0.012 * sin(time * 0.9 + surface.z * 0.785) * home;
        vec4 world = modelMatrix * vec4(at + local, 1.0);
        vWorld = world.xyz;
        vNormalWorld = mat3(modelMatrix) * (spin * normal);
        vInner = surface.x;
        vCrystal = surface.z;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time, gather, power;
      varying vec3 vNormalWorld, vWorld;
      varying float vInner, vCrystal;
      void main() {
        vec3 n = normalize(vNormalWorld);
        vec3 v = normalize(cameraPosition - vWorld);
        if (dot(n, v) < 0.0) n = -n;
        float tone = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.8, 0.5)));
        float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
        float through = 0.5 + 0.5 * sin(dot(refract(-v, n, 0.7), vec3(5.0, 7.0, 3.0)));
        float glint = pow(max(dot(reflect(-v, n), normalize(vec3(-0.45, 0.7, 0.5))), 0.0), 30.0);
        vec3 color = mix(vec3(0.07, 0.012, 0.03), vec3(0.62, 0.13, 0.03), smoothstep(0.15, 0.95, tone));
        color += vec3(0.9, 0.30, 0.06) * (through * through * 0.35 + rim * 0.6) + vec3(1.0, 0.85, 0.7) * glint;
        // Lit from inside, a pulse running round the star.
        float pulse = 0.5 + 0.5 * cos(vCrystal * 0.785 - time * 1.4);
        color += vec3(1.3, 0.30, 0.04) * power * (0.05 + 0.4 * pulse * through * through);
        color += vec3(2.0, 0.7, 0.2) * vInner * (1.0 - gather) * 0.4;
        gl_FragColor = vec4(color * 0.8, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** The circle drawn on the air: rings, a graduated scale and letters nobody can read. */
function circle() {
  const material = new ShaderMaterial({
    uniforms: stage,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    vertexShader: `varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float time, power;
      varying vec2 p;
      float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
      float ring(float r, float at, float width) {
        float w = max(fwidth(r), 0.0005);
        return smoothstep(width + w, width, abs(r - at));
      }
      void main() {
        float r = length(p);
        float a = atan(p.y, p.x) / 6.2831853;
        float drawn = smoothstep(0.0, 0.7, power);
        float light = ring(r, 0.33, 0.003) + 0.5 * ring(r, 0.352, 0.001) + ring(r, 1.02, 0.003) + 0.6 * ring(r, 1.17, 0.0015);
        // Graduations, every fifth one longer.
        float ticks = fract(a * 120.0 + time * 0.12);
        float longer = step(fract(floor(a * 120.0 + time * 0.12) / 5.0), 0.01);
        light += 0.7 * step(ticks, 0.14) * step(1.17, r) * step(r, 1.19 + 0.025 * longer);
        // Letters: cells on a ring, each a 3 by 5 pattern with a mirrored half.
        float turn = a * 64.0 - time * 0.25;
        vec2 cell = vec2(fract(turn), (r - 1.05) / 0.09);
        if (cell.y > 0.0 && cell.y < 1.0 && cell.x > 0.2 && cell.x < 0.8) {
          vec2 dot_ = floor(vec2((cell.x - 0.2) / 0.6 * 4.0, cell.y * 5.0));
          light += 0.75 * step(0.5, hash(dot_ + floor(turn) * 7.0));
        }
        light *= step(fract(a + 0.25), drawn);
        float glow = exp(-r * 2.6) * 0.55 * power;
        vec3 color = vec3(1.0, 0.50, 0.20) * light * 0.9 * power + vec3(1.0, 0.36, 0.14) * glow;
        gl_FragColor = vec4(color * smoothstep(1.35, 1.2, r), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new PlaneGeometry(2.8, 2.8), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.02;
  return mesh;
}

function beam() {
  const geometry = new CylinderGeometry(0.78, 0.34, 2.3, 64, 1, true);
  geometry.translate(0, 1.15, 0);
  const material = new ShaderMaterial({
    uniforms: stage,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv2; varying vec3 vN, vV;
      void main() {
        vUv2 = uv; vN = normalMatrix * normal;
        vec4 view = modelViewMatrix * vec4(position, 1.0); vV = -view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time, power;
      varying vec2 vUv2; varying vec3 vN, vV;
      void main() {
        float side = abs(dot(normalize(vN), normalize(vV)));
        float streaks = 0.6 + 0.4 * sin(vUv2.x * 75.0 + time * 0.5) * sin(vUv2.x * 31.0 - time * 0.3);
        // Multisampling can carry uv just past 1, and one NaN here would black out the bloom.
        float fade = pow(clamp(1.0 - vUv2.y, 0.0, 1.0), 1.8);
        vec3 color = mix(vec3(0.45, 0.62, 1.0), vec3(1.0, 0.42, 0.16), fade);
        gl_FragColor = vec4(color * side * streaks * fade * 0.17 * power, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 4;
  return mesh;
}

/** A stand-in for the world, only to judge the hologram against. */
function sky() {
  const material = new ShaderMaterial({
    uniforms: stage,
    side: BackSide,
    depthWrite: false,
    vertexShader: `varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float daylight;
      varying vec3 dir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float cloud(vec3 p) { return noise(p) * 0.5 + noise(p * 2.1) * 0.27 + noise(p * 4.3) * 0.15 + noise(p * 9.0) * 0.08; }
      void main() {
        vec3 d = normalize(dir);
        vec3 color = mix(vec3(0.016, 0.010, 0.026), vec3(0.004, 0.004, 0.011), smoothstep(-0.1, 0.6, d.y));
        float river = cloud(d * 3.0 + 4.0) * exp(-pow((d.y * 0.8 + d.x * 0.7 - 0.12) * 3.2, 2.0));
        color += vec3(0.13, 0.055, 0.07) * river * river;
        vec3 cell = floor(d * 420.0);
        color += vec3(0.9, 0.88, 1.0) * step(0.9965, hash(cell)) * smoothstep(0.5, 0.1, length(fract(d * 420.0) - 0.5)) * hash(cell + 3.0);
        float top = mix(-0.17, 0.5, daylight) + 0.13 * (cloud(d * 4.0) - 0.5) + 0.05 * (cloud(d * 14.0) - 0.5);
        float billow = cloud(d * vec3(7.0, 11.0, 7.0) + 9.0);
        vec3 pink = mix(vec3(0.20, 0.085, 0.115), vec3(0.72, 0.33, 0.24), smoothstep(0.25, 0.8, billow));
        color = mix(color, pink * mix(0.16, 0.9, daylight), smoothstep(0.02, -0.03, d.y - top));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new SphereGeometry(40, 48, 32), material);
  mesh.renderOrder = -1;
  return mesh;
}

export function buildStage() {
  const pedestal = new Group();
  const star = crystals();
  star.position.y = -0.1;
  const rings = circle();
  pedestal.add(star, rings, beam());
  return { pedestal, star, sky: sky() };
}
