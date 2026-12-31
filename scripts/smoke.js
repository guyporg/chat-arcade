// Checks a running server from the outside, as a chat app would see it. It needs no packages.
// Usage: npm run smoke -- https://chat-arcade.onrender.com
const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/+$/, '');
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

async function rpc(method, params = {}) {
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`${method} answered ${response.status}`);
  const body = await response.text();
  const message = JSON.parse(body.startsWith('{') ? body : body.split('\n').find((line) => line.startsWith('data: {')).slice(6));
  if (message.error || message.result.isError) throw new Error(`${method} failed: ${JSON.stringify(message.error ?? message.result.content)}`);
  return message.result;
}

// A free server sleeps, and a new one needs time to start.
for (let attempt = 1; ; attempt++) {
  try {
    const response = await fetch(base, { signal: AbortSignal.timeout(20000) });
    if (response.ok) break;
    throw new Error(`The home page answered ${response.status}`);
  } catch (error) {
    if (attempt === 30) throw error;
    await wait(attempt < 10 ? 1000 : 5000);
  }
}

const planned = await fetch(`${base}/preview/spades`, { signal: AbortSignal.timeout(20000) });
if (!planned.ok) throw new Error(`The Spades preview answered ${planned.status}`);

const { tools } = await rpc('tools/list');
const { games } = (await rpc('tools/call', { name: 'search_games', arguments: {} })).structuredContent;
if (!games.length) throw new Error('The server has no games.');
for (const { id } of games) await rpc('tools/call', { name: 'get_game_widget', arguments: { game_id: id } });
// Plays two moves of chess, to see that the engine works there, and how fast.
const { match_id } = (await rpc('tools/call', { name: 'get_game_widget', arguments: { game_id: 'chess' } })).structuredContent;
const times = [];
let engine = '';
for (const move of ['e4', 'Nf3', 'Nc3']) {
  const started = Date.now();
  const state = (await rpc('tools/call', { name: 'chess_move', arguments: { match_id, move } })).structuredContent;
  if (state.to_move !== 'user') throw new Error(`The engine did not answer ${move}: ${state.summary}`);
  engine = state.engine;
  times.push(`${((Date.now() - started) / 1000).toFixed(1)} s`);
}
console.log(`Chess: ${engine} answered in ${times.join(', ')}`);
const uri = tools.find(({ name }) => name === 'get_game_widget')._meta.ui.resourceUri;
const page = (await rpc('resources/read', { uri })).contents[0].text;
for (const { id } of games) if (!page.includes(`Arcade.register('${id}'`)) throw new Error(`${id} is missing from the page.`);
console.log(`${base} works: ${tools.length} tools, ${games.length} games (${games.map(({ id }) => id).join(', ')}), ${Math.round(page.length / 1024)} KB page`);
