import { AnimationMixer, Box3, Group, MathUtils, Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { idle } from './idle';
import { makeHologram } from './material';
import { Retargeter } from './retarget';

/** How far the neck leans forward, 0 (upright) to 1. The head stays level, as it does when one slouches. */
const SLOUCH = 0.25;
/** Upper back, neck, then head: the degrees each tips forward at a full slouch. */
const BONES = [['Spine2', 8], ['Neck', 30], ['Head', -36]] as const;

/** The body on the pedestal, its feet at the origin, facing +z: it stands at ease and looks straight ahead. */
export class Avatar {
  readonly root = new Group();
  private mixer: AnimationMixer;
  /** The bones that `update` turns, as the move left them. */
  private moved = new Map<Object3D, Quaternion>();

  private constructor(model: Object3D, height: number) {
    this.root.add(model);
    this.retargeter = new Retargeter(model);
    makeHologram(model);
    this.mixer = new AnimationMixer(model);
    this.mixer.clipAction(this.retargeter.clip(idle(this.retargeter))).play();
    this.mixer.update(0);
    // Sized and stood on the floor by the way it stands now.
    const box = this.extent();
    const scale = height / (box.max.y - box.min.y);
    model.scale.multiplyScalar(scale);
    model.position.y -= box.min.y * scale;
    this.root.updateWorldMatrix(true, true);
    const hips = this.bone('Hips').getWorldPosition(new Vector3());
    model.position.x -= hips.x;
    model.position.z -= hips.z;
  }

  private retargeter: Retargeter;

  static async load(url: string, height: number) {
    const draco = new DRACOLoader();
    try {
      const { scene } = await new GLTFLoader().setDRACOLoader(draco).loadAsync(url);
      return new Avatar(scene, height);
    } finally {
      draco.dispose();
    }
  }

  private bone(name: string) {
    return this.retargeter.bone(name)!;
  }

  /** The highest and lowest points of the body as it is posed now. */
  private extent() {
    this.root.updateWorldMatrix(true, true);
    const box = new Box3();
    this.root.traverse((object) => {
      if (!(object instanceof SkinnedMesh)) return;
      object.skeleton.update();
      object.computeBoundingBox();
      box.union(object.boundingBox!.clone().applyMatrix4(object.matrixWorld));
    });
    return box;
  }

  update(delta: number) {
    // The mixer leaves alone what its move does not change, so take back last frame's turns first.
    for (const [bone, was] of this.moved) bone.quaternion.copy(was);
    this.mixer.update(delta);
    this.root.updateWorldMatrix(true, true);
    for (const [name, tip] of BONES) {
      const bone = this.bone(name);
      this.moved.set(bone, bone.quaternion.clone());
      // About the body's own axes.
      const body = this.root.getWorldQuaternion(new Quaternion());
      const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), MathUtils.degToRad(tip * SLOUCH));
      turn.premultiply(body).multiply(body.invert());
      const parent = bone.parent!.getWorldQuaternion(new Quaternion());
      bone.quaternion.premultiply(parent.clone().invert().multiply(turn).multiply(parent));
      bone.updateWorldMatrix(false, true);
    }
  }
}
