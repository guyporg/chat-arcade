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
const count = async (match_id) => (await state('chess_state', { match_id })).moves;

/** Opens the board and taps Start game. */
async function begin(...args) {
  const opened = await openGame('chess', ...args);
  await opened.game.getByRole('button', { name: 'Start game' }).click();
  await opened.game.getByText('Need a hint').waitFor();
  return opened;
}

async function eventually(check, message, time = 12000) {
  const end = Date.now() + time;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** True when every square of the board is as the server says. The engine may take any piece, so no square is certain. */
async function shows(game, match_id) {
  const { fen } = await state('chess_state', { match_id });
  const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const rows = fen.split(' ')[0].split('/');
  for (const [row, text] of rows.entries()) {
    const cells = [...text.replace(/\d/g, (count) => ' '.repeat(count))];
    for (const [column, piece] of cells.entries()) {
      const label = await pieceOn(game, 'abcdefgh'[column] + (8 - row)).catch(() => null);
      if (label === null) return false;
      const wanted = piece === ' ' ? null : `${piece === piece.toUpperCase() ? 'White' : 'Black'} ${names[piece.toLowerCase()]}`;
      if (wanted ? !label.includes(wanted) : /White|Black/.test(label)) return false;
    }
  }
  return true;
}

async function fits(game) {
  const box = await game.locator('#stage').evaluate((stage) => {
    const parts = [...stage.querySelectorAll('.chess > *')].filter((part) => part.offsetParent && getComputedStyle(part).visibility !== 'hidden').map((part) => [part.className, part.getBoundingClientRect()]);
    const edge = (key) => parts.reduce((best, [name, box]) => (box[key] > best[1] ? [name, box[key]] : best), ['', 0]);
    return { bottom: edge('bottom'), right: edge('right'), width: window.innerWidth, height: window.innerHeight };
  });
  assert.ok(box.bottom[1] <= box.height + 1 && box.right[1] <= box.width + 1, JSON.stringify(box));
}

for (const size of Object.keys(SIZES)) {
  test(`1. a match by voice only, on a ${size} screen`, async () => {
    const { page, game, session: match_id, errors } = await openGame('chess', size, size === 'small' ? 'dark' : 'light');
    await game.getByText('Ready to play?').waitFor();
    await game.getByText('Start Voice').waitFor();
    await shot(page, `chess-start-${size}`);
    await tap(game, 'e2').catch(() => {}); // nothing moves before the start
    for (const move of ['e4', 'knight to f3', 'bishop to c4', 'd3']) {
      const answer = await state('chess_move', { match_id, move });
      if (!answer.result) assert.equal(answer.to_move, 'user', answer.summary);
    }
    await eventually(() => shows(game, match_id), 'the board shows the moves');
    await game.getByText(/Need a hint|looks like/).waitFor();
    assert.equal(await game.getByRole('button', { name: /Start game|Undo|Hint|Settings/ }).count(), 0, 'only the board');
    await page.waitForTimeout(400);
    await shot(page, `chess-play-${size}`);
    await fits(game);
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('start by saying it', async () => {
  const { page, game, session: match_id } = await openGame('chess', 'phone');
  await game.getByText('Ready to play?').waitFor();
  await call('chess_control', { match_id, action: 'start' });
  await game.getByText('Need a hint').waitFor();
  await page.close();
});

test('a user who plays without voice does not read about it', async () => {
  const { page, game, errors } = await openGame('chess', 'phone', 'light', { result: await call('get_game_widget', { game_id: 'chess', voice: 'declined' }) });
  await game.getByText('Ready to play?').waitFor();
  await game.getByText('Need a hint').waitFor();
  assert.equal(await game.getByText('Start Voice').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('2. moves by hand reach the coach, who knows how good they were', async () => {
  const { page, game, session: match_id, messages, errors } = await begin('phone');
  await tap(game, 'f2', 'f3');
  assert.match(await pieceOn(game, 'f3'), /White pawn/, 'the move shows at once');
  await page.waitForTimeout(900);
  const seen = await state('chess_state', { match_id });
  assert.deepEqual(seen.events.map(({ type, by }) => `${type} ${by}`), ['move user', 'move engine']);
  assert.ok(seen.user_move.quality && seen.evaluation && seen.engine.startsWith('Stockfish'));
  await call('chess_show', { match_id, ideas: [seen.legal_moves[0]], threats: ['e7e5'], note: 'Look at the middle of the board.' });
  await game.getByText('Look at the middle').waitFor();
  await game.locator('.arrows .idea').waitFor();
  await shot(page, 'chess-coach');
  assert.deepEqual(messages, [], 'the board writes nothing in the chat by itself');
  assert.deepEqual(errors, []);
  await page.close();
});

test('ideas have wooden arrows and numbers, which never hide a piece', async () => {
  for (const size of Object.keys(SIZES)) {
    const { page, game, session: match_id, errors } = await begin(size, size === 'small' ? 'dark' : 'light');
    await call('chess_show', { match_id, ideas: ['Nc3'], reasons: ['brings out a knight'] });
    await game.getByText('Knight to c3').waitFor();
    await game.getByText('Brings out a knight').waitFor();
    assert.equal(await game.locator('.disc').count(), 0, 'one idea needs no number');
    await page.waitForTimeout(500);
    await shot(page, `chess-idea-${size}`);
    await fits(game);
    await call('chess_show', { match_id, ideas: ['e4', 'Nf3', 'd4'], reasons: ['takes the middle', 'brings out a knight', 'opens a way for the bishop'] });
    await game.getByText('Pawn to e4').waitFor();
    await game.getByText('“three”').waitFor();
    assert.equal(await game.locator('.marks .disc').count(), 3);
    await page.waitForTimeout(500);
    await shot(page, `chess-ideas-${size}`);
    await fits(game);
    const layers = await game.locator('.board').evaluate((board) => ['.arrows', '.square .piece', '.marks'].map((name) => Number(getComputedStyle(board.querySelector(name)).zIndex)));
    assert.deepEqual(layers, [1, 2, 3], 'arrows, then pieces, then numbers');
    await tap(game, 'e2', 'e4');
    await eventually(async () => (await game.locator('.arrows .idea').count()) === 0, 'a move clears the ideas');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('3. as a partner, the chat can make a move', async () => {
  const { page, game, session: match_id } = await begin('phone');
  await call('chess_control', { match_id, mode: 'together' });
  const answer = await state('chess_move', { match_id, move: 'd4', mine: true });
  assert.match(answer.summary, /^You played D 4\. The engine played/);
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'd4')), 'the move is on the board');
  await page.close();
});

test('4. five moves for the user, in one call', async () => {
  const { page, game, session: match_id } = await begin('phone');
  const started = Date.now();
  const answer = await state('chess_autoplay', { match_id, action: 'start', turns: 5 });
  assert.ok(Date.now() - started < 9500);
  assert.equal(answer.autoplay.played, 5, JSON.stringify(answer.autoplay));
  assert.equal(answer.to_move, 'user');
  await game.getByText(/Need a hint|looks like/).waitFor();
  await page.close();
});

test('5. the match plays to its end by itself, and the board follows', async () => {
  const { page, game, session: match_id, errors } = await begin('computer');
  await call('chess_control', { match_id, level: 1 });
  await call('chess_autoplay', { match_id, action: 'start', speed: 'fast' });
  await game.getByText('The chat is playing for you').waitFor();
  await page.waitForTimeout(2500);
  await shot(page, 'chess-autoplay');
  const end = await eventually(async () => {
    const now = await state('chess_state', { match_id });
    return now.result && now;
  }, 'the game ends', 150000);
  assert.ok(['the user won', 'the user lost', 'draw'].includes(end.result));
  assert.equal(end.autoplay.why, 'The game is over');
  await game.getByText(/You won|You lost|a draw/).first().waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('6. a move by hand, or the button, stops autoplay at once', async () => {
  const { page, game, session: match_id } = await begin('phone');
  await call('chess_autoplay', { match_id, action: 'start', speed: 'slow' });
  await game.getByText('Move a piece to take over').waitFor();
  await tap(game, 'h2', 'h3');
  await eventually(async () => (await state('chess_state', { match_id })).to_move === 'user', 'the user has control');
  const { moves: played, autoplay } = await state('chess_state', { match_id });
  assert.equal(autoplay.state, 'finished');
  await page.waitForTimeout(3000);
  assert.equal((await state('chess_state', { match_id })).moves, played, 'nothing plays any more');

  await call('chess_autoplay', { match_id, action: 'start', speed: 'slow' });
  await call('chess_autoplay', { match_id, action: 'pause' });
  await game.getByText('Paused').first().waitFor();
  await tap(game, 'a2', 'a3');
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'a3')), 'the user plays');
  assert.equal((await state('chess_state', { match_id })).autoplay.state, 'finished');
  await page.close();
});

test('7. the mode changes during a game, and the game goes on', async () => {
  const { page, game, session: match_id, messages, errors } = await begin('phone', 'light', { accept: true });
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await count(match_id)) === 2, 'the engine answers');
  await call('chess_control', { match_id, mode: 'versus' });
  await page.waitForTimeout(1300);
  await tap(game, 'd2', 'd4');
  await eventually(() => messages.some((text) => /I played d4.*chess_move/.test(text)), 'the chat hears about the move');
  const waiting = await state('chess_state', { match_id });
  assert.equal(waiting.to_move, 'assistant');
  assert.equal((await state('chess_move', { match_id, move: waiting.legal_moves[0] })).to_move, 'user');
  await call('chess_control', { match_id, mode: 'coach' });
  assert.equal(await count(match_id), 4, 'no move was lost');
  assert.deepEqual(errors, []);
  await page.close();
});

test('8. the review shows the mistakes, and they become puzzles', async () => {
  const { page, game, session: match_id, errors } = await begin('phone');
  await call('chess_control', { match_id, mode: 'versus' });
  for (const [mine, theirs] of [['f3', 'e5'], ['g4', 'Qh4']]) {
    await call('chess_move', { match_id, move: mine });
    await call('chess_move', { match_id, move: theirs });
  }
  await game.getByText('You lost').waitFor();
  await game.getByText('Ask the chat to review').waitFor();
  await shot(page, 'chess-end');
  const { review } = await state('chess_analyze', { match_id, review: true });
  const worst = review.moments.find(({ by, better }) => by === 'user' && better);
  await call('chess_show', { match_id, after_move: worst.position, ideas: [worst.better], note: `Here, ${worst.better} was stronger.` });
  await game.getByText('was stronger').waitFor();
  await game.locator('.arrows .idea').waitFor();
  assert.ok(await game.getByText('You lost').isHidden(), 'the result makes room');
  await page.waitForTimeout(400);
  await shot(page, 'chess-review');
  await tap(game, 'a4'); // back to the end
  await game.getByText('You lost').waitFor();
  await eventually(async () => !(await call('chess_practice', { match_id, kind: 'my_mistakes' })).isError, 'the mistake is a puzzle now');
  await game.getByText('From your own game').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('9. a reopened board finds its match, also after a server restart', async () => {
  const { page, game, session: match_id, errors } = await begin('phone');
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await count(match_id)) === 2, 'the engine answers');
  await page.waitForTimeout(1300);
  await stop.server();
  await tap(game, 'd2', 'd4');
  await game.getByText('does not answer').waitFor();
  await stop.restart();
  await eventually(async () => (await count(match_id)) === 4, 'the move arrives after the restart', 20000);
  await call('control_game', { session_id: match_id, action: 'exit_full_screen' });
  await page.locator('#reload').click();
  await eventually(() => shows(game, match_id), 'the reopened board has the match');
  assert.equal(await game.getByText('Ready to play?').isVisible(), false);
  assert.deepEqual(errors, []);
  await page.close();
});

test('10. a whole game on a phone, by touch', async () => {
  const { page, game, session: match_id, errors } = await begin('small');
  await call('chess_control', { match_id, level: 1 });
  let played = 0;
  for (; played < 90; played++) {
    const now = await state('chess_state', { match_id });
    if (now.result) break;
    const best = now.best[0].split(' ')[0];
    // The user asks for a hint, and follows the arrow that the chat draws.
    await call('chess_show', { match_id, ideas: [best] });
    await game.locator('.arrows .idea').first().waitFor();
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
  await game.getByRole('button', { name: 'Play again' }).click();
  await game.getByText('Need a hint').waitFor();
  assert.equal(await count(match_id), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('trying moves, and openings, leave the game alone', async () => {
  const { page, game, session: match_id, errors } = await begin('computer', 'dark');
  await tap(game, 'e2', 'e4');
  await eventually(async () => (await count(match_id)) === 2, 'the engine answers');
  await call('chess_practice', { match_id, kind: 'what_if' });
  await game.getByText('Try any moves').waitFor();
  await tap(game, 'd2', 'd4');
  await eventually(async () => /White pawn/.test(await pieceOn(game, 'd4')), 'the try is on the board');
  await call('chess_control', { match_id, action: 'leave_practice' });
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
  await one.game.getByText('Need a hint').waitFor();
  assert.equal(await two.game.getByText('Ready to play?').isVisible(), false);
  await tap(one.game, 'e2', 'e4');
  await eventually(async () => /White pawn/.test(await pieceOn(two.game, 'e4')), 'the friend sees the move');
  await tap(two.game, 'c7', 'c5');
  await eventually(async () => /Black pawn/.test(await pieceOn(one.game, 'c5')), 'and answers');
  assert.ok((await call('chess_autoplay', { match_id: one.session, action: 'start' })).isError);
  assert.equal((await state('chess_state', { match_id: two.session })).best, undefined, 'no engine help');
  await one.page.close();
  await two.page.close();
});
