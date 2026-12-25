// The server side of chess. The user plays against a small engine, and the assistant is the user's coach.
//
// The assistant only talks, best in the voice conversation of its own app, which listens and speaks on the user's plan.
// So no call here waits: coach_chess plays the user's spoken move, lets the engine answer, draws ideas on the board and
// returns at once. A waiting call would keep a voice conversation silent.
//
// If the user asks to play against the chat itself, the assistant stays at the board instead: each call plays a move
// and then waits for the user's answer, so a whole game fits in one turn of the chat.
//
// Games live in memory. If the server restarts, an open board sends its game again, so nothing is lost.
import { z } from 'zod';
import './engine.js';
import './spoken.js';
import './bot.js';

const engine = globalThis.ChessEngine;
const spoken = globalThis.ChessSpoken;
const bot = globalThis.ChessBot;
const SIDES = { w: 'White', b: 'Black' };
const MAX_MATCHES = 2000;
const SECOND = 1000;

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = {
  board: 3 * SECOND, // for the board to appear, before the game starts without it
  hold: 50 * SECOND, // one waiting tool call, for apps that stop a call after a minute
  holdClaude: 60 * SECOND, // short enough that a request in the chat, such as a new game, is soon heard
  connect: 25 * SECOND, // for the board to appear, for a player who waits
  away: 10 * 60 * SECOND, // for the user to move
  rematch: 2 * 60 * SECOND, // for a new game after the last one ended
  thinking: 60 * SECOND, // for the assistant to come back with a move
};

const matches = new Map();

const newCoach = () => ({ briefed: false, say: '', sayId: 0, ideas: [], threats: [], analysis: null, lastBest: undefined, told: 0, toldRound: 0 });

function getMatch(id) {
  let match = matches.get(id);
  if (!match) {
    match = {
      round: -1, user: 'w', moves: [], // round -1 means that no board has sent this game yet
      coach: newCoach(), // null while the user plays against the assistant itself
      opened: false, // whether this server opened the game, and so knows that the assistant is the coach
      voice: false, // whether the assistant said that it is in a voice conversation
      replying: null,
      bubble: '', bubbleId: 0, activeAt: Date.now(), heardAt: 0, waiting: 0, overTold: -1, wake: new Set(), // against the assistant
    };
    if (matches.size >= MAX_MATCHES) matches.delete(matches.keys().next().value);
  }
  matches.delete(id);
  matches.set(id, match); // most recent last
  return match;
}

/** After a server restart, only the board knows who the assistant is. */
const isCoach = (match) => !!match.coach && (match.opened || match.round >= 0);

function changed(match) {
  match.activeAt = Date.now();
  for (const wake of match.wake) wake();
}

/** Resolves when the match changes, the time is up or the request is cancelled. */
const nextChange = (match, time, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      match.wake.delete(done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, time);
    match.wake.add(done);
    signal?.addEventListener('abort', done);
  });

const extendsGame = (longer, shorter) => longer.length >= shorter.length && shorter.every((move, i) => move === longer[i]);
const arrowsOf = (list) => list.map((arrow) => arrow.toLowerCase()).filter((arrow) => /^([a-h][1-8]){2}$/.test(arrow));
const keyOf = ({ round, moves }) => `${round}:${moves.length}`;

function describe({ user, moves }, coach = false) {
  const { position, legal, san, check } = engine.replay(moves);
  const rows = [];
  for (let r = 7; r >= 0; r--) rows.push(`${r + 1} ${position.board.slice(r * 8, r * 8 + 8).map((piece) => piece ?? '.').join(' ')}`);
  return [
    coach
      ? `The user plays ${SIDES[user]}.${check ? ` ${SIDES[position.turn]} is in check.` : ''}`
      : `You play ${SIDES[engine.other(user)]}.${check ? ' You are in check.' : ''}`,
    `Moves so far: ${san.map((move, i) => (i % 2 ? move : `${i / 2 + 1}. ${move}`)).join(' ') || 'none'}`,
    `FEN: ${engine.toFen(position)}`,
    ...rows,
    '  a b c d e f g h',
    `${position.turn === user ? "The user's" : 'Your'} legal moves: ${legal.map((move) => engine.toSan(position, move, legal)).join(', ')}`,
  ].join('\n');
}

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
const KEEP_QUIET = 'Do not write in the chat between moves.';

const pawns = (score) => (Math.abs(score) > 90000 ? (score > 0 ? 'wins by force' : 'gets mated') : `${score >= 0 ? '+' : ''}${(score / 100).toFixed(1)}`);

