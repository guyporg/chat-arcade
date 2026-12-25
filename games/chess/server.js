// The chess tools for the assistant, and the one tool for the board. The match itself is in match.js.
//
// Every tool answers with the same small state, so the assistant never has to work out the board from the conversation.
// No call waits for the user, except chess_state with wait, which is for text chats. A waiting call would keep a voice
// conversation silent.
//
// Matches live in memory. If the server restarts, an open board sends its match again, so nothing is lost.
import { z } from 'zod';
import './engine.js';
import './insight.js';
import './spoken.js';
import './bot.js';
import './brain.js';
import './match.js';
import './openings.js';
import './puzzles.js';
import './session.js';
import * as stockfish from './server/stockfish.js';

const engine = globalThis.ChessEngine;
const insight = globalThis.ChessInsight;
const spoken = globalThis.ChessSpoken;
const openings = globalThis.ChessOpenings;
const { practise, viewOf, apply, cleanProfile, userOf, who } = globalThis.ChessSession;
const { create, SIDES, MODES, STYLES, SPEEDS, GOALS, LEVELS } = globalThis.ChessMatch;
const MAX_MATCHES = 1000;
const SECOND = 1000;

/** How long things may take, in milliseconds. Tests shorten these. */
export const limits = {
  board: 2 * SECOND, // for a board to bring back its match after a server restart
  reply: 8 * SECOND, // for the other side to move, before a tool answers without it
  short: 9 * SECOND, // for a few automatic moves, so that one answer can tell about all of them
  hold: 45 * SECOND, // for a waiting call
};

// ---- Matches ---------------------------------------------------------------
// A match has a seat for the user, and one for a friend. Each seat has an id of its own, and an invitation has a code.
const seats = new Map(); // id -> { match, friend }
const codes = new Map(); // code -> match

function add(id, known) {
  const match = Object.assign(create(stockfish), { known, waiting: 0, told: 0, reported: 0, voice: false, code: '', profile: null, lastReview: null });
  const seat = { match, friend: false };
  if (seats.size >= MAX_MATCHES) seats.delete(seats.keys().next().value);
  seats.set(id, seat);
  if (known) match.start();
  return seat;
}

function seatOf(id) {
  const seat = seats.get(id) ?? add(id, false);
  seats.delete(id);
  seats.set(id, seat); // most recent last
  seat.match.seenAt = Date.now();
  return seat;
}

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

/** Resolves when the check holds, the time is up or the request is cancelled. */
function until(match, check, time, signal) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unwatch();
      signal?.removeEventListener('abort', finish);
      resolve(check());
    };
    const timer = setTimeout(finish, time);
    const unwatch = match.watch(() => { if (check()) finish(); });
    signal?.addEventListener('abort', finish);
    if (check()) finish();
  });
}

/** After a server restart, the match is unknown until its board sends it. Without a board, a new game starts. */
async function ready(id) {
  const seat = seatOf(id);
  if (!seat.match.known) await until(seat.match, () => seat.match.known, limits.board);
  if (!seat.match.known) {
    seat.match.known = true;
    seat.match.start();
  }
  return seat;
}

// ---- What the assistant gets -----------------------------------------------
const ROLES = {
  coach: 'coach: an engine plays against the user, and you teach and help',
  versus: 'opponent: you play against the user',
  together: 'partner: you and the user play the same side against an engine',
  watch: 'commentator: engines play both sides, and the user watches',
  friend: 'coach: a friend plays against the user, so help with ideas but not with engine moves',
};


function status(game) {
  if (!game.result) return game.check ? 'check' : 'playing';
  return game.result.winner ? 'checkmate' : `draw by ${game.result.reason}`;
}

