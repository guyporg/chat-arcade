// The preview of Spades: every screen fits, and the table plays a whole round.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { SIZES, openPreview, shots, start, stop } from './helpers.js';

before(() => start(4623));
after(stop);

for (const size of Object.keys(SIZES)) {
  test(`every screen fits a ${size} page`, async () => {
    const { page, errors } = await openPreview('spades', size, 'start');
    const tabs = await page.locator('.tabs button').all();
    assert.equal(tabs.length, 9);
    for (const tab of tabs) {
      await tab.click();
      const name = await tab.textContent();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} is not too wide`);
      const [box, bid] = await Promise.all(['.bids', '.seat.north'].map((part) => page.locator(part).first().boundingBox({ timeout: 100 }).catch(() => null)));
      if (box && bid) assert.ok(box.y >= bid.y + bid.height, 'the bids do not cover the partner');
      await page.screenshot({ path: fileURLToPath(new URL(`spades-${name.replace(/\W+/g, '-').toLowerCase()}-${size}.png`, shots)), fullPage: true });
    }
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('a whole round, with help from the chat', async () => {
  const { page, errors } = await openPreview('spades', 'phone', 'start');
  await page.getByRole('button', { name: 'Start game' }).click();
  await page.getByRole('button', { name: 'How much should I bid?' }).click();
  await page.getByText(/I would bid/).waitFor();
  await page.locator('.bids .idea').click();
  for (let count = 13; count > 0; count--) {
    const card = page.locator('.hand .card:enabled').first();
    await card.waitFor({ timeout: 15000 });
    assert.equal(await page.locator('.hand .card').count(), count);
    if (count === 10) {
      await page.getByRole('button', { name: 'Which card should I play?' }).click();
      await page.locator('.hand .idea').click();
    } else await card.click({ position: { x: 12, y: 12 } });
  }
  await page.getByText(/We (made|missed) our bid/).waitFor({ timeout: 15000 });
  const tricks = await page.locator('.score tr', { hasText: 'Tricks' }).locator('td').allTextContents();
  assert.equal(tricks.map(Number).reduce((a, b) => a + b), 13);
  await page.getByRole('button', { name: 'Next round' }).click();
  await page.locator('.bids').waitFor({ timeout: 15000 });
  assert.deepEqual(errors, []);
  await page.close();
});
