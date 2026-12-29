import { DepthTexture, HalfFloatType, Matrix4, NoBlending, ShaderMaterial, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { billows } from './air';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const vertexShader = /* glsl */ `
varying vec2 at;
void main() {
  at = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** How far ahead of the visitor the gusts are met, in metres. */
const NEAR = 16;

/**
 * Draws the scene, then smears the world by how the deck moved under it. The deck itself, with all
 * that stands on it, is found by its place and left sharp: that is what tells the visitor it is they
 * who move. Turning the head smears nothing.
 *
 * Wind has no look of its own. It is felt as gusts: bands of air, standing in the world, that smear
 * whatever is seen through them along the way of travel as the visitor passes.
 */
export class ScenePass extends Pass {
  private target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  readonly uniforms = {
    picture: { value: this.target.texture },
    depth: { value: null as DepthTexture | null },
    unproject: { value: new Matrix4() },
    project: { value: new Matrix4() },
    eye: { value: new Vector3() },
    /** How far the visitor moves while the shutter is open (m), and turns (radians). */
    move: { value: new Vector3() },
    turn: { value: 0 },
    /** How hard the gusts pull, and how much of the way is up or down (1) rather than round the tower (0). */
    gust: { value: 0 },
    upright: { value: 1 },
    billows,
    /** The deck: its middle and its height, the way it points, and what it covers. */
    deck: { value: new Vector3() },
    points: { value: new Vector2(1, 0) },
    /** Hole for the tower, bow, side, back. */
    hull: { value: new Vector3() },
    hole: { value: 0 },
    tall: { value: new Vector2(-15, 4.5) },
  };
  private smear = new ShaderMaterial({
    uniforms: this.uniforms,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform sampler2D picture;
      uniform sampler2D depth;
      uniform mat4 unproject;
      uniform mat4 project;
      uniform vec3 eye;
      uniform vec3 move;
      uniform float turn;
      uniform float gust;
      uniform float upright;
      uniform highp sampler3D billows;
      uniform vec3 deck;
      uniform vec2 points;
      uniform vec3 hull;
      uniform float hole;
      uniform vec2 tall;
      varying vec2 at;
      vec3 place(vec2 p) {
        vec4 h = unproject * vec4(vec3(p, texture2D(depth, p).r) * 2.0 - 1.0, 1.0);
        return h.xyz / h.w;
      }
      bool ridden(vec3 p) {
        p -= deck;
        if (p.y < tall.x || p.y > tall.y) return false;
        vec2 q = vec2(p.x * points.x - p.z * points.y, p.x * points.y + p.z * points.x);
        if (length(q) < hole) return false;
        vec2 k = abs(q) / vec2(q.x > 0.0 ? hull.x : hull.z, hull.y);
        float power = q.x > 0.0 ? 1.7 : 2.0;
        return pow(k.x, power) + pow(k.y, power) < 1.0;
      }
      /** How far a point has gone across the picture while the shutter was open. */
      vec2 passed(vec3 p) {
        vec3 off = p - eye;
        vec4 was = project * vec4(p + move + vec3(turn * off.z, 0.0, -turn * off.x), 1.0);
        return was.w < 0.1 ? vec2(0.0) : was.xy / was.w * 0.5 + 0.5 - at;
      }
      float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main() {
        vec4 here = texture2D(picture, at);
        gl_FragColor = here;
        if (dot(move, move) + turn * turn < 1e-7) return;
        vec3 p = place(at);
        if (ridden(p)) return;
        vec2 along = passed(p);
        if (gust > 0.0) {
          // The air ${NEAR} m ahead, whatever lies beyond it.
          vec3 a = eye + normalize(p - eye) * ${NEAR}.0;
          // Bands are long the way they are passed, and lie round the tower as the deck does, in whole
          // turns of the noise so they close behind it.
          vec3 q = vec3(length(a.xz) / 11.0, atan(a.z, a.x) / 6.2831853 * mix(8.0, 32.0, upright), a.y / mix(9.0, 60.0, upright));
          float band = texture(billows, q * 0.25 + 0.13).r * 0.7 + texture(billows, q.yzx * 0.5 + 0.57).r * 0.3;
          vec2 aside = at - 0.5;
          along += passed(a) * gust * smoothstep(0.42, 0.78, band) * mix(0.30, 1.0, smoothstep(0.02, 0.30, dot(aside, aside)));
        }
        float reach = length(along);
        if (reach < 0.0004) return;
        // Long smears stop being wind and become fog.
        along *= min(1.0, 0.055 / reach);
        float shift = grain(gl_FragCoord.xy) - 0.5;
        vec3 sum = here.rgb;
        float n = 1.0;
        for (float i = 0.0; i < 16.0; i++) {
          vec2 q = at + along * ((i + 0.5 + shift) / 16.0 - 0.5);
          if (q != clamp(q, 0.0, 1.0) || ridden(place(q))) continue;
          sum += min(texture2D(picture, q).rgb, 6.0);
          n++;
        }
        gl_FragColor = vec4(sum / n, 1.0);
      }`,
  });
  private quad = new FullScreenQuad(this.smear);

  constructor(private scene: Scene, private camera: PerspectiveCamera) {
    super();
    this.needsSwap = false;
    this.target.depthTexture = this.uniforms.depth.value = new DepthTexture(1, 1, UnsignedIntType);
  }

  setSize(width: number, height: number) {
    this.target.setSize(width, height);
  }

  render(renderer: WebGLRenderer, _write: WebGLRenderTarget, read: WebGLRenderTarget) {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    const u = this.uniforms;
    u.project.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    u.unproject.value.copy(u.project.value).invert();
    u.eye.value.copy(this.camera.position);
    renderer.setRenderTarget(read);
    this.quad.render(renderer);
  }
}

