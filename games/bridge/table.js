// One bridge table: the deal, the running score, and what each player may know.
// The server keeps the tables. The page uses one of its own only when there is no chat around it.
globalThis.BridgeTable = (() => {
  const engine = globalThis.BridgeEngine;
  const { USER, SEATS } = engine;
  const PAUSE = 900; // between moves of the computer, so people can follow
  const LOOK = 1500; // more after a trick

  const create = () => ({ deal: engine.deal(1), totals: [0, 0], bubbles: {}, actedAt: Date.now() });

  /** The table as text, so an open page can bring it back after the server restarts. */
  const save = ({ deal, totals }) => JSON.stringify({ number: deal.number, hands: deal.hands, actions: deal.actions, totals });

  function restore(text) {
    try {
      const { number, hands, actions, totals } = JSON.parse(text);
      const cards = hands.flat().sort((a, b) => a - b);
      const valid =
        Number.isInteger(number) && number > 0 && hands.length === 4 && hands.every((hand) => hand.length === 13) &&
        cards.every((card, i) => card === i) && Array.isArray(actions) && actions.length < 400 && totals.length === 2 && totals.every(Number.isInteger);
      if (!valid || !engine.replay({ number, hands, actions })) return null;
      return { deal: { number, hands, actions }, totals, bubbles: {}, actedAt: Date.now() };
    } catch {
      return null;
    }
  }

  const look = (table) => engine.replay(table.deal);

  /** Does a legal action for whoever's turn it is. */
  function act(table, action, bubble = '') {
    const seat = engine.actor(look(table));
    table.deal.actions.push(action);
    table.actedAt = Date.now();
    if (seat !== USER) table.bubbles[seat] = bubble;
    const v = look(table);
    if (v.phase === 'over' && v.contract) {
      const side = engine.side(v.contract.declarer);
      const { points } = v.result;
      table.totals[points >= 0 ? side : 1 - side] += Math.abs(points);
    }
  }

  function nextDeal(table) {
    table.deal = engine.deal(table.deal.number + 1);
    table.bubbles = {};
    table.actedAt = Date.now();
  }

  /** Plays for the computer if it is its turn and the last move has been seen. */
  function tick(table, isComputer) {
    const v = look(table);
    const seat = engine.actor(v);
    if (seat === null || seat === USER || !isComputer(seat)) return false;
    const pause = v.phase === 'play' && !v.trick.length && v.done.length ? PAUSE + LOOK : PAUSE;
    if (Date.now() - table.actedAt < pause) return false;
    act(table, engine.choose(v, seat));
    return true;
  }

  /** What the user's page needs. It holds no hidden cards, apart from the sealed copy in "saved". */
  function forUser(table) {
    const v = look(table);
    const mine = engine.actor(v) === USER;
    return {
      deal: v.number, dealer: v.dealer, vulnerable: v.vulnerable, phase: v.phase, turn: v.turn, mine,
      calls: v.calls, contract: v.contract, dummy: v.dummy, trick: v.trick, last: v.done.at(-1) ?? null,
      tricks: v.tricks, result: v.result, totals: table.totals, bubbles: table.bubbles,
      hands: Object.fromEntries(engine.visible(v, USER).map((seat) => [seat, v.hands[seat]])),
      legal: mine ? engine.legal(v) : [],
      step: table.deal.number * 1000 + table.deal.actions.length,
      saved: save(table),
    };
  }

  // ---- What the other players read ----------------------------------------
  const SIGNS = ['C', 'D', 'H', 'S'];
  const callName = (call) => ({ P: 'Pass', X: 'Double', XX: 'Redouble' })[call] ?? call.replace(/N$/, 'NT');
  const handText = (hand) =>
    [3, 2, 1, 0].map((s) => `${SIGNS[s]}: ${hand.filter((card) => engine.suit(card) === s).map((card) => engine.RANKS[engine.rank(card)]).join(' ') || '-'}`).join('  ');
  const contractName = ({ level, strain, doubled, declarer }) => `${level}${['C', 'D', 'H', 'S', 'NT'][strain]}${['', ' doubled', ' redoubled'][doubled]} by ${SEATS[declarer]}`;

  function resultText(v) {
    if (!v.contract) return 'Everyone passed.';
    const { made, points } = v.result;
    const winner = (points >= 0) === (engine.side(v.contract.declarer) === 0) ? 'North and South' : 'East and West';
    return `${contractName(v.contract)} ${made < 0 ? `went down ${-made}` : made ? `made with ${made} over` : 'made exactly'}. ${Math.abs(points)} points to ${winner}.`;
  }

  /** Only what this seat may know. */
  function forSeat(table, seat) {
    const v = look(table);
    const lines = [
      `You are ${SEATS[seat]}. Your partner is ${SEATS[engine.partner(seat)]}. South is the user.`,
      `Deal ${v.number}. Dealer: ${SEATS[v.dealer]}. Vulnerable: ${v.vulnerable ? v.vulnerable.replace('NSEW', 'both sides') : 'nobody'}.`,
      `Auction: ${v.calls.map((call) => `${SEATS[call.seat]} ${callName(call.call)}`).join(', ') || 'you start'}`,
    ];
    if (v.contract) {
      lines.push(`Contract: ${contractName(v.contract)}. Tricks so far: North and South ${v.tricks[0]}, East and West ${v.tricks[1]}.`);
      if (v.done.length) lines.push(`Played: ${v.done.map(({ cards, winner }) => `${cards.map((play) => `${SEATS[play.seat][0]} ${engine.cardName(play.card)}`).join(' ')} (${SEATS[winner]} won)`).join('; ')}`);
    }
    lines.push(`Your cards: ${handText(v.hands[seat])}`);
    for (const other of engine.visible(v, seat).slice(1)) lines.push(`Dummy, ${SEATS[other]}: ${handText(v.hands[other])}`);
    if (v.contract) lines.push(`This trick: ${v.trick.map((play) => `${SEATS[play.seat]} ${engine.cardName(play.card)}`).join(', ') || 'nothing yet, you lead'}`);
    if (engine.actor(v) === seat) {
      if (v.phase === 'play' && v.turn !== seat) lines.push(`Choose a card from the dummy, ${SEATS[v.turn]}.`);
      const legal = engine.legal(v);
      lines.push(v.phase === 'auction' ? `Your legal calls: ${legal.map(callName).join(', ')}` : `Legal cards: ${legal.join(', ')}`);
    }
    return lines.join('\n');
  }

  return { create, save, restore, look, act, nextDeal, tick, forUser, forSeat, resultText, callName, contractName };
})();