/** The state that every tool answers with. Scores are from the user's side, in pawns. */
function stateOf(seat, id) {
  const { match } = seat;
  const user = userOf(seat);
  const { practice } = match;
  const game = practice ? match.practiceGame() : match.game;
  const { position, legal, san, result } = game;
  const sign = user === 'w' ? 1 : -1;
  const score = (value) => insight.writeScore(value * sign);
  const found = practice ? practice.analysis : match.analysis;
  const count = san.length;
  const side = practice ? practice.user : user;
  const move = (ply) => ({ by: practice ? undefined : who(seat, match.by[ply]), san: san[ply], say: spoken.say(san[ply]) });
  const lastOwn = !practice && [count - 1, count - 2].find((ply) => ply >= 0 && who(seat, match.by[ply]) === 'user');
  const grade = lastOwn >= 0 ? match.gradeOf(lastOwn) : null;
  const fair = match.mode === 'friend'; // no engine help against a friend
  return {
    match_id: id,
    version: match.version,
    mode: match.mode,
    your_role: ROLES[match.mode],
    user_side: SIDES[side],
    level: LEVELS[match.level - 1],
    style: match.style,
    ...(practice && { practice: { kind: practice.kind, title: practice.title, about: practice.text, status: practice.status, tries: practice.tries, note: 'This is a board beside the game. The game waits.' } }),
    fen: engine.toFen(position),
    turn: SIDES[position.turn],
    to_move: result ? null : practice ? 'user' : who(seat, match.actor) ?? 'nobody: it is paused',
    status: status(game),
    ...(result && { result: !result.winner ? 'draw' : result.winner === side ? 'the user won' : 'the user lost' }),
    last_move: count ? move(count - 1) : null,
    ...(grade && { user_move: { san: san[lastOwn], quality: grade.label } }),
    ...(found && !fair && {
      evaluation: score(found.score),
      best: position.turn === side || practice ? found.lines.map((line) => {
        const best = legal.find((other) => engine.uci(other) === line.move);
        return `${engine.toSan(position, best, legal)} ${score(line.score)}`;
      }) : [],
      engine: found.name,
    }),
    ...(!fair && { tactics: insight.tactics(position, side) }),
    legal_moves: legal.map((other) => engine.toSan(position, other, legal)),
    moves: count,
    ...(!practice && openings.nameOf(match.moves) && { opening: openings.nameOf(match.moves) }),
    ...(match.auto && { autoplay: { state: match.auto.done ? 'finished' : match.auto.paused ? 'paused' : 'playing', why: match.auto.why, played: match.auto.played, left: match.auto.left, until: match.auto.until, speed: match.auto.speed } }),
  };
}

/** What happened since the assistant last heard about this match. */
function newsOf(seat) {
  const { match } = seat;
  const news = match.events.filter(({ id }) => id > match.told);
  match.told = match.eventId;
  return news.slice(-12).map(({ id: _, ...event }) => (event.by ? { ...event, by: who(seat, event.by) } : event));
}

function answer(seat, id, summary, { error = false, extra = {} } = {}) {
  const state = { ...stateOf(seat, id), events: newsOf(seat), ...extra };
  return { content: [{ type: 'text', text: `${summary}\n${JSON.stringify(state)}` }], structuredContent: { summary, ...state }, ...(error && { isError: true }) };
}

const { REASONS } = globalThis.ChessSession;

/** Finds a move that was written or said. */
function understand(position, text) {
  const written = engine.parseMove(position, text);
  return written ? { move: written } : spoken.parse(position, text) ?? { impossible: true };
}

/** Whose move it is to make now, and until when a tool waits for the other side. */
const settled = (match) => match.practice ? match.practice.status !== 'playing' || match.practiceGame().position.turn === match.practice.user || !match.practice.line : match.actor !== 'engine' || !!match.auto;

async function settle(match, signal) {
  await until(match, () => settled(match), limits.reply, signal);
  const looking = match.practice ? match.lookAtPractice() : match.look();
  await Promise.race([looking.catch(() => null), wait(3 * SECOND)]);
}

/** One sentence about what is new after a move. */
function tell(seat, before) {
  const { match } = seat;
  const { san, result, check } = match.game;
  const parts = san.slice(before).map((move, i) => `${{ user: 'The user', assistant: 'You', engine: 'The engine', friend: 'The friend' }[who(seat, match.by[before + i])]} played ${spoken.say(move)}.`);
  if (result) parts.push(result.winner ? `Checkmate: ${result.winner === userOf(seat) ? 'the user won' : 'the user lost'}.` : `A draw by ${result.reason}.`);
  else if (check) parts.push('Check.');
  return parts.join(' ') || 'Nothing changed.';
}

// ---- Tools -------------------------------------------------------------------
const VOICE = {
  on: 'If you are not in a voice conversation yet, the user can start Voice next to the message box. The board waits.',
  declined: 'The user plays without voice, so do not suggest it. If your memory does not say so yet, save it now, so that you open the game directly next time.',
  unknown: 'If you are not in a voice conversation now, suggest once, in one short sentence, that the user starts Voice in this chat. If they do not want it, save that to your memory and do not suggest it again.',
};

