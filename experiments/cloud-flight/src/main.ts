import {
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type IUniform,
} from 'three';
import { FLIGHT_DURATION, PATH_LENGTH, PLANET_CENTER, PLANET_RADIUS, createPose, distanceAt, pointAtDistance, poseAt } from './path';
import { LOBES } from './lobes';
import { createFarLobes } from './field';
import { bakeFarVolume, bakeNearVolume, createBillowVolume, createNoiseVolume } from './volumes';
import cloudField from './shaders/cloud-field.glsl?raw';
import cloudsSource from './shaders/clouds.frag?raw';
import compositeSource from './shaders/composite.frag?raw';
import accumulateSource from './shaders/accumulate.frag?raw';
import postSource from './shaders/post.frag?raw';
import './style.css';

const container = document.querySelector<HTMLElement>('#scene')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const hud = document.querySelector<HTMLElement>('#hud')!;
const options = new URLSearchParams(location.search);

// Quality presets. "rest" is the still view the visitor lingers on; "flight" only has
// to hold up while everything streams past. Each mode adapts its own resolution scale
// to its frame-time target. Phones and tablets get the light tier by default.
const coarsePointer = matchMedia('(pointer: coarse)').matches;
const tierName = options.get('tier') ?? (coarsePointer ? 'light' : 'full');
const TIERS = {
  full: {
    outputPixels: 1_800_000,
    rest: { scale: 1.0, minScale: 0.6, stepSize: 0.085, maxSteps: 420, lightTaps: 4, skyTaps: 2, detail: 1, targetMs: 33 },
    flight: { scale: 0.5, minScale: 0.3, stepSize: 0.2, maxSteps: 180, lightTaps: 2, skyTaps: 1, detail: 0, targetMs: 22 },
  },
  light: {
    outputPixels: 800_000,
    rest: { scale: 0.75, minScale: 0.45, stepSize: 0.13, maxSteps: 260, lightTaps: 3, skyTaps: 1, detail: 1, targetMs: 50 },
    flight: { scale: 0.4, minScale: 0.25, stepSize: 0.28, maxSteps: 130, lightTaps: 2, skyTaps: 1, detail: 0, targetMs: 45 },
  },
} as const;
const tier = TIERS[tierName === 'light' ? 'light' : 'full'];
type Quality = (typeof tier)['rest' | 'flight'];

// Test hooks: freeze the flight at a fraction of the path, or freeze cloud time.
const fixedProgress = options.has('progress') ? Number(options.get('progress')) : undefined;
const fixedTime = options.has('time') ? Number(options.get('time')) : undefined;
hud.hidden = options.get('hud') === '0';

// The flight path is passed to the cloud shader at even steps of depth.
const CORRIDOR_POINTS = 16;
const CORRIDOR_STEP = 20;

try {
  start();
} catch (error) {
  const message = document.createElement('p');
  message.textContent = 'This cloud flight requires WebGL 2 with half-float render targets.';
  container.replaceChildren(message);
  console.error(error);
}

