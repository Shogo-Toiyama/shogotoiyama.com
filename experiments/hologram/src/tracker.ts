import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { DirectionalLight, GridHelper, HemisphereLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Avatar } from './avatar';
import { clean, detection, report, trim, type Detection } from './motion';
import type { Motion, Pose } from './retarget';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const FPS = 30;
const MAX_SECONDS = 60;

const video = $<HTMLVideoElement>('#video');
const overlay = $<HTMLCanvasElement>('#overlay');
const scrub = $<HTMLInputElement>('#scrub');
const status = (text: string) => ($('#status').textContent = text);

// ---------------------------------------------------------------- the stand-in body

const view = $('#stage');
const renderer = new WebGLRenderer({ antialias: true, alpha: true });
view.append(renderer.domElement);
const scene = new Scene();
scene.add(new HemisphereLight(0xdfe6ff, 0x553344, 2.2), new GridHelper(4, 16, 0x6a5f8a, 0x2c2740));
const sun = new DirectionalLight(0xfff0dd, 2.5);
sun.position.set(-2, 4, 4);
scene.add(sun);
const camera = new PerspectiveCamera(30, 1, 0.1, 50);
camera.position.set(0, 1.3, 5);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 0.9, 0);
orbit.update();

const avatar = await Avatar.load('/models/xbot.glb', false);
scene.add(avatar.root);
renderer.setAnimationLoop(() => {
  const { clientWidth: width, clientHeight: height } = view;
  if (renderer.domElement.clientWidth !== width || renderer.domElement.width !== Math.floor(width * renderer.getPixelRatio())) {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  renderer.render(scene, camera);
});

// ---------------------------------------------------------------- the tracker

const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
const tracker = await PoseLandmarker.createFromOptions(files, {
  baseOptions: { modelAssetPath: '/mediapipe/pose_landmarker_heavy.task', delegate: 'GPU' },
  runningMode: 'VIDEO',
  numPoses: 1,
});
/** The tracker wants a clock that never goes back, whatever video it is given. */
let clock = 0;

type Drawn = { x: number; y: number; visibility?: number }[];
function detect(step: number): { found: Detection; drawn: Drawn } {
  clock += step;
  const result = tracker.detectForVideo(video, clock);
  const image = result.landmarks[0];
  return { found: detection(result.worldLandmarks[0], image, video.videoWidth / video.videoHeight), drawn: image ?? [] };
}

function draw(points: Drawn) {
  overlay.width = video.videoWidth;
  overlay.height = video.videoHeight;
  const pen = overlay.getContext('2d')!;
  const { width, height } = overlay;
  const thick = Math.max(width, height) / 320;
  pen.lineWidth = thick;
  pen.lineCap = 'round';
  for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
    const [a, b] = [points[start], points[end]];
    if (!a || !b) continue;
    const clear = Math.min(a.visibility ?? 1, b.visibility ?? 1);
    pen.strokeStyle = clear > 0.6 ? '#8fd0ff' : '#ff6a4a';
    pen.beginPath();
    pen.moveTo(a.x * width, a.y * height);
    pen.lineTo(b.x * width, b.y * height);
    pen.stroke();
  }
  pen.fillStyle = '#ffffff';
  for (const p of points) {
    pen.beginPath();
    pen.arc(p.x * width, p.y * height, thick * 1.1, 0, Math.PI * 2);
    pen.fill();
  }
}

// ---------------------------------------------------------------- a recorded video

let detections: Detection[] = [];
let drawings: Drawn[] = [];
let motion: { fps: number; frames: number[][]; sway: number[] } | null = null;
let poses: Pose[] = [];
let from = 0;
let to = 0;
/** Raised to stop whatever is running, when something else is started. */
let job = 0;

const seek = (time: number) =>
  new Promise<void>((resolve) => {
    if (Math.abs(video.currentTime - time) < 1e-4 && video.readyState >= 2) return resolve();
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = time;
  });

function controls(enabled: boolean) {
  for (const id of ['#scrub', '#play', '#from', '#to', '#save']) $<HTMLButtonElement>(id).disabled = !enabled;
}

function stop() {
  job++;
  if (video.srcObject) (video.srcObject as MediaStream).getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  for (const id of ['#source', '#stage']) $(id).classList.remove('mirror');
  $('#camera').textContent = 'カメラで試す';
  controls(false);
}

let url = '';
async function analyse(file: File) {
  stop();
  const mine = job;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(file);
  $('#hint').hidden = true;
  $('#report').textContent = '';
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('この動画は開けません。MP4かMOVで試してください'));
    });
  } catch (error) {
    if (mine === job) status((error as Error).message);
    return;
  }
  const count = Math.floor(Math.min(video.duration, MAX_SECONDS) * FPS);
  detections = [];
  drawings = [];
  for (let i = 0; i < count; i++) {
    await seek(Math.min((i + 0.5) / FPS, video.duration - 0.001));
    if (mine !== job) return;
    // The first look at a new video is the least sure: let it settle on the first frame.
    if (i === 0) for (let k = 0; k < 4; k++) detect(1000 / FPS);
    const { found, drawn } = detect(1000 / FPS);
    detections.push(found);
    drawings.push(drawn);
    if (i % 5 === 0) {
      draw(drawn);
      if (found.points) avatar.retargeter!.apply(avatar.retargeter!.solve(found.points));
      status(`解析中 ${Math.round((i / count) * 100)}%`);
    }
  }
  if (!detections.some((d) => d.points)) {
    status('人が見つかりませんでした。全身が明るく映った動画で試してください');
    return;
  }
  from = 0;
  to = count - 1;
  scrub.max = String(to);
  refine();
  controls(true);
  goTo(0);
  $('#report').textContent = report(detections);
  status(`解析できました（${(count / FPS).toFixed(1)}秒${video.duration > MAX_SECONDS ? `、最初の${MAX_SECONDS}秒だけ` : ''}）`);
}

