import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBoard, dealCards } from '../src/board.js';

const card = (x) => ({ x, y: 100, size: 40, slot: { x: 300, y: 300 }, done: false });

test('a card keeps its place under the hand and is placed only near its slot', () => {
  const board = createBoard([card(100)]);
  assert.equal(board.grab(0, { x: 200, y: 100 }), undefined);
  assert.ok(board.grab(0, { x: 110, y: 105 }));
  board.move(0, { x: 210, y: 205 });
  assert.deepEqual([board.cards[0].x, board.cards[0].y], [200, 200]);
  assert.equal(board.drop(0), false);
  board.grab(0, { x: 200, y: 200 });
  board.move(0, { x: 305, y: 295 });
  assert.equal(board.drop(0), true);
  assert.deepEqual([board.cards[0].x, board.cards[0].y, board.cards[0].done], [300, 300, true]);
  assert.equal(board.grab(0, { x: 300, y: 300 }), undefined);
});

test('two hands hold two cards, never the same one', () => {
  const board = createBoard([card(100), card(200)]);
  assert.ok(board.grab(0, { x: 100, y: 100 }));
  assert.equal(board.grab(1, { x: 100, y: 100 }), undefined);
  assert.equal(board.grab(1, { x: 200, y: 100 }), board.cards[1]);
});

test('each card gets its own slot', () => {
  const cards = dealCards(1200, 800);
  assert.equal(new Set(cards.map((c) => c.slot.x)).size, 3);
});
