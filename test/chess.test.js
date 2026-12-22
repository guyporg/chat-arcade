import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/chess/engine.js';
import endpoint from '../api/mcp.js';

const engine = globalThis.ChessEngine;

const countMoves = (position, depth) =>
  depth === 0 ? 1 : engine.legalMoves(position).reduce((sum, move) => sum + countMoves(engine.apply(position, move), depth - 1), 0);

// Well-known positions with published move counts. They cover castling, en passant, promotion and pins.
for (const [name, fen, counts] of [
  ['start', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902]],
  ['middle game', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039]],
  ['end game', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812]],
  ['promotion', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486]],
]) {
  test(`counts every legal move: ${name}`, () => {
    const position = engine.fromFen(fen);
    assert.equal(engine.toFen(position), fen);
    counts.forEach((count, i) => assert.equal(countMoves(position, i + 1), count));
  });
}

/** Turns moves such as "e4 e5" into the list that a match stores. */
function line(text) {
  const moves = [];
  for (const san of text.split(' ')) {
    const { position } = engine.replay(moves);
    const move = engine.parseMove(position, san);
    assert.ok(move, san);
    assert.equal(engine.toSan(position, move), san);
    moves.push(engine.uci(move));
  }
  return moves;
}

test('ends the game by checkmate, repetition and stalemate', () => {
  assert.deepEqual(engine.replay(line('f3 e5 g4 Qh4#')).result, { winner: 'b', reason: 'checkmate' });
  assert.equal(engine.replay(line('Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8')).result.reason, 'threefold repetition');
  assert.equal(engine.replay(line('e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6')).result.reason, 'stalemate');
  assert.equal(engine.replay(['e2e5']), null);
});

test('understands the ways a move can be written', () => {
  const { position } = engine.replay(line('e4 e5 Nf3 Nc6 Bc4 Nf6'));
  for (const text of ['O-O', '0-0', 'e1g1']) assert.equal(engine.uci(engine.parseMove(position, text)), 'e1g1');
  for (const text of ['Nxe5', 'Ne5', 'Nfxe5', 'f3e5', '4. Nxe5!']) assert.equal(engine.uci(engine.parseMove(position, text)), 'f3e5');
  for (const text of ['Nh8', 'e5', 'hello', '']) assert.equal(engine.parseMove(position, text), null);
});

async function call(name, args) {
  const response = await endpoint.fetch(
    new Request('https://example.com/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  return JSON.parse(body.startsWith('{') ? body : body.split('\n').find((row) => row.startsWith('data: {')).slice(6)).result;
}

test('passes moves between the board and the assistant', async () => {
  const match_id = 'testmatch1';
  const sync = (moves) => call('sync_chess_match', { match_id, user: 'w', moves });
  const play = (move) => call('play_chess_move', { match_id, move });

  assert.ok((await play('e5')).isError, 'unknown match');
  await sync([]);
  assert.ok((await play('e5')).isError, "the user's turn");
  assert.deepEqual((await sync(['e2e4'])).structuredContent.moves, ['e2e4']);

  const wrong = await play('Ke4');
  assert.ok(wrong.isError);
  assert.match(wrong.content[0].text, /legal moves: .*Nf6/);

  const seen = await call('get_chess_position', { match_id });
  assert.match(seen.content[0].text, /1\. e4/);
  assert.match(seen.content[0].text, /It is your turn/);

  assert.ok(!(await play('e5')).isError);
  assert.deepEqual((await sync(['e2e4'])).structuredContent.moves, ['e2e4', 'e7e5'], 'the board receives the reply');
  assert.ok((await play('Nf6')).isError, 'only one move per turn');
  assert.deepEqual((await sync(['d2d4'])).structuredContent.moves, ['e2e4', 'e7e5'], 'an old board cannot rewrite the game');
  assert.ok((await call('sync_chess_match', { match_id: 'testmatch2', user: 'w', moves: ['e2e5'] })).isError);
});

test('a board can restore its game after a server restart', async () => {
  await call('sync_chess_match', { match_id: 'testmatch3', user: 'b', moves: ['e2e4', 'e7e5'] });
  assert.ok(!(await call('play_chess_move', { match_id: 'testmatch3', move: 'Nf3' })).isError);
});
