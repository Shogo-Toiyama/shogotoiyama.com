import { Color, type ShaderMaterial, type Texture, Vector2, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const ACROSS = new Vector2(1, 0);
const UP = new Vector2(0, 1);
const BLACK = new Color(0);

/**
 * The light that spills over from what is bright: three's own bloom, but left in a texture of half the
 * size for the finish to add, instead of laid over the picture. Going back to the picture would cost a
 * pass over every pixel, and join its samples a second time.
 */
export class Bloom extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad();

  private draw(renderer: WebGLRenderer, material: ShaderMaterial, target: WebGLRenderTarget) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  spill(renderer: WebGLRenderer, picture: Texture): Texture {
    const color = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    // Clearing first spares the graphics card from fetching what was there.
    renderer.setClearColor(BLACK, 0);
    const bright = this.materialHighPassFilter;
    bright.uniforms.tDiffuse.value = picture;
    bright.uniforms.luminosityThreshold.value = this.threshold;
    this.draw(renderer, bright, this.renderTargetBright);
    let from = this.renderTargetBright;
    this.separableBlurMaterials.forEach((blur, i) => {
      for (const [direction, to] of [[ACROSS, this.renderTargetsHorizontal[i]], [UP, this.renderTargetsVertical[i]]] as const) {
        blur.uniforms.colorTexture.value = from.texture;
        blur.uniforms.direction.value = direction;
        this.draw(renderer, blur, to);
        from = to;
      }
    });
    const { uniforms } = this.compositeMaterial;
    uniforms.bloomStrength.value = this.strength;
    uniforms.bloomRadius.value = this.radius;
    this.draw(renderer, this.compositeMaterial, this.renderTargetsHorizontal[0]);
    renderer.setClearColor(color, alpha);
    return this.renderTargetsHorizontal[0].texture;
  }
}
