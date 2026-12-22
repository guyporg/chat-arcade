import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../games/bridge/engine.js';
import endpoint from '../api/mcp.js';
import { gameServers } from '../src/games.js';

const engine = globalThis.BridgeEngine;

/** The same "random" deals every time. */
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test('scores contracts by the duplicate table', () => {
  const points = (contract, tricks, vulnerable = '') => {
    const [, level, strain, doubled] = /^(\d)([CDHSN])(X*)$/.exec(contract);
    return engine.score({ level: Number(level), strain: 'CDHSN'.indexOf(strain), doubled: doubled.length, declarer: 2 }, tricks, vulnerable).points;
  };
  for (const [contract, tricks, plain, vulnerable] of [
    ['1N', 7, 90, 90], ['1N', 8, 120, 120], ['2S', 8, 110, 110], ['3N', 9, 400, 600], ['4H', 11, 450, 650], ['5C', 11, 400, 600],
    ['6S', 12, 980, 1430], ['7N', 13, 1520, 2220], ['2HX', 8, 470, 670], ['1CX', 8, 240, 340], ['4SXX', 10, 880, 1080],
    ['3N', 8, -50, -100], ['4S', 7, -150, -300], ['4SX', 9, -100, -200], ['4SX', 7, -500, -800], ['4SX', 6, -800, -1100], ['4SXX', 9, -200, -400],
  ]) {
    assert.equal(points(contract, tricks), plain, `${contract} ${tricks}`);
    assert.equal(points(contract, tricks, 'NS'), vulnerable, `${contract} ${tricks} vulnerable`);
  }
});

test('runs an auction: legal calls, the declarer and passing out', () => {
  const deal = engine.deal(1, seeded(1)); // North deals
  const after = (text) => engine.replay({ ...deal, actions: text.split(' ').filter(Boolean) });
  assert.equal(after('1S 1H'), null, 'a bid must be higher');
  assert.equal(after('X'), null);
  assert.equal(after('1S P P X P 2H P P').phase, 'auction');
  const v = after('1H P 2H P 4H X P P P');
  assert.deepEqual([v.contract.declarer, v.contract.level, v.contract.doubled, v.dummy, v.turn], [0, 4, 1, 2, 1]);
  assert.equal(after('1H X XX P P P').contract.doubled, 2);
  assert.equal(after('P P P').phase, 'auction');
  assert.deepEqual([after('P P P P').phase, after('P P P P').result.points], ['over', 0]);
});

test('reads cards and calls the way people write them', () => {
  const deal = engine.deal(1, seeded(2));
  const v = engine.replay(deal);
  for (const text of ['1NT', '1n', '1 NT']) assert.equal(engine.parse(v, text), '1N');
  assert.equal(engine.parse(v, 'pass'), 'P');
  assert.equal(engine.parse(v, '1♠'), '1S');
  assert.equal(engine.parse(v, 'double'), null);
});

test('the user plays both hands when North or South declares', () => {
  const deal = engine.deal(1, seeded(3));
  const north = engine.replay({ ...deal, actions: ['1S', 'P', 'P', 'P'] });
  assert.equal(engine.actor(north), 1, 'East leads');
  assert.deepEqual(engine.visible(north, 2), [2], 'nobody shows cards before the lead');
  const lead = engine.legal(north)[0];
  const led = engine.replay({ ...deal, actions: ['1S', 'P', 'P', 'P', lead] });
  assert.equal(engine.actor(led), 2);
  assert.deepEqual(engine.visible(led, 2).sort(), [0, 2]);
  assert.deepEqual(engine.visible(led, 1).sort(), [1, 2], 'East sees the dummy, not North');
});

