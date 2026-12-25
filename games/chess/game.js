// Draws the chess board, sends the user's moves to the server and shows the assistant's moves and remarks.
// The microphone button opens the eye. The assistant is then the user's coach: it hears the user all the time, answers
// aloud and draws ideas on the board, while a sub-agent or the computer plays the other side.
// In a voice conversation, the chat app listens and speaks by itself. The eye then opens without the page's microphone.
Arcade.register('chess', {
  title: 'Chess',
  mount(stage, arcade, { match_id } = {}) {
    const engine = window.ChessEngine;
    const drawPiece = window.ChessPieces;
    const spoken = window.ChessSpoken;
    const bot = window.ChessBot;
    const { voice } = Arcade;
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
    let match = isValid(saved) ? saved : { id, round: 0, user: 'w', moves: [], coach: false, chatVoice: false };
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
    const limits = { unread: 6000, silence: 500 };
    let asked = ''; // the last words for the coach
    let askedAt = 0; // when the user said something that the assistant has not answered yet
    let spokenWords = ''; // heard, and not sent yet
    let gapTimer = 0;
    let ownIdea = false; // the arrows are the board's own idea, until the coach shows something
    let guesses = []; // what else that may have been
    let typing = false; // the user is writing, so heard words must not replace that
    let heardAt = 0; // when the user last spoke
    let noMic = false; // the eye is open, but the user has to type
    let opponent = 'chat'; // who plays the other side: chat, agent, joining or computer
    let tapped = false; // the user's last move was made on the board, so the chat has not heard of it
    let coach = { say: '', say_id: 0, here: true, waiting: false };
    let marks = { ideas: [], threats: [] }; // arrows on the board
    let analysis = null; // what the engine thinks of this position, for the coach
    let lastBest; // the score before the user's last move
    let talkingUntil = 0; // about how long the chat speaks in a voice conversation
    let switchAt = 0; // a second tap on the eye before this time uses the page's own microphone
    let computing = false;
    let room = null; // the size that the game got last
    let notice = ''; // about what was heard, shown for a while instead of the usual text
    let noticeTimer = 0;

    // ---- Elements -------------------------------------------------------
    const root = document.createElement('div');
    root.className = 'chess';
    root.innerHTML = 
      '<div class="chat"><button type="button" class="eye" hidden><canvas></canvas></button><div class="who"><span class="face"></span>Chat</div><p class="bubble" dir="auto" aria-live="polite"></p></div>' +
      '<div class="board"></div><div class="info"><p aria-live="polite"></p></div><div class="compose" hidden></div><ol class="moves" aria-label="Moves"></ol>';
    stage.append(root);
    const board = root.querySelector('.board');
    const face = root.querySelector('.face');
    const moveList = root.querySelector('.moves');
    const bubble = root.querySelector('.bubble');
    const info = root.querySelector('.info p');
    const who = root.querySelector('.who');
    const eyeButton = root.querySelector('.eye');
    const eye = Arcade.eye(eyeButton.firstChild);
    eyeButton.addEventListener('click', tapEye);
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
    const say = document.createElement('input');
    say.type = 'text';
    say.maxLength = 300;
    say.enterKeyHint = 'send';
    say.setAttribute('aria-label', 'Type a move or a question');
    say.addEventListener('input', () => {
      typing = !!say.value;
      spokenWords = '';
      guesses = [];
    });
    say.addEventListener('keydown', (event) => { if (event.key === 'Enter') sendTyped(); });
    const send = el('button', 'button primary', 'Send');
    const compose = root.querySelector('.compose');
    compose.append(say, send);
    send.addEventListener('click', sendTyped);
    const mic = document.createElement('button');
    mic.type = 'button';
    mic.className = 'button mic';
    mic.innerHTML =
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    mic.setAttribute('aria-label', 'Open the eye: talk to a coach');
    mic.addEventListener('click', openEye);
    root.querySelector('.info').append(again, mic);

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
      const names = { chat: 'The chat', agent: 'The sub-agent', joining: 'The other player', computer: 'The computer' };
      const name = names[match.coach ? opponent : 'chat'];
      const lastMove = !san.length ? '' : ` <span>${match.coach && isMyTurn() ? `${name} played` : 'Last move:'} ${san.at(-1)}</span>`;
      let text;
      if (notice) text = notice;
      else if (result) text = `<strong>${!result.winner ? 'Draw' : result.winner === match.user ? 'You won' : `${name} won`}</strong> <span>by ${result.reason}</span>`;
      else if (isMyTurn()) text = `<strong>${check ? 'Your turn: you are in check' : 'Your turn'}</strong>${lastMove}`;
      else if (problem) text = problem;
      else if (match.coach) text = `<strong>${opponent === 'joining' ? 'Waiting for the other player' : `${name} is thinking`}</strong>`;
      else text = `<strong>${listening ? 'The chat is thinking' : 'The chat has left'}</strong>${listening ? lastMove : ''}`;
      if (info.innerHTML !== text) info.innerHTML = text;
      info.parentElement.classList.toggle('mine', isMyTurn());
      again.hidden = !arcade.inChat || (match.coach ? coach.here || match.chatVoice : isMyTurn() || !!result || listening);
      again.textContent = match.coach ? 'Call the coach' : 'Call the chat';
      mic.hidden = match.coach || !again.hidden;
      eyeButton.hidden = !match.coach;
      who.hidden = match.coach;
      compose.hidden = !match.coach;
      say.placeholder = voice.listening ? 'Speak, then tap Send' : 'Write to your coach';

      // While the assistant thinks, the bubble shows dots. Otherwise it shows the last remark, or a quiet note.
      const asked = Date.now() - askedAt < 60000;
      const thinking = arcade.inChat && (match.coach ? asked : asked || (!isMyTurn() && !result && listening));
      bubble.classList.toggle('thinking', thinking);
      const note = result ? 'The game is over' : isMyTurn() ? 'Waiting for your move' : 'Away from the board';
      const invite = match.chatVoice ? 'Say a move in the chat, or ask me anything.' : noMic ? 'I am watching. Ask me anything.' : voice.listening ? 'I am listening. Say a move or a question, then tap Send.' : 'Tap the eye to talk to me.';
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
      ownIdea = false;
      arcade.save(match);
      render();
      const sides = `The user plays ${SIDES[match.user]} and ${match.coach ? 'you are their coach' : `you play ${SIDES[engine.other(match.user)]}`}.`;
      const state = game.result
        ? `The game is over: ${game.result.winner ? `${SIDES[game.result.winner]} won by` : 'draw by'} ${game.result.reason}.`
        : isMyTurn() ? "It is the user's turn." : match.coach ? 'It is the turn of the other player.' : 'It is your turn: call play_chess_move.';
      arcade.tellAssistant(`Chess match ${id}. ${sides} FEN: ${engine.toFen(game.position)}. Moves: ${game.san.join(' ') || 'none'}. ${state}`);
      if (match.coach) {
        findIdeas();
        playForComputer();
      }
    }

    // ---- The engine on this page ----------------------------------------
    /** Works out some ideas, so that the coach does not have to guess. */
    async function findIdeas() {
      const { moves, round } = match;
      const key = `${round}:${moves.length}`;
      if (match.chatVoice || !isMyTurn() || analysis?.key === key) return;
      const ranked = await bot.rank(game.position);
      if (match.moves !== moves || analysis?.key === key) return;
      const list = ranked.slice(0, 3).map(({ move, score }) => ({ move: engine.uci(move), score }));
      analysis = { key, ...(lastBest !== undefined && { before: lastBest }), list };
      lastBest = list[0].score;
      keepInTouch(true);
    }

    /** Plays the other side when no sub-agent does. */
    async function playForComputer() {
      if (computing || !match.coach || match.chatVoice || opponent !== 'computer' || game.result || isMyTurn()) return;
      computing = true;
      const { moves } = match;
      const [move] = await Promise.all([bot.choose(game.position), new Promise((resolve) => setTimeout(resolve, 700))]);
      computing = false;
      if (match.moves !== moves || !match.coach || !move) return playForComputer();
      const text = engine.uci(move);
      setMoves([...moves, text]);
      animate(text);
      if (arcade.inChat) await sync().catch(() => {});
      announceMove();
    }

    /** Sends this board's moves to the server and picks up the assistant's moves and remarks. */
    async function sync() {
      const { round, user, moves, coach: isCoach = false, chatVoice: inVoice = false } = match;
      const sending = said;
      const answer = await arcade.callTool('sync_chess_match', { match_id: id, round, user, moves, voice: voice.on, coach: isCoach, chat_voice: inVoice, ...(isCoach && analysis && { analysis }), ...(said && { said }) });
      if (sending === said) said = null;
      problem = '';
      listening = answer.listening;
      opponent = answer.opponent;
      if (answer.chat_voice && !inVoice && !match.chatVoice) startChatVoice();
      let advice = '';
      if (answer.coach && match.coach) {
        if (answer.coach.say_id !== coach.say_id && answer.coach.say) advice = answer.coach.say;
        coach = { ...answer.coach, say: answer.coach.say || coach.say };
        // Nobody took the words that were left at the board, so give them back to the user.
        if (coach.unread && asked && askedAt && Date.now() - askedAt > limits.unread) {
          askedAt = 0;
          clearTimeout(gapTimer);
          if (!say.value) say.value = asked;
          tell('Your coach did not get that. Tap Send.', 10000);
        }
        if (advice) {
          askedAt = 0;
          clearTimeout(gapTimer);
          talkingUntil = Date.now() + 1000 + advice.length * 65;
        }
      }
      const news = answer.bubble_id !== remark.id && answer.bubble;
      if (news) askedAt = 0;
      if (answer.bubble_id !== remark.id || !answer.bubble) remark = { id: answer.bubble_id, text: answer.bubble };
      const newer = answer.round > match.round || (answer.round === match.round && answer.moves.length > match.moves.length);
      const differs = answer.round === match.round && match.moves === moves && answer.moves.some((move, i) => move !== moves[i]);
      if (newer || differs) {
        match = { ...match, round: answer.round, user: answer.user };
        setMoves(answer.moves);
        if (answer.moves.length) animate(answer.moves.at(-1));
        if (game.san.length && game.position.turn === match.user) announceMove();
        if (match.chatVoice) talkingUntil = Date.now() + 4000;
        if (tapped) reportTap();
      } else renderInfo();
      if (answer.coach && match.coach && answer.round === match.round && answer.moves.length === match.moves.length) {
        const { ideas, threats } = answer.coach;
        if (advice || ideas.length || threats.length) ownIdea = false;
        if (!ownIdea && JSON.stringify([ideas, threats]) !== JSON.stringify([marks.ideas, marks.threats])) {
          marks = { ideas, threats };
          renderArrows();
        }
      }
      if (news && !match.coach) voice.say(news);
      // Sentence by sentence, because some voices only start when they have a whole text.
      for (const sentence of advice.match(/[^.!?…]+[.!?…]*\s*/g) ?? []) voice.say(sentence.trim());
      playForComputer();
    }

    /** Asks the server for news: often while the assistant thinks, seldom otherwise. */
    function keepInTouch(soon = false) {
      clearTimeout(poll);
      if (!arcade.inChat) return;
      const quiet = Date.now() - changedAt;
      const delay = soon ? 0 : quiet > 20 * 60000 ? 60000 : Date.now() - askedAt < 60000 ? 300 : !askedAt && !match.coach && (isMyTurn() || game.result) ? 5000 : 1200;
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
      const accepted = await arcade.sendMessage(match.coach
        ? `Please be my chess coach. Call coach_chess with match ${id} and follow what it says.`
        : `Your turn in our chess game. Call wait_for_chess_move with match ${id} and keep playing.`);
      if (!accepted && match.coach) tell('Write “be my chess coach” in the chat.');
      else if (!accepted) problem = 'Write “your turn” in the chat.';
      renderInfo();
    }

    // ---- The eye and the voice ------------------------------------------
    const escape = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

    /** Shows a sentence for a while, instead of whose turn it is. */
    function tell(text, time = 6000) {
      clearTimeout(noticeTimer);
      notice = text && `<strong>${escape(text)}</strong>`;
      if (text) noticeTimer = setTimeout(() => tell(''), time);
      renderInfo();
    }

    /** Says the last move aloud. */
    function announceMove() {
      if (game.san.length) voice.say(spoken.say(game.san.at(-1)), { lang: 'en-US' });
    }

    function updateEye() {
      if (!match.coach) return;
      const quiet = Date.now() - heardAt;
      if (quiet < 1000) setTimeout(updateEye, 1050 - quiet);
      const talking = match.chatVoice ? talkingUntil - Date.now() : 0;
      if (talking > 0) setTimeout(updateEye, talking + 50);
      const open = voice.listening || noMic || match.chatVoice;
      const mood = voice.speaking || talking > 0 ? 'speaking' : Date.now() - askedAt < 60000 && arcade.inChat ? 'thinking' : !open ? 'closed' : quiet < 1000 ? 'hearing' : 'listening';
      eye.set(mood);
      eyeButton.setAttribute('aria-label', match.chatVoice ? 'The chat is listening. Tap twice to use the microphone of the game' : voice.speaking ? 'Stop speaking' : open ? 'Close the eye: turn the microphone off' : 'Open the eye: turn the microphone on');
    }
    voice.onSpeaking = updateEye;

    /** Makes the assistant the coach, and lets the microphone button grow into the eye. */
    function openEye() {
      const from = mic.getBoundingClientRect();
      const chatWasHere = listening;
      if (!match.coach) {
        match = { ...match, coach: true };
        coach = { say: '', say_id: 0, here: true };
        opponent = arcade.inChat ? 'joining' : 'computer';
        askedAt = 0;
        arcade.save(match);
        place();
        findIdeas();
        playForComputer();
        if (arcade.inChat && !chatWasHere) callChat();
      }
      openMicrophone();
      const to = eyeButton.getBoundingClientRect();
      if (from.width && !still.matches) {
        const [x, y] = [from.x + from.width / 2 - to.x - to.width / 2, from.y + from.height / 2 - to.y - to.height / 2];
        eyeButton.animate(
          [{ transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` }, { transform: 'none' }],
          { duration: 650, easing: 'cubic-bezier(.3, 1.35, .5, 1)' },
        );
      }
      keepInTouch(true);
    }

    /** Shows what was heard so far. It stays there until the user taps Send. */
    function show(more = '') {
      if (!typing) {
        say.value = `${spokenWords} ${more}`.trim();
        say.scrollLeft = say.scrollWidth;
      }
      updateEye();
    }

    function openMicrophone() {
      voice.enable();
      noMic = false;
      voice.open({
        onWords(words) {
          heardAt = Date.now();
          show(words);
        },
        onHeard(heard) {
          heardAt = Date.now();
          if (typing) return;
          // One sentence keeps its other guesses, which help to understand a move.
          guesses = spokenWords ? [] : heard;
          spokenWords = `${spokenWords} ${heard[0]}`.trim();
          show();
        },
        onBlocked() {
          noMic = true;
          coach.say ||= 'I cannot use the microphone here. Write to me below, or use the microphone on your keyboard.';
          renderInfo();
        },
      });
      renderInfo();
    }

    /** The chat app listens and speaks by itself, so the page goes silent. */
    function startChatVoice() {
      voice.close();
      voice.disable();
      match = { ...match, coach: true, chatVoice: true };
      noMic = false;
      askedAt = 0;
      arcade.save(match);
      place();
      tell('The chat is listening');
    }

    /** The other way round: the page listens and speaks, with the voice of the device. */
    function useDeviceVoice() {
      match = { ...match, chatVoice: false, coach: true };
      coach.here = true;
      tapped = false;
      arcade.save(match);
      openMicrophone();
      findIdeas();
      playForComputer();
      keepInTouch(true);
    }

    /** In a voice conversation, the chat cannot see a move that was made by hand, so tell it. */
    async function reportTap() {
      tapped = false;
      const [mine, answer] = isMyTurn() ? game.san.slice(-2) : [game.san.at(-1)];
      const accepted = await arcade.sendMessage(
        `I played ${spoken.say(mine)} on the board.${answer ? ` The computer answered ${spoken.say(answer)}.` : ''}${game.result ? ' The game is over.' : ' What do you think?'}`,
      );
      if (!accepted) tell('Say something to hear your coach');
    }

    function tapEye() {
      if (match.chatVoice) {
        if (Date.now() < switchAt) {
          useDeviceVoice();
          if (arcade.inChat) callChat();
        } else {
          switchAt = Date.now() + 6000;
          tell('The chat is listening. Tap again to use the game’s microphone.');
        }
        return;
      }
      if (voice.speaking) voice.interrupt();
      else if (voice.listening) voice.close();
      else openMicrophone();
      renderInfo();
    }

    /** Goes back to a game against the assistant itself. */
    function closeCoach() {
      voice.close();
      voice.interrupt();
      match = { ...match, coach: false, chatVoice: false };
      noMic = false;
      analysis = null;
      marks = { ideas: [], threats: [] };
      arcade.save(match);
      render();
      place();
    }

    function sendTyped() {
      const words = say.value.trim();
      if (!words) return tell('Say or write something first');
      const heard = !typing && words === spokenWords && guesses.length ? guesses : [words];
      say.value = spokenWords = '';
      guesses = [];
      typing = false;
      if (!match.chatVoice) voice.enable();
      if (voice.listening) voice.restart(); // or the same words would come again
      understand(heard);
    }

    /** Does what was said: a move, a wish for the board, or words for the coach. */
    function understand(heard) {
      tell('');
      const wish = heard.map(spoken.wish).find(Boolean);
      if (wish?.new_game) return start(match.user);
      if (wish?.sleep) {
        voice.close();
        return renderInfo();
      }
      if (wish?.undo) return takeBack() ? undefined : tell('There is no move to take back.');
      if (wish && isMyTurn() && marks.ideas[wish.idea]) {
        return play(game.legal.find((move) => engine.uci(move) === marks.ideas[wish.idea]));
      }
      const meanings = isMyTurn() ? heard.map((words) => spoken.parse(game.position, words)) : [];
      const move = meanings.find((meaning) => meaning?.move)?.move;
      if (move) return play(move);
      const [first] = meanings;
      if (first?.choices) {
        const question = `Which one: ${first.choices.join(', or ')}?`;
        tell(question, 9000);
        voice.say(question, { lang: 'en-US' });
      } else if (first?.impossible) tell(`You cannot play “${heard[0]}” now.`);
      else if (heard[0].length > 1) ask(heard[0].slice(0, 300));
    }

    /** The coach needs a few seconds, so the board says something at once. When the user wants an idea, it is a real one
        from the engine. Returns that, so that the coach can go on from there. */
    function fillGap(words) {
      clearTimeout(gapTimer);
      if (match.chatVoice || !/[a-z]/i.test(words)) return '';
      const best = isMyTurn() && analysis?.key === `${match.round}:${match.moves.length}` ? analysis.list[0].move : '';
      if (best && /\b(what (should|do|can|could|would) (i|you)|what now|what next|(which|best|good|next) move|hint|ideas?|suggest\w*|recommend\w*|help)\b/i.test(words)) {
        const move = game.legal.find((legal) => engine.uci(legal) === best);
        const idea = `One idea: ${spoken.say(engine.toSan(game.position, move, game.legal))}.`;
        marks = { ideas: [best], threats: [] };
        ownIdea = true;
        renderArrows();
        voice.say(idea, { lang: 'en-US' });
        return idea;
      }
      gapTimer = setTimeout(() => {
        const fillers = ['Let me look.', 'Good question.', 'Let me think.', 'One moment.'];
        if (askedAt && !voice.speaking) voice.say(fillers[Math.floor(Math.random() * fillers.length)], { lang: 'en-US' });
      }, limits.silence);
      return '';
    }

    /** Gives the user's words to the coach, which answers aloud. */
    async function ask(words) {
      if (!arcade.inChat) {
        // Without a chat there is no coach, but the engine still has ideas.
        if (!isMyTurn()) return;
        await findIdeas();
        marks = { ideas: analysis?.list.map(({ move }) => move) ?? [], threats: [] };
        renderArrows();
        coach.say = 'Here are some ideas. Say first, second or third to play one.';
        voice.say(coach.say, { lang: 'en-US' });
        return renderInfo();
      }
      asked = words;
      askedAt = Date.now();
      const already = fillGap(words);
      // A coach who waits at the board gets the words there. Otherwise nobody would read them, so they go to the chat.
      if (!match.chatVoice && coach.waiting) {
        said = { id: newId(), text: words, ...(already && { already }) };
        tell('Sent to your coach');
        return keepInTouch(true);
      }
      said = { id: newId(), text: '' }; // takes back words that nobody read
      tell('Sending…', 15000);
      const accepted = await arcade.sendMessage(match.chatVoice
        ? words
        : `${words}\n\n(I said this to you as my chess coach. Call coach_chess with match ${id}, answer in "say" with one short sentence as fast as you can, and keep coaching.${already ? ` The board has already said: “${already}” Go on from there.` : ''})`);
      if (accepted) tell('Sent to the chat');
      else {
        askedAt = 0;
        clearTimeout(gapTimer);
        say.value ||= words;
        tell('The chat did not take it. Tap Send again.', 10000);
      }
      keepInTouch();
    }

    // ---- Playing --------------------------------------------------------
    function start(user) {
      root.querySelector('.promotion')?.remove();
      match = { ...match, round: match.round + 1, user, moves: [] };
      remark = { ...remark, text: '' };
      coach.say = '';
      lastBest = undefined;
      setMoves([]);
      keepInTouch(true);
    }

    /** Takes back the user's last move, and the answer to it. */
    function takeBack() {
      let moves = match.moves.slice(0, -1);
      if (engine.replay(moves).position.turn !== match.user) moves = moves.slice(0, -1);
      if (!match.moves.length || engine.replay(moves).position.turn !== match.user) return false;
      match = { ...match, round: match.round + 1 };
      lastBest = undefined;
      setMoves(moves);
      keepInTouch(true);
      return true;
    }

    function play(move, dropped) {
      const text = engine.uci(move);
      setMoves([...match.moves, text]);
      tapped = match.chatVoice && arcade.inChat;
      if (tapped && game.result) reportTap();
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
    if (match.coach && !arcade.inChat) opponent = 'computer';
    render();
    if (match.coach) {
      findIdeas();
      playForComputer();
    }
    keepInTouch(true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) keepInTouch(true); });

    /** Starts a new game for the assistant, once the server knows about it. */
    async function restart(user) {
      start(user);
      await sync().catch(() => {});
      return `A new game has started. The user plays ${SIDES[user]}. Now call ${match.coach ? 'coach_chess' : 'wait_for_chess_move'} with match ${id}.`;
    }

    /** Fits everything in the space that the frame gives. */
    function place() {
      if (!room) return;
      const { width, height } = room;
      // With enough width, the chat and the moves go beside the board. Otherwise they go above and below it.
      const full = !!height;
      const wide = full ? width >= 520 && width > height * 1.1 : width >= 664;
      const panel = Math.round(full ? Math.min(340, Math.max(200, width * 0.3)) : 240);
      const below = match.coach ? 52 : 0; // the line for writing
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
          return `The user's last move was taken back. Now call ${match.coach ? 'coach_chess' : 'wait_for_chess_move'} with match ${id}.`;
        },
        async coach_on() {
          listening = true; // the assistant is asking, so it does not need to be called
          openEye();
          await sync().catch(() => {});
          return `The eye is open. Now call coach_chess with match ${id}.`;
        },
        async coach_off() {
          closeCoach();
          await sync().catch(() => {});
          return `The user plays against you again. Now call wait_for_chess_move with match ${id}.`;
        },
        async device_voice() {
          useDeviceVoice();
          await sync().catch(() => {});
          return `The game listens and speaks by itself now. Call coach_chess with match ${id}.`;
        },
        voice_on() {
          voice.enable();
          return 'Your moves and remarks are now read aloud.';
        },
        voice_off() {
          voice.disable();
          return 'The game is silent now.';
        },
      },
      layout(size) {
        room = size;
        place();
      },
    };
  },
});
