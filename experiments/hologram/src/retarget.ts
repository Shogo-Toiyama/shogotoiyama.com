import {
  AnimationClip,
  AnimationMixer,
  Matrix4,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type Bone,
  type Object3D,
  type Skeleton,
  type SkinnedMesh,
} from 'three';

// Puts a tracked body's motion on any character whose skeleton uses Mixamo's bone names.
//
// A motion is kept as body landmarks, not as bone rotations, so the same recording fits every
// character. Everything is solved in "body space": y up, x to the character's left, z ahead.
// For each bone we find its turn away from the rest pose (its delta) from where the landmarks
// say the limb points, then apply that to the way the bone is set in the rest pose.

export interface Motion {
  name: string;
  fps: number;
  loop: boolean;
  /** For each frame, x y z of the 33 landmarks in metres, in body space about the hips. */
  frames: number[][];
  /** For each frame, how far the hips have moved sideways, in metres. */
  sway: number[];
}

/** MediaPipe Pose landmark numbers. */
export const LM = {
  nose: 0, earL: 7, earR: 8, shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16,
  pinkyL: 17, pinkyR: 18, indexL: 19, indexR: 20, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28,
  heelL: 29, heelR: 30, toeL: 31, toeR: 32,
} as const;

/** The nose sits lower than the ears; without this the head would always look down. */
const HEAD_PITCH = 0.2;
const FINGER_CURL = 0.22;
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

/** `mixamorig:LeftArm`, `mixamorigLeftArm` and `LeftArm` are all LeftArm. */
export const boneName = (name: string) => name.replace(/^mixamorig\d*[:_]?/, '');

export function findSkeleton(root: Object3D): Skeleton | null {
  let best: Skeleton | null = null;
  root.traverse((object) => {
    const skeleton = (object as SkinnedMesh).isSkinnedMesh ? (object as SkinnedMesh).skeleton : null;
    if (skeleton && (!best || skeleton.bones.length > best.bones.length)) best = skeleton;
  });
  return best;
}

const smoothstep = (x: number, from: number, to: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The turn that takes the body axes to these: x exactly, y as near as it can be. */
function basis(x: Vector3, y: Vector3): Quaternion {
  const a = x.clone().normalize();
  const c = new Vector3().crossVectors(a, y).normalize();
  const b = new Vector3().crossVectors(c, a);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(a, b, c));
}

/** The angle from one direction to another, turning about an axis. */
function angleAbout(axis: Vector3, from: Vector3, to: Vector3): number {
  const a = from.clone().addScaledVector(axis, -from.dot(axis));
  const b = to.clone().addScaledVector(axis, -to.dot(axis));
  if (a.lengthSq() < 1e-8 || b.lengthSq() < 1e-8) return 0;
  return Math.atan2(new Vector3().crossVectors(a, b).dot(axis), a.dot(b));
}

const about = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);

interface RestBone {
  bone: Bone;
  parent: string | null;
  position: Vector3;
  quaternion: Quaternion;
}

export interface Pose {
  /** Each bone's own rotation, as three.js wants it. */
  local: Map<string, Quaternion>;
  hips: Vector3;
}

const FORWARD = new Vector3(0, 0, 1);

export class Retargeter {
  /** In the skeleton's order, so a parent always comes before its children. */
  private rest = new Map<string, RestBone>();
  private toParent = new Quaternion();
  private unit = 1;

