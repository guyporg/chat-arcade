// Find the pairs. Cards that do not match stay open until the next tap, so there is time to look.
Arcade.register('pairs', {
  title: 'Pairs',
  mount(stage, arcade) {
    const { el, strip, shuffle, fit, levels, levelActions, THINGS } = Arcade.kit;
    const PAIRS = [4, 6, 8, 10, 12, 15];
    const progress = levels(arcade, PAIRS.length, 1);
    const root = el('div', 'memory pairs');
    const bar = strip(root);
    const grid = el('div', 'grid');
    root.append(grid);
    stage.append(root);
    let cards = [];
    let open = [];
    let tries = 0;
    let peeking = 0;
    let size = { width: 360, height: null };

    function start() {
      clearTimeout(peeking);
      peeking = 0;
      tries = 0;
      open = [];
      const things = shuffle(THINGS).slice(0, PAIRS[progress.level]);
      cards = shuffle([...things, ...things]).map((thing, i) => {
        const button = el('button', 'tile');
        button.append(el('span', 'picture', thing.picture), el('span', 'name', thing.name));
        const card = { thing, button, found: false, place: i + 1 };
        button.addEventListener('click', () => turn(card));
        return card;
      });
      grid.replaceChildren(...cards.map((card) => card.button));
      layout(size);
      render();
    }

    function turn(card) {
      if (card.found || peeking) return;
      if (open.length === 2) open = []; // the last two did not match
      if (open.includes(card)) return render();
      open.push(card);
      if (open.length === 2) {
        tries++;
        if (open[0].thing === open[1].thing) {
          for (const other of open) other.found = true;
          open = [];
        }
      }
      render();
      if (cards.every((other) => other.found)) arcade.tellAssistant(`The user finished Pairs with ${cards.length / 2} pairs in ${tries} tries.`);
    }

    function render() {
      for (const { button, found, thing, place, ...card } of cards) {
        const up = found || peeking || open.some((other) => other.button === button);
        button.classList.toggle('down', !up);
        button.classList.toggle('good', found);
        button.setAttribute('aria-label', up ? `${thing.name}${found ? ', found' : ''}` : `Card ${place}, face down`);
      }
      const found = cards.filter((card) => card.found).length / 2;
      const all = cards.length / 2;
      const last = progress.level === PAIRS.length - 1;
      const count = `${tries} ${tries === 1 ? 'try' : 'tries'}`;
      if (found === all) bar.set('Well done!', `You found all ${all} pairs in ${count}`, { active: true, label: last ? 'Play again' : 'Next level', action: () => { progress.change(1); start(); } });
      else if (open.length === 2) bar.set('Not a pair', 'Remember them, then turn over two more');
      else bar.set(open.length ? 'Now find its twin' : 'Turn over two cards', `${found} of ${all} pairs found`, { active: true });
    }

    function layout({ width, height }) {
      size = { width, height };
      const total = Math.min(width - 16, 720);
      const { columns, size: cell } = fit(cards.length, total, height ? height - 96 : 440, 8);
      root.style.width = `${total}px`;
      grid.style.setProperty('--columns', columns);
      grid.style.setProperty('--size', `${Math.min(cell, 170)}px`);
    }

    start();
    return {
      layout,
      actions: {
        ...levelActions(progress, start),
        async peek() {
          clearTimeout(peeking);
          peeking = setTimeout(() => { peeking = 0; render(); }, 4000);
          render();
          return 'All the cards are open for four seconds.';
        },
      },
    };
  },
});
