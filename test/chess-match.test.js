// The chess core and the chess tools: modes, autoplay, versions, practice, review and friends.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import endpoint from '../api/mcp.js';
import { gameServers } from '../src/games.js';
import { analyse, choose, stop } from '../games/chess/server/stockfish.js';

const { limits } = gameServers.get('chess');
const { ChessEngine: engine, ChessInsight: insight, ChessMatch, ChessBrain, ChessOpenings: openings, ChessPuzzles: puzzles } = globalThis;
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
after(stop);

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
const state = (name, args) => call(name, args).then(({ structuredContent }) => structuredContent);
const newGame = () => state('get_game_widget', { game_id: 'chess' }).then(({ match_id }) => match_id);
const board = (match_id) => (change, more = {}) => state('sync_chess', { match_id, ...(change && { change: { id: String(Math.random()), ...change } }), ...more });

test('reads loose pieces, forks and pins', () => {
  const read = (fen, user) => insight.tactics(engine.fromFen(fen), user).join(' ');
  assert.match(read('r1bqk2r/pppp1Npp/2n2n2/2b1p3/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 0 1', 'b'), /knight on f7 attacks the rook on h8 and the queen on d8 at once/);
  assert.match(read('r1bqkbnr/ppp2ppp/2np4/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1', 'w'), /knight on c6 is pinned by you: the king on e8 is behind it/);
  assert.match(read('4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1', 'w'), /queen on d5 can be won by your queen on d1/);
  assert.equal(read(engine.START, 'w'), '');
});

test('grades moves by what they cost', () => {
  const at = (score, move) => ({ score, lines: [{ move }] });
  assert.equal(insight.grade(at(20, 'e2e4'), at(25, 'x'), 'e2e4', 'w', 20).label, 'best');
  assert.equal(insight.grade(at(20, 'e2e4'), at(-400, 'x'), 'f2f3', 'w', 20).label, 'blunder');
  assert.equal(insight.grade(at(-20, 'e7e5'), at(400, 'x'), 'f7f6', 'b', 20).label, 'blunder', 'the same for Black');
  assert.equal(insight.grade(at(99999, 'd1h5'), at(500, 'x'), 'a2a3', 'w', 20).label, 'missed_mate');
  assert.equal(insight.grade(at(0, 'e1d1'), at(0, 'x'), 'e1d1', 'w', 1).label, 'forced');
  assert.deepEqual([insight.writeScore(135), insight.writeScore(-20), insight.writeScore(99999), insight.writeScore(-99997)], ['+1.4', '-0.2', 'M1', '-M2']);
});

test('all puzzles and openings are legal, and end with the solver', () => {
  assert.ok(puzzles.length >= 20);
  for (const { fen, line, theme } of puzzles) {
    const { result } = engine.replay(line, fen);
    assert.equal(line.length % 2, 1);
    if (theme.startsWith('Mate')) assert.equal(result?.reason, 'checkmate', fen);
  }
  assert.equal(openings.nameOf(openings.find('italian').moves), 'Italian Game');
  assert.equal(openings.LIST.length, 12);
});

test('Stockfish finds a mate, and the levels play legal moves', async () => {
  const position = engine.fromFen('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1');
  const found = await analyse(position);
  assert.deepEqual([found.name, found.lines[0].move, insight.writeScore(found.score)], ['Stockfish 19', 'h5f7', 'M1']);
  assert.equal((await ChessBrain.analyse(position)).lines[0].move, 'h5f7', 'the small engine agrees');
  for (let level = 1; level <= 6; level++) {
    const move = await choose(position, level);
    assert.ok(engine.legalMoves(position).some((legal) => engine.uci(legal) === move), `${level}: ${move}`);
  }
});

test('every answer has the full state, and says what is new only once', async () => {
  const match_id = await newGame();
  const first = await state('chess_move', { match_id, move: 'knight to f3' });
  for (const key of ['version', 'mode', 'your_role', 'user_side', 'fen', 'turn', 'to_move', 'status', 'last_move', 'evaluation', 'best', 'legal_moves', 'tactics', 'user_move']) assert.ok(key in first, key);
  assert.deepEqual([first.mode, first.to_move, first.moves, first.last_move.by], ['coach', 'user', 2, 'engine']);
  assert.deepEqual(first.events.map(({ by }) => by), ['user', 'engine']);
  const again = await state('chess_state', { match_id, history: true });
  assert.deepEqual([again.events, again.history.length], [[], 2]);
  const { content } = await call('chess_state', { match_id });
  assert.ok(content[0].text.length < 1400, `short enough: ${content[0].text.length}`);
});

