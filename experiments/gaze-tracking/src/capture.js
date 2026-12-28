import { baselineProtocol, createDriftProtocol, createMovingProtocol, createRandomProtocol, protocol } from './capture-protocol.js';

const modes = {
  moving: {
    help: '点は1.8秒ごとに自動で移ります。指示どおりに頭をゆっくり動かし続けながら、目は点の中心を見ます。両目がカメラに映る範囲で動かしてください。36点ごとに休憩があります。',
    title: '動きながらの収録が完了しました',
    protocolId: 'moving-head-random-points-v1',
    createProtocol: createMovingProtocol,
  },
  random: {
    help: '点は1.8秒ごとに自動で移ります。頭は固定せず、楽に座って点の中心を見ます。48点ごとに休憩があります。',
    title: 'ランダム点の収録が完了しました',
    protocolId: 'random-points-four-blocks-v1',
    createProtocol: createRandomProtocol,
  },
  drift: {
    help: '出てくる点をクリックし、消えるまで見続けます。途中で目を休めたり、頭を元の位置に戻したりします。音が鳴るので音量を上げてください。',
    title: 'ずれの実験が完了しました',
    protocolId: 'click-drift-two-halves-v1',
    createProtocol: createDriftProtocol,
  },
  motion: {
    help: '光る点を見続けながら、指示に沿って顔を動かします。',
    title: '9点の収録が完了しました',
    protocolId: 'nine-point-head-movement-v1',
    createProtocol: () => protocol,
  },
  baseline: {
    help: '頭を正面のまま固定します。各点を2〜3秒見て、スペースキーで次へ進みます。',
    title: '正面固定の2巡が完了しました',
    protocolId: 'nine-point-fixed-head-two-rounds-v1',
    createProtocol: () => baselineProtocol,
  },
};

// After a click the point stays this long, so that the eyes are still on it.
const clickHoldMs = 500;
const clickRadius = 30;

