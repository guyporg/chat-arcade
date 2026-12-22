// The server side of bridge. The user is South. The chat plays West, North and East, if it can with one
// sub-agent for each seat. Each player is told only what that seat may know. The computer plays for empty seats.
import { z } from 'zod';
import './engine.js';
import './table.js';

const engine = globalThis.BridgeEngine;
const { create, restore, look, act, nextDeal, tick, forUser, forSeat, resultText } = globalThis.BridgeTable;
const NAMES = { west: 3, north: 0, east: 1 };
const MAX_TABLES = 1000;
const SECOND = 1000;

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = {
  hold: 50 * SECOND, // one waiting tool call
  join: 60 * SECOND, // for players to sit down, before the computer takes their seats
  thinking: 75 * SECOND, // for a player to come back with a move, before the computer plays for them
  away: 10 * 60 * SECOND, // for the user to move
};

const tables = new Map();

/** Known is false until a page has shown this table, or after a server restart. */
function getTable(id) {
  let table = tables.get(id);
  if (!table) {
    table = { ...create(), known: false, openedAt: Date.now(), userAt: Date.now(), players: {}, told: {}, wake: new Set() };
    for (const seat of Object.values(NAMES)) table.players[seat] = { heardAt: 0, waiting: 0 };
    if (tables.size >= MAX_TABLES) tables.delete(tables.keys().next().value);
  }
  tables.delete(id);
  tables.set(id, table); // most recent last
  return table;
}

function wakeAll(table) {
  for (const wake of table.wake) wake();
}

const nextChange = (table, time, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      table.wake.delete(done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, time);
    table.wake.add(done);
    signal?.addEventListener('abort', done);
  });

const isPresent = ({ waiting, heardAt }) => waiting > 0 || Date.now() - heardAt < limits.thinking;

/** 'chat' when a player from the chat sits there, 'waiting' while there is still time to join, or 'computer'. */
function seatedBy(table, seat) {
  const player = table.players[seat];
  if (isPresent(player)) return 'chat';
  return !player.heardAt && Date.now() - table.openedAt < limits.join ? 'waiting' : 'computer';
}

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
const seatNames = (seats) => seats.map((seat) => engine.SEATS[seat].toLowerCase());

/** Waits until one of these seats has something to do. */
async function waitForTurn(table, seats, signal) {
  const stop = Date.now() + limits.hold;
  const again = `Call play_bridge again with seats ${JSON.stringify(seatNames(seats))}`;
  for (const seat of seats) table.players[seat].waiting++;
  wakeAll(table);
  try {
    while (!signal?.aborted) {
      const v = look(table);
      const seat = engine.actor(v);
      if (table.known && seats.includes(seat)) return text(`It is your turn. ${again}, your action and, if you like, a short bubble.\n${forSeat(table, seat)}`);
      if (v.phase === 'over' && seats.some((mine) => table.told[mine] !== v.number)) {
        for (const mine of seats) table.told[mine] = v.number;
        return text(`The deal is over. ${resultText(v)} ${again} and no action, to wait for the next deal.`);
      }
      const now = Date.now();
      if (now - table.userAt > limits.away) {
        for (const mine of seats) table.players[mine].heardAt = 1;
        return text('The user has left the table. Stop playing now, and end with one short sentence.');
      }
      if (now >= stop) return text(`Not your turn yet. ${again} and no action.`);
      await nextChange(table, stop - now, signal);
    }
    return text('Cancelled.');
  } finally {
    for (const seat of seats) {
      const player = table.players[seat];
      player.waiting--;
      if (signal?.aborted) player.heardAt = 1;
      else if (player.heardAt > 1) player.heardAt = Date.now();
    }
  }
}

const playerPrompt = (id, name) =>
  `Play bridge as ${name[0].toUpperCase() + name.slice(1)} at table ${id}. Call the tool play_bridge with match_id "${id}" and seats ["${name}"]. ` +
  'It waits until it is your turn and shows your cards. Choose your own call or card and call play_bridge again with it as action. ' +
  'Keep doing this until a result tells you to stop. Bid natural Standard American. Decide quickly, and write no other text. ' +
  'Now and then add a short friendly bubble for the user, without giving away your cards.';

