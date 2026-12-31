import {
  ConstantAlphaFactor,
  CustomBlending,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Mesh,
  OneMinusConstantAlphaFactor,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  RawShaderMaterial,
  Scene,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type WebGLRenderer,
} from 'three';
import layoutData from './layout.json';
import { VIEW_FORWARD, VIEW_TAN_HALF, compositionGLSL, type Layout } from './composition';
import { flight, normalize, type Vec3 } from './route';
import { CoarseField } from './coarse-field';
import { billows } from './noise';
import { flare, MOST_POINTS, pulse, Rift, snap } from './rift';
import sceneShader from './scene.glsl?raw';
import { Title, WRITTEN } from './title';
import cloudsShader from './clouds.frag?raw';
import compositeShader from './composite.frag?raw';
import starVisibilityShader from './star-visibility.vert?raw';

// The way in: a valley of clouds at sunset. They drift until the visitor sets off; then the flight
// only ever speeds up, down the valley and through the rift that tears open ahead, into white. The
// clouds are drawn first, smaller than the picture, and everything else is put together with them
// at full resolution.

const layout = layoutData as Layout;
const path = flight(layout);
const phone = matchMedia('(pointer: coarse)').matches;
/** Low on the horizon at the far end of the valley, slightly left of centre. */
const SUN_DIRECTION = normalize([-0.37, 0.02, 1]);
/** Seconds from setting off to the white. */
const SECONDS = 5;
/** The clouds' share of the picture's resolution, at rest and in flight, and the steps a ray may take. Finest first. */
const QUALITY = phone
  ? ([[0.5, 0.35, 96], [0.35, 0.3, 80], [0.25, 0.25, 64]] as const)
  : ([[0.6, 0.5, 160], [0.45, 0.4, 128], [0.35, 0.35, 96], [0.25, 0.25, 80]] as const);
/** How far along the route the rift opens; the flight ends as the camera passes it. */
const RIFT_DISTANCE = 6170;
const END = RIFT_DISTANCE / path.length;
/** How far above the route the rift hangs, so its crystals show over the clouds from the start. */
const RIFT_LIFT = 800;
const ramp = (x: number, from: number, to: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};
/** Camera position at a fraction of the flight's distance: the route, rising to the rift. */
const cameraAt = (s: number): Vec3 => {
  const [x, y, z] = path.pointAt(s * END);
  return [x, y + RIFT_LIFT * ramp(s, 0.25, 1), z];
};
/** When space gives way, as fractions of the flight's time: a slit, a tear, the whole rift. */
const STRIKES = [0.4, 0.56, 0.74];
/** How far each strike turns the camera, in radians, and how fast that dies away. */
const SHAKE = [0.009, 0.022, 0.052];
const SHAKE_DECAY = [8, 6, 4];
/** Speed of the shock waves, and how far each pushes the clouds. */
const WAVE_SPEED = 15000;
const WAVE_PUSH = [80, 200, 420];
/**
 * The great star that puts rainbow ghosts in the lens. It hangs over the clouds on the left:
 * they hide it for the first half of the flight, and it comes out around the second strike.
 */
const STAR_DIRECTION: Vec3 = [-0.622, 0.396, 0.965];
/**
 * The planet, so large and so far off that the whole flight brings it hardly nearer: its distance, and its
 * radius on the picture plane one unit ahead. Its middle lies beyond an upright screen, so there it moves in.
 */
const PLANET = { distance: 60000, radius: 0.7, middle: [0.95, 0.15], upright: [0.8, 0.3] };
/** How far the view can be raised, in halves of the picture's height: past the top of the planet. */
const RAISED = 3;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX_PIXELS = phone ? 1280 * 720 : 1920 * 1080;

export interface CloudFlight {
  /** Draws one frame: the browser's time in milliseconds, and the seconds since the last one. */
  draw(now: number, delta: number): void;
  /** Lifts the view off the valley, 0 to 1: at 1 there is nothing but stars. */
  raise(share: number): void;
  /** Told how long each picture of the screen took, whether or not it was drawn anew. */
  watch(delta: number): void;
  /** Draws the clouds at least so many steps coarser than the finest. */
  ease(steps: number): void;
  /** Lets the opening words appear. */
  write(): void;
  /** Whether they all stand. */
  readonly written: boolean;
  setOff(now: number): void;
  /** Whether the camera has gone through the rift, into the white. */
  readonly through: boolean;
  dispose(): void;
}

