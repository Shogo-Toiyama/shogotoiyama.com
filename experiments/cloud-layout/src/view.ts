import { GLSL3, Matrix3, Mesh, OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import { SUN_DIRECTION } from '../../cloud-world/path';
import { VIEW_TAN_HALF, compositionGLSL, type Mass } from '../../cloud-world/composition';
import { CoarseField } from './coarse-field';
import type { Vec3 } from '../../cloud-world/route';
import greybox from './greybox.frag?raw';

export interface ViewOptions {
  /**
   * Light mode for the layout editor: heads without their smaller heads, drawn from the
   * coarse field alone with larger voxels. The same masses, rounder and much cheaper.
   */
  light?: boolean;
  /** Draw which mass each pixel shows instead of a picture (see greybox.frag), in the light shapes. */
  massId?: boolean;
}
const MAX_PIXELS = 1920 * 1080;

/**
 * The greybox of a layout, seen from one camera: the still view and the layout editor
 * both draw through this. Renders only when asked, at a chosen fraction of full size, so
 * the editor can draw quickly while something is being dragged.
 */
export class GreyboxView {
  readonly renderer: WebGLRenderer;
  private readonly material: RawShaderMaterial;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly resolution = new Vector2();
  private readonly viewScale = new Vector2();
  private readonly cameraBasis = new Matrix3();
  private readonly field: CoarseField;

  private readonly light: boolean;
  private readonly massId: boolean;

  constructor(
    private readonly container: HTMLElement,
    options: ViewOptions = {},
  ) {
    this.light = options.light ?? false;
    this.massId = options.massId ?? false;
    this.renderer = new WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    this.field = new CoarseField(this.renderer, this.light ? 40 : 30);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.append(this.renderer.domElement);
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float;\n#define ROUTE_POINTS 2\n${this.light ? '#define COARSE_ONLY\n' : ''}${this.massId ? '#define MASS_ID\n' : ''}${compositionGLSL()}\n${greybox}`,
      uniforms: {
        resolution: { value: this.resolution },
        viewOrigin: { value: new Vector3() },
        cameraBasis: { value: this.cameraBasis },
        viewScale: { value: this.viewScale },
        planetCenter: { value: new Vector3() },
        planetRadius: { value: 1 },
        sunDirection: { value: new Vector3(...SUN_DIRECTION) },
        routePoints: { value: [new Vector3(), new Vector3()] },
        ...this.field.uniforms,
        showRoute: { value: 0 },
        selectedMass: { value: -1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Rebuilds the cloud data from the masses. Returns how many spheres they made. */
  setMasses(masses: Mass[]) {
    return this.field.build(masses, !this.light && !this.massId);
  }

  setCamera(position: Vec3, forward: Vec3) {
    const f = new Vector3(...forward).normalize();
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), f).normalize();
    const up = new Vector3().crossVectors(f, right);
    this.cameraBasis.set(right.x, up.x, f.x, right.y, up.y, f.y, right.z, up.z, f.z);
    this.material.uniforms.viewOrigin.value.set(...position);
  }

  /** Makes one mass glow in the view (its index in the layout), or none with -1. */
  setSelectedMass(index: number) {
    this.material.uniforms.selectedMass.value = index;
  }

  setPlanet(center: Vec3, radius: number) {
    this.material.uniforms.planetCenter.value.set(...center);
    this.material.uniforms.planetRadius.value = radius;
  }

  /** Draws the view at the given fraction of the container's full pixel size. */
  render(quality = 1) {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    // Never more pixels than a 1920x1080 frame, whatever the screen.
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (width * height))) * quality;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.renderer.getDrawingBufferSize(this.resolution);
    this.viewScale.set(VIEW_TAN_HALF * (this.resolution.x / this.resolution.y), VIEW_TAN_HALF);
    this.renderer.render(this.scene, this.camera);
  }
}
