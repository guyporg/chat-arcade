// The chess board, and nothing else: a start screen, the board, the result, and one short line under it. Everything else is
// for the chat, which can do it all with its chess tools. The match runs on the server for a board in a chat, and in this
// page when there is no chat. The user's own moves show at once, before the answer comes.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade, { match_id, voice } = {}) {
    const engine = window.ChessEngine;
    const insight = window.ChessInsight;
    const session = window.ChessSession;
    const { SIDES } = window.ChessMatch;
    const drawPiece = window.ChessPieces;
    const { el } = Arcade.kit;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const QUALITY = { mistake: 'a mistake', blunder: 'a blunder', missed_mate: 'a missed checkmate' };
    const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
    const id = match_id ?? 'local';

    const replays = new Map();
    /** The engine's replay, which is the slowest thing here, so the last ones are kept. */
    function replay(moves, fen = engine.START) {
      const key = `${fen} ${moves.join('')}`;
      if (!replays.has(key)) {
        if (replays.size > 12) replays.delete(replays.keys().next().value);
        replays.set(key, engine.replay(moves, fen));
      }
      return replays.get(key);
    }

    // ---- State ----------------------------------------------------------
    const kept = arcade.load();
    let saved = kept?.id === id ? kept.saved : null;
    const own = { puzzles: [], stats: { games: 0, wins: 0, losses: 0, draws: 0, accuracy: [], mistakes: {}, solved: 0, streak: 0, lastDay: 0 }, recorded: '', ...arcade.recall() };
    let view = null; // what the match says
    let pending = null; // the user's move, before the match has confirmed it
    let selected = -1;
    let drag = null;
    let ignoreClick = false;
    let notice = '';
    let noticeTimer = 0;
    let offline = false;
    let endedAt = 0; // when the game ended, so that the last move can be seen before the result
    let closed = false; // the user looks at the board after the end
    let room = null;
    let shown = { key: '', moves: [] }; // what is on the board, for the animation
    let poll = 0;
    let told = 0; // the version that the assistant was told about
    let changedAt = Date.now();

    // ---- Elements -------------------------------------------------------
    const root = el('div', 'chess');
    const board = el('div', 'board');
    const line = el('p', 'line', 'Setting up the board…');
    line.dir = 'auto';
    line.setAttribute('aria-live', 'polite');
    root.append(board, line);
    stage.append(root);
    const squares = Array.from({ length: 64 }, () => {
      const element = el('button');
      board.append(element);
      return element;
    });
    const arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrows.setAttribute('viewBox', '0 0 8 8');
    arrows.setAttribute('class', 'arrows');
    arrows.setAttribute('aria-hidden', 'true');
    const cover = el('div', 'cover');
    cover.hidden = true;
    const title = el('strong');
    const detail = el('span');
    const go = el('button', 'button primary');
    cover.append(title, detail, go);
    board.append(arrows, cover);

    // ---- What is on the board --------------------------------------------
    /** The game that the board shows: the practice board, an earlier position that the chat shows, or the match. */
    function current() {
      const { practice } = view;
      if (practice) return { kind: 'practice', fen: practice.fen, moves: pending ? [...practice.moves, pending] : practice.moves, user: practice.user };
      if (view.looking !== null) return { kind: 'past', fen: engine.START, moves: view.moves.slice(0, view.looking), user: view.user };
      return { kind: 'live', fen: engine.START, moves: pending ? [...view.moves, pending] : view.moves, user: view.user };
    }
    const gameOf = ({ moves, fen }) => replay(moves, fen);

    /** Whether the user may move a piece now. */
    function canMove(game, now) {
      if (pending || now.kind === 'past' || game.result) return false;
      if (now.kind === 'practice') return view.practice.free || (view.practice.status !== 'solved' && game.position.turn === now.user);
      return view.started && view.mode !== 'watch' && game.position.turn === view.user; // during autoplay too: a move takes over
    }

    const squareAt = (place, user) => (user === 'w' ? (7 - (place >> 3)) * 8 + (place % 8) : (place >> 3) * 8 + (7 - (place % 8)));

    function render() {
      if (!view) return;
      const now = current();
      const game = gameOf(now);
      const { position, check, legal } = game;
      const mine = canMove(game, now);
      const last = now.moves.at(-1);
      const targets = selected >= 0 && mine ? legal.filter(({ from }) => from === selected) : [];
      squares.forEach((element, place) => {
        const square = squareAt(place, now.user);
        const name = engine.name(square);
        const piece = position.board[square];
        const movable = piece && engine.colour(piece) === position.turn && mine;
        const target = targets.some(({ to }) => to === square);
        element.dataset.square = square;
        element.className = ['square', (square + (square >> 3)) % 2 === 0 && 'dark', movable && 'own', last && (last.startsWith(name) || last.slice(2, 4) === name) && 'last',
          check && piece?.toLowerCase() === 'k' && engine.colour(piece) === position.turn && 'check', square === selected && 'selected', target && 'target', target && piece && 'capture'].filter(Boolean).join(' ');
        element.tabIndex = movable || target ? 0 : -1;
        element.setAttribute('aria-label', name + (piece ? `, ${SIDES[engine.colour(piece)]} ${insight.NAMES[piece.toLowerCase()]}` : ''));
        element.innerHTML = (place % 8 === 0 ? `<span class="label rank">${name[1]}</span>` : '') + (place >= 56 ? `<span class="label file">${name[0]}</span>` : '') + (piece ? drawPiece(piece) : '');
      });
      animate(now, game);
      renderArrows(now);
      renderCover(now, game);
      const words = sentence(now, game);
      if (line.textContent !== words) line.textContent = words;
    }

    /** Slides the piece that just moved, and lets a captured piece fade. */
    function animate(now, game) {
      const key = `${now.kind}${now.fen}${view.round}${now.user}`;
      const before = shown;
      shown = { key, moves: now.moves };
      const step = now.moves.length - before.moves.length;
      if (still.matches || drag?.active || key !== before.key || Math.abs(step) !== 1 || before.skip === now.moves.at(-1)) return;
      const move = step === 1 ? now.moves.at(-1) : before.moves.at(-1);
      const [start, end] = step === 1 ? [move.slice(0, 2), move.slice(2, 4)] : [move.slice(2, 4), move.slice(0, 2)];
      const [from, to] = [start, end].map((name) => squares.find((element) => element.getAttribute('aria-label').startsWith(name)));
      const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
      const piece = to.querySelector('.piece');
      const past = step === 1 ? replay(now.moves.slice(0, -1), now.fen).position.board : null;
      const taken = past?.[Number(to.dataset.square)];
      if (taken && game) {
        const ghost = el('span', 'ghost');
        ghost.innerHTML = drawPiece(taken);
        to.prepend(ghost);
        ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.6)' }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).onfinish = () => ghost.remove();
      }
      to.style.zIndex = 5;
      const slide = piece?.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .3, 1)' });
      if (slide) slide.onfinish = slide.oncancel = () => { to.style.zIndex = ''; };
      else to.style.zIndex = '';
    }

    /** What the chat draws. Ideas are blue, with numbers when there are more. Dangers are red. */
    function renderArrows(now) {
      const middle = (name) => {
        const square = (name.charCodeAt(0) - 97) + (Number(name[1]) - 1) * 8;
        return now.user === 'w' ? [square % 8 + 0.5, 7.5 - (square >> 3)] : [7.5 - square % 8, (square >> 3) + 0.5];
      };
      const arrow = (move, kind, label) => {
        const [[x1, y1], [x2, y2]] = [middle(move.slice(0, 2)), middle(move.slice(2, 4))];
        const length = Math.hypot(x2 - x1, y2 - y1);
        const [dx, dy] = [(x2 - x1) / length, (y2 - y1) / length];
        const point = (along, aside) => `${(x1 + dx * along - dy * aside).toFixed(3)} ${(y1 + dy * along + dx * aside).toFixed(3)}`;
        const end = length - 0.12;
        const shape = `M${point(0.3, 0.09)}L${point(end - 0.36, 0.09)}L${point(end - 0.36, 0.25)}L${point(end, 0)}L${point(end - 0.36, -0.25)}L${point(end - 0.36, -0.09)}L${point(0.3, -0.09)}Z`;
        const [bx, by] = [x1 + dx * 0.42, y1 + dy * 0.42];
        return `<g class="${kind}"><path d="${shape}"/>${label ? `<circle cx="${bx}" cy="${by}" r=".2"/><text x="${bx}" y="${by}">${label}</text>` : ''}</g>`;
      };
      const [ideas, threats] = pending ? [[], []] : [view.ideas, view.threats];
      arrows.innerHTML = threats.filter((move) => move.slice(0, 2) !== move.slice(2, 4)).map((move) => arrow(move, 'threat')).join('') +
        ideas.map((move, i) => arrow(move, 'idea', ideas.length > 1 ? i + 1 : '')).reverse().join('');
    }

    /** The start screen and the result, over a faded board. */
    function renderCover(now, game) {
      const start = now.kind === 'live' && !view.started;
      // The chat may want to show something on the board after the game.
      const end = now.kind === 'live' && game.result && !closed && !view.ideas.length && !view.threats.length;
      const wait = end ? endedAt + 1300 - Date.now() : 0;
      if (wait > 0) setTimeout(render, wait + 20);
      const open = start || (end && wait <= 0);
      if (open && start) [title.textContent, detail.textContent, go.textContent] = ['Ready to play?', '', 'Start game'];
      else if (open) {
        const { winner, reason } = game.result;
        title.textContent = !winner ? 'It’s a draw' : view.mode === 'watch' ? `${SIDES[winner]} wins` : winner === view.user ? 'You won!' : 'You lost';
        detail.textContent = reason[0].toUpperCase() + reason.slice(1);
        go.textContent = view.mode === 'watch' ? 'Watch another' : 'Play again';
      }
      cover.hidden = !open;
      root.classList.toggle('covered', !!open);
    }
    go.addEventListener('click', (event) => {
      event.stopPropagation();
      change(view.started ? 'new_game' : 'start');
    });
    cover.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!view.started) return;
      closed = true;
      render();
    });

    /** The one line under the board, for what matters most now. */
    function sentence(now, game) {
      if (offline) return 'The game server does not answer. Trying again…';
      if (notice) return notice;
      const { practice, auto } = view;
      if (practice) {
        if (practice.status === 'solved') return practice.kind === 'opening' ? `That is the ${practice.title}. Ask the chat for another one.` : 'Solved! Ask the chat for another one, or to go back to your game.';
        if (practice.status === 'wrong') return 'Not that one. Try again, or ask the chat for a hint.';
        return practice.free ? 'Try any moves. Your game waits. Tell the chat when you want to go back.' : `${practice.title}: ${practice.text}`;
      }
      if (view.note) return view.note;
      if (now.kind === 'past') return `The position after move ${Math.ceil(view.looking / 2)}. Tap the board to go back.`;
      if (!arcade.inChat) return view.started ? 'Open this game in a chat, and it can coach you.' : '';
      if (!view.started && voice !== 'declined') return 'Start Voice next to the message box to talk while you play.';
      if (game.result) return 'Want to know why? Ask the chat to review your game.';
      if (view.mode === 'watch') return auto?.paused ? 'Paused. Ask the chat to go on.' : comment();
      if (auto && !auto.done) return auto.paused ? 'Paused. Move a piece to take over, or ask the chat to go on.' : 'The chat is playing for you. Move a piece to take over.';
      if (view.mode === 'versus' && view.actor === 'assistant') return !view.waiting && Date.now() - changedAt > 25000 ? 'The chat has not answered yet. Write “your move” in the chat.' : 'The chat is thinking about its move.';
      if (QUALITY[view.userGrade?.label]) return `That looks like ${QUALITY[view.userGrade.label]}. Ask the chat why, or to take it back.`;
      return 'Need a hint, an undo or a new game? Ask the chat.';
    }

    /** A short remark on the last move, for watching and autoplay. */
    function comment() {
      const last = view.moves.at(-1);
      if (!last) return '';
      const before = replay(view.moves.slice(0, -1));
      const legal = before.legal.find((move) => engine.uci(move) === last);
      const side = SIDES[before.position.turn];
      const taken = before.position.board[legal.to];
      const san = engine.toSan(before.position, legal, before.legal);
      if (QUALITY[view.grade?.label]) return `${side} plays ${san}. It looks like ${QUALITY[view.grade.label]}.`;
      if (san.endsWith('+')) return `${side} gives check with ${san}.`;
      if (taken) return `${side} takes a ${insight.NAMES[taken.toLowerCase()]} with ${san}.`;
      return san.startsWith('O-O') ? `${side} castles.` : `${side} plays ${san}.`;
    }

    // ---- What the user does -----------------------------------------------
    function tell(text, time = 5000) {
      clearTimeout(noticeTimer);
      notice = text;
      if (text) noticeTimer = setTimeout(() => tell(''), time);
      render();
    }

    /** Asks the chat to play, when it is the opponent and does not wait at the board. */
    async function callOpponent() {
      changedAt = Date.now();
      const { san } = replay(view.moves);
      const accepted = await arcade.sendMessage(`${san.length ? `I played ${san.at(-1)}. ` : ''}Your move in our chess game. (Look with chess_state, match ${id}, then answer with chess_move.)`);
      if (!accepted) tell('Tell the chat that it is its move.');
    }

    function play(move, dropped) {
      const uci = engine.uci(move);
      selected = -1;
      pending = uci;
      if (dropped) shown = { ...shown, skip: uci };
      const { version } = view;
      render();
      change('move', { move: uci, version });
    }

    /** Plays a move to a square, asking for the piece first when a pawn reaches the end. */
    function tryMove(from, to, dropped = false) {
      const now = current();
      const options = gameOf(now).legal.filter((move) => move.from === from && move.to === to);
      if (!options.length) return false;
      if (options.length === 1) {
        play(options[0], dropped);
        return true;
      }
      const chooser = el('div', 'promotion');
      for (const move of options) {
        const button = el('button');
        button.setAttribute('aria-label', `Promote to ${insight.NAMES[move.promo]}`);
        button.innerHTML = drawPiece(now.user === 'w' ? move.promo.toUpperCase() : move.promo);
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          chooser.remove();
          play(move);
        });
        chooser.append(button);
      }
      chooser.addEventListener('click', () => { chooser.remove(); selected = -1; render(); });
      board.append(chooser);
      chooser.querySelector('button').focus();
      return true;
    }

    const squareOf = (target) => Number(target?.closest?.('.square')?.dataset.square ?? -1);
    function isOwn(square) {
      if (square < 0 || !view) return false;
      const now = current();
      const game = gameOf(now);
      const piece = game.position.board[square];
      return !!piece && canMove(game, now) && engine.colour(piece) === game.position.turn;
    }

    board.addEventListener('click', (event) => {
      if (ignoreClick) {
        ignoreClick = false;
        return;
      }
      const square = squareOf(event.target);
      if (square < 0 || !view) return;
      if (!view.practice && view.looking !== null) return change('live');
      if (selected >= 0 && square !== selected && tryMove(selected, square)) return;
      selected = isOwn(square) && square !== selected ? square : -1;
      render();
    });

    board.addEventListener('pointerdown', (event) => {
      ignoreClick = false;
      const square = squareOf(event.target);
      if (event.button !== 0 || drag || !isOwn(square)) return;
      const element = event.target.closest('.square');
      element.setPointerCapture(event.pointerId);
      drag = { square, element, id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    });

    board.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        drag.active = true;
        selected = drag.square;
        render();
        drag.element.classList.add('dragging');
      }
      const piece = drag.element.querySelector('.piece');
      if (piece) piece.style.transform = `translate(${dx}px, ${dy}px) scale(1.12)`;
    });

    function endDrag(event, dropped) {
      if (!drag || event.pointerId !== drag.id) return;
      const { square, active } = drag;
      drag = null;
      if (!active) return; // a tap, handled by the click event
      ignoreClick = true;
      const to = dropped ? squareOf(document.elementFromPoint(event.clientX, event.clientY)) : -1;
      selected = -1;
      if (to < 0 || !tryMove(square, to, true)) render();
    }
    board.addEventListener('pointerup', (event) => endDrag(event, true));
    board.addEventListener('pointercancel', (event) => endDrag(event, false));
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      selected = -1;
      render();
    });

    // ---- The user's progress --------------------------------------------------
    // The chat uses this for puzzles from the user's own mistakes, and to talk about the progress.
    const keep = () => arcade.remember(own);

    /** Counts a finished game once, and keeps the mistakes as puzzles. */
    function record(before) {
      const { result } = replay(view.moves);
      const key = `${id}:${view.round}`;
      if (result && !view.review && view.mode !== 'watch' && !view.practice && before && before.round === view.round && !replay(before.moves)?.result) change('review');
      if (result && view.review && own.recorded !== key && view.mode !== 'watch' && view.by.includes('user')) {
        own.recorded = key;
        const { stats } = own;
        stats.games++;
        stats[!result.winner ? 'draws' : result.winner === view.user ? 'wins' : 'losses']++;
        if (view.review.accuracy !== null) stats.accuracy = [...stats.accuracy, view.review.accuracy].slice(-20);
        for (const label of ['inaccuracy', 'mistake', 'blunder', 'missed_mate']) if (view.review.counts[label]) stats.mistakes[label] = (stats.mistakes[label] ?? 0) + view.review.counts[label];
        const fresh = view.review.moments.filter(({ by, bestMove }) => by === 'user' && bestMove).map(({ fen, bestMove }) => ({ fen, line: [bestMove] }));
        own.puzzles = [...fresh, ...own.puzzles.filter(({ fen }) => !fresh.some((other) => other.fen === fen))].slice(0, 30);
        keep();
        sendProfile();
      }
      if (view.practice?.status === 'solved' && before?.practice?.status !== 'solved' && ['daily', 'puzzle', 'my_mistakes'].includes(view.practice.kind)) {
        const { stats } = own;
        stats.solved++;
        if (view.practice.kind === 'my_mistakes' && !view.practice.tries) own.puzzles = own.puzzles.filter(({ fen }) => fen !== view.practice.fen);
        if (view.practice.kind === 'daily') {
          const day = Math.floor(Date.now() / 86400000);
          if (stats.lastDay !== day) stats.streak = stats.lastDay === day - 1 ? stats.streak + 1 : 1;
          stats.lastDay = day;
        }
        keep();
        sendProfile();
      }
    }

    // ---- The match ------------------------------------------------------------
    function take(next) {
      const before = view;
      if (before && next.rev < before.rev) return; // an older answer
      view = next;
      if (next.problem) tell(next.problem);
      const { result, san, check } = replay(next.moves);
      if (!before || before.version !== next.version) {
        changedAt = Date.now();
        selected = drag ? selected : -1;
        if (!result) closed = false;
        else if (before && !replay(before.moves).result) endedAt = Date.now();
      }
      saved = next.saved;
      arcade.save({ id, saved });
      arcade.setStatus(!next.started ? 'Ready to start' : result ? 'The game is over' : `${next.mode === 'watch' ? 'Watching' : `You play ${SIDES[next.user]}`}. ${san.length ? `Last move ${san.at(-1)}.` : ''}${check ? ' Check.' : ''}`);
      if (arcade.inChat && told !== next.version) {
        told = next.version;
        const last = next.moves.length ? ` ${{ user: 'The user', assistant: 'You', engine: 'The engine', friend: 'The friend' }[next.by.at(-1)]} played ${san.at(-1)}.` : '';
        arcade.tellAssistant(`Chess match ${id}, version ${next.version}, mode ${next.mode}.${last} ${result ? 'The game is over.' : next.actor === 'assistant' ? 'It is your move.' : ''} Call chess_state for the board.`);
      }
      // As the opponent, the chat must hear about a move that was made by hand, unless it waits at the board.
      if (before && next.mode === 'versus' && next.actor === 'assistant' && !next.waiting && !next.practice && (before.actor !== 'assistant' || before.moves.length !== next.moves.length)) callOpponent();
      record(before);
      render();
    }

    let queue = Promise.resolve(); // one change after the other
    let link = null;
    let sending = 0;

    /** Sends what the user did, and shows the answer. */
    function change(type, details = {}) {
      const request = { id: newId(), type, ...details };
      sending++;
      queue = queue.then(async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            const next = await link.send(request);
            offline = false;
            if (type === 'move') pending = null;
            if (next) take(next);
            break;
          } catch {
            offline = true;
            render();
            if (attempt >= 4) {
              pending = null;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt));
          }
        }
        sending--;
        render();
        keepInTouch(300);
      });
    }

    function sendProfile() {
      link.profile?.({ puzzles: own.puzzles, stats: own.stats });
    }

    /** Asks the server for news: often while somebody else plays, seldom otherwise. */
    function keepInTouch(delay) {
      if (!link.poll) return;
      clearTimeout(poll);
      const quiet = Date.now() - changedAt;
      const busy = view && (view.actor === 'engine' || view.practice || (view.auto && !view.auto.done));
      poll = setTimeout(async () => {
        if (!document.hidden && !sending) {
          try {
            const next = await link.poll();
            const was = offline;
            offline = false;
            if (next && !sending) take(next);
            else if (was || view?.mode === 'versus') render();
          } catch {
            offline = true;
            render();
          }
        }
        keepInTouch();
      }, delay ?? (busy ? 350 : quiet > 20 * 60000 ? 30000 : 1000));
    }

    /** The match on the server. After a server restart, this board brings its match back. */
    function remoteLink() {
      let profile = { puzzles: own.puzzles, stats: own.stats };
      const ask = async (args) => {
        const sent = profile;
        let answer = await arcade.callTool('sync_chess', { match_id: id, ...args, ...(sent && { profile: sent }) });
        if (!answer.known) {
          // The match gets new version numbers, so the change must not name an old one.
          const { change: wanted } = args;
          answer = await arcade.callTool('sync_chess', { match_id: id, ...(wanted && { change: { ...wanted, version: undefined } }), restore: saved });
        }
        if (sent === profile) profile = null;
        return answer.view;
      };
      return {
        send: (wanted) => ask({ change: wanted }),
        poll: () => ask({ rev: view?.rev ?? 0 }),
        profile: (value) => { profile = value; },
      };
    }

    /** The match in this page, for a board without a chat. */
    function localLink() {
      const match = window.ChessMatch.create(window.ChessBrain);
      const seat = { match, friend: false };
      if (saved) match.restore(saved);
      match.profile = session.cleanProfile(own);
      match.start();
      match.watch(() => queueMicrotask(() => take({ ...session.viewOf(seat), problem: '' })));
      setInterval(() => { if (!document.hidden) match.seenAt = Date.now(); }, 10000);
      take({ ...session.viewOf(seat), problem: '' });
      return {
        send: async (wanted) => {
          const problem = await session.apply(seat, wanted);
          return { ...session.viewOf(seat), problem };
        },
        profile: (value) => { match.profile = session.cleanProfile(value); },
      };
    }

    /** The board is as large as the frame allows, with room for the line under it. */
    function place() {
      if (!room) return;
      const { width, height } = room;
      const space = Math.min(width - 12, height ? height - 60 : 440);
      const size = Math.floor(Math.max(208, space) / 8);
      root.style.setProperty('--s', `${size}px`);
      root.style.width = `${size * 8}px`;
      render();
    }

    // ---- Start --------------------------------------------------------------
    link = arcade.inChat && match_id ? remoteLink() : localLink();
    keepInTouch(0);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) keepInTouch(0); });

    return {
      actions: {},
      layout(size) {
        room = size;
        place();
      },
    };
  },
});