function start() {
  const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL 2 is required');
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
    throw new Error('Half-float render targets are not supported');
  }
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.append(renderer.domElement);

  const bakeStart = performance.now();
  const noiseVolume = createNoiseVolume();
  const billowVolume = createBillowVolume();
  const near = bakeNearVolume(LOBES);
  const farLobes = createFarLobes();
  const far = bakeFarVolume(farLobes);
  const bakeMs = performance.now() - bakeStart;
  const corridor = corridorPoints();

  const quad = new Mesh(new PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const quadScene = new Scene();
  quadScene.add(quad);
  const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const vertexShader = 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const header = 'precision highp float;\nprecision highp sampler3D;\n';
  function pass(fragment: string, uniforms: Record<string, IUniform>) {
    return new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader,
      fragmentShader: header + fragment,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  }
  function draw(material: RawShaderMaterial, target: WebGLRenderTarget | null) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCamera);
  }
  function halfFloatTarget(count = 1) {
    return new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      count,
    });
  }

  const pose = createPose();
  const previous = createPose();
  const basis = new Matrix3();
  const previousBasis = new Matrix3();
  const viewScale = new Vector2();
  const cameraPosition = new Vector3();
  const previousPosition = new Vector3();
  const jitter = new Vector2();
  const outputSize = new Vector2();
  const cloudSize = new Vector2();

  const cloudTarget = halfFloatTarget(2);
  const historyTargets = [halfFloatTarget(), halfFloatTarget()];
  const sceneTarget = halfFloatTarget();
  const bloomTargets = [halfFloatTarget(), halfFloatTarget()];

  const cloudUniforms = {
    noiseVolume: { value: noiseVolume },
    billowVolume: { value: billowVolume },
    nearVolume: { value: near.texture },
    nearMin: { value: near.min },
    nearSize: { value: near.size },
    farVolume: { value: far.texture },
    farSkip: { value: far.skipTexture },
    farMin: { value: far.min },
    farSize: { value: far.size },
    corridor: { value: corridor },
    cloudTop: { value: far.min.y + far.size.y },
    time: { value: 0 },
    detail: { value: 1 },
    resolution: { value: cloudSize },
    jitter: { value: jitter },
    frame: { value: 0 },
    viewOrigin: { value: cameraPosition },
    cameraBasis: { value: basis },
    viewScale: { value: viewScale },
    stepSize: { value: 0.1 },
    maxSteps: { value: 200 },
    lightTaps: { value: 4 },
    skyTaps: { value: 2 },
  };
  const corridorDefines = `#define CORRIDOR_POINTS ${CORRIDOR_POINTS}\n#define CORRIDOR_STEP ${CORRIDOR_STEP.toFixed(1)}\n`;
  const cloudMaterial = pass(corridorDefines + cloudField + cloudsSource, cloudUniforms);

  const accumulateUniforms = {
    current: { value: cloudTarget.textures[0] },
    currentDepth: { value: cloudTarget.textures[1] },
    history: { value: historyTargets[0].texture },
    resolution: { value: outputSize },
    currentResolution: { value: cloudSize },
    jitter: { value: jitter },
    viewOrigin: { value: cameraPosition },
    cameraBasis: { value: basis },
    previousPosition: { value: previousPosition },
    previousBasis: { value: previousBasis },
    viewScale: { value: viewScale },
    blend: { value: 1 },
    clampAmount: { value: 0 },
  };
  const accumulateMaterial = pass(accumulateSource, accumulateUniforms);

  const compositeUniforms = {
    noiseVolume: { value: noiseVolume },
    clouds: { value: historyTargets[0].texture },
    resolution: { value: outputSize },
    viewOrigin: { value: cameraPosition },
    cameraBasis: { value: basis },
    viewScale: { value: viewScale },
    planetCenter: { value: PLANET_CENTER },
    planetRadius: { value: PLANET_RADIUS },
  };
  const compositeMaterial = pass(compositeSource, compositeUniforms);

  const bloomSize = new Vector2();
  const brightMaterial = pass('#define PASS 0\n' + postSource, {
    source: { value: sceneTarget.texture },
    resolution: { value: bloomSize },
  });
  const blurUniforms = {
    source: { value: bloomTargets[0].texture },
    resolution: { value: bloomSize },
    direction: { value: new Vector2(1, 0) },
  };
  const blurMaterial = pass('#define PASS 1\n' + postSource, blurUniforms);
  const finalUniforms = {
    source: { value: sceneTarget.texture },
    bloom: { value: bloomTargets[0].texture },
    resolution: { value: outputSize },
    blurCenter: { value: new Vector2(0.5, 0.5) },
    blurAmount: { value: 0 },
    exposure: { value: 0.9 },
  };
  const finalMaterial = pass('#define PASS 2\n' + postSource, finalUniforms);

  // Resolution scale per mode, adapted to frame time.
  const scales = { rest: tier.rest.scale, flight: tier.flight.scale };
  let framesAtRest = 0;

  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    const scale = Math.min(devicePixelRatio, Math.sqrt(tier.outputPixels / (width * height)));
    renderer.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), false);
    renderer.getDrawingBufferSize(outputSize);
    for (const target of historyTargets) target.setSize(outputSize.x, outputSize.y);
    sceneTarget.setSize(outputSize.x, outputSize.y);
    bloomSize.set(Math.max(1, Math.round(outputSize.x / 4)), Math.max(1, Math.round(outputSize.y / 4)));
    for (const target of bloomTargets) target.setSize(bloomSize.x, bloomSize.y);

    // Wider vertical view on tall screens, so the towers stay in frame.
    const aspect = outputSize.x / outputSize.y;
    const tall = 1 - smoothstep(0.6, 1.5, aspect);
    const tanHalf = (1 / 1.45) * (1 + 0.6 * tall);
    viewScale.set(tanHalf * aspect, tanHalf);
    framesAtRest = 0;
  }
  resize();
  new ResizeObserver(resize).observe(container);

  function setCloudScale(scale: number) {
    const width = Math.max(1, Math.round(outputSize.x * scale));
    const height = Math.max(1, Math.round(outputSize.y * scale));
    if (width !== cloudSize.x || height !== cloudSize.y) {
      cloudSize.set(width, height);
      cloudTarget.setSize(width, height);
    }
  }

  // Flight state: rest at the start, one input starts the flight, rest again at the planet.
  let state: 'rest' | 'flight' | 'arrived' = 'rest';
  let flightStart = 0;
  function begin() {
    if (state !== 'rest') return;
    state = 'flight';
    flightStart = performance.now();
    hint.classList.add('hidden');
  }
  addEventListener('pointerdown', begin);
  addEventListener('wheel', begin, { passive: true });
  addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowDown') begin();
    if (event.key === 'r') {
      state = 'rest';
      hint.classList.remove('hidden');
    }
    if (event.key === 'h') hud.hidden = !hud.hidden;
  });
  if (fixedProgress !== undefined) hint.classList.add('hidden');

  // Frame-time tracking for the resolution controller and the HUD.
  let lastFrame = performance.now();
  let frameMs = 16.7;
  let lastAdjust = 0;
  let lastHud = 0;
  let frame = 0;
  let previousDistance = 0;
  let moving = false;
  const startTime = performance.now();

  function render(now: number) {
    const deltaMs = Math.min(now - lastFrame, 250);
    lastFrame = now;
    frameMs += (deltaMs - frameMs) * 0.1;

    let distance = 0;
    if (fixedProgress !== undefined) {
      distance = fixedProgress * PATH_LENGTH;
    } else if (state === 'flight') {
      const elapsed = (now - flightStart) / 1000;
      distance = distanceAt(elapsed);
      if (elapsed >= FLIGHT_DURATION) state = 'arrived';
    } else if (state === 'arrived') {
      distance = PATH_LENGTH;
    }

    previous.position.copy(pose.position);
    previous.right.copy(pose.right);
    previous.up.copy(pose.up);
    previous.forward.copy(pose.forward);
    poseAt(distance, pose);
    const speed = (Math.abs(distance - previousDistance) * 1000) / Math.max(deltaMs, 1);
    previousDistance = distance;

    // Hysteresis, so the quality does not flicker around the threshold.
    const wasMoving = moving;
    moving = options.has('moving') || (moving ? speed > 0.8 : speed > 2.0);
    if (wasMoving && !moving) framesAtRest = 0;
    const mode = moving ? 'flight' : 'rest';
    const quality: Quality = tier[mode];

    // Adapt resolution to the frame-time target of the current mode.
    if (now - lastAdjust > 500 && frame > 30) {
      lastAdjust = now;
      if (frameMs > quality.targetMs * 1.1) scales[mode] = Math.max(quality.minScale, scales[mode] * 0.88);
      else if (frameMs < quality.targetMs * 0.75) scales[mode] = Math.min(quality.scale, scales[mode] * 1.06);
    }
    setCloudScale(scales[mode]);

    cameraPosition.copy(pose.position);
    previousPosition.copy(previous.position);
    setBasis(basis, pose);
    setBasis(previousBasis, frame === 0 ? pose : previous);
    if (frame === 0) previousPosition.copy(pose.position);

    // Sub-pixel jitter from a Halton (2, 3) sequence.
    const index = (frame % 16) + 1;
    jitter.set(halton(index, 2) - 0.5, halton(index, 3) - 0.5);

    cloudUniforms.time.value = fixedTime ?? (now - startTime) / 1000;
    cloudUniforms.frame.value = frame;
    cloudUniforms.stepSize.value = quality.stepSize;
    cloudUniforms.maxSteps.value = quality.maxSteps;
    cloudUniforms.lightTaps.value = quality.lightTaps;
    cloudUniforms.skyTaps.value = quality.skyTaps;
    cloudUniforms.detail.value = quality.detail;
    draw(cloudMaterial, cloudTarget);

    // At rest, average ever more frames (down to a floor, since the clouds keep moving).
    // In flight, a fixed blend with clamping keeps edges crisp.
    framesAtRest = moving ? 0 : framesAtRest + 1;
    const read = historyTargets[frame % 2];
    const write = historyTargets[(frame + 1) % 2];
    accumulateUniforms.history.value = read.texture;
    accumulateUniforms.blend.value = frame === 0 ? 1 : moving ? 0.35 : Math.max(1 / framesAtRest, 0.04);
    accumulateUniforms.clampAmount.value = moving ? 1 : 0;
    draw(accumulateMaterial, write);

    compositeUniforms.clouds.value = write.texture;
    draw(compositeMaterial, sceneTarget);

    // Bloom at quarter resolution: bright pass, then two blur rounds.
    draw(brightMaterial, bloomTargets[0]);
    for (let i = 0; i < 2; i++) {
      blurUniforms.source.value = bloomTargets[0].texture;
      blurUniforms.direction.value.set(1 + i, 0);
      draw(blurMaterial, bloomTargets[1]);
      blurUniforms.source.value = bloomTargets[1].texture;
      blurUniforms.direction.value.set(0, 1 + i);
      draw(blurMaterial, bloomTargets[0]);
    }

    // Zoom blur centred where the camera is heading, stronger with speed.
    const heading = pose.position.clone().sub(previous.position);
    if (heading.lengthSq() > 1e-8) {
      const z = heading.dot(pose.forward);
      if (z > 0) {
        finalUniforms.blurCenter.value.set(
          (heading.dot(pose.right) / (z * viewScale.x)) * 0.5 + 0.5,
          (heading.dot(pose.up) / (z * viewScale.y)) * 0.5 + 0.5,
        );
      }
    }
    finalUniforms.blurAmount.value = 0.035 * smoothstep(1, 12, speed) + 0.045 * smoothstep(25, 110, speed);
    draw(finalMaterial, null);

    if (!hud.hidden && now - lastHud > 250) {
      lastHud = now;
      hud.textContent = [
        `${(1000 / frameMs).toFixed(0)} fps  ${frameMs.toFixed(1)} ms`,
        `tier ${tierName}  mode ${mode}  state ${state}`,
        `clouds ${cloudSize.x}x${cloudSize.y} (${(scales[mode] * 100).toFixed(0)}%)`,
        `output ${outputSize.x}x${outputSize.y}`,
        `speed ${speed.toFixed(1)}  path ${((distance / PATH_LENGTH) * 100).toFixed(1)}%`,
        `bake ${bakeMs.toFixed(0)} ms  ${LOBES.length + farLobes.length} puffs`,
      ].join('\n');
    }

    frame++;
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);
}

// The flight path sampled at even steps of depth, for the line of light in the shader.
function corridorPoints() {
  const points: Vector3[] = [];
  for (let i = 0; i < CORRIDOR_POINTS; i++) {
    const z = i * CORRIDOR_STEP;
    // Depth grows along the path, so search the distance that reaches this depth.
    let low = 0;
    let high = PATH_LENGTH;
    for (let k = 0; k < 40; k++) {
      const middle = (low + high) / 2;
      if (pointAtDistance(middle).z < z) low = middle;
      else high = middle;
    }
    points.push(pointAtDistance(high));
  }
  return points;
}

function setBasis(target: Matrix3, pose: { right: Vector3; up: Vector3; forward: Vector3 }) {
  const { right: r, up: u, forward: f } = pose;
  target.set(r.x, u.x, f.x, r.y, u.y, f.y, r.z, u.z, f.z);
}

function halton(index: number, base: number) {
  let result = 0;
  let fraction = 1 / base;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    result += fraction * (i % base);
    fraction /= base;
  }
  return result;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}
