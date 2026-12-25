// The ten ways of playing chess that must always work, in a real browser with a real server.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, openGame, shots, SIZES, start, stop } from './helpers.js';

before(() => start(4174));
after(stop);

const shot = (page, name) => page.screenshot({ path: new URL(`${name}.png`, shots).pathname });
const square = (game, name) => game.locator(`.square[aria-label^="${name}"]`);
const pieceOn = (game, name) => square(game, name).getAttribute('aria-label');
const state = async (name, args) => (await call(name, args)).structuredContent;
const tap = async (game, ...names) => { for (const name of names) await square(game, name).click(); };
const moves = (game) => game.locator('.moves li button').allTextContents();

async function eventually(check, message, time = 12000) {
  const end = Date.now() + time;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function fits(game) {
  const box = await game.locator('#stage').evaluate((stage) => {
    const parts = [...stage.querySelectorAll('.chess > *, .chess .tool, .chess .line *')].filter((part) => part.offsetParent && getComputedStyle(part).visibility !== 'hidden').map((part) => [part.className, part.getBoundingClientRect()]);
    const edge = (key) => parts.reduce((best, [name, box]) => (box[key] > best[1] ? [name, box[key]] : best), ['', 0]);
    return { bottom: edge('bottom'), right: edge('right'), width: window.innerWidth, height: window.innerHeight };
  });
  assert.ok(box.bottom[1] <= box.height + 1 && box.right[1] <= box.width + 1, JSON.stringify(box));
}

for (const size of Object.keys(SIZES)) {
  test(`1. a match by voice only, on a ${size} screen`, async () => {
    const { page, game, session: match_id, errors } = await openGame('chess', size, size === 'small' ? 'dark' : 'light');
    await game.getByText('Your turn').waitFor();
    await shot(page, `chess-start-${size}`);
    for (const move of ['e4', 'knight to f3', 'bishop to c4', 'd3']) {
      const answer = await state('chess_move', { match_id, move });
      if (answer.status === 'playing' || answer.status === 'check') assert.equal(answer.to_move, 'user', answer.summary);
    }
    await call('chess_show', { match_id, note: 'Castle soon, so that your king is safe.', ideas: [], threats: ['f8c5'] });
    await game.getByText('Castle soon').waitFor();
    await eventually(async () => (await moves(game)).length === 8, 'the board shows all moves');
    await page.waitForTimeout(400);
    await shot(page, `chess-play-${size}`);
    await fits(game);
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('2. moves by hand reach the coach, who knows how good they were', async () => {
  const { page, game, session: match_id, messages, errors } = await openGame('chess', 'phone');
  await tap(game, 'f2', 'f3');
  assert.match(await pieceOn(game, 'f3'), /White pawn/, 'the move shows at once');
  await game.getByText('Your turn').waitFor();
  const seen = await state('chess_state', { match_id });
  assert.deepEqual(seen.events.map(({ type, by }) => `${type} ${by}`), ['move user', 'move engine']);
  assert.ok(seen.user_move.quality && seen.evaluation && seen.engine.startsWith('Stockfish'));
  await game.getByRole('button', { name: 'Ask your coach' }).click();
  await eventually(() => messages.some((text) => /What do you think/.test(text)), 'the eye asks the chat');
  assert.ok((await state('chess_state', { match_id })).events.some(({ type }) => type === 'asks_for_coaching'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('3. as a partner, the chat can make a move', async () => {
  const { page, game, session: match_id } = await openGame('chess', 'phone');
  await call('chess_control', { match_id, mode: 'together' });
  await game.getByText('You and the chat').waitFor();
  const answer = await state('chess_move', { match_id, move: 'd4', mine: true });
  assert.match(answer.summary, /^You played D 4\. The engine played/);
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'd4')), 'the move is on the board');
  await page.close();
});

test('4. five moves for the user, in one call', async () => {
  const { page, game, session: match_id } = await openGame('chess', 'phone');
  const started = Date.now();
  const answer = await state('chess_autoplay', { match_id, action: 'start', turns: 5 });
  assert.ok(Date.now() - started < 9500);
  assert.equal(answer.autoplay.played, 5, JSON.stringify(answer.autoplay));
  assert.equal(answer.to_move, 'user');
  await eventually(async () => (await moves(game)).length === 10, 'ten moves are on the board');
  await page.close();
});

test('5. the match plays to its end by itself, and the board follows', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'computer');
  await call('chess_control', { match_id, level: 1 });
  await call('chess_autoplay', { match_id, action: 'start', speed: 'fast' });
  await game.getByText('Playing for you').waitFor();
  await page.waitForTimeout(2500);
  await shot(page, 'chess-autoplay');
  const end = await eventually(async () => {
    const now = await state('chess_state', { match_id });
    return now.result && now;
  }, 'the game ends', 150000);
  assert.ok(['the user won', 'the user lost', 'draw'].includes(end.result));
  assert.equal(end.autoplay.why, 'The game is over');
  await game.getByText(/You won|You lost|Draw/).first().waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('6. a move by hand, or the button, stops autoplay at once', async () => {
  const { page, game, session: match_id } = await openGame('chess', 'phone');
  await call('chess_autoplay', { match_id, action: 'start', speed: 'slow' });
  await game.getByRole('button', { name: 'Take over' }).click();
  await eventually(async () => (await state('chess_state', { match_id })).to_move === 'user', 'the user has control');
  const { moves: count, autoplay } = await state('chess_state', { match_id });
  assert.equal(autoplay.state, 'finished');
  await page.waitForTimeout(3000);
  assert.equal((await state('chess_state', { match_id })).moves, count, 'nothing plays any more');

  await call('chess_autoplay', { match_id, action: 'start', speed: 'slow' });
  await game.getByRole('button', { name: 'Pause' }).click();
  await game.getByText('Paused').first().waitFor();
  await tap(game, 'a2', 'a3');
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'a3')), 'the user plays');
  assert.equal((await state('chess_state', { match_id })).autoplay.state, 'finished');
  await page.close();
});

test('7. the mode changes during a game, and the game goes on', async () => {
  const { page, game, session: match_id, messages, errors } = await openGame('chess', 'phone', 'light', { accept: true });
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await moves(game)).length === 2, 'the engine answers');
  await game.getByRole('button', { name: 'Settings' }).click();
  await page.waitForTimeout(250);
  await shot(page, 'chess-settings');
  await game.getByRole('button', { name: /Against the chat/ }).click();
  await eventually(async () => (await state('chess_state', { match_id })).mode === 'versus', 'the mode changes');
  await tap(game, 'd2', 'd4');
  await eventually(() => messages.some((text) => /I played d4.*chess_move/.test(text)), 'the chat hears about the move');
  const waiting = await state('chess_state', { match_id });
  assert.equal(waiting.to_move, 'assistant');
  assert.equal((await state('chess_move', { match_id, move: waiting.legal_moves[0] })).to_move, 'user');
  await call('chess_control', { match_id, mode: 'coach' });
  await eventually(async () => (await moves(game)).length === 4, 'no move was lost');
  assert.deepEqual(errors, []);
  await page.close();
});

