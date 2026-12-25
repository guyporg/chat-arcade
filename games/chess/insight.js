// Reads a chess position the way a teacher would: loose pieces, forks, pins, material, and how good a move was.
// It only looks at the board. The scores come from an engine.
globalThis.ChessInsight = (() => {
  const engine = globalThis.ChessEngine;
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const kindOf = (piece) => piece.toLowerCase();
  const valueOf = (piece) => VALUE[kindOf(piece)];
  const called = (board, square) => `${NAMES[kindOf(board[square])]} on ${engine.name(square)}`;

  function step(from, [df, dr]) {
    const [file, rank] = [(from % 8) + df, (from >> 3) + dr];
    return file >= 0 && file < 8 && rank >= 0 && rank < 8 ? rank * 8 + file : -1;
  }
  const raysOf = (kind) => ({ b: DIAGONAL, r: STRAIGHT, q: [...DIAGONAL, ...STRAIGHT] })[kind];

  /** The squares that a piece looks at, with the first piece in each line. */
  function reach(board, from) {
    const kind = kindOf(board[from]);
    const white = engine.colour(board[from]) === 'w';
    if (kind === 'p') return [[1, white ? 1 : -1], [-1, white ? 1 : -1]].map((d) => step(from, d)).filter((at) => at >= 0);
    if (kind === 'n' || kind === 'k') return (kind === 'n' ? KNIGHT : raysOf('q')).map((d) => step(from, d)).filter((at) => at >= 0);
    return raysOf(kind).flatMap((d) => {
      const line = [];
      for (let at = step(from, d); at >= 0; at = step(at, d)) {
        line.push(at);
        if (board[at]) break;
      }
      return line;
    });
  }

  const piecesOf = (board, side) => board.flatMap((piece, square) => (piece && engine.colour(piece) === side ? [square] : []));
  const attackersOf = (board, target, side) =>
    piecesOf(board, side).filter((from) => reach(board, from).includes(target)).sort((a, b) => valueOf(board[a]) - valueOf(board[b]));

  /** What a side wins by capturing on a square, if both sides capture back with their cheapest pieces. */
  function exchange(board, target, side) {
    const [from] = attackersOf(board, target, side);
    if (from === undefined || !board[target]) return 0;
    const next = [...board];
    next[target] = board[from];
    next[from] = null;
    if (kindOf(board[from]) === 'k' && attackersOf(next, target, engine.other(side)).length) return 0;
    return Math.max(0, valueOf(board[target]) - exchange(next, target, engine.other(side)));
  }

  /** The pieces of a side that the other side could win now. */
  const loosePieces = (board, side) =>
    piecesOf(board, side).filter((square) => kindOf(board[square]) !== 'k')
      .map((square) => ({ square, loss: exchange(board, square, engine.other(side)) }))
      .filter(({ loss }) => loss >= 1).sort((a, b) => b.loss - a.loss);

  /** Pieces of a side that attack two or more things worth winning, from a safe square. */
  function forks(board, side) {
    const enemy = engine.other(side);
    return piecesOf(board, side).flatMap((from) => {
      if (exchange(board, from, enemy) > 0) return [];
      const targets = reach(board, from).filter((at) => {
        if (!board[at] || engine.colour(board[at]) !== enemy) return false;
        return kindOf(board[at]) === 'k' || valueOf(board[at]) > valueOf(board[from]) || (valueOf(board[at]) >= 3 && !attackersOf(board, at, enemy).length);
      });
      return targets.length > 1 ? [{ from, targets }] : [];
    });
  }

  /** Enemy pieces that cannot leave a line without losing something bigger behind them. */
  function pins(board, side) {
    const enemy = engine.other(side);
    return piecesOf(board, side).flatMap((from) => (raysOf(kindOf(board[from])) ?? []).flatMap((d) => {
      const met = [];
      for (let at = step(from, d); at >= 0 && met.length < 2; at = step(at, d)) if (board[at]) met.push(at);
      if (met.length < 2 || met.some((at) => engine.colour(board[at]) !== enemy)) return [];
      const [pinned, behind] = met;
      const worth = kindOf(board[pinned]) !== 'p' && kindOf(board[pinned]) !== 'k' && valueOf(board[behind]) > valueOf(board[pinned]) && valueOf(board[behind]) > valueOf(board[from]);
      return worth ? [{ from, pinned, behind }] : [];
    }));
  }

  /** Short sentences about a position, from the side of the user. */
  function tactics({ board }, user) {
    const lines = [];
    for (const side of [user, engine.other(user)]) {
      const [own, their] = side === user ? ['Your', 'the opponent'] : ['The opponent’s', 'you'];
      const rival = engine.other(side);
      for (const { square, loss } of loosePieces(board, side).slice(0, 2)) {
        const by = attackersOf(board, square, rival)[0];
        lines.push(`${own} ${called(board, square)} can be won by ${side === user ? 'the' : 'your'} ${called(board, by)}${loss < valueOf(board[square]) ? ', in an exchange' : ''}.`);
      }
      for (const { from, targets } of forks(board, rival).slice(0, 1)) {
        lines.push(`${side === user ? 'The opponent’s' : 'Your'} ${called(board, from)} attacks ${targets.map((at) => `the ${called(board, at)}`).join(' and ')} at once.`);
      }
      for (const { pinned, behind } of pins(board, rival).slice(0, 1)) {
        lines.push(`${own} ${called(board, pinned)} is pinned by ${their}: the ${called(board, behind)} is behind it.`);
      }
    }
    return lines;
  }

  /** What each side has captured, and who is ahead in material, in pawns for White. */
  function material(board) {
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const count = (piece) => board.filter((other) => other === piece).length;
    const taken = { w: [], b: [] }; // by the side that captured
    let lead = 0;
    for (const kind of 'qrbnp') {
      const [white, black] = [count(kind.toUpperCase()), count(kind)];
      lead += (white - black) * VALUE[kind];
      for (let i = black; i < start[kind]; i++) taken.w.push(kind);
      for (let i = white; i < start[kind]; i++) taken.b.push(kind.toUpperCase());
    }
    return { taken, lead };
  }

  /** The chance to win for White in percent, from a score in hundredths of a pawn. */
  const chance = (score) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, score)))) - 1);
  const isMate = (score) => Math.abs(score) > 90000;

  /** How good a move was: best, good, inaccuracy, mistake, blunder, missed_mate or forced.
      Before and after are what an engine thinks, with scores for White. */
  function grade(before, after, move, side, legalCount) {
    if (!before || !after) return null;
    const sign = side === 'w' ? 1 : -1;
    const [best, now] = [before.score * sign, after.score * sign];
    const drop = Math.max(0, (chance(before.score) - chance(after.score)) * sign);
    const label = legalCount === 1 ? 'forced'
      : move === before.lines[0]?.move ? 'best'
        : isMate(best) && best > 0 && !(isMate(now) && now > 0) ? 'missed_mate'
          : drop >= 20 ? 'blunder' : drop >= 13 ? 'mistake' : drop >= 7 ? 'inaccuracy' : 'good';
    return { label, drop: Math.round(drop) };
  }

  /** A score as people write it: +1.3, or M3 for mate in three. From White's side. */
  function writeScore(score) {
    if (isMate(score)) return `${score > 0 ? '' : '-'}M${Math.max(1, Math.ceil((100000 - Math.abs(score)) / 2))}`;
    return `${score >= 0 ? '+' : '-'}${(Math.abs(score) / 100).toFixed(1)}`;
  }

  return { NAMES, VALUE, attackersOf, exchange, loosePieces, forks, pins, tactics, material, chance, isMate, grade, writeScore };
})();
