import {
  Data3DTexture,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  RedFormat,
  RepeatWrapping,
  Scene,
  Vector2,
  WebGLRenderer,
  GLSL3,
} from 'three';
import fragmentShader from './sunset.glsl?raw';
import './style.css';

const container = document.querySelector<HTMLElement>('#scene')!;
const options = new URLSearchParams(location.search);
const lowQuality = options.get('quality') === 'low';
const benchmark = options.has('benchmark');

try {
  start();
} catch (error) {
  const message = document.createElement('p');
  message.textContent = 'This cloud study requires WebGL 2.';
  container.replaceChildren(message);
  console.error(error);
}

function start() {
  const renderer = new WebGLRenderer({ antialias: false, alpha: false });
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;

  const uniforms = {
    resolution: { value: new Vector2() },
    noiseVolume: { value: createNoiseVolume() },
    billowVolume: { value: createBillowVolume() },
    sampleCount: { value: lowQuality ? 110 : 180 },
  };
  const material = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: `
      in vec3 position;
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
  const screen = new Mesh(new PlaneGeometry(2, 2), material);
  screen.frustumCulled = false;
  scene.add(screen);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.append(renderer.domElement);

  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    const pixelBudget = lowQuality ? 320_000 : 850_000;
    const scale = Math.min(devicePixelRatio, Math.sqrt(pixelBudget / (width * height)));
    renderer.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), false);
    renderer.getDrawingBufferSize(uniforms.resolution.value);
    renderer.render(scene, camera);
  }

  resize();
  new ResizeObserver(resize).observe(container);

  if (benchmark) {
    const intervals: number[] = [];
    let startTime: number | undefined;
    let previousTime = 0;

    function measure(time: number) {
      // Exclude startup and shader compilation from the steady-state sample.
      startTime ??= time;
      const elapsed = time - startTime;
      if (elapsed > 1_000 && previousTime > startTime) intervals.push(time - previousTime);
      previousTime = time;
      renderer.render(scene, camera);

      if (intervals.length < 120 && (elapsed < 6_000 || intervals.length === 0)) {
        requestAnimationFrame(measure);
      } else {
        const sorted = intervals.sort((a, b) => a - b);
        console.table({
          quality: lowQuality ? 'low' : 'standard',
          renderWidth: uniforms.resolution.value.x,
          renderHeight: uniforms.resolution.value.y,
          samples: sorted.length,
          medianFrameMs: sorted[Math.ceil(sorted.length * 0.5) - 1].toFixed(2),
          p95FrameMs: sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2),
        });
      }
    }

    requestAnimationFrame(measure);
  }
}

// Tileable inverted cellular (Worley) noise: 1 at feature points, falling to 0 between
// them. Eroding cloud surfaces with it leaves many small rounded billows.
function createBillowVolume() {
  const size = 64;
  const cells = 8;
  const cellSize = size / cells;
  const points = new Float32Array(cells ** 3 * 3);
  let seed = 0x2f6b9a13;
  for (let i = 0; i < points.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    points[i] = (seed >>> 8) / 16_777_216;
  }

  const bytes = new Uint8Array(size ** 3);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) / cellSize;
        const py = (y + 0.5) / cellSize;
        const pz = (z + 0.5) / cellSize;
        const cx = Math.floor(px);
        const cy = Math.floor(py);
        const cz = Math.floor(pz);
        let nearest = Infinity;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const ix = (cx + dx + cells) % cells;
              const iy = (cy + dy + cells) % cells;
              const iz = (cz + dz + cells) % cells;
              const index = ((iz * cells + iy) * cells + ix) * 3;
              const ox = cx + dx + points[index] - px;
              const oy = cy + dy + points[index + 1] - py;
              const oz = cz + dz + points[index + 2] - pz;
              nearest = Math.min(nearest, ox * ox + oy * oy + oz * oz);
            }
          }
        }
        // Dome profile, so each billow is a rounded lump rather than a cone.
        const value = Math.sqrt(Math.max(0, 1 - nearest / 0.5));
        bytes[(z * size + y) * size + x] = Math.round(value * 255);
      }
    }
  }

  const texture = new Data3DTexture(bytes, size, size, size);
  texture.format = RedFormat;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

function createNoiseVolume() {
  const size = 32;
  const bytes = new Uint8Array(size ** 3);
  let seed = 0x721c3ba5;
  for (let i = 0; i < bytes.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    bytes[i] = seed >>> 24;
  }

  const texture = new Data3DTexture(bytes, size, size, size);
  texture.format = RedFormat;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
