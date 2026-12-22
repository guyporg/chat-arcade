// The chess pieces, drawn for this game on a 48 by 48 grid.
globalThis.ChessPieces = (() => {
  const base = '<path d="M11 38.5h26v4.5H11z"/>';
  const shapes = {
    p: `<path d="M17 38.5c0-5 3.5-8 4-14h-3.5v-3h13v3H27c.5 6 4 9 4 14z"/><circle cx="24" cy="15.5" r="6.5"/><path d="M13 38.5h22v4.5H13z"/>`,
    r: `<path d="M14.5 38.5 16.5 20h15l2 18.5z"/><path d="M12.5 8h6v4h3V8h5v4h3V8h6v9l-3.5 3.5h-16L12.5 17z"/>${base}`,
    n: `<path d="M15 38.5c0-9 8-11 8-17-3 .5-5 3.5-8 4.5l-4-3.5c1.5-6 5-10 10-12.5L22 5l4.5 3.5C34 10.5 37 18 36 28c-.3 4-1.5 7-1.5 10.5z"/><circle class="mark" cx="21.5" cy="15.5" r="1.5"/>${base}`,
    b: `<path d="M17 38.5c0-3 2-4.5 2.5-7.5h9c.5 3 2.5 4.5 2.5 7.5z"/><path d="M24 9c6 5 9.5 9.5 9.5 14.5 0 3.5-2 6-4.5 7.5H19c-2.5-1.5-4.5-4-4.5-7.5C14.5 18.5 18 14 24 9z"/><circle cx="24" cy="7" r="2.8"/><path class="line" d="M24 16.5v8M20 20.5h8"/>${base}`,
    q: `<path d="M13.5 38.5 9 16l8 8.5 2-13.5 5 12 5-12 2 13.5 8-8.5-4.5 22.5z"/><circle cx="9" cy="14" r="2.5"/><circle cx="19" cy="9" r="2.5"/><circle cx="29" cy="9" r="2.5"/><circle cx="39" cy="14" r="2.5"/><path class="line" d="M15 33.5h18"/>${base}`,
    k: `<path d="M22.5 4h3v3.5H29v3h-3.5V15h-3v-4.5H19v-3h3.5z"/><path d="M15 38.5c0-4.5-5-8-5-14 0-8 10-9.5 14-3 4-6.5 14-5 14 3 0 6-5 9.5-5 14z"/><path class="line" d="M24 22v11M16.5 33.5h15"/>${base}`,
  };
  /** An SVG for a FEN letter: capitals are White. */
  return (piece) =>
    `<svg class="piece ${piece === piece.toUpperCase() ? 'white' : 'black'}" viewBox="0 0 48 48" aria-hidden="true">${shapes[piece.toLowerCase()]}</svg>`;
})();
