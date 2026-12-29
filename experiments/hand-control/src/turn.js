// Moving, scaling and turning one object with pinching hands, without the page.
// Units are screen pixels, with y up and z towards the person.
import { Matrix4, Quaternion, Vector3 } from 'three';

const shortest = 40; // Hands closer than this give no reliable direction.
const largestStep = Math.PI / 3; // More than this in one frame is a mix-up of the hands, not a turn.
const scales = [0.3, 4];

// How large the hand looks: the spread of its points in the picture over their spread in the model's
// own 3D hand, seen from the same side. Tilting the hand changes both, coming closer only the first.
export function handSize(landmarks, world, aspect) {
  const spread = (points, stretch) => {
    const mean = (key) => points.reduce((sum, point) => sum + point[key], 0) / points.length;
    const [x, y] = [mean('x'), mean('y')];
    return points.reduce((sum, point) => sum + ((point.x - x) * stretch) ** 2 + (point.y - y) ** 2, 0);
  };
  return Math.sqrt(spread(landmarks, aspect) / spread(world, 1));
}

// Which way the palm faces, from the model's 3D hand, in the mirrored picture's directions.
export function palmTurn(world) {
  const [wrist, index, little] = [0, 5, 17].map((i) => new Vector3(-world[i].x, -world[i].y, world[i].z));
  const along = index.clone().add(little).multiplyScalar(0.5).sub(wrist).normalize();
  const normal = index.sub(wrist).cross(little.sub(wrist)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(along.clone().cross(normal), along, normal));
}

// The same idea as createSmoother(): slow while the palm is still, quick while it turns.
export function createTurnSmoother({ minCutoff = 1, beta = 1.5 } = {}) {
  let last;
  let speed = 0;
  return (turn, now) => {
    if (!last) { last = { turn: turn.clone(), now }; return last.turn; }
    const dt = Math.max((now - last.now) / 1000, 0.001);
    const weight = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    speed += weight(1) * (last.turn.angleTo(turn) / dt - speed);
    last = { turn: last.turn.clone().slerp(turn, weight(minCutoff + beta * speed)), now };
    return last.turn;
  };
}

// How far the palm turned around the axis between two frames, in radians.
function twist(from, to, axis) {
  if (from.angleTo(to) > largestStep) return 0;
  const turn = to.clone().multiply(from.clone().invert());
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  return 2 * Math.atan2(turn.x * axis.x + turn.y * axis.y + turn.z * axis.z, turn.w);
}

// Both hands have to twist the same way, so that tilting one wrist by accident does nothing.
const shared = ([a, b]) => (a * b > 0 ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0);

export function createGrip({ radius }) {
  const object = { position: new Vector3(), quaternion: new Quaternion(), scale: 1 };
  let mode = 'none'; // 'one' and 'two' hands move the object, 'spent' waits until all let go.
  let id;
  let offset;
  let startDepth;
  let last;
  let palms;
  let twists; // Of each hand around the line between them, since the grab.
  let twisted; // How much of it the object has made.

  function between([a, b], depthGain) {
    // Only the change in depth since the grab counts, so a constant error of either hand drops out.
    const depth = (b.z - a.z - startDepth) * depthGain;
    return { span: new Vector3(b.x - a.x, b.y - a.y, depth), middle: new Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, 0) };
  }

  return {
    object,
    get mode() { return mode; },
    // The pinching hands, always in the same order. `steady` is false while a hand is opening or unseen.
    update(hands, depthGain = 1, twistGain = 1) {
      if (!hands.length) { mode = 'none'; return; }
      if (hands.length === 1) {
        const [hand] = hands;
        const point = new Vector3(hand.x, hand.y, 0);
        if (mode === 'none') {
          mode = point.distanceTo(object.position) <= radius * object.scale ? 'one' : 'spent';
          id = hand.id;
          offset = object.position.clone().sub(point);
        } else if (mode === 'two' || hand.id !== id) {
          mode = 'spent'; // The hand that lets go last must not drag the object along.
        }
        if (mode === 'one' && hand.steady) object.position.copy(point).add(offset);
        return;
      }
      if (!hands.every((hand) => hand.steady)) return;
      if (mode !== 'two') {
        mode = 'two';
        startDepth = hands[1].z - hands[0].z;
        last = between(hands, depthGain);
        palms = hands.map((hand) => hand.palm);
        twists = [0, 0];
        twisted = 0;
        return;
      }
      const next = between(hands, depthGain);
      const [before, after] = [last.span.length(), next.span.length()];
      if (before > shortest && after > shortest && last.span.angleTo(next.span) < largestStep) {
        const turn = new Quaternion().setFromUnitVectors(last.span.clone().normalize(), next.span.clone().normalize());
        object.quaternion.premultiply(turn).normalize();
        object.scale = Math.min(Math.max(object.scale * after / before, scales[0]), scales[1]);
      }
      if (after > shortest && hands.every((hand) => hand.palm)) {
        const axis = next.span.clone().normalize();
        twists = twists.map((sum, i) => sum + twist(palms[i], hands[i].palm, axis));
        const wanted = shared(twists) * twistGain;
        object.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, wanted - twisted)).normalize();
        twisted = wanted;
        palms = hands.map((hand) => hand.palm);
      }
      object.position.add(next.middle).sub(last.middle);
      last = next;
    },
  };
}
