// A preview of the Spades game: every planned screen, on a table that really plays.
// The chat beside it is only pretended. The game will use the real one.
(() => {
  const engine = window.SpadesEngine;
  const SIGNS = ['♣', '♦', '♥', '♠'].map((sign) => `${sign}\uFE0E`);
  const SUITS = ['clubs', 'diamonds', 'hearts', 'spades'];
  const NAMES = ['You', 'Ada', 'Your partner', 'Max'];
  const TARGET = 250;
  const game = document.querySelector('.game');
  const side = document.querySelector('.side');
  const tabs = document.querySelector('.tabs');
  const fresh = () => [{ points: 0, bags: 0 }, { points: 0, bags: 0 }];

  let screen = 'start';
  let look = 'green';
  let round = engine.deal(3, engine.randomFrom(11));
  let totals = fresh();
  let result = null; // the score of the last round
  let showing = null; // a finished trick that is still on the table
  let idea = null; // a hint: a card, or a bid
  let talk = [];
  let timer = 0;

  function el(tag, className = '', ...content) {
    const element = document.createElement(tag);
    if (tag === 'button') element.type = 'button';
    if (className) element.className = className;
    element.append(...content.filter((item) => item !== null));
    return element;
  }
  const button = (label, action, className = 'wood') => {
    const element = el('button', className, label);
    element.addEventListener('click', action);
    return element;
  };
  const nameOf = (card) => `${{ J: 'jack', Q: 'queen', K: 'king', A: 'ace' }[engine.RANKS[engine.rank(card)]] ?? engine.RANKS[engine.rank(card)]} of ${SUITS[engine.suit(card)]}`;
  /** Black and red suits take turns, with spades first. */
  const sorted = (hand) => [...hand].sort((a, b) => ORDER[engine.suit(a)] - ORDER[engine.suit(b)] || b - a);
  const ORDER = [2, 3, 1, 0];

  function drawCard(card, tag = 'div') {
    const kind = engine.suit(card);
    const element = el(tag, `card${kind === 1 || kind === 2 ? ' red' : ''}`);
    element.setAttribute('aria-label', nameOf(card));
    if (tag === 'div') element.setAttribute('role', 'img');
    element.append(el('span', 'corner', engine.RANKS[engine.rank(card)], el('i', '', SIGNS[kind])), el('span', 'big', SIGNS[kind]));
    return element;
  }

  // ---- The table ------------------------------------------------------------
  function drawSeat(seat) {
    const place = ['south', 'west', 'north', 'east'][seat];
    const bid = round.bids[seat];
    const taken = round.taken[seat];
    const turn = !showing && round.phase !== 'over' && round.turn === seat;
    const text = bid === null ? (turn && seat ? 'Thinking…' : 'No bid') : round.phase === 'bid' ? (bid ? `Bids ${bid}` : 'Bids nil') : bid ? `${taken} of ${bid}` : taken ? 'Nil lost' : 'Nil';
    const state = round.phase === 'bid' || bid === null ? '' : bid === 0 ? (taken ? ' lost' : ' good') : taken >= bid ? ' good' : '';
    const face = el('span', 'face', seat === 2 ? '♠\uFE0E' : NAMES[seat][0]);
    face.setAttribute('aria-hidden', 'true');
    return el('div', `seat ${place}${turn ? ' turn' : ''}`, seat === 0 ? null : face, seat === 0 ? null : el('b', '', NAMES[seat]), el('span', `count${state}`, seat === 0 ? (bid === null ? 'Your bid is next' : `You: ${text}`) : text));
  }

  function drawTable(...extra) {
    const table = el('div', 'table');
    ['Us', 'Them'].forEach((name, team) => table.append(el('div', `plaque ${team ? 'them' : 'us'}`, name, el('strong', '', String(totals[team].points)))));
    // Words such as the result have the table for themselves.
    if (screen === 'start' || screen === 'end') {
      table.append(...extra);
      return table;
    }
    table.append(...[2, 1, 3, 0].map(drawSeat));
    const cards = showing ? showing.trick : round.trick;
    const trick = el('div', 'trick');
    const best = cards.length ? engine.winning(cards).seat : null;
    cards.forEach(({ seat, card }, i) => {
      const element = drawCard(card);
      element.classList.add(`from${seat}`);
      if (seat === best) element.classList.add('best');
      if (i < cards.length - 1 || showing) element.style.animation = 'none';
      trick.append(element);
    });
    table.append(trick, ...extra);
    return table;
  }

  const myTurn = () => !showing && round.turn === 0 && (round.phase === 'bid' || round.phase === 'play');

  function drawHand(active = true) {
    const playing = active && myTurn() && round.phase === 'play';
    const allowed = playing ? engine.legal(round) : [];
    const hand = el('div', `hand${playing ? ' playing' : ''}`);
    for (const card of sorted(round.hands[0])) {
      const element = drawCard(card, 'button');
      element.disabled = !allowed.includes(card);
      if (playing && idea === card) element.classList.add('idea');
      element.addEventListener('click', () => move(engine.play(round, card)));
      hand.append(element);
    }
    return hand;
  }

  function drawBids() {
    const box = el('div', 'bids', el('p', '', 'How many tricks will you take?'));
    const grid = el('div');
    for (let value = 0; value <= 7; value++) {
      const choice = button(value ? String(value) : 'Nil', () => move(engine.bid(round, value)), `${value ? '' : 'nil'}${idea === value ? ' idea' : ''}`);
      grid.append(choice);
    }
    box.append(grid);
    return box;
  }

  const line = (text) => {
    const element = el('p', 'line', text);
    element.setAttribute('aria-live', 'polite');
    return element;
  };

  function sentence() {
    if (round.phase === 'bid') return round.turn === 0 && !showing ? 'Tap your bid or say it. For more than 7, just say the number.' : `${NAMES[round.turn]} is bidding.`;
    if (showing) return showing.winner === 0 ? 'You take the trick.' : `${NAMES[showing.winner]} takes the trick.`;
    if (round.turn !== 0) return `${NAMES[round.turn]} is playing.`;
    if (idea !== null) return `The ${nameOf(idea)} is a good card now.`;
    if (!round.trick.length) return round.broken ? 'You lead. Play any card, or say it.' : 'You lead. Spades must wait until someone plays one.';
    const kind = engine.suit(round.trick[0].card);
    return engine.legal(round).some((card) => engine.suit(card) === kind) ? `Follow with ${SUITS[kind]}, or say the card.` : `You have no ${SUITS[kind]}, so any card is allowed.`;
  }

  // ---- The match --------------------------------------------------------------
  function move(after) {
    if (!after) return;
    const ended = after.phase !== 'bid' && after.last !== round.last && !after.trick.length;
    round = after;
    idea = null;
    showing = ended ? after.last : null;
    if (screen !== 'bid' && screen !== 'play') return;
    screen = round.phase === 'bid' ? 'bid' : 'play';
    go();
  }

  /** Lets the others play, one at a time, at a speed that is easy to follow. */
  function go() {
    clearTimeout(timer);
    render();
    if (screen !== 'bid' && screen !== 'play') return;
    if (showing) {
      timer = setTimeout(() => {
        showing = null;
        if (round.phase === 'over') finishRound();
        go();
      }, 1500);
    } else if (round.turn !== 0) {
      timer = setTimeout(() => move(round.phase === 'bid' ? engine.bid(round, engine.chooseBid(round)) : engine.play(round, engine.chooseCard(round))), 750);
    }
  }

  function finishRound() {
    result = engine.score(round);
    totals = engine.addRound(totals, round);
    screen = 'round';
  }

  function newRound(random) {
    round = engine.deal(result ? engine.next(round.dealer) : 3, random);
    [showing, idea] = [null, null];
    screen = 'bid';
  }

  function newMatch() {
    totals = fresh();
    result = null;
    newRound();
    go();
  }

  /** Plays by itself up to a moment that shows a screen well. */
  function skipTo(moment, seed) {
    totals = [{ points: 132, bags: 4 }, { points: 105, bags: 2 }];
    result = null;
    round = engine.deal(3, engine.randomFrom(seed));
    [showing, idea] = [null, null];
    if (moment === 'bid') round = engine.deal(1, engine.randomFrom(seed));
    const there = () => (moment === 'bid' ? round.turn === 0 : moment === 'play' ? round.phase === 'play' && round.taken.reduce((a, b) => a + b) === 4 && round.turn === 0 && round.trick.length >= 2 : round.phase === 'over');
    for (let guard = 0; guard < 60 && !there(); guard++) {
      round = round.phase === 'bid' ? engine.bid(round, engine.chooseBid(round)) : round.phase === 'play' ? engine.play(round, engine.chooseCard(round)) : round;
    }
  }

  // ---- The other screens --------------------------------------------------------
  const sheet = (...content) => el('div', 'sheet', ...content);
  const title = (text) => el('h3', '', text);
  const text = (words) => el('p', '', words);

  function drawScore() {
    const [us, them] = result;
    const rows = [
      ['Bid', us.bid, them.bid], ['Tricks', us.taken, them.taken],
      ['Points', us.points, them.points], ['Bags so far', totals[0].bags, totals[1].bags],
    ];
    if (us.nil || them.nil) rows.splice(2, 0, ['Of that, nil', us.nil || '0', them.nil || '0']);
    if (totals.some(({ penalty }) => penalty)) rows.push(['Ten bags', -totals[0].penalty, -totals[1].penalty]);
    const number = (value) => String(value).replace('-', '−');
    const table = el('table', 'score', el('thead', '', el('tr', '', el('th', '', el('span', 'unseen', 'Row')), el('th', '', 'Us'), el('th', '', 'Them'))));
    const body = el('tbody', '', ...rows.map(([name, a, b]) => el('tr', '', el('th', '', name), el('td', '', number(a)), el('td', '', number(b)))));
    const total = el('tr', 'total', el('th', '', `Total, of ${TARGET}`), el('td', '', number(totals[0].points)), el('td', '', number(totals[1].points)));
    body.append(total);
    table.append(body);
    return table;
  }

  const SCREENS = {
    start: {
      tab: 'Start', name: 'Start', words: 'One button, as in chess. The chat has already asked about voice and how you want to play.',
      asks: ['Let’s play', 'How do you play spades?', 'I want an easy game'],
      enter() { round = engine.deal(3, engine.randomFrom(11)); totals = fresh(); result = null; [showing, idea] = [null, null]; },
      draw: () => [drawTable(el('div', 'over', el('strong', '', 'Ready to play?'), text('You and your partner against Ada and Max. The first team with 250 points wins.'), button('Start game', newMatch))), line('Start Voice next to the message box to talk while you play.')],
    },
    bid: {
      tab: 'Bid', name: 'Bidding', words: 'Everyone says how many tricks they will take. The numbers are big, and you can also say yours.',
      asks: ['How much should I bid?', 'What is nil?'],
      enter: () => skipTo('bid', 21),
      draw: () => [drawTable(...(myTurn() ? [drawBids()] : [])), drawHand(), line(sentence())],
    },
    play: {
      tab: 'Play', name: 'Playing', words: 'This is the real table: tap a card and the others answer. Cards that are not allowed are darker. Each player shows tricks taken and tricks bid.',
      asks: ['Which card should I play?', 'Play this card for me', 'Are spades broken?'],
      enter: () => skipTo('play', 8),
      draw: () => [drawTable(), drawHand(), line(sentence())],
    },
    round: {
      tab: 'Round score', name: 'After each round', words: 'The score as a small table, with no sums to do yourself. The chat explains it if you ask.',
      asks: ['Why did we get this score?', 'What are bags?'],
      enter() { skipTo('over', 8); finishRound(); },
      draw: () => [sheet(title(result[0].made ? 'We made our bid' : 'We missed our bid'), drawScore(), button(engine.winner(totals, TARGET) === null ? 'Next round' : 'See the result', () => {
        if (engine.winner(totals, TARGET) === null) newRound();
        else screen = 'end';
        go();
      })), line('Ask the chat about any number you see here.')],
    },
    end: {
      tab: 'Result', name: 'End of the match', words: 'Who won, one button, and an offer to look back at the hand that decided it.',
      asks: ['Which hand decided it?', 'Play again, but harder'],
      enter() { skipTo('over', 8); totals = [{ points: 268, bags: 6 }, { points: 191, bags: 3 }]; },
      draw() {
        const won = engine.winner(totals, TARGET) !== 1;
        return [drawTable(el('div', 'over', el('strong', '', won ? 'You two won!' : 'They won this time'), text(`${totals[0].points} to ${totals[1].points}`), button('Play again', newMatch))), line('Want to know what decided it? Ask the chat to look back.')];
      },
    },
    today: {
      tab: 'Today’s hand', name: 'Today’s hand', words: 'One short hand a day, the same for everyone. A reason to come back that takes three minutes and gives no coins.',
      asks: ['Give me today’s hand', 'Show yesterday’s best play'],
      draw() {
        const today = engine.deal(3, engine.randomFrom(20261225));
        const cards = el('div', 'mini', ...sorted(today.hands[0]).slice(0, 7).map((card) => drawCard(card)));
        return [sheet(title('Today’s hand'), text('Play one round with these cards. Make your bid exactly, with no bags.'), cards, text('Everybody gets the same four hands today, so you can compare with a friend.'), button('Play today’s hand', () => { result = null; totals = fresh(); newRound(engine.randomFrom(20261225)); go(); })), line('Say “today’s hand” in any chat to open this.')];
      },
    },
    friends: {
      tab: 'Friends', name: 'Play with friends', words: 'Each friend opens the game in their own chat and says the code. Computer players take the empty seats.',
      asks: ['Invite a friend', 'Start with the empty seats'],
      draw() {
        const people = [['G', 'You', 'Ready'], ['♠\uFE0E', 'Your partner', 'The chat, until a friend comes'], ['D', 'Dana', 'Joined with the code'], ['M', 'Max', 'Computer player']];
        const list = el('ul', 'seats', ...people.map(([face, name, state]) => el('li', '', el('span', 'face', face), el('div', '', el('b', '', name), el('span', '', state)))));
        return [sheet(title('Your table'), el('p', 'code', 'OAK 42'), text('Tell your friends this code. They say “join spades table OAK 42” in their own chat.'), list, button('Start now', newMatch)), line('Dana and the code are examples.')];
      },
    },
    progress: {
      tab: 'Progress', name: 'Your progress', words: 'It shows how you play, not how much you spent. The chat turns it into one thing to practise.',
      asks: ['How can I get better?', 'Practise nil with me'],
      draw() {
        const stats = el('dl', 'stats');
        for (const [name, value, more] of [['Matches won', '14 of 23', 'Better than last month'], ['Bids made', '71%', 'You often bid one too many'], ['Nil made', '5 of 9', 'Good with short spades'], ['Bags in a match', '6', 'Fewer is better']]) stats.append(el('div', '', el('dt', '', name), el('dd', '', value, el('small', '', more))));
        return [sheet(title('How you play'), stats, text('Next to practise: hands with only one high spade.'), button('Practise this', () => { SCREENS.bid.enter(); screen = 'bid'; go(); })), line('These numbers are examples.')];
      },
    },
    looks: {
      tab: 'Tables', name: 'Tables and cards', words: 'Three tables, all free. Choose one and the whole game changes.',
      asks: ['Use the blue table', 'Make the cards bigger'],
      draw() {
        const list = el('div', 'looks');
        for (const [id, name] of [['green', 'Green felt'], ['night', 'Night blue'], ['rose', 'Rosewood']]) {
          const swatch = el('span', 'swatch', el('i'));
          const choice = button('', () => { look = id; render(); }, '');
          choice.append(swatch, name);
          choice.setAttribute('aria-pressed', String(look === id));
          swatch.classList.add('game');
          swatch.dataset.look = id;
          list.append(choice);
        }
        return [sheet(title('Choose your table'), list, button('Play on this table', newMatch)), line('Or tell the chat: “use the blue table”.')];
      },
    },
  };

  // ---- The pretended chat -----------------------------------------------------------
  const ANSWERS = {
    'Let’s play': () => { newMatch(); return 'Good luck, partner. I will bid after Ada.'; },
    'How do you play spades?': () => 'Four players, two teams. Say how many tricks you will take, then take that many. Follow the suit if you can. Spades beat everything.',
    'I want an easy game': () => 'Sure. Ada and Max will play more simply, and I will explain as we go.',
    'How much should I bid?': () => {
      if (!myTurn() || round.phase !== 'bid') return 'It is not your turn to bid now.';
      idea = engine.chooseBid(round);
      render();
      return idea ? `I would bid ${idea}. That is about how many tricks your high cards and spades can take.` : 'I would bid nil. Your cards are low, so you can try to take no tricks.';
    },
    'What is nil?': () => 'A bid of zero. If you take no tricks you get 100 points. If you take even one, you lose 100.',
    'Which card should I play?': () => {
      if (!myTurn() || round.phase !== 'play') return 'Wait for your turn, and ask me again.';
      idea = engine.chooseCard(round);
      render();
      return `Try the ${nameOf(idea)}. I only look at your own cards for this, not at mine.`;
    },
    'Play this card for me': () => {
      if (!myTurn() || round.phase !== 'play') return 'It is not your turn yet.';
      const card = engine.chooseCard(round);
      move(engine.play(round, card));
      return `Done. You played the ${nameOf(card)}.`;
    },
    'Are spades broken?': () => (round.broken ? 'Yes, someone has played a spade, so you may lead with one.' : 'Not yet. You cannot lead with a spade until someone plays one.'),
    'Why did we get this score?': () => {
      const [us] = result;
      return us.made ? `We bid ${us.bid} and took ${us.taken}. A bid that we make gives 10 points for each trick${us.bags ? `, and each extra trick gives 1 point and 1 bag` : ''}.` : `We bid ${us.bid} and took ${us.taken}. A bid that we miss costs 10 points for each trick.`;
    },
    'What are bags?': () => 'Tricks above your bid. Each gives one point, but every tenth bag costs 100 points.',
    'Use the blue table': () => { look = 'night'; render(); return 'Done.'; },
  };

  function ask(question) {
    const answer = ANSWERS[question]?.() ?? 'This part is only a picture for now. In the real game I would do it here.';
    talk = [question, answer];
    renderSide();
  }

  function renderSide() {
    const { name, words, asks } = SCREENS[screen];
    const chat = el('div', 'chat', ...talk.map((message, i) => el('p', `message${i ? '' : ' mine'}`, message)));
    chat.setAttribute('aria-live', 'polite');
    side.replaceChildren(el('div', '', el('h2', '', name), el('p', '', words)), el('div', '', el('h2', '', 'Ask the chat'), el('div', 'asks', ...asks.map((question) => button(question, () => ask(question), '')))), chat);
  }

  function render() {
    game.dataset.look = look;
    game.replaceChildren(...SCREENS[screen].draw());
    for (const tab of tabs.children) tab.setAttribute('aria-current', String(tab.dataset.screen === screen));
    if (side.dataset.screen !== screen) {
      side.dataset.screen = screen;
      renderSide();
      const tab = tabs.querySelector('[aria-current="true"]');
      tabs.scrollLeft = tab.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - tab.clientWidth) / 2;
    }
  }

  function open(id) {
    clearTimeout(timer);
    screen = id;
    talk = [];
    SCREENS[id].enter?.();
    side.dataset.screen = '';
    go();
  }

  for (const [id, { tab }] of Object.entries(SCREENS)) {
    const element = button(tab, () => { window.history.replaceState(null, '', `#${id}`); open(id); }, '');
    element.dataset.screen = id;
    tabs.append(element);
  }
  open(SCREENS[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'start');
})();
