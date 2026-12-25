import layoutData from '../../cloud-world/layout.json';
import type { Layout } from '../../cloud-world/composition';
import { flight } from '../../cloud-world/route';
import { GreyboxView } from './view';
import './style.css';

// One view of the layout, as a still greybox: single colour, smooth surfaces.
// ?progress=0..1 moves the camera along the flight (default: the opening view).
const layout = layoutData as Layout;
const path = flight(layout);
const progress = Number(new URLSearchParams(location.search).get('progress') ?? 0);

// ?light draws it the way the layout editor does.
const view = new GreyboxView(document.querySelector<HTMLElement>('#scene')!, { light: new URLSearchParams(location.search).has('light') });
const bakeStart = performance.now();
view.setMasses(layout.masses);
if (new URLSearchParams(location.search).has('time')) {
  view.renderer.getContext().finish();
  console.log(`bake ms: ${(performance.now() - bakeStart).toFixed(0)}`);
}
view.setCamera(path.pointAt(progress), path.forwardAt(progress));
view.setPlanet(path.planetAt(progress), layout.planet.radius);
// ?select=N makes mass N glow, as the editor shows its selection.
view.setSelectedMass(Number(new URLSearchParams(location.search).get('select') ?? -1));

const render = () => view.render();
render();

// ?time logs how long one frame takes to draw, waiting for the GPU to finish.
if (new URLSearchParams(location.search).has('time')) {
  const gl = view.renderer.getContext();
  const pixel = new Uint8Array(4);
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    view.render();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    console.log(`frame ms: ${(performance.now() - start).toFixed(0)}`);
  }
  // The bake on its own: rebuild, then read one pixel of the field so the GPU must finish.
  for (let i = 0; i < 2; i++) {
    const start = performance.now();
    view.setMasses(layout.masses);
    view.render(0.05);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    console.log(`rebuild + bake + tiny frame ms: ${(performance.now() - start).toFixed(0)}`);
  }
}
new ResizeObserver(render).observe(view.renderer.domElement.parentElement!);
