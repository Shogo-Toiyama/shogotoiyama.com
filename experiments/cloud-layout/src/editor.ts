import { DEEP, type Layout, type Mass } from '../../cloud-world/composition';
import { flight, type Flight, type Vec3 } from '../../cloud-world/route';
import { GreyboxView } from './view';
import './editor.css';

// Layout editor: place cloud masses and the camera route on a map seen from above and a
// profile seen from the side, and see the camera's view of the result at any point of the
// flight. Reads and saves ../cloud-world/layout.json through the dev server.

type Selection = { kind: 'mass'; index: number } | { kind: 'point'; index: number } | null;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), high);

const layout: Layout = await (await fetch('/__layout')).json();
let path: Flight = flight(layout);
let selection: Selection = null;
let progress = 0;
let dirty = false;
const history: string[] = [];

const view = new GreyboxView($('#scene'), { light: true });
// If the GPU gives up (a frame took too long), say so instead of showing a blank view.
view.renderer.domElement.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  const notice = document.createElement('p');
  notice.className = 'gpu-lost';
  notice.textContent = 'GPUの描画が止まりました。保存してからページを再読み込みしてください。再読み込みしても映らない場合はブラウザを再起動してください。';
  $('#scene').append(notice);
});
let sphereCount = view.setMasses(layout.masses);

// ---------------------------------------------------------------- the camera view

const LOW_QUALITY = 0.15;
let renderQueued = false;
let fullTimer = 0;
let playing = false;
// Cloud shapes are rebuilt at most once a frame, however often a drag reports a move.
let massesChanged = false;

function rebuildMasses() {
  if (!massesChanged) return;
  massesChanged = false;
  sphereCount = view.setMasses(layout.masses);
  updateStats();
}

function placeCamera() {
  view.setCamera(path.pointAt(progress), path.forwardAt(progress));
  view.setPlanet(path.planetAt(progress), layout.planet.radius);
}

/** Draws a rough view at once, and the chosen quality when nothing has changed for a moment. */
function requestRender() {
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      rebuildMasses();
      view.render(LOW_QUALITY);
    });
  }
  clearTimeout(fullTimer);
  if (!playing) {
    fullTimer = window.setTimeout(() => {
      rebuildMasses();
      view.render(Number($<HTMLSelectElement>('#quality').value));
    }, 250);
  }
}

// ---------------------------------------------------------------- changes and history

function checkpoint() {
  const snapshot = JSON.stringify(layout);
  if (history[history.length - 1] !== snapshot) history.push(snapshot);
  if (history.length > 200) history.shift();
}

function undo() {
  const snapshot = history.pop();
  if (!snapshot) return;
  Object.assign(layout, JSON.parse(snapshot));
  if (selection?.kind === 'mass' && selection.index >= layout.masses.length) selection = null;
  if (selection?.kind === 'point' && selection.index >= layout.route.length) selection = null;
  view.setSelectedMass(selection?.kind === 'mass' ? selection.index : -1);
  changed(true);
  buildFields();
}

/** Call after any edit. masses: whether the cloud shapes need rebuilding. */
function changed(masses: boolean) {
  if (masses) massesChanged = true;
  path = flight(layout);
  dirty = true;
  $('#save-state').textContent = '未保存';
  placeCamera();
  requestRender();
  requestDraw();
  refreshFields();
  updateStats();
}

async function save() {
  const response = await fetch('/__layout', { method: 'POST', body: JSON.stringify(layout) });
  if (response.ok) {
    dirty = false;
    $('#save-state').textContent = `保存しました ${new Date().toLocaleTimeString()}`;
  } else {
    $('#save-state').textContent = `保存できませんでした: ${await response.text()}`;
  }
}

window.addEventListener('beforeunload', (event) => {
  if (dirty) event.preventDefault();
});

function updateStats() {
  $('#stats').textContent = `雲 ${layout.masses.length} 個 ・ 球 ${sphereCount.toLocaleString()} 個 ・ 航路 ${Math.round(path.length)}`;
}

