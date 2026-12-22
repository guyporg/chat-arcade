import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/solitaire/engine.js';

const engine = globalThis.SolitaireEngine;

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const empty = () => ({
  stock: [], waste: [], foundations: [[], [], [], []],
  tableau: Array.from({ length: 7 }, () => ({ down: [], up: [] })), moves: 0,
});

test('a deal has 52 different cards in the right piles', () => {
  const state = engine.deal(seeded(1));
  assert.ok(engine.isValid(state));
  assert.equal(state.stock.length, 24);
  assert.deepEqual(state.tableau.map(({ down, up }) => [down.length, up.length]), [0, 1, 2, 3, 4, 5, 6].map((n) => [n, 1]));
});

test('the deck can be drawn, turned over and drawn again in the same order', () => {
  let state = engine.deal(seeded(2));
  const order = [...state.stock];
  for (let i = 0; i < 24; i++) state = engine.draw(state);
  assert.equal(state.stock.length, 0);
  assert.deepEqual(engine.draw(state).stock, order);
});

test('columns build down in alternating colours and only kings fill gaps', () => {
  const state = empty();
  state.tableau[0].up = [5]; // 6 of spades
  state.tableau[1].up = [13 + 6]; // 7 of hearts
  state.tableau[2].up = [26 + 6]; // 7 of clubs
  state.tableau[3].up = [12]; // king of spades
  const from = (i) => ({ pile: 'tableau', i, k: 0 });
  const to = (i) => ({ pile: 'tableau', i });
  assert.ok(engine.canMove(state, from(0), to(1)));
  assert.ok(!engine.canMove(state, from(0), to(2)));
  assert.ok(!engine.canMove(state, from(0), to(6)));
  assert.ok(engine.canMove(state, from(3), to(6)));
  assert.equal(engine.bestTarget(state, from(3)), null);
});

test('moving the last face-up card turns over the next one', () => {
  const state = empty();
  state.tableau[0] = { down: [40], up: [0] };
  const next = engine.move(state, { pile: 'tableau', i: 0, k: 0 }, { pile: 'foundation', i: 0 });
  assert.deepEqual(next.tableau[0], { down: [], up: [40] });
  assert.deepEqual(state.tableau[0], { down: [40], up: [0] });
});

test('random play never loses a card, and Finish always wins', () => {
  let finished = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const random = seeded(seed);
    let state = engine.deal(random);
    for (let turn = 0; turn < 300 && !engine.canFinish(state) && !engine.isWon(state); turn++) {
      const places = [{ pile: 'waste' }];
      state.tableau.forEach(({ up }, i) => up.forEach((_, k) => places.push({ pile: 'tableau', i, k })));
      const moves = places.map((from) => [from, engine.bestTarget(state, from)]).filter(([, to]) => to);
      const [from, to] = moves[Math.floor(random() * moves.length)] ?? [];
      state = (to && random() < 0.8 && engine.move(state, from, to)) || engine.draw(state) || state;
      assert.ok(engine.isValid(state));
    }
    if (!engine.canFinish(state)) continue;
    for (let step = 0; step < 2000 && !engine.isWon(state); step++) state = engine.finishStep(state);
    assert.ok(engine.isWon(state));
    finished++;
  }
  assert.ok(finished > 0);
});

test('damaged saves are rejected', () => {
  for (const bad of [null, {}, { ...empty() }, { ...engine.deal(), moves: 'x' }]) assert.ok(!engine.isValid(bad));
});
