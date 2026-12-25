// A small chess player. It finds ideas for the coach, and plays for the opponent when no sub-agent does.
// It looks only a few moves ahead, so its scores are rough.
globalThis.ChessBot = (() => {
  const engine = globalThis.ChessEngine;
  const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const MATE = 100000;
  const OUT_OF_TIME = Symbol('out of time');

  /** How good a piece's place is: near the middle for most, pushed for pawns, safe at the back for the king. */
  function place(kind, square, white, ending) {
    const file = square % 8;
    const rank = white ? square >> 3 : 7 - (square >> 3);
    const middle = 3.5 - Math.max(Math.abs(file - 3.5), Math.abs(rank - 3.5));
    if (kind === 'p') return rank * (ending ? 12 : 4) + (file > 1 && file < 6 && rank > 1 ? 10 + 5 * middle : 0);
    if (kind === 'n') return middle * 14 - (rank === 0 ? 12 : 0);
    if (kind === 'b') return middle * 8 - (rank === 0 ? 12 : 0);
    if (kind === 'r') return rank === 6 ? 18 : file === 3 || file === 4 ? 6 : 0;
    if (kind === 'q') return middle * 3;
    return ending ? middle * 14 : rank > 0 ? -25 * rank : file > 5 || file < 3 ? 22 : 0;
  }

  /** The value of the board for the side to move, in hundredths of a pawn. */
  function evaluate({ board, turn }) {
    let heavy = 0;
    for (const piece of board) if (piece && !'pk'.includes(piece.toLowerCase())) heavy += VALUE[piece.toLowerCase()];
    let score = 0;
    board.forEach((piece, square) => {
      if (!piece) return;
      const kind = piece.toLowerCase();
      const white = piece !== kind;
      const worth = VALUE[kind] + place(kind, square, white, heavy < 2600);
      score += white ? worth : -worth;
    });
    return Math.round(turn === 'w' ? score : -score);
  }

  const gain = ({ board }, { from, to, promo }) =>
    (board[to] ? 10 * VALUE[board[to].toLowerCase()] - VALUE[board[from].toLowerCase()] : 0) + (promo ? VALUE[promo] : 0);
  const ordered = (position, moves) => moves.map((move) => [gain(position, move), move]).sort((a, b) => b[0] - a[0]).map(([, move]) => move);

  function search(position, depth, alpha, beta, ply, clock) {
    if (performance.now() > clock.end) throw OUT_OF_TIME;
    const moves = engine.legalMoves(position);
    if (!moves.length) return engine.inCheck(position) ? ply - MATE : 0;
    let best = -Infinity;
    let list = moves;
    if (depth <= 0) {
      // Only captures from here, so that it does not stop in the middle of an exchange.
      best = evaluate(position);
      if (best >= beta || depth < -4) return best;
      alpha = Math.max(alpha, best);
      list = moves.filter((move) => position.board[move.to] || move.promo === 'q');
    }
    for (const move of ordered(position, list)) {
      const score = -search(engine.apply(position, move), depth - 1, -beta, -alpha, ply + 1, clock);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  const breathe = () => new Promise((resolve) => setTimeout(resolve));

  /** Scores every legal move for the side to move, best first: [{ move, score }], in hundredths of a pawn.
      The best few scores are exact. It lets the page draw between moves. */
  async function rank(position, { time = 700, exact = 3, maxDepth = 4 } = {}) {
    let ranked = ordered(position, engine.legalMoves(position)).map((move) => ({ move, score: 0 }));
    let left = time;
    for (let depth = 0; depth < maxDepth; depth++) {
      const next = [];
      try {
        for (const { move } of ranked) {
          const started = performance.now();
          const floor = next.length >= exact ? next[exact - 1].score : -Infinity;
          // The first depth always finishes, so there is an answer on a slow device too.
          const clock = { end: depth ? started + left : Infinity };
          const score = -search(engine.apply(position, move), depth, -Infinity, -floor, 1, clock);
          next.push({ move, score });
          next.sort((a, b) => b.score - a.score);
          left -= performance.now() - started;
          await breathe();
        }
      } catch (error) {
        if (error !== OUT_OF_TIME) throw error;
        break;
      }
      ranked = next;
      if (left <= 0) break;
    }
    return ranked;
  }

  /** A sensible move that is not always the same one. */
  async function choose(position) {
    const ranked = await rank(position, { time: 500 });
    const good = ranked.slice(0, 3).filter(({ score }) => score >= ranked[0].score - 35);
    return good[Math.floor(Math.random() * good.length)]?.move ?? null;
  }

  return { rank, choose, evaluate };
})();
