// Fetches what is too large for git: the pose model, its WebAssembly runtime and two
// placeholder characters from the three.js examples. Skips what is already here.
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const DOWNLOADS = {
  'models/xbot.glb': 'https://threejs.org/examples/models/gltf/Xbot.glb',
  'models/michelle.glb': 'https://threejs.org/examples/models/gltf/Michelle.glb',
  'mediapipe/pose_landmarker_heavy.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
};

await mkdir(`${root}public/models`, { recursive: true });
await mkdir(`${root}public/mediapipe`, { recursive: true });
await cp(`${root}node_modules/@mediapipe/tasks-vision/wasm`, `${root}public/mediapipe/wasm`, { recursive: true });
for (const [file, url] of Object.entries(DOWNLOADS)) {
  const path = `${root}public/${file}`;
  if (await stat(path).catch(() => null)) continue;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
  console.log(`fetched ${file}`);
}
