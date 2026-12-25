// Everything that is made of wood: the board itself, and the arrows and numbers that the chat puts on it.
globalThis.ChessWood = (() => {
  const SIZE = 256;
  let texture = null;

  /** A repeating picture of wood grain that runs from left to right. The same every time. */
  function grain() {
    if (texture) return texture;
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    texture = new Float32Array(SIZE * SIZE);
    for (const [columns, rows, weight] of [[2, 32, 0.45], [4, 64, 0.33], [8, 128, 0.22]]) {
      const points = Array.from({ length: columns * rows }, random);
      const at = (x, y) => points[(y % rows) * columns + (x % columns)];
      const smooth = (t) => t * t * (3 - 2 * t);
      for (let y = 0; y < SIZE; y++) {
        const row = (y * rows) / SIZE;
        const [y0, v] = [Math.floor(row), smooth(row % 1)];
        for (let x = 0; x < SIZE; x++) {
          const column = (x * columns) / SIZE;
          const [x0, u] = [Math.floor(column), smooth(column % 1)];
          const top = at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u;
          const low = at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u;
          texture[y * SIZE + x] += (top * (1 - v) + low * v) * weight;
        }
      }
    }
    return texture;
  }

  const LIGHT = [239, 214, 174];
  const DARK = [178, 122, 80];
  const FRAME = [91, 56, 35];

  /** Paints the board: 64 squares of their own piece of wood, in a dark frame. Sizes are in CSS pixels. */
  function paint(canvas, square, frame) {
    const total = square * 8 + frame * 2;
    const scale = Math.min(window.devicePixelRatio || 1, 1000 / total);
    const width = Math.round(total * scale);
    const context = canvas.getContext('2d');
    canvas.width = canvas.height = width;
    const image = context.createImageData(width, width);
    const wood = grain();
    const step = 42 / square / scale; // the grain grows with the board
    const [edge, cell] = [frame * scale, square * scale];
    for (let y = 0; y < width; y++) {
      const row = Math.floor((y - edge) / cell);
      for (let x = 0; x < width; x++) {
        const column = Math.floor((x - edge) / cell);
        const inside = row >= 0 && row < 8 && column >= 0 && column < 8;
        const dark = inside && (row + column) % 2 === 1;
        const upright = inside ? dark : column < 0 || column > 7;
        const piece = inside ? (row * 8 + column + 1) * 37 : 0;
        const [along, across] = upright ? [y, x] : [x, y];
        const value = wood[((Math.floor(across * step * 1.4) + piece) % SIZE) * SIZE + ((Math.floor(along * step) + piece * 3) % SIZE)] - 0.5;
        const shade = 1 + value * (dark ? 0.42 : inside ? 0.26 : 0.7) + (inside ? ((piece % 7) - 3) * 0.008 : 0);
        const colour = !inside ? FRAME : dark ? DARK : LIGHT;
        const at = (y * width + x) * 4;
        for (let i = 0; i < 3; i++) image.data[at + i] = colour[i] * shade;
        image.data[at + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    context.strokeStyle = '#2f1a0e';
    context.lineWidth = 2 * scale;
    context.strokeRect(edge - scale, edge - scale, cell * 8 + 2 * scale, cell * 8 + 2 * scale);
  }

  // ---- Arrows and numbers, on a board of 336 by 336 ----------------------
  const TONES = {
    honey: { from: '#f6cf86', middle: '#e3ab55', to: '#c98a37', edge: '#6b3f17', shine: '#fff0cd', line: '#94591f', ink: '#3a200f' },
    walnut: { from: '#7a4a2c', middle: '#5a331d', to: '#3f2212', edge: '#28140a', shine: '#b98256', line: '#2a150a', ink: '#fff1d8' },
    birch: { from: '#fffaf0', middle: '#f6e8cc', to: '#e2cda4', edge: '#5b3823', shine: '#ffffff', line: '#b99a6b', ink: '#3a200f' },
    mahogany: { from: '#c65a41', middle: '#a53a26', to: '#7f2517', edge: '#40100a', shine: '#ee9d87', line: '#5f170d', ink: '#ffffff' },
  };
  const IDEAS = ['honey', 'walnut', 'birch'];
  const defs = `<defs>${Object.entries(TONES).map(([name, { from, middle, to }]) =>
    `<linearGradient id="wood-${name}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset=".5" stop-color="${middle}"/><stop offset="1" stop-color="${to}"/></linearGradient>`).join('')}</defs>`;
  let cuts = 0;

  /** An arrow that is cut from wood, between two points. It leaves some room at both ends. */
  function arrow([x1, y1], [x2, y2], tone, kind, stop = 18) {
    const { edge, shine, line } = TONES[tone];
    const length = Math.hypot(x2 - x1, y2 - y1) - 16 - stop;
    const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    const neck = Math.max(4, length - 20);
    const shape = `M3 -4.5L${neck} -6L${neck - 3} -14L${length} 0L${neck - 3} 14L${neck} 6L3 4.5Q-2 0 3 -4.5z`;
    const id = `wood-cut-${++cuts}`;
    const lines = [-9, -3.2, -0.6, 2.4, 8].map((y) => `M-2 ${y}C${length * 0.25} ${y - 1.6} ${length * 0.55} ${y + 1.8} ${length} ${y * 0.4}`).join('');
    return `<g class="${kind}" transform="translate(${x1} ${y1}) rotate(${angle}) translate(16 0)"><clipPath id="${id}"><path d="${shape}"/></clipPath>` +
      `<path d="${shape}" fill="url(#wood-${tone})" stroke="${edge}" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<g clip-path="url(#${id})" fill="none"><path d="${lines}" stroke="${line}" stroke-opacity=".5" stroke-width=".9"/><path d="${shape}" stroke="${shine}" stroke-opacity=".75" stroke-width="1.2" transform="translate(0 1.7)"/></g></g>`;
  }

  /** A round piece of wood with a number. */
  const disc = ([x, y], label, tone, radius = 15) =>
    `<g class="disc" transform="translate(${x} ${y}) scale(${radius / 15})"><circle r="15" fill="url(#wood-${tone})" stroke="${TONES[tone].edge}" stroke-width="1.6"/>` +
    `<circle r="11.8" fill="none" stroke="${TONES[tone].shine}" stroke-opacity=".7"/><text y="6" fill="${TONES[tone].ink}">${label}</text></g>`;

  /** A frame around the square where a move ends. */
  const ring = ([x, y], tone) => [[TONES[tone].edge, 5], [TONES[tone].middle, 2.6]]
    .map(([colour, width]) => `<rect x="${x - 18}" y="${y - 18}" width="36" height="36" rx="5" fill="none" stroke="${colour}" stroke-width="${width}"/>`).join('');

  return { paint, arrow, disc, ring, defs, IDEAS };
})();
