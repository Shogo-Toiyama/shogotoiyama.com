import { Vector3 } from 'three';
import { LM, type Motion, type Retargeter } from './retarget';

// Standing at ease, worked out rather than recorded: the weight goes slowly from one foot to the
// other, the chest breathes and the arms hang a little behind it all. It is written as body
// landmarks, like a tracked motion, so a recording can take its place.

const FPS = 30;
/** Seconds until it repeats; everything in it goes round a whole number of times. */
const LOOP = 16;

export function idle(body: Retargeter): Motion {
  const at = (name: string) => body.at(name).clone();
  const hips = at('LeftUpLeg').add(at('RightUpLeg')).multiplyScalar(0.5);
  const thigh = at('LeftUpLeg').distanceTo(at('LeftLeg'));
  const shin = at('LeftLeg').distanceTo(at('LeftFoot'));
  const reach = [at('LeftArm').distanceTo(at('LeftForeArm')), at('LeftForeArm').distanceTo(at('LeftHand'))];
  const frames: number[][] = [];
  const sway: number[] = [];
  for (let i = 0; i <= LOOP * FPS; i++) {
    const turn = (i / (LOOP * FPS)) * Math.PI * 2;
    /** `times` round in the loop, `late` as a share of one round. */
    const wave = (times: number, late = 0) => Math.sin(turn * times - late * Math.PI * 2);
    const shift = 0.8 * wave(1) + 0.2 * wave(3, 0.1);
    const breath = wave(4);
    const p = Array.from({ length: 33 }, () => new Vector3());

    // The pelvis moves over the foot that carries, and its free side drops a little.
    const side = 0.022 * shift;
    const roll = 0.03 * shift;
    const half = at('LeftUpLeg').x - hips.x;
    p[LM.hipL].set(half, roll * half, -0.02 * wave(1, 0.2) * half);
    p[LM.hipR].copy(p[LM.hipL]).negate();

    // The chest leans back the other way, turns a touch and rises with the breath.
    const lean = new Vector3(-0.03 * shift, 1, -0.012 - 0.008 * breath).normalize();
    const chest = lean.clone().multiplyScalar(at('LeftArm').y - hips.y);
    const wide = at('LeftArm').x - hips.x;
    const twist = 0.035 * wave(1, 0.3) + 0.015 * wave(2, 0.1);
    const across = new Vector3(Math.cos(twist), -0.022 * shift, -Math.sin(twist)).normalize();
    p[LM.shoulderL].copy(chest).addScaledVector(across, wide);
    p[LM.shoulderR].copy(chest).addScaledVector(across, -wide);

    for (const [s, sign] of [['L', 1], ['R', -1]] as const) {
      // The arms follow the chest late, elbows a little out and back, forearms a little in front.
      const late = 0.02 * wave(1, 0.12 + 0.03 * sign) + 0.008 * wave(4, 0.15);
      const upper = new Vector3(sign * (0.17 + 0.012 * breath) - 0.4 * late, -1, -0.09 + late).normalize();
      const fore = new Vector3(sign * 0.02 - 0.6 * late, -1, 0.2 + 1.4 * late + 0.02 * sign).normalize();
      const elbow = p[LM[`elbow${s}`]].copy(p[LM[`shoulder${s}`]]).addScaledVector(upper, reach[0]);
      const wrist = p[LM[`wrist${s}`]].copy(elbow).addScaledVector(fore, reach[1]);
      // Palms to the thighs, thumbs ahead: the first finger in front of the last.
      p[LM[`index${s}`]].copy(wrist).add(new Vector3(-sign * 0.012, -0.09, 0.045));
      p[LM[`pinky${s}`]].copy(wrist).add(new Vector3(-sign * 0.004, -0.085, -0.02));

      // The feet stay where they are: only the hips move over them, and the knees make up the rest.
      const foot = new Vector3(sign * (half + 0.035) - side, -(thigh + shin) * 0.994, -0.01 - sign * 0.02);
      const hip = p[LM[`hip${s}`]];
      const line = foot.clone().sub(hip);
      const long = Math.min(line.length(), (thigh + shin) * 0.9995);
      const along = (thigh ** 2 - shin ** 2 + long ** 2) / (2 * long);
      const ahead = new Vector3(sign * 0.2, 0, 1).addScaledVector(line, -(sign * 0.2 * line.x + line.z) / line.lengthSq()).normalize();
      p[LM[`knee${s}`]].copy(hip).addScaledVector(line.normalize(), along).addScaledVector(ahead, Math.sqrt(Math.max(0, thigh ** 2 - along ** 2)));
      p[LM[`ankle${s}`]].copy(foot);
      const heel = p[LM[`heel${s}`]].copy(foot).add(new Vector3(0, -0.05, -0.05));
      p[LM[`toe${s}`]].copy(heel).add(new Vector3(sign * 0.055, 0, 0.22));
    }

    // The head stays level over the chest, with small turns of its own.
    const neck = chest.clone().addScaledVector(lean, 0.2);
    const yaw = 0.03 * wave(2, 0.35) + 0.02 * wave(3, 0.6);
    p[LM.earL].set(0.075 * Math.cos(yaw), 0.0012 * wave(1, 0.4), -0.075 * Math.sin(yaw)).add(neck);
    p[LM.earR].set(-0.075 * Math.cos(yaw), -0.0012 * wave(1, 0.4), 0.075 * Math.sin(yaw)).add(neck);
    // HEAD_PITCH in retarget.ts takes the nose to be this much lower than the ears.
    p[LM.nose].set(0.1 * Math.sin(yaw), -0.0203 + 0.001 * breath, 0.1 * Math.cos(yaw)).add(neck);
    frames.push(p.flatMap((point) => point.toArray()));
    sway.push(side);
  }
  // It ends exactly where it begins, so the loop needs no blending.
  return { name: 'idle', fps: FPS, loop: false, frames, sway };
}
