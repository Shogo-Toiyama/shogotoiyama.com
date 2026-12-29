import {
  DataTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  GLSL3,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  RedFormat,
  RawShaderMaterial,
  Scene,
  Vector3,
  WebGL3DRenderTarget,
  type WebGLRenderer,
} from 'three';
import { compositionData, compositionGLSL, type Mass } from './composition';

/**
 * The cloud masses as the shaders read them: the composition data texture, and the coarse
 * distance field baked from it into a 3D texture. Add `uniforms` to a material whose shader
 * includes compositionGLSL(); they update in place whenever the masses are rebuilt.
 */
export class CoarseField {
  readonly uniforms = {
    compositionData: { value: null as DataTexture | null },
    coarseField: { value: null as WebGL3DRenderTarget['texture'] | null },
    coarseMin: { value: new Vector3() },
    coarseSize: { value: new Vector3(1, 1, 1) },
    coarseError: { value: 0 },
  };
  private texture: DataTexture | null = null;
  private target: WebGL3DRenderTarget | null = null;
  private readonly bakeMaterial: RawShaderMaterial;
  private readonly bakeScene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /**
   * @param voxelSize target size of a voxel, in world units
   * @param maxVoxels most voxels along any one axis
   */
  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly voxelSize: number,
    private readonly maxVoxels = 320,
  ) {
    // Bakes cloudShape into one layer of the field per draw.
    this.bakeMaterial = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float;\n${compositionGLSL()}
uniform vec3 bakeResolution;
uniform float layer;
out vec4 outputDistance;
void main() {
  vec3 p = coarseMin + vec3(gl_FragCoord.xy, layer + 0.5) / bakeResolution * coarseSize;
  outputDistance = vec4(clamp(cloudShapeWithin(p, 1e5), -400.0, 2000.0));
}`,
      uniforms: {
        compositionData: this.uniforms.compositionData,
        coarseMin: this.uniforms.coarseMin,
        coarseSize: this.uniforms.coarseSize,
        bakeResolution: { value: new Vector3() },
        layer: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.bakeMaterial);
    quad.frustumCulled = false;
    this.bakeScene.add(quad);
  }

  /**
   * Rebuilds both textures from the masses. detail: whether heads carry their smaller heads.
   * Returns how many spheres the masses made.
   */
  build(masses: Mass[], detail: boolean) {
    const composition = compositionData(masses, detail);
    this.texture?.dispose();
    this.texture = new DataTexture(composition.data, composition.width, composition.height, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.needsUpdate = true;
    this.uniforms.compositionData.value = this.texture;
    this.uniforms.coarseMin.value.set(...composition.boxMin);
    this.uniforms.coarseSize.value.set(...composition.boxSize);
    this.bake(composition.boxSize);
    return composition.sphereCount;
  }

  dispose() {
    this.texture?.dispose();
    this.target?.dispose();
    this.bakeMaterial.dispose();
  }

  private bake(boxSize: [number, number, number]) {
    const voxels = boxSize.map((size) => Math.max(2, Math.min(Math.ceil(size / this.voxelSize), this.maxVoxels))) as [number, number, number];
    const target = this.target;
    if (!target || target.width !== voxels[0] || target.height !== voxels[1] || target.depth !== voxels[2]) {
      target?.dispose();
      this.target = new WebGL3DRenderTarget(voxels[0], voxels[1], voxels[2], {
        type: HalfFloatType,
        format: RedFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      });
    }
    const uniforms = this.bakeMaterial.uniforms;
    uniforms.bakeResolution.value.set(...voxels);
    const previous = this.renderer.getRenderTarget();
    for (let z = 0; z < voxels[2]; z++) {
      uniforms.layer.value = z;
      this.renderer.setRenderTarget(this.target, z);
      this.renderer.render(this.bakeScene, this.camera);
    }
    this.renderer.setRenderTarget(previous);
    const voxel = boxSize.map((size, i) => size / voxels[i]);
    this.uniforms.coarseField.value = this.target!.texture;
    this.uniforms.coarseError.value = 0.5 * Math.hypot(...voxel) + 2;
  }
}
