// Records what the model reports while the person follows instructions, so that the pinch
// measurement can be compared between open and closed hands. Landmarks only, no pictures.

const steps = ['LEFT', 'RIGHT'].flatMap((hand) => ['OPEN', 'PINCH', 'OPEN', 'PINCH'].map((pose) => ({ hand, pose })));
const readyMs = 2000;
const recordMs = 3000;

export function createRecorder(message) {
  let start;
  let frames;

  function stop() {
    start = undefined;
    message.hidden = true;
  }

  function save(video) {
    const data = { video: { width: video.videoWidth, height: video.videoHeight }, steps, frames };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    link.download = `hand-pinch-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return {
    stop,
    begin(now) {
      start = now;
      frames = [];
      message.hidden = false;
    },
    frame(result, video, now) {
      if (start === undefined) return;
      const step = Math.floor((now - start) / (readyMs + recordMs));
      if (step >= steps.length) {
        save(video);
        stop();
        return;
      }
      const elapsed = (now - start) % (readyMs + recordMs);
      const recording = elapsed >= readyMs;
      const { hand, pose } = steps[step];
      const left = Math.ceil((recording ? readyMs + recordMs - elapsed : readyMs - elapsed) / 1000);
      message.textContent = `${step + 1}/${steps.length} · ${hand} hand only: ${pose} · ${recording ? 'recording' : 'get ready'} ${left}`;
      if (!recording) return;
      frames.push({
        step, t: Math.round(now - start),
        hands: result.landmarks.map((landmarks, i) => ({
          label: result.handedness[i][0].categoryName, landmarks, world: result.worldLandmarks[i],
        })),
      });
    },
  };
}
