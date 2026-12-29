import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { billows } from '../clouds/noise';
import { EIGHTH, seeded, SILL, type Dims, type Settings } from './dims';
import { gapAt, T } from './doors';

// White vapour let out as the leaves part: first it leaks from the gap between them, then it wells up
// softly along their foot and rolls out over the deck. Each puff's whole life is worked out from the
// time since the doors began, so it can be paused, slowed or replayed.

export class Smoke {
  readonly mesh: Mesh;
  private uniforms = { age: { value: 0 }, ground: { value: 0 }, fade: { value: 1 }, billows,
    /** How hard it is blown out, how it curls, how wide it spreads. */
    move: { value: new Vector3(1, 1, 1) },
    /** How thick it is, how long it stays, how torn it goes. */
    look: { value: new Vector3(1, 1, 0.6) },
  };

  constructor(d: Dims) {
    const rand = seeded(77);
    const half = d.a * Math.tan(EIGHTH / 2);
    const h = d.s.floor / 2 - SILL;
    const origin: number[] = [];
    const velocity: number[] = [];
    /** Birth, life, size at the end, seed. */
    const life: number[] = [];
    const puff = (face: number, u: number, v: number, out: number, across: number, up: number, birth: number, lasts: number, size: number) => {
      const angle = face * EIGHTH;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const turn = (x: number, z: number) => [c * x + s * z, -s * x + c * z];
      const [ox, oz] = turn(d.a - 0.4, -u);
      const [vx, vz] = turn(out, -across);
      origin.push(ox, SILL + h + v, oz);
      velocity.push(vx, up, vz);
      life.push(birth, lasts, size, rand());
    };
    const part = T.shift[0];
    // The gap, from the first crack until the leaves swing away. More of it low down, where the cold vapour lies.
    for (let i = 0; i < 130; i++) {
      const [u, v] = gapAt(d, rand() ** 1.35 * 0.97, rand() < 0.5);
      const birth = part + 0.02 + rand() ** 1.3 * 0.95;
      // The first breath is the hardest.
      const force = 1 - 0.6 * ((birth - part) / 0.97);
      puff(0, u + (rand() - 0.5) * 0.5, v, (3 + rand() * 7) * force, (rand() - 0.5) * 3.4 * force, -0.3 + rand() * 0.6, birth, 0.6 + rand() * 0.8, 1 + rand() * 1.5);
    }
    // The foot: it starts under the gap and runs out to both sides.
    for (const face of [0, 1, -1]) {
      for (let i = 0; i < (face ? 26 : 92); i++) {
        const u = (rand() * 2 - 1) * (face ? 1 : Math.sqrt(rand()));
        const late = face ? 0.75 + 0.35 * (1 - u * face) : 0.3 + 0.55 * Math.abs(u);
        puff(face, u * half * 0.96, -h + 0.2 + rand() * 0.5, 4 + rand() * 12, u * 4 + (rand() - 0.5) * 4, 0.5 + rand() * 1.5, part + late + rand() * 1.1, 1.4 + rand() * 1.5, 2.2 + rand() * 2.8);
      }
    }
    const geometry = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(1, 1);
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('uv', quad.attributes.uv);
    geometry.setAttribute('origin', new InstancedBufferAttribute(new Float32Array(origin), 3));
    geometry.setAttribute('velocity', new InstancedBufferAttribute(new Float32Array(velocity), 3));
    geometry.setAttribute('life', new InstancedBufferAttribute(new Float32Array(life), 4));
    geometry.instanceCount = life.length / 4;
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 origin;
        attribute vec3 velocity;
        attribute vec4 life;
        uniform float age;
        uniform vec3 move;
        uniform vec3 look;
        varying vec2 at;
        /** Its life so far, 0 to 1, and how much of it there is. */
        varying float gone;
        varying float left;
        varying float seed;
        varying float high;
        varying float warm;
        varying float since;
        void main() {
          float t = age - life.x;
          float k = clamp(t / (life.y * 1.45 * look.y), 0.0, 1.0);
          gone = k;
          since = t;
          seed = life.w;
          at = uv - 0.5;
          left = t < 0.0 || k >= 1.0 ? 0.0 : smoothstep(0.0, 0.10, k) * pow(1.0 - k, 1.7);
          // Shot out, then stopped by the air within a moment; after that it only hangs, turns and lifts a little.
          float slowed = (1.0 - exp(-3.4 * t)) / 3.4;
          vec3 p = origin + velocity * move.x * 1.15 * slowed + vec3(0.0, 0.10 * t * t / (1.0 + 0.4 * t), 0.0);
          // Eddies: slow, wide ones that neighbours share, so the vapour curls as one body.
          vec3 w = p * 0.42 + vec3(0.0, -t * 0.35, seed * 1.6);
          vec3 eddy = vec3(sin(w.y * 1.7 + w.z) + 0.5 * sin(w.z * 3.1 + t), 0.6 * sin(w.x * 1.3 + w.z * 1.9 + t * 0.7), cos(w.x * 1.6 - w.y) + 0.5 * cos(w.y * 2.7 - t));
          p += eddy * move.y * 0.75 * (1.0 - exp(-0.9 * max(t, 0.0)));
          warm = exp(-t * 2.4);
          float size = left > 0.0 ? life.z * move.z * (0.22 + 1.15 * sqrt(k)) * 2.0 : 0.0;
          float turn = seed * 6.28 + t * (seed - 0.5) * 0.9 * move.y;
          vec2 q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * size;
          // Drawn out along its way while it is fast.
          vec2 along = (viewMatrix * vec4(velocity, 0.0)).xy;
          float fast = length(along);
          along /= max(fast, 1e-3);
          q += along * dot(q, along) * min(fast * move.x * 0.12, 1.6) * exp(-3.4 * max(t, 0.0));
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          view.xy += q;
          // None right before the eye.
          left *= smoothstep(1.0, 7.0, -view.z);
          high = p.y + (vec4(q, 0.0, 0.0) * viewMatrix).y;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform float ground;
        uniform float fade;
        uniform vec3 look;
        uniform vec3 move;
        uniform highp sampler3D billows;
        varying vec2 at;
        varying float gone;
        varying float left;
        varying float seed;
        varying float high;
        varying float warm;
        varying float since;
        void main() {
          float r = length(at) * 2.0;
          if (r > 1.0 || left <= 0.0) discard;
          // The pattern itself goes on folding while the puff lives.
          vec3 p = vec3(at * 0.42 + seed * 7.3, seed * 3.1 + since * 0.035 * move.y);
          float bend = texture(billows, p * 0.8 + 0.31).r - 0.5;
          p.xy += bend * 0.20 * move.y;
          float n = texture(billows, p).r;
          float fine = texture(billows, p * 2.7 + 0.17).r;
          float web = n * 0.68 + fine * 0.32;
          float body = 1.0 - r * r;
          body *= body;
          // Evenly it only grows thinner. Torn, its thin places open first, until nothing but wisps is left.
          float open = mix(0.20, 0.30 + 0.42 * gone, look.z);
          float torn = smoothstep(open, open + mix(0.60, 0.30, look.z), web + 0.16 * body);
          float alpha = 1.0 - exp(-body * torn * left * look.x * 0.19);
          // Thins out where it meets the floor, so no straight cut shows.
          alpha *= fade * smoothstep(ground - 0.1, ground + 1.4, high);
          if (alpha < 0.002) discard;
          vec3 color = mix(vec3(0.40, 0.43, 0.55), vec3(0.82, 0.86, 0.96), clamp(0.5 + at.y * 0.7 + (n - 0.5) * 1.1, 0.0, 1.0));
          // Lit from behind by the open floor while it is still in the doorway.
          color = mix(color, vec3(1.15, 0.74, 0.44), warm * 0.45);
          gl_FragColor = vec4(color, alpha);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.uniforms.ground.value = SILL;
  }

  tune(s: Settings) {
    this.uniforms.move.value.set(s.smokePush, s.smokeCurl, s.smokeSpread);
    this.uniforms.look.value.set(s.smoke, Math.max(0.05, s.smokeLast), s.smokeFray);
  }

  /** `age` is seconds since the doors of the floor at height `y` began to open. */
  update(y: number, age: number, fade: number) {
    this.mesh.visible = fade > 0 && age > T.shift[0] && age < T.shift[0] + 1.3 + 5 * this.uniforms.look.value.y;
    this.mesh.position.y = y;
    this.uniforms.age.value = age;
    this.uniforms.fade.value = fade;
  }
}
