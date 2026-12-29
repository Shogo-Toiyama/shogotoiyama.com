import { copyFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const assets = fileURLToPath(new URL('../public/mediapipe/', import.meta.url));
const wasm = fileURLToPath(new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url));
const model = join(assets, 'hand_landmarker.task');
const modelURL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

await mkdir(assets, { recursive: true });
const wasmOutput = join(assets, 'wasm');
await mkdir(wasmOutput, { recursive: true });
const visionFiles = (await readdir(wasm)).filter((name) => name.startsWith('vision_'));
if (!visionFiles.length) throw new Error('The MediaPipe vision WASM files are missing.');
await Promise.all(visionFiles.map(async (name) => {
  const destination = join(wasmOutput, name);
  const temporary = `${destination}.${process.pid}.tmp`;
  await copyFile(join(wasm, name), temporary);
  await rename(temporary, destination);
}));

function isModel(bytes) {
  // MediaPipe task bundles are ZIP archives and may start with alignment bytes.
  return bytes.length > 1_000_000 && bytes.subarray(0, 16).includes(Buffer.from('PK\x03\x04', 'binary'));
}

const existing = await readFile(model).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});

if (!existing || !isModel(existing)) {
  console.log('Downloading the official Hand Landmarker model…');
  const response = await fetch(modelURL, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!isModel(bytes)) throw new Error('The downloaded file is not a Hand Landmarker task bundle.');
  const temporary = `${model}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, model);
}
