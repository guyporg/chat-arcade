import assert from 'node:assert/strict';
import { test } from 'node:test';
import endpoint from '../api/mcp.js';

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
  assert.deepEqual(tools.map(({ name }) => name).sort(), ['get_game_widget', 'play_chess_move', 'search_games', 'sync_chess_match', 'wait_for_chess_move']);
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
