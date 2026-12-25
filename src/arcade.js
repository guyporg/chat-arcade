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
        'In chess you are the opponent and stay at the board: after opening it, call wait_for_chess_move, then play_chess_move ' +
        'again and again until the game ends. Write no chat text in between. Remarks go in the "bubble" input. ' +
        'In a live voice conversation, open chess and call coach_chess with chat_voice: true: you speak yourself, and the game stays silent. ' +
        'If the user wants help, ideas or to learn, they open the eye on the board, or you call control_game with coach_on. Then you are their coach: follow the result and call coach_chess again and again. ' +
        'Games have no menu. When the user asks for a new game, undo, another side, undo or full screen, call control_game.',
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
        ? found.map((game) => `${game.title} (id: ${game.id}): ${game.description}`).join('\n')
        : `No game matches "${query}". Available games: ${games.map((game) => game.title).join(', ')}.`;
      return { content: [{ type: 'text', text }], structuredContent: { games: found } };
    },
  );

  server.registerTool(
    'get_game_widget',
    {
      title: 'Play a game',
      description: 'Open a playable game inside the chat. Use when the user wants to play. The user plays in the widget, and the result says whether you take part.',
      inputSchema: z.object({ game_id: z.string().max(100).describe('Game id from search_games, such as "solitaire".') }),
      outputSchema: z.object({ game_id: z.string(), title: z.string(), session_id: z.string(), match_id: z.string().optional() }),
      annotations,
      _meta: {
        ui: { resourceUri: WIDGET_URI },
        'ui/resourceUri': WIDGET_URI, // older hosts look for this flat key
      },
    },
    async ({ game_id }) => {
      const game = findGame(game_id);
      if (!game) {
        const ids = games.map(({ id }) => id).join(', ');
        return { isError: true, content: [{ type: 'text', text: `There is no game "${game_id}". Available ids: ${ids}.` }] };
      }
      const session_id = newSessionId();
      const opened = gameServers.get(game.id)?.open?.(session_id);
      const text = opened?.text ?? `${game.title} is open in the chat and the user can play it now. How to play: ${game.howToPlay}`;
      return {
        content: [{ type: 'text', text: `${text}\n${controlHelp(game, session_id)}` }],
        structuredContent: { game_id: game.id, title: game.title, session_id, ...opened?.data },
      };
    },
  );

  registerControl(server, games);
  for (const game of gameServers.values()) game.register(server);

  const uiMeta = {
    ui: {
      csp: { connectDomains: [], resourceDomains: [] }, // the page is self-contained
      permissions: { microphone: {} }, // to play by voice. A chat app may refuse it.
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
