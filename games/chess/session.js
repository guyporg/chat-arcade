// What a board may ask of a match, and what it gets to draw. The server uses this for a board in a chat, and the page
// uses it by itself when there is no chat. A seat is { match, friend }: a friend sits on the other side of the match.
globalThis.ChessSession = (() => {
  const engine = globalThis.ChessEngine;
  const openings = globalThis.ChessOpenings;
  const puzzles = globalThis.ChessPuzzles;
  const { SIDES, MODES, STYLES, SPEEDS, LEVELS } = globalThis.ChessMatch;
  const opposite = engine.other;
  const userOf = ({ match, friend }) => (friend ? opposite(match.user) : match.user);
  const who = ({ friend }, by) => (friend ? { user: 'friend', friend: 'user' }[by] ?? by : by);

  const REASONS = {
    stale: 'The game has moved on since that version, so nothing was changed. Look at the state and try again.',
    over: 'The game is over, so nothing was played.',
    illegal: 'That is not a legal move here, so nothing was played.',
    not_your_turn: 'It is not that side’s turn, so nothing was played.',
  };

  // ---- Practice ----
  const today = () => Math.floor(Date.now() / 86400000);

  function practise(match, { kind, opening }) {
    if (kind === 'what_if') {
      match.practise({ kind, title: 'What if', text: 'Try moves for both sides. The game waits.', fen: engine.toFen(match.game.position) });
      return 'A board to try moves on is open. Use chess_move for either side, and chess_control with leave_practice to go back.';
    }
    if (kind === 'opening') {
      const found = openings.find(opening ?? '') ?? openings.LIST[Math.floor(Math.random() * openings.LIST.length)];
      match.practise({ kind, title: found.name, text: found.idea, user: found.side, line: found.moves });
      return `The ${found.name} is open. The user plays ${SIDES[found.side]}. The line is ${found.san}. The idea: ${found.idea} Let them find the moves, and help when they ask.`;
    }
    const own = match.profile?.puzzles ?? [];
    const pool = kind === 'my_mistakes' ? own : puzzles;
    if (!pool.length) return null;
    const puzzle = pool[kind === 'daily' ? today() % pool.length : Math.floor(Math.random() * pool.length)];
    const user = engine.fromFen(puzzle.fen).turn;
    const title = { daily: 'Today’s puzzle', my_mistakes: 'From your own game' }[kind] ?? 'Puzzle';
    const text = `${puzzle.theme}. ${SIDES[user]} to move.`;
    match.practise({ kind, title, text, fen: puzzle.fen, user, line: puzzle.line });
    return `${title}: ${text} The answer is ${puzzle.line[0]}. Do not tell it. Give a hint when the user asks.`;
  }

  // ---- The board ----
  /** The user's own puzzles and numbers live in their browser. The board sends them, so take only what is expected. */
  function cleanProfile({ puzzles: list, stats }) {
    const own = (Array.isArray(list) ? list : []).slice(0, 30).filter(({ fen, line }) => {
      try {
        return typeof fen === 'string' && fen.length < 100 && Array.isArray(line) && line.length === 1 && !!engine.replay(line, fen);
      } catch {
        return false;
      }
    }).map(({ fen, line }) => ({ fen, line, theme: 'Find the better move' }));
    const text = JSON.stringify(stats ?? null);
    return { puzzles: own, stats: text.length < 2000 ? JSON.parse(text) : null };
  }

  /** Does what the user did on the board. Returns a problem, or nothing. */
  async function apply(seat, { id, type, version, ...rest }) {
    const { match, friend } = seat;
    const own = match.mode === 'friend';
    const does = {
      move: () => match.move(String(rest.move), friend ? 'friend' : 'user', { version, request: id }),
      undo: () => (own ? { ok: false, error: 'There is no undo against a friend.' } : match.undo()),
      new_game: () => match.restart(friend ? opposite(rest.side ?? userOf(seat)) : rest.side ?? match.user),
      set: () => {
        if (friend) return { ok: false, error: 'Your friend chooses this.' };
        const { mode, level, style, adaptive } = rest;
        return match.set({ ...(MODES.includes(mode) && { mode }), ...(LEVELS[level - 1] && { level }), ...(STYLES.includes(style) && { style }), ...(typeof adaptive === 'boolean' && { adaptive }) });
      },
      autoplay: () => (own ? { ok: false, error: 'Not against a friend.' } : match.play({ turns: Number.isInteger(rest.turns) ? rest.turns : null, speed: SPEEDS[rest.speed] ? rest.speed : 'normal' })),
      pause: () => match.pause(true),
      resume: () => match.pause(false),
      stop: () => match.stopAuto(),
      speed: () => (SPEEDS[rest.speed] ? match.speed(rest.speed) : { ok: false }),
      practice: () => (practise(match, { kind: String(rest.kind), opening: rest.opening }) ? { ok: true } : { ok: false, error: 'No puzzles from your own games yet. Finish a game first.' }),
      leave_practice: () => match.leavePractice(),
      look: async () => { await match.lookAtPractice(); return { ok: true }; },
      ask: () => { match.ask(); return { ok: true }; },
      review: async () => {
        const found = await match.review();
        match.lastReview = found && { ...found, round: match.round, count: match.moves.length };
        match.touch();
        return { ok: true };
      },
    }[type];
    if (!does) return 'The board asked for something unknown.';
    const done = await does();
    return done.ok ? '' : REASONS[done.error] ?? done.error ?? '';
  }

  /** Everything that the board draws. */
  function viewOf(seat) {
    const { match, friend } = seat;
    const { practice } = match;
    const over = !!match.game.result;
    return {
      rev: match.rev, version: match.version, round: match.round, mode: match.mode, user: userOf(seat), level: match.level, adaptive: match.adaptive, style: match.style, friend,
      moves: match.moves, by: match.by.map((by) => who(seat, by)), actor: match.actor && who(seat, match.actor),
      scores: match.mode === 'friend' && !over ? [] : match.scores, best: match.mode === 'friend' && !over ? [] : match.analysis?.lines.map(({ move }) => move) ?? [],
      auto: match.auto && { side: match.auto.side, paused: match.auto.paused, done: match.auto.done, why: match.auto.why, left: match.auto.left, speed: match.auto.speed },
      grade: match.moves.length && !(match.mode === 'friend' && !over) ? match.gradeOf(match.moves.length - 1) : null,
    userGrade: match.moves.length > 1 && match.by.at(-1) !== 'user' && match.by.at(-2) === 'user' && match.mode !== 'friend' ? match.gradeOf(match.moves.length - 2) : null,
    note: match.note, noteId: match.noteId, ideas: match.ideas, threats: match.threats,
      practice: practice && {
        kind: practice.kind, title: practice.title, text: practice.text, fen: practice.fen, user: practice.user, moves: practice.moves, status: practice.status, tries: practice.tries, free: !practice.line,
        hint: practice.line?.[practice.moves.length] ?? null, score: practice.analysis?.score ?? null, best: practice.analysis?.lines.map(({ move }) => move) ?? [],
      },
      review: match.lastReview?.round === match.round && match.lastReview.count === match.moves.length ? match.lastReview : null,
      waiting: match.waiting > 0, code: match.code ?? '', saved: match.save(),
    };
  }

  return { REASONS, practise, viewOf, apply, cleanProfile, userOf, who };
})();
