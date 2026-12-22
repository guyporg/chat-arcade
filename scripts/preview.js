// Starts the real server, talks to it the way a chat app does, and writes a page that plays the result.
// Usage: npm run preview -- [game id] [output file]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [gameId = 'solitaire', output = resolve(root, 'preview', `${gameId}.html`)] = process.argv.slice(2);

const port = await new Promise((done) => {
  const probe = createServer().listen(0, () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});

const server = spawn(process.execPath, ['scripts/serve.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
});

try {
  await new Promise((done, fail) => {
    server.stdout.once('data', done);
    server.once('exit', (code) => fail(new Error(`The server stopped with code ${code}.`)));
  });

  const client = new Client({ name: 'chat-arcade-preview', version: '0.1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));

  const { tools } = await client.listTools();
  console.log(`tools            ${tools.map(({ name }) => name).join(', ')}`);

  const search = await client.callTool({ name: 'search_games', arguments: {} });
  console.log(`search_games     ${search.structuredContent.games.map(({ id }) => id).join(', ')}`);

  const args = { game_id: gameId };
  const result = await client.callTool({ name: 'get_game_widget', arguments: args });
  if (result.isError) throw new Error(result.content[0].text);
  console.log(`get_game_widget  ${result.structuredContent.title}`);

  // Follow the link on the tool, as a chat app would.
  const uri = tools.find(({ name }) => name === 'get_game_widget')._meta.ui.resourceUri;
  const { contents } = await client.readResource({ uri });
  console.log(`widget           ${uri}, ${Math.round(contents[0].text.length / 1024)} KB`);
  await client.close();

  const data = JSON.stringify({ html: contents[0].text, args, result }).replaceAll('<', '\\u003c');
  const page = readFileSync(resolve(root, 'test-host/host.html'), 'utf8').replace('"PREVIEW_DATA"', () => data);
  mkdirSync(dirname(resolve(output)), { recursive: true });
  writeFileSync(output, page);
  console.log(`preview          ${resolve(output)}`);
} catch (error) {
  console.error(`Preview failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  server.kill();
}