test('old, repeated, illegal and unclear moves change nothing', async () => {
  const match_id = await newGame();
  const { version } = await state('chess_move', { match_id, move: 'e4' });
  const old = await call('chess_move', { match_id, move: 'd4', version: version - 1 });
  assert.ok(old.isError);
  assert.match(old.structuredContent.summary, /moved on/);
  assert.ok((await call('chess_move', { match_id, move: 'Qh7' })).isError);
  assert.equal((await state('chess_state', { match_id })).version, version);

  const sync = board(match_id);
  const change = { id: 'same', type: 'move', move: 'd2d4', version };
  await sync(change);
  await sync(change);
  await pause(600);
  assert.equal((await sync()).view.moves.length, 4, 'the same request counts once');
});

test('the four modes give everybody their part', async () => {
  const match_id = await newGame();
  const versus = await state('chess_control', { match_id, mode: 'versus' });
  assert.match(versus.your_role, /^opponent/);
  assert.equal((await state('chess_move', { match_id, move: 'e4' })).to_move, 'assistant');
  assert.equal((await state('chess_move', { match_id, move: 'e5' })).last_move.by, 'assistant');
  const together = await state('chess_control', { match_id, mode: 'together' });
  assert.equal(together.moves, 2, 'the game goes on');
  const shared = await state('chess_move', { match_id, move: 'Nf3', mine: true });
  assert.deepEqual(shared.events.slice(-2).map(({ by }) => by), ['assistant', 'engine']);
  const watch = await state('chess_control', { match_id, mode: 'watch' });
  assert.equal(watch.autoplay.state, 'playing');
  assert.ok((await call('chess_move', { match_id, move: 'd4' })).isError, 'nobody moves by hand in watch mode');
  const paused = await state('chess_autoplay', { match_id, action: 'pause' });
  assert.match(paused.to_move, /nobody/);
});

test('as the opponent, the assistant can wait for the user in a text chat', async () => {
  const match_id = await newGame();
  await state('chess_control', { match_id, mode: 'versus' });
  const waiting = state('chess_state', { match_id, wait: true });
  await pause(50);
  assert.equal((await board(match_id)()).view.waiting, true);
  await board(match_id)({ type: 'move', move: 'e2e4' });
  const news = await waiting;
  assert.match(news.summary, /your turn/);
  assert.equal(news.last_move.san, 'e4');
  const saved = { ...limits };
  try {
    limits.hold = 30;
    await state('chess_move', { match_id, move: 'e5' });
    assert.match((await state('chess_state', { match_id, wait: true })).summary, /Nothing new/);
  } finally {
    Object.assign(limits, saved);
  }
});

const quick = async (settings = {}, brain = ChessBrain) => {
  const speeds = { ...ChessMatch.SPEEDS };
  Object.assign(ChessMatch.SPEEDS, { slow: 5, normal: 5, fast: 5 });
  const match = ChessMatch.create(brain, { think: 5, ...settings });
  match.start();
  return { match, done: () => Object.assign(ChessMatch.SPEEDS, speeds) };
};
const ends = async (match, time = 60000) => { for (const end = Date.now() + time; Date.now() < end && !match.auto.done;) await pause(20); };

test('autoplay stops after its turns, at its goal, or at the end of the game', async () => {
  const { match, done } = await quick({}, { analyse, choose });
  try {
    match.play({ turns: 3 });
    await ends(match);
    assert.deepEqual([match.auto.played, match.moves.length, match.actor, match.auto.why], [3, 6, 'user', 'All moves are played']);
    match.set({ level: 1 });
    match.play({ until: 'win_material' });
    await ends(match);
    if (!match.game.result) assert.equal(match.auto.why, 'The goal is reached');
    if (!match.game.result) match.play();
    await ends(match, 90000);
    assert.ok(match.game.result);
    assert.equal(match.auto.why, 'The game is over');
    assert.ok(['win', 'loss', 'draw'].includes(match.events.findLast(({ type }) => type === 'game_over').outcome));
  } finally {
    done();
  }
});

test('autoplay stops for the user, and pauses when nobody is there', async () => {
  const { match, done } = await quick({ idle: 100 });
  try {
    match.play();
    for (const end = Date.now() + 5000; !match.auto.paused && Date.now() < end;) await pause(20);
    assert.equal(match.auto.paused, true);
    assert.equal(match.auto.why, 'Nobody was watching');
    match.stopAuto();
    const count = match.moves.length;
    await pause(300);
    assert.ok(match.moves.length <= count + 1);
  } finally {
    done();
  }
});

test('the next game adapts to the user', async () => {
  const match = ChessMatch.create(ChessBrain, { think: 1 });
  match.set({ mode: 'versus', adaptive: true, level: 3 });
  for (const [move, by] of [['f2f3', 'user'], ['e7e5', 'assistant'], ['g2g4', 'user']]) assert.ok(match.move(move, by).ok);
  match.set({ mode: 'together' }); // the engine mates
  for (const end = Date.now() + 5000; !match.game.result && Date.now() < end;) await pause(20);
  if (match.game.result) assert.equal(match.level, 2);
});

