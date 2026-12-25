// Spades for four, in two teams: the deal, the bids, the tricks, the score, and computer players.
// Seats go clockwise: 0 the user, 1 left, 2 the partner, 3 right. Cards are 0 to 51: suit * 13 + rank,
// with suits clubs, diamonds, hearts, spades and ranks 2 to ace. Nothing here changes a state that is passed in.
globalThis.SpadesEngine = (() => {
  const SPADES = 3;
  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const suit = (card) => Math.floor(card / 13);
  const rank = (card) => card % 13;
  const team = (seat) => seat % 2; // 0 the user and the partner, 1 the others
  const next = (seat) => (seat + 1) % 4;
  const partner = (seat) => (seat + 2) % 4;
  const sum = (list) => list.reduce((total, value) => total + value, 0);

  /** Random numbers that are the same for the same seed, so that everyone can get the same hand of the day. */
  function randomFrom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** A new round. The player after the dealer bids first and leads first. */
  function deal(dealer = 3, random = Math.random) {
    const cards = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    const hands = [0, 1, 2, 3].map((seat) => cards.slice(seat * 13, seat * 13 + 13).sort((a, b) => b - a));
    return { dealer, phase: 'bid', turn: next(dealer), hands, bids: [null, null, null, null], trick: [], last: null, taken: [0, 0, 0, 0], broken: false };
  }

  /** The cards that the player whose turn it is may play. */
  function legal(round) {
    if (round.phase !== 'play') return [];
    const hand = round.hands[round.turn];
    if (round.trick.length) {
      const follow = hand.filter((card) => suit(card) === suit(round.trick[0].card));
      return follow.length ? follow : hand;
    }
    const others = hand.filter((card) => suit(card) !== SPADES);
    return round.broken || !others.length ? hand : others;
  }

  const beats = (card, best) => (suit(card) === suit(best) ? card > best : suit(card) === SPADES);
  const winning = (trick) => trick.reduce((best, play) => (beats(play.card, best.card) ? play : best));

  /** Bids 0 (nil) to 13. */
  function bid(round, value) {
    if (round.phase !== 'bid' || !Number.isInteger(value) || value < 0 || value > 13) return null;
    const bids = round.bids.map((other, seat) => (seat === round.turn ? value : other));
    return { ...round, bids, turn: next(round.turn), phase: bids.includes(null) ? 'bid' : 'play' };
  }

  function play(round, card) {
    if (!legal(round).includes(card)) return null;
    const hands = round.hands.map((hand, seat) => (seat === round.turn ? hand.filter((other) => other !== card) : hand));
    const trick = [...round.trick, { seat: round.turn, card }];
    const after = { ...round, hands, trick, broken: round.broken || suit(card) === SPADES, turn: next(round.turn) };
    if (trick.length < 4) return after;
    const winner = winning(trick).seat;
    const taken = round.taken.map((count, seat) => count + (seat === winner ? 1 : 0));
    return { ...after, trick: [], last: { trick, winner }, taken, turn: winner, phase: sum(taken) === 13 ? 'over' : 'play' };
  }

  // ---- Score --------------------------------------------------------------
  /** What a finished round is worth for each team, before the penalty for bags. */
  function score(round) {
    return [0, 1].map((side) => {
      const seats = [side, side + 2];
      const contract = sum(seats.map((seat) => round.bids[seat]));
      const nils = seats.filter((seat) => round.bids[seat] === 0);
      // Tricks of a failed nil do not help the partner. They are bags.
      const own = sum(seats.filter((seat) => !nils.includes(seat)).map((seat) => round.taken[seat]));
      const lost = sum(nils.map((seat) => round.taken[seat]));
      const made = own >= contract;
      const nil = sum(nils.map((seat) => (round.taken[seat] ? -100 : 100)));
      const bags = (made ? own - contract : 0) + lost;
      return { bid: contract, taken: own + lost, made, nil, bags, points: (made ? contract : -contract) * 10 + nil + bags };
    });
  }

  /** Adds a round to the match. Every tenth bag costs 100 points. */
  function addRound(totals, round) {
    return score(round).map((result, side) => {
      const bags = totals[side].bags + result.bags;
      const penalty = Math.floor(bags / 10) * 100;
      return { points: totals[side].points + result.points - penalty, bags: bags % 10, penalty };
    });
  }

  /** The team that won the match, or null. A match also ends when a team falls as low as the target is high. */
  function winner(totals, target) {
    const [us, them] = totals.map(({ points }) => points);
    if (us === them || !totals.some(({ points }) => points >= target || points <= -target)) return null;
    return us > them ? 0 : 1;
  }

  // ---- Computer players ---------------------------------------------------
  /** About how many tricks a hand takes. */
  function strength(hand) {
    const suits = [0, 1, 2, 3].map((kind) => hand.filter((card) => suit(card) === kind));
    let tricks = 0;
    suits.forEach((cards, kind) => {
      const has = (value) => cards.some((card) => rank(card) === value);
      if (kind === SPADES) {
        tricks += (has(12) ? 1 : 0) + (has(11) && cards.length > 1 ? 1 : 0) + (has(10) && cards.length > 2 ? 0.8 : 0);
        tricks += Math.max(0, cards.length - 3) * 0.8;
      } else {
        tricks += (has(12) ? 0.95 : 0) + (has(11) && cards.length > 1 ? 0.65 : 0) + (has(10) && cards.length > 2 ? 0.2 : 0);
        if (cards.length < 2 && suits[SPADES].length > 1) tricks += cards.length ? 0.4 : 0.8;
      }
    });
    return tricks;
  }

  /** A sensible bid, from this player's own cards and the bids that everyone has heard. */
  function chooseBid(round) {
    const hand = round.hands[round.turn];
    const spades = hand.filter((card) => suit(card) === SPADES).map(rank);
    const tricks = strength(hand);
    if (tricks < 0.9 && spades.length < 4 && spades.every((value) => value < 9) && round.bids[partner(round.turn)] !== 0) return 0;
    return Math.max(1, Math.min(13, Math.floor(tricks + 1)));
  }

  /** A sensible card, from this player's own cards and what everyone has seen. */
  function chooseCard(round) {
    const seat = round.turn;
    const cards = [...legal(round)].sort((a, b) => rank(a) - rank(b) || a - b);
    const mate = partner(seat);
    const [low, high] = [cards[0], cards[cards.length - 1]];
    const nil = round.bids[seat] === 0 && round.taken[seat] === 0;
    const helps = round.bids[mate] === 0 && round.taken[mate] === 0;
    const side = [seat, mate].filter((player) => round.bids[player] !== 0);
    const needs = sum(side.map((player) => round.bids[player])) > sum(side.map((player) => round.taken[player]));
    // Keep spades for when they matter.
    const discard = (list) => list.filter((card) => suit(card) !== SPADES)[0] ?? list[0];

    if (!round.trick.length) {
      if (nil) return discard(cards);
      if (!needs && !helps) return low;
      const aces = cards.filter((card) => rank(card) === 12 && suit(card) !== SPADES);
      return aces[0] ?? (helps ? high : discard(cards));
    }
    const best = winning(round.trick);
    const winners = cards.filter((card) => beats(card, best.card)).sort((a, b) => a - b);
    const losers = cards.filter((card) => !beats(card, best.card));
    if (nil) return losers.length ? losers.sort((a, b) => rank(b) - rank(a))[0] : winners[0];
    if (helps && best.seat === mate && winners.length) return winners[0];
    const lastToPlay = round.trick.length === 3;
    const safe = best.seat === mate && (lastToPlay || rank(best.card) >= 10 || suit(best.card) === SPADES);
    if (needs && winners.length && !safe) return lastToPlay || suit(winners[0]) === SPADES && suit(round.trick[0].card) !== SPADES ? winners[0] : winners[winners.length - 1];
    if (!needs && losers.length) return losers[losers.length - 1];
    return losers.length ? discard(losers) : winners[0];
  }

  return { SPADES, RANKS, suit, rank, team, next, partner, randomFrom, deal, legal, bid, play, winning, score, addRound, winner, chooseBid, chooseCard, strength };
})();
