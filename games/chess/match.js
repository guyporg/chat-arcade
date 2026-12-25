// One chess match: who plays, whose turn it is, autoplay, undo, analysis and review. It has no screen and no network, so
// the server runs it for a board in a chat, and the page runs it by itself when there is no chat.
//
// The match is the only truth. A board or an assistant asks for a change, and gets the new state back. `version` goes up
// with every change of the position, so a request that was made for an older position can be refused. `rev` goes up
// with every change of anything, so a board knows when to draw again.
globalThis.ChessMatch = (() => {
  const engine = globalThis.ChessEngine;
  const insight = globalThis.ChessInsight;
  const SIDES = { w: 'White', b: 'Black' };
  const MODES = ['coach', 'versus', 'together', 'watch'];
  const STYLES = ['gentle', 'direct', 'questions'];
  const SPEEDS = { slow: 2500, normal: 1200, fast: 500 };
  const GOALS = ['end', 'check', 'capture', 'win_material', 'winning'];
  const LEVELS = ['Beginner', 'Easy', 'Medium', 'Strong', 'Expert', 'Maximum'];
  const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

  /** Brain has analyse(position) and choose(position, level). */
  function create(brain, { think = 350, idle = 5 * 60000 } = {}) {
    let game = engine.replay([]);
    let analyses = []; // what the engine thinks of the position after each number of moves
    let analysing = null;
    let driving = null;
    let stamp = 0; // changes whenever a running loop must look again
    const watchers = new Set();
    const requests = new Map(); // requests that were done, so a repeated one does nothing

    const match = {
      version: 1, round: 0,
      rev: Date.now(), // so that it also goes up after a server restart
      mode: 'coach', user: 'w', level: 3, adaptive: false, style: 'gentle',
      moves: [], by: [], // who made each move: user, assistant or engine
      auto: null, // { side: 'user' | 'both', left, until, speed, paused, done, by }
      note: '', noteId: 0, ideas: [], reasons: [], threats: [],
      started: false, // the board shows a start screen before
      looking: null, // the number of moves in an earlier position that the assistant shows
      events: [], eventId: 0, seenAt: Date.now(),
      practice: null, // a position beside the game: { kind, title, text, fen, user, line, moves, status, tries }
    };

    const refuse = (error, extra = {}) => ({ ok: false, error, ...extra });
    const turn = () => game.position.turn;
    const isUserTurn = () => !game.result && turn() === match.user;
    const running = () => !!match.auto && !match.auto.paused && !match.auto.done;

    /** Who moves next: user, assistant or engine, or null when the game is over or paused. */
    function actor() {
      if (game.result) return null;
      if (match.mode === 'watch') return running() ? 'engine' : null;
      if (isUserTurn()) return running() ? 'engine' : 'user';
      return { versus: 'assistant', friend: 'friend' }[match.mode] ?? 'engine';
    }

    function touch() {
      match.rev++;
      for (const watcher of [...watchers]) watcher();
    }

    function log(type, details = {}) {
      match.events.push({ id: ++match.eventId, type, ...details });
      if (match.events.length > 60) match.events.shift();
    }

    /** The game itself changed. */
    function changed() {
      stamp++;
      match.version++;
      match.looking = null;
      match.note = '';
      if (match.moves.length) match.started = true;
      match.ideas = [];
      match.threats = [];
      touch();
      drive();
      look();
    }

    // ---- What the engine thinks -----------------------------------------
    /** Analyses the current position once, and resolves when it is done. */
    function look() {
      const ply = match.moves.length;
      if (game.result) {
        const winner = game.result.winner;
        analyses[ply] ??= { score: winner ? (winner === 'w' ? 100000 : -100000) : 0, lines: [] };
      }
      if (analyses[ply]) return Promise.resolve(analyses[ply]);
      const store = analyses; // undo and a new game make another list
      if (analysing?.ply === ply && analysing.store === store) return analysing.promise;
      const promise = brain.analyse(game.position).then((result) => {
        // The game may have gone on, but what was true after this many moves stays true.
        if (store !== analyses) return result;
        analyses[ply] = result;
        touch();
        return result;
      }).catch(() => null).finally(() => { if (analysing?.promise === promise) analysing = null; });
      analysing = { ply, store, promise };
      return promise;
    }

    /** How good the move with this number was, counted from 0. Null while that is not known. */
    function gradeOf(ply) {
      const before = engine.replay(match.moves.slice(0, ply));
      return insight.grade(analyses[ply], analyses[ply + 1], match.moves[ply], before.position.turn, before.legal.length);
    }

    /** Analyses every position of the game, for the review. */
    async function review() {
      const { moves, round } = match;
      for (let ply = 0; ply <= moves.length; ply++) {
        if (analyses[ply]) continue;
        const { position, result } = engine.replay(moves.slice(0, ply));
        const found = result ? { score: result.winner ? (result.winner === 'w' ? 100000 : -100000) : 0, lines: [] } : await brain.analyse(position);
        if (match.round !== round || match.moves !== moves) return null;
        analyses[ply] = found;
      }
      touch();
      const counts = {};
      let lost = 0;
      let count = 0;
      const moments = [];
      moves.forEach((move, ply) => {
        const { position, legal } = engine.replay(moves.slice(0, ply));
        const grade = gradeOf(ply);
        const side = position.turn === match.user;
        const mine = side && match.by[ply] === 'user'; // autoplay does not count for the user
        if (mine) {
          counts[grade.label] = (counts[grade.label] ?? 0) + 1;
          lost += grade.drop;
          count++;
        }
        if (grade.drop < 13 && grade.label !== 'missed_mate') return;
        const better = analyses[ply].lines[0]?.move;
        const betterMove = legal.find((other) => engine.uci(other) === better);
        moments.push({
          ply, move: game.san[ply], by: mine ? 'user' : side ? 'assistant' : 'opponent', label: grade.label, drop: grade.drop,
          better: betterMove ? engine.toSan(position, betterMove, legal) : '', bestMove: better, fen: engine.toFen(position), before: insight.writeScore(analyses[ply].score), after: insight.writeScore(analyses[ply + 1].score),
        });
      });
      moments.sort((a, b) => b.drop - a.drop);
      return { accuracy: count ? Math.max(0, Math.round(100 - (lost / count) * 2.5)) : null, counts, moments: moments.slice(0, 5).sort((a, b) => a.ply - b.ply) };
    }

    // ---- Practice, beside the game --------------------------------------
    /** Opens a position to try things in. With a line, only the right moves go on. Without one, everything is allowed. */
    function practise({ kind, title, text = '', fen = engine.START, user = match.user, line = null }) {
      if (match.auto && !match.auto.done && !match.auto.paused) Object.assign(match.auto, { paused: true, why: 'You are practising' });
      match.practice = { kind, title, text, fen, user, line, moves: [], status: 'playing', tries: 0, analysis: null };
      log('practice', { kind, title });
      stamp++;
      Object.assign(match, { ideas: [], threats: [], note: '', looking: null, started: true, version: match.version + 1 });
      touch();
      if (line && engine.fromFen(fen).turn !== user) answer();
    }

    const practiceGame = () => engine.replay(match.practice.moves, match.practice.fen);

    /** The other side's move in a line. */
    function answer() {
      const { practice } = match;
      setTimeout(() => {
        if (match.practice !== practice || practice.status === 'solved') return;
        addPractice(practice.line[practice.moves.length]);
      }, 550);
    }

    function addPractice(move) {
      const { practice } = match;
      practice.moves = [...practice.moves, move];
      practice.analysis = null;
      practice.status = practice.line && practice.moves.length >= practice.line.length ? 'solved' : 'playing';
      if (practice.status === 'solved') log('practice_solved', { title: practice.title, tries: practice.tries });
      Object.assign(match, { ideas: [], threats: [], version: match.version + 1 });
      touch();
      if (practice.line && practice.status === 'playing' && practiceGame().position.turn !== practice.user) answer();
    }

    function practiceMove(uci) {
      const { practice } = match;
      const now = practiceGame();
      if (!now.legal.some((legal) => engine.uci(legal) === uci)) return refuse('illegal');
      const san = engine.toSan(now.position, now.legal.find((legal) => engine.uci(legal) === uci), now.legal);
      if (!practice.line) {
        addPractice(uci);
        return { ok: true, san };
      }
      if (practice.status === 'solved' || now.position.turn !== practice.user) return refuse('not_your_turn');
      const wanted = practice.line[practice.moves.length];
      const mates = engine.replay([...practice.moves, uci], practice.fen).result?.reason === 'checkmate';
      if (uci !== wanted && !mates) {
        practice.tries++;
        practice.status = 'wrong';
        touch();
        return { ok: true, san, wrong: true };
      }
      if (mates) practice.line = [...practice.moves, uci];
      addPractice(uci);
      return { ok: true, san };
    }

    /** Analyses the position on the practice board. */
    async function lookAtPractice() {
      const { practice } = match;
      const { moves } = practice;
      const now = practiceGame();
      if (now.result) return { score: now.result.winner ? (now.result.winner === 'w' ? 100000 : -100000) : 0, lines: [] };
      const found = practice.analysis ?? await brain.analyse(now.position);
      if (match.practice === practice && practice.moves === moves && !practice.analysis) {
        practice.analysis = found;
        touch();
      }
      return found;
    }

    function leavePractice() {
      if (!match.practice) return refuse('There is no practice position open.');
      Object.assign(match, { practice: null, ideas: [], threats: [], version: match.version + 1 });
      touch();
      return { ok: true };
    }

    // ---- Playing --------------------------------------------------------
    function add(move, by) {
      const san = engine.toSan(game.position, game.legal.find((other) => engine.uci(other) === move), game.legal);
      if (match.moves.length < analyses.length - 1) analyses = analyses.slice(0, match.moves.length + 1);
      match.moves = [...match.moves, move];
      match.by = [...match.by, by];
      game = engine.replay(match.moves);
      log('move', { by, san });
      if (game.result) finish();
      changed();
      return san;
    }

    function finish() {
      const { winner, reason } = game.result;
      const outcome = !winner ? 'draw' : winner === match.user ? 'win' : 'loss';
      if (match.auto && !match.auto.done) Object.assign(match.auto, { done: true, why: 'The game is over' });
      log('game_over', { outcome, reason });
      // The next game gets harder after a win and easier after a loss.
      if (match.adaptive && match.mode !== 'watch' && match.mode !== 'versus' && outcome !== 'draw') {
        match.level = Math.max(1, Math.min(LEVELS.length, match.level + (outcome === 'win' ? 1 : -1)));
      }
    }

    /** Whether autoplay reached its goal with the last move. */
    function reached(before) {
      const { until } = match.auto;
      const mine = game.position.turn !== match.user; // the user's side just moved
      const sign = match.user === 'w' ? 1 : -1;
      const [then, now] = [insight.material(before.position.board).lead, insight.material(game.position.board).lead].map((lead) => lead * sign);
      if (until === 'check') return mine && game.check;
      if (until === 'capture') return mine && now > then;
      if (until === 'win_material') return !mine && now - match.auto.lead >= 3; // after the answer, so that it is not taken back
      if (until === 'winning') return (analyses[match.moves.length]?.score ?? 0) * sign >= 400;
      return false;
    }

    /** Plays for the engine as long as it is its turn. Every change of the game starts it again. */
    function drive() {
      if (driving) return;
      driving = (async () => {
        await null;
        while (actor() === 'engine') {
          const mine = stamp;
          const { auto } = match;
          if (auto && Date.now() - match.seenAt > idle) {
            Object.assign(auto, { paused: true, why: 'Nobody was watching' });
            touch();
            break;
          }
          const helping = running() && isUserTurn(); // the engine plays for the user
          const before = game;
          const pick = helping || match.mode === 'watch'
            ? look().then((found) => found?.lines[helping || Math.random() < 0.7 ? 0 : Math.min(1, found.lines.length - 1)]?.move ?? brain.choose(before.position, 4))
            : brain.choose(before.position, match.level);
          const [move] = await Promise.all([pick, wait(running() ? SPEEDS[auto.speed] : think)]);
          if (stamp !== mine) continue;
          add(move, helping ? 'assistant' : 'engine');
          if (!auto || auto !== match.auto || auto.done) continue;
          if (helping || (auto.side === 'both' && before.position.turn === 'w')) auto.played++;
          if (auto.until !== 'end') await look();
          if (auto !== match.auto || auto.done || auto.paused) continue;
          if (reached(before)) endAuto('The goal is reached');
          else if (auto.left !== null && auto.played && (auto.side === 'both' ? before.position.turn === 'b' : !helping)) {
            // A turn is a move and the answer to it.
            auto.left--;
            if (auto.left <= 0) endAuto('All moves are played');
          }
        }
      })().catch((error) => console.error(error)).finally(() => {
        driving = null;
        if (actor() === 'engine' && !(match.auto && Date.now() - match.seenAt > idle)) drive();
      });
    }

    function endAuto(why) {
      if (!match.auto || match.auto.done) return;
      Object.assign(match.auto, { done: true, why });
      log('autoplay_stopped', { why, played: match.auto.played });
      stamp++;
      touch();
    }

    const live = (get) => ({ get, enumerable: true });
    Object.defineProperties(match, {
      /** The replayed game: position, legal moves, written moves, result and check. */
      game: live(() => game),
      actor: live(actor),
      analysis: live(() => analyses[match.moves.length] ?? null),
      scores: live(() => Array.from({ length: match.moves.length + 1 }, (_, ply) => analyses[ply]?.score ?? null)),
    });
    return Object.assign(match, {
      look, gradeOf, review, touch, practise, practiceGame, lookAtPractice, leavePractice,
      watch(watcher) {
        watchers.add(watcher);
        return () => watchers.delete(watcher);
      },

      /** Plays a move such as "e2e4" for who is on turn. A repeated request changes nothing. */
      move(uci, by, { version, request } = {}) {
        if (request && requests.has(request)) return { ok: true, repeated: true };
        if (version !== undefined && version !== match.version) return refuse('stale');
        if (match.practice) return practiceMove(uci);
        if (game.result) return refuse('over');
        if (!game.legal.some((legal) => engine.uci(legal) === uci)) return refuse('illegal');
        const next = actor();
        const allowed = isUserTurn() && match.mode !== 'watch' ? by === 'user' || by === 'assistant' : next === by;
        if (!allowed) return refuse('not_your_turn');
        if (request) {
          requests.set(request, true);
          if (requests.size > 50) requests.delete(requests.keys().next().value);
        }
        if (match.mode !== 'watch' && !(running() && by === 'engine')) endAuto(by === 'user' ? 'You took over' : 'A move was made');
        return { ok: true, san: add(uci, by) };
      },

      /** Takes back the last move of the user's side, and what came after it. */
      undo() {
        const { practice } = match;
        if (practice) {
          if (!practice.moves.length || practice.line) return refuse('There is no move to take back.');
          practice.moves = practice.moves.slice(0, -1);
          practice.analysis = null;
          match.version++;
          touch();
          return { ok: true };
        }
        let count = match.moves.length;
        do count--; while (count >= 0 && (count % 2 === 0 ? 'w' : 'b') !== match.user);
        if (count < 0) return refuse('There is no move to take back.');
        endAuto('A move was taken back');
        match.moves = match.moves.slice(0, count);
        match.by = match.by.slice(0, count);
        analyses = analyses.slice(0, count + 1);
        game = engine.replay(match.moves);
        log('undo');
        changed();
        return { ok: true };
      },

      /** Starts a new game with the same settings. */
      restart(user = match.user, moves = []) {
        Object.assign(match, { round: match.round + 1, user, moves, by: moves.map(() => 'engine'), auto: null, practice: null, started: true });
        analyses = [];
        game = engine.replay(moves);
        log('new_game', { user: SIDES[user] });
        if (match.mode === 'watch') match.auto = newAuto({ side: 'both' });
        changed();
        return { ok: true };
      },

      /** Changes the mode, the level, the style or whether the level adapts. The game goes on. */
      set({ mode, level, style, adaptive }) {
        if (mode && mode !== match.mode) {
          match.auto = mode === 'watch' ? newAuto({ side: 'both' }) : null;
          match.mode = mode;
          if (mode === 'watch') match.started = true;
          log('mode', { mode });
        }
        Object.assign(match, { ...(level && { level }), ...(style && { style }), ...(adaptive !== undefined && { adaptive }) });
        // The position is the same, so a move that is on its way still counts.
        stamp++;
        touch();
        drive();
        look();
        return { ok: true };
      },

      /** Lets the engine play for the user, or for both sides when the user only watches. */
      play({ turns = null, until = 'end', speed = 'normal' } = {}) {
        if (game.result) return refuse('The game is over.');
        match.started = true;
        match.auto = newAuto({ side: match.mode === 'watch' ? 'both' : 'user', left: turns, until, speed });
        log('autoplay_started', { turns, until });
        stamp++;
        touch();
        drive();
        return { ok: true };
      },
      pause(paused) {
        if (!match.auto || match.auto.done) return refuse('Nothing is playing by itself.');
        match.seenAt = Date.now();
        Object.assign(match.auto, { paused, why: '' });
        stamp++;
        touch();
        drive();
        return { ok: true };
      },
      stopAuto(why = 'You took over') {
        endAuto(why);
        return { ok: true };
      },

      begin() {
        match.started = true;
        touch();
        return { ok: true };
      },
      /** Shows something on the board. At is the number of moves in an earlier position, or null for the position now. */
      show({ note, ideas, reasons, threats, at }) {
        if (at !== undefined) {
          Object.assign(match, { looking: at === null || at >= match.moves.length ? null : Math.max(0, at), ideas: [], threats: [] });
          if (note === undefined) match.note = '';
        }
        if (note !== undefined) Object.assign(match, { note, noteId: match.noteId + 1 });
        if (ideas) Object.assign(match, { ideas, reasons: reasons ?? [] });
        if (threats) match.threats = threats;
        touch();
      },

      /** What a board keeps, so that it can bring the match back after a server restart. */
      save: () => ({ version: match.version, round: match.round, mode: match.mode, user: match.user, level: match.level, adaptive: match.adaptive, style: match.style, moves: match.moves, by: match.by, started: match.started }),
      restore(saved) {
        const replayed = Array.isArray(saved?.moves) && engine.replay(saved.moves);
        if (!replayed) return false;
        const { version = 1, round = 0, mode, user, level, adaptive, style, moves, by, started } = saved;
        Object.assign(match, {
          version: Number.isInteger(version) ? version : 1, round: Number.isInteger(round) ? round : 0, moves, by: Array.isArray(by) && by.length === moves.length ? by : moves.map(() => 'user'),
          started: !!started || moves.length > 0,
          mode: MODES.includes(mode) ? mode : 'coach', user: user === 'b' ? 'b' : 'w', level: LEVELS[level - 1] ? level : 3, adaptive: !!adaptive, style: STYLES.includes(style) ? style : 'gentle',
        });
        analyses = [];
        game = replayed;
        if (match.mode === 'watch') match.auto = { ...newAuto({ side: 'both' }), paused: true };
        changed();
        return true;
      },
      start() {
        drive();
        look();
      },
    });

    function newAuto({ side, left = null, until = 'end', speed = 'normal' }) {
      const lead = insight.material(game.position.board).lead * (match.user === 'w' ? 1 : -1);
      return { side, left, until, speed, paused: false, done: false, why: '', played: 0, lead };
    }
  }

  return { create, SIDES, MODES, STYLES, SPEEDS, GOALS, LEVELS };
})();
