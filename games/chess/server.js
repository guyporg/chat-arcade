// The server side of chess. It passes moves between the board (the widget) and the assistant.
//
// Games live in memory. If the server restarts, an open board sends its game again, so nothing is lost.
import { z } from 'zod';
import './engine.js';

const engine = globalThis.ChessEngine;
const SIDES = { w: 'White', b: 'Black' };
const MAX_MATCHES = 2000;
const matches = new Map(); // id -> { user: 'w' | 'b', moves: ['e2e4', ...] }

const matchId = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from the message that the board sent.');

/** Saves a match as the most recent one, and drops the oldest when there are too many. */
function keep(id, match) {
  matches.delete(id);
  matches.set(id, match);
  if (matches.size > MAX_MATCHES) matches.delete(matches.keys().next().value);
}

const extendsGame = (longer, shorter) => longer.length >= shorter.length && shorter.every((move, i) => move === longer[i]);

function describe(id, { user, moves }) {
  const { position, legal, san, result, check } = engine.replay(moves);
  const rows = [];
  for (let r = 7; r >= 0; r--) rows.push(`${r + 1} ${position.board.slice(r * 8, r * 8 + 8).map((piece) => piece ?? '.').join(' ')}`);
  const history = san.map((move, i) => (i % 2 ? move : `${i / 2 + 1}. ${move}`)).join(' ');
  const lines = [
    `Match ${id}. The user plays ${SIDES[user]}, you play ${SIDES[engine.other(user)]}.`,
    `Moves so far: ${history || 'none'}`,
    `FEN: ${engine.toFen(position)}`,
    ...rows,
    '  a b c d e f g h',
  ];
  if (result) lines.push(`The game is over: ${result.winner ? `${SIDES[result.winner]} won by` : 'draw by'} ${result.reason}.`);
  else {
    const yours = position.turn !== user;
    lines.push(`${yours ? 'It is your turn' : "It is the user's turn"}${check ? ', in check' : ''}.`);
    if (yours) lines.push(`Your legal moves: ${legal.map((move) => engine.toSan(position, move, legal)).join(', ')}`);
  }
  return lines.join('\n');
}

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
const unknown = () =>
  text('This match is not on the server right now. An open board sends it again within a few seconds, so try once more. If that fails, ask the user to make sure the board is visible.', { isError: true });

export function register(server) {
  server.registerTool(
    'play_chess_move',
    {
      title: 'Play a chess move',
      description:
        "Make your own move in the chess game that the user is playing against you. Call this once each time the user has moved. The move appears on the user's board. Choose a good move yourself, then reply with one short sentence at most.",
      inputSchema: z.object({
        match_id: matchId,
        move: z.string().max(10).describe('Your move, such as "Nf6", "exd5", "O-O", "e8=Q" or "g8f6".'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, move }) => {
      const match = matches.get(match_id);
      if (!match) return unknown();
      const { position, result } = engine.replay(match.moves);
      if (result || position.turn === match.user) return text(`You cannot move now.\n${describe(match_id, match)}`, { isError: true });
      const found = engine.parseMove(position, move);
      if (!found) return text(`"${move}" is not a legal move here. Choose one of your legal moves.\n${describe(match_id, match)}`, { isError: true });
      const san = engine.toSan(position, found);
      const next = { ...match, moves: [...match.moves, engine.uci(found)] };
      keep(match_id, next);
      return text(`You played ${san}. It is on the user's board. Wait for the user's next move.\n${describe(match_id, next)}`);
    },
  );

  server.registerTool(
    'get_chess_position',
    {
      title: 'Look at the chess board',
      description: "See the user's chess game with you: the board, the moves so far, whose turn it is and your legal moves.",
      inputSchema: z.object({ match_id: matchId }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ match_id }) => {
      const match = matches.get(match_id);
      return match ? text(describe(match_id, match)) : unknown();
    },
  );

  server.registerTool(
    'sync_chess_match',
    {
      title: 'Update the chess board',
      description: 'Used by the chess board itself to send the user\'s moves and receive yours.',
      inputSchema: z.object({ match_id: matchId, user: z.enum(['w', 'b']), moves: z.array(z.string().max(5)).max(1000) }),
      outputSchema: z.object({ user: z.enum(['w', 'b']), moves: z.array(z.string()) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, user, moves }) => {
      let match = matches.get(match_id);
      // The longer game wins. If the two differ, the server's copy wins.
      if (!match || (moves.length > match.moves.length && extendsGame(moves, match.moves))) {
        if (!engine.replay(moves)) return text('These moves are not legal.', { isError: true });
        match = { user: match?.user ?? user, moves };
        keep(match_id, match);
      }
      return text(`${match.moves.length} moves`, { structuredContent: { user: match.user, moves: match.moves } });
    },
  );
}
