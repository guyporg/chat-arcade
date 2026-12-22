import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/sudoku/engine.js';

const engine = globalThis.SudokuEngine;

for (const [size, givens] of [[4, 8], [6, 22], [6, 17], [9, 46], [9, 38], [9, 31]]) {
  test(`a ${size} by ${size} puzzle with ${givens} numbers has one solution`, () => {
    for (let i = 0; i < 5; i++) {
      const { puzzle, solution, peers } = engine.make(size, givens);
      assert.deepEqual(engine.solve(puzzle, size, peers, 2), [solution]);
      assert.ok(puzzle.filter(Boolean).length <= givens + 3);
      assert.ok(solution.every((number, at) => number >= 1 && number <= size && peers[at].every((other) => solution[other] !== number)));
    }
  });
}
