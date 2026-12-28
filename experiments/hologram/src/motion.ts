import { LM, type Motion } from './retarget';

// From raw detections to a clean motion.

export interface Detection {
  /** x y z of each landmark in metres, body space, or null where nobody was found. */
  points: number[] | null;
  visibility: number[];
  /** Whether each landmark is within the picture. */
  inside: boolean[];
  /** Middle of the hips across the picture, in metres from its left edge. */
  across: number;
}

interface Point {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

/** MediaPipe's axes run right, down and away from the camera; ours left-of-body, up, ahead. */
export function detection(world: Point[] | undefined, image: Point[] | undefined, aspect: number): Detection {
  if (!world?.length || !image?.length) return { points: null, visibility: new Array(33).fill(0), inside: new Array(33).fill(false), across: 0 };
  // The picture's scale, from the body's longest measures in both.
  const seen = (a: number, b: number) => Math.hypot((image[a].x - image[b].x) * aspect, image[a].y - image[b].y);
  const real = (a: number, b: number) => Math.hypot(world[a].x - world[b].x, world[a].y - world[b].y);
  const pairs = [[LM.shoulderL, LM.ankleL], [LM.shoulderR, LM.ankleR]] as const;
  const scale = pairs.reduce((sum, [a, b]) => sum + real(a, b), 0) / Math.max(pairs.reduce((sum, [a, b]) => sum + seen(a, b), 0), 1e-3);
  // The model's metric guess leans limbs by up to 25 degrees, while its points on the picture sit
  // right on the joints. So take across and up from the picture, and only depth from the guess.
  const middleX = (image[LM.hipL].x + image[LM.hipR].x) / 2;
  const middleY = (image[LM.hipL].y + image[LM.hipR].y) / 2;
  return {
    points: world.flatMap((p, i) => [(image[i].x - middleX) * aspect * scale, (middleY - image[i].y) * scale, -p.z]),
    visibility: world.map((p) => p.visibility ?? 1),
    inside: image.map((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1),
    across: middleX * aspect * scale,
  };
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

/** Fills gaps, drops single-frame jumps, then averages over time, trusting clear frames more. */
export function clean(detections: Detection[], radius: number) {
  const found = detections.map((d, i) => (d.points ? i : -1)).filter((i) => i >= 0);
  if (!found.length) return { frames: [], sway: [] };
  const nearest = detections.map((_, i) => found.reduce((best, j) => (Math.abs(j - i) < Math.abs(best - i) ? j : best), found[0]));
  const smooth = (value: (i: number) => number, weight: (i: number) => number) => {
    const steady = detections.map((_, i) => {
      const window: number[] = [];
      for (let k = i - 1; k <= i + 1; k++) window.push(value(nearest[Math.min(Math.max(k, 0), nearest.length - 1)]));
      return median(window);
    });
    if (!radius) return steady;
    const reach = Math.ceil(radius * 2.5);
    return steady.map((_, i) => {
      let sum = 0;
      let total = 0;
      for (let k = Math.max(i - reach, 0); k <= Math.min(i + reach, steady.length - 1); k++) {
        const w = Math.exp(-((k - i) ** 2) / (2 * radius * radius)) * (0.05 + weight(k));
        sum += steady[k] * w;
        total += w;
      }
      return sum / total;
    });
  };
  const channels = Array.from({ length: 99 }, (_, c) =>
    smooth((i) => detections[i].points![c], (i) => (detections[i].points ? detections[i].visibility[Math.floor(c / 3)] : 0)),
  );
  const across = smooth((i) => detections[i].across, (i) => (detections[i].points ? 1 : 0));
  const middle = median([...across]);
  return {
    frames: detections.map((_, i) => channels.map((channel) => Math.round(channel[i] * 1e4) / 1e4)),
    sway: across.map((x) => Math.round((x - middle) * 1e4) / 1e4),
  };
}

export function trim(motion: Omit<Motion, 'name' | 'loop'>, from: number, to: number) {
  return { fps: motion.fps, frames: motion.frames.slice(from, to + 1), sway: motion.sway.slice(from, to + 1) };
}

/** What to do better in the next take. */
export function report(detections: Detection[]): string {
  const share = (points: number[]) =>
    detections.filter((d) => d.points && points.every((p) => d.visibility[p] > 0.6)).length / detections.length;
  const percent = (x: number) => `${Math.round(x * 100)}%`;
  const parts: [string, number[]][] = [
    ['顔', [LM.nose]],
    ['腕', [LM.elbowL, LM.elbowR, LM.wristL, LM.wristR]],
    ['脚', [LM.kneeL, LM.kneeR]],
    ['足先', [LM.ankleL, LM.ankleR, LM.toeL, LM.toeR]],
  ];
  const scores = parts.map(([name, points]) => ({ name, points, score: share(points) }));
  // Out of the picture and hidden behind the body need different cures.
  const weak = scores.filter(({ score }) => score < 0.85).map(({ name, points }) => {
    const cut = detections.filter((d) => d.points && points.some((p) => !d.inside[p])).length / detections.length;
    return cut > 0.1 ? `${name}が画面から出ています。もう少し離れてください` : `${name}が体に隠れています。なるべく正面を向いて、体から離して動かしてください`;
  });
  return `はっきり見えた割合: ${scores.map(({ name, score }) => `${name} ${percent(score)}`).join(' / ')}\n${weak.length ? `次に撮るとき: ${weak.join('\n')}` : 'このまま使えそうです'}`;
}
