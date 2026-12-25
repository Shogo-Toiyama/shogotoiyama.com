import { GLSL3, Matrix3, Mesh, OrthographicCamera, PlaneGeometry, RawShaderMaterial, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import {
  FLIGHT_DURATION,
  PATH_LENGTH,
  PLANET_CENTER,
  PLANET_RADIUS,
  SUN_DIRECTION,
  corridorSamples,
  distanceAt,
  pointAt,
  poseAt,
} from '../../cloud-world/path';
import world from '../../cloud-world/world.glsl?raw';
import greybox from './greybox.frag?raw';
import './style.css';

const container = document.querySelector<HTMLElement>('#scene')!;
const hud = document.querySelector<HTMLElement>('#hud')!;
const options = new URLSearchParams(location.search);

const CORRIDOR_POINTS = 64;
const CORRIDOR_STEP = 40;
const ROUTE_POINTS = 48;
// The greybox shows the bare layout; the final render raises this for lumps.
const DETAIL_OCTAVES = 0;
const PIXEL_BUDGET = 1_200_000;

const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.domElement.setAttribute('aria-hidden', 'true');
container.append(renderer.domElement);

const resolution = new Vector2();
const viewScale = new Vector2();
const viewOrigin = new Vector3();
const cameraBasis = new Matrix3();
const routePoints = Array.from({ length: ROUTE_POINTS }, (_, i) => new Vector3(...pointAt((i / (ROUTE_POINTS - 1)) * PATH_LENGTH)));

const uniforms = {
  resolution: { value: resolution },
  viewOrigin: { value: viewOrigin },
  cameraBasis: { value: cameraBasis },
  viewScale: { value: viewScale },
  planetCenter: { value: new Vector3(...PLANET_CENTER) },
  planetRadius: { value: PLANET_RADIUS },
  sunDirection: { value: new Vector3(...SUN_DIRECTION) },
  corridor: { value: corridorSamples(CORRIDOR_POINTS, CORRIDOR_STEP).map(([x, y]) => new Vector2(x, y)) },
  routePoints: { value: routePoints },
  showRoute: { value: options.has('route') ? 1 : 0 },
};

const defines = [
  'precision highp float;',
  `#define CORRIDOR_POINTS ${CORRIDOR_POINTS}`,
  `#define CORRIDOR_STEP ${CORRIDOR_STEP.toFixed(1)}`,
  `#define ROUTE_POINTS ${ROUTE_POINTS}`,
  `#define DETAIL_OCTAVES ${DETAIL_OCTAVES}`,
].join('\n');

const material = new RawShaderMaterial({
  glslVersion: GLSL3,
  vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `${defines}\n${world}\n${greybox}`,
  uniforms,
  depthTest: false,
  depthWrite: false,
});
const quad = new Mesh(new PlaneGeometry(2, 2), material);
quad.frustumCulled = false;
const scene = new Scene();
scene.add(quad);
const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

function resize() {
  const width = container.clientWidth;
  const height = container.clientHeight;
  if (width === 0 || height === 0) return;
  const scale = Math.min(devicePixelRatio, Math.sqrt(PIXEL_BUDGET / (width * height)));
  renderer.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), false);
  renderer.getDrawingBufferSize(resolution);
  const aspect = resolution.x / resolution.y;
  // Wider vertical view on tall screens so both sides of the valley stay in frame.
  const tanHalf = 0.6 * (1 + 0.6 * (1 - Math.min(Math.max((aspect - 0.6) / 0.9, 0), 1)));
  viewScale.set(tanHalf * aspect, tanHalf);
}
resize();
new ResizeObserver(resize).observe(container);

// Controls: one input flies the route. For reviewing the layout: [ and ] scrub along the
// route (Shift for bigger steps), P shows the route line, R returns to the start.
let state: 'rest' | 'flight' | 'scrub' = 'rest';
let flightStart = 0;
let scrubDistance = options.has('progress') ? Number(options.get('progress')) * PATH_LENGTH : 0;
if (options.has('progress')) state = 'scrub';

function begin() {
  if (state === 'rest') {
    state = 'flight';
    flightStart = performance.now();
  }
}
addEventListener('pointerdown', begin);
addEventListener('wheel', begin, { passive: true });
addEventListener('keydown', (event) => {
  if (event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowDown') begin();
  if (event.key === 'r') {
    state = 'rest';
    scrubDistance = 0;
  }
  if (event.key === 'p') uniforms.showRoute.value = 1 - uniforms.showRoute.value;
  if (event.key === 'h') hud.hidden = !hud.hidden;
  if (event.key === '[' || event.key === ']' || event.key === '{' || event.key === '}') {
    if (state === 'flight') scrubDistance = currentDistance;
    state = 'scrub';
    const step = (event.shiftKey ? 0.05 : 0.01) * PATH_LENGTH;
    scrubDistance = Math.min(Math.max(scrubDistance + (event.key === ']' || event.key === '}' ? step : -step), 0), PATH_LENGTH);
  }
});

let currentDistance = 0;
let lastFrame = performance.now();
let frameMs = 16.7;
let lastHud = 0;

function render(now: number) {
  frameMs += (Math.min(now - lastFrame, 250) - frameMs) * 0.1;
  lastFrame = now;

  let elapsed = 0;
  if (state === 'flight') {
    elapsed = (now - flightStart) / 1000;
    currentDistance = distanceAt(elapsed);
    if (elapsed >= FLIGHT_DURATION) {
      state = 'scrub';
      scrubDistance = PATH_LENGTH;
    }
  } else if (state === 'scrub') {
    currentDistance = scrubDistance;
  } else {
    currentDistance = 0;
  }

  const pose = poseAt(currentDistance);
  viewOrigin.set(...pose.position);
  const [r, u, f] = [pose.right, pose.up, pose.forward];
  cameraBasis.set(r[0], u[0], f[0], r[1], u[1], f[1], r[2], u[2], f[2]);
  renderer.render(scene, camera);

  if (!hud.hidden && now - lastHud > 200) {
    lastHud = now;
    hud.textContent = [
      `${(1000 / frameMs).toFixed(0)} fps  ${resolution.x}x${resolution.y}`,
      `${state}  t ${elapsed.toFixed(1)} / ${FLIGHT_DURATION.toFixed(1)} s`,
      `route ${((currentDistance / PATH_LENGTH) * 100).toFixed(1)}%  z ${pose.position[2].toFixed(0)}  y ${pose.position[1].toFixed(0)}`,
      'click/space: fly  [ ]: scrub  p: route  r: reset',
    ].join('\n');
  }
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
