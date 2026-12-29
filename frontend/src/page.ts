import type { Place, TowerWorld } from './tower';

// Everything on the page that is not drawn in the scene.

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const touch = matchMedia('(pointer: coarse)').matches;
const hint = $('#hint');
const stops: HTMLButtonElement[] = [];

const say = (text: string) => {
  hint.textContent = text;
  hint.hidden = !text;
};

const veil = $('#veil');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const STEPS = 8;
/** Milliseconds from one step to the next at the quickest, so that the sky is seen to open. */
const PACE = 230;
/** How far the opening in the dark grows: past the corners of the screen. */
const WIDEST = 27;
let steps = 0;
/** When the last step asked for is taken. */
let stepsBy = 0;

/** Something more is ready, `count` of 8: the stars come out further from the middle. */
export function progress(count: number) {
  while (steps < Math.min(count, STEPS)) {
    const share = ++steps / STEPS;
    stepsBy = Math.max(stepsBy + PACE, performance.now());
    setTimeout(() => ($('#dark').style.transform = `scale(${WIDEST ** share})`), stepsBy - performance.now());
  }
}

/** All is ready: the word goes and a star falls. Resolves when the view is to follow it. */
export async function lift() {
  await wait(Math.max(0, stepsBy + 500 - performance.now()));
  $('#loading').animate({ opacity: [1, 0] }, { duration: 350, fill: 'forwards' });
  if (calm) await wait(350);
  else {
    await wait(300);
    const fall = (y: number) => `rotate(7deg) translateY(${y}cqh)`;
    $('#meteor').animate({ transform: [fall(-40), fall(125)], opacity: [0, 1, 1, 0.9] }, { duration: 1000, easing: 'cubic-bezier(0.45, 0, 0.8, 0.7)' });
    setTimeout(() => veil.remove(), 1100);
    await wait(380);
  }
  if (calm) veil.remove();
  document.body.classList.remove('loading');
}

/** The tower stands: the visitor can go, and has the buttons to move about in it. */
export function ready(tower: TowerWorld) {
  say('');
  const names = ['Core', ...Array.from({ length: tower.floors }, (_, i) => String(i + 1)), 'Next'];
  names.forEach((name, stop) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    if (stop > 0 && stop <= tower.floors) button.ariaLabel = `Floor ${name}`;
    button.onclick = () => {
      tower.goTo(stop);
      // The keys go back to the tower.
      button.blur();
    };
    stops.push(button);
  });
  $('#stops').append(...[...stops].reverse());
  const round = $<HTMLButtonElement>('#round');
  round.onclick = () => {
    tower.goRound();
    round.blur();
  };
}

/** The words stand: say how to go on. */
export function invite() {
  if (document.body.dataset.asked || hint.textContent) return;
  say(touch ? 'Tap to enter' : 'Click to enter');
  hint.animate({ opacity: [0, 1] }, { duration: 1400, easing: 'ease-in-out' });
}

export function leaving(now: boolean) {
  document.body.dataset.asked = 'yes';
  say(now ? '' : 'Opening…');
}

/** Covers everything with white, more or less, or lets it fade. */
export function whiten(on: boolean, share = 1) {
  $('#white').classList.toggle('on', on);
  $('#white').style.opacity = on ? String(share) : '';
}

export function arrived() {
  document.body.classList.add('arrived');
  $('#controls').hidden = false;
  say(touch ? 'Drag to look · Tap a floor to go there' : 'Click to look around and walk');
  // Whoever has begun knows. With a mouse, `playing` takes it away.
  if (touch) setTimeout(() => $('#scene').addEventListener('pointerup', () => say(''), { once: true }), 500);
}

export function failed(error: unknown) {
  console.error(error);
  veil.remove();
  document.body.classList.remove('loading');
  say('This 3D world could not start here. Please try another browser, or turn on hardware acceleration.');
}

/** Where the deck stands or is headed. */
export function show({ stop, side, project }: Place) {
  stops.forEach((button, i) => (i === stop ? button.setAttribute('aria-current', 'location') : button.removeAttribute('aria-current')));
  $('#round').hidden = !project;
  $('#round').textContent = side === 'back' ? 'Back to the front' : 'See the other side';
  $('#where').textContent = stop === 0 ? 'Core' : project ? (side === 'back' ? `Floor ${stop} · Behind the work` : `Floor ${stop} · Coming soon`) : 'The next floor, being built';
}

export function playing(on: boolean) {
  document.body.classList.toggle('playing', on);
  say(on ? '' : 'Click to look around and walk');
}
