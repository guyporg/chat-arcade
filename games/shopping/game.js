// Remember a shopping list, then find its items among others. Nothing is timed.
Arcade.register('shopping', {
  title: 'Shopping List',
  mount(stage, arcade) {
    const { el, strip, shuffle, fit, levels, levelActions, THINGS } = Arcade.kit;
    const LEVELS = [[3, 8], [4, 9], [5, 12], [6, 12], [7, 15], [8, 16], [10, 20]]; // items on the list, things in the shop
    const GOODS = THINGS.slice(0, 34); // food and things for the home come first
    const progress = levels(arcade, LEVELS.length, 1);
    const root = el('div', 'memory shopping');
    const bar = strip(root);
    const grid = el('div', 'grid');
    root.append(grid);
    stage.append(root);
    let list = [];
    let shop = [];
    let basket = new Set();
    let phase = 'reading'; // reading, shopping or checked
    let looks = 0;
    let size = { width: 360, height: null };

    function start() {
      const [wanted, all] = LEVELS[progress.level];
      const things = shuffle(GOODS).slice(0, all);
      list = things.slice(0, wanted);
      shop = shuffle(things);
      basket = new Set();
      looks = 0;
      phase = 'reading';
      render();
    }

    function check() {
      phase = 'checked';
      render();
      arcade.tellAssistant(`Shopping List: the user remembered ${list.filter((thing) => basket.has(thing)).length} of ${list.length} items.`);
    }

    function toggle(thing) {
      if (!basket.delete(thing)) {
        if (basket.size === list.length) return bar.set('Your basket is full', 'Tap an item to put it back', { active: true, label: 'Check', action: check });
        basket.add(thing);
      }
      render();
    }

    function render() {
      const things = phase === 'reading' ? list : shop;
      grid.replaceChildren(...things.map((thing) => {
        const tile = el(phase === 'reading' ? 'div' : 'button', 'tile');
        tile.append(el('span', 'picture', thing.picture), el('span', 'name', thing.name));
        if (phase === 'shopping') {
          tile.classList.toggle('chosen', basket.has(thing));
          tile.setAttribute('aria-pressed', String(basket.has(thing)));
          tile.addEventListener('click', () => toggle(thing));
        } else if (phase === 'checked') {
          tile.disabled = true;
          const [wanted, chosen] = [list.includes(thing), basket.has(thing)];
          const mark = wanted && chosen ? 'Right' : wanted ? 'Forgotten' : chosen ? 'Not on the list' : '';
          if (mark) tile.append(el('span', 'mark', mark));
          tile.classList.add(wanted && chosen ? 'good' : wanted || chosen ? 'bad' : 'plain');
        }
        return tile;
      }));
      layout(size);
      const right = list.filter((thing) => basket.has(thing)).length;
      const all = right === list.length;
      if (phase === 'reading') bar.set('Remember this list', 'Take all the time you need', { active: true, label: 'I’m ready', action: () => { phase = 'shopping'; render(); } });
      else if (phase === 'shopping') bar.set('What was on the list?', `${basket.size} of ${list.length} in your basket`, { active: true, ...(basket.size && { label: 'Check', action: check }) });
      else {
        const last = progress.level === LEVELS.length - 1;
        bar.set(all ? 'You remembered everything!' : `You remembered ${right} of ${list.length}`, looks ? 'With another look at the list' : '', {
          active: true, label: all && !last ? 'Longer list' : 'New list', action: () => { if (all) progress.change(1); start(); },
        });
      }
    }

    function layout({ width, height }) {
      size = { width, height };
      const total = Math.min(width - 16, 760);
      const count = phase === 'reading' ? list.length : shop.length;
      const { columns, size: cell } = fit(count, total, height ? height - 96 : 460, 8);
      root.style.width = `${total}px`;
      grid.style.setProperty('--columns', columns);
      grid.style.setProperty('--size', `${Math.min(cell, 160)}px`);
    }

    start();
    return {
      layout,
      actions: {
        ...levelActions(progress, start),
        async show_list() {
          if (phase !== 'shopping') throw new Error('The list can be shown again only while the user is shopping.');
          phase = 'reading';
          looks++;
          render();
          return 'The list is shown again. The basket is kept.';
        },
      },
    };
  },
});
