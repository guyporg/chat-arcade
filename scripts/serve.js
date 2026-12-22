// Plain Node server, for local work and for hosts such as Render.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { handleMcp } from '../src/arcade.js';
import { findGame, widgetHtml } from '../src/games.js';

const port = Number(process.env.PORT ?? 3000);
const home = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

async function route(request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/mcp') return handleMcp(request);
  if (pathname === '/') return html(home);
  // /play/solitaire runs a game without a chat, for quick checks while developing.
  if (pathname.startsWith('/play/') && findGame(pathname.slice(6))) return html(widgetHtml);
  return html('Not found', 404);
}

createServer(async (req, res) => {
  try {
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const request = new Request(new URL(req.url, `http://localhost:${port}`), {
      method: req.method,
      headers: Object.entries(req.headers).flatMap(([name, value]) => [value].flat().map((item) => [name, item])),
      ...(hasBody && { body: req, duplex: 'half' }),
    });
    const response = await route(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    res.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, () => {
  console.log(`MCP server   http://localhost:${port}/mcp`);
  console.log(`Play locally http://localhost:${port}/play/solitaire`);
});