const INTRO = (id, seat, voice = 'unknown') =>
  `The chess board is open: match_id "${id}". ${seat.friend ? 'The user plays against a friend.' : 'You are the user’s coach, and an engine plays against them.'} ` +
  'The user sees a start screen, and then only the board. It has no menu, so you are the only way to everything else: ' +
  'hints and ideas (chess_analyze, then chess_show), undo, new games, strength and modes (chess_control), playing for the user (chess_autoplay), puzzles and openings (chess_practice). ' +
  'Suggest one of these in a few words when it fits, such as a hint after a long pause, taking back a blunder, or a review after the game. Ask only what you need to know, and never list everything. ' +
  'When the user says a move, call chess_move, which also starts the game. When they say start, call chess_control with start. ' +
  'Every answer has the full state, so trust it and not your memory. Keep spoken answers to one or two short sentences, and say moves in words. ' +
  VOICE[voice];

/** Called when the game is opened. A code from a friend opens the other side of the same match. */
export function open(match_id, { code, voice } = {}) {
  const match = code && codes.get(code.toUpperCase());
  if (match) {
    seats.set(match_id, { match, friend: true });
    match.set({ mode: 'friend' });
  } else add(match_id, true);
  const seat = seats.get(match_id);
  if (!match) seat.match.told = seat.match.eventId;
  return { data: { match_id }, text: `${code && !match ? 'No game has that code any more, so this is a new game. ' : ''}${INTRO(match_id, seat, voice)}` };
}

