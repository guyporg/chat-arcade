// Opens games in the stand-in chat app, in a real browser with a real server.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

export const SIZES = { phone: [390, 760], small: [360, 600], sideways: [780, 360], computer: [1000, 700] };
export const shots = new URL('./screenshots/', import.meta.url);
const host = readFileSync(new URL('../test-host/host.html', import.meta.url), 'utf8');
let PORT;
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
export const call = (name, args) => rpc('tools/call', { name, arguments: args });

async function serve() {
  server = spawn(process.execPath, ['scripts/serve.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', (code) => reject(new Error(`The server stopped with code ${code}.`)));
  });
}

export async function start(port) {
  PORT = port;
  mkdirSync(shots, { recursive: true });
  await serve();
  const { tools } = await rpc('tools/list');
  const uri = tools.find(({ name }) => name === 'get_game_widget')._meta.ui.resourceUri;
  html = (await rpc('resources/read', { uri })).contents[0].text;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
}

export async function stop() {
  await browser?.close();
  server?.kill();
}
/** Stops only the server, and starts another one, as when a host restarts it. */
stop.server = () => new Promise((resolve) => { server.once('exit', resolve); server.kill(); });
stop.restart = serve;

/** Opens the preview of a planned game, without a chat app. */
export async function openPreview(id, size, screen) {
  const [width, height] = SIZES[size];
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  await page.goto(`http://localhost:${PORT}/preview/${id}#${screen}`);
  return { page, errors };
}

/** Opens a game the way a chat app does, and collects every error on the page. */
export async function openGame(id, size, theme = 'light', { result, accept = false } = {}) {
  result ??= await call('get_game_widget', { game_id: id });
  const data = JSON.stringify({ html, args: { game_id: id }, result }).replaceAll('<', '\\u003c');
  const [width, height] = SIZES[size];
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const messages = [];
  await page.exposeFunction('chatMessage', (text) => { messages.push(text); return accept; });
  await page.exposeFunction('callServer', (params) => rpc('tools/call', params).catch(() => ({ isError: true, content: [{ type: 'text', text: 'No server.' }] })));
  const body = host.replace('"PREVIEW_DATA"', () => data).replace("theme: 'light'", `theme: '${theme}'`);
  const address = `http://localhost:${PORT}/test-host`;
  await page.route(address, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }));
  await page.goto(address);
  const game = page.frameLocator('iframe');
  await game.locator('#stage button:visible').first().waitFor();
  await page.waitForTimeout(400);
  return { page, game, errors, messages, result, session: result.structuredContent.session_id };
}
