// Lets the assistant do things in an open game for the user, such as undo or a new game.
//
// The assistant calls control_game. The game's page asks for news every few seconds with sync_game, does the
// action, and reports back, which answers the assistant's call. Everything lives in memory.
import { z } from 'zod';

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = { answer: 20000 };
const MAX_SESSIONS = 2000;

const sessions = new Map();
let nextId = 1;

export const newSessionId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');

function getSession(id) {
  const session = sessions.get(id) ?? new Map(); // waiting actions by their id
  if (!sessions.has(id) && sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  sessions.delete(id);
  sessions.set(id, session); // most recent last
  return session;
}

const SHARED = {
  full_screen: 'Show the game in full screen',
  exit_full_screen: 'Put the game back in its place in the chat',
};

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });

/** What the assistant is told when a game opens. */
export const controlHelp = (game, sessionId) =>
  `${Object.keys(game.actions ?? {}).length ? 'The game has no menu: the user asks you instead. When they do' : 'For full screen'}, call control_game with session_id ` +
  `${sessionId} and one of these actions: ${Object.entries({ ...game.actions, ...SHARED }).map(([id, label]) => `${id} (${label})`).join(', ')}.`;

export function registerControl(server, games) {
  const session_id = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Session id from get_game_widget.');
  const names = [...new Set([...games.flatMap((game) => Object.keys(game.actions ?? {})), ...Object.keys(SHARED)])];
  const list = games.map((game) => `${game.title}: ${Object.keys(game.actions ?? {}).join(', ')}`).join('. ');

  server.registerTool(
    'control_game',
    {
      title: 'Control the open game',
      description:
        'Do something in a game that is open in this chat, when the user asks for it: a new game, undo and so on. ' +
        `${list}. Every game: ${Object.keys(SHARED).join(', ')}. The result says whether it worked.`,
      inputSchema: z.object({ session_id, action: z.enum(names).describe('What to do.') }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ session_id: id, action }, ctx) => {
      const session = getSession(id);
      const actionId = nextId++;
      const signal = ctx.mcpReq?.signal;
      const result = await new Promise((resolve) => {
        const timer = setTimeout(resolve, limits.answer);
        signal?.addEventListener('abort', () => resolve());
        session.set(actionId, { action, resolve: (value) => { clearTimeout(timer); resolve(value); } });
      });
      session.delete(actionId);
      if (!result) return text('The game did not answer. It may be closed or out of view. Offer to open it again with get_game_widget.', { isError: true });
      return text(result.text, result.ok ? {} : { isError: true });
    },
  );

  server.registerTool(
    'sync_game',
    {
      title: 'Check for actions',
      description: 'Used by the game itself to learn what the assistant wants it to do.',
      inputSchema: z.object({
        session_id,
        done: z.array(z.object({ id: z.number(), ok: z.boolean(), text: z.string().max(500) })).max(20),
      }),
      outputSchema: z.object({ actions: z.array(z.object({ id: z.number(), action: z.string() })) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ session_id: id, done }) => {
      const session = getSession(id);
      for (const report of done) {
        session.get(report.id)?.resolve(report);
        session.delete(report.id);
      }
      const actions = [...session].map(([actionId, { action }]) => ({ id: actionId, action }));
      return text(`${actions.length} actions`, { structuredContent: { actions } });
    },
  );
}
