// Understands moves that are said aloud, such as "knight to f3", and says written moves such as Nf3+.
// Speech recognition often writes a letter or number as a word ("see four"), so those count too.
globalThis.ChessSpoken = (() => {
  const engine = globalThis.ChessEngine;
  const lookup = (groups) => new Map(Object.entries(groups).flatMap(([value, words]) => words.split(' ').map((word) => [word, value])));
  const PIECES = lookup({ p: 'pawn pawns pond prawn', n: 'knight knights night nights horse', b: 'bishop bishops', r: 'rook rooks rock brook', q: 'queen queens', k: 'king' });
  const FILES = lookup({
    a: 'a ay hey alpha alfa', b: 'b be bee bravo', c: 'c see sea charlie', d: 'd dee delta',
    e: 'e he echo', f: 'f ef eff foxtrot', g: 'g gee golf', h: 'h aitch age hotel',
  });
  const RANKS = lookup({ 1: '1 one won', 2: '2 two to too', 3: '3 three tree free', 4: '4 four for fore', 5: '5 five', 6: '6 six', 7: '7 seven', 8: '8 eight ate' });
  const TAKES = /^(x|takes?|taking|captures?|eats?)$/;
  // Someone who asks about a move does not want to play it.
  const QUESTION = /\?|\b(should|why|what|whats|how|could|can|would|is|are|do|does|did|if|think|best|help|explain|hint|not|dont|maybe|perhaps|lets|wonder|thinking|like|instead)\b/;

  // Words that may stand around a move. Any other word means that the user is talking, not moving.
  const SMALL = /^(the|a|an|to|on|at|with|by|and|then|now|ok|okay|please|play|move|moves|go|goes|my|i|ill|im|want|side|from|promote|promotes|promoting|becomes|into|square|check|checkmate|mate)$/;

  /** Turns the words into a list of pieces, squares, files, ranks and "takes". Returns null if other words are left. */
  function read(words) {
    const isSquare = (i) => /^[a-h][1-8]$/.test(words[i] ?? '') || (FILES.has(words[i]) && RANKS.has(words[i + 1]));
    const parts = [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const next = words[i + 1];
      const add = (type, value) => parts.push({ type, value });
      if (PIECES.has(word)) add('piece', PIECES.get(word));
      else if (TAKES.test(word)) add('takes');
      else if (/^[a-h][1-8]$/.test(word)) add('square', word);
      // In "knight b to d2", the "to" is not a number.
      else if (FILES.has(word) && RANKS.has(next) && !(/^too?$/.test(next) && isSquare(i + 2))) {
        add('square', FILES.get(word) + RANKS.get(next));
        i++;
      } else if (/^[a-h]$/.test(word) && (TAKES.test(next ?? '') || /^too?$/.test(next ?? '') || isSquare(i + 1))) add('file', word);
      else if (/^[1-8]$/.test(word)) add('rank', word);
      else if (!SMALL.test(word)) return null;
    }
    return parts;
  }

  /** Finds what the words mean on this board. Returns { move }, { choices } if more than one move fits,
      { impossible: true } for a move that is not legal, or null when the words are not a move. */
  function parse(position, text) {
    const written = engine.parseMove(position, text);
    if (written) return { move: written };
    const plain = text.toLowerCase().replace(/[’']/g, '');
    if (QUESTION.test(plain)) return null;
    const words = plain
      .replace(/\bbefore\b/g, 'b4')
      .replace(/([a-h][1-8])(?=[a-h][1-8])/g, '$1 ')
      .replace(/\b([nrqk])(x?)([a-h][1-8])\b/g, (_, piece, takes, square) => `${{ n: 'knight', r: 'rook', q: 'queen', k: 'king' }[piece]} ${takes} ${square}`)
      .replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
    if (words.length > 9) return null;

    const legal = engine.legalMoves(position);
    const kindOf = (move) => position.board[move.from].toLowerCase();
    const isCastling = (move) => kindOf(move) === 'k' && Math.abs(move.to - move.from) === 2;
    const castling = words.filter((word) => !/^(castles?|castling|queens?|queenside|long|kings?|kingside|short|side|s)$/.test(word));
    if (castling.length < words.length && /\bcast(le|les|ling)\b/.test(words.join(' ')) && castling.every((word) => SMALL.test(word))) {
      const long = words.some((word) => /^(queens?|queenside|long)$/.test(word));
      const short = words.some((word) => /^(kings?|kingside|short)$/.test(word));
      return decide(legal.filter((move) => isCastling(move) && (long ? move.to < move.from : !short || move.to > move.from)));
    }

    const parts = read(words);
    if (!parts) return null;
    const squares = parts.filter(({ type }) => type === 'square').map(({ value }) => value);

    const end = parts.findLastIndex(({ type }) => type === 'square');
    const before = end < 0 ? parts : parts.slice(0, end);
    const takes = before.findIndex(({ type }) => type === 'takes');
    const pieceIn = (list) => list.find(({ type }) => type === 'piece')?.value;
    const mover = pieceIn(takes < 0 ? before : before.slice(0, takes));
    const victim = takes < 0 ? undefined : pieceIn(before.slice(takes));
    const hint = (type) => before.find((part) => part.type === type)?.value;
    const [file, rank] = [hint('file'), hint('rank')];
    const from = squares.length > 1 ? squares[0] : undefined;
    const to = squares.at(-1);
    if (!to && (takes < 0 || !(mover || file))) return null;

    let found = legal.filter((move) => {
      const start = engine.name(move.from);
      const target = position.board[move.to]?.toLowerCase() ?? (kindOf(move) === 'p' && move.to === position.ep ? 'p' : undefined);
      return (!to || engine.name(move.to) === to) && (!from || start === from) && (!mover || kindOf(move) === mover) &&
        (!file || start[0] === file) && (!rank || start[1] === rank) && (takes < 0 || (target && (!victim || target === victim)));
    });
    // A square alone means a pawn, as in written chess.
    if (!mover && !from && found.some((move) => kindOf(move) === 'p')) found = found.filter((move) => kindOf(move) === 'p');
    if (found.some(({ promo }) => promo)) {
      const promo = (end < 0 ? undefined : pieceIn(parts.slice(end))) ?? 'q';
      found = found.filter((move) => !move.promo || move.promo === promo);
    }
    return decide(found);

    function decide(moves) {
      if (!moves.length) return { impossible: true };
      return moves.length === 1 ? { move: moves[0] } : { choices: moves.slice(0, 3).map((move) => say(engine.toSan(position, move, legal))) };
    }
  }

  const ORDER = { first: 0, one: 0, 1: 0, best: 0, second: 1, two: 1, 2: 1, third: 2, three: 2, 3: 2 };

  /** Finds a wish that the board can fulfil by itself: { undo }, { new_game }, { sleep } or { idea: 0 }, the first arrow. */
  function wish(text) {
    const words = text.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    if (/^(please )?(undo|undo (that|it|my move|the move)|go back|take (that|it) back|take back( my| the| that)?( last)?( move)?)( please)?$/.test(words)) return { undo: true };
    if (/^(please )?(start |play )?(a )?new game( please)?$/.test(words)) return { new_game: true };
    if (/^(stop listening|close your eye|go to sleep)$/.test(words)) return { sleep: true };
    const idea = /^(?:ok |okay )?(?:play|do|take|choose|go with|lets play|lets do)? ?(?:the |idea |number |arrow )*(first|second|third|best|one|two|three|[123])(?: one| idea| move| arrow)?$/.exec(words);
    if (idea) return { idea: ORDER[idea[1]] };
    return /^(ok |okay )?(play|do) (it|that|that one|this)$/.test(words) ? { idea: 0 } : null;
  }

  const NAMES = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

  /** The words for a written move: "Nxf6+" becomes "Knight takes F 6, check". */
  function say(san) {
    const ending = san.endsWith('#') ? ', checkmate' : san.endsWith('+') ? ', check' : '';
    const clean = san.replace(/[+#]$/, '');
    if (clean.startsWith('O-O')) return (clean === 'O-O' ? 'Castles king side' : 'Castles queen side') + ending;
    const [, piece, hint, takes, square, promo] = /^([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(?:=([QRBN]))?$/.exec(clean);
    const spell = (text) => [...text.toUpperCase()].join(' ');
    const words = [piece && NAMES[piece], hint && spell(hint), takes ? 'takes' : hint && 'to', spell(square), promo && `becomes a ${NAMES[promo]}`].filter(Boolean).join(' ');
    return words[0].toUpperCase() + words.slice(1) + ending;
  }

  return { parse, say, wish };
})();