function refine() {
  if (!detections.length) return;
  motion = { fps: FPS, ...clean(detections, Number($<HTMLInputElement>('#smoothing').value)) };
  poses = motion.frames.map((frame, i) => avatar.retargeter!.solve(frame, motion!.sway[i]));
}

function goTo(frame: number, moveVideo = true) {
  scrub.value = String(frame);
  if (moveVideo) video.currentTime = (frame + 0.5) / FPS;
  draw(drawings[frame]);
  if (poses[frame]) avatar.retargeter!.apply(poses[frame]);
  $('#range').textContent = `${(frame / FPS).toFixed(2)}秒 ［使う範囲 ${(from / FPS).toFixed(2)}〜${(to / FPS).toFixed(2)}］`;
}

function play() {
  const mine = ++job;
  $('#play').textContent = '止める';
  let frame = Number(scrub.value);
  if (frame >= to || frame < from) frame = from;
  video.currentTime = (frame + 0.5) / FPS;
  void video.play();
  const tick = () => {
    if (mine !== job) return;
    frame = Math.floor(video.currentTime * FPS);
    if (frame >= to || video.ended) {
      video.currentTime = from / FPS;
      void video.play();
      frame = from;
    }
    goTo(Math.min(Math.max(frame, from), to), false);
    requestAnimationFrame(tick);
  };
  tick();
}
function pause() {
  job++;
  video.pause();
  $('#play').textContent = '再生';
}

$('#play').addEventListener('click', () => (video.paused ? play() : pause()));
scrub.addEventListener('input', () => {
  pause();
  goTo(Number(scrub.value));
});
$('#from').addEventListener('click', () => {
  from = Math.min(Number(scrub.value), to - 1);
  goTo(Number(scrub.value), false);
});
$('#to').addEventListener('click', () => {
  to = Math.max(Number(scrub.value), from + 1);
  goTo(Number(scrub.value), false);
});
$('#smoothing').addEventListener('input', () => {
  refine();
  if (poses.length) goTo(Number(scrub.value), false);
});

$('#save').addEventListener('click', async () => {
  const name = $<HTMLInputElement>('#name').value.trim().normalize('NFC');
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) {
    status('名前を入れてください（文字、数字、_ と - が使えます）');
    $('#name').focus();
    return;
  }
  const names: string[] = await fetch('/__motions/').then((response) => response.json());
  if (names.includes(name) && !confirm(`「${name}」はもうあります。上書きしますか？`)) return;
  const saved: Motion = { name, loop: $<HTMLInputElement>('#loop').checked, ...trim(motion!, from, to) };
  const response = await fetch(`/__motions/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(saved) });
  status(response.ok ? `「${name}」を保存しました。ホログラムのページで使えます` : `保存できませんでした: ${await response.text()}`);
});

// ---------------------------------------------------------------- live camera

$('#camera').addEventListener('click', async () => {
  if (video.srcObject) {
    stop();
    status('カメラを止めました');
    return;
  }
  stop();
  const mine = job;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
    if (mine !== job) return stream.getTracks().forEach((track) => track.stop());
    video.srcObject = stream;
  } catch {
    status('カメラを使えませんでした。ブラウザの許可を確かめてください');
    return;
  }
  await video.play();
  $('#hint').hidden = true;
  for (const id of ['#source', '#stage']) $(id).classList.add('mirror');
  $('#camera').textContent = 'カメラを止める';
  status('カメラの動きをそのまま移しています（保存は動画から）');
  let steady: number[] | null = null;
  let last = performance.now();
  const tick = (now: number) => {
    if (mine !== job) return;
    const { found, drawn } = detect(Math.max(now - last, 1));
    draw(drawn);
    if (found.points) {
      // Slow movement is smoothed more than fast, so it neither trembles nor lags.
      const before = steady ?? found.points;
      const share = Math.min((now - last) / 1000, 0.1);
      steady = found.points.map((x, i) => {
        const speed = Math.abs(x - before[i]) / Math.max(share, 0.008);
        return before[i] + (x - before[i]) * (1 - Math.exp(-2 * Math.PI * (1.2 + 4 * speed) * share));
      });
      avatar.retargeter!.apply(avatar.retargeter!.solve(steady));
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

$<HTMLInputElement>('#file').addEventListener('change', (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) void analyse(file);
});
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files[0];
  if (file) void analyse(file);
});
status('準備できました');

if (import.meta.env.DEV) Object.assign(window, { tracking: { get motion() { return motion; }, get detections() { return detections; } } });
