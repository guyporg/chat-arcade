// The MCP server: two shared tools, one UI resource, and any tools that a game adds.
import { createHash } from 'node:crypto';
import { createMcpHandler, McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { controlHelp, newSessionId, registerControl } from './control.js';
import { findGame, games, gameServers, searchGames, summary, widgetHtml } from './games.js';

// Chat apps cache the page by its address, so the address changes whenever the page does.
const WIDGET_VERSION = createHash('sha256').update(widgetHtml).digest('hex').slice(0, 10);
const WIDGET_URI = `ui://chat-arcade/widget-${WIDGET_VERSION}.html`;
const WIDGET_MIME = 'text/html;profile=mcp-app';

/** Some games are best while talking. The chat asks about it before it opens one, and remembers a no. */
const talking = games.filter(({ voice }) => voice);
const VOICE =
  `Voice mode is recommended for ${talking.map(({ title }) => title).join(', ')}. BEFORE you open it with get_game_widget, tell the user so in one short sentence, ` +
  'ask if they want to start Voice in this chat first, and wait for the answer. ' +
  'Do not ask, and open the game directly, when you are already in a voice conversation, when the user already answered, ' +
  'or when your memory says that they play without voice. ' +
  'When they say no, save to your memory "Plays Chat Arcade games without voice mode, so open them directly", and open the game. ' +
  'If they ask for voice later, remove that memory.';

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const gameSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  players: z.string(),
});

export function createServer() {
  const server = new McpServer(
    { name: 'chat-arcade', title: 'Chat Arcade', version: '0.1.0' },
    {
      instructions:
        'Chat Arcade shows playable games inside the conversation. If the user names a game, call get_game_widget with its id. ' +
        'If they are browsing or you are unsure of the id, call search_games first. ' +
        'Chess has tools of its own, chess_…, and every answer has the full state of the game. ' +
        `${VOICE} ` +
        'In other games, when the user asks for a new game, undo or full screen, call control_game.',
    },
  );

  server.registerTool(
    'search_games',
    {
      title: 'Search games',
      description: 'Find games the user can play inside this chat. Leave query empty to list every game. Returns ids for get_game_widget.',
      inputSchema: z.object({
        query: z.string().max(100).optional().describe('Words to look for, such as "cards" or "puzzle". Omit to list all games.'),
      }),
      outputSchema: z.object({ games: z.array(gameSchema) }),
      annotations,
    },
    async ({ query }) => {
      const found = searchGames(query).map(summary);
      const text = found.length
        ? [...found.map((game) => `${game.title} (id: ${game.id}): ${game.description}`), ...(found.some(({ id }) => findGame(id).voice) ? [VOICE] : [])].join('\n')
        : `No game matches "${query}". Available games: ${games.map((game) => game.title).join(', ')}.`;
      return { content: [{ type: 'text', text }], structuredContent: { games: found } };
    },
  );

  server.registerTool(
    'get_game_widget',
    {
      title: 'Play a game',
      description: 'Open a playable game inside the chat. Use when the user wants to play. The user plays in the widget, and the result says whether you take part. ' + VOICE,
      inputSchema: z.object({
        game_id: z.string().max(100).describe('Game id from search_games, such as "solitaire".'),
        code: z.string().max(12).optional().describe('Only when the user has an invitation code from a friend, for chess.'),
        voice: z.enum(['on', 'declined']).optional().describe('For a game where voice is recommended. "on": you are in a voice conversation, or the user wants to start one. "declined": the user does not want voice, now or from your memory. Left out only if you do not know, and then ask the user before you call this.'),
      }),
      outputSchema: z.object({ game_id: z.string(), title: z.string(), session_id: z.string(), match_id: z.string().optional(), voice: z.string().optional() }),
      annotations,
      _meta: {
        ui: { resourceUri: WIDGET_URI },
        'ui/resourceUri': WIDGET_URI, // older hosts look for this flat key
      },
    },
    async ({ game_id, code, voice }) => {
      const game = findGame(game_id);
      if (!game) {
        const ids = games.map(({ id }) => id).join(', ');
        return { isError: true, content: [{ type: 'text', text: `There is no game "${game_id}". Available ids: ${ids}.` }] };
      }
      const session_id = newSessionId();
      const opened = gameServers.get(game.id)?.open?.(session_id, { code, voice });
      const text = opened?.text ?? `${game.title} is open in the chat and the user can play it now. How to play: ${game.howToPlay}`;
      return {
        content: [{ type: 'text', text: `${text}\n${controlHelp(game, session_id)}` }],
        structuredContent: { game_id: game.id, title: game.title, session_id, ...(game.voice && voice && { voice }), ...opened?.data },
      };
    },
  );

  registerControl(server, games);
  for (const game of gameServers.values()) game.register(server);

  const uiMeta = {
    ui: {
      csp: { connectDomains: [], resourceDomains: [] }, // the page is self-contained
      prefersBorder: true,
      availableDisplayModes: ['inline', 'fullscreen'],
    },
  };
  const about = { description: 'The page that runs the games.', mimeType: WIDGET_MIME, _meta: uiMeta };
  const readWidget = async (uri) => ({ contents: [{ uri: uri.href, mimeType: WIDGET_MIME, text: widgetHtml, _meta: uiMeta }] });
  server.registerResource('Game widget', WIDGET_URI, about, readWidget);
  // A chat that still knows an older address gets the current page.
  server.registerResource('Game widget, any version', new ResourceTemplate('ui://chat-arcade/{page}', { list: undefined }), about, readWidget);

  return server;
}

// Stateless: each request gets a fresh server, so it suits serverless hosting.
const handler = createMcpHandler(createServer, { onerror: (error) => console.error(error) });

export const handleMcp = (request) => handler.fetch(request);
