// Klondike rules with no screen code. Every action returns a new state, or null if it is not allowed.
//
// A card is a number from 0 to 51: suit = floor(card / 13), rank = card % 13 (0 is the ace).
// Suits run spades, hearts, clubs, diamonds, so odd suits are red.
// Places: { pile: 'waste' }, { pile: 'foundation', i } or { pile: 'tableau', i, k },
// where k is the position among a column's face-up cards.
globalThis.SolitaireEngine = (() => {
  const suit = (card) => Math.floor(card / 13);
  const rank = (card) => card % 13;
  const isRed = (card) => suit(card) % 2 === 1;
  const copy = (state) => JSON.parse(JSON.stringify(state));

  function deal(random = Math.random) {
    const deck = Array.from({ length: 52 }, (_, card) => card);
    for (let i = 51; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const tableau = Array.from({ length: 7 }, (_, i) => ({ down: deck.splice(0, i), up: deck.splice(0, 1) }));
    return { stock: deck, waste: [], foundations: [[], [], [], []], tableau, moves: 0 };
  }

  /** Turns over the next card, or turns the waste back into the deck when the deck is empty. */
  function draw(state) {
    if (!state.stock.length && !state.waste.length) return null;
    const next = copy(state);
    if (next.stock.length) next.waste.push(next.stock.pop());
    else next.stock = next.waste.splice(0).reverse();
    next.moves++;
    return next;
  }

  /** The cards that move together when picked up from a place. */
  function cardsAt(state, from) {
    if (from.pile === 'waste') return state.waste.slice(-1);
    if (from.pile === 'foundation') return state.foundations[from.i].slice(-1);
    return state.tableau[from.i].up.slice(from.k);
  }

  function canMove(state, from, to) {
    const cards = cardsAt(state, from);
    if (!cards.length || (from.pile === to.pile && from.i === to.i)) return false;
    const [lead] = cards;
    if (to.pile === 'foundation') {
      return cards.length === 1 && suit(lead) === to.i && rank(lead) === state.foundations[to.i].length;
    }
    const { down, up } = state.tableau[to.i];
    if (!up.length) return !down.length && rank(lead) === 12;
    const target = up.at(-1);
    return rank(lead) === rank(target) - 1 && isRed(lead) !== isRed(target);
  }

  function move(state, from, to) {
    if (!canMove(state, from, to)) return null;
    const next = copy(state);
    const count = cardsAt(state, from).length;
    const source =
      from.pile === 'waste' ? next.waste : from.pile === 'foundation' ? next.foundations[from.i] : next.tableau[from.i].up;
    const cards = source.splice(-count);
    (to.pile === 'foundation' ? next.foundations[to.i] : next.tableau[to.i].up).push(...cards);
    if (from.pile === 'tableau') {
      const column = next.tableau[from.i];
      if (!column.up.length && column.down.length) column.up.push(column.down.pop());
    }
    next.moves++;
    return next;
  }

  /** Where a tapped card should go: its suit pile first, then a column with cards, then an empty column. */
  function bestTarget(state, from) {
    const [lead] = cardsAt(state, from);
    if (lead === undefined) return null;
    const home = { pile: 'foundation', i: suit(lead) };
    if (canMove(state, from, home)) return home;
    const columns = state.tableau
      .map((column, i) => ({ to: { pile: 'tableau', i }, empty: !column.up.length }))
      .filter(({ to }) => canMove(state, from, to))
      .sort((a, b) => a.empty - b.empty);
    // Moving a king from one empty column to another achieves nothing.
    const pointless = from.pile === 'tableau' && from.k === 0 && !state.tableau[from.i].down.length;
    return columns.find(({ empty }) => !(empty && pointless))?.to ?? null;
  }

  const isWon = (state) => state.foundations.every((pile) => pile.length === 13);

  /** Once every card in the columns is face up, the game is certain to be won. */
  const canFinish = (state) => !isWon(state) && state.tableau.every((column) => !column.down.length);

  /** One automatic step towards the win. */
  function finishStep(state) {
    const places = state.tableau.map((column, i) => ({ pile: 'tableau', i, k: column.up.length - 1 })).filter(({ k }) => k >= 0);
    for (const from of [...places, { pile: 'waste' }]) {
      const [card] = cardsAt(state, from);
      const next = card !== undefined && move(state, from, { pile: 'foundation', i: suit(card) });
      if (next) return next;
    }
    return draw(state);
  }

  /** Guards against saved data that is damaged or from another version. */
  function isValid(state) {
    try {
      const cards = [
        ...state.stock,
        ...state.waste,
        ...state.foundations.flat(),
        ...state.tableau.flatMap(({ down, up }) => [...down, ...up]),
      ];
      return (
        state.foundations.length === 4 &&
        state.tableau.length === 7 &&
        Number.isInteger(state.moves) &&
        cards.length === 52 &&
        cards.every((card) => Number.isInteger(card) && card >= 0 && card < 52) &&
        new Set(cards).size === 52
      );
    } catch {
      return false;
    }
  }

  return { suit, rank, isRed, deal, draw, cardsAt, canMove, move, bestTarget, isWon, canFinish, finishStep, isValid };
})();
