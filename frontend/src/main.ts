import { WebGLRenderer } from 'three';
import { cloudFlight, WHITE, type CloudFlight } from './clouds/flight';
import type { TowerWorld } from './tower';
import * as page from './page';

// One canvas for the whole way: the clouds, the flight through the rift, and the tower beyond it.
// The tower is built while the clouds are on screen, and the white of the rift hides the change.

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
function start() {
  try {
    const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    document.querySelector('#scene')!.append(renderer.domElement);
    return { renderer, clouds: cloudFlight(renderer) };
  } catch (error) {
    page.failed(error);
    throw error;
  }
}
const { renderer, clouds } = start();

let flight: CloudFlight | null = clouds;
let tower: TowerWorld | null = null;
/** Whether what hides the scene while it is made ready is on its way out, and then whether the words may stand there. */
let lifting = false;
let opened = false;
/** Frames in a row that came in time, since the tower was built, and when that was. */
let smooth = 0;
let builtAt = 0;
/** When the view began to come down from the stars; -1 before it does. */
let descent = -1;
const DESCENT = 3600;
/** Whether the visitor asked to go. They may ask before the tower is ready; then it leaves as soon as it is. */
let asked = false;
let setOff = false;

function ask() {
  if (asked) return;
  asked = true;
  page.leaving(tower !== null);
  for (const [name, listener] of asks) removeEventListener(name, listener);
}
const asks: [string, (event: Event) => void][] = [
  ['click', ask],
  ['keydown', (event) => ['Space', 'Enter', 'ArrowDown'].includes((event as KeyboardEvent).code) && ask()],
  ['wheel', (event) => (event as WheelEvent).deltaY > 0 && ask()],
];
for (const [name, listener] of asks) addEventListener(name, listener);

/** Seconds of white before the tower, for those who asked for less motion: they do not fly. */
let fading = 0;

// The way in begins high among the stars.
if (!calm) clouds.raise(1);

function begin() {
  if (opened) return;
  opened = true;
  flight?.write();
}

async function open() {
  page.progress(8);
  await page.lift();
  if (!calm) descent = performance.now();
  else begin();
}

/** For measuring, while developing: the parts, and whether to draw at every chance. */
const site = { renderer, tower: null as TowerWorld | null, every: false };
if (import.meta.env.DEV) Object.assign(window, { site });

/** When the screen last changed, and when it was last drawn anew. */
let last = performance.now();
let drawn = last;
/**
 * Whether it is time to draw again: 30 times a second, and some 60, on faster screens too, while the visitor turns
 * their head. Only then does their own hand tell them how smooth it ought to be.
 */
const due = (looking: boolean, now: number) => site.every || now - drawn > (looking ? 10.5 : 24.5);
renderer.setAnimationLoop((now) => {
  const delta = Math.max(0, now - last) / 1000;
  last = now;
  if (!flight) {
    tower!.watch(delta);
    if (!due(tower!.looking, now)) return;
    tower!.draw((now - drawn) / 1000);
    drawn = now;
    return;
  }

  if (tower && !lifting) {
    builtAt ||= now;
    smooth = delta < 0.045 ? smooth + 1 : 0;
    // The first frames after so much work stumble. They are to pass unseen, but not for ever on a slow computer.
    if (smooth >= 12 || now - builtAt > 1500) {
      lifting = true;
      void open();
    }
  }
  if (descent >= 0) {
    // A frame's time can lie a little before the moment it was asked for.
    const u = Math.min(Math.max(now - descent, 0) / DESCENT, 1);
    // Sets off gently and comes to rest more gently still.
    const v = u ** 0.85;
    flight.raise(1 - v * v * v * (v * (v * 6 - 15) + 10));
    if (u > 0.84) begin();
  }

  if (asked && opened && !setOff) {
    setOff = true;
    page.leaving(true);
    if (calm) page.whiten(true);
    else flight.setOff(now);
  }
  if (setOff && calm) fading += delta;
  // Building the tower makes for slow frames that say nothing about the clouds.
  flight.watch(tower ? delta : 0);
  if (!due(false, now)) return;
  flight.draw(now, tower ? (now - drawn) / 1000 : 0);
  drawn = now;
  if (flight.written) page.invite();
  if (!flight.through && fading < 1) return;

  page.whiten(true, calm ? 1 : WHITE);
  flight.dispose();
  flight = null;
  tower!.enter();
  tower!.draw(0);
  // The first frames may be slow: let them pass before the white lifts.
  requestAnimationFrame(() => requestAnimationFrame(() => page.whiten(false)));
});

try {
  let ready = 2;
  page.progress(ready);
  const { createTower } = await import('./tower');
  // The last step is for the first smooth frames.
  const built = () => page.progress(Math.min(++ready, 7));
  tower = await createTower(renderer, { move: page.show, play: page.playing, stood: page.arrived, built });
  flight?.ease(tower.eased);
  page.ready(tower);
} catch (error) {
  page.failed(error);
}
site.tower = tower;