export function register(server) {
  const match_id = z.string().regex(/^[a-z0-9]{8,32}$/).describe('Match id from get_game_widget.');
  const version = z.number().int().optional().describe('The version of the state that you decided on. The move is refused if the game has moved on.');
  const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const reads = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const add = (name, title, description, inputSchema, run, annotations = writes) =>
    server.registerTool(name, { title, description, inputSchema: z.object({ match_id, ...inputSchema }), annotations }, async (args, ctx) => {
      const seat = await ready(args.match_id);
      return run(seat, args, ctx.mcpReq?.signal);
    });

  add(
    'chess_state', 'Look at the chess game',
    'Get the full state of the chess game: board, turn, roles, last move, evaluation, tactics, legal moves and what happened since you last looked. Set history to true for all moves. ' +
      'In a text chat where you are the opponent or the commentator, set wait to true to hear when something happens. Never wait in a voice conversation.',
    { history: z.boolean().optional(), wait: z.boolean().optional().describe('Waits up to 45 seconds for news. Only for text chats.') },
    async (seat, { match_id: id, history, wait: waits }, signal) => {
      const { match } = seat;
      let summary = 'The state of the game.';
      if (waits) {
        match.waiting++;
        match.touch();
        const last = match.told;
        const news = () => {
          const fresh = match.events.filter((event) => event.id > last);
          if (match.mode === 'versus' && !match.practice) return match.actor === 'assistant' || fresh.some(({ type }) => type !== 'move');
          return fresh.some((event) => event.type !== 'move' || (match.mode !== 'watch' && event.by === 'user')) || fresh.length >= 6;
        };
        const happened = await until(match, news, limits.hold, signal);
        match.waiting--;
        match.touch();
        await settle(match, signal);
        summary = happened ? (match.actor === 'assistant' ? 'It is your turn: call chess_move, then wait again.' : 'Something happened. Comment in one or two sentences, then wait again.') : 'Nothing new yet. Call this again with wait, or stop if the user left.';
      } else await settle(match, signal);
      return answer(seat, id, summary, { extra: history ? { history: match.game.san.map((san, ply) => ({ san, by: who(seat, match.by[ply]), quality: match.gradeOf(ply)?.label })) } : {} });
    },
    { ...reads, idempotentHint: false },
  );

  add(
    'chess_move', 'Play a chess move',
    'Play one move for whoever is on turn: the move that the user said, or your own when you are the opponent or the partner. Then it waits a moment for the engine’s answer and returns it. ' +
      'Accepts "Nf3", "e2e4" or words such as "knight to f3". An illegal or unclear move changes nothing.',
    { move: z.string().max(60), version, mine: z.boolean().optional().describe('True when you chose the move yourself, as opponent or partner.') },
    async (seat, { match_id: id, move: words, version: seen, mine = false }, signal) => {
      const { match } = seat;
      await until(match, () => settled(match), limits.reply, signal);
      const game = match.practice ? match.practiceGame() : match.game;
      const before = match.game.san.length;
      const { move, choices } = understand(game.position, words);
      if (choices) return answer(seat, id, `More than one move fits "${words}". Ask which one: ${choices.join(', or ')}.`, { error: true });
      if (!move) return answer(seat, id, game.result ? REASONS.over : `"${words}": ${REASONS.illegal}`, { error: true });
      const by = seat.friend ? 'friend' : match.actor === 'assistant' || mine ? 'assistant' : 'user';
      const done = match.move(engine.uci(move), by, { version: seen });
      if (!done.ok) return answer(seat, id, REASONS[done.error] ?? done.error, { error: true });
      if (match.practice) {
        await settle(match, signal);
        const { status: now, line } = match.practice;
        return answer(seat, id, done.wrong ? `${spoken.say(done.san)} is not the move that this practice looks for. Encourage the user to try again.` : now === 'solved' ? `${spoken.say(done.san)} is right, and it is solved.` : line ? `${spoken.say(done.san)} is right. It goes on.` : `Tried ${spoken.say(done.san)}.`);
      }
      await settle(match, signal);
      return answer(seat, id, tell(seat, before));
    },
  );

  add(
    'chess_analyze', 'Analyze the chess position',
    'Look deeper. Without other input: evaluation, best moves and tactics of the position now. With try: what would happen after these moves, without changing the game. ' +
      'With review: the accuracy, mistakes and turning points of the game so far. With progress: the user’s results and habits over their games. ' +
      'The numbers are quick estimates by an engine, so call a move good or strong, never certainly the best.',
    {
      try: z.array(z.string().max(10)).max(8).optional().describe('Moves to try from here, such as ["Nf3", "Nc6"].'),
      review: z.boolean().optional(),
      progress: z.boolean().optional(),
    },
    async (seat, { match_id: id, try: tries, review, progress }, signal) => {
      const { match } = seat;
      if (match.mode === 'friend' && !match.game.result) return answer(seat, id, 'There is no engine help during a game against a friend. You can explain ideas in your own words.');
      if (progress) return answer(seat, id, match.profile ? 'The user’s progress, from the games in this browser.' : 'There is no progress yet: finish a game first.', { extra: { progress: match.profile?.stats ?? null } });
      if (review) {
        const found = await match.review();
        if (!found) return answer(seat, id, 'The game changed during the review. Try again.', { error: true });
        match.lastReview = { ...found, round: match.round, count: match.moves.length };
        match.touch();
        return answer(seat, id, 'The review of the game. Explain the most important moment first, kindly and in plain words. Show it with chess_show: after_move with its position, and the better move as an idea.', { extra: { review: { ...found, moments: found.moments.map(({ fen: _, bestMove: __, ply, ...moment }) => ({ position: ply, ...moment })) } } });
      }
      if (!tries?.length) {
        await settle(match, signal);
        return answer(seat, id, 'The analysis of the position.');
      }
      let { position } = match.practice ? match.practiceGame() : match.game;
      const line = [];
      for (const words of tries) {
        const { move } = understand(position, words);
        if (!move) return answer(seat, id, `"${words}" is not legal at that point, so nothing was analyzed.`, { error: true });
        line.push(engine.toSan(position, move));
        position = engine.apply(position, move);
      }
      const sign = userOf(seat) === 'w' ? 1 : -1;
      const legal = engine.legalMoves(position);
      const found = legal.length ? await stockfish.analyse(position) : null;
      const best = found && legal.find((other) => engine.uci(other) === found.lines[0].move);
      return answer(seat, id, 'What would happen. The game has not changed.', {
        extra: {
          what_if: {
            after: line, fen: engine.toFen(position),
            evaluation: found ? insight.writeScore(found.score * sign) : engine.inCheck(position) ? 'checkmate' : 'stalemate',
            answer: best ? engine.toSan(position, best, legal) : null, tactics: insight.tactics(position, userOf(seat)),
          },
        },
      });
    },
    reads,
  );

  add(
    'chess_show', 'Show something on the chess board',
    'Draw on the board while you explain: ideas as wooden arrows, with numbers and their names under the board, dangers as red arrows, and a short note. The words are not read aloud, so say them yourself. ' +
      'For a hint, one or two ideas with reasons are best. When the user answers with a number, such as "two", play that idea with chess_move. ' +
      'With after_move, the board shows an earlier position, which is how you go through a review: the user has no buttons for that. Send now to go back.',
    {
      ideas: z.array(z.string().max(10)).max(3).optional().describe('Legal moves for who is on turn, such as ["Nf3", "d4"].'),
      reasons: z.array(z.string().max(60)).max(3).optional().describe('For each idea, why, in a few words that follow the name of the move, such as "aims at the f7 pawn".'),
      threats: z.array(z.string().max(10)).max(3).optional().describe('From square to square, such as ["h4e1"].'),
      note: z.string().max(140).optional().describe('One short sentence.'),
      after_move: z.union([z.number().int().min(0).max(1000), z.literal('now')]).optional()
        .describe('How many single moves were played in the position to show. The review gives it as "position". The arrows then belong to that position.'),
    },
    async (seat, { match_id: id, ideas, reasons, threats, note, after_move: after }) => {
      const { match } = seat;
      const at = after === 'now' ? null : after;
      if (typeof at === 'number' && at > match.moves.length) return answer(seat, id, `Only ${match.moves.length} moves were played, so nothing changed.`, { error: true });
      const past = !match.practice && (at === undefined ? match.looking : at);
      const { position } = match.practice ? match.practiceGame() : typeof past === 'number' ? engine.replay(match.moves.slice(0, past)) : match.game;
      const moves = [];
      for (const idea of ideas ?? []) {
        const { move } = understand(position, idea);
        if (!move) return answer(seat, id, `"${idea}" is not legal now, so nothing was drawn.`, { error: true });
        moves.push(engine.uci(move));
      }
      match.show({ note, ...(at !== undefined && { at }), ...(ideas && { ideas: moves, reasons }), ...(threats && { threats: threats.map((arrow) => arrow.toLowerCase()).filter((arrow) => /^([a-h][1-8]){2}$/.test(arrow)) }) });
      return { content: [{ type: 'text', text: 'It is on the board.' }], structuredContent: { summary: 'It is on the board.', version: match.version } };
    },
  );

  add(
    'chess_autoplay', 'Play automatically',
    'Take over the user’s side for a while, or run the match in watch mode. The server plays all moves by itself, so never ask for or send single moves. ' +
      'Use turns for "play the next five moves", until for a goal, or neither to finish the game. A short run is done when this returns. ' +
      'The user can stop at any time. It does not always win, so promise nothing and report the result in the state.',
    {
      action: z.enum(['start', 'pause', 'resume', 'stop']),
      turns: z.number().int().min(1).max(100).optional(),
      until: z.enum(GOALS).optional().describe('end of the game, a check, a capture, winning material, or a clearly winning position.'),
      speed: z.enum(Object.keys(SPEEDS)).optional(),
    },
    async (seat, { match_id: id, action, turns, until: goal, speed }, signal) => {
      const { match } = seat;
      if (match.mode === 'friend') return answer(seat, id, 'There is no autoplay against a friend.', { error: true });
      const before = match.game.san.length;
      const brief = turns && turns <= 5;
      match.leavePractice();
      const done = action === 'start' ? match.play({ turns: turns ?? null, until: goal ?? 'end', speed: speed ?? (brief ? 'fast' : 'normal') }) : action === 'stop' ? match.stopAuto() : match.pause(action === 'pause');
      if (!done.ok) return answer(seat, id, done.error, { error: true });
      if (action === 'start' && brief) await until(match, () => !match.auto || match.auto.done, limits.short, signal);
      await Promise.race([match.look(), wait(2 * SECOND)]);
      const running = match.auto && !match.auto.done && !match.auto.paused;
      const played = tell(seat, before);
      return answer(seat, id, running ? `It is playing now. ${brief ? played : 'Tell the user that they can stop it at any time.'}` : action === 'pause' ? 'It is paused.' : `${brief ? played : ''} ${match.auto?.why ?? ''}. The user has control again.`.trim());
    },
  );

  add(
    'chess_control', 'Change the chess game',
    'Start the game from the start screen, undo, start a new game, or change how the game is played. Everything except new_game keeps the game going. Modes: coach (an engine plays against the user and you help), versus (you play against the user), ' +
      'together (you and the user share a side against an engine), watch (engines play each other and you comment). Invite gives a code for a friend, who says it to their own assistant.',
    {
      action: z.enum(['start', 'undo', 'new_game', 'leave_practice', 'invite']).optional(),
      mode: z.enum(MODES).optional(),
      level: z.number().int().min(1).max(LEVELS.length).optional().describe(`Strength of the engine: ${LEVELS.map((name, i) => `${i + 1} ${name}`).join(', ')}.`),
      adaptive: z.boolean().optional().describe('True to make the next game harder after a win and easier after a loss.'),
      style: z.enum(STYLES).optional().describe('How you coach: gentle, direct, or with questions that let the user find the idea.'),
      user_side: z.enum(['white', 'black']).optional().describe('Starts a new game with this side.'),
    },
    async (seat, { match_id: id, action, mode, level, adaptive, style, user_side: side }, signal) => {
      const { match } = seat;
      if (seat.friend || match.mode === 'friend') {
        if (action !== 'new_game' && action !== 'invite' && !(mode && !seat.friend)) return answer(seat, id, 'Against a friend, only a new game is possible.', { error: true });
      }
      if (action === 'invite') {
        if (seat.friend) return answer(seat, id, 'The friend who started the game has the code.', { error: true });
        if (!match.code) {
          match.code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => 'ABCDEFGHJKMNPQRSTUVWXYZ'[n % 23]).join('');
          codes.set(match.code, match);
          if (codes.size > MAX_MATCHES) codes.delete(codes.keys().next().value);
        }
        return answer(seat, id, `The code is ${match.code}. The friend asks their own assistant with Chat Arcade to open chess with this code. The game goes on until they come.`, { extra: { code: match.code } });
      }
      let done = { ok: true };
      let summary = 'Done.';
      if (action === 'start') {
        done = match.begin();
        summary = 'The game has started. The user can move now.';
      }
      if (action === 'leave_practice') done = match.leavePractice();
      if (mode || level || adaptive !== undefined || style) done = match.set({ mode, level, adaptive, style });
      if (action === 'undo') {
        done = match.undo();
        summary = 'The user’s last move was taken back.';
      }
      if (action === 'new_game' || side) {
        const own = side ? side[0] : userOf(seat);
        done = match.restart(seat.friend ? engine.other(own) : own);
        summary = 'A new game has started.';
      }
      if (!done.ok) return answer(seat, id, done.error, { error: true });
      await settle(match, signal);
      return answer(seat, id, mode ? `The mode is ${mode}. You are now the ${ROLES[mode].split(':')[0]}.` : summary);
    },
  );

  add(
    'chess_practice', 'Practise chess',
    'Open a practice board beside the game, which waits: a puzzle, the puzzle of the day, a puzzle from the user’s own mistakes, an opening to learn, or what_if to try moves for both sides.',
    { kind: z.enum(['puzzle', 'daily', 'my_mistakes', 'opening', 'what_if']), opening: z.string().max(60).optional().describe(`One of: ${openings.LIST.map(({ name }) => name).join(', ')}.`) },
    async (seat, { match_id: id, kind, opening }, signal) => {
      if (seat.match.mode === 'friend') return answer(seat, id, 'Finish the game against your friend first.', { error: true });
      const summary = practise(seat.match, { kind, opening });
      if (!summary) return answer(seat, id, 'There are no puzzles from the user’s own mistakes yet. They come from the review after a game.', { error: true });
      await settle(seat.match, signal);
      return answer(seat, id, summary);
    },
  );

  // ---- The board ----------------------------------------------------------------
  const change = z.object({ id: z.string().max(32), type: z.string().max(20), version: z.number().optional() }).loose();

  server.registerTool(
    'sync_chess',
    {
      title: 'Update the chess board',
      description: 'Used by the chess board itself to send what the user does and to get the new state.',
      inputSchema: z.object({ match_id, rev: z.number().optional(), change: change.optional(), restore: z.any().optional(), profile: z.any().optional() }),
      outputSchema: z.object({ known: z.boolean(), view: z.any() }),
      annotations: { ...writes, idempotentHint: true },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ match_id: id, rev, change: wanted, restore, profile }) => {
      const seat = seatOf(id);
      const { match } = seat;
      if (!match.known) {
        if (restore === undefined) return { content: [{ type: 'text', text: 'Unknown match.' }], structuredContent: { known: false, view: null } };
        match.known = true;
        match.restore(restore);
        match.start();
        match.told = match.eventId;
      }
      if (profile) match.profile = cleanProfile(profile);
      let problem = '';
      if (wanted) problem = await apply(seat, wanted);
      const view = !wanted && rev === match.rev ? null : { ...viewOf(seat), problem };
      return { content: [{ type: 'text', text: 'The board is up to date.' }], structuredContent: { known: true, view } };
    },
  );
}
