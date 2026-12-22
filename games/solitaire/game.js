// Draws the solitaire table and turns taps, drags and keys into engine moves.
Arcade.register('solitaire', {
  title: 'Solitaire',
  mount(stage, arcade) {
    const engine = window.SolitaireEngine;
    const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const RANK_NAMES = ['Ace', ...RANKS.slice(1, 10), 'Jack', 'Queen', 'King'];
    const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds'];
    const SUIT_PATHS = [
      'M12 1.5c6.5 5.2 10 8.6 10 12.4a5 5 0 0 1-8.7 3.3L15.5 22.5h-7l2.2-5.3A5 5 0 0 1 2 13.9c0-3.8 3.5-7.2 10-12.4z',
      'M12 22C5 16.2 2 12.5 2 8.3A5.3 5.3 0 0 1 12 5.8 5.3 5.3 0 0 1 22 8.3c0 4.2-3 7.9-10 13.7z',
      'M12 1.5a4.9 4.9 0 0 1 4.1 7.6 4.9 4.9 0 1 1-2.8 8L15.5 22.5h-7l2.2-5.4a4.9 4.9 0 1 1-2.8-8A4.9 4.9 0 0 1 12 1.5z',
      'M12 1.5 20 12l-8 10.5L4 12z',
    ];
    const suitIcon = (suit, name = '') =>
      `<svg class="${name}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${SUIT_PATHS[suit]}"/></svg>`;

    const saved = arcade.load();
    let state = engine.isValid(saved) ? saved : engine.deal();
    arcade.save(state); // so reopening before the first move keeps the same deal
    const history = [];
    let size = { w: 70, h: 98, gap: 8, spread: 1, height: 400 };
    let finishing = null;
    let drag = null;
    let ignoreClick = false;

    // ---- Elements -------------------------------------------------------
    const table = document.createElement('div');
    table.className = 'solitaire';
    stage.append(table);

    const slot = (tag, html, label) => {
      const element = document.createElement(tag);
      element.className = 'slot';
      element.innerHTML = html;
      if (label) element.setAttribute('aria-label', label);
      table.append(element);
      return element;
    };
    const stockSlot = slot(
      'button',
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M19 12a7 7 0 1 1-2.1-5M17 2.5V7h-4.5"/></svg>',
    );
    stockSlot.type = 'button';
    const foundationSlots = SUIT_NAMES.map((_, suit) => slot('div', suitIcon(suit)));
    const columnSlots = state.tableau.map(() => slot('div', ''));

    const cards = Array.from({ length: 52 }, (_, card) => {
      const element = document.createElement('button');
      const suit = engine.suit(card);
      element.type = 'button';
      element.dataset.card = card;
      element.innerHTML = `<span class="rank">${RANKS[engine.rank(card)]}</span>${suitIcon(suit, 'small')}${suitIcon(suit, 'large')}`;
      table.append(element);
      return element;
    });

    const win = document.createElement('div');
    win.className = 'win';
    win.hidden = true;
    win.innerHTML = '<p></p><button type="button" class="button primary">New game</button>';
    win.querySelector('button').addEventListener('click', newGame);

    // Appears under the cards once every card is face up.
    const finishButton = document.createElement('button');
    finishButton.type = 'button';
    finishButton.className = 'button primary finish';
    finishButton.textContent = 'Finish the game';
    finishButton.addEventListener('click', finish);
    table.append(finishButton);

    // ---- Drawing --------------------------------------------------------
    const columnX = (i) => i * (size.w + size.gap);
    const tableauY = () => size.h + size.gap * 1.5;

    /** Vertical position of each card in a column, squeezed to fit when the column is long. */
    function columnOffsets({ down, up }) {
      const steps = [...down.map(() => 0.13), ...up.map(() => 0.3)].slice(0, -1);
      const wanted = steps.reduce((sum, step) => sum + step, 0) * size.h;
      const room = size.height - tableauY() - size.h;
      const scale = size.h * Math.min(size.spread, wanted ? room / wanted : 1);
      let y = tableauY();
      return [y, ...steps.map((step) => (y += step * scale))];
    }

    function place(card, x, y, z, { up = false, from = null, inStock = false } = {}) {
      const element = cards[card];
      element.style.transform = `translate(${x}px, ${y}px)`;
      element.style.zIndex = z;
      element.className = `card${engine.isRed(card) ? ' red' : ''}${up ? '' : ' down'}${inStock ? ' in-stock' : ''}`;
      element.tabIndex = from ? 0 : -1;
      element.setAttribute('aria-hidden', String(!from));
      element.setAttribute('aria-label', `${RANK_NAMES[engine.rank(card)]} of ${SUIT_NAMES[engine.suit(card)]}`);
      Object.assign(element, { from, position: { x, y, z } });
    }

    function render() {
      table.style.setProperty('--w', `${size.w}px`);
      table.style.setProperty('--h', `${size.h}px`);
      table.style.height = `${size.height}px`;
      const at = (element, x, y) => { element.style.transform = `translate(${x}px, ${y}px)`; };
      at(stockSlot, columnX(0), 0);
      foundationSlots.forEach((element, i) => at(element, columnX(3 + i), 0));
      columnSlots.forEach((element, i) => at(element, columnX(i), tableauY()));

      state.stock.forEach((card, z) => place(card, columnX(0), 0, z + 1, { inStock: true }));
      state.waste.forEach((card, z) => {
        const top = z === state.waste.length - 1;
        place(card, columnX(1), 0, z + 1, { up: true, from: top ? { pile: 'waste' } : null });
      });
      state.foundations.forEach((pile, i) =>
        pile.forEach((card, z) => {
          const top = z === pile.length - 1;
          place(card, columnX(3 + i), 0, z + 1, { up: true, from: top ? { pile: 'foundation', i } : null });
        }),
      );
      state.tableau.forEach((column, i) => {
        const offsets = columnOffsets(column);
        column.down.forEach((card, n) => place(card, columnX(i), offsets[n], n + 1));
        column.up.forEach((card, k) => {
          const n = column.down.length + k;
          place(card, columnX(i), offsets[n], n + 1, { up: true, from: { pile: 'tableau', i, k } });
        });
      });

      const won = engine.isWon(state);
      arcade.setStatus(`${state.moves} ${state.moves === 1 ? 'move' : 'moves'}`);
      stockSlot.disabled = !state.stock.length && !state.waste.length;
      stockSlot.setAttribute('aria-label', state.stock.length ? `Draw a card, ${state.stock.length} left` : 'Turn the deck over');
      finishButton.hidden = !engine.canFinish(state) || !!finishing;
      win.hidden = !won;
      win.querySelector('p').textContent = `You won in ${state.moves} moves`;
      if (won && !win.isConnected) table.append(win);
      if (!won) win.remove();
    }

    // ---- Playing --------------------------------------------------------
    function commit(next) {
      if (!next) return false;
      history.push(state);
      state = next;
      arcade.save(state);
      render();
      if (engine.isWon(state)) {
        stopFinishing();
        arcade.tellAssistant(`The user just won a game of Solitaire in ${state.moves} moves.`);
      }
      return true;
    }

    function undo() {
      if (!history.length || finishing) return;
      state = history.pop();
      arcade.save(state);
      render();
    }

    function newGame() {
      stopFinishing();
      commit(engine.deal()); // undo brings the old game back
    }

    function finish() {
      finishing = setInterval(() => commit(engine.finishStep(state)), 90);
      render();
    }

    function stopFinishing() {
      clearInterval(finishing);
      finishing = null;
      render();
    }

    function autoMove(element) {
      const target = engine.bestTarget(state, element.from);
      if (commit(target && engine.move(state, element.from, target))) return;
      element.classList.remove('no');
      void element.offsetWidth; // restarts the animation
      element.classList.add('no');
    }

    stockSlot.addEventListener('click', () => { if (!finishing) commit(engine.draw(state)); });

    table.addEventListener('click', (event) => {
      const element = event.target.closest('.card');
      if (ignoreClick) ignoreClick = false;
      else if (element?.from && !finishing) autoMove(element);
    });

    // ---- Dragging -------------------------------------------------------
    table.addEventListener('pointerdown', (event) => {
      ignoreClick = false;
      const element = event.target.closest('.card');
      if (!element?.from || finishing || drag || event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      const group = engine.cardsAt(state, element.from).map((card) => cards[card]);
      drag = { element, group, id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    });

    table.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.active && Math.hypot(dx, dy) < 6) return;
      drag.active = true;
      Object.assign(drag, { dx, dy });
      drag.group.forEach((element, n) => {
        const { x, y } = element.position;
        element.classList.add('dragging');
        element.style.zIndex = 1000 + n;
        element.style.transform = `translate(${x + dx}px, ${y + dy}px)`;
      });
    });

    /** The allowed pile that the dragged card covers most, if any. */
    function dropTarget({ element, dx, dy }) {
      const x = element.position.x + dx;
      const y = element.position.y + dy;
      const overlap = (left, top, height) =>
        Math.max(0, size.w - Math.abs(x - left)) * Math.max(0, Math.min(y + size.h, top + height) - Math.max(y, top));
      const piles = [
        ...foundationSlots.map((_, i) => ({ to: { pile: 'foundation', i }, area: overlap(columnX(3 + i), 0, size.h) })),
        ...columnSlots.map((_, i) => ({ to: { pile: 'tableau', i }, area: overlap(columnX(i), tableauY(), size.height) })),
      ];
      return piles
        .filter(({ to, area }) => area > 0 && engine.canMove(state, element.from, to))
        .sort((a, b) => b.area - a.area)[0]?.to;
    }

    table.addEventListener('pointerup', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const finished = drag;
      drag = null;
      if (!finished.active) return; // a tap, handled by the click event
      ignoreClick = true;
      const target = dropTarget(finished);
      if (!commit(target && engine.move(state, finished.element.from, target))) render();
    });

    table.addEventListener('pointercancel', () => {
      drag = null;
      render();
    });

    return {
      actions: {
        async undo() {
          if (finishing) throw new Error('The game is finishing by itself.');
          if (!history.length) throw new Error('There is no move to undo.');
          undo();
          return `The last move was undone. The game is at ${state.moves} moves.`;
        },
        async new_game() {
          newGame();
          return 'A new game was dealt. Undo brings the old one back.';
        },
        async finish() {
          if (!engine.canFinish(state)) throw new Error('Not yet: some cards are still face down or in the deck.');
          if (!finishing) finish();
          return 'The game is finishing by itself.';
        },
      },
      layout({ width, height }) {
        const inner = height ? width - 16 : Math.min(width - 16, 600);
        const gap = Math.max(4, Math.min(12, inner * 0.015));
        const byWidth = (inner - 6 * gap) / 7;
        const byHeight = height ? (height - 20 - gap * 1.5) / 3.9 / 1.4 : Infinity;
        const w = Math.floor(Math.max(30, Math.min(byWidth, byHeight)));
        const h = Math.round(w * 1.4);
        const tableHeight = Math.round(height ? height - 20 : h * 4.2 + gap * 1.5);
        // On a tall screen, cards in a column show more of themselves.
        const spread = Math.min(1.45, Math.max(1, (tableHeight / h - 2.2) / 4));
        size = { w, h, gap, spread, height: tableHeight };
        table.style.width = `${7 * w + 6 * gap}px`;
        table.style.marginInline = 'auto';
        table.classList.add('still'); // do not animate a resize
        render();
        void table.offsetWidth;
        table.classList.remove('still');
      },
    };
  },
});
