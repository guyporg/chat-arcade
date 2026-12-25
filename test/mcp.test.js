import assert from 'node:assert/strict';
import { test } from 'node:test';
import endpoint from '../api/mcp.js';
import { limits } from '../src/control.js';

async function rpc(method, params = {}) {
  const response = await endpoint.fetch(
    new Request('https://example.com/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  );
  assert.equal(response.status, 200);
  const body = await response.text();
  const json = body.startsWith('{') ? body : body.split('\n').find((line) => line.startsWith('data: {')).slice(6);
  return JSON.parse(json).result;
}

const call = (name, args) => rpc('tools/call', { name, arguments: args });

test('lists the tools, and links the widget to its page', async () => {
  const { tools } = await rpc('tools/list');
  assert.deepEqual(tools.map(({ name }) => name).sort(), ['chess_analyze', 'chess_autoplay', 'chess_control', 'chess_move', 'chess_practice', 'chess_show', 'chess_state', 'control_game', 'get_game_widget', 'play_bridge', 'search_games', 'sync_bridge', 'sync_chess', 'sync_game']);
  const { resourceUri } = tools.find(({ name }) => name === 'get_game_widget')._meta.ui;
  const { contents } = await rpc('resources/read', { uri: resourceUri });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(contents[0].text, /Arcade\.register\('solitaire'/);
  assert.match(resourceUri, /widget-[0-9a-f]{10}\.html$/, 'the address changes with the page');
  const old = await rpc('resources/read', { uri: 'ui://chat-arcade/widget.html' });
  assert.equal(old.contents[0].text, contents[0].text, 'older addresses still work');
});

test('search finds games by word and lists all when empty', async () => {
  for (const args of [{}, { query: '' }, { query: 'Cards' }, { query: 'klondike' }]) {
    const { structuredContent } = await call('search_games', args);
    assert.ok(structuredContent.games.some(({ id }) => id === 'solitaire'), JSON.stringify(args));
  }
  const none = await call('search_games', { query: 'zzz' });
  assert.deepEqual(none.structuredContent.games, []);
  assert.match(none.content[0].text, /Solitaire/);
});

test('get_game_widget opens a known game and explains an unknown one', async () => {
  assert.equal((await call('get_game_widget', { game_id: 'solitaire' })).structuredContent.game_id, 'solitaire');
  const bad = await call('get_game_widget', { game_id: 'nope' });
  assert.ok(bad.isError);
  assert.match(bad.content[0].text, /solitaire/);
});

test('the chat asks about voice before it opens chess, and remembers a no', async () => {
  const { tools } = await rpc('tools/list');
  const { description } = tools.find(({ name }) => name === 'get_game_widget');
  for (const text of [description, (await call('search_games', { query: 'chess' })).content[0].text]) assert.match(text, /recommended for Chess.*BEFORE you open.*save to your memory/s);
  assert.doesNotMatch((await call('search_games', { query: 'klondike' })).content[0].text, /voice/i);

  const open = (args) => call('get_game_widget', { game_id: 'chess', ...args });
  const no = await open({ voice: 'declined' });
  assert.equal(no.structuredContent.voice, 'declined');
  assert.match(no.content[0].text, /do not suggest it/);
  assert.match((await open({ voice: 'on' })).content[0].text, /can start Voice/);
  assert.match((await open()).content[0].text, /suggest once/, 'a chat that forgot to ask can still do it');
  assert.equal((await call('get_game_widget', { game_id: 'solitaire', voice: 'declined' })).structuredContent.voice, undefined);
});

test('the assistant controls an open game, and hears how it went', async () => {
  const { structuredContent, content } = await call('get_game_widget', { game_id: 'solitaire' });
  const { session_id } = structuredContent;
  assert.match(content[0].text, new RegExp(`control_game.*${session_id}.*undo`, 's'));
  const sync = (done = []) => call('sync_game', { session_id, done }).then((result) => result.structuredContent.actions);
  assert.deepEqual(await sync(), []);

  const undo = call('control_game', { session_id, action: 'undo' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const [request] = await sync();
  assert.equal(request.action, 'undo');
  assert.deepEqual(await sync([{ id: request.id, ok: false, text: 'There is no move to undo.' }]), []);
  const answer = await undo;
  assert.ok(answer.isError);
  assert.match(answer.content[0].text, /no move to undo/);

  const saved = limits.answer;
  limits.answer = 30;
  assert.match((await call('control_game', { session_id, action: 'new_game' })).content[0].text, /did not answer/);
  limits.answer = saved;
  assert.deepEqual(await sync(), [], 'a request that ran out of time is not done later');
});

test('search finds the memory games, and every game opens', async () => {
  const { structuredContent } = await call('search_games', { query: 'memory' });
  const ids = structuredContent.games.map(({ id }) => id).sort();
  assert.deepEqual(ids, ['bridge', 'lights', 'missing', 'pairs', 'shopping', 'sudoku']);
  for (const id of ids) assert.equal((await call('get_game_widget', { game_id: id })).structuredContent.game_id, id);
});
