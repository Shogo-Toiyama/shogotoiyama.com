import { AnimationAction, AnimationClip, AnimationMixer, Box3, Group, LoopOnce, LoopRepeat, MathUtils, Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeHologram } from './hologram-material';
import { findSkeleton, Retargeter, type Motion } from './retarget';

export const BODY_HEIGHT = 1.75;
const FADE = 0.35;
const LENDER = '/models/xbot.glb';
const BORROWED = ['idle', 'agree', 'headShake', 'walk'];

/** The highest point of the body as it is posed now, and the lowest. */
function extent(root: Object3D) {
  root.updateWorldMatrix(true, true);
  const box = new Box3();
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.skeleton.update();
    mesh.computeBoundingBox();
    box.union(mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
  });
  return box;
}

/** How far the neck leans forward, 0 (upright) to 1. The head stays level, as it does when one slouches. */
export const slouch = { value: 0.5 };
/** Degrees each bone tips forward at 1. */
const SLOUCH = { Spine2: 8, Neck: 30, Head: -36 } as const;

/** A character on the pedestal: it idles, plays an action when asked, and watches the cursor. */
export class Avatar {
  readonly root = new Group();
  readonly clips = new Map<string, { clip: AnimationClip; loop: boolean }>();
  readonly retargeter: Retargeter | null;
  /** Why recorded motions cannot be used on this model, if they cannot. */
  readonly problem: string = '';
  private ground = new Vector3();
  private mixer: AnimationMixer;
  private playing: AnimationAction | null = null;
  private idle = '';
  /** The bones that `update` turns, as the move left them. */
  private moved = new Map<Object3D, Quaternion>();
  private look = { yaw: 0, pitch: 0, weight: 1 };
  /** Where the cursor is, from -1 to 1 each way. */
  target = { x: 0, y: 0 };

  private constructor(model: Object3D, clips: AnimationClip[], hologram: boolean) {
    this.root.add(model);
    let retargeter: Retargeter | null = null;
    try {
      retargeter = new Retargeter(model);
    } catch (error) {
      this.problem = (error as Error).message;
    }
    this.retargeter = retargeter;
    this.mixer = new AnimationMixer(model);
    for (const clip of clips) {
      // Poses of a single frame are meant for blending, not for showing.
      if (clip.duration > 0.1 && !/^t-?pose$/i.test(clip.name)) this.clips.set(clip.name, { clip, loop: /idle|walk|run|dance/i.test(clip.name) });
    }
    if (hologram) makeHologram(model);
    this.mixer.addEventListener('finished', () => this.play(this.idle));
  }

  /** Starts it idling, and sizes and stands it by the way it is then. */
  private settle() {
    const model = this.root.children[0];
    this.idle = [...this.clips.keys()].find((name) => /idle|待機/i.test(name)) ?? [...this.clips.keys()][0] ?? '';
    if (this.idle) this.play(this.idle, 0);
    this.mixer.update(0);
    const box = extent(this.root);
    const scale = BODY_HEIGHT / (box.max.y - box.min.y);
    model.scale.multiplyScalar(scale);
    model.position.y -= box.min.y * scale;
    this.ground.copy(model.position);
    this.root.updateWorldMatrix(true, true);
    this.keepCentred(Infinity);
  }

  /** Everyday moves for models that come with none: a scan of a real person, for one. */
  private async borrowMoves() {
    const lender = await new GLTFLoader().loadAsync(LENDER);
    const from = new Retargeter(lender.scene);
    for (const clip of lender.animations) {
      if (!BORROWED.includes(clip.name) || this.clips.has(clip.name)) continue;
      this.clips.set(clip.name, { clip: this.retargeter!.borrow(lender.scene, from, clip, { closer: clip.name === 'idle' ? 0.095 : 0 }), loop: /idle|walk/.test(clip.name) });
    }
  }

  static async load(url: string, hologram = true) {
    const gltf = await new GLTFLoader().loadAsync(url);
    if (!findSkeleton(gltf.scene)) throw new Error('骨の入ったGLBではありません');
    const avatar = new Avatar(gltf.scene, gltf.animations, hologram);
    if (avatar.retargeter && ![...avatar.clips.keys()].some((name) => /idle/i.test(name))) await avatar.borrowMoves();
    avatar.settle();
    return avatar;
  }

  /** Adds a recorded motion. One called idle or 待機 becomes what it does by itself. */
  addMotion(motion: Motion) {
    if (!this.retargeter) return;
    this.clips.set(motion.name, { clip: this.retargeter.clip(motion), loop: motion.loop });
    if (/idle|待機/i.test(motion.name)) {
      this.idle = motion.name;
      this.play(motion.name);
    }
  }

  play(name: string, fade = FADE) {
    const entry = this.clips.get(name);
    if (!entry) return;
    const next = this.mixer.clipAction(entry.clip);
    if (next === this.playing && entry.loop) return;
    next.reset();
    next.setLoop(entry.loop ? LoopRepeat : LoopOnce, entry.loop ? Infinity : 1);
    next.clampWhenFinished = true;
    next.setEffectiveWeight(1);
    if (this.playing && this.playing !== next) {
      this.playing.fadeOut(fade);
      next.fadeIn(fade);
    }
    next.play();
    this.playing = next;
    // While it acts, it looks where the action does.
    this.look.weight = name === this.idle ? 1 : 0.25;
  }

  /** Follows a move that wanders, a dance for one, so it stays over the pedestal. */
  private keepCentred(delta: number) {
    const hips = this.retargeter?.bone('Hips');
    if (!hips) return;
    const model = this.root.children[0];
    const at = this.root.worldToLocal(hips.getWorldPosition(new Vector3()));
    const amount = 1 - Math.exp(-2.5 * delta);
    model.position.x -= at.x * amount;
    model.position.z -= at.z * amount;
    model.position.y = this.ground.y;
  }

  get current() {
    return this.playing?.getClip().name ?? '';
  }

  update(delta: number) {
    // The mixer leaves alone what its move does not change, so take back last frame's turns first.
    for (const [bone, was] of this.moved) bone.quaternion.copy(was);
    this.mixer.update(delta);
    const yaw = this.target.x * 0.65 * this.look.weight - this.root.rotation.y * 0.35 * this.look.weight;
    this.look.yaw = MathUtils.damp(this.look.yaw, MathUtils.clamp(yaw, -0.8, 0.8), 5, delta);
    this.look.pitch = MathUtils.damp(this.look.pitch, -this.target.y * 0.28 * this.look.weight, 5, delta);
    this.root.updateWorldMatrix(true, true);
    this.keepCentred(delta);
    this.root.updateWorldMatrix(true, true);
    // Upper back, neck, then head, each taking part of the turn, about the body's own axes.
    for (const [name, share] of [['Spine2', 0], ['Neck', 0.4], ['Head', 0.6]] as const) {
      const bone = this.retargeter?.bone(name);
      if (!bone) continue;
      this.moved.set(bone, bone.quaternion.clone());
      const body = this.root.getWorldQuaternion(new Quaternion());
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.look.yaw * share);
      turn.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.look.pitch * share + MathUtils.degToRad(SLOUCH[name] * slouch.value)));
      turn.premultiply(body).multiply(body.invert());
      const parent = bone.parent!.getWorldQuaternion(new Quaternion());
      bone.quaternion.premultiply(parent.clone().invert().multiply(turn).multiply(parent));
      bone.updateWorldMatrix(false, true);
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
    this.root.traverse((object) => (object as SkinnedMesh).geometry?.dispose());
  }
}