  constructor(root: Object3D) {
    const skeleton = findSkeleton(root);
    if (!skeleton) throw new Error('骨の入ったモデルではありません');
    const bones = new Map(skeleton.bones.map((bone, i) => [boneName(bone.name), { bone, bind: skeleton.boneInverses[i].clone().invert() }]));
    const missing = ['Hips', 'Neck', 'Head', 'LeftArm', 'RightArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'LeftFoot'].filter((name) => !bones.has(name));
    if (missing.length) throw new Error(`Mixamo形式の骨が見つかりません: ${missing.join(', ')}`);

    // The bind pose can be stored lying down; stand it up, facing ahead.
    const at = (name: string) => new Vector3().setFromMatrixPosition(bones.get(name)!.bind);
    const upright = basis(at('LeftUpLeg').sub(at('RightUpLeg')), at('Neck').sub(at('Hips'))).invert();
    const visit = (bone: Bone) => {
      const name = boneName(bone.name);
      const entry = bones.get(name);
      if (entry && entry.bone === bone) {
        const position = new Vector3();
        const quaternion = new Quaternion();
        entry.bind.decompose(position, quaternion, new Vector3());
        const parent = bone.parent ? boneName(bone.parent.name) : '';
        this.rest.set(name, {
          bone,
          parent: this.rest.has(parent) ? parent : null,
          position: position.applyQuaternion(upright),
          quaternion: quaternion.premultiply(upright),
        });
      }
      for (const child of bone.children) if ((child as Bone).isBone) visit(child as Bone);
    };
    const hips = bones.get('Hips')!.bone;
    visit(hips);

    // From body space to the space the hips are placed in.
    root.updateWorldMatrix(true, true);
    const world = (object: Object3D) => object.getWorldQuaternion(new Quaternion());
    this.toParent.copy(world(hips.parent!)).invert().multiply(world(root));
    this.unit = bones.get('LeftLeg')!.bone.position.length() / at('LeftLeg').distanceTo(at('LeftUpLeg'));
  }

  bone(name: string): Bone | undefined {
    return this.rest.get(name)?.bone;
  }

  /** Metres to the skeleton's own unit, from the length of the legs. */
  private scale(p: Vector3[]) {
    const tracked = p[LM.hipL].distanceTo(p[LM.kneeL]) + p[LM.kneeL].distanceTo(p[LM.ankleL]);
    const own = this.at('LeftUpLeg').distanceTo(this.at('LeftLeg')) + this.at('LeftLeg').distanceTo(this.at('LeftFoot'));
    return tracked > 0.1 ? own / tracked : 1;
  }

  private at(name: string) {
    return this.rest.get(name)!.position;
  }

  /** The way a bone points at rest. */
  private dir(from: string, to: string) {
    return this.at(to).clone().sub(this.at(from)).normalize();
  }

  solve(frame: number[], sway = 0): Pose {
    const p = Array.from({ length: 33 }, (_, i) => new Vector3().fromArray(frame, i * 3));
    const between = (a: number, b: number) => p[b].clone().sub(p[a]);
    const middle = (a: number, b: number) => p[a].clone().add(p[b]).multiplyScalar(0.5);
    const delta = new Map<string, Quaternion>();

    // Torso: the pelvis turns with the hips, the chest with the shoulders, the spine between.
    const up = middle(LM.shoulderL, LM.shoulderR).sub(middle(LM.hipL, LM.hipR));
    const pelvis = basis(between(LM.hipR, LM.hipL), up);
    const chest = basis(between(LM.shoulderR, LM.shoulderL), up);
    delta.set('Hips', pelvis);
    ['Spine', 'Spine1', 'Spine2'].forEach((name, i) => delta.set(name, pelvis.clone().slerp(chest, (i + 1) / 3)));

    const ears = between(LM.earR, LM.earL).normalize();
    const ahead = p[LM.nose].clone().sub(middle(LM.earL, LM.earR));
    const head = basis(ears, new Vector3().crossVectors(ahead, ears)).multiply(about(X, -HEAD_PITCH));
    delta.set('Neck', chest.clone().slerp(head, 0.4));
    delta.set('Head', head);

    for (const side of ['Left', 'Right'] as const) {
      const s = side === 'Left' ? 'L' : 'R';
      // Arm. The bend of the elbow says how the upper arm is rolled; a straight arm says nothing.
      const upper = between(LM[`shoulder${s}`], LM[`elbow${s}`]).normalize();
      const fore = between(LM[`elbow${s}`], LM[`wrist${s}`]).normalize();
      const upperRest = this.dir(`${side}Arm`, `${side}ForeArm`);
      const arm = this.swing(chest, upperRest, upper);
      const bend = new Vector3().crossVectors(upper, fore);
      const hinge = new Vector3().crossVectors(upperRest, Z).applyQuaternion(arm);
      const roll = angleAbout(upper, hinge, bend) * smoothstep(bend.length(), 0.2, 0.6);
      arm.premultiply(about(upper, Math.min(Math.max(roll, -1.9), 1.9)));
      delta.set(`${side}Shoulder`, chest);
      delta.set(`${side}Arm`, arm);
      const forearm = this.swing(arm, this.dir(`${side}ForeArm`, `${side}Hand`), fore);

      // Hand: the wrist's twist is shared with the forearm, as in a real one.
      let hand = forearm.clone();
      if (this.rest.has(`${side}HandIndex1`) && this.rest.has(`${side}HandPinky1`)) {
        const palm = (a: Vector3, b: Vector3) => [a.clone().add(b).normalize(), new Vector3().crossVectors(a, b).normalize()];
        const [restAlong, restFlat] = palm(this.dir(`${side}Hand`, `${side}HandIndex1`), this.dir(`${side}Hand`, `${side}HandPinky1`));
        const [along, flat] = palm(between(LM[`wrist${s}`], LM[`index${s}`]).normalize(), between(LM[`wrist${s}`], LM[`pinky${s}`]).normalize());
        const twist = angleAbout(fore, restFlat.clone().applyQuaternion(forearm), flat);
        forearm.premultiply(about(fore, Math.min(Math.max(twist, -2.6), 2.6) * 0.5));
        const seen = basis(along, flat).multiply(basis(restAlong, restFlat).invert());
        hand = forearm.clone().slerp(seen, 0.7);
        for (const finger of FINGERS) {
          for (const joint of [1, 2, 3]) {
            const name = `${side}Hand${finger}${joint}`;
            const next = `${side}Hand${finger}${joint + 1}`;
            if (!this.rest.has(name) || !this.rest.has(next)) continue;
            const curl = new Vector3().crossVectors(this.dir(name, next), Y.clone().negate()).normalize();
            delta.set(name, hand.clone().multiply(about(curl, FINGER_CURL * joint)));
          }
        }
      }
      delta.set(`${side}ForeArm`, forearm);
      delta.set(`${side}Hand`, hand);

      // Leg. A straight knee takes its roll from the way the foot points.
      const thigh = between(LM[`hip${s}`], LM[`knee${s}`]).normalize();
      const shin = between(LM[`knee${s}`], LM[`ankle${s}`]).normalize();
      const foot = between(LM[`heel${s}`], LM[`toe${s}`]).normalize();
      // How a foot tips is the least certain of all, and one that stands on the floor is flat.
      const other = s === 'L' ? 'R' : 'L';
      const height = (side: 'L' | 'R') => p[LM[`heel${side}`]].y + p[LM[`toe${side}`]].y;
      const lifted = smoothstep((height(s) - height(other)) / 2, 0.05, 0.14);
      foot.setY(foot.y * (0.1 + 0.6 * lifted)).normalize();
      const thighRest = this.dir(`${side}UpLeg`, `${side}Leg`);
      const leg = this.swing(pelvis, thighRest, thigh);
      const knee = new Vector3().crossVectors(thigh, shin);
      const bent = smoothstep(knee.length(), 0.2, 0.55);
      const kneeRest = new Vector3().crossVectors(Z, thighRest).applyQuaternion(leg);
      const byFoot = new Vector3().crossVectors(foot, thigh);
      const rollOf = (seen: Vector3) => Math.min(Math.max(angleAbout(thigh, kneeRest, seen), -0.9), 0.9);
      leg.premultiply(about(thigh, rollOf(knee) * bent + rollOf(byFoot) * 0.6 * (1 - bent)));
      delta.set(`${side}UpLeg`, leg);
      const calf = this.swing(leg, this.dir(`${side}Leg`, `${side}Foot`), shin);
      delta.set(`${side}Leg`, calf);
      if (this.rest.has(`${side}ToeBase`)) {
        const footRest = this.dir(`${side}Foot`, `${side}ToeBase`).setY(0).normalize();
        delta.set(`${side}Foot`, this.swing(calf, footRest, foot));
      }
    }
    return this.place(delta, sway * this.scale(p));
  }

  /** Carries on from the parent's turn, then the shortest way to where the limb points. */
  private swing(parent: Quaternion, rest: Vector3, target: Vector3) {
    return new Quaternion().setFromUnitVectors(rest.clone().applyQuaternion(parent), target).multiply(parent);
  }

  private place(delta: Map<string, Quaternion>, sway: number): Pose {
    const local = new Map<string, Quaternion>();
    const turned = new Map<string, Quaternion>();
    const placed = new Map<string, Vector3>();
    for (const [name, rest] of this.rest) {
      const parent = rest.parent === null ? null : this.rest.get(rest.parent)!;
      const parentTurn = rest.parent === null ? null : turned.get(rest.parent)!;
      const turn = delta.get(name) ?? parentTurn ?? new Quaternion();
      turned.set(name, turn);
      placed.set(
        name,
        parent ? rest.position.clone().sub(parent.position).applyQuaternion(parentTurn!).add(placed.get(rest.parent!)!) : rest.position.clone(),
      );
      const own = turn.clone().multiply(rest.quaternion);
      const above = parent ? parentTurn!.clone().multiply(parent.quaternion).invert() : this.toParent;
      local.set(name, own.premultiply(above));
    }
    // The landmarks do not say how high the hips are: stand the lower foot on the floor.
    let drop = Infinity;
    for (const name of ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase']) {
      const foot = placed.get(name);
      if (foot) drop = Math.min(drop, foot.y - this.at(name).y);
    }
    const hips = this.at('Hips').clone();
    hips.x += sway;
    hips.y -= drop;
    return { local, hips: hips.applyQuaternion(this.toParent).multiplyScalar(this.unit) };
  }

  /** Shows one pose straight away, for the live view. */
  apply(pose: Pose) {
    for (const [name, quaternion] of pose.local) this.rest.get(name)!.bone.quaternion.copy(quaternion);
    this.rest.get('Hips')!.bone.position.copy(pose.hips);
  }

  /** A clip for this character that an AnimationMixer can play and blend with others. */
  clip(motion: Motion): AnimationClip {
    const poses = motion.frames.map((frame, i) => this.solve(frame, motion.sway[i] ?? 0));
    if (motion.loop) closeLoop(poses, Math.min(Math.round(motion.fps * 0.5), Math.floor(poses.length / 3)));
    return this.bake(motion.name, motion.fps, poses);
  }

  /**
   * Another character's clip, made to fit this one. Limbs that rest at another angle, such as
   * arms held lower, are first brought to where the other character's rest.
   */
  borrow(source: Object3D, from: Retargeter, clip: AnimationClip, { fps = 30, closer = 0 } = {}): AnimationClip {
    const mixer = new AnimationMixer(source);
    mixer.clipAction(clip).play();
    const align = new Map<string, Quaternion>();
    for (const side of ['Left', 'Right']) {
      for (const [name, next] of [['Arm', 'ForeArm'], ['ForeArm', 'Hand'], ['UpLeg', 'Leg'], ['Leg', 'Foot']]) {
        const pair = [side + name, side + next] as const;
        align.set(pair[0], new Quaternion().setFromUnitVectors(this.dir(...pair), from.dir(...pair)));
      }
      align.set(`${side}Hand`, align.get(`${side}ForeArm`)!);
    }
    const poses: Pose[] = [];
    const count = Math.max(Math.round(clip.duration * fps), 1);
    for (let i = 0; i <= count; i++) {
      mixer.setTime(Math.min(i / fps, clip.duration - 1e-4));
      source.updateWorldMatrix(true, true);
      const root = source.getWorldQuaternion(new Quaternion()).invert();
      const delta = new Map<string, Quaternion>();
      for (const [name, rest] of from.rest) {
        if (!this.rest.has(name)) continue;
        const turn = rest.bone.getWorldQuaternion(new Quaternion()).premultiply(root).multiply(rest.quaternion.clone().invert());
        const fix = align.get(name) ?? (/Hand(Thumb|Index|Middle|Ring|Pinky)/.test(name) ? align.get(name.startsWith('Left') ? 'LeftHand' : 'RightHand') : undefined);
        if (fix) turn.multiply(fix);
        // Bring the feet closer together by this angle (radians).
        if (closer && /^(Left|Right)(Up)?Leg$/.test(name)) turn.premultiply(new Quaternion().setFromAxisAngle(FORWARD, name.startsWith('Left') ? -closer : closer));
        delta.set(name, turn);
      }
      poses.push(this.place(delta, 0));
    }
    mixer.stopAllAction();
    return this.bake(clip.name, fps, poses);
  }

  private bake(name: string, fps: number, poses: Pose[]) {
    const times = poses.map((_, i) => i / fps);
    const tracks = [...this.rest].map(([key, { bone }]) => {
      const values: number[] = [];
      let last: Quaternion | null = null;
      for (const pose of poses) {
        const q = pose.local.get(key)!;
        if (last && last.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        values.push(q.x, q.y, q.z, q.w);
        last = q;
      }
      return new QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values);
    });
    const hips = this.rest.get('Hips')!.bone.name;
    tracks.push(new VectorKeyframeTrack(`${hips}.position`, times, poses.flatMap((pose) => pose.hips.toArray())));
    return new AnimationClip(name, -1, tracks);
  }
}

/** Bends the last frames towards the first, so a loop has no jump where it starts again. */
function closeLoop(poses: Pose[], blend: number) {
  if (blend < 2) return;
  const first = poses[0];
  for (let i = 0; i < blend; i++) {
    const pose = poses[poses.length - blend + i];
    const amount = smoothstep(i / (blend - 1), 0, 1);
    for (const [name, quaternion] of pose.local) quaternion.slerp(first.local.get(name)!, amount);
    pose.hips.lerp(first.hips, amount);
  }
}