/** The finish: film-like tones leaning to indigo in the dark and amber in the light, darker corners, a breath of grain. */
export class FinishPass extends Pass {
  readonly uniforms = { picture: { value: null as WebGLRenderTarget['texture'] | null }, toneMappingExposure: { value: 1 }, time: { value: 0 }, amount: { value: 1 }, depth: { value: null as DepthTexture | null }, sun: { value: new Vector3() } };
  private quad = new FullScreenQuad(new ShaderMaterial({
    uniforms: this.uniforms,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
    toneMapped: false,
    vertexShader,
    fragmentShader: /* glsl */ `
      #include <tonemapping_pars_fragment>
      uniform sampler2D picture;
      uniform float time;
      uniform float amount;
      uniform sampler2D depth;
      /** Where the sun stands in the picture, and how strongly its shafts show. */
      uniform vec3 sun;
      varying vec2 at;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main() {
        vec2 off = at - 0.5;
        float corner = dot(off, off);
        vec3 color = texture2D(picture, at).rgb;
        if (sun.z > 0.0) {
          // Shafts: open sky towards the sun lights the mist on this side of it; whatever stands between throws its shade.
          float shift = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          // Only as far as the picture goes: beyond its edge there is nothing to read.
          vec2 to = (sun.xy - at) * 0.85;
          vec2 room = (step(vec2(0.0), to) - at) / (to + vec2(equal(to, vec2(0.0))) * 1e-5);
          float whole = clamp(min(room.x, room.y), 0.0, 1.0);
          vec3 shaft = vec3(0.0);
          for (float i = 0.0; i < 8.0; i++) {
            float k = (i + shift) / 8.0 * whole;
            vec2 q = at + to * k;
            if (texture2D(depth, q).r < 0.99999) continue;
            shaft += min(max(texture2D(picture, q).rgb - 0.03, 0.0), 1.2) * (1.0 - 0.55 * k);
          }
          vec2 way = at - sun.xy;
          color += shaft / 8.0 * whole * sun.z * exp(-dot(way, way) * 1.6);
        }
        color *= 1.0 - amount * 0.75 * corner * smoothstep(0.02, 0.5, corner);
        color = ACESFilmicToneMapping(color);
        float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
        vec3 dark = vec3(0.90, 0.97, 1.16);
        color *= mix(vec3(1.0), dark, amount * smoothstep(0.35, 0.0, light));
        color = mix(vec3(light), color, 1.0 + 0.10 * amount);
        color = sRGBTransferOETF(vec4(max(color, 0.0), 1.0)).rgb;
        // Also hides the steps in the long dark gradients.
        float speck = hash(gl_FragCoord.xy + fract(time * 7.13) * 511.0) + hash(gl_FragCoord.xy + fract(time * 3.71) * 733.0 + 9.0) - 1.0;
        gl_FragColor = vec4(color + speck * (1.2 / 255.0 + amount * 0.009 * (1.0 - light)), 1.0);
      }`,
  }));

  render(renderer: WebGLRenderer, write: WebGLRenderTarget, read: WebGLRenderTarget) {
    this.uniforms.picture.value = read.texture;
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    this.quad.render(renderer);
  }
}
