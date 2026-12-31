import { type Box3, Color, HalfFloatType, type Light, LinearMipmapLinearFilter, MathUtils, Matrix4, MeshPhysicalMaterial, type Object3D, type PerspectiveCamera, type Scene, ShaderChunk, Vector2, Vector4, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { air } from './air';

// The frosted glass of the labs. Three's own would draw the whole world a second time for what is seen
// through it. This makes a small picture of only what can stand behind the glass, and only where glass is.

/** Seen through the glass from outside; and what is seen besides from inside, looking out. */
const BEHIND = 1;
const OUTSIDE = 2;
/** How large that picture is made, to the whole picture. */
const SHARE = 0.5;
const through = { behind: { value: null as WebGLRenderTarget['texture'] | null }, behindSize: { value: new Vector2(1, 1) } };

/** White frosted glass: what is behind shows as soft shapes and light. Only a little light is held by the frost itself. */
export const frosted = new MeshPhysicalMaterial({ color: new Color(0xf4f6fb).multiplyScalar(0.06), roughness: 0.42, metalness: 0, ior: 1.2, emissive: 0xdfe6f5, emissiveIntensity: 0.035 });
const bicubic = ShaderChunk.transmission_pars_fragment.match(/float w0\([\s\S]*?(?=\n\s*vec3 getVolumeTransmissionRay)/)![0];
frosted.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, air, through);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D behind;
      uniform vec2 behindSize;
      uniform mat4 projectionMatrix;
      ${bicubic}`)
    .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
      {
        // Bent a little on its way through, and blurred as three's own rough glass would blur it.
        vec3 hit = -vViewPosition + refract(normalize(-vViewPosition), normal, 1.0 / 1.2) * 0.6;
        vec4 on = projectionMatrix * vec4(hit, 1.0);
        float lod = max(0.0, log2(behindSize.x / ${SHARE}) * 0.42 * 0.4 + log2(${SHARE}));
        totalEmissiveRadiance += textureBicubic(behind, on.xy / on.w * 0.5 + 0.5, lod).rgb * vec3(0.905, 0.922, 0.965) * 0.93;
      }`);
};
frosted.customProgramCacheKey = () => 'frosted';

export class BehindGlass {
  private readonly target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, resolveDepthBuffer: false });
  private readonly dark = new Color(0.006, 0.008, 0.018);

  constructor(private scene: Scene, private camera: PerspectiveCamera, inside: Object3D[], outside: Object3D[]) {
    // The same lights for both pictures, or every material would have to be told anew twice a frame.
    scene.traverse((object) => (object as Light).isLight && object.layers.enable(BEHIND));
    for (const root of inside) root.traverse((object) => object.layers.enable(BEHIND));
    for (const root of outside) root.traverse((object) => object.layers.enable(OUTSIDE));
    through.behind.value = this.target.texture;
  }

  setSize(width: number, height: number) {
    this.target.setSize(Math.ceil(width * SHARE), Math.ceil(height * SHARE));
    through.behindSize.value.set(this.target.width, this.target.height);
  }

  /** Only as much of the picture as these boxes cover, and a little round it for what is bent and blurred in. */
  private frame(boxes: Box3[]) {
    const { width, height, scissor } = this.target;
    const m = new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    let [left, low, right, high] = [1, 1, -1, -1];
    for (const { min, max } of boxes) for (let i = 0; i < 8; i++) {
      const { x, y, w } = new Vector4(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z, 1).applyMatrix4(m);
      // Partly behind the eye: all of it.
      if (w < 0.1) return void scissor.set(0, 0, width, height);
      [left, right, low, high] = [Math.min(left, x / w), Math.max(right, x / w), Math.min(low, y / w), Math.max(high, y / w)];
    }
    const at = (v: number, size: number) => Math.round(MathUtils.clamp(v * 0.5 + 0.5, 0, 1) * size);
    const [x, y] = [at(left - 0.06, width), at(low - 0.06, height)];
    scissor.set(x, y, at(right + 0.06, width) - x, at(high + 0.06, height) - y);
  }

  render(renderer: WebGLRenderer, boxes: Box3[], within: boolean) {
    const { camera } = this;
    camera.updateMatrixWorld();
    this.target.scissorTest = true;
    this.frame(boxes);
    const { mask } = camera.layers;
    const color = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    // Shadows are for the whole scene, which this is not: they wait for the next picture.
    const shadows = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    camera.layers.set(BEHIND);
    if (within) camera.layers.enable(OUTSIDE);
    renderer.setClearColor(this.dark, 1);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
    camera.layers.mask = mask;
    renderer.shadowMap.needsUpdate = shadows;
  }
}
