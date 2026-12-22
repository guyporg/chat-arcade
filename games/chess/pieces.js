// The chess pieces, drawn for this game on a 45 by 45 grid.
globalThis.ChessPieces = (() => {
  const base = '<path d="M11 39.5h23V36l-3-2H14l-3 2z"/>';
  const shapes = {
    p: '<path d="M18.5 19h8c0 6 2 10 4.5 15H14c2.5-5 4.5-9 4.5-15z"/><circle cx="22.5" cy="14" r="5.8"/>',
    r: '<path d="M13 9h4.5v3.5h3V9h4v3.5h3V9H32v8l-3 2.5.8 14.5H15.2L16 19.5 13 17z"/>',
    b: '<path d="M22.5 10c5 4 7 7.5 7 11 0 2.8-1.6 4.8-3.5 6l2.5 7h-12l2.5-7c-1.9-1.2-3.5-3.2-3.5-6 0-3.5 2-7 7-11z"/><circle cx="22.5" cy="7.8" r="2.3"/><path class="detail" d="M22.5 15.5v6M19.5 18.5h6"/>',
    q: '<path d="M9 14l6 8 2.5-12 5 11 5-11L30 22l6-8-5 20H14z"/><circle cx="9" cy="12.5" r="2"/><circle cx="17.5" cy="8.5" r="2"/><circle cx="27.5" cy="8.5" r="2"/><circle cx="36" cy="12.5" r="2"/>',
    k: '<path d="M22.5 4v9M19 7.5h7"/><path d="M22.5 16c2-4.5 13-4.5 13 2.5 0 5-4 7.5-6 15.5h-14c-2-8-6-10.5-6-15.5 0-7 11-7 13-2.5z"/><path class="detail" d="M22.5 16v13"/>',
    n: '<path d="M14 34c0-7 8-9 7.5-15-2 1.5-4 3-6.5 3.5-2 .5-3.5 1.5-4.5.5s-1.5-2.5-.5-4c2-3 3.5-7 7-9.5L17 6l4.5 2.5C29 9 33 17 32 34z"/><circle class="detail" cx="18" cy="14" r=".7"/>',
  };
  /** An SVG for a FEN letter: capitals are White. */
  return (piece) =>
    `<svg class="piece ${piece === piece.toUpperCase() ? 'white' : 'black'}" viewBox="0 0 45 45" aria-hidden="true">${base}${shapes[piece.toLowerCase()]}</svg>`;
})();
