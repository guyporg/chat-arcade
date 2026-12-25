import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/chess/engine.js';
import endpoint from '../api/mcp.js';
import { gameServers } from '../src/games.js';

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

const { limits } = gameServers.get('chess');
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
const sync = (match_id, moves, { round = 0, user = 'w' } = {}) =>
  call('sync_chess_match', { match_id, round, user, moves }).then(({ structuredContent }) => structuredContent);
const wait = (match_id) => call('wait_for_chess_move', { match_id }).then(({ content }) => content[0].text);
const play = (match_id, move, bubble) => call('play_chess_move', { match_id, move, bubble }).then(({ content }) => content[0].text);

test('the assistant stays at the board for a whole game', async () => {
  const { structuredContent, content } = await call('get_game_widget', { game_id: 'chess' });
  const id = structuredContent.match_id;
  assert.match(content[0].text, new RegExp(`${id}.*wait_for_chess_move`, 's'));

  const first = wait(id); // starts before the board is there
  await pause(30);
  assert.equal((await sync(id, [])).listening, true);
  await sync(id, ['f2f3']);
  assert.match(await first, /The user played f3\..*Your legal moves: .*e5/s);

  assert.match(await play(id, 'Ke4'), /not a legal move/);
  const second = play(id, 'e5', 'Bold start!');
  await pause(30);
  const news = await sync(id, ['f2f3']);
  assert.deepEqual([news.moves, news.bubble, news.listening], [['f2f3', 'e7e5'], 'Bold start!', true]);
  assert.deepEqual((await sync(id, ['d2d4'])).moves, ['f2f3', 'e7e5'], 'an old board cannot rewrite the game');
  await sync(id, ['f2f3', 'e7e5', 'g2g4']);
  assert.match(await second, /The user played g4\./);
  assert.match(await play(id, 'Qh4', 'Checkmate. Good game!'), /The game is over\. You won by checkmate/);

  const third = wait(id); // a new game, and the user now plays Black
  await pause(30);
  await sync(id, [], { round: 1, user: 'b' });
  assert.match(await third, /A new game\. You start\..*You play White/s);
});

test('the assistant hears what the user says, and answers without a move', async () => {
  const id = 'testmatchvoice';
  const said = { id: 'a1', text: 'Is "e4" a good start?' };
  const send = (moves, extra) => call('sync_chess_match', { match_id: id, round: 0, user: 'w', moves, voice: true, ...extra }).then(({ structuredContent }) => structuredContent);
  await send([]);
  const first = wait(id);
  await pause(30);
  await send([], { said });
  assert.match(await first, /said aloud at the board: "Is \\"e4\\" a good start\?".*bubble and no move/s);
  const second = call('play_chess_move', { match_id: id, bubble: 'A classic!' }).then(({ content }) => content[0].text);
  await pause(30);
  const news = await send([], { said }); // sent again, which must not count twice
  assert.deepEqual([news.bubble, news.moves], ['A classic!', []]);
  await send(['e2e4']);
  const answer = await second;
  assert.match(answer, /^The user played e4\..*read aloud/s);
});

test('the assistant leaves when the user is away, and the board knows it', async () => {
  const saved = { ...limits };
  try {
    Object.assign(limits, { hold: 40, connect: 60, away: 100 });
    const id = 'testmatchaway';
    assert.match(await wait(id), /still thinking/);
    Object.assign(limits, { hold: 1000 });
    assert.match(await wait(id), /has not appeared/);
    await sync(id, []);
    assert.match(await wait(id), /has not moved for a while/);
    assert.equal((await sync(id, [])).listening, false);
  } finally {
    Object.assign(limits, saved);
  }
});

test('a board restores its game after a server restart', async () => {
  const early = play('testmatchnew', 'e5'); // the server does not know this match yet
  await pause(30);
  await sync('testmatchnew', ['e2e4', 'e7e5', 'g1f3'], { round: 2 });
  assert.match(await early, /The user played Nf3/);
  assert.ok((await call('sync_chess_match', { match_id: 'testmatchbad', round: 0, user: 'w', moves: ['e2e5'] })).isError);
});