/** What the board's engine thinks, so that the coach does not have to guess. The board sent it, so check it. */
function describeIdeas(match) {
  const { analysis } = match.coach;
  if (analysis?.key !== keyOf(match)) return '';
  const { position, legal } = engine.replay(match.moves);
  const list = analysis.list.flatMap(({ move, score }) => {
    const found = legal.find((other) => engine.uci(other) === move);
    return found ? [`${engine.toSan(position, found, legal)} (${pawns(score)})`] : [];
  });
  if (!list.length) return '';
  const now = analysis.list[0].score;
  const change = analysis.before === undefined ? '' : ` Before the user's last move the best was ${pawns(analysis.before)}${analysis.before - now > 120 ? ', so that move lost something: explain kindly what happened' : ''}.`;
  return `\nIdeas from a small engine that looks a few moves ahead (in pawns, plus is good for the user): ${list.join(', ')}.${change}`;
}

// ---- The coach and the engine ---------------------------------------------
const coachBrief = (id) =>
  `You are the user's chess coach in match ${id}. A chess engine plays against the user, so never play the other side yourself. ` +
  `When the user says a move, call coach_chess with match_id "${id}" and "play": the result has the engine's answer at once. Tell the user that answer, add one short idea, then stop and let them talk. ` +
  `When they ask for help, or moved a piece by hand, call coach_chess with match_id "${id}" to see the board. ` +
  'To show moves on the board, call it with "ideas" or "threats" first, and then talk about them. For undo, a new game or another side, call control_game. ' +
  'Be warm and brief, teach the idea behind a move, and say moves in words, such as "knight to f3". ';
const SUGGEST_VOICE =
  'If you are not in a voice conversation with the user now, suggest in one short sentence that they start Voice in this chat, with the voice button next to the message box, to talk with you while they play.';

/** Lets the engine play the other side, and work out ideas for the coach. */
function replyAsEngine(match) {
  match.replying ??= (async () => {
    await null; // so that the end below never comes before the promise is kept
    try {
      while (match.coach && match.round >= 0) {
        const { coach, moves } = match;
        const { position, result } = engine.replay(moves);
        const key = keyOf(match);
        if (result) return;
        if (position.turn === match.user) {
          if (coach.analysis?.key === key) return;
          const list = (await bot.rank(position, { time: 300 })).slice(0, 3).map(({ move, score }) => ({ move: engine.uci(move), score }));
          if (match.moves !== moves || match.coach !== coach) continue;
          const before = moves.length > 1 ? coach.lastBest : undefined;
          Object.assign(coach, { analysis: { key, ...(before !== undefined && { before }), list }, lastBest: list[0].score });
          return;
        }
        const move = await bot.choose(position);
        if (match.moves !== moves || match.coach !== coach) continue;
        match.moves = [...moves, engine.uci(move)];
        changed(match);
      }
    } finally {
      match.replying = null;
    }
  })();
  return match.replying;
}

/** One turn of the coach. It never waits for the user. */
async function coachTurn(match, id, { say = '', ideas = [], threats = [], play }) {
  for (let time = 0; match.round < 0 && time < limits.board; time += 100) await new Promise((resolve) => setTimeout(resolve, 100));
  if (match.round < 0) match.round = 0; // the game can start without a board, which catches up later
  await replyAsEngine(match);
  const { coach } = match;
  if (!coach) return text(`The user plays against you now. Call wait_for_chess_move with match ${id}.`);
  const { position, result, san: before } = engine.replay(match.moves);
  const refuse = (reason) => text(`${reason}\n${describe(match, true)}${describeIdeas(match)}`, { isError: true });

  // What happened on the board since the coach last looked, such as moves by hand.
  let news = '';
  if (coach.toldRound !== match.round) news = before.length ? 'The user took a move back or started again. ' : 'A new game has started. ';
  else if (before.length > coach.told) news = `Since you last looked: ${before.slice(coach.told).map((san, i) => `${(coach.told + i) % 2 === (match.user === 'w' ? 0 : 1) ? 'the user played' : 'the engine played'} ${spoken.say(san)}`).join(', ')}. `;

  if (play) {
    if (result) return refuse('The game is over, so no move was played. For another game, call control_game with new_game.');
    const written = engine.parseMove(position, play);
    const { move, choices } = written ? { move: written } : spoken.parse(position, play) ?? {};
    if (choices) return refuse(`More than one move fits "${play}". Ask the user which one they mean: ${choices.join(', or ')}.`);
    if (!move) return refuse(`"${play}" is not a legal move for the user, so nothing was played. Tell them kindly why, or ask again.`);
    match.moves = [...match.moves, engine.uci(move)];
    Object.assign(coach, { ideas: [], threats: [] });
    changed(match);
    await replyAsEngine(match);
    const { san } = engine.replay(match.moves);
    const answer = san[before.length + 1];
    news += `The user played ${spoken.say(san[before.length])}. ${answer ? `The engine answered: ${spoken.say(answer)}. Tell the user this move. ` : ''}`;
  }
  const now = engine.replay(match.moves);
  const shown = [];
  for (const idea of ideas) {
    const found = engine.parseMove(now.position, idea);
    if (!found || now.result || now.position.turn !== match.user) return refuse(`${news}"${idea}" is not a legal move for the user now, so no ideas are shown.`);
    shown.push(engine.uci(found));
  }
  const words = say.trim().slice(0, 300);
  if (words) Object.assign(coach, { say: words, sayId: coach.sayId + 1 });
  if (words || shown.length || threats.length) Object.assign(coach, { ideas: shown, threats: arrowsOf(threats) });
  if (shown.length || threats.length) news += 'The arrows are on the board. ';
  Object.assign(coach, { told: now.san.length, toldRound: match.round });
  if (now.result) {
    const outcome = !now.result.winner ? 'It is a draw' : now.result.winner === match.user ? 'The user won' : 'The engine won';
    return text(`${news}The game is over. ${outcome} by ${now.result.reason}. Tell the user, say something kind and name one thing to learn.\nMoves: ${now.san.join(' ')}`);
  }
  const brief = coach.briefed ? 'Answer in one or two short sentences, then let the user talk.' : coachBrief(id);
  coach.briefed = true;
  return text(`${news}It is the user's turn. ${brief}\n${describe(match, true)}${describeIdeas(match)}`);
}

