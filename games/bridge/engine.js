// Contract bridge: the auction, the play, the score, and a computer player for empty seats.
// Used by the server and by the page. Seats are 0 North, 1 East, 2 South (the user) and 3 West.
// Cards are 0 to 51: suit * 13 + rank, with suits clubs, diamonds, hearts, spades and ranks 2 to ace.
globalThis.BridgeEngine = (() => {
  const SEATS = ['North', 'East', 'South', 'West'];
  const USER = 2;
  const SUITS = 'CDHS';
  const STRAINS = 'CDHSN';
  const RANKS = '23456789TJQKA';
  const VULNERABLE = ['', 'NS', 'EW', 'NSEW', 'NS', 'EW', 'NSEW', '', 'EW', 'NSEW', '', 'NS', 'NSEW', '', 'NS', 'EW'];

  const suit = (card) => Math.floor(card / 13);
  const rank = (card) => card % 13;
  const side = (seat) => seat % 2; // 0 North and South, 1 East and West
  const next = (seat) => (seat + 1) % 4;
  const partner = (seat) => (seat + 2) % 4;
  const cardName = (card) => SUITS[suit(card)] + RANKS[rank(card)];
  const sortHand = (hand) => [...hand].sort((a, b) => b - a);
  const isBid = (call) => /^[1-7][CDHSN]$/.test(call);
  const bidValue = (call) => (Number(call[0]) - 1) * 5 + STRAINS.indexOf(call[1]);
  const bidName = (value) => `${Math.floor(value / 5) + 1}${STRAINS[value % 5]}`;

  // ---- Deals and replay ---------------------------------------------------
  function deal(number, random = Math.random) {
    const cards = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return { number, hands: [0, 1, 2, 3].map((seat) => sortHand(cards.slice(seat * 13, seat * 13 + 13))), actions: [] };
  }

  function trickWinner(cards, trump) {
    let best = cards[0];
    for (const play of cards.slice(1)) {
      const beats = suit(play.card) === suit(best.card) ? play.card > best.card : suit(play.card) === trump;
      if (beats) best = play;
    }
    return best.seat;
  }

  /** Everything that follows from a deal and its actions. Returns null if an action is not legal. */
  function replay({ number, hands, actions }) {
    const dealer = (number - 1) % 4;
    const v = {
      number, dealer, vulnerable: VULNERABLE[(number - 1) % 16], phase: 'auction', turn: dealer, hands: hands.map((hand) => [...hand]),
      calls: [], contract: null, trick: [], done: [], tricks: [0, 0], dummy: null, result: null,
    };
    for (const action of actions) {
      if (!step(v, action)) return null;
    }
    return v;
  }

  function step(v, action) {
    if (v.phase === 'auction') {
      if (!legalCalls(v).includes(action)) return false;
      v.calls.push({ seat: v.turn, call: action });
      v.turn = next(v.turn);
      const { calls } = v;
      if (calls.length >= 4 && calls.slice(-3).every(({ call }) => call === 'P')) finishAuction(v);
      return true;
    }
    if (v.phase !== 'play') return false;
    const card = parseCard(action);
    if (card === null || !legalCards(v).includes(card)) return false;
    v.hands[v.turn] = v.hands[v.turn].filter((other) => other !== card);
    v.trick.push({ seat: v.turn, card });
    v.turn = next(v.turn);
    if (v.trick.length === 4) {
      const winner = trickWinner(v.trick, v.contract.trump);
      v.done.push({ cards: v.trick, winner });
      v.tricks[side(winner)]++;
      v.trick = [];
      v.turn = winner;
      if (v.done.length === 13) {
        v.phase = 'over';
        v.result = score(v.contract, v.tricks[side(v.contract.declarer)], v.vulnerable);
      }
    }
    return true;
  }

  function finishAuction(v) {
    const bids = v.calls.filter(({ call }) => isBid(call));
    if (!bids.length) {
      v.phase = 'over';
      v.result = { points: 0, made: null };
      return;
    }
    const last = bids.at(-1);
    const strain = STRAINS.indexOf(last.call[1]);
    const declarer = bids.find(({ seat, call }) => side(seat) === side(last.seat) && call[1] === last.call[1]).seat;
    const after = v.calls.slice(v.calls.indexOf(last)).map(({ call }) => call);
    v.contract = { level: Number(last.call[0]), strain, trump: strain === 4 ? -1 : strain, declarer, doubled: after.includes('XX') ? 2 : after.includes('X') ? 1 : 0 };
    v.dummy = partner(declarer);
    v.phase = 'play';
    v.turn = next(declarer);
  }

  function legalCalls(v) {
    const last = v.calls.filter(({ call }) => call !== 'P').at(-1);
    const bid = v.calls.filter(({ call }) => isBid(call)).at(-1);
    const calls = ['P'];
    if (last && side(last.seat) !== side(v.turn)) {
      if (isBid(last.call)) calls.push('X');
      if (last.call === 'X') calls.push('XX');
    }
    for (let value = bid ? bidValue(bid.call) + 1 : 0; value < 35; value++) calls.push(bidName(value));
    return calls;
  }

  function legalCards(v) {
    const hand = v.hands[v.turn];
    if (!v.trick.length) return hand;
    const same = hand.filter((card) => suit(card) === suit(v.trick[0].card));
    return same.length ? same : hand;
  }

  /** Who decides for the seat whose turn it is. A declarer plays the dummy's cards too.
      When North or South declares, the user plays both hands, so the user never just watches. */
  function actor(v) {
    if (v.phase === 'auction') return v.turn;
    if (v.phase !== 'play') return null;
    const { declarer } = v.contract;
    if (side(v.turn) !== side(declarer)) return v.turn;
    return side(declarer) === side(USER) ? USER : declarer;
  }

  const legal = (v) => (v.phase === 'auction' ? legalCalls(v) : v.phase === 'play' ? legalCards(v).map(cardName) : []);

  /** The seats whose cards a player may see. */
  function visible(v, seat) {
    const seats = [seat];
    const shown = v.phase !== 'auction' && v.contract && (v.done.length || v.trick.length);
    if (shown) seats.push(v.dummy);
    if (shown && seat === USER && side(v.contract.declarer) === side(USER)) seats.push(v.contract.declarer);
    return [...new Set(seats)];
  }

  // ---- Reading what a player writes ---------------------------------------
  const tidy = (text) => String(text).toUpperCase().replace(/♣/g, 'C').replace(/♦/g, 'D').replace(/♥/g, 'H').replace(/♠/g, 'S').replace(/10/g, 'T').replace(/[^A-Z0-9]/g, '');

  function parseCard(text) {
    const value = tidy(text);
    const [a, b] = /^[CDHS][2-9TJQKA]$/.test(value) ? value : /^[2-9TJQKA][CDHS]$/.test(value) ? [value[1], value[0]] : [];
    return a ? SUITS.indexOf(a) * 13 + RANKS.indexOf(b) : null;
  }

  function parseCall(text) {
    const value = tidy(text);
    if (/^(P|PASS)$/.test(value)) return 'P';
    if (/^(X|DBL|DOUBLE)$/.test(value)) return 'X';
    if (/^(XX|RDBL|REDOUBLE)$/.test(value)) return 'XX';
    return /^[1-7](C|D|H|S|N|NT)$/.test(value) ? value.slice(0, 2) : null;
  }

  /** Turns text into a legal action, or null. */
  function parse(v, text) {
    if (v.phase === 'auction') {
      const call = parseCall(text);
      return legalCalls(v).includes(call) ? call : null;
    }
    const card = v.phase === 'play' ? parseCard(text) : null;
    return card !== null && legalCards(v).includes(card) ? cardName(card) : null;
  }

  // ---- Score --------------------------------------------------------------
  /** Duplicate scoring. Points are for the declaring side, and negative when the contract fails. */
  function score({ level, strain, doubled, declarer }, tricks, vulnerable) {
    const vul = vulnerable.includes(side(declarer) ? 'EW' : 'NS');
    const made = tricks - 6 - level;
    if (made < 0) {
      const down = -made;
      if (!doubled) return { made, points: -down * (vul ? 100 : 50) };
      let points = 0;
      for (let i = 1; i <= down; i++) points += vul ? (i === 1 ? 200 : 300) : i === 1 ? 100 : i <= 3 ? 200 : 300;
      return { made, points: -points * doubled };
    }
    const each = strain < 2 ? 20 : 30;
    const base = (level * each + (strain === 4 ? 10 : 0)) * 2 ** doubled;
    let points = base + (base >= 100 ? (vul ? 500 : 300) : 50);
    if (level === 6) points += vul ? 750 : 500;
    if (level === 7) points += vul ? 1500 : 1000;
    points += 50 * doubled;
    points += made * (doubled ? 100 * doubled * (vul ? 2 : 1) : each);
    return { made, points };
  }

  // ---- The computer's bidding ---------------------------------------------
  function measure(hand) {
    const lengths = [0, 0, 0, 0];
    const high = [0, 0, 0, 0];
    for (const card of hand) {
      lengths[suit(card)]++;
      high[suit(card)] += Math.max(0, rank(card) - 8);
    }
    const hcp = high.reduce((a, b) => a + b);
    const points = hcp + lengths.reduce((sum, n) => sum + Math.max(0, n - 4), 0);
    const balanced = Math.min(...lengths) >= 2 && lengths.filter((n) => n === 2).length <= 1;
    return { lengths, high, hcp, points, balanced };
  }

  /** What a partner's first real call promises: least points, and least cards in a suit. */
  function promise(calls, index) {
    const { seat, call } = calls[index];
    const earlier = calls.slice(0, index).filter((other) => other.call !== 'P');
    const [level, strain] = [Number(call[0]), STRAINS.indexOf(call[1])];
    if (call === 'X') return { points: 12, strain: -1, cards: 0 };
    if (!earlier.length) {
      if (call === '1N') return { points: 15, strain: 4, cards: 0 };
      if (call === '2N') return { points: 20, strain: 4, cards: 0 };
      if (call === '2C') return { points: 22, strain: -1, cards: 0 };
      if (level === 1) return { points: 12, strain, cards: strain >= 2 ? 5 : 3 };
      return { points: 6, strain, cards: level + 4 };
    }
    if (!earlier.some((other) => other.seat === partner(seat))) return strain === 4 ? { points: 15, strain, cards: 0 } : { points: level === 1 ? 8 : 11, strain, cards: 5 };
    const raised = earlier.some((other) => other.seat === partner(seat) && isBid(other.call) && other.call[1] === call[1]);
    if (strain === 4) return { points: [6, 11, 13][level - 1] ?? 13, strain, cards: 0 };
    if (raised) return { points: level >= 4 ? 12 : level === 3 ? 10 : 6, strain, cards: 3 };
    return { points: level === 1 ? 6 : 10, strain, cards: level === 1 ? 4 : 5 };
  }

  function chooseCall(v, seat) {
    const { lengths, high, hcp, points, balanced } = measure(v.hands[seat]);
    const allowed = legalCalls(v);
    const { calls } = v;
    const real = calls.map((call, index) => ({ ...call, index })).filter(({ call }) => call !== 'P');
    const mine = real.filter((call) => call.seat === seat);
    const theirs = real.filter((call) => side(call.seat) !== side(seat));
    const partners = real.filter((call) => call.seat === partner(seat));
    const ok = (call) => (allowed.includes(call) ? call : null);
    const cheapest = (strain) => allowed.find((call) => isBid(call) && call[1] === STRAINS[strain]);
    const levelOf = (call) => (call ? Number(call[0]) : 9);
    const longest = [3, 2, 1, 0].reduce((best, s) => (lengths[s] > lengths[best] ? s : best));

    if (!mine.length && !partners.length) {
      if (theirs.length) return overcall() ?? 'P';
      return open() ?? 'P';
    }
    if (!partners.length) return 'P';

    // Something is known about partner's hand: count together and choose where to play.
    const promises = partners.map(({ index }) => promise(calls, index));
    const known = promises[0];
    const least = Math.max(...promises.map((p) => p.points));
    const fits = [3, 2, 1, 0].filter((s) => {
      const shown = Math.max(0, ...promises.filter((p) => p.strain === s).map((p) => p.cards));
      const repeated = promises.filter((p) => p.strain === s).length > 1 ? 1 : 0;
      return shown && lengths[s] + shown + repeated >= 8;
    });
    const major = fits.find((s) => s >= 2);
    const short = major === undefined ? 0 : lengths.reduce((sum, n, s) => sum + (s === major ? 0 : Math.max(0, 3 - n)), 0);
    const total = points + least + (mine.length ? 0 : short);
    const last = real.filter(({ call }) => isBid(call)).at(-1);
    const ours = last && side(last.seat) === side(seat);
    const lastValue = last ? bidValue(last.call) : -1;
    const isGame = (value) => value % 5 === 4 ? value >= 14 : value % 5 >= 2 ? value >= 17 : value >= 20;

    if (known.strain === -1 && partners.at(-1).call === 'X' && !mine.length) {
      const options = [3, 2, 1, 0].filter((s) => !theirs.some(({ call }) => call[1] === STRAINS[s]));
      const best = options.reduce((a, s) => (lengths[s] > lengths[a] ? s : a), options[0]);
      if (real.at(-1).seat !== partner(seat) && points < 6) return 'P';
      const low = cheapest(best);
      if (points >= 12 && best >= 2) return ok(`4${STRAINS[best]}`) ?? low ?? 'P';
      return (points >= 9 && low && ok(`${levelOf(low) + 1}${STRAINS[best]}`)) || low || 'P';
    }
    if (partners[0].call === '2C' && known.points === 22 && !mine.length) return ok(points >= 8 && lengths[longest] >= 5 ? cheapest(longest) : '2D') ?? 'P';
    if (mine[0]?.call === '2C' && promise(calls, mine[0].index).points === 22 && mine.length === 1) return balanced ? cheapest(4) ?? 'P' : cheapest(longest) ?? 'P';

    if (total >= 34) {
      const place = major ?? (fits.length ? fits[0] : 4);
      const slam = total >= 38 ? 7 : 6;
      return ok(`${slam}${STRAINS[place]}`) ?? 'P';
    }
    if (ours && isGame(lastValue)) return 'P';
    if (total >= (major === undefined ? 26 : 25)) {
      if (major !== undefined) return ok(`4${STRAINS[major]}`) ?? 'P';
      // Look for a fit in a major once, then settle for no trump.
      if (!mine.length && known.strain !== 4) {
        const fresh = [3, 2, 1, 0].filter((s) => lengths[s] >= 4 && s !== known.strain && levelOf(cheapest(s)) <= (s === longest ? 2 : 1));
        if (fresh.length) return cheapest(fresh.reduce((a, s) => (lengths[s] > lengths[a] ? s : a)));
      }
      if (!mine.length && known.strain === 4 && lengths[3] >= 6) return ok('4S') ?? 'P';
      if (!mine.length && known.strain === 4 && lengths[2] >= 6) return ok('4H') ?? 'P';
      return ok('3N') ?? (fits.length ? ok(`5${STRAINS[fits[0]]}`) : null) ?? 'P';
    }
    const show = mine.length || known.strain === 4 ? undefined : [2, 3].find((s) => lengths[s] >= 4 && s !== known.strain && levelOf(cheapest(s)) === 1);
    if (total >= (major === undefined ? 24 : 23) && show === undefined) {
      const invite = major !== undefined ? `3${STRAINS[major]}` : '2N';
      if (ok(invite) && !mine.some(({ call }) => call === invite)) return invite;
    }
    if (!mine.length) {
      if (known.points === 6 && known.cards >= 6) return 'P'; // partner's weak bid
      if (points < 6 || known.strain === 4) return 'P';
      if (major !== undefined && levelOf(cheapest(major)) <= 2) return cheapest(major);
      const one = [2, 3, 1].find((s) => lengths[s] >= 4 && s !== known.strain && levelOf(cheapest(s)) === 1);
      if (one !== undefined) return cheapest(one);
      if (ok('1N')) return '1N';
      const minor = fits.find((s) => levelOf(cheapest(s)) <= 2);
      return minor !== undefined ? cheapest(minor) : 'P';
    }
    if (mine.length === 1 && ours && last.seat === partner(seat) && promises.at(-1).strain !== 4) {
      // Opener's second bid: support, a second look at the long suit, or no trump.
      if (major !== undefined && lastValue % 5 !== major && levelOf(cheapest(major)) <= 2) return cheapest(major);
      if (major !== undefined) return 'P';
      const opened = STRAINS.indexOf(mine[0].call[1]);
      if (opened < 4 && lengths[opened] >= 6 && levelOf(cheapest(opened)) <= 2) return cheapest(opened);
      if (ok('1N')) return '1N';
      if (opened < 4 && lengths[opened] >= 5 && levelOf(cheapest(opened)) <= 2) return cheapest(opened);
      if (promises.at(-1).cards >= 5 && levelOf(cheapest(4)) <= 2) return cheapest(4);
    }
    return 'P';

    function open() {
      if (balanced && hcp >= 15 && hcp <= 17) return '1N';
      if (balanced && hcp >= 20 && hcp <= 21) return '2N';
      if (hcp >= 22) return '2C';
      if (points >= 12 && hcp >= 10) {
        if (lengths[3] >= 5 || lengths[2] >= 5) return lengths[3] >= lengths[2] ? '1S' : '1H';
        return lengths[1] > lengths[0] || (lengths[1] === lengths[0] && lengths[1] >= 4) ? '1D' : '1C';
      }
      const weak = [3, 2, 1, 0].find((s) => lengths[s] >= 6 && high[s] >= 3);
      if (weak !== undefined && hcp >= 5) {
        if (lengths[weak] >= 7) return `3${STRAINS[weak]}`;
        if (weak > 0) return `2${STRAINS[weak]}`;
      }
      return null;
    }

    function overcall() {
      const enemy = theirs.filter(({ call }) => isBid(call)).map(({ call }) => STRAINS.indexOf(call[1]));
      const free = [3, 2, 1, 0].filter((s) => !enemy.includes(s) && lengths[s] >= 5 && high[s] >= 3);
      const best = free.length ? free.reduce((a, s) => (lengths[s] > lengths[a] ? s : a)) : null;
      if (balanced && hcp >= 15 && hcp <= 18 && enemy.every((s) => s === 4 || high[s] >= 2) && ok('1N')) return '1N';
      if (best !== null) {
        const bid = cheapest(best);
        if ((levelOf(bid) === 1 && hcp >= 8) || (levelOf(bid) === 2 && hcp >= 11) || (levelOf(bid) === 3 && hcp >= 15)) return bid;
      }
      const short = enemy.length === 1 && enemy[0] < 4 && lengths[enemy[0]] <= 2;
      if (short && hcp >= 12 && [0, 1, 2, 3].every((s) => s === enemy[0] || lengths[s] >= 3) && levelOf(cheapest(3)) <= 3) return ok('X');
      return null;
    }
  }

  // ---- The computer's play ------------------------------------------------
  /** A quick sensible card, used to play out imagined deals. */
  function quickCard(hand, trick, seat, trump, attacking) {
    const low = (cards) => cards.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    const top = (cards) => cards.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    const bySuit = [0, 1, 2, 3].map((s) => hand.filter((card) => suit(card) === s));
    if (!trick.length) {
      if (attacking && trump >= 0 && bySuit[trump].length >= 2) return top(bySuit[trump]);
      const ace = hand.find((card) => rank(card) === 12 && suit(card) !== trump);
      if (ace !== undefined) return ace;
      const side = bySuit.filter((cards, s) => cards.length && s !== trump);
      const long = (side.length ? side : bySuit.filter((cards) => cards.length)).reduce((a, b) => (b.length > a.length ? b : a));
      const high = top(long);
      return long.includes(high - 1) && rank(high) >= 8 ? high : low(long);
    }
    const led = suit(trick[0].card);
    const winning = trick.find(({ seat: other }) => other === trickWinner(trick, trump));
    const friendly = winning.seat === partner(seat);
    const same = bySuit[led];
    if (same.length) {
      const ruffed = suit(winning.card) !== led;
      const better = ruffed ? [] : same.filter((card) => card > winning.card);
      if (!better.length || (friendly && (trick.length === 3 || rank(winning.card) >= 9))) return low(same);
      if (trick.length === 3) return low(better);
      if (trick.length === 1) return rank(top(better)) === 12 && rank(winning.card) >= 8 ? top(better) : low(same);
      return top(better);
    }
    if (trump >= 0 && bySuit[trump].length && !friendly) {
      const over = suit(winning.card) === trump ? bySuit[trump].filter((card) => card > winning.card) : bySuit[trump];
      if (over.length) return low(over);
    }
    const spare = bySuit.filter((cards, s) => cards.length && s !== trump);
    return spare.length ? low(spare.reduce((a, b) => (b.length > a.length ? b : a))) : low(hand);
  }

  /** Deals the unseen cards at random, respecting suits that players are known to be out of. */
  function imagine(v, seen, random) {
    const hands = v.hands.map((hand, seat) => (seen.includes(seat) ? [...hand] : []));
    const hidden = [0, 1, 2, 3].filter((seat) => !seen.includes(seat));
    const unseen = hidden.flatMap((seat) => v.hands[seat]); // which cards are out is known, not who has them
    const empty = [0, 1, 2, 3].map(() => new Set());
    for (const cards of [...v.done.map((trick) => trick.cards), v.trick]) {
      for (const { seat, card } of cards) if (suit(card) !== suit(cards[0].card)) empty[seat].add(suit(cards[0].card));
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      for (const seat of hidden) hands[seat] = [];
      const pool = [...unseen];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const choices = (card) => hidden.filter((seat) => !empty[seat].has(suit(card))).length;
      pool.sort((a, b) => choices(a) - choices(b));
      const placed = pool.every((card) => {
        const open = hidden.filter((seat) => hands[seat].length < v.hands[seat].length && (attempt > 9 || !empty[seat].has(suit(card))));
        if (!open.length) return false;
        hands[open[Math.floor(random() * open.length)]].push(card);
        return true;
      });
      if (placed) return hands;
    }
    return hands;
  }

  function playOut(v, hands, first) {
    const { trump, declarer } = v.contract;
    const all = hands.map((hand) => [...hand]);
    let trick = [...v.trick];
    let turn = v.turn;
    let card = first;
    const won = [0, 0];
    while (all[turn].length) {
      card ??= quickCard(all[turn], trick, turn, trump, side(turn) === side(declarer));
      all[turn].splice(all[turn].indexOf(card), 1);
      trick.push({ seat: turn, card });
      turn = next(turn);
      card = null;
      if (trick.length === 4) {
        turn = trickWinner(trick, trump);
        won[side(turn)]++;
        trick = [];
      }
    }
    return won;
  }

  /** Tries each card in many imagined deals and keeps the one that wins the most tricks. */
  function chooseCard(v, seat, random = Math.random, samples = 30) {
    const cards = legalCards(v);
    const options = cards.filter((card) => !cards.includes(card + 1) || suit(card + 1) !== suit(card)); // touching cards are equal
    if (options.length === 1) return cardName(options[0]);
    const wins = new Map(options.map((card) => [card, 0]));
    const seen = visible(v, seat);
    for (let i = 0; i < samples; i++) {
      const hands = imagine(v, seen, random);
      for (const card of options) wins.set(card, wins.get(card) + playOut(v, hands, card)[side(v.turn)]);
    }
    return cardName(options.reduce((a, b) => {
      const difference = wins.get(b) - wins.get(a);
      return difference > 0 || (difference === 0 && rank(b) < rank(a)) ? b : a;
    }));
  }

  /** What the computer would do for a player, from what that player can see. */
  const choose = (v, seat) => (v.phase === 'auction' ? chooseCall(v, seat) : chooseCard(v, seat));

  return { SEATS, USER, SUITS, STRAINS, RANKS, suit, rank, side, partner, next, cardName, sortHand, deal, replay, legal, actor, visible, parse, score, choose, measure };
})();
