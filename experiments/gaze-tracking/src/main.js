import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { eyeFeatures, eyes } from './features.js';
import { initCapture } from './capture.js';
import './style.css';

const byId = (id) => document.getElementById(id);
const video = byId('video');
const preview = byId('preview');
const overlay = byId('overlay');
const cameraCanvas = overlay.getContext('2d');
const signal = byId('signal');
const plot = signal.getContext('2d');
const start = byId('start');
const stop = byId('stop');
const status = byId('status');
const readingCells = [...byId('readings').querySelectorAll('td')];
const assets = new URL(`${import.meta.env.BASE_URL}mediapipe/`, document.baseURI);
let session;

function report(message, error = false) {
  if (status.textContent !== message) status.textContent = message;
  status.toggleAttribute('data-error', error);
}

function clearReadings() {
  readingCells.forEach((cell) => { cell.textContent = '—'; });
  byId('face').textContent = '顔の位置と大きさ —';
}

function setMirror() {
  preview.classList.toggle('mirrored', byId('mirror').checked);
}
byId('mirror').addEventListener('change', setMirror);
setMirror();

for (const button of document.querySelectorAll('#targets button')) {
  button.style.gridArea = button.dataset.target;
  button.addEventListener('click', () => {
    document.querySelector('#targets [aria-pressed=true]').setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    if (session) session.samples = [];
    drawSignal([], performance.now());
  });
}

function stopCamera(message = 'カメラは停止中です。', error = false) {
  const active = session;
  session = undefined;
  if (active) {
    if (active.usesVideoCallback) video.cancelVideoFrameCallback(active.callback);
    else cancelAnimationFrame(active.callback);
    active.stream?.getTracks().forEach((track) => track.stop());
    active.model?.close();
  }
  video.pause();
  video.srcObject = null;
  preview.style.removeProperty('aspect-ratio');
  cameraCanvas.clearRect(0, 0, overlay.width, overlay.height);
  drawSignal([], performance.now());
  clearReadings();
  for (const id of ['input', 'fps', 'latency', 'coverage']) byId(id).textContent = '—';
  byId('placeholder').hidden = false;
  start.disabled = false;
  stop.disabled = true;
  report(message, error);
}

function cameraError(error, phase) {
  const messages = {
    NotAllowedError: 'カメラが許可されていません。ブラウザとOSのカメラ設定を確認してください。',
    NotFoundError: '利用できるカメラが見つかりません。',
    NotReadableError: 'カメラを読み込めません。他のアプリが使用中か確認してください。',
  };
  return (phase === 'カメラ' && messages[error.name]) || `${phase}の起動に失敗しました。 ${error.message}`;
}

async function startCamera() {
  if (session) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    report('カメラを使うには localhost または HTTPS で開いてください。', true);
    return;
  }

  const active = {
    samples: [], timings: [], windowStart: 0, processed: 0,
    total: 0, faceTotal: 0, lastMediaTime: -1, lastTimestamp: -1,
    usesVideoCallback: typeof video.requestVideoFrameCallback === 'function',
  };
  session = active;
  start.disabled = true;
  stop.disabled = false;
  report('カメラの許可を待っています…');
  let phase = 'カメラ';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    if (session !== active) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    active.stream = stream;
    const [track] = stream.getVideoTracks();
    track.addEventListener('ended', () => {
      if (session === active) stopCamera('カメラとの接続が切れました。', true);
    }, { once: true });
    video.srcObject = stream;
    await video.play();
    if (session !== active) return;

    byId('placeholder').hidden = true;
    phase = 'モデル';
    report('顔ランドマークモデルを読み込んでいます…');
    const vision = await FilesetResolver.forVisionTasks(new URL('wasm/', assets).href.replace(/\/$/, ''));
    if (session !== active) return;
    const model = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: new URL('face_landmarker.task', assets).href, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
    });
    if (session !== active) {
      model.close();
      return;
    }
    active.model = model;
    active.windowStart = performance.now();
    report('顔を探しています…');
    schedule(active);
  } catch (error) {
    if (session === active) {
      console.error(error);
      stopCamera(cameraError(error, phase), true);
    }
  }
}

function schedule(active) {
  active.callback = active.usesVideoCallback
    ? video.requestVideoFrameCallback((now, metadata) => processFrame(active, now, metadata.mediaTime))
    : requestAnimationFrame((now) => processFrame(active, now, video.currentTime));
}

function processFrame(active, now, mediaTime) {
  if (session !== active) return;
  if (mediaTime !== active.lastMediaTime && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    active.lastMediaTime = mediaTime;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
      preview.style.aspectRatio = `${width} / ${height}`;
    }
    try {
      const before = performance.now();
      const timestamp = Math.max(now, active.lastTimestamp + 0.01);
      active.lastTimestamp = timestamp;
      const { faceLandmarks: [points] } = active.model.detectForVideo(video, timestamp);
      active.timings.push(performance.now() - before);
      const features = points ? eyes.map((eye) => eyeFeatures(points, eye, width, height)) : [];
      active.samples.push({ now, features });
      while (active.samples[0]?.now < now - 5000) active.samples.shift();
      active.processed++;
      active.total++;
      if (points) active.faceTotal++;
      drawOverlay(points);
      drawSignal(active.samples, now);
      if (now - active.windowStart >= 500) updateReadings(active, points, features, now);
    } catch (error) {
      console.error(error);
      stopCamera(`顔の推定を継続できません。 ${error.message}`, true);
      return;
    }
  }
  schedule(active);
}

