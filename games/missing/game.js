// Things lie on a table. One disappears and the others move: which one is gone?
Arcade.register('missing', {
  title: 'What’s Missing?',
  mount(stage, arcade) {
    const { el, strip, shuffle, fit, levels, levelActions, THINGS } = Arcade.kit;
    const COUNTS = [4, 5, 6, 8, 10, 12, 15];
    const progress = levels(arcade, COUNTS.length, 1);
    const root = el('div', 'memory missing');
    const bar = strip(root);
    const grid = el('div', 'grid');
    const choices = el('div', 'choices');
    root.append(grid, choices);
    stage.append(root);
    let things = [];
    let gone = null;
    let options = [];
    let picked = null;
    let phase = 'looking'; // looking, asking or answered
    let row = 0; // right answers one after another
    let size = { width: 360, height: null };

    function start() {
      const all = shuffle(THINGS);
      things = all.slice(0, COUNTS[progress.level]);
      gone = things[0];
      options = shuffle(all.slice(COUNTS[progress.level], COUNTS[progress.level] + 3).concat(gone));
      things = shuffle(things);
      picked = null;
      phase = 'looking';
      render();
    }

    function answer(thing) {
      if (phase !== 'asking') return;
      picked = thing;
      phase = 'answered';
      row = thing === gone ? row + 1 : 0;
      render();
      arcade.tellAssistant(`What's Missing: the user was ${thing === gone ? 'right' : 'wrong'} with ${things.length} things. ${row} right in a row.`);
    }

    function tile(thing, tag = 'div') {
      const node = el(tag, 'tile');
      node.append(el('span', 'picture', thing.picture), el('span', 'name', thing.name));
      return node;
    }

    function ask() {
      phase = 'asking';
      things = shuffle(things);
      render();
    }

    function render() {
      const table = phase === 'asking' ? things.filter((thing) => thing !== gone) : things;
      grid.replaceChildren(...table.map((thing) => {
        const node = tile(thing);
        if (phase === 'answered' && thing === gone) node.classList.add('good');
        return node;
      }));
      choices.hidden = phase === 'looking';
      choices.replaceChildren(...(choices.hidden ? [] : options).map((thing) => {
        const node = tile(thing, 'button');
        node.disabled = phase === 'answered';
        if (phase === 'answered') node.classList.add(...(thing === gone ? ['good'] : thing === picked ? ['bad'] : ['plain']));
        node.addEventListener('click', () => answer(thing));
        return node;
      }));
      layout(size);
      const right = picked === gone;
      const up = right && row >= 2 && progress.level < COUNTS.length - 1;
      if (phase === 'looking') bar.set('Look at these things', 'Take all the time you need', { active: true, label: 'I’m ready', action: ask });
      else if (phase === 'asking') bar.set('Which one is gone?', 'The others have moved. Choose below', { active: true });
      else bar.set(right ? 'Yes, well done!' : `It was the ${gone.name.toLowerCase()}`, right && row > 1 ? `${row} right in a row` : '', { active: true, label: up ? 'Add more things' : 'Next', action: () => { if (up) { progress.change(1); row = 0; } start(); } });
    }

    function layout({ width, height }) {
      size = { width, height };
      const total = Math.min(width - 16, 720);
      const choice = Math.min(130, Math.floor((total - 24) / 4), height ? Math.floor(height / 4) : 130);
      const room = (height ? height - 96 : 420) - (phase === 'looking' ? 0 : choice + 28);
      const { columns, size: cell } = fit(things.length, total, room, 8);
      root.style.width = `${total}px`;
      grid.style.setProperty('--columns', columns);
      grid.style.setProperty('--size', `${Math.min(cell, 150)}px`);
      choices.style.setProperty('--size', `${choice}px`);
    }

    start();
    return { layout, actions: levelActions(progress, start) };
  },
});
