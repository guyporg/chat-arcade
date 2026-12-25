// Opens every game on several screen sizes. Run it with: npm run test:browser
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { games } from '../src/games.js';
import { call, openGame, shots, SIZES, start, stop } from './helpers.js';

before(() => start(4173));
after(stop);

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

test('bridge starts with the computer when no players come', async () => {
  const { page, game } = await openGame('bridge', 'phone');
  await game.getByRole('button', { name: 'Start now' }).click();
  await game.getByText('Your turn to bid').waitFor({ timeout: 15000 });
  await page.close();
});
