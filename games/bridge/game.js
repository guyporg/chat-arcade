// Draws the bridge table: the user's cards, the dummy, the auction or the trick, and what the players say.
Arcade.register('bridge', {
  title: 'Bridge',
  mount(stage, arcade, { match_id } = {}) {
    const engine = window.BridgeEngine;
    const tables = window.BridgeTable;
    const { el, strip, SUITS } = Arcade.kit;
    const { USER, SEATS } = engine;
    const NAMES = ['North', 'East', 'You', 'West'];

    const id = match_id ?? 'local';
    const kept = arcade.load();
    let saved = kept?.id === id ? kept.saved : '';
    let local = null; // the page's own table, when there is no chat
    let table = null;
    let seats = {};
    let invitation = '';
    let level = 0; // chosen in the bidding box
    let lifted = null; // the card that was tapped once
    let hint = '';
    let problem = '';
    let poll = 0;
    let busy = false;

    // ---- Elements -------------------------------------------------------
    const root = el('div', 'bridge');
    const head = el('div', 'head');
    const shown = el('div', 'hand shown');
    const middle = el('div', 'middle');
    const talk = el('p', 'talk');
    talk.dir = 'auto';
    talk.setAttribute('aria-live', 'polite');
    const mine = el('div', 'hand mine');
    const act = el('div', 'act');
    root.append(head, shown, middle, talk, mine, act);
    stage.append(root);
    const bar = strip(act);
    const box = el('div', 'box');
    act.append(box);

    // ---- Drawing --------------------------------------------------------
    const isRed = (s) => s === 1 || s === 2;
    const callText = (call) => ({ P: 'Pass', X: 'Double', XX: 'Redouble' })[call];

    function callNode(call) {
      const node = el('span', 'call');
      if (callText(call)) node.textContent = callText(call);
      else {
        const strain = engine.STRAINS.indexOf(call[1]);
        node.append(call[0], strain === 4 ? 'NT' : el('i', isRed(strain) ? 'red' : '', SUITS[strain]));
      }
      return node;
    }

    function cardNode(card, tag = 'div') {
      const s = engine.suit(card);
      const node = el(tag, `pc${isRed(s) ? ' red' : ''}`);
      const rank = engine.RANKS[engine.rank(card)].replace('T', '10');
      node.append(el('b', '', rank), el('i', '', SUITS[s]));
      node.setAttribute('aria-label', `${rank} of ${['clubs', 'diamonds', 'hearts', 'spades'][s]}`);
      return node;
    }

    function drawHand(parent, seat) {
      const cards = table.hands[seat] ?? [];
      const playing = table.mine && table.phase === 'play' && table.turn === seat;
      // Red and black suits take turns, which is easier to read.
      const order = [3, 2, 0, 1];
      const sorted = [...cards].sort((a, b) => order.indexOf(engine.suit(a)) - order.indexOf(engine.suit(b)) || b - a);
      parent.replaceChildren(...sorted.map((card) => {
        const name = engine.cardName(card);
        const node = cardNode(card, 'button');
        const allowed = playing && table.legal.includes(name);
        node.classList.toggle('off', playing && !allowed);
        node.classList.toggle('lifted', lifted === name);
        node.classList.toggle('hint', hint === name);
        node.disabled = !allowed;
        node.addEventListener('click', () => {
          if (lifted === name) return send(name);
          lifted = name;
          render();
        });
        return node;
      }));
      parent.classList.toggle('turn', playing);
    }

    function drawHead() {
      const { contract, tricks, totals } = table;
      const left = el('span');
      if (contract) {
        left.append(callNode(`${contract.level}${engine.STRAINS[contract.strain]}`), ['', ' doubled', ' redoubled'][contract.doubled], ` by ${NAMES[contract.declarer].replace('You', 'you')}`);
      } else left.textContent = `Deal ${table.deal}`;
      const right = el('span', '', contract ? `Tricks: we ${tricks[0]}, they ${tricks[1]}` : `Points: we ${totals[0]}, they ${totals[1]}`);
      head.replaceChildren(left, right);
    }

    function seatNode(seat) {
      const node = el('div', `seat s${seat}${table.turn === seat && table.phase !== 'over' ? ' now' : ''}`);
      node.append(el('strong', '', NAMES[seat]));
      const by = { chat: 'Chat', computer: 'Computer', waiting: 'Joining…' }[seats[seat]];
      if (seat !== USER && by) node.append(el('small', '', by));
      return node;
    }

    function drawAuction() {
      const grid = el('div', 'auction');
      for (const seat of [3, 0, 1, 2]) grid.append(seatNode(seat));
      for (let i = 0; i < (table.dealer + 1) % 4; i++) grid.append(el('span'));
      for (const { call } of table.calls.slice(-16 + ((table.dealer + 1) % 4))) grid.append(callNode(call));
      if (table.phase === 'auction') grid.append(el('span', 'call next', '?'));
      middle.replaceChildren(grid);
    }

    function drawTrick() {
      const grid = el('div', 'trick');
      const finished = !table.trick.length && table.last;
      const cards = finished ? table.last.cards : table.trick;
      for (const seat of [0, 1, 2, 3]) {
        grid.append(seatNode(seat));
        const spot = el('div', `spot p${seat}`);
        const play = cards.find((other) => other.seat === seat);
        if (play) {
          const card = cardNode(play.card);
          if (finished) card.classList.add(table.last.winner === seat ? 'won' : 'old');
          spot.append(card);
        }
        grid.append(spot);
      }
      middle.replaceChildren(grid);
    }

    function drawResult() {
      const panel = el('div', 'result');
      const { contract, result, totals } = table;
      if (!contract) panel.append(el('strong', '', 'Everyone passed'));
      else {
        const ours = engine.side(contract.declarer) === 0;
        const good = ours === (result.points >= 0);
        const count = Math.abs(result.made);
        const how = result.made < 0 ? `${ours ? 'We were' : 'They were'} ${count} short` : `${ours ? 'We' : 'They'} made it${count ? `, with ${count} extra` : ''}`;
        panel.append(el('strong', '', good ? 'Well done!' : 'Better luck next deal'), el('span', '', how), el('span', '', `${Math.abs(result.points)} points for ${good ? 'us' : 'them'}`));
      }
      panel.append(el('span', '', `Total: we ${totals[0]}, they ${totals[1]}`));
      middle.replaceChildren(panel);
    }

    function drawBox() {
      box.hidden = !(table.mine && table.phase === 'auction');
      if (box.hidden) return;
      const can = (call) => table.legal.includes(call);
      const make = (call, className = '') => {
        const node = el('button', `button ${className}`);
        node.append(callNode(call));
        node.classList.toggle('hint', hint === call);
        node.addEventListener('click', () => send(call));
        return node;
      };
      const numbers = el('div', 'numbers');
      for (let n = 1; n <= 7; n++) {
        const node = el('button', `button${level === n ? ' primary' : ''}`, String(n));
        node.disabled = !can(`${n}N`);
        node.classList.toggle('hint', hint[0] === String(n) && level !== n);
        node.setAttribute('aria-pressed', String(level === n));
        node.addEventListener('click', () => { level = level === n ? 0 : n; render(); });
        numbers.append(node);
      }
      const second = el('div', 'suits');
      if (level) {
        for (const strain of engine.STRAINS) {
          const node = make(`${level}${strain}`);
          node.disabled = !can(`${level}${strain}`);
          second.append(node);
        }
      } else {
        second.append(make('P', 'primary'));
        if (can('X')) second.append(make('X'));
        if (can('XX')) second.append(make('XX'));
      }
      box.replaceChildren(numbers, second);
    }

    function drawBar() {
      const { phase, turn } = table;
      const empty = Object.values(seats).filter((by) => by === 'computer').length;
      const invite = arcade.inChat && empty === 3;
      if (problem) bar.set(problem);
      else if (phase === 'over') bar.set('The deal is over', '', { active: true, label: 'Next deal', action: () => send('next') });
      else if (table.mine && phase === 'auction') bar.set('Your turn to bid', level ? 'Now choose the suit' : 'Choose a number, or pass', { active: true, ...(invite && { label: 'Invite the chat', action: callChat }) });
      else if (table.mine) {
        const from = turn === USER ? 'your cards' : `the cards of ${SEATS[turn]}`;
        bar.set(turn === USER ? 'Your turn' : `Play for ${SEATS[turn]}`, lifted ? 'Tap the card again to play it' : `Choose from ${from}`, { active: true });
      } else if (seats[actorSeat()] === 'waiting') bar.set('Waiting for the players', 'The chat is bringing them', { label: 'Start now', action: () => send('computer') });
      else bar.set(`${SEATS[actorSeat()]} is thinking`);
    }

    const actorSeat = () => (table.phase === 'play' && table.contract && engine.side(table.turn) === engine.side(table.contract.declarer) ? table.contract.declarer : table.turn);

    function drawTalk() {
      const said = Object.entries(table.bubbles).filter(([, words]) => words).at(-1);
      const speaker = said && [...table.calls.map((call) => call.seat), ...(table.last?.cards ?? []).map((play) => play.seat), ...table.trick.map((play) => play.seat)]
        .reverse().find((seat) => table.bubbles[seat]);
      const seat = speaker ?? (said && Number(said[0]));
      talk.classList.toggle('empty', seat === undefined);
      if (seat === undefined) talk.replaceChildren();
      else talk.replaceChildren(el('strong', '', `${SEATS[seat]}: `), table.bubbles[seat]);
    }

    function render() {
      if (!table) return bar.set('Setting the table…');
      const other = Object.keys(table.hands).map(Number).find((seat) => seat !== USER);
      drawHead();
      shown.hidden = other === undefined || table.phase === 'over';
      if (!shown.hidden) drawHand(shown, other);
      shown.dataset.name = shown.hidden ? '' : `${SEATS[other]}’s cards`;
      if (table.phase === 'auction') drawAuction();
      else if (table.phase === 'play') drawTrick();
      else drawResult();
      drawTalk();
      mine.hidden = table.phase === 'over';
      if (!mine.hidden) drawHand(mine, USER);
      drawBox();
      drawBar();
      arcade.setStatus(`Bridge. ${table.contract ? `Contract ${tables.contractName(table.contract)}` : 'Bidding'}`);
    }

    // ---- Talking to the table ------------------------------------------
    function take(answer) {
      const before = table?.step;
      table = answer.table;
      seats = answer.seats;
      invitation = answer.invitation ?? '';
      if (table.step !== before) {
        level = 0;
        lifted = null;
        hint = '';
        saved = table.saved;
        arcade.save({ id, saved });
      }
      render();
    }

    const localAnswer = () => ({ table: tables.forUser(local), seats: { 0: 'computer', 1: 'computer', 3: 'computer' } });

    async function sync(action) {
      if (local) {
        if (action === 'next' || action === 'new') tables.nextDeal(local);
        else if (action) tables.act(local, action);
        return take(localAnswer());
      }
      let answer = await arcade.callTool('sync_bridge', { match_id: id, ...(action && { action, step: table.step }) });
      if (!answer.known) answer = await arcade.callTool('sync_bridge', { match_id: id, restore: saved });
      problem = '';
      take(answer);
    }

    async function send(action) {
      if (busy) return;
      busy = true;
      try {
        await sync(action);
      } catch {
        problem = 'The game server does not answer. Try again.';
        render();
      }
      busy = false;
      keepInTouch();
    }

    function keepInTouch() {
      clearTimeout(poll);
      poll = setTimeout(async () => {
        if (!document.hidden && !busy) {
          await sync().catch(() => {
            problem = 'The game server does not answer. Trying again…';
            if (table) render();
          });
        }
        keepInTouch();
      }, table?.mine || table?.phase === 'over' ? 3000 : 700);
    }

    async function callChat() {
      const accepted = await arcade.sendMessage(`Please bring the other players back to my bridge table. ${invitation}`);
      if (!accepted) problem = 'Write “bring the bridge players” in the chat.';
      render();
    }

    // ---- Start ----------------------------------------------------------
    render();
    if (arcade.inChat && match_id) {
      sync().catch(() => {});
      keepInTouch();
    } else {
      local = (saved && tables.restore(saved)) || tables.create();
      take(localAnswer());
      setInterval(() => { if (tables.tick(local, () => true)) take(localAnswer()); }, 200);
    }

    return {
      actions: {
        async hint() {
          if (!table?.mine) throw new Error("It is not the user's turn, or the deal is over.");
          const v = tables.look(tables.restore(saved));
          hint = engine.choose(v, USER);
          if (table.phase === 'auction') level = /^[1-7]/.test(hint) ? Number(hint[0]) : 0;
          else lifted = hint;
          render();
          return `The hint is ${table.phase === 'auction' ? tables.callName(hint) : hint}. It is marked on the table. You may explain it in one or two simple sentences.`;
        },
        async new_deal() {
          await sync('new');
          return 'New cards were dealt.';
        },
      },
      layout({ width, height }) {
        const beside = !!height && height < 540 && width > height * 1.25;
        const total = Math.min(width - 16, beside ? 1000 : 860);
        const room = beside ? Math.floor((total - 16) * 0.56) : total;
        const one = !beside && room / 13 >= 46;
        const columns = one ? 13 : 7;
        const byWidth = (room - 4 * (columns - 1)) / columns;
        const byHeight = beside ? (height - 72) / 4 / 1.3 : height ? (height - 366) / (one ? 2 : 4) / 1.3 : 60;
        const played = beside || !one ? 46 : height ? Math.min(68, Math.max(46, (height - 420) / 4)) : 52; // cards on the table
        const card = Math.floor(Math.max(34, Math.min(byWidth, byHeight, 74)));
        root.classList.toggle('beside', beside);
        root.style.width = `${total}px`;
        root.style.height = beside ? `${height - 8}px` : '';
        root.style.setProperty('--w', `${card}px`);
        root.style.setProperty('--t', `${Math.floor(played)}px`);
        root.style.setProperty('--columns', columns);
        root.style.setProperty('--rows', one ? 1 : 2);
      },
    };
  },
});
