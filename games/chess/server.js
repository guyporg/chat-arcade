// The server side of chess. It passes moves between the board (the widget) and the assistant.
//
// The assistant stays at the board: each tool call plays a move and then waits for the user's answer.
// So a whole game fits in one turn of the chat, with no messages in between.
//
// With the eye open, the roles change: the assistant becomes the user's coach with coach_chess, which speaks, draws
// ideas on the board and waits for news. A sub-agent takes the other side, or the board's own small engine does.
//
// Games live in memory. If the server restarts, an open board sends its game again, so nothing is lost.
import { z } from 'zod';
import { hasSpeech, makeSpeech } from '../../src/speech.js';
import './engine.js';
import './spoken.js';

const engine = globalThis.ChessEngine;
const spoken = globalThis.ChessSpoken;
const SIDES = { w: 'White', b: 'Black' };
const MAX_MATCHES = 2000;
const SECOND = 1000;

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = {
  hold: 50 * SECOND, // one waiting tool call, for apps that stop a call after a minute
  holdClaude: 60 * SECOND, // short enough that a request in the chat, such as a new game, is soon heard
  connect: 25 * SECOND, // for the board to appear
  away: 10 * 60 * SECOND, // for the user to move
  rematch: 2 * 60 * SECOND, // for a new game after the last one ended
  thinking: 60 * SECOND, // for the assistant to come back with a move
  join: 45 * SECOND, // for a sub-agent to sit down, before the computer takes its place
  ideas: 4 * SECOND, // for the board to work out some ideas for the coach
};

const matches = new Map();

function getMatch(id) {
  let match = matches.get(id);
  if (!match) {
    // Round -1 means that no board has sent this game yet.
    match = {
      round: -1, user: 'w', moves: [], bubble: '', bubbleId: 0, activeAt: Date.now(), changedAt: Date.now(), overTold: -1, wake: new Set(),
      heardAt: 0, waiting: 0, // the player on the other side
      voice: false, said: null, saidId: '',
      coach: null, // while the assistant is the user's coach
    };
    if (matches.size >= MAX_MATCHES) matches.delete(matches.keys().next().value);
  }
  matches.delete(id);
  matches.set(id, match); // most recent last
  return match;
}

function changed(match) {
  match.activeAt = Date.now();
  for (const wake of match.wake) wake();
}

const newCoach = () => ({
  since: Date.now(), heardAt: 0, waiting: 0, briefed: false, seen: '', overTold: -1, spokenTo: false,
  say: '', sayId: 0, ideas: [], threats: [], analysis: null, computer: false, joined: false,
});
const keyOf = ({ round, moves }) => `${round}:${moves.length}`;
const isPresent = ({ waiting, heardAt }, time = limits.thinking) => waiting > 0 || Date.now() - heardAt < time;

/** Who sits on the other side: 'chat', a sub-agent ('agent'), nobody yet ('joining') or the board's engine ('computer'). */
function opponentOf(match) {
  const { coach } = match;
  if (!coach) return 'chat';
  if (coach.joined && isPresent(match)) return 'agent';
  return !coach.joined && !coach.computer && Date.now() - coach.since < limits.join ? 'joining' : 'computer';
}

/** Resolves when the match changes, the time is up or the request is cancelled. */
const nextChange = (match, time, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      match.wake.delete(done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, time);
    match.wake.add(done);
    signal?.addEventListener('abort', done);
  });

const extendsGame = (longer, shorter) => longer.length >= shorter.length && shorter.every((move, i) => move === longer[i]);

