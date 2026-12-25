// Opens every game in the stand-in chat app, in a real browser with a real server, on several screen sizes.
// Run it with: npm run test:browser
/* global window */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { games } from '../src/games.js';

const PORT = 4173;
const SIZES = { phone: [390, 760], small: [360, 600], sideways: [780, 360], computer: [1000, 700] };
const shots = new URL('./screenshots/', import.meta.url);
const host = readFileSync(new URL('../test-host/host.html', import.meta.url), 'utf8');
let server;
let browser;
let html;

async function rpc(method, params = {}) {
  const response = await fetch(`http://localhost:${PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await response.text();
  return JSON.parse(body.startsWith('{') ? body : body.split('\n').find((line) => line.startsWith('data: {')).slice(6)).result;
}
const call = (name, args) => rpc('tools/call', { name, arguments: args });

before(async () => {
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  server = spawn(process.execPath, ['scripts/serve.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', (code) => reject(new Error(`The server stopped with code ${code}.`)));
  });
  const { tools } = await rpc('tools/list');
  const uri = tools.find(({ name }) => name === 'get_game_widget')._meta.ui.resourceUri;
  html = (await rpc('resources/read', { uri })).contents[0].text;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});

after(async () => {
  await browser?.close();
  server?.kill();
});

/** Opens a game the way a chat app does, and collects every error on the page. */
async function openGame(id, size, theme = 'light') {
  const result = await call('get_game_widget', { game_id: id });
  const data = JSON.stringify({ html, args: { game_id: id }, result }).replaceAll('<', '\\u003c');
  const [width, height] = SIZES[size];
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('callServer', (params) => rpc('tools/call', params));
  const body = host.replace('"PREVIEW_DATA"', () => data).replace("theme: 'light'", `theme: '${theme}'`);
  const address = `http://localhost:${PORT}/test-host`;
  await page.route(address, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }));
  await page.goto(address);
  const game = page.frameLocator('iframe');
  await game.locator('#stage button:visible').first().waitFor();
  await page.waitForTimeout(400);
  return { page, game, errors, session: result.structuredContent.session_id };
}

for (const { id, title } of games) {
  for (const size of Object.keys(SIZES)) {
    test(`${title} fits on a ${size} screen`, async () => {
      const { page, game, errors } = await openGame(id, size, size === 'small' ? 'dark' : 'light');
      await page.screenshot({ path: new URL(`${id}-${size}.png`, shots).pathname });
      assert.match(await page.locator('#frame').getAttribute('class'), /fullscreen/, 'a new game opens in full screen');
      const view = await game.locator('#stage').evaluate((stage) => {
        const parts = [...stage.querySelectorAll('*')].filter((part) => part.offsetParent).map((part) => part.getBoundingClientRect());
        return {
          top: Math.min(...parts.map((part) => part.top)), bottom: Math.max(...parts.map((part) => part.bottom)), right: Math.max(...parts.map((part) => part.right)),
          width: window.innerWidth, height: window.innerHeight,
        };
      });
      assert.ok(view.top < 40, `starts at the top, not at ${view.top}`);
      assert.ok(view.bottom <= view.height + 1, `ends at ${view.bottom} of ${view.height}`);
      assert.ok(view.right <= view.width + 1, `is ${view.right} wide of ${view.width}`);
      assert.deepEqual(errors, []);
      await page.close();
    });
  }
}

test('the chat controls a game, and the game answers', async () => {
  const { page, game, session } = await openGame('solitaire', 'phone');
  await game.locator('button.slot').click({ force: true });
  assert.equal(await game.locator('#status').textContent(), '1 move');
  const { content, isError } = await call('control_game', { session_id: session, action: 'undo' });
  assert.ok(!isError, content[0].text);
  assert.equal(await game.locator('#status').textContent(), '0 moves');
  await page.close();
});

test('against the chat, a move reaches it, and its answer reaches the board', async () => {
  const { page, game, session } = await openGame('chess', 'phone');
  await call('control_game', { session_id: session, action: 'play_against_chat' });
  const waiting = call('wait_for_chess_move', { match_id: session });
  await game.locator('[aria-label^="e2"]').click();
  await game.locator('[aria-label^="e4"]').click();
  assert.match((await waiting).content[0].text, /The user played e4/);
  call('play_chess_move', { match_id: session, move: 'e5', bubble: 'Hello!' }).catch(() => {});
  await game.getByText('Hello!').waitFor();
  assert.match(await game.locator('[aria-label^="e5"]').getAttribute('aria-label'), /Black pawn/);
  await page.close();
});

for (const size of Object.keys(SIZES)) {
  test(`the coach talks, plays and draws on a ${size} screen`, async () => {
    const { page, game, session: match_id, errors } = await openGame('chess', size, size === 'small' ? 'dark' : 'light');
    await game.getByRole('button', { name: 'Start Voice' }).waitFor();
    await call('coach_chess', { match_id, voice: true, play: 'e4' });
    await game.getByText('The computer played').waitFor();
    await call('coach_chess', { match_id, say: 'Now bring out a knight. It helps your king and looks at the middle of the board.', ideas: ['Nf3', 'Nc3'], threats: ['d8h4'] });
    await game.locator('.arrows .idea').nth(1).waitFor();
    assert.equal(await game.getByRole('button', { name: 'Start Voice' }).count(), 0, 'no offer during a voice conversation');
    await page.waitForTimeout(500);
    await page.screenshot({ path: new URL(`coach-${size}.png`, shots).pathname });
    const box = await game.locator('#stage').evaluate((stage) => {
      const parts = [...stage.querySelectorAll('*')].filter((part) => part.offsetParent).map((part) => part.getBoundingClientRect());
      return { bottom: Math.max(...parts.map((part) => part.bottom)), right: Math.max(...parts.map((part) => part.right)), width: window.innerWidth, height: window.innerHeight };
    });
    assert.ok(box.bottom <= box.height + 1 && box.right <= box.width + 1, JSON.stringify(box));

    await game.locator('[aria-label^="g1"]').click();
    await game.locator('[aria-label^="f3"]').click();
    await page.waitForTimeout(2500);
    assert.match((await call('coach_chess', { match_id })).content[0].text, /Since you last looked: the user played Knight F 3, the engine played/);
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('Start Voice goes back to the message box, and Ask coach writes in the chat', async () => {
  const { page, game, errors } = await openGame('chess', 'phone');
  await game.getByRole('button', { name: 'Start Voice' }).click();
  await game.getByText('Tap the voice button next to the message box').waitFor();
  assert.doesNotMatch((await page.locator('#frame').getAttribute('class')) ?? '', /fullscreen/);
  await page.screenshot({ path: new URL('coach-how.png', shots).pathname });
  await game.getByRole('button', { name: 'OK', exact: true }).click();
  await game.locator('[aria-label^="e2"]').click();
  await game.locator('[aria-label^="e4"]').click();
  await game.getByRole('button', { name: 'Ask coach' }).click({ timeout: 8000 });
  await page.waitForFunction(() => /ui\/message .*coach_chess/.test(window.document.getElementById('log').textContent), null, { timeout: 5000 });
  assert.deepEqual(errors, []);
  await page.close();
});

test('bridge starts with the computer when no players come', async () => {
  const { page, game } = await openGame('bridge', 'phone');
  await game.getByRole('button', { name: 'Start now' }).click();
  await game.getByText('Your turn to bid').waitFor({ timeout: 15000 });
  await page.close();
});
