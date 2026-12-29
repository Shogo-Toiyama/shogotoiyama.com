// The cards of the drag task, without the page. A card is held by one hand at a time and counts
// as placed when it is let go close enough to its own slot.

export function createBoard(cards) {
  const held = new Map(); // hand -> { card, dx, dy }
  return {
    cards,
    held: (hand) => held.get(hand)?.card,
    grab(hand, point) {
      // The card drawn last lies on top.
      const card = cards.findLast((c) => !c.done && ![...held.values()].some((h) => h.card === c)
        && Math.abs(point.x - c.x) <= c.size / 2 && Math.abs(point.y - c.y) <= c.size / 2);
      if (card) held.set(hand, { card, dx: card.x - point.x, dy: card.y - point.y });
      return card;
    },
    move(hand, point) {
      const grip = held.get(hand);
      if (grip) Object.assign(grip.card, { x: point.x + grip.dx, y: point.y + grip.dy });
    },
    // Lets go where the card is. Returns whether it landed in its slot.
    drop(hand) {
      const card = held.get(hand)?.card;
      held.delete(hand);
      if (!card || Math.hypot(card.x - card.slot.x, card.y - card.slot.y) > card.size / 2) return false;
      Object.assign(card, { x: card.slot.x, y: card.slot.y, done: true });
      return true;
    },
  };
}

// Three cards in a row below, their slots above in another order.
export function dealCards(width, height, random = Math.random) {
  const size = Math.min(width, height) * 0.2;
  const columns = [0.25, 0.5, 0.75];
  const order = [...columns];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return ['#e5707e', '#e8c25a', '#6fa8e8'].map((color, i) => (
    { color, size, x: columns[i] * width, y: 0.72 * height, slot: { x: order[i] * width, y: 0.3 * height }, done: false }
  ));
}