function updateReadings(active, points, features, now) {
  const trackFPS = active.stream.getVideoTracks()[0].getSettings().frameRate;
  byId('input').textContent = `${video.videoWidth}×${video.videoHeight}${trackFPS ? ` / ${trackFPS.toFixed(1)} fps` : ''}`;
  byId('fps').textContent = `${(1000 * active.processed / (now - active.windowStart)).toFixed(1)} fps`;
  active.timings.sort((a, b) => a - b);
  byId('latency').textContent = `${active.timings[Math.floor(active.timings.length / 2)].toFixed(1)} ms`;
  byId('coverage').textContent = `${(100 * active.faceTotal / active.total).toFixed(0)}% (${active.faceTotal}/${active.total})`;
  if (points) {
    report(`顔を検出しています · ${points.length}点`);
    const nose = points[1];
    const span = Math.abs(points[454].x - points[234].x);
    byId('face').textContent = `鼻 (x, y) ${nose.x.toFixed(2)}, ${nose.y.toFixed(2)} · 顔幅 ${(span * 100).toFixed(0)}%`;
    readingCells.forEach((cell, index) => {
      const eye = features[Math.floor(index / 3)];
      const key = ['u', 'v', 'openness'][index % 3];
      cell.textContent = eye ? eye[key].toFixed(3) : '—';
    });
  } else {
    report('顔を探しています…');
    clearReadings();
  }
  active.windowStart = now;
  active.processed = 0;
  active.timings = [];
}

function drawOverlay(points) {
  const { width, height } = overlay;
  cameraCanvas.clearRect(0, 0, width, height);
  if (!points) return;

  function connect(edges, color, lineWidth) {
    cameraCanvas.strokeStyle = color;
    cameraCanvas.lineWidth = lineWidth;
    cameraCanvas.beginPath();
    for (const { start, end } of edges) {
      const a = points[start];
      const b = points[end];
      if (!a || !b) continue;
      cameraCanvas.moveTo(a.x * width, a.y * height);
      cameraCanvas.lineTo(b.x * width, b.y * height);
    }
    cameraCanvas.stroke();
  }

  if (byId('mesh').checked) connect(FaceLandmarker.FACE_LANDMARKS_TESSELATION, '#b3d9cf62', 0.8);
  if (!byId('eyes').checked) return;
  connect(FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, '#a8ebca', 2);
  connect(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, '#a8ebca', 2);
  connect(FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, '#ffc085', 2);
  connect(FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, '#ffc085', 2);
  for (const eye of eyes) {
    for (const index of [...eye.corners, ...eye.lids, eye.iris]) {
      const point = points[index];
      if (!point) continue;
      cameraCanvas.fillStyle = index === eye.iris ? '#ffc085' : '#a8ebca';
      cameraCanvas.beginPath();
      cameraCanvas.arc(point.x * width, point.y * height, index === eye.iris ? 3.5 : 2.5, 0, 2 * Math.PI);
      cameraCanvas.fill();
    }
  }
}

function drawSignal(samples, now) {
  const { width, height } = signal;
  plot.clearRect(0, 0, width, height);
  plot.strokeStyle = '#354942';
  plot.setLineDash([6, 6]);
  plot.beginPath();
  plot.moveTo(0, height / 2);
  plot.lineTo(width, height / 2);
  plot.stroke();
  plot.setLineDash([]);
  for (const [key, color] of [['u', '#a8ebca'], ['v', '#ffc085']]) {
    plot.strokeStyle = color;
    plot.lineWidth = 3;
    plot.beginPath();
    let previous;
    for (const sample of samples) {
      const [left, right] = sample.features;
      if (!left || !right) {
        previous = undefined;
        continue;
      }
      const average = (left[key] + right[key]) / 2;
      const x = width * (1 - (now - sample.now) / 5000);
      const y = height * (0.5 - average / 0.5);
      if (previous !== undefined && sample.now - previous < 250) plot.lineTo(x, y);
      else plot.moveTo(x, y);
      previous = sample.now;
    }
    plot.stroke();
  }
}

start.addEventListener('click', startCamera);
stop.addEventListener('click', () => stopCamera());
window.addEventListener('blur', () => {
  // Permission prompts can take focus before a camera stream is available.
  if (session?.stream) stopCamera('ウィンドウから離れたためカメラを停止しました。');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && session) stopCamera('タブを離れたためカメラを停止しました。');
});
window.addEventListener('pagehide', () => {
  if (session) stopCamera();
});

drawSignal([], performance.now());

initCapture(() => {
  if (session) stopCamera();
});
