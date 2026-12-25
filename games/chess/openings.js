// Openings to learn, and the names of the ones that a game goes through.
globalThis.ChessOpenings = (() => {
  const engine = globalThis.ChessEngine;
  // Name, the side to learn it with, the moves, and the idea behind them.
  const LIST = [
    ['Italian Game', 'w', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6', 'Aim the bishop at f7, castle early, and prepare to take the middle with d4.'],
    ['Ruy Lopez', 'w', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6', 'Press the knight that protects e5, castle, and build slowly.'],
    ['Scotch Game', 'w', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6', 'Open the middle at once and get free lines for the pieces.'],
    ['Queen’s Gambit Declined', 'w', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O', 'Offer the c-pawn to pull Black away from the middle.'],
    ['London System', 'w', 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6', 'The same calm setup against almost anything: bishop out first, then a solid triangle of pawns.'],
    ['King’s Indian Attack', 'w', 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O', 'King safe first, and then push e4.'],
    ['Sicilian Defence', 'b', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', 'Fight for d4 from the side, and get a half-open c-file.'],
    ['French Defence', 'b', 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7', 'A solid chain of pawns. Attack White’s middle with c5 later.'],
    ['Caro-Kann Defence', 'b', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6', 'Challenge the middle and get the light bishop out before e6.'],
    ['King’s Indian Defence', 'b', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O', 'Let White take the middle, castle, and then strike at it.'],
    ['Slav Defence', 'b', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5', 'Hold d5 with a pawn and keep the light bishop free.'],
    ['Scandinavian Defence', 'b', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6', 'Meet e4 head on, with an easy plan to learn.'],
  ].map(([name, side, text, idea]) => {
    const moves = [];
    for (const san of text.split(' ')) moves.push(engine.uci(engine.parseMove(engine.replay(moves).position, san)));
    return { id: name.toLowerCase().replace(/[^a-z]+/g, '_'), name, side, moves, idea, san: text };
  });

  /** The opening that a game follows for at least three moves, by the longest shared start. */
  function nameOf(moves) {
    let best = null;
    let length = 2;
    for (const opening of LIST) {
      let same = 0;
      while (same < moves.length && moves[same] === opening.moves[same]) same++;
      if (same > length) [best, length] = [opening, same];
    }
    return best?.name ?? '';
  }

  const find = (text) => LIST.find(({ id, name }) => id === text || name.toLowerCase().replace(/[^a-z]+/g, ' ').includes(String(text).toLowerCase().replace(/[^a-z]+/g, ' ').trim()));
  return { LIST, nameOf, find };
})();
