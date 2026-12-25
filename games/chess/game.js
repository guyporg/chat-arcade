// Draws the chess board, sends the user's moves to the server and shows the assistant's moves and remarks.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade, { match_id } = {}) {
    const engine = window.ChessEngine;
    const drawPiece = window.ChessPieces;
    const spoken = window.ChessSpoken;
    const { voice } = Arcade;
    const SIDES = { w: 'White', b: 'Black' };
    const PIECES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
    // One id links this board to the assistant. A new game on the same board is a new round.
    const id = match_id ?? newId();
    const isValid = (saved) =>
      saved?.id === id && Number.isInteger(saved.round) && 'wb'.includes(saved.user) && Array.isArray(saved.moves) && !!engine.replay(saved.moves);

    const saved = arcade.load();
    let match = isValid(saved) ? saved : { id, round: 0, user: 'w', moves: [] };
    let game = engine.replay(match.moves);
    let selected = -1;
    let drag = null;
    let ignoreClick = false;
    let problem = ''; // shown instead of the usual text
    let poll = 0;
    let changedAt = Date.now();
    let listening = true; // whether the assistant is at the board
    let remark = { id: 0, text: '' };
    let said = null; // the user's words, on their way to the assistant
    let askedAt = 0; // when the user said something that the assistant has not answered yet
    let hearing = false;
    let notice = ''; // about what was heard, shown for a while instead of the usual text
    let noticeTimer = 0;

    // ---- Elements -------------------------------------------------------
    const root = document.createElement('div');
    root.className = 'chess';
    root.innerHTML = 
      '<div class="chat"><div class="who"><span class="face"></span>Chat</div><p class="bubble" dir="auto" aria-live="polite"></p></div>' +
      '<div class="board"></div><div class="info"><p aria-live="polite"></p></div><ol class="moves" aria-label="Moves"></ol>';
    stage.append(root);
    const board = root.querySelector('.board');
    const face = root.querySelector('.face');
    const moveList = root.querySelector('.moves');
    const bubble = root.querySelector('.bubble');
    const info = root.querySelector('.info p');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'button primary';
    again.textContent = 'Call the chat';
    again.addEventListener('click', callChat);
    const say = document.createElement('input');
    say.type = 'text';
    say.hidden = true;
    say.maxLength = 300;
    say.enterKeyHint = 'send';
    say.placeholder = 'No microphone. Type: knight f3';
    say.setAttribute('aria-label', 'Type a move or a question');
    say.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') talk();
      if (event.key === 'Escape') stopTyping();
    });
    const mic = document.createElement('button');
    mic.type = 'button';
    mic.className = 'button mic';
    mic.innerHTML =
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    mic.addEventListener('click', talk);
    root.querySelector('.info').append(say, again, mic);

    const squares = Array.from({ length: 64 }, () => {
      const element = document.createElement('button');
      element.type = 'button';
      board.append(element);
      return element;
    });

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
      renderInfo();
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
      const lastMove = san.length ? ` <span>Last move: ${san.at(-1)}</span>` : '';
      let text;
      if (notice) text = notice;
      else if (result) text = `<strong>${!result.winner ? 'Draw' : result.winner === match.user ? 'You won' : 'The chat won'}</strong> <span>by ${result.reason}</span>`;
      else if (isMyTurn()) text = `<strong>${check ? 'Your turn: you are in check' : 'Your turn'}</strong>${lastMove}`;
      else if (problem) text = problem;
      else text = `<strong>${listening ? 'The chat is thinking' : 'The chat has left'}</strong>${listening ? lastMove : ''}`;
      if (info.innerHTML !== text) info.innerHTML = text;
      info.parentElement.classList.toggle('mine', isMyTurn());
      again.hidden = isMyTurn() || !!result || listening || !arcade.inChat;
      mic.hidden = !again.hidden;
      mic.classList.toggle('hearing', hearing);
      mic.setAttribute('aria-pressed', String(hearing));
      mic.setAttribute('aria-label', hearing ? 'Stop listening' : 'Speak a move or a question');

      // While the assistant thinks, the bubble shows dots. Otherwise it shows the last remark, or a quiet note.
      const asked = Date.now() - askedAt < 60000;
      const thinking = arcade.inChat && (asked || (!isMyTurn() && !result && listening));
      bubble.classList.toggle('thinking', thinking);
      const note = result ? 'The game is over' : isMyTurn() ? 'Waiting for your move' : 'Away from the board';
      const words = remark.text || (arcade.inChat ? note : '');
      bubble.classList.toggle('quiet', !thinking && !remark.text);
      bubble.classList.toggle('long', !thinking && words.length > 90);
      if (thinking) {
        if (!bubble.querySelector('i')) bubble.innerHTML = '<i></i><i></i><i></i>';
      } else if (bubble.textContent !== words || bubble.querySelector('i')) bubble.textContent = words;
    }

    /** Slides the piece that just moved into place. */
    function animate(move) {
      if (still.matches) return;
      const [from, to] = [move.slice(0, 2), move.slice(2, 4)].map((name) => squares.find((element) => element.getAttribute('aria-label').startsWith(name)));
      const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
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
      arcade.save(match);
      render();
      const sides = `The user plays ${SIDES[match.user]} and you play ${SIDES[engine.other(match.user)]}.`;
      const state = game.result
        ? `The game is over: ${game.result.winner ? `${SIDES[game.result.winner]} won by` : 'draw by'} ${game.result.reason}.`
        : isMyTurn() ? "It is the user's turn." : 'It is your turn: call play_chess_move.';
      arcade.tellAssistant(`Chess match ${id}. ${sides} FEN: ${engine.toFen(game.position)}. Moves: ${game.san.join(' ') || 'none'}. ${state}`);
    }

    /** Sends this board's moves to the server and picks up the assistant's moves and remarks. */
    async function sync() {
      const { round, user, moves } = match;
      const sending = said;
      const answer = await arcade.callTool('sync_chess_match', { match_id: id, round, user, moves, voice: voice.on, ...(said && { said }) });
      if (sending === said) said = null;
      problem = '';
      listening = answer.listening;
      const news = answer.bubble_id !== remark.id && answer.bubble;
      if (news) askedAt = 0;
      if (answer.bubble_id !== remark.id || !answer.bubble) remark = { id: answer.bubble_id, text: answer.bubble };
      const newer = answer.round > match.round || (answer.round === match.round && answer.moves.length > match.moves.length);
      const differs = answer.round === match.round && match.moves === moves && answer.moves.some((move, i) => move !== moves[i]);
      if (newer || differs) {
        match = { ...match, round: answer.round, user: answer.user };
        setMoves(answer.moves);
        if (answer.moves.length) animate(answer.moves.at(-1));
        const theirs = game.san.length && game.position.turn === match.user;
        voice.say({ text: theirs ? spoken.say(game.san.at(-1)) : '', lang: 'en-US' }, news || '');
      } else {
        if (news) voice.say(news);
        renderInfo();
      }
    }

    /** Asks the server for news: often while the assistant thinks, seldom otherwise. */
    function keepInTouch(soon = false) {
      clearTimeout(poll);
      if (!arcade.inChat) return;
      const quiet = Date.now() - changedAt;
      const delay = soon ? 0 : quiet > 20 * 60000 ? 60000 : !askedAt && (isMyTurn() || game.result) ? 5000 : 1200;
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

    // ---- Voice ----------------------------------------------------------
    const escape = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

    function tell(text, time = 6000) {
      clearTimeout(noticeTimer);
      notice = text && `<strong>${escape(text)}</strong>`;
      if (text && time) noticeTimer = setTimeout(() => tell(''), time);
      renderInfo();
    }

    function stopTyping() {
      say.hidden = true;
      say.value = '';
      info.hidden = false;
    }

    /** The microphone button. It listens once. Without a microphone, the user types or dictates with the keyboard. */
    async function talk() {
      if (hearing) return voice.stop();
      voice.enable();
      const typed = say.value.trim();
      stopTyping();
      if (typed) return understand([typed]);
      hearing = true;
      tell('Listening…', 0);
      try {
        const heard = await voice.listen({ onWords: (words) => tell(words, 0) });
        hearing = false;
        if (heard.length) understand(heard);
        else tell('I heard nothing. Try again.');
      } catch {
        hearing = false;
        tell('');
        info.hidden = true;
        say.hidden = false;
        say.focus();
      }
    }

    /** Plays the move that was said, or passes the words on to the assistant. */
    function understand(heard) {
      tell('');
      if (/^(start |play )?(a )?new game[.!]?$/i.test(heard[0])) return start(match.user);
      const meanings = isMyTurn() ? heard.map((words) => spoken.parse(game.position, words)) : [];
      const move = meanings.find((meaning) => meaning?.move)?.move;
      if (move) return play(move);
      const [first] = meanings;
      let reply = '';
      if (first?.choices) reply = `Which one: ${first.choices.join(', or ')}?`;
      else if (first?.impossible) reply = `You cannot play “${heard[0]}” now.`;
      else if (!arcade.inChat) reply = 'Say a move, such as knight f3.';
      if (reply) {
        tell(reply, 9000);
        voice.say({ text: reply, lang: 'en-US' });
      } else ask(heard[0].slice(0, 300));
    }

    /** Gives the user's words to the assistant, which answers in the bubble. */
    async function ask(words) {
      askedAt = Date.now();
      if (listening) {
        said = { id: newId(), text: words };
        renderInfo();
        return keepInTouch(true);
      }
      renderInfo();
      const accepted = await arcade.sendMessage(`${words}\n\n(Said at the board of our chess game. Answer with play_chess_move, match ${id}, with a bubble and no move, and keep playing.)`);
      if (!accepted) {
        askedAt = 0;
        tell('Write it in the chat instead.');
      }
      keepInTouch();
    }

    // ---- Playing --------------------------------------------------------
    function start(user) {
      root.querySelector('.promotion')?.remove();
      match = { id, round: match.round + 1, user, moves: [] };
      remark = { ...remark, text: '' };
      setMoves([]);
      keepInTouch(true);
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
    keepInTouch(true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) keepInTouch(true); });

    /** Starts a new game for the assistant, once the server knows about it. */
    async function restart(user) {
      start(user);
      await sync().catch(() => {});
      return `A new game has started. The user plays ${SIDES[user]}. Now call wait_for_chess_move with match ${id}.`;
    }

    return {
      actions: {
        new_game: () => restart(match.user),
        play_white: () => restart('w'),
        play_black: () => restart('b'),
        voice_on() {
          voice.enable();
          return 'Your moves and remarks are now read aloud.';
        },
        voice_off() {
          voice.disable();
          return 'The game is silent now.';
        },
      },
      layout({ width, height }) {
        // With enough width, the chat and the moves go beside the board. Otherwise they go above and below it.
        const full = !!height;
        const wide = full ? width >= 520 && width > height * 1.1 : width >= 664;
        const panel = Math.round(full ? Math.min(340, Math.max(200, width * 0.3)) : 240);
        const room = wide
          ? Math.min(width - 32 - panel, full ? height - 16 : 400)
          : Math.min(width - 16, full ? height - 158 : 400);
        const size = Math.floor(Math.max(200, room) / 8);
        const total = size * 8 + (wide ? 16 + panel : 0);
        root.classList.toggle('wide', wide);
        root.style.setProperty('--s', `${size}px`);
        root.style.width = `${total}px`;
        root.style.height = wide ? `${size * 8}px` : '';
        // On a tall screen, the moves fill the space that is left under the board.
        const left = full && !wide ? height - size * 8 - 158 : 0;
        moveList.hidden = !wide && left < 48;
        moveList.style.maxHeight = wide || !left ? '' : `${left}px`;
        moveList.scrollTop = moveList.scrollHeight;
      },
    };
  },
});
