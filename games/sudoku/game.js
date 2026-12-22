// Sudoku with large squares. Numbers that clash are shown gently, and numbers that are used up go away.
Arcade.register('sudoku', {
  title: 'Gentle Sudoku',
  mount(stage, arcade) {
    const engine = window.SudokuEngine;
    const { el, strip, levels, levelActions } = Arcade.kit;
    const LEVELS = [[4, 8], [6, 22], [6, 17], [9, 46], [9, 38], [9, 31]]; // size, and numbers given at the start
    const progress = levels(arcade, LEVELS.length, 0);
    const root = el('div', 'memory sudoku');
    const bar = strip(root);
    const area = el('div', 'area');
    const board = el('div', 'board');
    const pad = el('div', 'pad');
    area.append(board, pad);
    root.append(area);
    stage.append(root);
    let game = null;
    let cells = [];
    let past = [];
    let chosen = -1;
    let hints = 0;
    let size = { width: 360, height: null };

    function start() {
      game = engine.make(...LEVELS[progress.level]);
      cells = [...game.puzzle];
      past = [];
      hints = 0;
      chosen = cells.indexOf(0);
      board.replaceChildren(...cells.map((_, i) => {
        const cell = el('button', 'cell');
        const [row, column] = [Math.floor(i / game.size), i % game.size];
        cell.classList.toggle('right', (column + 1) % game.box[0] === 0 && column + 1 < game.size);
        cell.classList.toggle('low', (row + 1) % game.box[1] === 0 && row + 1 < game.size);
        cell.classList.toggle('given', !!game.puzzle[i]);
        cell.addEventListener('click', () => { chosen = i; render(); });
        return cell;
      }));
      pad.replaceChildren(...Array.from({ length: game.size + 1 }, (_, n) => {
        const key = el('button', 'button', n < game.size ? String(n + 1) : 'Clear');
        key.addEventListener('click', () => put(n < game.size ? n + 1 : 0));
        return key;
      }));
      layout(size);
      render();
    }

    function put(number) {
      if (chosen < 0 || game.puzzle[chosen] || cells[chosen] === number) return;
      past.push([...cells]);
      cells[chosen] = number;
      render();
      if (isDone()) arcade.tellAssistant(`The user solved a ${game.size} by ${game.size} sudoku${hints ? ` with ${hints} hints` : ''}.`);
    }

    const isDone = () => cells.every((number, i) => number === game.solution[i]);
    const clashes = (i) => !!cells[i] && game.peers[i].some((j) => cells[j] === cells[i]);

    function render() {
      const done = isDone();
      [...board.children].forEach((cell, i) => {
        const number = cells[i];
        cell.textContent = number || '';
        cell.classList.toggle('chosen', i === chosen && !done);
        cell.classList.toggle('near', !done && chosen >= 0 && game.peers[chosen].includes(i));
        cell.classList.toggle('same', !done && !!number && i !== chosen && number === cells[chosen]);
        cell.classList.toggle('clash', clashes(i));
        cell.setAttribute('aria-label', `Row ${Math.floor(i / game.size) + 1}, column ${(i % game.size) + 1}: ${number || 'empty'}`);
      });
      [...pad.children].forEach((key, n) => { key.disabled = done || (n < game.size && cells.filter((number) => number === n + 1).length >= game.size); });
      const left = cells.filter((number) => !number).length;
      const wrong = cells.some((_, i) => clashes(i));
      const last = progress.level === LEVELS.length - 1;
      if (done) bar.set('Solved. Well done!', hints ? `With ${hints} ${hints === 1 ? 'hint' : 'hints'}` : 'Without any help', { active: true, label: last ? 'New puzzle' : 'Next level', action: () => { progress.change(1); start(); } });
      else if (wrong) bar.set('Two numbers clash', 'Look at the marked squares');
      else if (!left) bar.set('Almost', 'One of the numbers is not right yet');
      else bar.set('Tap a square, then a number', `${left} ${left === 1 ? 'square' : 'squares'} left`, { active: true });
    }

    document.addEventListener('keydown', ({ key }) => {
      if (/^[1-9]$/.test(key) && Number(key) <= game.size) put(Number(key));
      else if (key === 'Backspace' || key === 'Delete') put(0);
    });

    function layout({ width, height }) {
      size = { width, height };
      const room = height ? height - 96 : 520;
      const beside = width > (height ? room * 1.25 : 640);
      const total = Math.min(width - 16, beside ? 860 : 620);
      const side = Math.floor(Math.max(160, beside ? Math.min(total - 216, room, 620) : Math.min(total, room - (game.size > 6 ? 116 : 60))));
      const cell = Math.floor((side - 4) / game.size);
      root.classList.toggle('beside', beside);
      root.style.width = `${total}px`;
      root.style.setProperty('--cell', `${cell}px`);
      root.style.setProperty('--n', game.size);
      root.style.setProperty('--keys', beside ? 3 : game.size > 6 ? 5 : game.size + 1);
    }

    start();
    return {
      layout,
      actions: {
        ...levelActions(progress, start),
        async hint() {
          if (isDone()) throw new Error('The puzzle is already solved.');
          const wrong = cells.findIndex((number, i) => number && number !== game.solution[i]);
          const empty = chosen >= 0 && !cells[chosen] ? chosen : cells.indexOf(0);
          chosen = wrong >= 0 ? wrong : empty;
          hints++;
          put(game.solution[chosen]);
          return `Row ${Math.floor(chosen / game.size) + 1}, column ${(chosen % game.size) + 1} is ${game.solution[chosen]}. ${wrong >= 0 ? 'That corrects a wrong number.' : 'It is filled in now.'}`;
        },
        async undo() {
          if (!past.length) throw new Error('There is nothing to undo.');
          cells = past.pop();
          render();
          return 'The last number was taken back.';
        },
      },
    };
  },
});
