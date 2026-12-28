import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, writeFile, appendFile, rename, rm, stat, mkdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { resolve, join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [input, mode = 'VIDEO', stepArgument = '1', partArgument = '1/1'] = process.argv.slice(2);
const sampleStep = Number(stepArgument);
// Several processes can each take one part of a long recording.
const [part, parts] = partArgument.split('/').map(Number);
if (!input || !['IMAGE', 'VIDEO'].includes(mode) || !Number.isSafeInteger(sampleStep) || sampleStep < 1
    || ![part, parts].every(Number.isSafeInteger) || part < 1 || part > parts) {
  throw new Error('Usage: node analysis/extract.mjs records/recording.webm [IMAGE|VIDEO] [frame-step] [part/parts]');
}
const video = resolve(input);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=width,height:frame=best_effort_timestamp_time', '-of', 'json', video],
{ maxBuffer: 12_000_000 }));
const { width, height } = probe.streams[0];
const allTimestamps = probe.frames.map(frame => Number(frame.best_effort_timestamp_time));
const firstFrame = Math.floor(allTimestamps.length * (part - 1) / parts);
const endFrame = Math.floor(allTimestamps.length * part / parts);
const timestamps = allTimestamps.slice(firstFrame, endFrame);
if (!timestamps.length || timestamps.some((time, i) => !Number.isFinite(time) || i && time < timestamps[i - 1])) {
  throw new Error('Expected nondecreasing timestamps in the source recording.');
}
if (width % 2 || height % 2) throw new Error('I420 extraction expects even frame dimensions.');
const resultDir = join(root, 'analysis/results');
await mkdir(resultDir, { recursive: true });
const suffix = (sampleStep === 1 ? '' : '-step' + sampleStep) + (parts === 1 ? '' : `-part${part}of${parts}`);
const output = join(resultDir, basename(video, '.webm') + '-' + mode.toLowerCase() + suffix + '.jsonl');
const pendingOutput = output + '.' + process.pid + '.partial';
const staticFiles = {
  '/': ['analysis/extract.html', 'text/html'],
  '/vision.mjs': ['node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', 'text/javascript'],
  '/features.js': ['src/features.js', 'text/javascript'],
  '/mediapipe/face_landmarker.task': ['public/mediapipe/face_landmarker.task', 'application/octet-stream'],
};
for (const name of ['vision_wasm_internal', 'vision_wasm_module_internal']) {
  staticFiles['/mediapipe/wasm/' + name + '.js'] = ['public/mediapipe/wasm/' + name + '.js', 'text/javascript'];
  staticFiles['/mediapipe/wasm/' + name + '.wasm'] = ['public/mediapipe/wasm/' + name + '.wasm', 'application/wasm'];
}

let decoder;
const server = createServer(async (request, response) => {
  if (request.url === '/frames.yuv') {
    if (decoder) {
      response.writeHead(409).end();
      return;
    }
    // The raw byte stream carries no timestamps. Align frames using the ffprobe list.
    decoder = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-i', video, '-map', '0:v:0',
      '-vf', `select='between(n,${firstFrame},${endFrame - 1})',setpts=N`, '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    decoder.stdout.pipe(response, { end: false });
    decoder.on('close', code => code === 0 ? response.end() : response.destroy(new Error('ffmpeg failed')));
    response.on('close', () => decoder.kill());
    return;
  }
  if (!Object.hasOwn(staticFiles, request.url)) {
    response.writeHead(404).end();
    return;
  }
  const [path, contentType] = staticFiles[request.url];
  const file = join(root, path);
  const info = await stat(file).catch(() => null);
  if (!info) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': info.size });
  createReadStream(file).pipe(response);
});
await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
const url = 'http://127.0.0.1:' + server.address().port + '/';
const profile = await mkdtemp(join(tmpdir(), 'gaze-analysis-chrome-'));
const browser = spawn(process.env.GAZE_CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless', '--no-first-run', '--disable-background-networking', '--disable-gpu',
  '--enable-unsafe-swiftshader', '--remote-debugging-port=0', '--user-data-dir=' + profile, url,
], { stdio: 'ignore' });
let socket;
try {
  let target;
  for (let attempt = 0; attempt < 150 && !target; attempt++) {
    await sleep(100);
    const active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    if (!active) continue;
    const targets = await fetch('http://127.0.0.1:' + active.split('\n')[0] + '/json/list')
      .then(r => r.json()).catch(() => []);
    target = targets.find(t => t.url === url);
  }
  if (!target) throw new Error('Headless Chrome did not load the local analysis page.');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', fail, { once: true });
  });
  const requests = new Map();
  let id = 0;
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    requests.get(message.id)?.(message);
    requests.delete(message.id);
  });
  async function evaluate(expression) {
    const requestId = ++id;
    const message = await new Promise(done => {
      requests.set(requestId, done);
      socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    const { result, exceptionDetails } = message.result ?? {};
    if (!result || exceptionDetails) throw new Error(exceptionDetails?.exception?.description || JSON.stringify(message));
    return result.value;
  }
  let loaded = false;
  for (let attempt = 0; attempt < 100 && !loaded; attempt++) {
    loaded = await evaluate('typeof startExtraction === "function"');
    if (!loaded) await sleep(100);
  }
  if (!loaded) throw new Error('Could not load the MediaPipe modules and assets.');
  await evaluate(`startExtraction(${JSON.stringify({ width, height, mode, timestamps, sampleStep })})`);
  await writeFile(pendingOutput, JSON.stringify({ width, height, mode, source: basename(video), sourceFrames: timestamps.length,
    frames: Math.ceil(timestamps.length / sampleStep), sampleStep }) + '\n');
  for (let index = 0; index < timestamps.length; index += 240) {
    const batch = await evaluate('nextBatch(240)');
    if (batch.consumed !== Math.min(240, timestamps.length - index)) throw new Error('Unexpected batch length');
    if (batch.rows.length) await appendFile(pendingOutput, batch.rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    if (index % 960 === 0 || index + batch.consumed === timestamps.length) {
      console.log(basename(video), mode, index + batch.consumed, '/', timestamps.length);
    }
  }
  await rename(pendingOutput, output);
} finally {
  socket?.close();
  decoder?.kill();
  server.close();
  if (browser.exitCode === null) {
    const exited = new Promise(done => browser.once('close', done));
    browser.kill();
    await exited;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