/** What the assistant is told to do, when the game opens and when the user calls it back. */
const invitation = (id) =>
  `The user wants you to bring the three other players. If you have a tool that starts sub-agents, start three now, all at the same time, one for each prompt below, ` +
  'and wait for them to finish. Each one sees only its own cards, so the game is fair. ' +
  `If you cannot start sub-agents, play all three seats yourself: call play_bridge with match_id "${id}" and seats ["west","north","east"], and for each turn use only the cards shown for that seat. ` +
  'Do not write in the chat while the game goes on.\n' +
  Object.keys(NAMES).map((name) => `Prompt for ${name}: ${playerPrompt(id, name)}`).join('\n');

export function open(match_id) {
  getTable(match_id);
  return { data: { match_id }, text: `The bridge table is open, and the user sits South. ${invitation(match_id)}` };
}

export function register(server) {
  const matchId = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from get_game_widget or from the table.');

  server.registerTool(
    'play_bridge',
    {
      title: 'Play at the bridge table',
      description:
        "Sit at the user's bridge table as West, North or East: make a call or play a card, then wait for your next turn. " +
        'Leave action out to only wait. The result shows only what your seat may see. Call it again and again until it tells you to stop.',
      inputSchema: z.object({
        match_id: matchId,
        seats: z.array(z.enum(['west', 'north', 'east'])).min(1).max(3).describe('The seats you play. A sub-agent plays one seat.'),
        action: z.string().max(12).optional().describe('A call such as "Pass", "1H", "3NT" or "Double", or a card such as "SA" or "D10".'),
        bubble: z.string().max(300).optional().describe("A short remark to the user, at most 80 characters, in the user's language. Never give away cards."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, seats: names, action, bubble }, ctx) => {
      const table = getTable(match_id);
      const seats = [...new Set(names.map((name) => NAMES[name]))];
      for (const seat of seats) table.players[seat].heardAt = Date.now();
      const v = look(table);
      const seat = engine.actor(v);
      // Not this player's turn, perhaps because the computer already played: just wait.
      if (action && table.known && seats.includes(seat)) {
        const found = engine.parse(v, action);
        if (!found) return text(`"${action}" is not possible here. Choose one of the legal ones.\n${forSeat(table, seat)}`, { isError: true });
        act(table, found, (bubble ?? '').trim().slice(0, 120));
        wakeAll(table);
      }
      return waitForTurn(table, seats, ctx.mcpReq?.signal);
    },
  );

  server.registerTool(
    'sync_bridge',
    {
      title: 'Update the bridge table',
      description: "Used by the bridge table itself to send the user's calls and cards and to see the others'.",
      inputSchema: z.object({
        match_id: matchId,
        step: z.number().int().optional(),
        action: z.string().max(12).optional(),
        restore: z.string().max(6000).optional(),
      }),
      outputSchema: z.object({ known: z.boolean(), table: z.any(), seats: z.record(z.string(), z.string()), invitation: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, step, action, restore: saved }) => {
      const table = getTable(match_id);
      if (!table.known && saved !== undefined) {
        Object.assign(table, saved ? restore(saved) : null, { known: true });
        wakeAll(table);
      }
      if (table.known) {
        const v = look(table);
        const current = v.number * 1000 + table.deal.actions.length;
        if (action === 'computer') {
          table.openedAt = 0;
        } else if (action && step === current) {
          // The step stops a repeated request from acting twice.
          table.userAt = Date.now();
          if (action === 'next') {
            if (v.phase === 'over') nextDeal(table);
          } else if (action === 'new') {
            nextDeal(table);
          } else if (engine.actor(v) === engine.USER) {
            const found = engine.parse(v, action);
            if (found) act(table, found);
          }
          wakeAll(table);
        }
        if (tick(table, (seat) => seatedBy(table, seat) === 'computer')) wakeAll(table);
      }
      const seats = Object.fromEntries(Object.values(NAMES).map((seat) => [seat, seatedBy(table, seat)]));
      return text('The table is up to date.', { structuredContent: { known: table.known, table: forUser(table), seats, invitation: invitation(match_id) } });
    },
  );
}
