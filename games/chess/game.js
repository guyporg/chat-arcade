// The chess board. It draws what the match says, and sends what the user does. The match runs on the server for a board
// in a chat, and in this page when there is no chat. The user's own moves show at once, before the answer comes.
//
// The coach line at the top is the only place for words: one sentence, and at most one button. The talking itself
// happens in the chat, best in the voice conversation of the chat app, so this page has no microphone and no voice.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade, { match_id } = {}) {
    const engine = window.ChessEngine;
    const insight = window.ChessInsight;
    const session = window.ChessSession;
    const { SIDES, LEVELS } = window.ChessMatch;
    const openings = window.ChessOpenings;
    const drawPiece = window.ChessPieces;
    const { el } = Arcade.kit;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const MODES = {
      coach: ['Coach', 'You play an engine. The chat helps you.'],
      versus: ['Against the chat', 'The chat plays the other side.'],
      together: ['Together', 'You and the chat play an engine.'],
      watch: ['Watch', 'Two engines play. The chat explains.'],
    };
    const QUALITY = { inaccuracy: 'an inaccuracy', mistake: 'a mistake', blunder: 'a blunder', missed_mate: 'a missed checkmate' };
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
    let looking = null; // the number of moves shown, while the user looks back
    let selected = -1;
    let drag = null;
    let ignoreClick = false;
    let hints = []; // arrows that the user asked for
    let notice = '';
    let noticeTimer = 0;
    let offline = false;
    let askedAt = 0;
    let talkingUntil = 0;
    let voiceTip = own.voiceTip ?? 'offer';
    let sheet = null;
    let room = null;
    let shown = { key: '', moves: [] }; // what is on the board, for the animation
    let poll = 0;
    let told = 0; // the version that the assistant was told about
    let changedAt = Date.now();

    // ---- Elements -------------------------------------------------------
    const icon = (path) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    const ICONS = {
      undo: icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
      hint: icon('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.8 10.6c.6.6.8 1 .8 1.9h6c0-.9.2-1.3.8-1.9A6 6 0 0 0 12 3z"/>'),
      back: icon('<path d="m15 5-7 7 7 7"/>'),
      next: icon('<path d="m9 5 7 7-7 7"/>'),
      branch: icon('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 5-7 3-11 7"/>'),
      settings: icon('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
      full: icon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
      pause: icon('<path d="M8 5v14M16 5v14"/>'),
      play: icon('<path d="M7 4.5v15l12-7.5z"/>'),
      speed: icon('<path d="m4 6 7 6-7 6zM13 6l7 6-7 6z"/>'),
      close: icon('<path d="m6 6 12 12M18 6 6 18"/>'),
    };
    const root = el('div', 'chess');
    const coach = el('div', 'coach');
    const eyeButton = el('button', 'eye');
    eyeButton.append(document.createElement('canvas'));
    const eye = Arcade.eye(eyeButton.firstChild);
    const line = el('div', 'line');
    const words = el('p');
    words.dir = 'auto';
    words.setAttribute('aria-live', 'polite');
    const act = el('button', 'button');
    line.append(words, act);
    coach.append(eyeButton, line);
    const players = { top: el('div', 'player top'), bottom: el('div', 'player bottom') };
    const bar = el('div', 'bar');
    bar.append(el('i'));
    const board = el('div', 'board');
    const moveList = el('ol', 'moves');
    moveList.setAttribute('aria-label', 'Moves');
    const tools = el('div', 'tools');
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', 'Game controls');
    root.append(coach, players.top, bar, board, players.bottom, tools, moveList);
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
    board.append(arrows);

    const buttons = Object.fromEntries([
      ['undo', 'Take back', () => change('undo')],
      ['hint', 'Hint', hint],
      ['pause', 'Pause', () => change(view.auto.paused ? 'resume' : 'pause')],
      ['speed', 'Speed', () => change('speed', { speed: { slow: 'normal', normal: 'fast', fast: 'slow' }[view.auto.speed] })],
      ['back', 'Move before', () => lookAt((looking ?? view.moves.length) - 1)],
      ['next', 'Move after', () => lookAt((looking ?? view.moves.length) + 1)],
      ['branch', 'Try moves without changing the game', () => (view.practice ? change('leave_practice') : change('practice', { kind: 'what_if' }))],
      ['full', 'Full screen', () => (arcade.isFullscreen() ? arcade.leaveFullscreen() : arcade.enterFullscreen())],
      ['settings', 'Settings and new game', openSheet],
    ].map(([name, label, run]) => {
      const button = el('button', `tool ${name}`);
      button.innerHTML = ICONS[name];
      button.setAttribute('aria-label', label);
      button.title = label;
      button.addEventListener('click', run);
      tools.append(button);
      return [name, button];
    }));

    // ---- What is on the board --------------------------------------------
    /** The game that the board shows: the practice board, an earlier position, or the match. */
    function current() {
      const { practice } = view;
      if (practice) return { kind: 'practice', fen: practice.fen, moves: pending ? [...practice.moves, pending] : practice.moves, user: practice.user };
      if (looking !== null) return { kind: 'past', fen: engine.START, moves: view.moves.slice(0, looking), user: view.user };
      return { kind: 'live', fen: engine.START, moves: pending ? [...view.moves, pending] : view.moves, user: view.user };
    }
    const gameOf = ({ moves, fen }) => replay(moves, fen);
    const isPast = () => looking !== null && !view.practice;

    /** Whether the user may move a piece now. */
    function canMove(game, now) {
      if (pending || isPast() || game.result) return false;
      if (now.kind === 'practice') return view.practice.free || (view.practice.status !== 'solved' && game.position.turn === now.user);
      if (view.mode === 'watch') return false;
      return game.position.turn === view.user; // during autoplay too: a move takes over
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
      renderPlayers(now, game);
      renderLine(now, game);
      renderMoves();
      renderTools(now, game);
      renderBar(now);
      root.classList.toggle('past', isPast());
      root.classList.toggle('practising', !!view.practice);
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
      eye.look(b.x + b.width / 2, b.y + b.height / 2, 1600);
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

    /** Ideas are blue, with numbers when there are more. Dangers are red. */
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
      let ideas = isPast() ? [] : [...view.ideas, ...hints.filter((move) => !view.ideas.includes(move))].slice(0, 3);
      let threats = isPast() ? [] : view.threats;
      const moment = isPast() && view.review?.moments.find(({ ply }) => ply === looking - 1);
      if (moment) [ideas, threats] = [[], [view.moves[looking - 1]]];
      const before = isPast() && view.review?.moments.find(({ ply }) => ply === looking);
      if (before?.bestMove) ideas = [before.bestMove];
      if (pending) ideas = threats = [];
      arrows.innerHTML = threats.filter((move) => move.slice(0, 2) !== move.slice(2, 4)).map((move) => arrow(move, 'threat')).join('') +
        ideas.map((move, i) => arrow(move, 'idea', ideas.length > 1 ? i + 1 : '')).reverse().join('');
    }

    function nameOf(side) {
      const you = side === view.user;
      const auto = view.auto && !view.auto.done && !view.auto.paused;
      if (view.practice) return you ? 'You' : view.practice.free ? 'You' : 'Practice';
      if (view.mode === 'watch') return `Engine, ${SIDES[side]}`;
      if (you) return auto ? 'Autoplay, for you' : view.mode === 'together' ? 'You and the chat' : 'You';
      return view.mode === 'versus' ? 'The chat' : view.mode === 'friend' ? 'Your friend' : `Engine, ${LEVELS[view.level - 1]}`;
    }

    function renderPlayers(now, game) {
      const { taken, lead } = insight.material(game.position.board);
      for (const [place, element] of Object.entries(players)) {
        const side = place === 'bottom' ? now.user : engine.other(now.user);
        const turn = !game.result && game.position.turn === side;
        const ahead = side === 'w' ? lead : -lead;
        element.classList.toggle('turn', turn);
        const you = side === now.user;
        const state = isPast() ? '' : !turn ? '' : game.check ? 'Check' : view.practice ? (you ? 'Your move' : '') : view.mode !== 'watch' && you && !(view.auto && !view.auto.done && !view.auto.paused) ? 'Your turn' : view.actor === null && !pending ? 'Paused' : 'Thinking…';
        const captured = view.practice ? '' : taken[side].map((kind) => drawPiece(side === 'w' ? kind.toLowerCase() : kind.toUpperCase())).join('');
        const html = `<b class="dot ${side}"></b><strong>${nameOf(side)}</strong><span class="taken" role="img" aria-label="Captured: ${taken[side].length ? taken[side].map((kind) => insight.NAMES[kind.toLowerCase()]).join(', ') : 'nothing'}">${captured}</span>${ahead > 0 && !view.practice ? `<em>+${ahead}</em>` : ''}<span class="state">${state}</span>`;
        if (element.dataset.html !== html) {
          element.dataset.html = html;
          element.innerHTML = html;
        }
      }
    }

    function renderBar(now) {
      const score = view.practice ? view.practice.score : isPast() ? view.scores[looking] : view.scores.findLast((value) => value !== null);
      const hidden = view.mode === 'friend' && !view.scores.length;
      bar.hidden = hidden;
      const white = insight.chance(score ?? 0);
      bar.classList.toggle('flipped', now.user === 'b');
      bar.firstChild.style.height = `${white}%`;
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', score === null || score === undefined ? 'Evaluation' : `Evaluation ${insight.writeScore(score)} for White, an estimate`);
      bar.title = score === null || score === undefined ? '' : `${insight.writeScore(score)}, an estimate`;
    }

    // ---- The line of the coach --------------------------------------------
    /** One sentence and at most one button, for what matters most now. */
    function sentence(now, game) {
      if (offline) return ['The game server does not answer. Trying again…'];
      if (notice) return [notice];
      const { practice, auto } = view;
      if (practice) {
        if (practice.status === 'solved') return [practice.kind === 'opening' ? `That is the ${practice.title}. ${practice.text}` : 'Solved. Well done!', practice.kind === 'opening' ? 'Another' : 'Next', () => change('practice', { kind: practice.kind === 'daily' ? 'puzzle' : practice.kind })];
        if (practice.status === 'wrong') return ['Not that one. Look again.', 'Leave', () => change('leave_practice')];
        const tried = practice.free && practice.score !== null ? ` Estimate: ${insight.writeScore(practice.score * (practice.user === 'w' ? 1 : -1))} for you.` : '';
        return [`${practice.title}${practice.kind === 'opening' && !practice.moves.length ? `: ${practice.text}` : practice.free ? '. The game waits.' : `: ${practice.text}`}${tried}`, practice.free ? 'Back to game' : 'Leave', () => change('leave_practice')];
      }
      if (isPast()) {
        const moment = view.review?.moments.find(({ ply }) => ply === looking - 1);
        const before = view.review?.moments.find(({ ply }) => ply === looking);
        const text = moment ? `${moment.move} was ${QUALITY[moment.label] ?? 'a turning point'}.${moment.better ? ` ${moment.better} was stronger.` : ''}` : before?.better ? `Here, ${before.better} was stronger.` : `Move ${Math.ceil(looking / 2)} of ${Math.ceil(view.moves.length / 2)}`;
        return [text, 'Back to game', () => lookAt(view.moves.length)];
      }
      if (game.result) {
        const { winner, reason } = game.result;
        const result = !winner ? `Draw by ${reason}.` : view.mode === 'watch' ? `${SIDES[winner]} wins by ${reason}.` : winner === view.user ? `You won by ${reason}.` : `You lost by ${reason}.`;
        if (view.mode === 'watch' || view.friend) return [result, 'New game', () => change('new_game')];
        if (!view.review) return [result, 'Review', () => change('review')];
        const { accuracy, moments } = view.review;
        const mistakes = moments.filter(({ by }) => by === 'user').length;
        return [`${result} ${accuracy === null ? '' : `Accuracy about ${accuracy}%. `}${mistakes ? '' : 'No big mistakes!'}`.trim(), own.puzzles.length ? 'Practise' : 'New game', () => (own.puzzles.length ? change('practice', { kind: 'my_mistakes' }) : change('new_game'))];
      }
      if (auto && !auto.done && view.mode !== 'watch') return [auto.paused ? `Paused. ${auto.why}`.trim() : `Playing for you${auto.left ? `, ${auto.left} more` : ''}. ${comment()}`, 'Take over', () => change('stop')];
      if (view.mode === 'watch') return [auto?.paused ? `Paused. ${auto.why}`.trim() : comment() || 'Two engines play each other.'];
      if (view.mode === 'versus' && view.actor === 'assistant' && !view.waiting && arcade.inChat && Date.now() - changedAt > 25000) return ['The chat has not answered yet.', 'Call the chat', callOpponent];
      const { userGrade } = view;
      if (userGrade && ['mistake', 'blunder', 'missed_mate'].includes(userGrade.label) && !view.note) return [`That looks like ${QUALITY[userGrade.label]}. Can you see why?`, 'Take back', () => change('undo')];
      if (view.note) return [view.note];
      if (arcade.inChat && voiceTip === 'offer') return ['You can talk with me while you play.', 'Start Voice', () => { voiceTip = 'how'; arcade.leaveFullscreen(); render(); }];
      if (arcade.inChat && voiceTip === 'how') return ['Tap the voice button next to the message box, then say hello.', 'OK', () => { voiceTip = 'done'; keep(); render(); }];
      const opening = openings.nameOf(view.moves);
      if (opening && view.moves.length < 16) return [opening];
      return [arcade.inChat ? { versus: 'I play against you. Good luck!', together: 'We play together. Move, or ask me to.', friend: view.friend ? 'Your friend is on the other side.' : 'You play your friend.' }[view.mode] ?? 'Ask me anything, or tap the eye.' : 'Your move. Tap the light bulb for a hint.'];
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
      if (QUALITY[view.grade?.label] && view.grade.label !== 'inaccuracy') return `${side} plays ${san}. It looks like ${QUALITY[view.grade.label]}.`;
      if (san.endsWith('+')) return `${side} gives check with ${san}.`;
      if (taken) return `${side} takes a ${insight.NAMES[taken.toLowerCase()]} with ${san}.`;
      return san.startsWith('O-O') ? `${side} castles.` : `${side} plays ${san}.`;
    }

    let action = null;
    act.addEventListener('click', () => action?.());
    function renderLine(now, game) {
      const [text, label, run] = sentence(now, game);
      if (words.textContent !== text) words.textContent = text;
      act.hidden = !label;
      act.textContent = label ?? '';
      act.classList.toggle('primary', ['Take over', 'Start Voice', 'Review', 'Back to game', 'Call the chat'].includes(label));
      action = run;
      line.classList.toggle('long', text.length > 44);
      const talking = talkingUntil - Date.now();
      if (talking > 0) setTimeout(updateEye, talking + 50);
      updateEye();
    }

    function updateEye() {
      if (!view) return;
      const auto = view.auto && !view.auto.done && !view.auto.paused;
      eye.set(talkingUntil > Date.now() ? 'speaking' : Date.now() - askedAt < 20000 || auto || view.actor === 'engine' || view.actor === 'assistant' ? 'thinking' : 'listening');
      eyeButton.setAttribute('aria-label', arcade.inChat ? 'Ask your coach about this position' : 'Show ideas');
    }

    function renderMoves() {
      const { san } = replay(view.moves);
      const marks = new Map((view.review?.moments ?? []).map((moment) => [moment.ply, moment]));
      const at = looking ?? san.length;
      const key = `${view.round}${san.length}${at}${marks.size}${view.practice ? 'p' : ''}`;
      moveList.classList.toggle('off', !!view.practice);
      if (moveList.dataset.key === key) return;
      moveList.dataset.key = key;
      moveList.replaceChildren(...Array.from({ length: Math.ceil(san.length / 2) }, (_, i) => {
        const item = el('li');
        item.append(el('span', '', `${i + 1}.`));
        for (const ply of [i * 2, i * 2 + 1]) {
          if (!san[ply]) continue;
          const mark = marks.get(ply);
          const button = el('button', `${ply === at - 1 ? 'now ' : ''}${mark ? `mark ${mark.label}` : ''}`, san[ply] + (mark ? { blunder: '??', mistake: '?', missed_mate: '??' }[mark.label] ?? '' : ''));
          if (ply === at - 1) button.setAttribute('aria-current', 'true');
          button.addEventListener('click', () => lookAt(ply + 1));
          item.append(button);
        }
        return item;
      }));
      const now = moveList.querySelector('.now');
      if (now) moveList.scrollTop = now.parentElement.offsetTop - moveList.offsetTop - moveList.clientHeight + 40;
    }

    function renderTools(now, game) {
      const auto = view.auto && !view.auto.done;
      const { practice } = view;
      const count = view.moves.length;
      buttons.undo.hidden = auto || view.mode === 'watch' || view.mode === 'friend';
      buttons.undo.disabled = isPast() || (practice ? !practice.free || !practice.moves.length : !count || (count === 1 && view.user === 'b'));
      buttons.hint.hidden = auto || view.mode === 'watch' || (view.mode === 'friend' && !practice);
      buttons.hint.disabled = !canMove(game, now);
      buttons.pause.hidden = buttons.speed.hidden = !auto || !!practice;
      buttons.pause.innerHTML = view.auto?.paused ? ICONS.play : ICONS.pause;
      buttons.pause.setAttribute('aria-label', view.auto?.paused ? 'Play' : 'Pause');
      buttons.speed.dataset.speed = view.auto?.speed ?? '';
      buttons.speed.setAttribute('aria-label', `Speed: ${view.auto?.speed ?? ''}. Tap to change`);
      buttons.back.disabled = !!practice || (looking ?? count) <= 0;
      buttons.next.disabled = !!practice || looking === null;
      buttons.branch.hidden = view.mode === 'friend';
      buttons.branch.setAttribute('aria-pressed', String(!!practice));
      buttons.full.hidden = !arcade.inChat;
    }

    // ---- What the user does -----------------------------------------------
    function tell(text, time = 5000) {
      clearTimeout(noticeTimer);
      notice = text;
      if (text) noticeTimer = setTimeout(() => tell(''), time);
      render();
    }

    function lookAt(ply) {
      if (view.practice) return;
      selected = -1;
      looking = ply >= view.moves.length ? null : Math.max(0, ply);
      render();
    }

    /** Shows one more idea with every tap. */
    function hint() {
      const { practice } = view;
      const known = practice ? (practice.hint ? [practice.hint] : practice.best) : view.best;
      if (!known.length) {
        if (practice) change('look');
        return tell('Thinking about it…', 1500);
      }
      hints = known.slice(0, Math.min(known.length, hints.length + 1));
      render();
    }

    eyeButton.addEventListener('click', async () => {
      if (!arcade.inChat) return hint();
      askedAt = Date.now();
      setTimeout(render, 20100);
      change('ask');
      const accepted = await arcade.sendMessage('What do you think of my chess position now?');
      if (accepted) return;
      askedAt = 0;
      tell('Ask me in the chat, or start a voice conversation.');
    });
    document.addEventListener('pointermove', ({ clientX, clientY }) => eye.look(clientX, clientY));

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
      hints = [];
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
      if (square < 0) return;
      if (isPast()) return lookAt(view.moves.length);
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
      if (event.key === 'Escape') {
        if (sheet) closeSheet();
        else {
          selected = -1;
          render();
        }
      }
      if (sheet || event.target.closest('input, select')) return;
      if (event.key === 'ArrowLeft' && view?.moves.length) lookAt((looking ?? view.moves.length) - 1);
      if (event.key === 'ArrowRight' && looking !== null) lookAt(looking + 1);
    });

    // ---- Settings -----------------------------------------------------------
    function openSheet() {
      closeSheet();
      sheet = el('div', 'sheet');
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', 'Settings and new game');
      const close = el('button', 'tool');
      close.innerHTML = ICONS.close;
      close.setAttribute('aria-label', 'Close');
      close.addEventListener('click', closeSheet);
      const part = (title, ...children) => {
        const section = el('section');
        section.append(el('h2', '', title), ...children);
        return section;
      };
      const row = (...children) => {
        const element = el('div', 'row');
        element.append(...children);
        return element;
      };
      const option = (label, on, run, detail) => {
        const button = el('button', `option${on ? ' on' : ''}`);
        button.append(el('strong', '', label));
        if (detail) button.append(el('span', '', detail));
        button.setAttribute('aria-pressed', String(!!on));
        button.addEventListener('click', () => { run(); closeSheet(); });
        return button;
      };
      const plain = (label, run) => {
        const button = el('button', 'button', label);
        button.addEventListener('click', () => { run(); closeSheet(); });
        return button;
      };
      const choose = (label, items, value, run) => {
        const select = el('select');
        select.setAttribute('aria-label', label);
        select.append(...items.map(([key, name]) => {
          const item = el('option', '', name);
          item.value = key;
          item.selected = key === value;
          return item;
        }));
        select.addEventListener('change', () => run(select.value));
        return select;
      };
      const parts = [];
      if (view.friend || view.mode === 'friend') parts.push(part('You play a friend', row(plain('New game', () => change('new_game')), ...(view.friend ? [] : [plain('End, and play an engine', () => change('set', { mode: 'coach' }))]))));
      else {
        const grid = el('div', 'grid');
        const modes = arcade.inChat ? Object.keys(MODES) : ['coach', 'watch'];
        grid.append(...modes.map((mode) => option(arcade.inChat ? MODES[mode][0] : { coach: 'Play', watch: 'Watch' }[mode], view.mode === mode, () => change('set', { mode }), arcade.inChat ? MODES[mode][1] : { coach: 'You play an engine.', watch: 'Two engines play.' }[mode])));
        parts.push(part('How to play. The game goes on.', grid));
        const adaptive = el('label', 'check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = view.adaptive;
        box.addEventListener('change', () => change('set', { adaptive: box.checked }));
        adaptive.append(box, 'Adapt to me after every game');
        parts.push(part('Strength of the engine', row(choose('Strength', LEVELS.map((name, i) => [String(i + 1), name]), String(view.level), (value) => change('set', { level: Number(value) })), adaptive)));
        if (arcade.inChat) parts.push(part('How the chat coaches', row(choose('Coaching', [['gentle', 'Gentle'], ['direct', 'Direct'], ['questions', 'With questions']], view.style, (style) => change('set', { style })))));
        if (view.mode !== 'watch' && !replay(view.moves).result) parts.push(part('Let the chat play for me', row(plain('5 moves', () => change('autoplay', { turns: 5 })), plain('To the end', () => change('autoplay')))));
        parts.push(part('New game', row(plain('Play White', () => change('new_game', { side: 'w' })), plain('Play Black', () => change('new_game', { side: 'b' })))));
        parts.push(part('Practise. The game waits.', row(
          plain('Puzzle of the day', () => change('practice', { kind: 'daily' })), plain('Puzzle', () => change('practice', { kind: 'puzzle' })),
          ...(own.puzzles.length ? [plain(`My mistakes (${own.puzzles.length})`, () => change('practice', { kind: 'my_mistakes' }))] : []),
          choose('Learn an opening', [['', 'Learn an opening…'], ...openings.LIST.map(({ id: key, name }) => [key, name])], '', (opening) => { if (opening) { change('practice', { kind: 'opening', opening }); closeSheet(); } }),
        )));
      }
      const { games, wins, losses, draws, accuracy, solved, streak } = own.stats;
      if (games || solved) {
        const average = accuracy.length ? `, accuracy about ${Math.round(accuracy.reduce((sum, value) => sum + value, 0) / accuracy.length)}%` : '';
        parts.push(part('Your progress in this browser', el('p', '', `${games} games: ${wins} won, ${losses} lost, ${draws} drawn${average}. ${solved} puzzles solved${streak > 1 ? `, ${streak} days in a row` : ''}.`)));
      }
      sheet.append(close, ...parts);
      root.append(sheet);
      close.focus();
    }

    function closeSheet() {
      if (!sheet) return;
      sheet.remove();
      sheet = null;
      buttons.settings.focus();
    }

    // ---- The user's progress --------------------------------------------------
    const keep = () => arcade.remember({ ...own, voiceTip });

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
      const same = before && before.version === next.version;
      if (!same) {
        changedAt = Date.now();
        selected = drag ? selected : -1;
        hints = [];
        if (before && (before.round !== next.round || !before.practice !== !next.practice)) looking = null;
        if (!before?.review && next.review) looking = null;
      }
      if (before && next.noteId !== before.noteId && next.note) {
        askedAt = 0;
        talkingUntil = Date.now() + 1000 + next.note.length * 60;
        voiceTip = voiceTip === 'offer' ? 'done' : voiceTip;
      }
      saved = next.saved;
      arcade.save({ id, saved });
      const { result, san, check } = replay(next.moves);
      arcade.setStatus(result ? 'The game is over' : `${next.mode === 'watch' ? 'Watching' : `You play ${SIDES[next.user]}`}. ${san.length ? `Last move ${san.at(-1)}.` : ''}${check ? ' Check.' : ''}`);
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
      const busy = view && (view.actor === 'engine' || view.practice || (view.auto && !view.auto.done) || (view.best.length === 0 && quiet < 8000));
      poll = setTimeout(async () => {
        if (!document.hidden && !sending) {
          try {
            const next = await link.poll();
            const was = offline;
            offline = false;
            if (next && !sending) take(next);
            else if (was) render();
          } catch {
            offline = true;
            render();
          }
        }
        keepInTouch();
      }, delay ?? (busy ? 350 : quiet > 20 * 60000 ? 30000 : 1200));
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

    /** Fits everything in the space that the frame gives. */
    function place() {
      if (!room) return;
      const { width, height } = room;
      const full = !!height;
      const wide = full ? width >= 560 && width > height * 1.1 : width >= 690;
      const panel = Math.round(full ? Math.min(360, Math.max(214, width * 0.32)) : 260);
      const side = 16; // the evaluation bar and its gap
      const rows = 216; // the coach, two players and the controls
      const space = wide ? Math.min(width - 24 - panel - side, full ? height - 12 : 420) : Math.min(width - 12 - side, full ? height - rows : 420);
      const size = Math.floor(Math.max(208, space) / 8);
      const left = full && !wide ? height - size * 8 - rows : 0;
      const eyeSize = Math.round(wide ? Math.min(104, panel * 0.34, height ? height * 0.2 : 84) : Math.min(104, 64 + Math.max(0, left)));
      eye.resize(eyeSize);
      root.classList.toggle('wide', wide);
      root.classList.toggle('full', full);
      root.style.setProperty('--s', `${size}px`);
      root.style.setProperty('--eye', `${eyeSize}px`);
      root.style.width = `${size * 8 + side + (wide ? 16 + panel : 0)}px`;
      root.style.height = wide ? `${size * 8}px` : '';
      const rest = left - (eyeSize - 64);
      moveList.hidden = !wide && full && rest < 44;
      moveList.style.height = wide || !full ? '' : `${Math.max(0, rest - 10)}px`;
      delete moveList.dataset.key;
      render();
    }

    // ---- Start --------------------------------------------------------------
    words.textContent = 'Setting up the board…';
    act.hidden = true;
    eye.set('listening');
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
