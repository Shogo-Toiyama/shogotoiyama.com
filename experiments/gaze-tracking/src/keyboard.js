// On-screen keyboard: look at a key, then blink with both eyes to type it.

const space = { label: 'Space', text: ' ', width: 5 };
const backspace = { label: '⌫', width: 3 };
const rows = [[...'qwertyuiop'], [...'asdfghjkl-'], [...'zxcvbnm,.'], ['?', '!', space, backspace]]
  .map((row) => row.map((key) => (typeof key === 'string' ? { label: key, text: key, width: 1 } : key)));

// Every key with its row and the centre of its unmagnified place, in units of a tenth of the width.
export const keyList = rows.flatMap((row, rowIndex) => {
  const total = row.reduce((sum, key) => sum + key.width, 0);
  let left = 0;
  return row.map((key) => {
    const width = key.width * 10 / total;
    left += width;
    return { ...key, row: rowIndex, width, centre: left - width / 2 };
  });
});

// Places of all keys as fractions of the keyboard. Like the Dock, the selected key and its neighbours grow
// and the others make room, so that everything still fits.
export function keyLayout(selected) {
  const focus = keyList[selected];
  const near = (distance) => Math.exp(-(distance ** 2));
  const widths = keyList.map((key) => {
    if (!focus) return key.width;
    const gap = Math.max(0, Math.abs(key.centre - focus.centre) - (key.width + focus.width) / 2 + 1);
    return key.width + near(gap) * (key.row === focus.row ? 0.9 : 0.35);
  });
  const heights = rows.map((_, row) => 1 + (focus ? 0.7 * near(1.2 * (row - focus.row)) : 0));
  const total = (values) => values.reduce((sum, value) => sum + value, 0);
  const places = [];
  let top = 0;
  rows.forEach((row, rowIndex) => {
    const height = heights[rowIndex] / total(heights);
    const inRow = widths.slice(places.length, places.length + row.length);
    let left = 0;
    for (const value of inRow) {
      const width = value / total(inRow);
      places.push({ left, top, width, height });
      left += width;
    }
    top += height;
  });
  return places;
}

// Index of the key at a point given as fractions of the keyboard, or -1 above it.
export function keyAt(places, x, y) {
  if (y < -0.05) return -1;
  const inside = (value) => Math.min(Math.max(value, 0), 0.9999);
  return places.findIndex(({ left, top, width, height }) =>
    inside(x) < left + width && inside(y) < top + height);
}

// Time from the first to the latest closed frame: two frames in a row at 30 fps, so that a blink of 0.1 s counts
// even if a frame is dropped. Natural blinks click too; above 350 ms, few of them would.
export const blinkMs = 25;
const lidMs = 100; // The estimate is off while the lids move.
const lookMs = 400;

// Turns gaze points and closed eyes into a selected key and clicks.
export function createKeySelector() {
  let places = keyLayout(-1);
  let selected = -1;
  let recent = [];
  let closedAt;
  let openedAt = -Infinity;
  let clicked = false;
  const select = (key) => {
    selected = key;
    places = keyLayout(key);
  };
  // `point` is null when the gaze is unknown. Returns the index of a clicked key, or -1.
  const update = ({ closed, point, now }) => {
    if (closed) {
      if (closedAt === undefined) {
        closedAt = now;
        clicked = false;
        // Go back to the key that was looked at most just before the lids started to move.
        const counts = new Map();
        for (const { key, time } of recent) {
          if (time >= now - lookMs && time <= now - lidMs) counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const [key] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [-1];
        select(key);
      }
      if (clicked || now - closedAt < blinkMs) return -1;
      clicked = true;
      return selected;
    }
    if (closedAt !== undefined) {
      closedAt = undefined;
      openedAt = now;
      recent = [];
    }
    if (!point || now - openedAt < lidMs) return -1;
    const key = keyAt(places, point.x, point.y);
    if (key !== selected) select(key);
    recent = [...recent.filter(({ time }) => time >= now - lookMs), { key, time: now }];
    return -1;
  };
  return { update, get selected() { return selected; }, get places() { return places; } };
}

export function createKeyboard(board, output) {
  const buttons = keyList.map(({ label }) => Object.assign(document.createElement('b'), { textContent: label }));
  board.replaceChildren(...buttons);
  let text = '';
  let selector;
  let drawn;
  const draw = () => {
    if (drawn === selector.places) return;
    drawn = selector.places;
    drawn.forEach(({ left, top, width, height }, i) => {
      const { style, classList } = buttons[i];
      style.left = `${left * 100}%`;
      style.top = `${top * 100}%`;
      style.width = `${width * 100}%`;
      style.height = `${height * 100}%`;
      style.fontSize = `${Math.min(height * 30, width * 60 / Math.max(1, keyList[i].label.length / 2))}vh`;
      classList.toggle('on', i === selector.selected);
    });
  };
  const reset = () => {
    selector = createKeySelector();
    draw();
  };
  reset();
  return {
    reset,
    clear() {
      text = '';
      output.textContent = '';
    },
    // Takes a point as fractions of the screen. Returns whether a key was typed.
    update({ closed, point, now }) {
      const { left, top, width, height } = board.getBoundingClientRect();
      const local = point && { x: (point.x * innerWidth - left) / width, y: (point.y * innerHeight - top) / height };
      const key = selector.update({ closed, point: local, now });
      draw();
      if (key < 0) return false;
      text = keyList[key].text ? text + keyList[key].text : text.slice(0, -1);
      output.textContent = text;
      buttons[key].animate([{ background: '#d9ffdf', color: '#132b22' }, {}], { duration: 500, easing: 'ease-out' });
      return true;
    },
  };
}
