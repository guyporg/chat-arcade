// Chess rules with no screen code, shared by the widget and the server.
//
// Squares run from 0 (a1) to 63 (h8). Pieces use FEN letters: capitals are White.
// A game is a list of moves such as "e2e4" or "e7e8q"; replaying the list gives the position.
globalThis.ChessEngine = (() => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const ALL = [...DIAGONAL, ...STRAIGHT];
  const SLIDES = { b: DIAGONAL, r: STRAIGHT, q: ALL };
  const STEPS = { n: KNIGHT, k: ALL };

  const file = (square) => square % 8;
  const rank = (square) => square >> 3;
  const name = (square) => 'abcdefgh'[file(square)] + (rank(square) + 1);
  const square = (text) => 'abcdefgh'.indexOf(text[0]) + (Number(text[1]) - 1) * 8;
  const colour = (piece) => (piece === piece.toUpperCase() ? 'w' : 'b');
  const other = (side) => (side === 'w' ? 'b' : 'w');
  const uci = ({ from, to, promo }) => name(from) + name(to) + (promo ?? '');

  /** The square reached by a step, or -1 when it leaves the board. */
  function step(from, [df, dr]) {
    const f = file(from) + df;
    const r = rank(from) + dr;
    return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
  }

  function fromFen(fen) {
    const [rows, turn, castling, ep, half, full] = fen.split(' ');
    const board = rows.split('/').reverse().flatMap((row) => [...row.replace(/\d/g, (n) => '.'.repeat(n))].map((c) => (c === '.' ? null : c)));
    return { board, turn, castling: castling === '-' ? '' : castling, ep: ep === '-' ? -1 : square(ep), half: Number(half), full: Number(full) };
  }

  function toFen({ board, turn, castling, ep, half, full }) {
    const rows = [];
    for (let r = 7; r >= 0; r--) rows.push(board.slice(r * 8, r * 8 + 8).map((piece) => piece ?? '.').join('').replace(/\.+/g, (dots) => dots.length));
    return [rows.join('/'), turn, castling || '-', ep < 0 ? '-' : name(ep), half, full].join(' ');
  }

  function isAttacked(board, target, by) {
    const has = (at, kinds) => at >= 0 && board[at] && colour(board[at]) === by && kinds.includes(board[at].toLowerCase());
    const back = by === 'w' ? -1 : 1;
    if (has(step(target, [1, back]), 'p') || has(step(target, [-1, back]), 'p')) return true;
    if (KNIGHT.some((d) => has(step(target, d), 'n')) || ALL.some((d) => has(step(target, d), 'k'))) return true;
    const sees = (directions, kinds) =>
      directions.some((d) => {
        let at = step(target, d);
        while (at >= 0 && !board[at]) at = step(at, d);
        return has(at, kinds);
      });
    return sees(DIAGONAL, 'bq') || sees(STRAIGHT, 'rq');
  }

  const kingSquare = (board, side) => board.indexOf(side === 'w' ? 'K' : 'k');
  const inCheck = ({ board, turn }) => isAttacked(board, kingSquare(board, turn), other(turn));

  /** Moves a piece. The move must be legal. */
  function apply(position, { from, to, promo }) {
    const board = [...position.board];
    const piece = board[from];
    const kind = piece.toLowerCase();
    const white = position.turn === 'w';
    const capture = board[to] !== null || (kind === 'p' && to === position.ep);
    board[to] = promo ? (white ? promo.toUpperCase() : promo) : piece;
    board[from] = null;
    if (kind === 'p' && to === position.ep) board[to + (white ? -8 : 8)] = null;
    if (kind === 'k' && Math.abs(to - from) === 2) {
      const [rookFrom, rookTo] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
      board[rookTo] = board[rookFrom];
      board[rookFrom] = null;
    }
    // A king or rook that moves, or a rook that is captured, ends the right to castle.
    const lost = { 0: 'Q', 4: 'KQ', 7: 'K', 56: 'q', 60: 'kq', 63: 'k' };
    const gone = (lost[from] ?? '') + (lost[to] ?? '');
    return {
      board,
      turn: other(position.turn),
      castling: [...position.castling].filter((right) => !gone.includes(right)).join(''),
      ep: kind === 'p' && Math.abs(to - from) === 16 ? (from + to) / 2 : -1,
      half: kind === 'p' || capture ? 0 : position.half + 1,
      full: position.full + (white ? 0 : 1),
    };
  }

  function legalMoves(position) {
    const { board, turn, castling, ep } = position;
    const enemy = other(turn);
    const moves = [];
    const free = (at) => at >= 0 && !board[at];
    const takes = (at) => at >= 0 && board[at] && colour(board[at]) === enemy;

    board.forEach((piece, from) => {
      if (!piece || colour(piece) !== turn) return;
      const kind = piece.toLowerCase();
      if (kind === 'p') {
        const ahead = turn === 'w' ? 1 : -1;
        const add = (to) => {
          if (rank(to) === 0 || rank(to) === 7) for (const promo of 'qrbn') moves.push({ from, to, promo });
          else moves.push({ from, to });
        };
        const one = step(from, [0, ahead]);
        if (free(one)) {
          add(one);
          const two = step(one, [0, ahead]);
          if (rank(from) === (turn === 'w' ? 1 : 6) && free(two)) add(two);
        }
        for (const side of [-1, 1]) {
          const to = step(from, [side, ahead]);
          if (takes(to) || (to >= 0 && to === ep)) add(to);
        }
        return;
      }
      for (const d of STEPS[kind] ?? []) {
        const to = step(from, d);
        if (free(to) || takes(to)) moves.push({ from, to });
      }
      for (const d of SLIDES[kind] ?? []) {
        let to = step(from, d);
        for (; free(to); to = step(to, d)) moves.push({ from, to });
        if (takes(to)) moves.push({ from, to });
      }
      if (kind === 'k' && !isAttacked(board, from, enemy)) {
        const [short, long] = turn === 'w' ? 'KQ' : 'kq';
        if (castling.includes(short) && free(from + 1) && free(from + 2) && !isAttacked(board, from + 1, enemy)) moves.push({ from, to: from + 2 });
        if (castling.includes(long) && free(from - 1) && free(from - 2) && free(from - 3) && !isAttacked(board, from - 1, enemy)) moves.push({ from, to: from - 2 });
      }
    });
    return moves.filter((move) => {
      const next = apply(position, move).board;
      return !isAttacked(next, kingSquare(next, turn), enemy);
    });
  }

  /** The usual written form of a move, such as Nf3, exd5, O-O or e8=Q+. */
  function toSan(position, move, legal = legalMoves(position)) {
    const piece = position.board[move.from];
    const kind = piece.toUpperCase();
    const capture = position.board[move.to] !== null || (kind === 'P' && move.to === position.ep);
    let text;
    if (kind === 'K' && Math.abs(move.to - move.from) === 2) text = move.to > move.from ? 'O-O' : 'O-O-O';
    else if (kind === 'P') text = (capture ? `${name(move.from)[0]}x` : '') + name(move.to) + (move.promo ? `=${move.promo.toUpperCase()}` : '');
    else {
      const rivals = legal.filter((m) => m.to === move.to && m.from !== move.from && position.board[m.from] === piece);
      const sameFile = rivals.some((m) => file(m.from) === file(move.from));
      const sameRank = rivals.some((m) => rank(m.from) === rank(move.from));
      const [f, r] = name(move.from);
      const hint = !rivals.length ? '' : !sameFile ? f : !sameRank ? r : f + r;
      text = kind + hint + (capture ? 'x' : '') + name(move.to);
    }
    const next = apply(position, move);
    if (!inCheck(next)) return text;
    return text + (legalMoves(next).length ? '+' : '#');
  }

  /** Finds the legal move that a text means, or null. Accepts Nf3, Ngf3, e2e4, O-O, 0-0 and e8=Q. */
  function parseMove(position, text) {
    const legal = legalMoves(position);
    const clean = text.trim().replace(/[+#!?]+$/, '').replace(/^\d+\.+\s*/, '');
    const exact = legal.find((move) => uci(move) === clean.toLowerCase().replace(/[-=]/g, ''));
    if (exact) return exact;
    if (/^[O0o]-[O0o](-[O0o])?$/.test(clean)) {
      const distance = clean.length > 3 ? -2 : 2;
      return legal.find(({ from, to }) => position.board[from].toLowerCase() === 'k' && to - from === distance) ?? null;
    }
    const match = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])=?([QRBNqrbn])?$/.exec(clean);
    if (!match) return null;
    const [, kind = 'P', f, r, to, promo] = match;
    const found = legal.filter(
      (move) =>
        position.board[move.from].toUpperCase() === kind &&
        name(move.to) === to &&
        (!f || name(move.from)[0] === f) &&
        (!r || name(move.from)[1] === r) &&
        move.promo === promo?.toLowerCase(),
    );
    return found.length === 1 ? found[0] : null;
  }

  function hasTooFewPieces(board) {
    const pieces = board.filter((piece) => piece && piece.toLowerCase() !== 'k').map((piece) => piece.toLowerCase());
    return !pieces.length || (pieces.length === 1 && 'bn'.includes(pieces[0]));
  }

  /** Replays a list of moves, from the start or from another position. Returns null if any of them is not legal. */
  function replay(moves, fen = START) {
    let position = fromFen(fen);
    const san = [];
    const seen = new Map();
    const count = () => {
      const key = toFen(position).split(' ').slice(0, 4).join(' ');
      seen.set(key, (seen.get(key) ?? 0) + 1);
      return seen.get(key);
    };
    count();
    let legal = legalMoves(position);
    let result = null;
    for (const text of moves) {
      const move = !result && legal.find((candidate) => uci(candidate) === text);
      if (!move) return null;
      san.push(toSan(position, move, legal));
      position = apply(position, move);
      const repeats = count();
      legal = legalMoves(position);
      if (!legal.length) result = inCheck(position) ? { winner: other(position.turn), reason: 'checkmate' } : { winner: null, reason: 'stalemate' };
      else if (hasTooFewPieces(position.board)) result = { winner: null, reason: 'too few pieces to win' };
      else if (repeats >= 3) result = { winner: null, reason: 'threefold repetition' };
      else if (position.half >= 100) result = { winner: null, reason: 'the fifty-move rule' };
    }
    return { position, legal, san, result, check: inCheck(position) };
  }

  return { START, fromFen, toFen, legalMoves, inCheck, apply, toSan, parseMove, replay, uci, name, colour, other };
})();
