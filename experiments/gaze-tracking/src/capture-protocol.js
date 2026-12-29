// Normalized coordinates within the fullscreen recording stage.
const targets = [
  ['center', 0.5, 0.5],
  ['top-left', 0.055, 0.09],
  ['top', 0.5, 0.09],
  ['top-right', 0.945, 0.09],
  ['right', 0.945, 0.5],
  ['bottom-right', 0.945, 0.91],
  ['bottom', 0.5, 0.91],
  ['bottom-left', 0.055, 0.91],
  ['left', 0.055, 0.5],
].map(([id, x, y]) => ({ id, x, y }));

const motions = [
  ['rotate', 'yaw-left', '顔を左に向ける'],
  ['rotate', 'yaw-right', '顔を右に向ける'],
  ['rotate', 'pitch-up', '顔を上に向ける'],
  ['rotate', 'pitch-down', '顔を下に向ける'],
  ['rotate', 'roll-left', '首を左に傾ける'],
  ['rotate', 'roll-right', '首を右に傾ける'],
  ['translate', 'left', '頭を左へ'],
  ['translate', 'right', '頭を右へ'],
  ['translate', 'up', '頭を上へ'],
  ['translate', 'down', '頭を下へ'],
  ['translate', 'forward', 'カメラに近づく'],
  ['translate', 'backward', 'カメラから離れる'],
];

export const protocol = [
  { phase: 'countdown', command: '準備', durationMs: 3000 },
  ...targets.flatMap((target, index) => {
    const targetStep = { target, targetNumber: index + 1, targetCount: targets.length };
    return [
      { ...targetStep, phase: 'settle', command: '点を見る' },
      { ...targetStep, phase: 'baseline', command: '正面で静止' },
      ...motions.flatMap(([phase, motion, command]) => [
        { ...targetStep, phase, motion, command },
        { ...targetStep, phase: 'reset', command: '正面に戻す' },
      ]),
    ];
  }),
];

const baselineOrders = [
  [0, 5, 1, 4, 6, 2, 7, 3, 8],
  [3, 7, 2, 6, 8, 5, 0, 1, 4],
];

export const baselineProtocol = [
  protocol[0],
  ...baselineOrders.flatMap((order, roundIndex) => order.map((targetIndex, index) => ({
    target: targets[targetIndex],
    targetNumber: index + 1,
    targetCount: targets.length,
    round: roundIndex + 1,
    roundCount: baselineOrders.length,
    phase: 'baseline',
    command: '正面で静止',
  }))),
];

const postures = [
  ['いつもの姿勢で座る', '楽にして、頭は自然に動いてOK'],
  ['少し画面に近づいて座る', '椅子や体ごと少し前へ。あとは自然に'],
  ['少し後ろにもたれて座る', '背もたれに寄りかかるくらい。あとは自然に'],
  ['一度立って、いつもの姿勢に座り直す', '最初と同じ位置でなくてOK'],
];
const pointMs = 1800;

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// One random point per grid cell: even coverage without repeating a position across blocks.
function randomTargets(block, grid = { columns: 8, rows: 6 }) {
  const place = (cell, count, margin) =>
    Number((margin + (1 - 2 * margin) * (cell + Math.random()) / count).toFixed(4));
  return shuffle(Array.from({ length: grid.columns * grid.rows }, (_, index) => ({
    id: `b${block}-c${index % grid.columns}-r${Math.floor(index / grid.columns)}`,
    x: place(index % grid.columns, grid.columns, 0.02),
    y: place(Math.floor(index / grid.columns), grid.rows, 0.03),
  })));
}

export function createRandomProtocol() {
  return [
    protocol[0],
    ...postures.flatMap(([command, detail], index) => {
      const block = { round: index + 1, roundCount: postures.length };
      return [
        { ...block, phase: 'rest', command, detail },
        ...randomTargets(block.round).map((target, i, all) => ({
          ...block, target, targetNumber: i + 1, targetCount: all.length,
          phase: 'fixation', command: '点を見る', durationMs: pointMs,
        })),
      ];
    }),
  ];
}

export const headMovements = [
  ['yaw', '首をゆっくり左右に振りながら見る', '片道2〜3秒で、左右に少しずつ向きを変え続ける'],
  ['slide', '体ごと左右にゆれながら見る', '片道2〜3秒で、椅子の上で左右に重心を移し続ける'],
  ['pitch', '首をゆっくり上下に振りながら見る', '片道2〜3秒で、小さくうなずき続ける'],
  ['depth', '前後にゆれながら見る', '片道2〜3秒で、画面に近づいたり離れたりし続ける'],
  ['free', '自由に動きながら見る', '向き・位置・首の傾きを混ぜて、ゆっくり動かし続ける'],
  ['natural', '普段どおりに座って見る', '動かそうとしなくてOK · 精度を測るためのデータ'],
];

// Random points while the head keeps moving, so that the model learns to compensate for it.
// The last block is ordinary use, to be kept for testing.
export function createMovingProtocol() {
  return [
    protocol[0],
    ...headMovements.flatMap(([motion, command, detail], index) => {
      const block = { round: index + 1, roundCount: headMovements.length, motion };
      return [
        { ...block, phase: 'rest', command, detail },
        ...randomTargets(block.round, { columns: 6, rows: 6 }).map((target, i, all) => ({
          ...block, target, targetNumber: i + 1, targetCount: all.length,
          phase: 'fixation', command, durationMs: pointMs,
        })),
      ];
    }),
  ];
}

// Finds out why the gaze estimate drifts. Each half lets the drift build up, then undoes one possible
// cause at a time. The second half undoes them in the opposite order.
const eyesClosedMs = 18000;

export function createDriftProtocol() {
  const remedies = {
    'after-eye-rest': [
      { phase: 'eyes-closed', command: '目を閉じて休む', detail: '頭は動かさない · 音が鳴ったら目を開ける', durationMs: eyesClosedMs },
      { phase: 'ready', command: '目を開けてください', detail: '頭はそのままで、点をクリック', durationMs: 2500 },
    ],
    'after-realign': [
      { phase: 'align', command: '頭を最初の位置に戻す', detail: '今の顔を、薄く映る最初の顔に重ねる' },
    ],
  };
  return [
    protocol[0],
    ...[['after-eye-rest', 'after-realign'], ['after-realign', 'after-eye-rest']].flatMap((order, index) => {
      const half = { round: index + 1, roundCount: 2 };
      const clicks = (section, grid) => randomTargets(`${half.round}-${section}`, grid).map((target, i, all) => ({
        ...half, section, target, targetNumber: i + 1, targetCount: all.length, phase: 'click', command: '点をクリック',
      }));
      const work = clicks('work', { columns: 10, rows: 6 });
      work[0].snapshot = true;
      return [
        { ...half, phase: 'rest', command: index ? '休憩' : 'いつもの姿勢で座る',
          detail: index ? '立ったり伸びをしたりしてOK · 座り直して続ける' : '点を見てクリック · 点が消えるまで見続ける' },
        ...clicks('start', { columns: 4, rows: 4 }),
        ...work,
        ...order.flatMap((section) => [
          ...remedies[section].map((step) => ({ ...half, ...step })),
          ...clicks(section, { columns: 4, rows: 4 }),
        ]),
      ];
    }),
  ];
}
