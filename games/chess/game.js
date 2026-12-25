// Draws the chess board. The user plays against an engine, and the assistant is the coach: an eye that shows its notes,
// and draws ideas and threats on the board. The talking happens in the chat, best in the voice conversation of the chat
// app, so this page has no microphone and no voice. The user can also play against the assistant itself.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade, { match_id } = {}) {
    const engine = window.ChessEngine;
    const drawPiece = window.ChessPieces;
    const bot = window.ChessBot;
    const { el } = Arcade.kit;
    const SIDES = { w: 'White', b: 'Black' };
    const PIECES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
    // One id links this board to the assistant. A new game on the same board is a new round.
    const id = match_id ?? newId();
    const isValid = (saved) =>
      saved?.id === id && Number.isInteger(saved.round) && 'wb'.includes(saved.user) && Array.isArray(saved.moves) && !!engine.replay(saved.moves);

    const saved = arcade.load();
    let match = isValid(saved) ? saved : { id, round: 0, user: 'w', moves: [], coach: true };
    let game = engine.replay(match.moves);
    let selected = -1;
    let drag = null;
    let ignoreClick = false;
    let problem = ''; // shown instead of the usual text
    let poll = 0;
    let changedAt = Date.now();
    let listening = true; // whether the assistant is at the board
    let remark = { id: 0, text: '' };
    let coach = { say: '', say_id: 0 };
    let marks = { ideas: [], threats: [] }; // arrows on the board
    let inVoice = false; // whether the assistant said that the user hears it
    let voiceHelp = 'offer'; // the row about the voice conversation: offer, how or closed
    let askedAt = 0; // when the user asked the coach something with the button
    let talkingUntil = 0; // about how long the assistant talks
    let computing = false;
    let room = null; // the size that the game got last
    let notice = ''; // about what was heard, shown for a while instead of the usual text
    let noticeTimer = 0;

    // ---- Elements -------------------------------------------------------
    const root = document.createElement('div');
    root.className = 'chess';
    root.innerHTML = 
      '<div class="chat"><button type="button" class="eye" aria-label="Your coach: how to talk" hidden><canvas></canvas></button><div class="who"><span class="face"></span>Chat</div><p class="bubble" dir="auto" aria-live="polite"></p></div>' +
      '<div class="board"></div><div class="info"><p aria-live="polite"></p></div><div class="voice" hidden><p></p></div><ol class="moves" aria-label="Moves"></ol>';
    stage.append(root);
    const board = root.querySelector('.board');
    const face = root.querySelector('.face');
    const moveList = root.querySelector('.moves');
    const bubble = root.querySelector('.bubble');
    const info = root.querySelector('.info p');
    const who = root.querySelector('.who');
    const eyeButton = root.querySelector('.eye');
    const eye = Arcade.eye(eyeButton.firstChild);
    eyeButton.addEventListener('click', showVoiceHelp);
    document.addEventListener('pointermove', ({ clientX, clientY }) => { if (match.coach) eye.look(clientX, clientY); });
    const arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrows.setAttribute('viewBox', '0 0 8 8');
    arrows.setAttribute('class', 'arrows');
    arrows.setAttribute('aria-hidden', 'true');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'button primary';
    again.textContent = 'Call the chat';
    again.addEventListener('click', callChat);
    const ask = el('button', 'button', 'Ask coach');
    ask.addEventListener('click', askCoach);
    root.querySelector('.info').append(ask, again);
    const voiceRow = root.querySelector('.voice');
    const voiceButton = el('button', 'button primary');
    voiceButton.addEventListener('click', () => {
      if (voiceHelp === 'offer') return showVoiceHelp();
      voiceHelp = 'closed';
      renderInfo();
    });
    voiceRow.append(voiceButton);

    const squares = Array.from({ length: 64 }, () => {
      const element = document.createElement('button');
      element.type = 'button';
      board.append(element);
      return element;
    });
    board.append(arrows);

    // ---- Drawing --------------------------------------------------------
    /** The board square shown at a place on the screen, counted from the top left. */
    const squareAt = (place) => (match.user === 'w' ? (7 - (place >> 3)) * 8 + (place % 8) : (place >> 3) * 8 + (7 - (place % 8)));
    const isMyTurn = () => !game.result && game.position.turn === match.user;
    const targetsFrom = (square) => game.legal.filter(({ from }) => from === square);

    function render() {
      const { position, check } = game;
      const last = match.moves.at(-1);
      const targets = selected >= 0 ? targetsFrom(selected) : [];
      squares.forEach((element, place) => {
        const square = squareAt(place);
        const name = engine.name(square);
        const piece = position.board[square];
        const own = piece && engine.colour(piece) === match.user && isMyTurn();
        const target = targets.some(({ to }) => to === square);
        const inCheck = check && piece?.toLowerCase() === 'k' && engine.colour(piece) === position.turn;
        element.dataset.square = square;
        element.className = [
          'square',
          (square + (square >> 3)) % 2 === 0 && 'dark',
          own && 'own',
          last && (last.startsWith(name) || last.slice(2, 4) === name) && 'last',
          inCheck && 'check',
          square === selected && 'selected',
          target && 'target',
          target && piece && 'capture',
        ].filter(Boolean).join(' ');
        element.tabIndex = own || target ? 0 : -1;
        element.setAttribute('aria-label', name + (piece ? `, ${SIDES[engine.colour(piece)]} ${PIECES[piece.toLowerCase()]}` : ''));
        element.innerHTML =
          (place % 8 === 0 ? `<span class="label rank">${name[1]}</span>` : '') +
          (place >= 56 ? `<span class="label file">${name[0]}</span>` : '') +
          (piece ? drawPiece(piece) : '');
      });
      face.innerHTML = drawPiece(match.user === 'w' ? 'k' : 'K');
      arcade.setStatus(`You play ${SIDES[match.user]}`);
      renderMoves();
      renderArrows();
      renderInfo();
    }

    /** Draws the coach's ideas in blue, with numbers, and its warnings in red. */
    function renderArrows() {
      const middle = (name) => {
        const square = (name.charCodeAt(0) - 97) + (Number(name[1]) - 1) * 8;
        return match.user === 'w' ? [square % 8 + 0.5, 7.5 - (square >> 3)] : [7.5 - square % 8, (square >> 3) + 0.5];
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
      arrows.innerHTML =
        marks.threats.filter((move) => move.slice(0, 2) !== move.slice(2)).map((move) => arrow(move, 'threat')).join('') +
        marks.ideas.map((move, i) => arrow(move, 'idea', marks.ideas.length > 1 ? i + 1 : '')).reverse().join('');
    }

    function renderMoves() {
      const { san } = game;
      moveList.replaceChildren(...Array.from({ length: Math.ceil(san.length / 2) }, (_, i) => {
        const item = document.createElement('li');
        for (const text of [`${i + 1}.`, san[i * 2], san[i * 2 + 1] ?? '']) {
          const part = document.createElement('span');
          part.textContent = text;
          item.append(part);
        }
        return item;
      }));
      moveList.scrollTop = moveList.scrollHeight;
    }

    function renderInfo() {
      const { result, san, check } = game;
      const name = match.coach ? 'The computer' : 'The chat';
      const lastMove = !san.length ? '' : ` <span>${match.coach && isMyTurn() ? `${name} played` : 'Last move:'} ${san.at(-1)}</span>`;
      let text;
      if (notice) text = notice;
      else if (result) text = `<strong>${!result.winner ? 'Draw' : result.winner === match.user ? 'You won' : `${name} won`}</strong> <span>by ${result.reason}</span>`;
      else if (isMyTurn()) text = `<strong>${check ? 'Your turn: you are in check' : 'Your turn'}</strong>${lastMove}`;
      else if (problem) text = problem;
      else if (match.coach) text = `<strong>${name} is thinking</strong>`;
      else text = `<strong>${listening ? 'The chat is thinking' : 'The chat has left'}</strong>${listening ? lastMove : ''}`;
      if (info.innerHTML !== text) info.innerHTML = text;
      info.parentElement.classList.toggle('mine', isMyTurn());
      again.hidden = !arcade.inChat || match.coach || isMyTurn() || !!result || listening;
      // In a voice conversation, the user just asks.
      ask.hidden = !arcade.inChat || !match.coach || inVoice || !san.length || (!isMyTurn() && !result);
      eyeButton.hidden = !match.coach;
      who.hidden = match.coach;
      renderVoiceRow();

      // While the assistant thinks, the bubble shows dots. Otherwise it shows the last remark, or a quiet note.
      const thinking = arcade.inChat && (match.coach ? Date.now() - askedAt < 30000 : !isMyTurn() && !result && listening);
      bubble.classList.toggle('thinking', thinking);
      const note = result ? 'The game is over' : isMyTurn() ? 'Waiting for your move' : 'Away from the board';
      const invite = inVoice ? 'Say your move, or ask me anything.' : arcade.inChat ? 'I am your coach. You can talk with me while you play.' : 'You play against the computer. In a chat, I am your coach.';
      const said = match.coach ? coach.say : remark.text;
      const words = said || (match.coach ? invite : arcade.inChat ? note : '');
      bubble.classList.toggle('quiet', !thinking && !said);
      bubble.classList.toggle('long', !thinking && words.length > 90);
      bubble.classList.toggle('longer', !thinking && words.length > 150);
      if (thinking) {
        if (!bubble.querySelector('i')) bubble.innerHTML = '<i></i><i></i><i></i>';
      } else if (bubble.textContent !== words || bubble.querySelector('i')) bubble.textContent = words;
      updateEye();
    }

    /** The row that helps to start the voice conversation. A page in a chat cannot start it by itself. */
    function renderVoiceRow() {
      const hidden = !match.coach || !arcade.inChat || inVoice || voiceHelp === 'closed';
      const offer = voiceHelp === 'offer';
      voiceRow.querySelector('p').textContent = offer ? 'Talk with your coach' : 'Tap the voice button next to the message box, then say hello.';
      voiceButton.textContent = offer ? 'Start Voice' : 'OK';
      if (voiceRow.hidden === hidden) return;
      voiceRow.hidden = hidden;
      place();
    }

    /** Slides the piece that just moved into place. */
    function animate(move) {
      const [from, to] = [move.slice(0, 2), move.slice(2, 4)].map((name) => squares.find((element) => element.getAttribute('aria-label').startsWith(name)));
      const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
      if (match.coach) eye.look(b.x + b.width / 2, b.y + b.height / 2, 1800);
      if (still.matches) return;
      to.style.zIndex = 5;
      const animation = to.querySelector('.piece')?.animate(
        [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }],
        { duration: 220, easing: 'ease-out' },
      );
      const done = () => { to.style.zIndex = ''; };
      if (animation) animation.onfinish = animation.oncancel = done;
      else done();
    }

    // ---- Talking to the chat --------------------------------------------
    function setMoves(moves) {
      match = { ...match, moves };
      game = engine.replay(moves);
      selected = -1;
      changedAt = Date.now();
      marks = { ideas: [], threats: [] };
      arcade.save(match);
      render();
      const sides = `The user plays ${SIDES[match.user]} and ${match.coach ? 'you are their coach' : `you play ${SIDES[engine.other(match.user)]}`}.`;
      const state = game.result
        ? `The game is over: ${game.result.winner ? `${SIDES[game.result.winner]} won by` : 'draw by'} ${game.result.reason}.`
        : isMyTurn() ? "It is the user's turn." : match.coach ? 'It is the turn of the engine.' : 'It is your turn: call play_chess_move.';
      arcade.tellAssistant(`Chess match ${id}. ${sides} FEN: ${engine.toFen(game.position)}. Moves: ${game.san.join(' ') || 'none'}. ${state}`);
      playAlone();
    }

    /** Without a chat there is no server, so the engine on this page plays the other side. */
    async function playAlone() {
      if (arcade.inChat || computing || !match.coach || game.result || isMyTurn()) return;
      computing = true;
      const { moves } = match;
      const [move] = await Promise.all([bot.choose(game.position), new Promise((resolve) => setTimeout(resolve, 600))]);
      computing = false;
      if (match.moves !== moves || !move) return playAlone();
      const text = engine.uci(move);
      setMoves([...moves, text]);
      animate(text);
    }

    // ---- Talking to the server ------------------------------------------
    /** Sends this board's moves to the server and picks up the assistant's moves and remarks. */
    async function sync() {
      const { round, user, moves, coach: coached = false } = match;
      const answer = await arcade.callTool('sync_chess_match', { match_id: id, round, user, moves, coach: coached });
      problem = '';
      listening = answer.listening;
      inVoice = answer.voice;
      if (answer.coach && match.coach) {
        if (answer.coach.say && answer.coach.say_id !== coach.say_id) {
          askedAt = 0;
          talkingUntil = Date.now() + 1000 + answer.coach.say.length * 65;
        }
        coach = { ...answer.coach, say: answer.coach.say || coach.say };
      }
      if (answer.bubble_id !== remark.id || !answer.bubble) remark = { id: answer.bubble_id, text: answer.bubble };
      const newer = answer.round > match.round || (answer.round === match.round && answer.moves.length > match.moves.length);
      const differs = answer.round === match.round && match.moves === moves && answer.moves.some((move, i) => move !== moves[i]);
      if (newer || differs) {
        match = { ...match, round: answer.round, user: answer.user };
        setMoves(answer.moves);
        if (answer.moves.length) animate(answer.moves.at(-1));
      } else renderInfo();
      if (answer.coach && match.coach && answer.round === match.round && answer.moves.length === match.moves.length) {
        const { ideas, threats } = answer.coach;
        if (JSON.stringify([ideas, threats]) !== JSON.stringify([marks.ideas, marks.threats])) {
          marks = { ideas, threats };
          renderArrows();
        }
      }
    }

    /** Asks the server for news: often while the other side thinks, seldom otherwise. */
    function keepInTouch(soon = false) {
      clearTimeout(poll);
      if (!arcade.inChat) return;
      const quiet = Date.now() - changedAt;
      const waiting = !isMyTurn() && !game.result;
      const delay = soon ? 0 : quiet > 20 * 60000 ? 60000 : match.coach ? (waiting ? 300 : 1200) : waiting ? 1200 : 5000;
      poll = setTimeout(async () => {
        if (soon || !document.hidden) {
          await sync().catch(() => {
            problem = 'The game server does not answer. Trying again…';
            renderInfo();
          });
        }
        keepInTouch();
      }, delay);
    }

    /** Brings the assistant back with a chat message. Only needed after it has left the board. */
    async function callChat() {
      const accepted = await arcade.sendMessage(`Your turn in our chess game. Call wait_for_chess_move with match ${id} and keep playing.`);
      if (!accepted) problem = 'Write “your turn” in the chat.';
      renderInfo();
    }

    // ---- The coach ------------------------------------------------------
    /** Shows a sentence for a while, instead of whose turn it is. */
    function tell(text, time = 6000) {
      clearTimeout(noticeTimer);
      notice = text && `<strong>${text}</strong>`;
      if (text) noticeTimer = setTimeout(() => tell(''), time);
      renderInfo();
    }

    function updateEye() {
      if (!match.coach) return;
      const talking = talkingUntil - Date.now();
      if (talking > 0) setTimeout(updateEye, talking + 50);
      eye.set(talking > 0 ? 'speaking' : Date.now() - askedAt < 30000 ? 'thinking' : inVoice ? 'listening' : 'resting');
    }

    /** Brings the message box of the chat into view, where the voice button is, and says what to tap. */
    function showVoiceHelp() {
      if (inVoice || !arcade.inChat) return;
      voiceHelp = 'how';
      arcade.leaveFullscreen();
      renderInfo();
    }

    /** Asks the coach with a chat message, for users who do not talk. */
    async function askCoach() {
      askedAt = Date.now();
      setTimeout(renderInfo, 30100);
      renderInfo();
      const accepted = await arcade.sendMessage(`What do you think of my chess game now? (Call coach_chess with match ${id} to see the board.)`);
      if (accepted) return;
      askedAt = 0;
      tell('Ask your coach in the chat');
    }

    /** The assistant coaches the user, or plays against the user itself. */
    async function setCoach(on) {
      match = { ...match, coach: on };
      marks = { ideas: [], threats: [] };
      coach = { say: '', say_id: 0 };
      arcade.save(match);
      render();
      place();
      await sync().catch(() => {});
      keepInTouch();
    }

    // ---- Playing --------------------------------------------------------
    function start(user) {
      root.querySelector('.promotion')?.remove();
      match = { ...match, round: match.round + 1, user, moves: [] };
      remark = { ...remark, text: '' };
      coach.say = '';
      setMoves([]);
      keepInTouch(true);
    }

    /** Takes back the user's last move, and the answer to it. */
    function takeBack() {
      let moves = match.moves.slice(0, -1);
      if (engine.replay(moves).position.turn !== match.user) moves = moves.slice(0, -1);
      if (!match.moves.length || engine.replay(moves).position.turn !== match.user) return false;
      match = { ...match, round: match.round + 1 };
      setMoves(moves);
      keepInTouch(true);
      return true;
    }

    function play(move, dropped) {
      const text = engine.uci(move);
      setMoves([...match.moves, text]);
      if (!dropped) animate(text);
      keepInTouch(true);
    }

    /** Plays a move to a square, asking for the piece first when a pawn reaches the end. */
    function tryMove(from, to, dropped = false) {
      const options = targetsFrom(from).filter((move) => move.to === to);
      if (!options.length) return false;
      if (options.length === 1) {
        play(options[0], dropped);
        return true;
      }
      const chooser = document.createElement('div');
      chooser.className = 'promotion';
      for (const move of options) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', `Promote to ${PIECES[move.promo]}`);
        button.innerHTML = drawPiece(match.user === 'w' ? move.promo.toUpperCase() : move.promo);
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
    const isOwn = (square) => square >= 0 && isMyTurn() && game.position.board[square] && engine.colour(game.position.board[square]) === match.user;

    board.addEventListener('click', (event) => {
      if (ignoreClick) {
        ignoreClick = false;
        return;
      }
      const square = squareOf(event.target);
      if (square < 0) return;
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
      drag.element.querySelector('.piece').style.transform = `translate(${dx}px, ${dy}px)`;
    });

    function endDrag(event, dropped) {
      if (!drag || event.pointerId !== drag.id) return;
      const { square, active } = drag;
      drag = null;
      if (!active) return; // a tap, handled by the click event
      ignoreClick = true;
      const to = dropped ? squareOf(document.elementFromPoint(event.clientX, event.clientY)) : -1;
      selected = -1;
      render();
      if (to >= 0) tryMove(square, to, true);
    }
    board.addEventListener('pointerup', (event) => endDrag(event, true));
    board.addEventListener('pointercancel', (event) => endDrag(event, false));

    // ---- Start ----------------------------------------------------------
    arcade.save(match);
    render();
    playAlone();
    keepInTouch(true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) keepInTouch(true); });

    /** Starts a new game for the assistant, once the server knows about it. */
    async function restart(user) {
      start(user);
      await sync().catch(() => {});
      return `A new game has started. The user plays ${SIDES[user]}. ${match.coach ? (user === 'b' ? `The engine starts. Call coach_chess with match ${id} to see its move.` : '') : `Now call wait_for_chess_move with match ${id}.`}`;
    }

    /** Fits everything in the space that the frame gives. */
    function place() {
      if (!room) return;
      const { width, height } = room;
      // With enough width, the chat and the moves go beside the board. Otherwise they go above and below it.
      const full = !!height;
      const wide = full ? width >= 520 && width > height * 1.1 : width >= 664;
      const panel = Math.round(full ? Math.min(340, Math.max(200, width * 0.3)) : 240);
      const below = voiceRow.hidden ? 0 : 52;
      const space = wide
        ? Math.min(width - 32 - panel, full ? height - 16 : 400)
        : Math.min(width - 16, full ? height - 158 - below : 400);
      const size = Math.floor(Math.max(200, space) / 8);
      const total = size * 8 + (wide ? 16 + panel : 0);
      // On a tall screen, the eye and the moves fill the space that is left.
      let left = full && !wide ? height - size * 8 - 158 - below : 0;
      const eyeSize = Math.round(wide ? Math.min(170, panel * 0.62, size < 50 ? size * 1.9 : size * 2.9) : full ? Math.min(136, 72 + left) : 72);
      if (match.coach) left -= Math.max(0, eyeSize - 72);
      eye.resize(eyeSize);
      root.classList.toggle('wide', wide);
      root.classList.toggle('coached', match.coach);
      root.style.setProperty('--s', `${size}px`);
      root.style.setProperty('--eye', `${eyeSize}px`);
      root.style.width = `${total}px`;
      root.style.height = wide ? `${size * 8}px` : '';
      moveList.hidden = wide ? match.coach && size < 50 : left < 48;
      moveList.style.maxHeight = wide || !left ? '' : `${left}px`;
      moveList.scrollTop = moveList.scrollHeight;
    }

    return {
      actions: {
        new_game: () => restart(match.user),
        play_white: () => restart('w'),
        play_black: () => restart('b'),
        undo() {
          if (!takeBack()) throw new Error('There is no move to take back.');
          return `The user's last move was taken back.${match.coach ? '' : ` Now call wait_for_chess_move with match ${id}.`}`;
        },
        async coach_on() {
          await setCoach(true);
          return `An engine plays against the user now, and you are the coach. Call coach_chess with match ${id}.`;
        },
        async play_against_chat() {
          await setCoach(false);
          return `The user plays against you now, and you play ${SIDES[engine.other(match.user)]}. Call wait_for_chess_move with match ${id} without writing anything first, and then play_chess_move again and again.`;
        },
      },
      layout(size) {
        room = size;
        place();
      },
    };
  },
});
