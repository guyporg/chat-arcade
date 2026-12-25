// The small engine behind the same two questions that Stockfish answers: what do you think, and what do you play?
// The page uses it when there is no chat, and the server when Stockfish does not work.
globalThis.ChessBrain = (() => {
  const engine = globalThis.ChessEngine;
  const bot = globalThis.ChessBot;

  /** { score, lines: [{ move, score, line }], name }, with scores for White. */
  async function analyse(position) {
    const sign = position.turn === 'w' ? 1 : -1;
    const lines = (await bot.rank(position, { time: 400 })).slice(0, 3).map(({ move, score }) => ({ move: engine.uci(move), score: score * sign, line: [engine.uci(move)] }));
    return { score: lines[0].score, lines, name: 'a small engine' };
  }

  // How far a move may be from the best one, in hundredths of a pawn, and how far ahead it looks.
  const LEVELS = { 1: { slack: 220, depth: 1 }, 2: { slack: 90, depth: 2 }, 3: { slack: 40, depth: 2 }, 4: { slack: 25, depth: 3 } };

  async function choose(position, level) {
    const { slack, depth } = LEVELS[level] ?? { slack: 5, depth: 4 };
    const ranked = await bot.rank(position, { time: 400, exact: 8, maxDepth: depth });
    const good = ranked.slice(0, 8).filter(({ score }) => score >= ranked[0].score - slack);
    return engine.uci(good[Math.floor(Math.random() * good.length)].move);
  }

  return { analyse, choose };
})();