// ---------------------------------------------------------------- map (from above) and profile (from the side)

const mapCanvas = $<HTMLCanvasElement>('#map');
const profileCanvas = $<HTMLCanvasElement>('#profile');
// Map: x to the right, z (forward) upward. Profile: z to the right, y upward.
const map = { x: 0, z: 3000, zoom: 0.05 };
const profile = { z: 3000, y: 300, zoom: 0.05 };
let drawQueued = false;

function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    drawMap();
    drawProfile();
  });
}

function sizeCanvas(canvas: HTMLCanvasElement) {
  const ratio = devicePixelRatio;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext('2d')!;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

const mapToScreen = (x: number, z: number): [number, number] => [
  mapCanvas.clientWidth / 2 + (x - map.x) * map.zoom,
  mapCanvas.clientHeight / 2 - (z - map.z) * map.zoom,
];
const screenToMap = (sx: number, sy: number): [number, number] => [
  map.x + (sx - mapCanvas.clientWidth / 2) / map.zoom,
  map.z - (sy - mapCanvas.clientHeight / 2) / map.zoom,
];
const profileToScreen = (z: number, y: number): [number, number] => [
  profileCanvas.clientWidth / 2 + (z - profile.z) * profile.zoom,
  profileCanvas.clientHeight / 2 - (y - profile.y) * profile.zoom * 2,
];

/** Shade of a mass by its height: higher masses are lighter. */
const massShade = (mass: Mass, alpha: number) => {
  const light = Math.round(70 + 150 * clamp((mass.top - DEEP) / 1300, 0, 1));
  return `rgb(${light} ${light} ${light + 12} / ${alpha})`;
};

/** Mass indices from lowest to highest, the order to draw them in. */
const drawOrder = () => layout.masses.map((_, i) => i).sort((a, b) => layout.masses[a].top - layout.masses[b].top);

function massHandles(mass: Mass) {
  return {
    width: [mass.x + mass.width / 2, mass.z] as [number, number],
    depth: [mass.x, mass.z - mass.depth / 2] as [number, number],
    peak: [mass.x + (mass.peak * mass.width) / 2, mass.z] as [number, number],
  };
}

/** Lines every 250, 1000 or 5000 units, depending on the zoom. */
function drawGrid(context: CanvasRenderingContext2D, width: number, height: number, toScreen: (a: number, b: number) => [number, number], zoom: number) {
  const step = zoom > 0.08 ? 250 : zoom > 0.02 ? 1000 : 5000;
  context.strokeStyle = '#26262f';
  context.lineWidth = 1;
  for (let v = -40000; v <= 40000; v += step) {
    const [sx] = toScreen(v, 0);
    if (sx >= 0 && sx <= width) {
      context.beginPath();
      context.moveTo(sx, 0);
      context.lineTo(sx, height);
      context.stroke();
    }
    const [, sy] = toScreen(0, v);
    if (sy >= 0 && sy <= height) {
      context.beginPath();
      context.moveTo(0, sy);
      context.lineTo(width, sy);
      context.stroke();
    }
  }
}

function drawMap() {
  const { context, width, height } = sizeCanvas(mapCanvas);
  drawGrid(context, width, height, mapToScreen, map.zoom);

  // Planet: where it is now, as a dashed outline of its size.
  const planet = path.planetAt(progress);
  const [px, py] = mapToScreen(planet[0], planet[2]);
  context.setLineDash([6, 6]);
  context.strokeStyle = '#8a86b0';
  context.beginPath();
  context.arc(px, py, layout.planet.radius * map.zoom, 0, Math.PI * 2);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = '#8a86b0';
  context.fillText('惑星', px - 10, py);

  for (const index of drawOrder()) {
    const mass = layout.masses[index];
    const [sx, sy] = mapToScreen(mass.x, mass.z);
    context.fillStyle = massShade(mass, 0.85);
    context.beginPath();
    context.ellipse(sx, sy, (mass.width / 2) * map.zoom, (mass.depth / 2) * map.zoom, 0, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#111';
    context.stroke();
    // The high part of the mass.
    const [hx] = mapToScreen(mass.x + (mass.peak * mass.width) / 2, mass.z);
    context.fillStyle = '#333';
    context.beginPath();
    context.arc(hx, sy, 3, 0, Math.PI * 2);
    context.fill();
  }

  if (selection?.kind === 'mass') {
    const mass = layout.masses[selection.index];
    const [sx, sy] = mapToScreen(mass.x, mass.z);
    context.strokeStyle = getComputedStyle(document.body).getPropertyValue('--accent');
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(sx, sy, (mass.width / 2) * map.zoom, (mass.depth / 2) * map.zoom, 0, 0, Math.PI * 2);
    context.stroke();
    context.lineWidth = 1;
    const handles = massHandles(mass);
    context.fillStyle = context.strokeStyle;
    for (const [hx, hz] of [handles.width, handles.depth]) {
      const [x, y] = mapToScreen(hx, hz);
      context.fillRect(x - 5, y - 5, 10, 10);
    }
    const [x, y] = mapToScreen(...handles.peak);
    context.beginPath();
    context.arc(x, y, 6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#fff';
    context.fillText(`高さ ${Math.round(mass.top)}`, sx + 8, sy - 8);
  }

  // Route and its points.
  context.strokeStyle = '#ffb347';
  context.lineWidth = 2;
  context.beginPath();
  for (let i = 0; i <= 300; i++) {
    const p = path.pointAt(i / 300);
    const [x, y] = mapToScreen(p[0], p[2]);
    if (i === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.stroke();
  context.lineWidth = 1;
  layout.route.forEach((point, i) => {
    const [x, y] = mapToScreen(point[0], point[2]);
    context.fillStyle = selection?.kind === 'point' && selection.index === i ? '#fff' : '#ffb347';
    context.beginPath();
    context.arc(x, y, 6, 0, Math.PI * 2);
    context.fill();
  });

  // Camera and the width of its view.
  const camera = path.pointAt(progress);
  const forward = path.forwardAt(progress);
  const [cx, cy] = mapToScreen(camera[0], camera[2]);
  const heading = Math.atan2(forward[0], forward[2]);
  const halfAngle = Math.atan(0.6 * (16 / 9));
  context.strokeStyle = '#7fd3ff';
  context.beginPath();
  for (const side of [-1, 1]) {
    const angle = heading + side * halfAngle;
    context.moveTo(cx, cy);
    context.lineTo(cx + Math.sin(angle) * 140, cy - Math.cos(angle) * 140);
  }
  context.stroke();
  context.fillStyle = '#7fd3ff';
  context.beginPath();
  context.arc(cx, cy, 5, 0, Math.PI * 2);
  context.fill();
}

function drawProfile() {
  const { context, width, height } = sizeCanvas(profileCanvas);
  // Horizontal lines: how deep the masses reach, and the height of the start.
  for (const [y, color] of [
    [DEEP, '#3a3a48'],
    [0, '#2e2e3a'],
  ] as const) {
    const [, sy] = profileToScreen(0, y);
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(0, sy);
    context.lineTo(width, sy);
    context.stroke();
  }
  for (const index of drawOrder()) {
    const mass = layout.masses[index];
    const [x0, top] = profileToScreen(mass.z - mass.depth / 2, mass.top);
    const [x1, bottom] = profileToScreen(mass.z + mass.depth / 2, DEEP);
    const selected = selection?.kind === 'mass' && selection.index === index;
    context.fillStyle = massShade(mass, selected ? 0.9 : 0.35);
    context.beginPath();
    context.roundRect(x0, top, x1 - x0, bottom - top, [Math.min((x1 - x0) / 2, 30), Math.min((x1 - x0) / 2, 30), 0, 0]);
    context.fill();
  }
  context.strokeStyle = '#ffb347';
  context.lineWidth = 2;
  context.beginPath();
  for (let i = 0; i <= 300; i++) {
    const p = path.pointAt(i / 300);
    const [x, y] = profileToScreen(p[2], p[1]);
    if (i === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.stroke();
  context.lineWidth = 1;
  layout.route.forEach((point, i) => {
    const [x, y] = profileToScreen(point[2], point[1]);
    context.fillStyle = selection?.kind === 'point' && selection.index === i ? '#fff' : '#ffb347';
    context.beginPath();
    context.arc(x, y, 6, 0, Math.PI * 2);
    context.fill();
  });
  const camera = path.pointAt(progress);
  const [cx, cy] = profileToScreen(camera[2], camera[1]);
  context.fillStyle = '#7fd3ff';
  context.beginPath();
  context.arc(cx, cy, 5, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#9a98a8';
  context.fillText(`高さ ${Math.round(camera[1])}`, cx + 8, cy - 8);
}

/** Frames every mass and the route in both views. */
function fitAll() {
  const xs: number[] = [];
  const zs: number[] = [];
  const ys: number[] = [DEEP];
  for (const m of layout.masses) {
    xs.push(m.x - m.width / 2, m.x + m.width / 2);
    zs.push(m.z - m.depth / 2, m.z + m.depth / 2);
    ys.push(m.top);
  }
  for (const p of layout.route) {
    xs.push(p[0]);
    zs.push(p[2]);
    ys.push(p[1]);
  }
  const [x0, x1, z0, z1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), Math.min(...ys), Math.max(...ys)];
  map.x = (x0 + x1) / 2;
  map.z = (z0 + z1) / 2;
  map.zoom = 0.9 * Math.min(mapCanvas.clientWidth / (x1 - x0), mapCanvas.clientHeight / (z1 - z0));
  profile.z = (z0 + z1) / 2;
  profile.y = (y0 + y1) / 2;
  profile.zoom = 0.92 * Math.min(profileCanvas.clientWidth / (z1 - z0), profileCanvas.clientHeight / (2 * (y1 - y0)));
  requestDraw();
}

// ---------------------------------------------------------------- dragging on the map

type Drag =
  | { kind: 'pan'; startX: number; startY: number; mapX: number; mapZ: number }
  | { kind: 'mass'; index: number; offsetX: number; offsetZ: number }
  | { kind: 'width' | 'depth' | 'peak'; index: number }
  | { kind: 'point'; index: number }
  | null;
let drag: Drag = null;

function hitMap(sx: number, sy: number): Drag {
  const near = (wx: number, wz: number, radius: number) => {
    const [x, y] = mapToScreen(wx, wz);
    return Math.hypot(x - sx, y - sy) <= radius;
  };
  if (selection?.kind === 'mass') {
    const handles = massHandles(layout.masses[selection.index]);
    for (const kind of ['width', 'depth', 'peak'] as const) {
      if (near(...handles[kind], 8)) return { kind, index: selection.index };
    }
  }
  for (let i = layout.route.length - 1; i >= 0; i--) {
    if (near(layout.route[i][0], layout.route[i][2], 8)) return { kind: 'point', index: i };
  }
  const [wx, wz] = screenToMap(sx, sy);
  for (const index of drawOrder().reverse()) {
    const m = layout.masses[index];
    if (((wx - m.x) / (m.width / 2)) ** 2 + ((wz - m.z) / (m.depth / 2)) ** 2 <= 1) {
      return { kind: 'mass', index, offsetX: m.x - wx, offsetZ: m.z - wz };
    }
  }
  return { kind: 'pan', startX: sx, startY: sy, mapX: map.x, mapZ: map.z };
}

mapCanvas.addEventListener('pointerdown', (event) => {
  drag = hitMap(event.offsetX, event.offsetY);
  mapCanvas.setPointerCapture(event.pointerId);
  if (drag.kind !== 'pan') {
    checkpoint();
    select(drag.kind === 'point' ? { kind: 'point', index: drag.index } : { kind: 'mass', index: drag.index });
  }
});

mapCanvas.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const [wx, wz] = screenToMap(event.offsetX, event.offsetY);
  const snap = (v: number) => Math.round(v / 5) * 5;
  switch (drag.kind) {
    case 'pan':
      map.x = drag.mapX - (event.offsetX - drag.startX) / map.zoom;
      map.z = drag.mapZ + (event.offsetY - drag.startY) / map.zoom;
      requestDraw();
      return;
    case 'mass': {
      const mass = layout.masses[drag.index];
      mass.x = snap(wx + drag.offsetX);
      mass.z = snap(wz + drag.offsetZ);
      changed(true);
      return;
    }
    case 'width': {
      const mass = layout.masses[drag.index];
      mass.width = snap(Math.max(80, 2 * Math.abs(wx - mass.x)));
      changed(true);
      return;
    }
    case 'depth': {
      const mass = layout.masses[drag.index];
      mass.depth = snap(Math.max(60, 2 * Math.abs(wz - mass.z)));
      changed(true);
      return;
    }
    case 'peak': {
      const mass = layout.masses[drag.index];
      mass.peak = Math.round(clamp((wx - mass.x) / (mass.width / 2), -1, 1) * 20) / 20;
      changed(true);
      return;
    }
    case 'point': {
      const point = layout.route[drag.index];
      point[0] = snap(wx);
      point[2] = snap(wz);
      changed(false);
      return;
    }
  }
});

const endDrag = () => {
  drag = null;
};
mapCanvas.addEventListener('pointerup', endDrag);
mapCanvas.addEventListener('pointercancel', endDrag);

mapCanvas.addEventListener('dblclick', (event) => {
  const hit = hitMap(event.offsetX, event.offsetY);
  if (hit?.kind !== 'pan') return;
  const [x, z] = screenToMap(event.offsetX, event.offsetY);
  checkpoint();
  layout.masses.push({ x: Math.round(x), z: Math.round(z), top: 150, width: 500, depth: 300, peak: 0, seed: newSeed() });
  select({ kind: 'mass', index: layout.masses.length - 1 });
  changed(true);
});

const zoomAt = (state: { zoom: number }, event: WheelEvent, apply: (factor: number) => void) => {
  event.preventDefault();
  const factor = Math.exp(-event.deltaY * 0.0015);
  apply(factor);
  state.zoom *= factor;
  requestDraw();
};

mapCanvas.addEventListener('wheel', (event) =>
  zoomAt(map, event, (factor) => {
    // Keep the point under the cursor where it is.
    const [wx, wz] = screenToMap(event.offsetX, event.offsetY);
    map.x = wx + (map.x - wx) / factor;
    map.z = wz + (map.z - wz) / factor;
  }),
);

// ---------------------------------------------------------------- dragging on the profile

let profileDrag: { kind: 'point'; index: number } | { kind: 'pan'; startX: number; startY: number; z: number; y: number } | null = null;

profileCanvas.addEventListener('pointerdown', (event) => {
  profileCanvas.setPointerCapture(event.pointerId);
  for (let i = layout.route.length - 1; i >= 0; i--) {
    const [x, y] = profileToScreen(layout.route[i][2], layout.route[i][1]);
    if (Math.hypot(x - event.offsetX, y - event.offsetY) <= 8) {
      checkpoint();
      profileDrag = { kind: 'point', index: i };
      select({ kind: 'point', index: i });
      return;
    }
  }
  profileDrag = { kind: 'pan', startX: event.offsetX, startY: event.offsetY, z: profile.z, y: profile.y };
});

profileCanvas.addEventListener('pointermove', (event) => {
  if (!profileDrag) return;
  if (profileDrag.kind === 'pan') {
    profile.z = profileDrag.z - (event.offsetX - profileDrag.startX) / profile.zoom;
    profile.y = profileDrag.y + (event.offsetY - profileDrag.startY) / (profile.zoom * 2);
    requestDraw();
    return;
  }
  const y = profile.y - (event.offsetY - profileCanvas.clientHeight / 2) / (profile.zoom * 2);
  layout.route[profileDrag.index][1] = Math.round(y / 5) * 5;
  changed(false);
});

profileCanvas.addEventListener('pointerup', () => (profileDrag = null));
profileCanvas.addEventListener('pointercancel', () => (profileDrag = null));
profileCanvas.addEventListener('wheel', (event) =>
  zoomAt(profile, event, (factor) => {
    const wz = profile.z + (event.offsetX - profileCanvas.clientWidth / 2) / profile.zoom;
    profile.z = wz + (profile.z - wz) / factor;
  }),
);

// ---------------------------------------------------------------- inspector

interface FieldSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  get(): number;
  set(value: number): void;
  masses: boolean;
}

let fieldInputs: { spec: FieldSpec; range: HTMLInputElement; number: HTMLInputElement }[] = [];

function makeFields(container: HTMLElement, specs: FieldSpec[]) {
  container.replaceChildren();
  for (const spec of specs) {
    const row = document.createElement('label');
    row.className = 'field';
    const name = document.createElement('span');
    name.textContent = spec.label;
    const range = document.createElement('input');
    range.type = 'range';
    const number = document.createElement('input');
    number.type = 'number';
    for (const input of [range, number]) {
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(spec.get());
      // One undo step per gesture on a slider or field.
      input.addEventListener('pointerdown', checkpoint);
      input.addEventListener('focus', checkpoint);
      input.addEventListener('input', () => {
        const value = Number(input.value);
        if (Number.isNaN(value)) return;
        spec.set(value);
        changed(spec.masses);
      });
    }
    row.append(name, range, number);
    container.append(row);
    fieldInputs.push({ spec, range, number });
  }
}

/** Shows current values in the inspector, except in the field being typed into. */
function refreshFields() {
  for (const { spec, range, number } of fieldInputs) {
    const value = String(Math.round(spec.get() * 1000) / 1000);
    if (document.activeElement !== range) range.value = value;
    if (document.activeElement !== number) number.value = value;
  }
}

function button(label: string, action: () => void) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', action);
  return element;
}

const newSeed = () => Math.floor(Math.random() * 1e9);

function buildFields() {
  fieldInputs = [];
  const fields = $('#fields');
  const buttons = $('#selection-buttons');
  buttons.replaceChildren();
  if (selection?.kind === 'mass') {
    const mass = layout.masses[selection.index];
    $('#selection-title').textContent = `雲 #${selection.index + 1}`;
    const prop = (label: string, key: 'x' | 'z' | 'top' | 'width' | 'depth' | 'peak', min: number, max: number, step: number): FieldSpec => ({
      label,
      min,
      max,
      step,
      masses: true,
      get: () => mass[key],
      set: (value) => (mass[key] = value),
    });
    makeFields(fields, [
      prop('高さ', 'top', DEEP + 80, 1500, 5),
      prop('幅 (左右)', 'width', 80, 5000, 10),
      prop('奥行き', 'depth', 60, 3000, 10),
      prop('山の位置', 'peak', -1, 1, 0.05),
      prop('左右 x', 'x', -6000, 6000, 5),
      prop('前後 z', 'z', -1000, 14000, 5),
    ]);
    buttons.append(
      button('複製', duplicate),
      button('形を変える', () => {
        checkpoint();
        mass.seed = newSeed();
        changed(true);
      }),
      button('削除', remove),
    );
  } else if (selection?.kind === 'point') {
    const point = layout.route[selection.index];
    $('#selection-title').textContent = `航路の点 #${selection.index + 1}`;
    const axis = (label: string, k: 0 | 1 | 2, min: number, max: number): FieldSpec => ({
      label,
      min,
      max,
      step: 5,
      masses: false,
      get: () => point[k],
      set: (value) => (point[k] = value),
    });
    makeFields(fields, [axis('高さ y', 1, -400, 3000), axis('左右 x', 0, -6000, 6000), axis('前後 z', 2, -1000, 14000)]);
    buttons.append(button('次に点を追加', addPointAfter), button('削除', remove));
  } else {
    $('#selection-title').textContent = '何も選んでいません';
    fields.replaceChildren();
  }
  const planet = layout.planet;
  const planetProp = (label: string, key: 'startDistance' | 'radius' | 'approachStart', min: number, max: number, step: number): FieldSpec => ({
    label,
    min,
    max,
    step,
    masses: false,
    get: () => planet[key],
    set: (value) => (planet[key] = value),
  });
  makeFields($('#planet-fields'), [
    planetProp('最初の距離', 'startDistance', 2000, 30000, 50),
    planetProp('半径', 'radius', 300, 12000, 10),
    planetProp('近づき始め', 'approachStart', 0, 0.95, 0.01),
  ]);
}

function select(next: Selection) {
  selection = next;
  view.setSelectedMass(next?.kind === 'mass' ? next.index : -1);
  requestRender();
  buildFields();
  requestDraw();
}

function duplicate() {
  if (selection?.kind !== 'mass') return;
  checkpoint();
  const mass = layout.masses[selection.index];
  layout.masses.push({ ...mass, x: mass.x + mass.width * 0.6, seed: newSeed() });
  select({ kind: 'mass', index: layout.masses.length - 1 });
  changed(true);
}

function remove() {
  if (!selection) return;
  if (selection.kind === 'point' && layout.route.length <= 2) return;
  checkpoint();
  if (selection.kind === 'mass') layout.masses.splice(selection.index, 1);
  else layout.route.splice(selection.index, 1);
  const masses = selection.kind === 'mass';
  select(null);
  changed(masses);
}

function addPointAfter() {
  if (selection?.kind !== 'point') return;
  checkpoint();
  const i = selection.index;
  const a = layout.route[i];
  const b = layout.route[i + 1];
  const previous = layout.route[i - 1] ?? a;
  // Halfway to the next point, or past the last point in the same direction.
  const point: Vec3 = b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] : [2 * a[0] - previous[0], 2 * a[1] - previous[1], 2 * a[2] - previous[2] + (a === previous ? 500 : 0)];
  layout.route.splice(i + 1, 0, point.map(Math.round) as Vec3);
  select({ kind: 'point', index: i + 1 });
  changed(false);
}

// ---------------------------------------------------------------- timeline and keys

const progressInput = $<HTMLInputElement>('#progress');
function setProgress(value: number) {
  progress = clamp(value, 0, 1);
  progressInput.value = String(progress);
  $('#progress-label').textContent = `${(progress * 100).toFixed(1)}%`;
  placeCamera();
  requestRender();
  requestDraw();
}
progressInput.addEventListener('input', () => setProgress(Number(progressInput.value)));

const playButton = $<HTMLButtonElement>('#play');
let lastTime = 0;
function play(time: number) {
  if (!playing) return;
  const seconds = Math.max(Number($<HTMLInputElement>('#duration').value), 1);
  setProgress(progress + (time - lastTime) / 1000 / seconds);
  lastTime = time;
  if (progress >= 1) stop();
  else requestAnimationFrame(play);
}
function stop() {
  playing = false;
  playButton.textContent = '▶ 再生';
  requestRender();
}
playButton.addEventListener('click', () => {
  if (playing) return stop();
  if (progress >= 1) setProgress(0);
  playing = true;
  playButton.textContent = '■ 停止';
  lastTime = performance.now();
  requestAnimationFrame(play);
});

$('#quality').addEventListener('change', requestRender);
$('#save').addEventListener('click', save);
$('#undo').addEventListener('click', undo);
$('#fit').addEventListener('click', fitAll);

window.addEventListener('keydown', (event) => {
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
  if ((event.metaKey || event.ctrlKey) && event.key === 's') {
    event.preventDefault();
    save();
  } else if ((event.metaKey || event.ctrlKey) && event.key === 'z' && !typing) {
    event.preventDefault();
    undo();
  } else if (!typing && (event.key === 'Delete' || event.key === 'Backspace')) {
    remove();
  } else if (!typing && event.key === 'd') {
    duplicate();
  }
});

new ResizeObserver(() => {
  requestDraw();
  requestRender();
}).observe(document.body);

buildFields();
placeCamera();
updateStats();
fitAll();
requestRender();
$('#save-state').textContent = '読み込みました';
