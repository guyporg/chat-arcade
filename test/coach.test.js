import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/chess/engine.js';
import '../games/chess/bot.js';
import endpoint from '../api/mcp.js';
import { gameServers } from '../src/games.js';

const { limits } = gameServers.get('chess');
const engine = globalThis.ChessEngine;
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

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
const words = (name, args) => call(name, args).then(({ content }) => content[0].text);
const board = (match_id) => (moves, extra = {}) =>
  call('sync_chess_match', { match_id, round: 0, user: 'w', moves, coach: true, ...extra }).then(({ structuredContent }) => structuredContent);

test('the coach plays the spoken move, and the engine answers in the same call', async () => {
  const { structuredContent } = await call('get_game_widget', { game_id: 'chess' });
  const { match_id } = structuredContent;
  const sync = board(match_id);
  assert.equal((await sync([])).voice, false);

  const answer = await words('coach_chess', { match_id, voice: true, play: 'knight to f3' });
  assert.match(answer, /The user played Knight F 3\. The engine answered: .*It is the user's turn.*Ideas from a small engine/s);
  const { moves, voice } = await sync([]);
  assert.deepEqual([moves.length, voice], [2, true], 'the board gets the moves, and knows about the voice');
  assert.match(await words('coach_chess', { match_id, play: 'queen to h7' }), /not a legal move.*nothing was played/s);
  assert.match(await words('coach_chess', { match_id, ideas: ['Nf6'] }), /not a legal move for the user now/);

  await words('coach_chess', { match_id, ideas: ['d4'], threats: ['e7e5', 'nonsense'], say: 'Take the middle.' });
  const { coach } = await sync(moves);
  assert.deepEqual([coach.say, coach.ideas, coach.threats], ['Take the middle.', ['d2d4'], ['e7e5']]);

  await sync([...moves, 'd2d4']); // by hand
  assert.match(await words('coach_chess', { match_id }), /Since you last looked: the user played D 4, the engine played .*It is the user's turn/s);
  assert.deepEqual((await sync([], { round: 1 })).moves, [], 'a new game');
  assert.match(await words('coach_chess', { match_id }), /started again|new game has started/);
});

test('the engine starts when the user plays Black, and a game can start before its board appears', async () => {
  const saved = { ...limits };
  try {
    limits.board = 0;
    await board('coachblack1')([], { user: 'b' });
    assert.match(await words('coach_chess', { match_id: 'coachblack1' }), /the engine played/);
    assert.match(await words('coach_chess', { match_id: 'coachlate1', play: 'e4' }), /The user played E 4\. The engine answered/);
    assert.equal((await board('coachlate1')([])).moves.length, 2, 'the board catches up');
  } finally {
    Object.assign(limits, saved);
  }
});

test('the assistant changes between coach and opponent', async () => {
  const match_id = 'coachswitch1';
  const sync = board(match_id);
  await sync([]);
  assert.match(await words('play_chess_move', { match_id, move: 'e5' }), /Nothing was played/);
  await sync(['e2e4'], { coach: false });
  assert.match(await words('coach_chess', { match_id }), /The user plays against you/);
  assert.match(await words('wait_for_chess_move', { match_id }), /The user played e4\. It is your turn/);
  const waiting = words('play_chess_move', { match_id, move: 'e5' });
  await pause(20);
  await sync(['e2e4', 'e7e5']);
  assert.match(await waiting, /chess coach/, 'a waiting call ends when the user wants a coach');
});

test('the small engine wins a queen and finds mate', async () => {
  for (const [fen, san] of [
    ['rnb1kbnr/pppp1ppp/8/4p1q1/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 0 1', 'Bxg5'],
    ['r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 'Qxf7#'],
  ]) {
    const position = engine.fromFen(fen);
    const [best] = await globalThis.ChessBot.rank(position, { maxDepth: 2, time: 5000 });
    assert.equal(engine.toSan(position, best.move), san);
  }
});
