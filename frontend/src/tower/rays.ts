import { AdditiveBlending, InstancedBufferAttribute, InstancedBufferGeometry, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { air, airGLSL } from './air';
import { glow } from './detail';
import { seeded, type Dims } from './dims';

/**
 * Light bursting out of the cloud from the beam at its heart: long shafts in every direction, each a
 * soft, faint, warm strip that turns to face the eye, over one broad flare. Laid over the cloud, like sun through gaps.
 */
export class Rays {
  readonly mesh: Mesh;
  private centre = { value: new Vector3() };
  private reach = { value: 1 };
  /** How strongly they show: at 1, only just, when the view moves. */
  readonly amount = { value: 1 };

  constructor() {
    const rand = seeded(2024);
    const count = 30;
    // The flare first, then the shafts, spread evenly over all directions and shaken a little.
    const way = [0, 1, 0, 0];
    const form = [0.42, -1];
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const turn = i * 2.39996 + (rand() - 0.5) * 1.6;
      const v = new Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y * 0.8 + (rand() - 0.5) * 0.25, Math.sin(turn) * Math.sqrt(1 - y * y)).normalize();
      way.push(v.x, v.y, v.z, rand());
      form.push(0.75 + 0.75 * rand() ** 1.5, 0.07 + 0.15 * rand() ** 1.5);
    }
    const geometry = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(2, 2, 1, 6);
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('way', new InstancedBufferAttribute(new Float32Array(way), 4));
    geometry.setAttribute('form', new InstancedBufferAttribute(new Float32Array(form), 2));
    geometry.instanceCount = count + 1;
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      uniforms: { ...air, centre: this.centre, reach: this.reach, time: glow.time, strength: glow.strength, amount: this.amount },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: 2,
      vertexShader: /* glsl */ `
        attribute vec4 way;
        /** Length in cloud radii, and how fast it widens; the flare has a width below zero. */
        attribute vec2 form;
        uniform vec3 centre;
        uniform float reach;
        uniform float time;
        varying vec2 at;
        varying float bright;
        varying float flare;
        ${airGLSL}
        void main() {
          at = vec2(position.x, position.y * 0.5 + 0.5);
          flare = step(form.y, 0.0);
          vec3 heart = (viewMatrix * vec4(centre, 1.0)).xyz;
          vec3 place;
          if (flare > 0.5) {
            place = heart + vec3(position.xy * form.x * reach, 0.0);
            at = position.xy;
            bright = 0.92 + 0.08 * sin(time * 2.1);
          } else {
            float a = time * 0.025;
            vec3 dir = vec3(way.x * cos(a) + way.z * sin(a), way.y, way.z * cos(a) - way.x * sin(a));
            vec3 axis = mat3(viewMatrix) * dir;
            float along = at.y * form.x * reach;
            place = heart + axis * along;
            vec3 side = cross(axis, place);
            float turned = length(side) / max(length(place), 1.0);
            place += side / max(length(side), 1e-3) * position.x * (3.0 + along * form.y);
            // Each breathes to its own time. Those pointing at the eye, or passing close by it, fade.
            bright = (0.45 + 0.55 * way.w) * (0.62 + 0.38 * sin(time * (0.35 + 0.5 * way.w) + way.w * 40.0));
            bright *= smoothstep(0.08, 0.40, turned) * smoothstep(12.0, 75.0, length(place));
          }
          // Close under it the whole sky would go white.
          bright *= mix(0.22, 1.0, smoothstep(70.0, 330.0, length(heart)));
          bright *= sqrt(airClear(cameraPosition, normalize(centre - cameraPosition), length(centre - cameraPosition)));
          gl_Position = projectionMatrix * vec4(place, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float strength;
        uniform float amount;
        varying vec2 at;
        varying float bright;
        varying float flare;
        void main() {
          vec3 color;
          if (flare > 0.5) {
            float r = length(at);
            float edge = max(0.0, 1.0 - r);
            color = vec3(1.0, 0.60, 0.28) * edge * edge * (0.20 + 0.35 * exp(-r * r * 14.0));
          } else {
            float x = max(0.0, 1.0 - at.x * at.x);
            float left = max(0.0, 1.0 - at.y);
            // They come out from between the billows, not from one point.
            color = mix(vec3(1.0, 0.52, 0.22), vec3(1.0, 0.72, 0.42), left) * x * x * smoothstep(0.03, 0.30, at.y) * left * sqrt(left) * 0.22;
          }
          gl_FragColor = vec4(color * bright * strength * amount * 0.34, 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 51;
    this.mesh.raycast = () => {};
  }

  private base = 0;

  measure(d: Dims) {
    this.base = d.top + d.s.floor * 1.1;
    this.reach.value = d.s.cloud;
  }

  /** The burst shows at the mouth the eye can see: the one below, or, from over the cloud, the one on top. */
  follow(eye: Vector3) {
    const wide = this.reach.value;
    this.centre.value.set(0, this.base + wide * (0.2 + 0.42 * MathUtils.smoothstep(eye.y - this.base, wide * 0.1, wide * 1.0)), 0);
  }
}