test('practice leaves the game alone', async () => {
  const match_id = await newGame();
  await state('chess_move', { match_id, move: 'e4' });
  const daily = await state('chess_practice', { match_id, kind: 'daily' });
  assert.equal(daily.practice.status, 'playing');
  const opening = await state('chess_practice', { match_id, kind: 'opening', opening: 'sicilian' });
  assert.deepEqual([opening.practice.title, opening.user_side], ['Sicilian Defence', 'Black']);
  assert.match((await state('chess_move', { match_id, move: 'e5' })).summary, /not the move that this practice looks for/);
  assert.match((await state('chess_move', { match_id, move: 'c5' })).summary, /is right/);
  await state('chess_practice', { match_id, kind: 'what_if' });
  assert.equal((await state('chess_move', { match_id, move: 'd4' })).moves, 1);
  assert.equal((await state('chess_control', { match_id, action: 'leave_practice' })).moves, 2, 'the game waited');
  const tried = await state('chess_analyze', { match_id, try: ['a4'] });
  assert.deepEqual([tried.what_if.after, tried.moves], [['a4'], 2]);
  assert.ok((await call('chess_practice', { match_id, kind: 'my_mistakes' })).isError);
});

test('the review finds the turning points', async () => {
  const match_id = await newGame();
  await state('chess_control', { match_id, mode: 'versus' });
  for (const move of ['f3', 'e5', 'g4', 'Qh4']) await state('chess_move', { match_id, move });
  const { review, result } = await state('chess_analyze', { match_id, review: true });
  assert.equal(result, 'the user lost');
  const worst = review.moments.find(({ move }) => move === 'g4');
  assert.deepEqual([worst.by, worst.label], ['user', 'blunder']);
  assert.ok(worst.better && review.accuracy < 80);
});

test('the game waits for its start, and the assistant can show earlier positions', async () => {
  const match_id = await newGame();
  const sync = board(match_id);
  assert.equal((await sync()).view.started, false);
  await state('chess_control', { match_id, action: 'start' });
  assert.equal((await sync()).view.started, true);
  await state('chess_move', { match_id, move: 'e4' });
  await call('chess_show', { match_id, after_move: 0, ideas: ['d4'], reasons: ['opens the middle'], note: 'This was also good.' });
  const { view } = await sync();
  assert.deepEqual([view.looking, view.ideas, view.reasons, view.note, view.moves.length], [0, ['d2d4'], ['opens the middle'], 'This was also good.', 2]);
  assert.ok((await call('chess_show', { match_id, after_move: 9 })).isError);
  assert.equal((await sync({ type: 'live' })).view.looking, null);
  await call('chess_show', { match_id, after_move: 1 });
  await state('chess_move', { match_id, move: 'd3' });
  assert.equal((await sync()).view.looking, null, 'a new move goes back to the game');
});

test('undo works without a board, and a board brings its match back', async () => {
  const match_id = await newGame();
  await state('chess_move', { match_id, move: 'e4' });
  assert.equal((await state('chess_control', { match_id, action: 'undo' })).moves, 0);
  const { view } = await board(match_id)();
  const lost = 'afterarestart1';
  assert.equal((await board(lost)()).known, false);
  const back = await board(lost)(null, { restore: { ...view.saved, moves: ['e2e4', 'e7e5'], by: ['user', 'engine'] } });
  assert.deepEqual([back.view.moves, back.view.actor], [['e2e4', 'e7e5'], 'user']);
  assert.equal((await board('afterarestart2')(null, { restore: { moves: ['e2e5'] } })).view.moves.length, 0, 'an impossible match is not taken');
});

test('a friend plays the other side, without engine help for either', async () => {
  const one = await newGame();
  const { code } = await state('chess_control', { match_id: one, action: 'invite' });
  const { match_id: two } = await state('get_game_widget', { game_id: 'chess', code: code.toLowerCase() });
  const joined = await state('chess_state', { match_id: two });
  assert.deepEqual([joined.user_side, joined.to_move, joined.best], ['Black', 'friend', undefined]);
  assert.ok((await call('chess_move', { match_id: two, move: 'e5' })).isError, 'not before White');
  await state('chess_move', { match_id: one, move: 'e4' });
  assert.equal((await state('chess_move', { match_id: two, move: 'e5' })).last_move.by, 'user');
  assert.equal((await state('chess_state', { match_id: one })).last_move.by, 'friend');
  assert.ok((await call('chess_autoplay', { match_id: one, action: 'start' })).isError);
  assert.ok((await call('chess_control', { match_id: two, action: 'undo' })).isError);
});
