// The logic of the experiment, without the page: how closed a hand is, when that counts as a press,
// which hand is which from frame to frame, and how to steady a point.

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_BASE = 9;

const distance = (a, b, aspect = 1) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

// The gap between thumb and index tips over the length of the palm, both as seen in the picture, so
// that the size and distance of the hand do not matter. Depth is left out on purpose: the model
// reported touching tips as 3 to 6 cm apart in depth. `aspect` is the picture's width over height.
export function pinchRatio(landmarks, aspect) {
  return distance(landmarks[THUMB_TIP], landmarks[INDEX_TIP], aspect)
    / distance(landmarks[WRIST], landmarks[MIDDLE_BASE], aspect);
}

// The point that the hand controls. The two tips close around it, so pinching barely moves it.
export function pinchPoint(landmarks) {
  const [thumb, index] = [landmarks[THUMB_TIP], landmarks[INDEX_TIP]];
  return { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 };
}

// Two thresholds keep a hand near the boundary from clicking repeatedly, and a change has to last
// for `frames` frames to ignore single bad detections. A hand that appears already closed does not
// press until it has opened once.
export function createPinch(frames = 2) {
  let pressed = false;
  let armed = false;
  let count = 0;
  return {
    get pressed() { return pressed; },
    update(ratio, close, open) {
      if (ratio > open) armed = true;
      const changing = pressed ? ratio > open : armed && ratio < close;
      count = changing ? count + 1 : 0;
      if (count < frames) return null;
      count = 0;
      pressed = !pressed;
      return pressed ? 'down' : 'up';
    },
  };
}

// The model's left/right label can flip, so a hand is the one nearest to where it just was.
export function createHandSlots({ reach = 0.3, patience = 200 } = {}) {
  const slots = [null, null];
  return {
    // Takes one {x, y} per detected hand. Returns the slot of each (or -1) and the slots that ended.
    update(points, now) {
      const ended = [];
      slots.forEach((slot, i) => {
        if (slot && now - slot.seen > patience) { slots[i] = null; ended.push(i); }
      });
      const assigned = points.map(() => -1);
      const taken = new Set();
      points.flatMap((point, p) => slots.map((slot, s) => ({ p, s, d: slot ? distance(point, slot.point) : Infinity })))
        .filter(({ d }) => d <= reach)
        .sort((a, b) => a.d - b.d)
        .forEach(({ p, s }) => {
          if (assigned[p] < 0 && !taken.has(s)) { assigned[p] = s; taken.add(s); }
        });
      points.forEach((point, p) => {
        if (assigned[p] < 0) assigned[p] = slots.findIndex((slot) => !slot);
        if (assigned[p] >= 0) slots[assigned[p]] = { point, seen: now };
      });
      return { assigned, ended };
    },
  };
}

// The "1 euro" filter: heavy smoothing while still, little while moving, so it neither shakes nor lags.
export function createSmoother({ minCutoff = 1.2, beta = 0.006 } = {}) {
  let last;
  const weight = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
  return (point, now) => {
    if (!last) {
      last = { x: point.x, y: point.y, dx: 0, dy: 0, now };
      return { x: point.x, y: point.y };
    }
    const dt = Math.max((now - last.now) / 1000, 0.001);
    const slope = weight(1, dt);
    const dx = last.dx + slope * ((point.x - last.x) / dt - last.dx);
    const dy = last.dy + slope * ((point.y - last.y) / dt - last.dy);
    const a = weight(minCutoff + beta * Math.hypot(dx, dy), dt);
    last = { x: last.x + a * (point.x - last.x), y: last.y + a * (point.y - last.y), dx, dy, now };
    return { x: last.x, y: last.y };
  };
}