export function initCapture(stopDiagnostics) {
  const byId = (id) => document.getElementById(id);
  const root = byId('capture');
  const diagnostics = byId('diagnostics');
  const setup = byId('capture-setup');
  const stage = byId('capture-stage');
  const result = byId('capture-result');
  const preview = byId('capture-preview');
  const playback = byId('capture-playback');
  const review = byId('capture-review');
  const reviewStage = byId('review-stage');
  const reviewDot = byId('review-dot');
  const reviewCommand = byId('review-command');
  const files = byId('review-files');
  const marker = byId('capture-dot');
  const instruction = byId('capture-instruction');
  const command = byId('capture-command');
  const detail = byId('capture-detail');
  const progress = byId('capture-progress');
  const setupStatus = byId('capture-setup-status');
  const prepare = byId('prepare-capture');
  const mode = byId('capture-mode');
  const modeHelp = byId('capture-mode-help');
  const progressLabel = (step) => [
    step.round && `${step.round} / ${step.roundCount}巡`,
    step.targetNumber && `${step.targetNumber} / ${step.targetCount}点`,
  ].filter(Boolean).join(' · ');
  const showModeHelp = () => { modeHelp.textContent = modes[mode.value].help; };
  mode.addEventListener('change', showModeHelp);
  showModeHelp();
  const start = byId('start-capture');
  const align = byId('capture-align');
  const alignVideo = byId('align-video');
  const alignSnapshot = byId('align-snapshot');
  const finish = byId('finish-capture');
  const opener = byId('open-capture');
  const lastButton = byId('show-last-capture');
  const retake = byId('retake-capture');
  const videoLink = byId('download-video');
  const logLink = byId('download-log');
  let stream;
  let pendingCamera;
  let active;
  let enteringFullscreen = false;
  let lastResult;
  let displayedResult;
  let importedResult;

  function show(panel) {
    setup.hidden = panel !== setup;
    stage.hidden = panel !== stage;
    result.hidden = panel !== result;
    root.scrollTop = 0;
  }

  function open(panel) {
    root.hidden = false;
    diagnostics.inert = true;
    show(panel);
  }

  async function close() {
    if (active) return;
    releaseCamera();
    playback.pause();
    playback.removeAttribute('src');
    playback.load();
    if (importedResult) {
      URL.revokeObjectURL(importedResult.videoURL);
      URL.revokeObjectURL(importedResult.logURL);
      importedResult = undefined;
    }
    displayedResult = undefined;
    if (document.fullscreenElement === root) await document.exitFullscreen().catch(console.error);
    root.hidden = true;
    diagnostics.inert = false;
    opener.focus();
  }

  function releaseCamera() {
    pendingCamera = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    preview.srcObject = null;
    preview.hidden = true;
    alignVideo.srcObject = null;
    prepare.disabled = false;
    start.disabled = true;
  }

  opener.addEventListener('click', () => {
    stopDiagnostics();
    open(setup);
    setupStatus.textContent = 'カメラを起動して、座る位置と画角を確認してください。';
    prepare.focus();
  });

  prepare.addEventListener('click', async () => {
    if (pendingCamera || stream) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setupStatus.textContent = 'このブラウザではカメラ録画を利用できません。';
      return;
    }
    const request = {};
    pendingCamera = request;
    prepare.disabled = true;
    setupStatus.textContent = 'カメラの許可を待っています…';
    try {
      const granted = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      });
      if (pendingCamera !== request || root.hidden) {
        granted.getTracks().forEach((track) => track.stop());
        if (pendingCamera === request) releaseCamera();
        return;
      }
      stream = granted;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (stream === granted) interrupt('カメラとの接続が切れました。', 'camera_ended');
      }, { once: true });
      preview.srcObject = stream;
      await preview.play();
      if (pendingCamera !== request) return;
      pendingCamera = undefined;
      preview.hidden = false;
      setupStatus.textContent = '座る位置と画角が決まったら録画を開始してください。';
      start.disabled = false;
      start.focus();
    } catch (error) {
      if (pendingCamera !== request) return;
      releaseCamera();
      setupStatus.textContent = `カメラを開始できません。 ${error.message}`;
    }
  });

  function renderStep(step, remainingMs) {
    const { target, phase } = step;
    marker.hidden = !target;
    stage.classList.toggle('fixating', phase === 'fixation');
    stage.classList.toggle('clicking', phase === 'click');
    align.hidden = phase !== 'align';
    if (target) {
      marker.style.left = `${target.x * 100}%`;
      marker.style.top = `${target.y * 100}%`;
    }
    if (phase === 'fixation' || phase === 'click') {
      marker.animate([{ boxShadow: '0 0 0 26px #7ce2aa58' }, { boxShadow: '0 0 0 4px #7ce2aa58' }],
        { duration: 450, easing: 'ease-out' });
    }
    const x = target ? Math.min(0.72, Math.max(0.28, target.x)) : 0.5;
    const y = target ? (target.y > 0.75 ? 0.66 : target.y < 0.25 ? 0.34 : 0.72) : phase === 'align' ? 0.8 : 0.5;
    instruction.style.left = `${x * 100}%`;
    instruction.style.top = `${y * 100}%`;
    progress.textContent = target ? `録画中 · ${progressLabel(step)} · Spaceで次へ`
      : ['録画中', progressLabel(step)].filter(Boolean).join(' · ');
    command.textContent = phase === 'countdown' ? `準備 ${Math.ceil(remainingMs / 1000)}` : step.command;
    detail.textContent = {
      countdown: '点が出たら、そこを見続ける',
      translate: '点を見たまま、顔の向きを保つ',
      rotate: '点を見たまま、顔の位置を保つ',
      reset: '点を見たまま、頭を元の位置へ',
      rest: `${step.detail} · 準備ができたらスペースキー`,
      align: `${step.detail} · 重なったらスペースキー`,
      'eyes-closed': step.detail,
      ready: step.detail,
    }[phase] ?? (step.round ? 'この点を2〜3秒見る' : 'この点を見続ける');
  }

  function stageGeometry() {
    return { width: stage.clientWidth, height: stage.clientHeight, devicePixelRatio: window.devicePixelRatio };
  }

  function advance(run) {
    const now = performance.now();
    const previous = run.events.at(-1);
    if (previous) previous.endMs = Math.round(now - run.origin);
    if (previous?.phase === 'eyes-closed') beep(run);
    const step = run.protocol[run.events.length];
    if (!step) {
      stopRecording('complete');
      return;
    }
    if (run.events.length === 1) run.viewport = stageGeometry();
    run.events.push({ ...step, startMs: Math.round(now - run.origin), endMs: null });
    if (step.snapshot) takeSnapshot();
    renderStep(step, step.durationMs);
    if (step.durationMs) {
      run.stepEndsAt = now + step.durationMs;
      updateTimedStep(run);
    }
  }

  // Keeps the starting head position, to line up with it later.
  function takeSnapshot() {
    alignSnapshot.width = alignVideo.videoWidth;
    alignSnapshot.height = alignVideo.videoHeight;
    alignSnapshot.getContext('2d').drawImage(alignVideo, 0, 0);
  }

  function beep({ audio }) {
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = 660;
    volume.gain.setValueAtTime(0.25, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.9);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.9);
  }

  stage.addEventListener('pointerdown', ({ clientX, clientY }) => {
    const run = active;
    const step = run?.events.at(-1);
    if (!run || run.endReason || step?.phase !== 'click' || step.clickMs) return;
    const { left, top, width, height } = marker.getBoundingClientRect();
    const x = clientX - left - width / 2;
    const y = clientY - top - height / 2;
    if (Math.hypot(x, y) > clickRadius) return;
    step.clickMs = Math.round(performance.now() - run.origin);
    step.clickOffset = { x: Math.round(x), y: Math.round(y) };
    marker.animate([{ scale: 1 }, { scale: 0.35 }], { duration: clickHoldMs, fill: 'forwards' });
    setTimeout(() => {
      if (active !== run || run.endReason) return;
      marker.getAnimations().forEach((animation) => animation.cancel());
      advance(run);
    }, clickHoldMs);
  });

  function updateTimedStep(run) {
    if (active !== run || run.endReason) return;
    const remaining = run.stepEndsAt - performance.now();
    if (remaining <= 0) {
      advance(run);
      return;
    }
    if (run.events.at(-1).phase === 'countdown') {
      const text = `準備 ${Math.ceil(remaining / 1000)}`;
      if (command.textContent !== text) command.textContent = text;
    }
    run.raf = requestAnimationFrame(() => updateTimedStep(run));
  }

  function stopRecording(reason) {
    const run = active;
    if (!run || run.endReason) return;
    run.endReason = reason;
    run.endMs = Math.round(performance.now() - run.origin);
    const previous = run.events.at(-1);
    if (previous?.endMs === null) previous.endMs = run.endMs;
    cancelAnimationFrame(run.raf);
    finish.disabled = true;
    marker.hidden = true;
    stage.classList.remove('fixating', 'clicking');
    align.hidden = true;
    marker.getAnimations().forEach((animation) => animation.cancel());
    run.audio.close();
    progress.textContent = '録画を終了しています';
    command.textContent = '保存の準備中';
    detail.textContent = '';
    if (run.recorder.state !== 'inactive') run.recorder.stop();
    releaseCamera();
  }

  function interrupt(message, reason) {
    if (active) {
      stopRecording(reason);
    } else if (!setup.hidden && !root.hidden) {
      releaseCamera();
      setupStatus.textContent = message;
    }
  }

  function showRecording(recording) {
    open(result);
    displayedResult = recording;
    retake.hidden = document.fullscreenElement !== root;
    byId('capture-result-title').textContent = recording.title ??
      '収録を終了しました';
    byId('capture-result-info').textContent = recording.description;
    review.hidden = !recording.videoURL;
    videoLink.hidden = !recording.videoURL;
    logLink.hidden = !recording.logURL;
    if (recording.videoURL) {
      playback.src = recording.videoURL;
      videoLink.href = recording.videoURL;
      videoLink.download = recording.videoName;
      const { width, height } = recording.log.viewport;
      reviewStage.style.aspectRatio = `${width} / ${height}`;
      updateReview();
    } else {
      playback.removeAttribute('src');
      playback.load();
    }
    if (recording.logURL) {
      logLink.href = recording.logURL;
      logLink.download = recording.logName;
    }
    byId('exit-capture-result').focus();
  }

  function finalize(run) {
    if (active !== run) return;
    if (!run.endReason) stopRecording('recorder_ended');
    active = undefined;
    const mimeType = run.chunks[0]?.type || run.recorder.mimeType;
    const video = new Blob(run.chunks, { type: mimeType });
    if (!video.size) {
      showRecording({ description: '保存できる動画がありませんでした。もう一度録画してください。' });
      return;
    }

    const complete = run.endReason === 'complete';
    const baseName = `gaze-${run.createdAt.replace(/[:.]/g, '-')}`;
    const extension = mimeType.startsWith('video/mp4') ? 'mp4'
      : mimeType.startsWith('video/webm') ? 'webm' : 'video';
    const videoName = `${baseName}.${extension}`;
    const logName = `${baseName}.json`;
    const log = {
      schemaVersion: 1,
      protocol: run.protocolId,
      createdAt: run.createdAt,
      video: { fileName: videoName, mimeType, bytes: video.size, audio: false },
      camera: run.camera,
      cameraNote: run.cameraNote,
      viewport: run.viewport,
      timebase: 'Milliseconds since MediaRecorder.start() call, approximate video timeline',
      recorderStartEventMs: run.startEventMs ?? null,
      durationMs: run.endMs,
      complete,
      endReason: run.endReason,
      events: run.events,
    };

    if (lastResult) {
      URL.revokeObjectURL(lastResult.videoURL);
      URL.revokeObjectURL(lastResult.logURL);
    }
    lastResult = {
      complete,
      title: complete ? run.title : undefined,
      log,
      description: complete
        ? '動画と注視ログをペアで保存してください。'
        : '途中までの動画と注視ログを保存できます。ログには終了理由が入っています。',
      videoName,
      logName,
      videoURL: URL.createObjectURL(video),
      logURL: URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' })),
    };
    showRecording(lastResult);
    lastButton.hidden = false;
  }

  function updateReview() {
    const log = displayedResult?.log;
    if (!log) return;
    const time = playback.currentTime * 1000;
    const step = log.events.find(({ startMs, endMs }) => time >= startMs && time < endMs);
    reviewCommand.textContent = step
      ? [progressLabel(step), step.command].filter(Boolean).join(' · ')
      : '—';
    reviewDot.hidden = !step?.target;
    if (step?.target) {
      const percent = (value) => `${Math.max(0, Math.min(1, Number(value) || 0)) * 100}%`;
      reviewDot.style.left = percent(step.target.x);
      reviewDot.style.top = percent(step.target.y);
    }
  }

  function readRecording(videoFile, logFile, log) {
    const { width, height } = log.viewport ?? {};
    if (log.schemaVersion !== 1 || !Array.isArray(log.events) ||
        !log.events.every((step) => step && Number.isFinite(step.startMs) && Number.isFinite(step.endMs)) ||
        !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      throw new Error('この収録モードで保存した注視ログを選んでください。');
    }
    return {
      title: '収録を見返す',
      description: videoFile.name,
      log,
      videoName: videoFile.name,
      logName: logFile.name,
      videoURL: URL.createObjectURL(videoFile),
      logURL: URL.createObjectURL(logFile),
    };
  }

  for (const event of ['loadedmetadata', 'timeupdate', 'seeked']) playback.addEventListener(event, updateReview);
  byId('open-review').addEventListener('click', () => files.click());
  files.addEventListener('change', async () => {
    const selected = [...files.files];
    files.value = '';
    if (!selected.length) return;
    const logFile = selected.find((file) => /\.json$/i.test(file.name));
    const videoFile = selected.find((file) => /\.(webm|mp4)$/i.test(file.name) || file.type.startsWith('video/'));
    try {
      if (selected.length !== 2 || !logFile || !videoFile) {
        throw new Error('同じ収録の動画とJSONを2つ一緒に選んでください。');
      }
      const log = JSON.parse(await logFile.text());
      if (!root.hidden) return;
      stopDiagnostics();
      importedResult = readRecording(videoFile, logFile, log);
      showRecording(importedResult);
    } catch (error) {
      if (root.hidden) showRecording({ title: '収録を開けませんでした', description: error.message });
    }
  });

  start.addEventListener('click', async () => {
    if (!stream || active || enteringFullscreen) return;
    const source = stream;
    const { title, protocolId, createProtocol } = modes[mode.value];
    const selectedProtocol = createProtocol();
    enteringFullscreen = true;
    start.disabled = true;
    try {
      if (document.fullscreenElement !== root) await root.requestFullscreen();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    } catch (error) {
      console.warn('Could not enter fullscreen for recording:', error);
      setupStatus.textContent = '全画面に切り替えられませんでした。ブラウザの全画面設定を確認し、もう一度お試しください。';
      enteringFullscreen = false;
      start.disabled = !stream;
      return;
    }
    enteringFullscreen = false;
    if (stream !== source || root.hidden || document.fullscreenElement !== root) return;

    try {
      const formats = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
      const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
      const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), videoBitsPerSecond: 8_000_000 });
      const { width, height, frameRate, facingMode, resizeMode } = stream.getVideoTracks()[0].getSettings();
      show(stage);
      finish.disabled = false;
      finish.focus();
      renderStep(selectedProtocol[0], selectedProtocol[0].durationMs);
      const run = {
        recorder, events: [], chunks: [],
        protocol: selectedProtocol,
        protocolId,
        title,
        createdAt: new Date().toISOString(),
        camera: { width, height, frameRate, facingMode, resizeMode },
        cameraNote: byId('camera-note').value.trim(),
        viewport: stageGeometry(),
        audio: new AudioContext(),
      };
      active = run;
      alignVideo.srcObject = stream;
      alignVideo.play().catch(console.error);
      recorder.addEventListener('dataavailable', ({ data }) => {
        if (data.size) run.chunks.push(data);
      });
      recorder.addEventListener('start', () => {
        if (active !== run || run.endReason) return;
        run.startEventMs = Math.round(performance.now() - run.origin);
        advance(run);
      }, { once: true });
      recorder.addEventListener('stop', () => finalize(run), { once: true });
      recorder.addEventListener('error', () => stopRecording('recorder_error'), { once: true });
      run.origin = performance.now();
      recorder.start(1000);
    } catch (error) {
      active = undefined;
      show(setup);
      setupStatus.textContent = `録画を開始できません。 ${error.message}`;
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!active || stage.hidden || event.code !== 'Space') return;
    event.preventDefault();
    if (event.repeat || event.isComposing || active.endReason) return;
    // Timed steps advance on their own, click steps with a click.
    const step = active.events.at(-1);
    if (!step || step.durationMs || step.phase === 'click') return;
    advance(active);
  }, { capture: true });
  finish.addEventListener('click', () => stopRecording('manual_stop'));
  byId('close-capture').addEventListener('click', close);
  byId('exit-capture-result').addEventListener('click', close);
  retake.addEventListener('click', () => {
    playback.pause();
    show(setup);
    setupStatus.textContent = '次の収録の画角を確認してください。';
    prepare.focus();
  });
  lastButton.addEventListener('click', () => {
    if (lastResult) showRecording(lastResult);
  });
  document.addEventListener('fullscreenchange', () => {
    if (root.hidden || document.fullscreenElement === root) return;
    if (active) stopRecording('fullscreen_exit');
    else if (!setup.hidden) close();
    else retake.hidden = true;
  });
  window.addEventListener('resize', () => {
    if (!active) return;
    const geometry = stageGeometry();
    if (!active.events.some((step) => step.target)) {
      // The browser may finish animating the fullscreen window during the countdown.
      active.viewport = geometry;
      return;
    }
    const { width, height, devicePixelRatio } = active.viewport;
    if (geometry.width !== width || geometry.height !== height || geometry.devicePixelRatio !== devicePixelRatio) {
      stopRecording('viewport_changed');
    }
  });
  window.addEventListener('blur', () => {
    if (stream && !enteringFullscreen) interrupt('ウィンドウから離れたためカメラを停止しました。', 'window_blur');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (stream || pendingCamera)) {
      interrupt('タブを離れたためカメラを停止しました。', 'tab_hidden');
    }
  });
  window.addEventListener('pagehide', () => {
    if (active) stopRecording('page_hidden');
    else releaseCamera();
  });
}