function describe({ user, moves }, coach = false) {
  const { position, legal, san, check } = engine.replay(moves);
  const rows = [];
  for (let r = 7; r >= 0; r--) rows.push(`${r + 1} ${position.board.slice(r * 8, r * 8 + 8).map((piece) => piece ?? '.').join(' ')}`);
  return [
    coach
      ? `The user plays ${SIDES[user]}.${check ? ` ${SIDES[position.turn]} is in check.` : ''}`
      : `You play ${SIDES[engine.other(user)]}.${check ? ' You are in check.' : ''}`,
    `Moves so far: ${san.map((move, i) => (i % 2 ? move : `${i / 2 + 1}. ${move}`)).join(' ') || 'none'}`,
    `FEN: ${engine.toFen(position)}`,
    ...rows,
    '  a b c d e f g h',
    `${position.turn === user ? "The user's" : 'Your'} legal moves: ${legal.map((move) => engine.toSan(position, move, legal)).join(', ')}`,
  ].join('\n');
}

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra });
const KEEP_QUIET = 'Do not write in the chat between moves.';
const ALOUD = 'The user is playing by voice and your bubble is read aloud, so give every move a bubble of one or two short spoken sentences. Your move itself is announced for you. ';

const holdFor = (ctx) => (/claude|anthropic/i.test(ctx.http?.req?.headers.get('user-agent') ?? '') ? limits.holdClaude : limits.hold);

/** What the assistant is told when the user opens the eye. */
const coachBrief = (id) =>
  `The user opened the eye: from now on you are their chess coach in match ${id}, not their opponent. ` +
  'Another player takes the other side. If you have a tool that starts sub-agents that run in the background, while you keep working, start one now with the prompt below. ' +
  `Then call coach_chess with match_id "${id}" and a short spoken greeting in "say". If you cannot start one in the background, add computer_opponent: true, and the board plays the other side itself. ` +
  'Then call coach_chess again and again until the game ends: it speaks for you, draws your ideas on the board, and waits for the user. Write no chat text in between.\n' +
  'How to coach: everything in "say" is read aloud, so use one or two short, warm, spoken sentences in the user\'s language, without chess symbols (say "knight to f3"). ' +
  'Teach the idea behind a move, warn about threats, and let the user decide. When you talk about moves, show them with "ideas" and "threats".\n' +
  `Prompt for the sub-agent: Play chess against the user in match ${id}. Call wait_for_chess_move with match_id "${id}" and as_opponent true. It tells you when it is your turn and shows the board. ` +
  'Then call play_chess_move with match_id, as_opponent true and your move, without a bubble. Keep doing this until a result tells you to stop. Play good but friendly moves, decide quickly, and write no other text.';

/** Waits at the board until the player on the other side has something to do. */
async function waitAtBoard(match, id, asOpponent, ctx) {
  const signal = ctx.mcpReq?.signal;
  const started = Date.now();
  const stop = started + holdFor(ctx);
  // The assistant itself still sits here when the user opens the eye. It then gets up, and becomes the coach.
  if (match.coach && !asOpponent) return text(coachBrief(id));
  if (match.coach) match.coach.joined = true;
  const { coach } = match;
  match.waiting++;
  try {
    while (!signal?.aborted) {
      if (match.coach !== coach) {
        match.heardAt = 0;
        return text(match.coach ? coachBrief(id) : 'The user closed the eye and plays against the chat itself again. Stop playing now, and end with one short sentence.');
      }
      const now = Date.now();
      const { position, result, san } = engine.replay(match.moves);
      const seen = match.round >= 0;
      if (result && match.overTold !== match.round) {
        match.overTold = match.round;
        const outcome = !result.winner ? 'It is a draw' : result.winner === match.user ? 'The user won' : 'You won';
        return text(`${san.at(-1)}. The game is over. ${outcome} by ${result.reason}. Call wait_for_chess_move once more in case the user starts a new game. ${KEEP_QUIET}`);
      }
      const yourTurn = seen && !result && position.turn !== match.user;
      const words = match.said && !coach ? `The user said aloud at the board: ${JSON.stringify(match.said)}. ` : '';
      const voice = match.voice && !coach ? ALOUD : '';
      if (!coach) match.said = null;
      if (words && !yourTurn) {
        return text(
          `${words}Answer now: call play_chess_move with a bubble and no move. ` +
          `If they asked for something that control_game does, such as a new game, call that first. ${voice}${KEEP_QUIET}\n${describe(match)}`,
        );
      }
      if (yourTurn) {
        return text(`${words}${words && 'Answer it in the bubble of your move. '}${san.length ? `The user played ${san.at(-1)}.` : 'A new game. You start.'} It is your turn: call play_chess_move. ${voice}${KEEP_QUIET}\n${describe(match)}`);
      }
      const giveUp = seen ? match.activeAt + (result ? limits.rematch : limits.away) : started + limits.connect;
      if (now >= giveUp) {
        match.heardAt = 0;
        return text(
          seen
            ? 'The user has not moved for a while. End your turn now with one short sentence. The board has a button to call you back.'
            : 'The board has not appeared yet. End your turn now with one short sentence. The board will call you when the user has moved.',
        );
      }
      if (now >= stop) return text(`The user is still thinking. Call wait_for_chess_move again now. ${KEEP_QUIET}`);
      await nextChange(match, Math.min(giveUp, stop) - now, signal);
    }
    return text('Cancelled.');
  } finally {
    match.waiting--;
    if (signal?.aborted) match.heardAt = 0;
    else if (match.heardAt) match.heardAt = Date.now();
  }
}