/** How far from the rift's middle the crystals reach before they break. */
const STAR_REACH = 1000;

/** How white the picture is as it changes to the other side: the clouds of both still show a little. */
export const WHITE = 0.45;

/** How strong the lens ghosts are when they first show, of 1. */
const FIRST_GHOSTS = 0.18;

export function cloudFlight(renderer: WebGLRenderer): CloudFlight {
  const field = new CoarseField(renderer, phone ? 45 : 30);
  field.build(layout.masses, false);

  const resolution = new Vector2();
  const viewScale = new Vector2();
  const cameraBasis = new Matrix3();
  const uniforms: Record<string, IUniform> = {
    ...field.uniforms,
    resolution: { value: resolution },
    viewOrigin: { value: new Vector3() },
    cameraBasis: { value: cameraBasis },
    viewScale: { value: viewScale },
    viewShift: { value: new Vector2() },
    planetCenter: { value: new Vector3() },
    planetRadius: { value: PLANET.radius * PLANET.distance },
    sunDirection: { value: new Vector3(...SUN_DIRECTION) },
    billows,
    time: { value: 0 },
    frame: { value: 0 },
    maxSteps: { value: 160 },
    riftShare: { value: new Vector4(0, 0, 1, 1) },
    riftCenter: { value: new Vector3(...cameraAt(1)) },
    riftLight: { value: 0 },
    riftSeed: { value: 0 },
    bolts: { value: null },
    boltPoints: { value: 0 },
    waveRadius: { value: new Vector3() },
    wavePush: { value: new Vector3() },
    riftReach: { value: 1e9 },
    crackTear: { value: 0 },
    crackPortal: { value: 0 },
    tearLength: { value: 0 },
    frontClouds: { value: null },
    backClouds: { value: null },
    nearClouds: { value: null },
    titleLayer: { value: null },
    titleAhead: { value: 0 },
    titleVeil: { value: 0 },
    whiteout: { value: 0 },
    ghosts: { value: 0 },
    starDirection: { value: new Vector3(...STAR_DIRECTION).normalize() },
  };
  const { viewOrigin, cameraBasis: basisUniform, viewScale: scaleUniform, viewShift } = uniforms;
  const rift = new Rift(cameraAt(1), VIEW_FORWARD, { viewOrigin, cameraBasis: basisUniform, viewScale: scaleUniform, viewShift, billows });
  Object.assign(uniforms, { riftLayer: rift.layer, riftWindow: rift.window });
  uniforms.bolts.value = rift.bolts;
  const pass = (vertexShader: string, fragmentShader: string, own: Record<string, IUniform>) => {
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: `precision highp float;\nprecision highp sampler3D;\n${vertexShader}`,
      fragmentShader: `precision highp float;\nprecision highp sampler3D;\n${fragmentShader}`,
      uniforms: { ...uniforms, ...own },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    const scene = new Scene();
    scene.add(quad);
    return { scene, material };
  };
  /** The cloud pass's own resolution. */
  const cloudResolution = new Vector2();
  const { scene: cloudPass, material: cloudMaterial } = pass('in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', `${compositionGLSL()}\n${sceneShader}\n${cloudsShader}`, {
    resolution: { value: cloudResolution },
  });
  // Each picture of the clouds is mixed into the ones before. The grain that hides the steps of the rays
  // changes every frame, and far edges, thinner than a step, would flicker with it.
  Object.assign(cloudMaterial, { blending: CustomBlending, blendSrc: ConstantAlphaFactor, blendDst: OneMinusConstantAlphaFactor });
  const { scene: compositePass } = pass(`${compositionGLSL()}\n${starVisibilityShader}`, `#define MOST_POINTS ${MOST_POINTS}\n${sceneShader}\n${compositeShader}`, {});
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** One for rest and one for flight, so taking off does not have to make a new one. */
  const cloudLayers = [0, 1].map(
    () => new WebGLRenderTarget(1, 1, { count: 3, type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }),
  );
  let lastClouds = '';
  /** Which half of the clouds is drawn next, when they are drawn by halves. */
  let half = 0;
  /**
   * `share`: how much of the picture is new, 0 to 1. `halves`: only the upper or the lower half this time and
   * the other the next, with twice the time gone by for each. At rest they move too slowly for it to show.
   */
  function drawClouds(inFlight: boolean, share: number, halves = false) {
    const target = cloudLayers[inFlight ? 1 : 0];
    const scale = QUALITY[quality][inFlight ? 1 : 0];
    target.setSize(Math.max(Math.round(resolution.x * scale), 1), Math.max(Math.round(resolution.y * scale), 1));
    cloudResolution.set(target.width, target.height);
    // Another size starts afresh.
    const clouds = `${inFlight} ${target.width}x${target.height}`;
    cloudMaterial.blendAlpha = clouds === lastClouds ? share : 1;
    halves &&= clouds === lastClouds;
    target.scissorTest = halves;
    const middle = target.height >> 1;
    if (halves) target.scissor.set(0, (half ^= 1) * middle, target.width, half ? target.height - middle : middle);
    lastClouds = clouds;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    renderer.render(cloudPass, camera);
    renderer.autoClear = true;
    renderer.setRenderTarget(null);
    uniforms.frontClouds.value = target.textures[0];
    uniforms.backClouds.value = target.textures[1];
    uniforms.nearClouds.value = target.textures[2];
  }

  // Draw it once now, so its shaders are ready and the flight does not stall as it opens.
  rift.render(renderer, [2, 2, 2], 0, 16, 16);

  const title = new Title(cameraAt(0), { viewOrigin, cameraBasis: basisUniform, viewScale: scaleUniform, viewShift, billows });
  uniforms.titleLayer.value = title.target.texture;
  /** Seconds the words have been showing; below 0, not yet. */
  let written = -1;
  /** The bend in the flight that takes it through the O: how far off the route the O stands, and how far along. */
  const bend = new Vector3();
  let gateAt = 0.05;
  function aim() {
    let [low, high] = [0, 0.3];
    const forward = new Vector3(...VIEW_FORWARD);
    const off = (s: number) => title.gate.clone().sub(new Vector3(...cameraAt(s)));
    for (let i = 0; i < 24; i++) {
      gateAt = (low + high) / 2;
      if (off(gateAt).dot(forward) > 0) low = gateAt;
      else high = gateAt;
    }
    bend.copy(off(gateAt));
  }

  let flying = false;
  let flightStart = 0;
  /** Time through the flight, 0 to 1. */
  let moment = 0;
  let quality = 0;
  let slowFor = 0;

  /**
   * From a slow drift to a rush: at the end the camera goes three and a half times its average
   * speed, so it bursts through the rift.
   */
  const easeFlight = (u: number) => 0.25 * u ** 2 + 0.75 * u ** 4;

  /** Steps the clouds down when this computer cannot keep up with them for a while. Never in flight, where it would show. */
  function watch(delta: number) {
    if (flying || document.hidden || delta > 0.25) return void (slowFor = 0);
    slowFor = delta > 1 / 40 ? slowFor + delta : Math.max(0, slowFor - delta * 2);
    if (slowFor < 1.5 || quality === QUALITY.length - 1) return;
    slowFor = 0;
    quality++;
  }

  let frame = 0;
  /** How far the view was raised when the clouds were last drawn. */
  let raisedBefore = 0;
  let lastSize = '';
  let viewBefore = '';
  let warm = false;

  function resize() {
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (width * height)));
    const size = `${width}x${height}@${ratio}`;
    if (size !== lastSize) {
      lastSize = size;
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    renderer.getDrawingBufferSize(resolution);
    // Keep the opening view's vertical field of view; wider screens see more at the sides.
    viewScale.set(VIEW_TAN_HALF * (resolution.x / resolution.y), VIEW_TAN_HALF);
  }

  /** The part of the picture the star of crystals lies in, grown to whole steps so that it seldom changes size. */
  function starWindow(from: Vector3) {
    const v = new Vector3(...cameraAt(1)).sub(from).applyMatrix3(new Matrix3().copy(cameraBasis).transpose());
    const STEP = 64;
    const side = (at: number, scale: number, shift: number, size: number): [number, number] => {
      const middle = (at / v.z / scale - shift) * 0.5 + 0.5;
      const reach = (STAR_REACH / v.z / scale) * 0.55;
      const wide = Math.min(Math.ceil((2 * reach * size) / STEP) * STEP, size);
      return [Math.min(Math.max(Math.round(middle * size - wide / 2), 0), size - wide), wide];
    };
    const [x, wide] = side(v.x, viewScale.x, viewShift.value.x, resolution.x);
    const [y, high] = side(v.y, viewScale.y, viewShift.value.y, resolution.y);
    return new Vector4(x, y, wide, high);
  }

  /** Draws one frame. `delta` is in seconds. */
  function draw(now: number, delta: number) {
    if (flying) moment = Math.min((now - flightStart) / 1000 / SECONDS, 1);
    const seconds = now / 1000;
    const since = STRIKES.map((strike) => (moment - strike) * SECONDS);

    if (written >= 0) written += delta * (flying ? 3 : 1);
    resize();
    if (!flying) {
      const aspect = resolution.x / resolution.y;
      title.arrange(aspect);
      const narrow = ramp(aspect, 1.15, 0.6);
      const [x, y] = PLANET.middle.map((at, i) => at + (PLANET.upright[i] - at) * narrow);
      const forward = new Vector3(...VIEW_FORWARD);
      const right = new Vector3().crossVectors(new Vector3(0, 1, 0), forward).normalize();
      const up = new Vector3().crossVectors(forward, right);
      uniforms.planetCenter.value.set(...cameraAt(0)).addScaledVector(forward.addScaledVector(right, x).addScaledVector(up, y), PLANET.distance);
      aim();
    }
    const gone = easeFlight(moment);
    // Down to the O, level through it, and back up to the route.
    const bent = ramp(gone, 0, gateAt) * (1 - ramp(gone, gateAt, 0.34));
    const position = new Vector3(...cameraAt(gone)).addScaledVector(bend, bent);
    // The camera never turns: it looks the way the opening view does, all the way in.
    const forward = new Vector3(...VIEW_FORWARD);
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), forward).normalize();
    const up = new Vector3().crossVectors(forward, right);
    // Only the strikes jolt it: hardest at first, and between the last two a low rumble.
    let jolt = since[1] > 0 && since[2] < 0 ? 0.0016 : 0;
    since.forEach((s, i) => (jolt += SHAKE[i] * flare(s, SHAKE_DECAY[i])));
    // The rush into the rift rattles it too.
    jolt += 0.004 * ramp(moment, 0.82, 1);
    if (calm) jolt *= 0.15;
    if (jolt > 1e-5) {
      const beat = moment * SECONDS;
      const roll = jolt * 0.8 * Math.sin(beat * 53 + 1);
      forward.addScaledVector(right, jolt * (0.7 * Math.sin(beat * 71) + 0.4 * Math.sin(beat * 113 + 2)));
      forward.addScaledVector(up, jolt * (0.8 * Math.cos(beat * 63) + 0.4 * Math.sin(beat * 127))).normalize();
      right.addScaledVector(up, roll).addScaledVector(forward, -right.dot(forward)).normalize();
      up.crossVectors(forward, right);
    }
    cameraBasis.set(right.x, up.x, forward.x, right.y, up.y, forward.y, right.z, up.z, forward.z);
    uniforms.viewOrigin.value.copy(position);
    uniforms.riftLight.value =
      // The crystals' own glow, breathing with them, then what each strike lets out.
      0.55 + 0.16 * pulse(seconds) + 0.05 * Math.min(Math.max(since[0] * 10, 0), 1) + 0.1 * Math.min(Math.max(since[1] * 10, 0), 1) + 0.3 * Math.min(Math.max(since[2] * 5, 0), 1) +
      0.4 * flare(since[0], 6) + 0.7 * flare(since[1], 6) + 1.2 * flare(since[2], 4) + 1.6 * flare(since[2], 11);
    // Once it stands open the eye gets used to it, and sees what lies beyond.
    uniforms.riftLight.value *= 1 - 0.75 * ramp(since[2], 0.25, 1.1);
    // Space cracks a little round the slit, further round the tear, and widely round the opening.
    const creep = (s: number) => Math.min(Math.max(s, 0), 1);
    uniforms.crackTear.value = 0.42 * snap(since[0] / 0.12) + 0.04 * creep(since[0]) + 0.54 * snap(since[1] / 0.16) + 0.1 * creep(since[1]);
    uniforms.tearLength.value = 250 + 350 * snap(since[1] / 0.16);
    uniforms.crackPortal.value = since[2] > 0.06 ? 0.9 * snap((since[2] - 0.06) / 0.3) + 0.1 * creep(since[2]) : 0;
    uniforms.waveRadius.value.fromArray(since.map((s) => Math.max(s, 0) * WAVE_SPEED));
    uniforms.wavePush.value.fromArray(since.map((s, i) => WAVE_PUSH[i] * flare(s, 2.4)));
    // Only a hint of them as the view comes down. Their colours come out while the words are written, until the rift outshines them.
    uniforms.ghosts.value = (FIRST_GHOSTS + (1 - FIRST_GHOSTS) * ramp(written, 0, WRITTEN)) * (1 - ramp(moment, 0.86, 0.95));
    uniforms.whiteout.value = WHITE * ramp(moment, 0.955, 0.995);
    uniforms.time.value = seconds;
    uniforms.frame.value = frame++ % 64;
    uniforms.maxSteps.value = QUALITY[quality][2];

    // The view widens with speed.
    viewScale.multiplyScalar((1 + 0.38 * moment ** 5) * (1 + (calm ? 0 : 0.07) * flare(since[2], 6)));
    const wordsAhead = written >= 0 && title.ahead;
    uniforms.titleAhead.value = wordsAhead ? title.gate.clone().sub(position).dot(new Vector3(...VIEW_FORWARD)) : 0;
    uniforms.titleVeil.value = ramp(moment, 0.03, 0.2);
    // Once they are written only the light at the edge of the signature moves, and slowly: every other picture will do.
    const view = [resolution.x, resolution.y, viewShift.value.y, ...position.toArray(), viewScale.y].join();
    const settled = written > WRITTEN + 1 && view === viewBefore;
    viewBefore = view;
    if ((wordsAhead && !(settled && frame % 2)) || !warm) title.render(renderer, warm ? written : 100, resolution.x, resolution.y);
    // Until it breaks the star is a small part of the picture.
    rift.render(renderer, since, seconds, resolution.x, resolution.y, since[0] > 0 || !warm ? null : starWindow(position));
    const { x, y, z: wide, w: high } = rift.window.value;
    uniforms.riftShare.value.set(x / resolution.x, y / resolution.y, wide / resolution.x, high / resolution.y);
    uniforms.boltPoints.value = calm ? 0 : rift.boltPoints;
    // Before the first strike there is only a light in the middle, faint until something discharges across it.
    uniforms.riftSeed.value = since[0] > 0 ? flare(since[0], 9) : 0.10 + 0.16 * pulse(seconds) + (calm ? 0 : 0.85 * Math.min(rift.spark, 1.6)) + 0.9 * ramp(since[0], -1.7, 0);
    // Until the first strike the rift is only the star of crystals.
    uniforms.riftReach.value = since[0] > 0 ? 1e9 : STAR_REACH;
    if (!warm) {
      // Make both sizes and their shaders before anything moves.
      drawClouds(true, 1);
      warm = true;
    }
    // About eight frames flow together at rest. In flight fewer and fewer, or the clouds would smear; the
    // coarser picture for flight takes over once there is speed to hide the change.
    const still = 1 - Math.exp(-delta * 8);
    const moving = Math.max(ramp(moment, 0, 0.2) * 0.6, Math.min(Math.abs(viewShift.value.y - raisedBefore) * 200, 1));
    raisedBefore = viewShift.value.y;
    // From the first strike on the view jolts, and what is left of the frame before would show as a double.
    const slow = moment === 0 && moving === 0;
    drawClouds(moment > 0.2, since[0] > 0 ? 1 : Math.max(slow ? 1 - Math.exp(-delta * 16) : still, moving), slow);
    renderer.render(compositePass, camera);
  }

  return {
    draw,
    watch,
    ease(steps) {
      if (!flying) quality = Math.min(Math.max(quality, steps), QUALITY.length - 1);
    },
    setOff(now) {
      if (flying) return;
      flying = true;
      flightStart = now;
    },
    get through() {
      return moment >= 1;
    },
    raise(share) {
      viewShift.value.y = share * RAISED;
    },
    write() {
      written = calm ? WRITTEN : 0;
    },
    get written() {
      return written >= WRITTEN;
    },
    dispose() {
      title.dispose();
      field.dispose();
      for (const target of [...cloudLayers]) target.dispose();
      rift.dispose();
      for (const scene of [cloudPass, compositePass]) {
        scene.traverse((object) => {
          if (!(object instanceof Mesh)) return;
          object.geometry.dispose();
          object.material.dispose();
        });
      }
    },
  };
}
