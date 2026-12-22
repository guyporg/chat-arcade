// Makes sudoku puzzles with exactly one solution, in three sizes.
globalThis.SudokuEngine = (() => {
  const BOXES = { 4: [2, 2], 6: [3, 2], 9: [3, 3] }; // box width and height

  function shuffle(list, random) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  /** For each square, the others that may not hold the same number. */
  function peersOf(size) {
    const [w, h] = BOXES[size];
    const box = (i) => Math.floor(Math.floor(i / size) / h) * size + Math.floor((i % size) / w);
    const all = Array.from({ length: size * size }, (_, i) => i);
    return all.map((i) => all.filter((j) => j !== i && (i % size === j % size || Math.floor(i / size) === Math.floor(j / size) || box(i) === box(j))));
  }

  /** Finds up to "limit" solutions, starting with the square that has the fewest choices. */
  function solve(cells, size, peers, limit = 2, random = null) {
    const grid = [...cells];
    const found = [];
    (function search() {
      let best = -1;
      let choices = null;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i]) continue;
        const used = new Set(peers[i].map((j) => grid[j]));
        const free = [];
        for (let n = 1; n <= size; n++) if (!used.has(n)) free.push(n);
        if (!choices || free.length < choices.length) [best, choices] = [i, free];
        if (free.length < 2) break;
      }
      if (best < 0) return found.push([...grid]);
      for (const n of random ? shuffle(choices, random) : choices) {
        grid[best] = n;
        search();
        if (found.length >= limit) return;
      }
      grid[best] = 0;
    })();
    return found;
  }

  function make(size, givens, random = Math.random) {
    const peers = peersOf(size);
    const [solution] = solve(Array(size * size).fill(0), size, peers, 1, random);
    const puzzle = [...solution];
    let left = puzzle.length;
    for (const i of shuffle([...puzzle.keys()], random)) {
      if (left <= givens) break;
      const kept = puzzle[i];
      puzzle[i] = 0;
      if (solve(puzzle, size, peers).length > 1) puzzle[i] = kept;
      else left--;
    }
    return { size, puzzle, solution, peers, box: BOXES[size] };
  }

  return { make, solve, peersOf };
})();