// ---- The assistant as the opponent ----------------------------------------
/** Waits at the board until the assistant has something to do. */
async function waitAtBoard(match, id, ctx) {
  const claude = /claude|anthropic/i.test(ctx.http?.req?.headers.get('user-agent') ?? '');
  const signal = ctx.mcpReq?.signal;
  const started = Date.now();
  const stop = started + (claude ? limits.holdClaude : limits.hold);
  match.waiting++;
  try {
    while (!signal?.aborted) {
      if (isCoach(match)) return text(coachBrief(id));
      const now = Date.now();
      const { position, result, san } = engine.replay(match.moves);
      const seen = match.round >= 0;
      if (result && match.overTold !== match.round) {
        match.overTold = match.round;
        const outcome = !result.winner ? 'It is a draw' : result.winner === match.user ? 'The user won' : 'You won';
        return text(`${san.at(-1)}. The game is over. ${outcome} by ${result.reason}. Call wait_for_chess_move once more in case the user starts a new game. ${KEEP_QUIET}`);
      }
      if (seen && !result && position.turn !== match.user) {
        return text(`${san.length ? `The user played ${san.at(-1)}.` : 'A new game. You start.'} It is your turn: call play_chess_move. ${KEEP_QUIET}\n${describe(match)}`);
      }
      const giveUp = seen ? match.activeAt + (result ? limits.rematch : limits.away) : started + limits.connect;
      if (now >= giveUp) {
        match.heardAt = 0;
        return text(
          seen
            ? 'The user has not moved for a while. End your turn now with one short sentence. The board has a button to call you back.'
            : 'The board has not appeared yet. End your turn now with one short sentence. The board will call you when the user has moved.',
        );
      }
      if (now >= stop) return text(`The user is still thinking. Call wait_for_chess_move again now. ${KEEP_QUIET}`);
      await nextChange(match, Math.min(giveUp, stop) - now, signal);
    }
    return text('Cancelled.');
  } finally {
    match.waiting--;
    if (signal?.aborted) match.heardAt = 0;
    else if (match.heardAt) match.heardAt = Date.now();
  }
}

/** Called when the game is opened. The id links this board to the assistant. */
export function open(match_id) {
  const match = getMatch(match_id);
  match.opened = true;
  match.coach.briefed = true;
  return {
    data: { match_id },
    text:
      `The chess board is open, and the user can move now. ${coachBrief(match_id)}${SUGGEST_VOICE} ` +
      'Only if the user clearly asked to play against you yourself, call control_game with play_against_chat instead.',
  };
}