const pawns = (score) => (Math.abs(score) > 90000 ? (score > 0 ? 'wins by force' : 'gets mated') : `${score >= 0 ? '+' : ''}${(score / 100).toFixed(1)}`);

/** What the board's engine thinks, so that the coach does not have to guess. The board sent it, so check it. */
function describeIdeas(match) {
  const { analysis } = match.coach;
  if (analysis?.key !== keyOf(match)) return '';
  const { position, legal } = engine.replay(match.moves);
  const list = analysis.list.flatMap(({ move, score }) => {
    const found = legal.find((other) => engine.uci(other) === move);
    return found ? [`${engine.toSan(position, found, legal)} (${pawns(score)})`] : [];
  });
  if (!list.length) return '';
  const now = analysis.list[0].score;
  const change = analysis.before === undefined ? '' : ` Before the user's last move the best was ${pawns(analysis.before)}${analysis.before - now > 120 ? ', so that move lost something: explain kindly what happened' : ''}.`;
  return `\nIdeas from a small engine that looks a few moves ahead (in pawns, plus is good for the user): ${list.join(', ')}.${change}`;
}

/** Waits until there is something for the coach: words from the user, a new position to think about, or the end. */
async function waitAsCoach(match, id, ctx) {
  const signal = ctx.mcpReq?.signal;
  const { coach } = match;
  const stop = Date.now() + holdFor(ctx);
  const again = `Then call coach_chess again with match_id "${id}". Leave out "say" when you have nothing useful to add.`;
  coach.waiting++;
  try {
    while (!signal?.aborted) {
      if (match.coach !== coach) return text(`The user closed the eye, so you are the opponent again. Call wait_for_chess_move with match ${id} now. ${KEEP_QUIET}`);
      const now = Date.now();
      const { position, result, san } = engine.replay(match.moves);
      const seen = match.round >= 0;
      const mine = seen && !result && position.turn === match.user;
      const key = keyOf(match);
      if (match.said) {
        const words = match.said;
        Object.assign(coach, { spokenTo: true, seen: key });
        match.said = null;
        return text(
          `The user said: ${JSON.stringify(words)}. The microphone is always open, so if this was clearly not meant for you, call coach_chess again without "say". Otherwise answer in "say". ` +
          `If they asked you to play a move for them, put it in "play". For a new game or another side, call control_game. ${again}\n` +
          `${mine ? "It is the user's turn." : 'It is not the user\'s turn.'}\n${describe(match, true)}${describeIdeas(match)}`,
        );
      }
      if (result && coach.overTold !== match.round) {
        Object.assign(coach, { overTold: match.round, seen: key });
        const outcome = !result.winner ? 'It is a draw' : result.winner === match.user ? 'The user won' : 'The user lost';
        return text(`${san.at(-1)}. The game is over. ${outcome} by ${result.reason}. Say something kind and name one thing to learn from this game. ${again}\nMoves: ${san.join(' ')}`);
      }
      const ready = coach.analysis?.key === key || now - match.changedAt >= limits.ideas;
      if (mine && coach.seen !== key && ready) {
        Object.assign(coach, { seen: key, spokenTo: false });
        const news = match.tookBack ? 'The user took a move back.' : san.length ? `The last move was ${san.at(-1)}.` : 'A new game.';
        return text(
          `${news} It is the user's turn. If there is a threat, a mistake to learn from or a good plan, tell them in one or two short sentences and show it. Do not comment on every move. ${again}\n${describe(match, true)}${describeIdeas(match)}`,
        );
      }
      const giveUp = match.activeAt + limits.away;
      if (now >= giveUp) {
        coach.heardAt = 0;
        return text('The user has been away for a while. End your turn now with one short sentence. The board has a button to call you back.');
      }
      if (now >= stop) return text(`Nothing new yet. Call coach_chess again now with match_id "${id}" and nothing else.`);
      const due = mine && coach.seen !== key ? match.changedAt + limits.ideas : Infinity;
      await nextChange(match, Math.max(1, Math.min(giveUp, stop, due) - now), signal);
    }
    return text('Cancelled.');
  } finally {
    coach.waiting--;
    if (signal?.aborted) coach.heardAt = 0;
    else if (coach.heardAt) coach.heardAt = Date.now();
  }
}

