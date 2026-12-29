import {
  AdditiveBlending,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three';
import { crystalShards } from '../clouds/crystal';
import { DAIS, daisSurface, SOCKETS } from './dais';

// What projects the body: the eight crystals of the rift, which broke on the way in, come back together
// in the eight sockets of the stage and stay there for good, giving the deck its power. While there is a
// body, their light also draws a circle and a beam. All in metres, from the floor under the stage.

export const stage = {
  time: { value: 0 },
  /** 0: the sockets are empty. 1: all eight stones are whole. */
  gather: { value: 0 },
  /** How bright the circle and the beam are. */
  power: { value: 1 },
};

/** All but alike: each fills its socket. */
const LENGTHS = [1.16, 1.06, 1.13, 1.08, 1.17, 1.09, 1.14, 1.05];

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
    // Lying in its socket, a good part of it below the rim.
    const lie = SOCKETS[i].clone().multiply(new Matrix4().makeTranslation(0.045, 0, 0));
    const out = new Vector3().setFromMatrixPosition(lie).setY(0).normalize();
    for (const shard of crystalShards(length, 0.15, 11, rand)) {
      const at = shard.center.clone().applyMatrix4(lie);
      const scatter = [out.x * (0.5 + rand() * 1.5) + rand() - 0.5, 0.45 + rand() * 2.1, out.z * (0.5 + rand() * 1.5) + rand() - 0.5];
      const spin = rand();
      for (const face of shard.faces) {
        const n = face.normal.clone().transformDirection(lie);
        for (let k = 1; k + 1 < face.points.length; k++) {
          for (const p of [face.points[0], face.points[k], face.points[k + 1]]) {
            position.push(...p.clone().add(shard.center).applyMatrix4(lie).sub(at).toArray());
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
        vec3 local = spin * position * smoothstep(0.0, 0.3, t);
        vec3 at = mix(vec3(0.0, 0.5, 0.0) + away * 1.1, center, home) + vec3(0.0, 0.5 * loose * home, 0.0);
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
        // Lit from inside, a pulse running round the stage.
        float pulse = 0.5 + 0.5 * cos(vCrystal * 0.785 - time * 1.4);
        color += vec3(1.3, 0.30, 0.04) * max(power, 0.7 * gather) * (0.05 + 0.4 * pulse * through * through);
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

/** Light on the stage: always a line from every stone to a ring that takes their power on, and with the body a circle of rings, a graduated scale and letters nobody can read. */
function circle() {
  const material = new ShaderMaterial({
    uniforms: stage,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    vertexShader: `varying vec2 p; void main() { p = position.xz * vec2(0.5, -0.5); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float time, power, gather;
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
        color *= smoothstep(1.35, 1.2, r);
        // The way of the power: out of each stone, and round the rim to where the lines in the floor begin.
        float turned = atan(p.y, p.x) / 0.78539816;
        float side = (turned - floor(turned + 0.5)) * 0.78539816;
        float out_ = r * cos(side);
        float feed = ring(out_, 1.29, 0.011) + ring(r * sin(side), 0.0, 0.011) * step(abs(side), 0.3) * step(0.99, out_) * step(out_, 1.29);
        float along = out_ < 1.27 ? out_ * 1.6 : 2.06 + abs(side) * 0.8;
        float run = pow(0.5 + 0.5 * cos((along - time * 0.45) * 6.2831853), 8.0);
        color += vec3(1.0, 0.36, 0.07) * feed * (0.9 + 1.3 * run) * smoothstep(0.75, 1.0, gather);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(daisSurface(0, DAIS.rim.r, 0.015), material);
}

function beam() {
  const geometry = new CylinderGeometry(1.56, 0.68, 4.6, 64, 1, true);
  geometry.translate(0, DAIS.top.y + 2.3, 0);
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

export function buildStage() {
  const projection = beam();
  return { pedestal: new Group().add(crystals(), circle(), projection), beam: projection };
}
