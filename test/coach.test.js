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
  call('sync_chess_match', { match_id, round: 0, user: 'w', moves, voice: true, coach: true, ...extra }).then(({ structuredContent }) => structuredContent);

test('opening the eye makes the chat a coach, and a sub-agent the opponent', async () => {
  const match_id = 'coachmatch1';
  const sync = board(match_id);
  await sync([], { coach: false });
  const chat = words('wait_for_chess_move', { match_id });
  await pause(20);
  assert.equal((await sync([])).opponent, 'joining');
  assert.match(await chat, /you are their chess coach.*coach_chess.*Prompt for the sub-agent.*as_opponent true/s);
  assert.match(await words('play_chess_move', { match_id, move: 'e5' }), /you are their chess coach/, 'the chat cannot play by mistake');

  const agent = words('wait_for_chess_move', { match_id, as_opponent: true });
  const coach = words('coach_chess', { match_id, say: 'Hello! I am with you.' });
  await pause(20);
  const news = await sync([], { analysis: { key: '0:0', list: [{ move: 'g1f3', score: 40 }, { move: 'a1a8', score: 900 }] } });
  assert.deepEqual([news.opponent, news.coach.say, news.coach.here], ['agent', 'Hello! I am with you.', true]);
  const first = await coach;
  assert.match(first, /A new game\..*The user's legal moves: .*Nf3 \(\+0\.4\)/s);
  assert.doesNotMatch(first, /a1a8|Ra8/, 'an impossible idea from the page is dropped');

  assert.match(await words('coach_chess', { match_id, say: 'Try this.', ideas: ['Nf6'] }), /not a legal move.*nothing was said/s);
  const next = words('coach_chess', { match_id, say: 'Bring out a knight.', ideas: ['Nf3', 'd4'], threats: ['e7e5', 'nonsense'] });
  await pause(20);
  const shown = (await sync([])).coach;
  assert.deepEqual([shown.say, shown.ideas, shown.threats], ['Bring out a knight.', ['g1f3', 'd2d4'], ['e7e5']]);

  await sync([], { said: { id: 'q1', text: 'why the knight?' } });
  assert.match(await next, /The user said: "why the knight\?".*not meant for you/s);
  const waiting = words('coach_chess', { match_id, say: 'It fights for the middle.' });
  await sync(['g1f3']);
  assert.match(await agent, /The user played Nf3.*your turn/s);
  const reply = words('play_chess_move', { match_id, as_opponent: true, move: 'd5' });
  await pause(20);
  await sync(['g1f3', 'd7d5'], { analysis: { key: '0:2', before: 200, list: [{ move: 'd2d4', score: 20 }] } });
  assert.match(await waiting, /The last move was d5.*lost something/s);

  assert.match(await words('coach_chess', { match_id, play: 'd4' }), /only play a move for the user right after/);
  await sync(['g1f3', 'd7d5'], { said: { id: 'q2', text: 'play the queen pawn for me' } });
  await words('coach_chess', { match_id });
  const last = words('coach_chess', { match_id, say: 'Done.', play: 'd4' });
  await pause(20);
  assert.deepEqual((await sync(['g1f3', 'd7d5'])).moves, ['g1f3', 'd7d5', 'd2d4']);
  assert.match(await reply, /The user played d4/);

  const stopped = words('play_chess_move', { match_id, as_opponent: true, move: 'e6' });
  await pause(20);
  await sync(['g1f3', 'd7d5', 'd2d4', 'e7e6'], { coach: false });
  assert.match(await stopped, /Stop playing now/);
  assert.match(await last, /you are the opponent again/);
});

test('the computer plays when no sub-agent comes', async () => {
  const saved = { ...limits };
  try {
    const sync = board('coachmatch2');
    await sync([]);
    words('coach_chess', { match_id: 'coachmatch2', say: 'Hi', computer_opponent: true }).catch(() => {});
    await pause(20);
    assert.equal((await sync([])).opponent, 'computer');
    Object.assign(limits, { join: 0 });
    assert.equal((await board('coachmatch3')([])).opponent, 'computer');
  } finally {
    Object.assign(limits, saved);
  }
});

test('taking a move back is a new round with fewer moves', async () => {
  const sync = board('coachmatch4');
  await sync(['e2e4', 'e7e5']);
  assert.deepEqual((await sync([], { round: 1 })).moves, []);
  assert.deepEqual((await sync(['e2e4', 'e7e5'])).moves, [], 'an old round changes nothing');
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

test('in a voice conversation the chat speaks, and every call returns at once', async () => {
  const match_id = 'coachvoice1';
  const sync = board(match_id);
  await sync([], { coach: false });
  const start = await words('coach_chess', { match_id, chat_voice: true });
  assert.match(start, /live voice conversation.*Never call wait_for_chess_move.*Ideas from a small engine/s);
  const news = await sync([], { coach: false });
  assert.deepEqual([news.chat_voice, news.opponent, news.coach.here], [true, 'computer', true], 'the board learns about it');
  await sync([], { chat_voice: true });

  const answer = await words('coach_chess', { match_id, play: 'knight to f3' });
  assert.match(answer, /The user played Knight F 3\. The computer answered: .*It is the user's turn/s);
  const { moves } = await sync([], { chat_voice: true });
  assert.equal(moves.length, 2);
  assert.match(await words('coach_chess', { match_id, play: 'queen to h7' }), /not a legal move.*nothing was played/s);
  assert.match(await words('coach_chess', { match_id, ideas: ['d4'], say: 'Take the middle.' }), /arrows are on the board/);
  assert.deepEqual((await sync(moves, { chat_voice: true })).coach.ideas, ['d2d4']);
  assert.match(await words('wait_for_chess_move', { match_id }), /Never call wait_for_chess_move/);

  await sync([...moves, 'd2d4'], { chat_voice: true }); // a move by hand
  await words('coach_chess', { match_id });
  assert.equal((await sync(moves, { chat_voice: true })).moves.length, 4, 'the computer answers it');
  assert.equal((await sync(moves, { chat_voice: false })).chat_voice, false, 'the board can turn it off');
});

test('a voice game starts even when the board never appears', async () => {
  const saved = { ...limits };
  try {
    limits.board = 0;
    const match_id = 'coachvoice2';
    assert.match(await words('coach_chess', { match_id, chat_voice: true, play: 'e4' }), /The user played E 4\. The computer answered/);
    assert.equal((await board(match_id)([], { coach: false })).moves.length, 2, 'the board catches up');
  } finally {
    Object.assign(limits, saved);
  }
});
