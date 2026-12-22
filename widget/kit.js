// Small parts that several games use.
Arcade.kit = (() => {
  function el(tag, className = '', text = '') {
    const element = document.createElement(tag);
    if (tag === 'button') element.type = 'button';
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** The bar under a game: what to do now, a detail, and at most one button. */
  function strip(parent) {
    const root = el('div', 'strip');
    const words = el('p');
    words.setAttribute('aria-live', 'polite');
    const button = el('button', 'button primary');
    let onClick = null;
    button.addEventListener('click', () => onClick?.());
    root.append(words, button);
    parent.append(root);
    return {
      root,
      set(title, detail = '', { active = false, label = '', action = null } = {}) {
        words.replaceChildren(el('strong', '', title), el('span', '', detail));
        root.classList.toggle('active', active);
        button.hidden = !label;
        button.textContent = label;
        onClick = action;
      },
    };
  }

  function shuffle(list) {
    const items = [...list];
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  /** The number of columns that makes the cells of a grid as large as possible. */
  function fit(count, width, height, gap, ratio = 1) {
    let best = { columns: 1, size: 0 };
    for (let columns = 1; columns <= count; columns++) {
      const rows = Math.ceil(count / columns);
      const size = Math.floor(Math.min((width - gap * (columns - 1)) / columns, (height - gap * (rows - 1)) / rows / ratio));
      const full = count % columns === 0;
      if (size > best.size * (full ? 0.94 : 1.12)) best = { columns, size };
    }
    return best;
  }

  /** Remembers the level a player has reached. */
  function levels(arcade, count, start = 0) {
    const saved = arcade.load();
    let level = Number.isInteger(saved?.level) ? Math.max(0, Math.min(count - 1, saved.level)) : start;
    arcade.save({ level });
    return {
      get level() { return level; },
      change(by) {
        const next = Math.max(0, Math.min(count - 1, level + by));
        const changed = next !== level;
        level = next;
        arcade.save({ level });
        return changed;
      },
    };
  }

  /** The actions that every memory game shares. */
  const levelActions = (progress, start) => ({
    async new_game() {
      start();
      return `A new round has started at level ${progress.level + 1}.`;
    },
    async easier() {
      if (!progress.change(-1)) throw new Error('This is already the easiest level.');
      start();
      return `The game is easier now: level ${progress.level + 1}.`;
    },
    async harder() {
      if (!progress.change(1)) throw new Error('This is already the hardest level.');
      start();
      return `The game is harder now: level ${progress.level + 1}.`;
    },
  });

  // Everyday things with a clear picture and a short name. The first 34 are things that a shop sells.
  const THINGS = [
    ['🍎', 'Apple'], ['🍌', 'Banana'], ['🍇', 'Grapes'], ['🍋', 'Lemon'], ['🍓', 'Strawberry'], ['🍅', 'Tomato'], ['🥕', 'Carrot'], ['🌽', 'Corn'],
    ['🍞', 'Bread'], ['🧀', 'Cheese'], ['🥚', 'Egg'], ['🍯', 'Honey'], ['🥛', 'Milk'], ['🍪', 'Cookie'], ['🎂', 'Cake'], ['☕', 'Coffee'],
    ['🐟', 'Fish'], ['🥔', 'Potato'], ['🍄', 'Mushroom'], ['🍉', 'Watermelon'], ['🔑', 'Key'], ['👓', 'Glasses'], ['☂️', 'Umbrella'], ['🎩', 'Hat'],
    ['📕', 'Book'], ['✏️', 'Pencil'], ['✂️', 'Scissors'], ['🕯️', 'Candle'], ['📷', 'Camera'], ['☎️', 'Telephone'], ['⏰', 'Clock'], ['🔔', 'Bell'],
    ['🌹', 'Rose'], ['🌻', 'Sunflower'], ['🐱', 'Cat'], ['🐶', 'Dog'], ['🐦', 'Bird'], ['🦋', 'Butterfly'], ['🚗', 'Car'], ['🚲', 'Bicycle'],
    ['✈️', 'Airplane'], ['⛵', 'Sailboat'], ['🎈', 'Balloon'], ['🎁', 'Gift'], ['⚽', 'Ball'], ['🎸', 'Guitar'], ['🌙', 'Moon'], ['⭐', 'Star'],
  ].map(([picture, name]) => ({ picture, name }));

  const SUITS = ['♣', '♦', '♥', '♠'].map((sign) => `${sign}\uFE0E`);

  return { el, strip, shuffle, fit, levels, levelActions, THINGS, SUITS };
})();
