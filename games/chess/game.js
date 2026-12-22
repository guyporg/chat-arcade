// Draws the chess board, sends the user's moves to the chat and shows the assistant's replies.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade) {
    const engine = window.ChessEngine;
    const drawPiece = window.ChessPieces;
    const SIDES = { w: 'White', b: 'Black' };
    const PIECES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
    const newMatch = (user) => ({ id: newId(), user, moves: [] });
    const isValid = (saved) =>
      typeof saved?.id === 'string' && /^[a-z0-9]{8,32}$/.test(saved.id) && 'wb'.includes(saved.user) && Array.isArray(saved.moves) && !!engine.replay(saved.moves);

    const saved = arcade.load();
    let match = isValid(saved) ? saved : newMatch('w');
    let game = engine.replay(match.moves);
    let selected = -1;
    let drag = null;
    let ignoreClick = false;
    let problem = ''; // shown instead of the usual "waiting" text
    let poll = 0;
    let waitingSince = 0;

    // ---- Elements -------------------------------------------------------
    const root = document.createElement('div');
    root.className = 'chess';
    root.innerHTML = '<div class="board"></div><div class="info"><p aria-live="polite"></p></div>';
    stage.append(root);
    const board = root.querySelector('.board');
    const info = root.querySelector('.info p');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'button primary';
    again.textContent = 'Ask again';
    again.addEventListener('click', askForMove);
    root.querySelector('.info').append(again);

    const squares = Array.from({ length: 64 }, () => {
      const element = document.createElement('button');
      element.type = 'button';
      board.append(element);
      return element;
    });
    arcade.addButton('New game', () => start(match.user));
    const sideButton = arcade.addButton('', () => start(engine.other(match.user)));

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
      sideButton.textContent = `Play as ${SIDES[engine.other(match.user)]}`;
      renderInfo();
    }

    function renderInfo() {
      const { result, san, check } = game;
      const lastMove = san.length ? ` <span>${Math.ceil(san.length / 2)}${san.length % 2 ? '.' : '...'} ${san.at(-1)}</span>` : '';
      let text;
      if (result) text = `<strong>${!result.winner ? 'Draw' : result.winner === match.user ? 'You won' : 'The chat won'}</strong> <span>by ${result.reason}</span>`;
      else if (isMyTurn()) text = `<strong>${check ? 'You are in check' : 'Your turn'}</strong>${lastMove}`;
      else if (problem) text = problem;
      else text = `<strong>Waiting for the chat</strong>${lastMove}`;
      if (info.innerHTML !== text) info.innerHTML = text;
      again.hidden = isMyTurn() || !!result || !(problem || Date.now() - waitingSince > 45000);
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
      arcade.save(match);
      render();
      const sides = `The user plays ${SIDES[match.user]} and you play ${SIDES[engine.other(match.user)]}.`;
      const state = game.result
        ? `The game is over: ${game.result.winner ? `${SIDES[game.result.winner]} won by` : 'draw by'} ${game.result.reason}.`
        : isMyTurn() ? "It is the user's turn." : 'It is your turn. Use play_chess_move.';
      arcade.tellAssistant(`Chess match ${match.id}. ${sides} FEN: ${engine.toFen(game.position)}. Moves: ${game.san.join(' ') || 'none'}. ${state}`);
    }

    /** Sends this board's moves to the server and picks up any new ones. */
    async function sync() {
      const { id } = match;
      const answer = await arcade.callTool('sync_chess_match', { match_id: id, user: match.user, moves: match.moves });
      if (match.id !== id) return; // a new game started meanwhile
      if (answer.moves.length > match.moves.length || answer.moves.some((move, i) => move !== match.moves[i])) {
        problem = '';
        setMoves(answer.moves);
        if (answer.moves.length) animate(answer.moves.at(-1));
      }
    }

    function stopWaiting() {
      clearTimeout(poll);
      poll = 0;
    }

    /** Looks for the assistant's move until it arrives. */
    function waitForMove() {
      stopWaiting();
      if (isMyTurn() || game.result || !arcade.inChat) return renderInfo();
      const waited = Date.now() - waitingSince;
      poll = setTimeout(async () => {
        const { id } = match;
        if (!document.hidden) await sync().catch(() => {});
        if (match.id === id && poll) waitForMove();
      }, waited < 60000 ? 1500 : 5000);
      renderInfo();
    }

    async function askForMove() {
      const { id, moves } = match;
      waitingSince = Date.now();
      problem = '';
      renderInfo();
      if (!arcade.inChat) {
        problem = 'Open this game in a chat to play against it.';
        return renderInfo();
      }
      try {
        await sync();
      } catch {
        problem = 'The game server did not answer.';
      }
      if (match.id !== id || match.moves !== moves) return waitForMove(); // the reply was already there
      if (!problem) {
        const what = game.san.length ? `I played ${game.san.at(-1)}.` : 'You start.';
        const accepted = await arcade.sendMessage(
          `${what} Your turn as ${SIDES[engine.other(match.user)]} in our chess game: make your move with play_chess_move.\n` +
            `Match ${id}, position ${engine.toFen(game.position)}`,
        );
        if (match.id !== id) return;
        if (!accepted && !isMyTurn()) problem = 'Write “your turn” in the chat.';
      }
      waitForMove();
    }

    // ---- Playing --------------------------------------------------------
    function start(user) {
      stopWaiting();
      root.querySelector('.promotion')?.remove();
      match = newMatch(user);
      problem = '';
      setMoves([]);
      if (!isMyTurn()) askForMove();
    }

    function play(move, dropped) {
      const text = engine.uci(move);
      setMoves([...match.moves, text]);
      if (!dropped) animate(text);
      if (game.result) sync().catch(() => {});
      else askForMove();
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
    if (arcade.inChat) {
      waitingSince = Date.now();
      sync().catch(() => {}).then(waitForMove);
    }

    return {
      layout({ width, height }) {
        const room = Math.min(width - 24, height ? height - 76 : 432);
        const size = Math.floor(Math.max(200, room) / 8);
        root.style.setProperty('--s', `${size}px`);
        root.style.width = `${size * 8}px`;
      },
    };
  },
});