export function register(server) {
  const matchId = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from get_game_widget or from the board.');

  server.registerTool(
    'coach_chess',
    {
      title: 'Coach the user at the chess board',
      description:
        "Be the user's chess coach while an engine plays against them. Plays the move that the user says, shows ideas and threats as arrows, and returns at once with the engine's answer, " +
        'the board and ideas. Call it whenever the user says a move, asks for help or moved by hand, and then answer them yourself. It suits a live voice conversation.',
      inputSchema: z.object({
        match_id: matchId,
        play: z.string().max(60).optional().describe('The move that the user said, such as "Nf3" or "knight to f3". Only a move that they asked for.'),
        ideas: z.array(z.string().max(10)).max(3).optional().describe('Up to three legal moves for the user to show as numbered arrows, best first, such as ["Nf3", "d4"].'),
        threats: z.array(z.string().max(10)).max(3).optional().describe('Up to three dangers to show as red arrows, from square to square, such as ["h4e1"].'),
        say: z.string().max(400).optional().describe('A short note to show next to the eye on the board, such as the idea you are about to explain. It is not read aloud.'),
        voice: z.boolean().optional().describe('True if you are in a live voice conversation with the user.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, say, ideas, threats, play, voice }) => {
      const match = getMatch(match_id);
      if (voice !== undefined) match.voice = voice;
      if (!match.coach) return text('The user plays against you. If they want a coach instead, call control_game with coach_on.', { isError: true });
      return coachTurn(match, match_id, { say, ideas, threats, play });
    },
  );

  server.registerTool(
    'play_chess_move',
    {
      title: 'Play a chess move',
      description:
        "Only when the user plays against you yourself: play your own move, then wait at the board for the user's answer. " +
        'The result gives the user\'s next move, so call this again and again until the game ends. ' +
        'Choose good moves yourself. Talk to the user only through "bubble", never with chat text between moves.',
      inputSchema: z.object({
        match_id: matchId,
        move: z.string().max(10).describe('Your move, such as "Nf6", "exd5", "O-O", "e8=Q" or "g8f6".'),
        bubble: z
          .string()
          .max(300)
          .optional()
          .describe('A short remark shown in a speech bubble in the game, at most 100 characters, in the user\'s language. Do not give away your plans.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, move, bubble }, ctx) => {
      const match = getMatch(match_id);
      if (isCoach(match)) return text(`Nothing was played, because an engine plays against the user. ${coachBrief(match_id)}`, { isError: true });
      match.heardAt = Date.now();
      const { position, result } = engine.replay(match.moves);
      // Not the assistant's turn: wait instead, which also covers a server that has just restarted.
      if (match.round < 0 || result || position.turn === match.user) return waitAtBoard(match, match_id, ctx);
      const found = engine.parseMove(position, move);
      if (!found) return text(`"${move}" is not a legal move here. Choose one of your legal moves.\n${describe(match)}`, { isError: true });
      match.moves = [...match.moves, engine.uci(found)];
      match.bubble = (bubble ?? '').trim().slice(0, 140);
      match.bubbleId++;
      changed(match);
      return waitAtBoard(match, match_id, ctx);
    },
  );

  server.registerTool(
    'wait_for_chess_move',
    {
      title: 'Wait for the user at the chess board',
      description:
        'Only when the user plays against you yourself, after control_game with play_against_chat: wait until the user has moved, and see the board. Never call it in a voice conversation. Write no chat text around it.',
      inputSchema: z.object({ match_id: matchId }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ match_id }, ctx) => {
      const match = getMatch(match_id);
      if (isCoach(match)) return text(coachBrief(match_id));
      match.heardAt = Date.now();
      return waitAtBoard(match, match_id, ctx);
    },
  );

  server.registerTool(
    'sync_chess_match',
    {
      title: 'Update the chess board',
      description: "Used by the chess board itself to send the user's moves and receive the others.",
      inputSchema: z.object({
        match_id: matchId,
        round: z.number().int().min(0).max(10000),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string().max(5)).max(1000),
        coach: z.boolean().optional(),
      }),
      outputSchema: z.object({
        round: z.number(),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string()),
        bubble: z.string(),
        bubble_id: z.number(),
        listening: z.boolean(),
        voice: z.boolean(),
        coach: z.object({ say: z.string(), say_id: z.number(), ideas: z.array(z.string()), threats: z.array(z.string()) }).nullable(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, round, user, moves, coach: coached = false }) => {
      const match = getMatch(match_id);
      if (coached !== !!match.coach) {
        match.coach = coached ? newCoach() : null;
        changed(match);
      }
      // A newer round wins, then the longer game. If two games differ, the server's copy wins.
      if (round > match.round || (round === match.round && moves.length > match.moves.length && extendsGame(moves, match.moves))) {
        if (!engine.replay(moves)) return text('These moves are not legal.', { isError: true });
        if (round !== match.round) match.bubble = '';
        Object.assign(match, { round, user, moves });
        if (match.coach) Object.assign(match.coach, { ideas: [], threats: [] });
        changed(match);
      }
      if (match.coach) replyAsEngine(match).catch((error) => console.error(error));
      const { coach } = match;
      const listening = match.waiting > 0 || Date.now() - match.heardAt < limits.thinking;
      return text(`${match.moves.length} moves`, {
        structuredContent: {
          round: match.round, user: match.user, moves: match.moves, bubble: match.bubble, bubble_id: match.bubbleId, listening, voice: match.voice,
          coach: coach && { say: coach.say, say_id: coach.sayId, ideas: coach.ideas, threats: coach.threats },
        },
      });
    },
  );
}