test('the computer finishes every deal with legal, sensible play', () => {
  const random = seeded(7);
  let made = 0;
  let contracts = 0;
  let passed = 0;
  let tooHigh = 0;
  for (let number = 1; number <= 120; number++) {
    const deal = engine.deal(number, random);
    let v = engine.replay(deal);
    while (v.phase !== 'over') {
      deal.actions.push(engine.choose(v, engine.actor(v)));
      v = engine.replay(deal);
      assert.ok(v, `deal ${number}: ${deal.actions.join(' ')}`);
      assert.ok(deal.actions.length < 100);
    }
    if (!v.contract) { passed++; continue; }
    assert.equal(v.tricks[0] + v.tricks[1], 13);
    contracts++;
    if (v.result.made >= 0) made++;
    if (v.result.made <= -4) tooHigh++;
  }
  assert.ok(made / contracts > 0.5, `made ${made} of ${contracts}`);
  assert.ok(tooHigh / contracts < 0.12, `${tooHigh} contracts failed badly`);
  assert.ok(passed < 30);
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
const { limits } = gameServers.get('bridge');
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

test('three players from the chat finish a deal, and each sees only its own cards', async () => {
  const { structuredContent, content } = await call('get_game_widget', { game_id: 'bridge' });
  const { match_id } = structuredContent;
  assert.match(content[0].text, /three now.*Prompt for west.*Prompt for north.*Prompt for east/s);
  const sync = (args = {}) => call('sync_bridge', { match_id, ...args }).then((result) => result.structuredContent);
  assert.equal((await sync()).known, false);
  const { hands } = JSON.parse((await sync({ restore: '' })).table.saved);

  let over = false;
  const texts = {};
  const player = async (name, seat) => {
    let args = {};
    while (!over) {
      const { content: [{ text }] } = await call('play_bridge', { match_id, seats: [name], ...args });
      if (/The deal is over/.test(text)) { over = true; return text; }
      args = {};
      const legal = /Your legal calls: (.*)|Legal cards: (.*)/.exec(text);
      if (!legal) continue;
      (texts[seat] ??= []).push(text);
      args = { action: legal[1] ? (text.includes('NT') && !/1NT|[2-7]NT/.test(text.split('Your legal calls')[0]) ? '1NT' : 'Pass') : legal[2].split(', ')[0], bubble: 'Good luck!' };
      if (legal[1] && !legal[1].includes(args.action)) args.action = 'Pass';
    }
  };
  limits.hold = 300;
  const players = [player('west', 3), player('north', 0), player('east', 1)];
  await pause(20);
  let state = await sync();
  assert.deepEqual(state.seats, { 0: 'chat', 1: 'chat', 3: 'chat' });
  for (let i = 0; i < 400 && state.table.phase !== 'over'; i++) {
    state = await sync(state.table.mine ? { action: state.table.legal[0], step: state.table.step } : {});
    await pause(4);
  }
  assert.equal(state.table.phase, 'over');
  assert.match((await Promise.all(players)).find(Boolean), /by (North|East|South|West)/);

  const auction = (seat) => texts[seat].find((text) => text.includes('Your legal calls'));
  for (const seat of [0, 1, 3]) {
    const mine = /Your cards: (.*)/.exec(auction(seat))[1];
    const cards = mine.split('  ').flatMap((part) => part.slice(3).split(' ').filter((rank) => rank !== '-').map((rank) => part[0] + rank));
    assert.deepEqual(cards.sort(), hands[seat].map(engine.cardName).sort());
    assert.doesNotMatch(auction(seat), /Dummy/);
  }
  assert.ok(!('0' in state.table.hands) || state.table.contract, 'the user never gets hidden hands to show');
  limits.hold = 50000;
});

test('the computer takes empty seats, and a page restores its table', async () => {
  const match_id = 'bridgetestempty';
  const sync = (args = {}) => call('sync_bridge', { match_id, ...args }).then((result) => result.structuredContent);
  let state = await sync({ restore: '' });
  assert.equal(state.seats[0], 'waiting');
  state = await sync({ action: 'computer' });
  assert.equal(state.seats[0], 'computer');
  await pause(950);
  state = await sync();
  assert.equal(state.table.calls.length, 1, 'North, the dealer, has called');
  const other = 'bridgetestrestored';
  const restored = await call('sync_bridge', { match_id: other, restore: state.table.saved });
  assert.deepEqual(restored.structuredContent.table.calls, state.table.calls);
  const bad = await call('sync_bridge', { match_id: 'bridgetestbad', restore: '{"number":1}' });
  assert.equal(bad.structuredContent.table.calls.length, 0);
});
