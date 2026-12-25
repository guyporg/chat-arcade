// The server side of chess. It passes moves between the board (the widget) and the assistant.
//
// The assistant stays at the board: each tool call plays a move and then waits for the user's answer.
// So a whole game fits in one turn of the chat, with no messages in between.
//
// Games live in memory. If the server restarts, an open board sends its game again, so nothing is lost.
import { z } from 'zod';
import './engine.js';

const engine = globalThis.ChessEngine;
const SIDES = { w: 'White', b: 'Black' };
const MAX_MATCHES = 2000;
const SECOND = 1000;

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = {
  hold: 50 * SECOND, // one waiting tool call, for apps that stop a call after a minute
  holdClaude: 60 * SECOND, // short enough that a request in the chat, such as a new game, is soon heard
  connect: 25 * SECOND, // for the board to appear
  away: 10 * 60 * SECOND, // for the user to move
  rematch: 2 * 60 * SECOND, // for a new game after the last one ended
  thinking: 60 * SECOND, // for the assistant to come back with a move
};

const matches = new Map();

function getMatch(id) {
  let match = matches.get(id);
  if (!match) {
    // Round -1 means that no board has sent this game yet.
    match = { round: -1, user: 'w', moves: [], bubble: '', bubbleId: 0, voice: false, said: null, saidId: '', activeAt: Date.now(), heardAt: 0, waiting: 0, overTold: -1, wake: new Set() };
    if (matches.size >= MAX_MATCHES) matches.delete(matches.keys().next().value);
  }
  matches.delete(id);
  matches.set(id, match); // most recent last
  return match;
}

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

function describe({ user, moves }) {
  const { position, legal, san, check } = engine.replay(moves);
  const rows = [];
  for (let r = 7; r >= 0; r--) rows.push(`${r + 1} ${position.board.slice(r * 8, r * 8 + 8).map((piece) => piece ?? '.').join(' ')}`);
  return [
    `You play ${SIDES[engine.other(user)]}.${check ? ' You are in check.' : ''}`,
    `Moves so far: ${san.map((move, i) => (i % 2 ? move : `${i / 2 + 1}. ${move}`)).join(' ') || 'none'}`,
    `FEN: ${engine.toFen(position)}`,
    ...rows,
    '  a b c d e f g h',
    `${position.turn === user ? "The user's" : 'Your'} legal moves: ${legal.map((move) => engine.toSan(position, move, legal)).join(', ')}`,
  ].join('\n');
}

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
const KEEP_QUIET = 'Do not write in the chat between moves.';
const ALOUD = 'The user is playing by voice and your bubble is read aloud, so give every move a bubble of one or two short spoken sentences. Your move itself is announced for you. ';

