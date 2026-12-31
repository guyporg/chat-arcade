// Finds the games on disk and bundles them into one self-contained HTML page.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
// On some hosts the code is bundled elsewhere, but data files stay in the working directory.
const root = existsSync(join(here, 'games')) ? here : process.cwd();
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8');

/** Every folder in games/ that has a game.json is a game. The folder name is its id. */
export const games = readdirSync(join(root, 'games'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(root, 'games', entry.name, 'game.json')))
  .map((entry) => ({ id: entry.name, ...JSON.parse(read('games', entry.name, 'game.json')) }))
  .sort((a, b) => a.title.localeCompare(b.title));

/** A game may have a server.js. It exports register(server), which adds tools, and may export open(),
    which returns { data, text }: data for the widget and text for the assistant. */
export const gameServers = new Map();
for (const { id } of games) {
  const path = join(root, 'games', id, 'server.js');
  if (existsSync(path)) gameServers.set(id, await import(pathToFileURL(path).href));
}

export const findGame = (id) => games.find((game) => game.id === id);

/** Every word in the query must appear in the game's text. An empty query lists everything. */
export function searchGames(query = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return games.filter((game) => {
    const text = [game.id, game.title, game.description, ...game.tags].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** What the model sees about a game. */
export const summary = ({ id, title, description, tags, players }) => ({ id, title, description, tags, players });

const script = (code) => `<script>\n${code.replace(/<\/(script)/gi, '<\\/$1')}\n</script>`;

function buildWidget() {
  const styles = [read('widget', 'shell.css'), read('widget', 'kit.css')];
  const scripts = [read('widget', 'bridge.js'), read('widget', 'shell.js'), read('widget', 'kit.js')];
  for (const game of games) {
    for (const file of game.styles) styles.push(read('games', game.id, file));
    for (const file of game.scripts) scripts.push(read('games', game.id, file));
  }
  scripts.push('Arcade.start();');
  // Replacer functions, so "$" in the source is never treated as a pattern.
  return read('widget', 'shell.html')
    .replace('<!-- styles -->', () => `<style>\n${styles.join('\n')}\n</style>`)
    .replace('<!-- scripts -->', () => scripts.map(script).join('\n'));
}

export const widgetHtml = buildWidget();

/** Pages that show a planned game before it is one: games/<id>/preview/. A planned game has no game.json yet. */
export function previewHtml(id) {
  if (!/^[a-z]+$/.test(id) || !existsSync(join(root, 'games', id, 'preview', 'index.html'))) return null;
  return read('games', id, 'preview', 'index.html')
    .replace('<!-- styles -->', () => `<style>\n${read('games', id, 'preview', 'style.css')}\n</style>`)
    .replace('<!-- scripts -->', () => [read('games', id, 'engine.js'), read('games', id, 'preview', 'preview.js')].map(script).join('\n'));
}
