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

/** Opens a game the way a chat app does, and collects every error on the page. Prepare runs in the page first. */
async function openGame(id, size, theme = 'light', prepare) {
  const result = await call('get_game_widget', { game_id: id });
  const data = JSON.stringify({ html: prepare ? html.replace('<head>', () => `<head><script>(${prepare})()</script>`) : html, args: { game_id: id }, result }).replaceAll('<', '\\u003c');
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

test('a move in chess reaches the chat, and its answer reaches the board', async () => {
  const { page, game, session } = await openGame('chess', 'phone');
  const waiting = call('wait_for_chess_move', { match_id: session });
  await game.locator('[aria-label^="e2"]').click();
  await game.locator('[aria-label^="e4"]').click();
  assert.match((await waiting).content[0].text, /The user played e4/);
  call('play_chess_move', { match_id: session, move: 'e5', bubble: 'Hello!' }).catch(() => {});
  await game.getByText('Hello!').waitFor();
  assert.match(await game.locator('[aria-label^="e5"]').getAttribute('aria-label'), /Black pawn/);
  await page.close();
});

/** Stands in for the microphone and the voice of a device. */
const fakeVoice = () => {
  window.spoken = [];
  window.ears = 0;
  Object.defineProperty(window, 'speechSynthesis', {
    value: { speaking: false, cancel() {}, getVoices: () => [{ name: 'Fred', lang: 'en-US' }, { name: 'Ava (Premium)', lang: 'en-US' }, { name: 'Samantha', lang: 'en-US' }], speak(utterance) {
      if (utterance.text) window.spoken.push({ text: utterance.text, voice: utterance.voice?.name, ears: window.ears });
      setTimeout(() => utterance.onend?.(), 30);
    } },
  });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.SpeechRecognition = class {
    start() {
      window.ears++;
      window.hear = (...guesses) => this.onresult({ resultIndex: 0, results: [Object.assign(guesses.map((transcript) => ({ transcript })), { isFinal: true })] });
      this.onstart();
    }
    abort() { window.ears--; this.onend(); }
  };
};

for (const size of Object.keys(SIZES)) {
  test(`the eye opens on a ${size} screen, hears moves and shows the coach's ideas`, async () => {
    const { page, game, session: match_id, errors } = await openGame('chess', size, size === 'small' ? 'dark' : 'light', fakeVoice);
    const inPage = (run, value) => game.locator('body').evaluate(run, value);
    const hear = async (...guesses) => {
      await page.waitForTimeout(600); // the microphone rests while the game speaks
      assert.equal(await inPage(() => window.ears), 1, 'the microphone is open');
      await inPage((_, words) => window.hear(...words), guesses);
      await game.getByRole('button', { name: 'Send' }).click();
    };
    const chat = call('wait_for_chess_move', { match_id });
    await page.waitForTimeout(300);
    await game.getByRole('button', { name: 'Open the eye: talk to a coach' }).click();
    assert.match((await chat).content[0].text, /you are their chess coach/);
    const first = call('coach_chess', { match_id, say: 'Hello, I am your coach.', computer_opponent: true });
    await game.getByText('Hello, I am your coach.').waitFor();
    assert.match((await first).content[0].text, /Ideas from a small engine.*Nf3/s);
    const second = call('coach_chess', { match_id, say: 'A strong start is to take the middle or to bring out a knight. Which one do you like?', ideas: ['e4', 'Nf3'], threats: ['e7e5'] });
    await game.locator('.arrows .idea').nth(1).waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ path: new URL(`eye-${size}.png`, shots).pathname });
    const box = await game.locator('#stage').evaluate((stage) => {
      const parts = [...stage.querySelectorAll('*')].filter((part) => part.offsetParent).map((part) => part.getBoundingClientRect());
      return { bottom: Math.max(...parts.map((part) => part.bottom)), right: Math.max(...parts.map((part) => part.right)), width: window.innerWidth, height: window.innerHeight };
    });
    assert.ok(box.bottom <= box.height + 1 && box.right <= box.width + 1, JSON.stringify(box));

    // Nothing goes out before the user taps Send, and several sentences go together.
    await page.waitForTimeout(600);
    await inPage(() => window.hear('knight to f3'));
    await page.waitForTimeout(300);
    assert.match(await game.locator('[aria-label^="g1"]').getAttribute('aria-label'), /White knight/);
    assert.equal(await game.getByLabel('Type a move or a question').inputValue(), 'knight to f3');
    await game.getByLabel('Type a move or a question').fill('');
    await inPage(() => window.hear('why the'));
    await hear('<b>middle</b>');
    assert.match((await second).content[0].text, /The user said: "why the <b>middle/);
    call('coach_chess', { match_id, say: 'It gives your pieces room.', ideas: ['e4', 'Nf3'] }).catch(() => {});
    await game.getByText('It gives your pieces room.').waitFor();
    await hear('play the second one');
    await game.getByText('The computer played').waitFor({ timeout: 8000 }); // the computer answers
    assert.match(await game.locator('[aria-label^="f3"]').getAttribute('aria-label'), /White knight/);
    await hear('take that back');
    assert.match(await game.locator('[aria-label^="g1"]').getAttribute('aria-label'), /White knight/);

    const spoken = await inPage(() => window.spoken);
    assert.ok(spoken.every(({ voice, ears }) => voice === 'Ava (Premium)' && ears === 0), 'the best voice, with a deaf microphone');
    assert.ok(spoken.length >= 4);
    await game.getByRole('button', { name: 'Close the eye' }).click();
    await page.waitForTimeout(500);
    assert.equal(await inPage(() => window.ears), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('the user hears something at once, and the answer of the coach soon after it is there', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'phone', 'light', fakeVoice);
  await game.getByRole('button', { name: 'Open the eye: talk to a coach' }).click();
  const waiting = call('coach_chess', { match_id, say: 'Hello.', computer_opponent: true });
  await game.getByText('Hello.').waitFor();
  await waiting; // it is the user's turn, with ideas from the engine
  const next = call('coach_chess', { match_id });
  await page.waitForTimeout(1500);
  const send = async (words) => {
    await game.getByLabel('Type a move or a question').fill(words);
    await game.locator('body').evaluate(() => { window.spoken.length = 0; });
    await game.getByRole('button', { name: 'Send' }).click();
  };
  const heard = (text) => game.locator('body').evaluate(async (_, wanted) => {
    const start = Date.now();
    while (!window.spoken.some((said) => said.text.includes(wanted)) && Date.now() - start < 5000) await new Promise((resolve) => setTimeout(resolve, 20));
    return Date.now() - start;
  }, text);
  await send('what should I do');
  const idea = await heard('One idea:');
  assert.ok(idea < 300, `the idea took ${idea} ms`);
  assert.equal(await game.locator('.arrows .idea').count(), 1);
  assert.match((await next).content[0].text, /already told them: "One idea: /);
  await page.waitForTimeout(700);
  assert.equal(await game.locator('.arrows .idea').count(), 1, 'the arrow stays while the coach thinks');
  call('coach_chess', { match_id, say: 'It helps your king. And it is safe.' }).catch(() => {});
  const answer = await heard('It helps your king.');
  assert.ok(answer < 900, `the answer took ${answer} ms`);
  await heard('And it is safe.');
  assert.deepEqual(errors, []);
  await page.close();
});

test('when the coach has left the board, Send writes in the chat', async () => {
  const { page, game, errors } = await openGame('chess', 'phone', 'light', fakeVoice);
  await game.getByRole('button', { name: 'Open the eye: talk to a coach' }).click();
  await page.waitForTimeout(700);
  await game.locator('body').evaluate(() => window.hear('what should I do'));
  await page.screenshot({ path: new URL('eye-send.png', shots).pathname });
  await game.getByRole('button', { name: 'Send' }).click();
  await page.waitForFunction(() => /ui\/message .*what should I do.*coach_chess/.test(window.document.getElementById('log').textContent), null, { timeout: 5000 });
  assert.equal(await game.getByLabel('Type a move or a question').inputValue(), 'what should I do', 'the words come back when the chat refuses them');
  assert.deepEqual(errors, []);
  await page.close();
});

test('in a voice conversation the game is silent, and tells the chat about moves by hand', async () => {
  const { page, game, session: match_id, errors } = await openGame('chess', 'phone', 'light', fakeVoice);
  const inPage = (run) => game.locator('body').evaluate(run);
  await call('coach_chess', { match_id, chat_voice: true });
  await game.getByRole('button', { name: 'The chat is listening' }).waitFor();
  await call('coach_chess', { match_id, play: 'e4' });
  await call('coach_chess', { match_id, say: 'Now bring out a knight.', ideas: ['Nf3'] });
  await game.getByText('Now bring out a knight.').waitFor();
  await game.locator('.arrows .idea').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: new URL('eye-chat-voice.png', shots).pathname });
  assert.deepEqual(await inPage(() => [window.ears, window.spoken]), [0, []], 'no microphone and no voice in the page');

  await game.locator('[aria-label^="g1"]').click();
  await game.locator('[aria-label^="f3"]').click();
  await page.waitForFunction(() => /ui\/message .*I played Knight F 3 on the board.*The computer answered/.test(window.document.getElementById('log').textContent), null, { timeout: 8000 });

  const eye = game.getByRole('button', { name: 'The chat is listening' });
  await eye.click();
  await eye.click();
  await page.waitForTimeout(500);
  assert.equal(await inPage(() => window.ears), 1, 'two taps go back to the microphone of the page');
  assert.deepEqual(errors, []);
  await page.close();
});

test('without a microphone, the coach takes typed or dictated words', async () => {
  const { page, game, errors } = await openGame('chess', 'phone', 'light', () => {
    window.SpeechRecognition = class {
      start() { this.onerror({ error: 'not-allowed' }); this.onend(); }
    };
  });
  await game.getByRole('button', { name: 'Open the eye: talk to a coach' }).click();
  const field = game.getByLabel('Type a move or a question');
  await field.fill('knight to f3');
  await page.waitForTimeout(900); // for the eye to open
  const drawn = await game.locator('.eye canvas').evaluate((canvas) => canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]);
  assert.equal(drawn, 255, 'the eye is there');
  await page.screenshot({ path: new URL('eye-typing.png', shots).pathname });
  await field.press('Enter');
  assert.match(await game.locator('[aria-label^="f3"]').getAttribute('aria-label'), /White knight/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('bridge starts with the computer when no players come', async () => {
  const { page, game } = await openGame('bridge', 'phone');
  await game.getByRole('button', { name: 'Start now' }).click();
  await game.getByText('Your turn to bid').waitFor({ timeout: 15000 });
  await page.close();
});