/** Waits at the board until the assistant has something to do. */
async function waitAtBoard(match, ctx) {
  const claude = /claude|anthropic/i.test(ctx.http?.req?.headers.get('user-agent') ?? '');
  const signal = ctx.mcpReq?.signal;
  const started = Date.now();
  const stop = started + (claude ? limits.holdClaude : limits.hold);
  match.waiting++;
  try {
    while (!signal?.aborted) {
      const now = Date.now();
      const { position, result, san } = engine.replay(match.moves);
      const seen = match.round >= 0;
      if (result && match.overTold !== match.round) {
        match.overTold = match.round;
        const outcome = !result.winner ? 'It is a draw' : result.winner === match.user ? 'The user won' : 'You won';
        return text(`${san.at(-1)}. The game is over. ${outcome} by ${result.reason}. Call wait_for_chess_move once more in case the user starts a new game. ${KEEP_QUIET}`);
      }
      const yourTurn = seen && !result && position.turn !== match.user;
      const words = match.said ? `The user said aloud at the board: ${JSON.stringify(match.said)}. ` : '';
      const voice = match.voice ? ALOUD : '';
      match.said = null;
      if (words && !yourTurn) {
        return text(
          `${words}Answer now: call play_chess_move with a bubble and no move. ` +
          `If they asked for something that control_game does, such as a new game, call that first. ${voice}${KEEP_QUIET}\n${describe(match)}`,
        );
      }
      if (yourTurn) {
        return text(`${words}${words && 'Answer it in the bubble of your move. '}${san.length ? `The user played ${san.at(-1)}.` : 'A new game. You start.'} It is your turn: call play_chess_move. ${voice}${KEEP_QUIET}\n${describe(match)}`);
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
  getMatch(match_id).heardAt = Date.now();
  return {
    data: { match_id },
    text:
      `The chess board is open. You are the user's opponent in match ${match_id}. ` +
      `Now call wait_for_chess_move with this match id, without writing anything first. It returns when the user has moved. ` +
      `Then keep going with play_chess_move until the game ends. Put anything you want to say in its "bubble" input, which shows it inside the game. ${KEEP_QUIET}`,
  };
}

export function register(server) {
  const matchId = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from get_game_widget or from the board.');

  server.registerTool(
    'play_chess_move',
    {
      title: 'Play a chess move',
      description:
        "Play your own move in the user's chess game against you, then wait at the board for the user's answer. " +
        'The result gives the user\'s next move, so call this again and again until the game ends. ' +
        'Leave move out to only say something, such as an answer to what the user said aloud. ' +
        'Choose good moves yourself. Talk to the user only through "bubble", never with chat text between moves.',
      inputSchema: z.object({
        match_id: matchId,
        move: z.string().max(10).optional().describe('Your move, such as "Nf6", "exd5", "O-O", "e8=Q" or "g8f6".'),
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
      match.heardAt = Date.now();
      const remark = (bubble ?? '').trim().slice(0, 140);
      if (!move) {
        if (remark) Object.assign(match, { bubble: remark, bubbleId: match.bubbleId + 1 });
        return waitAtBoard(match, ctx);
      }
      const { position, result } = engine.replay(match.moves);
      // Not the assistant's turn: wait instead, which also covers a server that has just restarted.
      if (match.round < 0 || result || position.turn === match.user) return waitAtBoard(match, ctx);
      const found = engine.parseMove(position, move);
      if (!found) return text(`"${move}" is not a legal move here. Choose one of your legal moves.\n${describe(match)}`, { isError: true });
      match.moves = [...match.moves, engine.uci(found)];
      match.bubble = remark;
      match.bubbleId++;
      changed(match);
      return waitAtBoard(match, ctx);
    },
  );

  server.registerTool(
    'wait_for_chess_move',
    {
      title: 'Wait for the user at the chess board',
      description:
        "Wait until the user has moved in the chess game against you, and see the board. Call it right after opening chess, and again whenever a result says so. Write no chat text around it.",
      inputSchema: z.object({ match_id: matchId }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ match_id }, ctx) => {
      const match = getMatch(match_id);
      match.heardAt = Date.now();
      return waitAtBoard(match, ctx);
    },
  );

  server.registerTool(
    'sync_chess_match',
    {
      title: 'Update the chess board',
      description: "Used by the chess board itself to send the user's moves and receive yours.",
      inputSchema: z.object({
        match_id: matchId,
        round: z.number().int().min(0).max(10000),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string().max(5)).max(1000),
        voice: z.boolean().optional(),
        said: z.object({ id: z.string().max(32), text: z.string().max(300) }).optional(),
      }),
      outputSchema: z.object({
        round: z.number(),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string()),
        bubble: z.string(),
        bubble_id: z.number(),
        listening: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, round, user, moves, voice = false, said }) => {
      const match = getMatch(match_id);
      // A newer round wins, then the longer game. If two games differ, the server's copy wins.
      if (round > match.round || (round === match.round && moves.length > match.moves.length && extendsGame(moves, match.moves))) {
        if (!engine.replay(moves)) return text('These moves are not legal.', { isError: true });
        if (round !== match.round) match.bubble = '';
        Object.assign(match, { round, user, moves });
        changed(match);
      }
      match.voice = voice;
      // The id stops a repeated request from saying it twice.
      if (said && said.id !== match.saidId) {
        Object.assign(match, { said: said.text, saidId: said.id });
        changed(match);
      }
      const listening = match.waiting > 0 || Date.now() - match.heardAt < limits.thinking;
      return text(`${match.moves.length} moves`, {
        structuredContent: { round: match.round, user: match.user, moves: match.moves, bubble: match.bubble, bubble_id: match.bubbleId, listening },
      });
    },
  );
}
