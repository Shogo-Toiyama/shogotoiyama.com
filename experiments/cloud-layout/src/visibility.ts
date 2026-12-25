import type { Layout } from '../../cloud-world/composition';
import { flight } from '../../cloud-world/route';
import { GreyboxView } from './view';

// Flies the whole route in small steps, drawing which mass each pixel shows, and reports
// for every mass the most pixels it covered in any one frame. A mass that never covers
// more than a few pixels is never really seen, so it can be removed without changing the
// flight. ?samples= sets the number of steps (default 200).
const layout: Layout = await (await fetch('/__layout')).json();
const path = flight(layout);
const samples = Number(new URLSearchParams(location.search).get('samples') ?? 200);

const view = new GreyboxView(document.querySelector<HTMLElement>('#scene')!, { massId: true });
view.setMasses(layout.masses);
const gl = view.renderer.getContext();
view.renderer.setPixelRatio(1);
const width = 320;
const height = 180;
const pixels = new Uint8Array(width * height * 4);
const most = new Array<number>(layout.masses.length).fill(0);

for (let i = 0; i <= samples; i++) {
  const progress = i / samples;
  view.setCamera(path.pointAt(progress), path.forwardAt(progress));
  view.setPlanet(path.planetAt(progress), layout.planet.radius);
  view.render(1 / Math.min(devicePixelRatio, 2));
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  const counts = new Map<number, number>();
  for (let p = 0; p < pixels.length; p += 4) {
    const id = pixels[p] + pixels[p + 1] * 256;
    if (id > 0) counts.set(id - 1, (counts.get(id - 1) ?? 0) + 1);
  }
  for (const [mass, count] of counts) most[mass] = Math.max(most[mass], count);
}
console.log(`visibility ${JSON.stringify(most)}`);
