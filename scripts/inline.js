// Prints one game as a small HTML fragment, for chat tools that draw HTML inline.
// It skips the MCP server, so it shows the game but does not test the connection.
// Usage: npm run -s inline -- [game id]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { findGame } from '../src/games.js';

const id = process.argv[2] ?? 'solitaire';
const game = findGame(id);
if (!game) throw new Error(`There is no game "${id}".`);
if (game.needsChat) throw new Error(`${game.title} plays against the chat, so it needs the MCP server.`);

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// Inside a chat the page belongs to the host, so the table colour goes on a wrapper instead of the body.
const shell = read('widget/shell.css').replace(/^body \{/m, '.arcade { border-radius: 12px;');
const css = [shell, ...game.styles.map((file) => read(`games/${id}/${file}`))].join('\n');
const frame = `
const root = document.documentElement;
const $ = (name) => document.getElementById(name);
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => { root.dataset.theme = (root.dataset.mode ?? (dark.matches ? 'dark' : 'light')) === 'dark' ? 'dark' : 'light'; };
theme();
dark.addEventListener('change', theme);
window.Arcade = { register(id, game) {
  const view = game.mount($('stage'), {
    addButton(label, onClick) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'button'; button.textContent = label; button.onclick = onClick;
      $('actions').append(button);
      return button;
    },
    setStatus(text) { $('status').textContent = text; },
    save() {}, load() { return null; }, tellAssistant() {},
  });
  const layout = () => view.layout({ width: $('stage').clientWidth, height: null });
  layout();
  addEventListener('resize', layout);
} };`;
let js = [frame, ...game.scripts.map((file) => read(`games/${id}/${file}`))].map((code) => `{${code}}`).join('\n');
let style = css;

// Smaller output when esbuild happens to be available.
for (const place of [import.meta.url, '/opt/npm-tools/node_modules/index.js']) {
  try {
    const { transformSync } = createRequire(place)('esbuild');
    js = transformSync(js, { minify: true, target: 'es2022', charset: 'utf8' }).code.trim();
    style = transformSync(css, { minify: true, loader: 'css' }).code.trim();
    break;
  } catch {}
}
process.stdout.write(`<style>${style}</style>
<div class="arcade"><header class="bar"><h2 id="title">${game.title}</h2><span id="status" role="status"></span><div id="actions"></div></header>
<main id="stage"></main></div>
<script>${js}</script>
`);