test('8. the review shows the mistakes, and they become puzzles', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'phone');
  await call('chess_control', { match_id, mode: 'versus' });
  for (const [mine, theirs] of [['f3', 'e5'], ['g4', 'Qh4']]) {
    await call('chess_move', { match_id, move: mine });
    await call('chess_move', { match_id, move: theirs });
  }
  await game.getByText('You lost by checkmate').waitFor();
  await game.getByText('Accuracy about').waitFor({ timeout: 10000 });
  await shot(page, 'chess-review');
  await game.locator('.moves .mark').first().click();
  await game.getByText(/was (a|an) .*stronger/).waitFor();
  await shot(page, 'chess-moment');
  await game.getByRole('button', { name: 'Back to game' }).click();
  await game.getByRole('button', { name: 'Practise', exact: true }).click();
  await game.getByText('From your own game').waitFor();
  const now = await state('chess_state', { match_id });
  assert.equal(now.practice.kind, 'my_mistakes');
  const { review } = await state('chess_analyze', { match_id, review: true });
  assert.ok(review.moments.some(({ by, better }) => by === 'user' && better));
  assert.deepEqual(errors, []);
  await page.close();
});

test('9. a reopened board finds its match, also after a server restart', async () => {
  const { page, game, errors } = await openGame('chess', 'phone');
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await moves(game)).length === 2, 'the engine answers');
  const before = await moves(game);
  await stop.server();
  await tap(game, 'd2', 'd4');
  await game.getByText('does not answer').waitFor();
  await stop.restart();
  await eventually(async () => (await moves(game)).length === 4, 'the move arrives after the restart', 20000).catch(async (error) => { await shot(page, 'chess-restart'); console.log(errors, await moves(game), await page.locator('#log').textContent().then((log) => log.slice(-900))); throw error; });
  assert.deepEqual((await moves(game)).slice(0, 2), before);
  await page.keyboard.press('Escape');
  await game.locator('.tool.full').click();
  await page.locator('#reload').click();
  await eventually(async () => (await moves(game)).length === 4, 'the reopened board has the match');
  assert.deepEqual(errors, []);
  await page.close();
});

