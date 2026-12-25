// The chess board, and nothing else: a start screen, the board, the result, and a few words under it. Everything else is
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
    const wood = window.ChessWood;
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
    let room = null;
    let painted = ''; // the size of the painted board
    let drawn = ''; // what the arrows and the words show, so that they change only when they must
    let said = '';
    let shown = { key: '', moves: [] }; // what is on the board, for the animation
    let poll = 0;
    let told = 0; // the version that the assistant was told about
    let changedAt = Date.now();

    // ---- Elements -------------------------------------------------------
    const root = el('div', 'chess');
    const board = el('div', 'board');
    const canvas = el('canvas', 'wood');
    const grid = el('div', 'squares');
    const info = el('div', 'info');
    info.dir = 'auto';
    info.setAttribute('aria-live', 'polite');
    info.append(el('p', 'line', 'Setting up the board…'));
    root.append(board, info);
    stage.append(root);
    const squares = Array.from({ length: 64 }, () => {
      const element = el('button');
      grid.append(element);
      return element;
    });
    const labels = Array.from({ length: 16 }, (_, i) => {
      const label = el('span', `label ${i < 8 ? 'rank' : 'file'}`);
      label.setAttribute('aria-hidden', 'true');
      label.style[i < 8 ? 'top' : 'left'] = `calc(var(--f) + var(--s) * ${i % 8})`;
      return label;
    });
    const [arrows, marks] = ['arrows', 'marks'].map((name) => {
      const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      layer.setAttribute('viewBox', '0 0 336 336');
      layer.setAttribute('class', name);
      layer.setAttribute('aria-hidden', 'true');
      return layer;
    });
    const cover = el('div', 'cover');
    cover.hidden = true;
    const begin = el('button', 'button', 'Start game');
    begin.addEventListener('click', () => change('start'));
    cover.append(el('strong', '', 'Ready to play?'), begin);
    board.append(canvas, grid, ...labels, arrows, marks, cover);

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
        element.className = ['square', movable && 'own', last && (last.startsWith(name) || last.slice(2, 4) === name) && 'last',
          check && piece?.toLowerCase() === 'k' && engine.colour(piece) === position.turn && 'check', square === selected && 'selected', target && 'target', target && piece && 'capture'].filter(Boolean).join(' ');
        element.tabIndex = movable || target ? 0 : -1;
        element.setAttribute('aria-label', name + (piece ? `, ${SIDES[engine.colour(piece)]} ${insight.NAMES[piece.toLowerCase()]}` : ''));
        element.innerHTML = piece ? drawPiece(piece) : '';
      });
      labels.forEach((label, i) => {
        const name = engine.name(squareAt(i < 8 ? i * 8 : 48 + i, now.user));
        label.textContent = i < 8 ? name[1] : name[0];
      });
      animate(now, game);
      renderArrows(now, game);
      cover.hidden = now.kind !== 'live' || view.started;
      renderInfo(now, game);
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

    /** The moves that the chat suggests now. */
    const ideasNow = () => (pending ? [] : view.ideas);

    /** What the chat draws. Ideas are honey, walnut and birch, with numbers when there are more. Dangers are mahogany. */
    function renderArrows(now, game) {
      const ideas = ideasNow();
      const threats = pending ? [] : view.threats.filter((move) => move.slice(0, 2) !== move.slice(2, 4));
      const why = game.result && !ideas.length && !threats.length ? whyMate(game) : [];
      const key = JSON.stringify([ideas, threats, why, now.user, now.moves.length]);
      if (key === drawn) return;
      drawn = key;
      const middle = (name) => {
        const square = (name.charCodeAt(0) - 97) + (Number(name[1]) - 1) * 8;
        const [x, y] = now.user === 'w' ? [square % 8, 7 - (square >> 3)] : [7 - (square % 8), square >> 3];
        return [x * 42 + 21, y * 42 + 21];
      };
      const between = (move, tone, kind, stop) => wood.arrow(middle(move.slice(0, 2)), middle(move.slice(2, 4)), tone, kind, stop);
      const one = ideas.length === 1;
      const ends = ideas.map((move) => move.slice(2, 4));
      const taken = (name) => squares.find((element) => element.getAttribute('aria-label').startsWith(name))?.querySelector('.piece');
      arrows.innerHTML = wood.defs + (one ? wood.ring(middle(ends[0]), 'honey') : '') +
        threats.map((move) => between(move, 'mahogany', 'threat')).join('') +
        why.map((move) => between(move, 'honey', 'why')).join('') +
        ideas.map((move, i) => between(move, wood.IDEAS[i], 'idea', one && !taken(ends[0]) ? 4 : 18)).reverse().join('');
      marks.innerHTML = one ? '' : ideas.map((_, i) => {
        const [x, y] = middle(ends[i]);
        const same = ends.slice(0, i).filter((end) => end === ends[i]).length;
        // A number never hides a piece, or another number.
        return taken(ends[i]) || same ? wood.disc([x + 12 - same * 24, y - 12], i + 1, wood.IDEAS[i], 9) : wood.disc([x, y], i + 1, wood.IDEAS[i]);
      }).join('');
      // The new drawing fades in.
      for (const layer of [arrows, marks]) layer.replaceWith(layer);
    }

    /** One arrow that explains a checkmate: the piece that gives check, or what protects it next to the king. */
    function whyMate({ position: { board: pieces, turn }, result }) {
      if (result.reason !== 'checkmate') return [];
      const king = pieces.indexOf(turn === 'w' ? 'K' : 'k');
      const [from] = insight.attackersOf(pieces, king, result.winner);
      const near = Math.max(Math.abs((from % 8) - (king % 8)), Math.abs((from >> 3) - (king >> 3))) === 1;
      const [a, b] = near ? [insight.attackersOf(pieces, from, result.winner)[0], from] : [from, king];
      return a === undefined ? [] : [engine.name(a) + engine.name(b)];
    }

    /** A move in words, such as "Bishop to c4". */
    function nameOf(uci, { position, legal }) {
      const move = legal.find((other) => engine.uci(other) === uci);
      if (!move) return uci;
      const kind = position.board[move.from].toLowerCase();
      if (kind === 'k' && Math.abs(move.to - move.from) === 2) return move.to > move.from ? 'Castle king side' : 'Castle queen side';
      const name = insight.NAMES[kind];
      const takes = position.board[move.to] || (kind === 'p' && move.from % 8 !== move.to % 8);
      return `${name[0].toUpperCase()}${name.slice(1)} ${takes ? 'takes' : 'to'} ${engine.name(move.to)}`;
    }

    /** The words under the board: the ideas of the chat, the result, or one line. */
    function renderInfo(now, game) {
      const ideas = ideasNow().map((move, i) => [nameOf(move, game), view.reasons?.[i] ?? '']);
      const urgent = offline || notice;
      const result = now.kind === 'live' && game.result && !view.note && !ideas.length;
      const parts = [];
      const say = voice === 'declined' ? 'Write' : 'Say';
      if (!urgent && ideas.length === 1) {
        const [[name, reason]] = ideas;
        parts.push(['name', name], ['reason', reason ? reason[0].toUpperCase() + reason.slice(1) : view.note]);
        parts.push(['line', reason && view.note ? view.note : now.kind === 'past' ? 'Tap the board to go back.' : 'Ask the chat why, or for another idea.']);
      } else if (!urgent && ideas.length) {
        ideas.forEach(([name, reason], i) => parts.push(['idea', name, reason, i]));
        parts.push(['line', view.note || (now.kind === 'past' ? 'Tap the board to go back.' : `${say} ${ideas.length === 2 ? '“one” or “two”' : '“one”, “two” or “three”'}, or move a piece yourself.`)]);
      } else {
        if (result) {
          const { winner, reason } = game.result;
          const title = !winner ? 'It’s a draw' : view.mode === 'watch' ? `${SIDES[winner]} wins` : winner === view.user ? 'You won!' : 'You lost';
          parts.push(['result', title, reason[0].toUpperCase() + reason.slice(1), view.mode === 'watch' ? 'Watch another' : 'Play again']);
        }
        parts.push(['line', sentence(now, game)]);
      }
      const key = JSON.stringify(parts);
      if (key === said) return;
      said = key;
      info.replaceChildren(...parts.filter(([, text]) => text).map(([type, text, more, extra]) => {
        if (type === 'idea') {
          const row = el('div', 'idea');
          row.innerHTML = `<svg viewBox="-17 -17 34 36" role="img" aria-label="${extra + 1}">${wood.defs}${wood.disc([0, 0], extra + 1, wood.IDEAS[extra])}</svg>`;
          const words = el('span');
          words.append(el('strong', '', text), more ? ` ${more}` : '');
          row.append(words);
          return row;
        }
        if (type === 'result') {
          const row = el('div', 'result');
          const words = el('div');
          words.append(el('p', 'name', text), el('p', '', more));
          const again = el('button', 'button', extra);
          again.addEventListener('click', () => change('new_game'));
          row.append(words, again);
          return row;
        }
        return el('p', type, text);
      }));
    }

    /** One line for what matters most now. */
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
      // After the end, a tap brings the result back.
      if (!view.practice && (view.looking !== null || (gameOf(current()).result && (view.note || view.ideas.length || view.threats.length)))) return change('live');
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

    /** The board is as large as the frame allows, with room for the words under it, or beside it on a low screen. */
    function place() {
      if (!room) return;
      const { width, height } = room;
      const beside = !!height && height < 480 && width - height >= 200;
      const space = Math.min(width - 12, height ? height - (beside ? 14 : 148) : 440);
      const size = Math.max(26, Math.floor(space / 8.7));
      const frame = Math.max(14, Math.floor((space - size * 8) / 2));
      root.classList.toggle('beside', beside);
      root.style.setProperty('--s', `${size}px`);
      root.style.setProperty('--f', `${frame}px`);
      root.style.width = beside ? '' : `${size * 8 + frame * 2}px`;
      if (painted !== `${size} ${frame}`) {
        painted = `${size} ${frame}`;
        wood.paint(canvas, size, frame);
      }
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