/** Called when the game is opened. The id links this board to the assistant. */
export function open(match_id) {
  getMatch(match_id).heardAt = Date.now();
  return {
    data: { match_id },
    text:
      `The chess board is open. You are the user's opponent in match ${match_id}. ` +
      `Now call wait_for_chess_move with this match id, without writing anything first. It returns when the user has moved. ` +
      `If a result says that the user opened the eye, you become their coach instead. Until then, keep going with play_chess_move until the game ends. Put anything you want to say in its "bubble" input, which shows it inside the game. ${KEEP_QUIET}`,
  };
}

export function register(server) {
  const asOpponent = z.boolean().optional().describe('True only for a sub-agent that was asked to play the other side while the assistant coaches the user.');
  const matchId = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from get_game_widget or from the board.');

  server.registerTool(
    'play_chess_move',
    {
      title: 'Play a chess move',
      description:
        "Play your own move in the user's chess game against you, then wait at the board for the user's answer. " +
        'The result gives the user\'s next move, so call this again and again until the game ends. ' +
        'If a result says that you are now the coach, use coach_chess instead. Leave move out to only say something, such as an answer to what the user said aloud. ' +
        'Choose good moves yourself. Talk to the user only through "bubble", never with chat text between moves.',
      inputSchema: z.object({
        match_id: matchId,
        move: z.string().max(10).optional().describe('Your move, such as "Nf6", "exd5", "O-O", "e8=Q" or "g8f6".'),
        bubble: z
          .string()
          .max(300)
          .optional()
          .describe('A short remark shown in a speech bubble in the game, at most 100 characters, in the user\'s language. Do not give away your plans.'),
        as_opponent: asOpponent,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, move, bubble, as_opponent = false }, ctx) => {
      const match = getMatch(match_id);
      if (match.coach && !as_opponent) return text(coachBrief(match_id));
      match.heardAt = Date.now();
      const remark = (bubble ?? '').trim().slice(0, 140);
      if (!move) {
        if (remark) Object.assign(match, { bubble: remark, bubbleId: match.bubbleId + 1 });
        return waitAtBoard(match, match_id, as_opponent, ctx);
      }
      const { position, result } = engine.replay(match.moves);
      // Not the assistant's turn: wait instead, which also covers a server that has just restarted.
      if (match.round < 0 || result || position.turn === match.user) return waitAtBoard(match, match_id, as_opponent, ctx);
      const found = engine.parseMove(position, move);
      if (!found) return text(`"${move}" is not a legal move here. Choose one of your legal moves.\n${describe(match)}`, { isError: true });
      match.moves = [...match.moves, engine.uci(found)];
      match.changedAt = Date.now();
      match.bubble = remark;
      match.bubbleId++;
      changed(match);
      return waitAtBoard(match, match_id, as_opponent, ctx);
    },
  );

  server.registerTool(
    'wait_for_chess_move',
    {
      title: 'Wait for the user at the chess board',
      description:
        "Wait until the user has moved in the chess game against you, and see the board. Call it right after opening chess, and again whenever a result says so. Write no chat text around it.",
      inputSchema: z.object({ match_id: matchId, as_opponent: asOpponent }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ match_id, as_opponent = false }, ctx) => {
      const match = getMatch(match_id);
      if (match.coach && !as_opponent) return text(coachBrief(match_id));
      match.heardAt = Date.now();
      return waitAtBoard(match, match_id, as_opponent, ctx);
    },
  );

  server.registerTool(
    'coach_chess',
    {
      title: 'Coach the user at the chess board',
      description:
        "Be the user's chess coach while the eye on the board is open. Speaks to the user, draws ideas and threats on the board, then waits and returns what happens next: " +
        'what the user said aloud, or a new position with ideas from an engine. Call it again and again until the game ends, and write no chat text in between. ' +
        'To start coaching, the user taps the microphone on the board, or asks you, and you call control_game with coach_on.',
      inputSchema: z.object({
        match_id: matchId,
        say: z.string().max(400).optional().describe("What to say aloud: one or two short spoken sentences, at most 200 characters, in the user's language, with no chess symbols. Leave out to stay silent."),
        ideas: z.array(z.string().max(10)).max(3).optional().describe('Up to three legal moves for the user to show as numbered arrows, best first, such as ["Nf3", "d4"].'),
        threats: z.array(z.string().max(10)).max(3).optional().describe('Up to three dangers to show as red arrows, from square to square, such as ["h4e1"].'),
        play: z.string().max(10).optional().describe("A move to play for the user. Only when the user's last words asked for it."),
        computer_opponent: z.boolean().optional().describe('True if you could not start a sub-agent in the background for the other side.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ match_id, say = '', ideas = [], threats = [], play, computer_opponent }, ctx) => {
      const match = getMatch(match_id);
      const { coach } = match;
      if (!coach) {
        return text(
          match.round < 0
            ? 'The board has not appeared yet, or the server has restarted. Wait a few seconds, then call this again. If it stays so, end your turn with one short sentence.'
            : 'The eye on the board is closed. If the user wants a coach, call control_game with coach_on, or ask them to tap the microphone on the board.',
          { isError: true },
        );
      }
      coach.heardAt = Date.now();
      if (computer_opponent) coach.computer = true;
      if (!coach.briefed) {
        coach.briefed = true;
        if (!say && !computer_opponent) return text(coachBrief(match_id));
      }
      const { position, result } = engine.replay(match.moves);
      const mine = match.round >= 0 && !result && position.turn === match.user;
      const now = keyOf(match);
      // The board may have moved on while the coach was thinking. Advice about an older position would only confuse.
      const late = coach.seen !== now;
      if (!late || coach.spokenTo || !coach.sayId) {
        const moves = [];
        if (!late && mine) {
          for (const idea of ideas) {
            const found = engine.parseMove(position, idea);
            if (!found) return text(`"${idea}" is not a legal move for the user now, so nothing was said. Correct your advice and call coach_chess again.\n${describe(match, true)}${describeIdeas(match)}`, { isError: true });
            moves.push(engine.uci(found));
          }
        }
        const wanted = play && mine && !late && engine.parseMove(position, play);
        if (play && !wanted) return text(`"${play}" cannot be played for the user now, so nothing was said.\n${describe(match, true)}`, { isError: true });
        if (wanted && !coach.spokenTo) return text('You may only play a move for the user right after they asked for it. Nothing was said.', { isError: true });
        const words = say.trim().slice(0, 300);
        if (words) Object.assign(coach, { say: words, sayId: coach.sayId + 1 });
        if (words || moves.length || threats.length) {
          Object.assign(coach, { ideas: moves, threats: late ? [] : threats.map((arrow) => arrow.toLowerCase()).filter((arrow) => /^([a-h][1-8]){2}$/.test(arrow)) });
        }
        if (wanted) {
          match.moves = [...match.moves, engine.uci(wanted)];
          match.changedAt = Date.now();
          changed(match);
        }
        coach.spokenTo = false;
      }
      return waitAsCoach(match, match_id, ctx);
    },
  );

  server.registerTool(
    'chess_voice',
    {
      title: 'Read aloud',
      description: 'Used by the chess board itself to get the sound of a move or of what you said.',
      // It takes no text, so that nobody can use this server to read other things aloud.
      inputSchema: z.object({ match_id: matchId, part: z.enum(['move', 'say', 'bubble']), move: z.number().int().min(1).max(1000).optional(), lang: z.string().regex(/^[a-z]{2,3}-[A-Z]{2}$/) }),
      outputSchema: z.object({ sound: z.string() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, part, move, lang }) => {
      const match = getMatch(match_id);
      let words = part === 'say' ? match.coach?.say : match.bubble;
      if (part === 'move') {
        const san = engine.replay(match.moves).san[(move ?? match.moves.length) - 1];
        words = san && spoken.say(san);
      }
      const sound = await makeSpeech(words ?? '', lang, part === 'move' ? 'Charon' : 'Kore');
      return text(sound ? 'The sound is ready.' : 'There is no sound.', { structuredContent: { sound } });
    },
  );

  server.registerTool(
    'sync_chess_match',
    {
      title: 'Update the chess board',
      description: "Used by the chess board itself to send the user's moves and receive yours.",
      inputSchema: z.object({
        match_id: matchId,
        round: z.number().int().min(0).max(10000),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string().max(5)).max(1000),
        voice: z.boolean().optional(),
        coach: z.boolean().optional(),
        analysis: z
          .object({ key: z.string().max(20), before: z.number().optional(), list: z.array(z.object({ move: z.string().max(5), score: z.number() })).max(3) })
          .optional(),
        said: z.object({ id: z.string().max(32), text: z.string().max(300) }).optional(),
      }),
      outputSchema: z.object({
        round: z.number(),
        user: z.enum(['w', 'b']),
        moves: z.array(z.string()),
        bubble: z.string(),
        bubble_id: z.number(),
        listening: z.boolean(),
        opponent: z.enum(['chat', 'agent', 'joining', 'computer']),
        natural_voice: z.boolean(),
        coach: z.object({ say: z.string(), say_id: z.number(), ideas: z.array(z.string()), threats: z.array(z.string()), here: z.boolean() }).nullable(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id, round, user, moves, voice = false, said, coach: wanted = false, analysis }) => {
      const match = getMatch(match_id);
      if (wanted !== !!match.coach) {
        match.coach = wanted ? newCoach() : null;
        match.said = null;
        match.heardAt = 0;
        changed(match);
      }
      // A newer round wins, then the longer game. If two games differ, the server's copy wins.
      if (round > match.round || (round === match.round && moves.length > match.moves.length && extendsGame(moves, match.moves))) {
        if (!engine.replay(moves)) return text('These moves are not legal.', { isError: true });
        if (round !== match.round) match.bubble = '';
        Object.assign(match, { tookBack: round !== match.round && match.round >= 0 && moves.length > 0, round, user, moves, changedAt: Date.now() });
        if (match.coach) Object.assign(match.coach, { ideas: [], threats: [] });
        changed(match);
      }
      match.voice = voice;
      // The id stops a repeated request from saying it twice.
      if (said && said.id !== match.saidId) {
        Object.assign(match, { said: said.text, saidId: said.id });
        changed(match);
      }
      const { coach } = match;
      if (coach && analysis && analysis.key !== coach.analysis?.key) {
        coach.analysis = analysis;
        for (const wake of match.wake) wake();
      }
      // A coach who has just been asked gets some time to come.
      const here = !!coach && (isPresent(coach) || Date.now() - coach.since < 20 * SECOND);
      return text(`${match.moves.length} moves`, {
        structuredContent: {
          round: match.round, user: match.user, moves: match.moves, bubble: match.bubble, bubble_id: match.bubbleId,
          listening: isPresent(match), opponent: opponentOf(match), natural_voice: hasSpeech(),
          coach: coach && { say: coach.say, say_id: coach.sayId, ideas: coach.ideas, threats: coach.threats, here },
        },
      });
    },
  );
}