test('10. a whole game on a phone, by touch', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'small');
  await call('chess_control', { match_id, level: 1 });
  let played = 0;
  for (; played < 90; played++) {
    const now = await state('chess_state', { match_id });
    if (now.result) break;
    const best = now.best[0].split(' ')[0];
    await game.locator('.tool.hint').click();
    const arrow = game.locator('.arrows .idea');
    await arrow.first().waitFor();
    // The hint and the coach agree, so the user can follow the arrow.
    const uci = await game.locator('body').evaluate((_, [fen, san]) => {
      const position = window.ChessEngine.fromFen(fen);
      return window.ChessEngine.uci(window.ChessEngine.parseMove(position, san));
    }, [now.fen, best]);
    await tap(game, uci.slice(0, 2), uci.slice(2, 4));
    if (uci[4]) await game.locator('.promotion button').first().click();
    await eventually(async () => (await state('chess_state', { match_id })).version > now.version, `${uci} counts in ${now.fen}`, 6000).catch(async (error) => { await shot(page, 'chess-stuck'); throw error; });
  }
  const { result } = await state('chess_state', { match_id });
  assert.ok(result, `no result after ${played} moves`);
  await game.getByText('Accuracy about').waitFor({ timeout: 15000 });
  assert.deepEqual(errors, []);
  await page.close();
});

test('looking back, trying moves, and puzzles leave the game alone', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'computer', 'dark');
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await moves(game)).length === 2, 'the engine answers');
  await game.getByRole('button', { name: 'Move before' }).click();
  await game.getByRole('button', { name: 'Move before' }).click();
  assert.match(await pieceOn(game, 'e2'), /White pawn/);
  await game.getByRole('button', { name: 'Back to game' }).click();
  await game.getByRole('button', { name: 'Try moves' }).click();
  await game.getByText('What if').waitFor();
  await tap(game, 'd2', 'd4');
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'd4')), 'the try is on the board');
  await page.waitForTimeout(600);
  await shot(page, 'chess-what-if');
  await game.getByRole('button', { name: 'Back to game' }).click();
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'd2')), 'the game is as it was');

  await call('chess_practice', { match_id, kind: 'opening', opening: 'Italian Game' });
  await game.getByText('Italian Game').first().waitFor();
  await tap(game, 'a2', 'a3');
  await game.getByText('Not that one').waitFor();
  await tap(game, 'e2', 'e4');
  await eventually(async () => /Black pawn/.test(await pieceOn(game, 'e5')), 'the opening answers');
  assert.equal((await state('chess_control', { match_id, action: 'leave_practice' })).moves, 2);
  assert.deepEqual(errors, []);
  await page.close();
});

test('two friends play on two boards', async () => {
  const one = await openGame('chess', 'phone');
  const { code } = await state('chess_control', { match_id: one.session, action: 'invite' });
  const two = await openGame('chess', 'phone', 'dark', { result: await call('get_game_widget', { game_id: 'chess', code }) });
  await two.game.getByText('Your friend').first().waitFor();
  await tap(one.game, 'e2', 'e4');
  await eventually(async () => /White pawn/.test(await pieceOn(two.game, 'e4')), 'the friend sees the move');
  await tap(two.game, 'c7', 'c5');
  await eventually(async () => /Black pawn/.test(await pieceOn(one.game, 'c5')), 'and answers');
  assert.ok((await call('chess_autoplay', { match_id: one.session, action: 'start' })).isError);
  assert.equal((await state('chess_state', { match_id: two.session })).best, undefined, 'no engine help');
  await one.page.close();
  await two.page.close();
});
