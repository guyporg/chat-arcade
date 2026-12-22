// Repeat a growing pattern of lights. Each light also has its own shape and tone, so colour is never the only clue.
Arcade.register('lights', {
  title: 'Follow the Lights',
  mount(stage, arcade) {
    const { el, strip, levels, levelActions } = Arcade.kit;
    const SPEEDS = [900, 750, 600, 450]; // how long each light stays on
    const PADS = [['●', 'Blue circle', 262], ['▲', 'Orange triangle', 330], ['■', 'Green square', 392], ['★', 'Purple star', 523]];
    const progress = levels(arcade, SPEEDS.length, 1);
    const root = el('div', 'memory lights');
    const bar = strip(root);
    const grid = el('div', 'grid');
    root.append(grid);
    stage.append(root);
    let pattern = [];
    let place = 0;
    let phase = 'ready'; // ready, showing, repeating or over
    let run = 0; // a new number stops an older show
    let best = 0;
    let sound = true;
    let audio = null;

    const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
    const pads = PADS.map(([sign, name], i) => {
      const button = el('button', `pad pad${i}`, `${sign}\uFE0E`);
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => tap(i));
      return button;
    });
    grid.append(...pads);

    function tone(i, time) {
      if (!sound) return;
      try {
        audio ??= new AudioContext();
        const [note, volume] = [audio.createOscillator(), audio.createGain()];
        note.frequency.value = PADS[i][2];
        note.type = 'triangle';
        volume.gain.setValueAtTime(0.0001, audio.currentTime);
        volume.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + 0.03);
        volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + time / 1000);
        note.connect(volume).connect(audio.destination);
        note.start();
        note.stop(audio.currentTime + time / 1000);
      } catch {} // no sound here
    }

    async function light(i, time) {
      pads[i].classList.add('on');
      tone(i, time);
      await wait(time);
      pads[i].classList.remove('on');
    }

    async function show() {
      const mine = ++run;
      phase = 'showing';
      place = 0;
      render();
      await wait(700);
      for (const i of pattern) {
        if (mine !== run) return;
        await light(i, SPEEDS[progress.level]);
        await wait(250);
      }
      if (mine !== run) return;
      phase = 'repeating';
      render();
    }

    function grow() {
      pattern.push(Math.floor(Math.random() * 4));
      show();
    }

    function start() {
      run++;
      pattern = [];
      phase = 'ready';
      render();
    }

    function begin() {
      pattern = [];
      grow();
    }

    async function tap(i) {
      if (phase !== 'repeating') return;
      light(i, 260);
      if (pattern[place] !== i) {
        phase = 'over';
        best = Math.max(best, pattern.length - 1);
        render();
        arcade.tellAssistant(`The user reached a pattern of ${pattern.length - 1} in Follow the Lights.`);
        return;
      }
      place++;
      render();
      if (place < pattern.length) return;
      phase = 'showing';
      const mine = run;
      bar.set('Correct!', 'One more is coming', { active: true });
      await wait(900);
      if (mine === run) grow();
    }

    function render() {
      root.classList.toggle('quiet', phase !== 'repeating');
      for (const pad of pads) pad.disabled = phase !== 'repeating';
      const count = pattern.length;
      if (phase === 'ready') bar.set('Ready when you are', 'Watch the lights, then repeat them', { active: true, label: 'Start', action: begin });
      else if (phase === 'showing') bar.set('Watch', `${count} ${count === 1 ? 'light' : 'lights'}`);
      else if (phase === 'repeating') bar.set('Your turn', `${place} of ${count}`, { active: true });
      else bar.set(`You remembered ${count - 1}`, best > count - 1 ? `Your best today is ${best}` : 'That is your best today', { active: true, label: 'Try again', action: begin });
    }

    render();
    return {
      layout({ width, height }) {
        const total = Math.min(width - 16, 560, height ? Math.max(200, height - 96) : 400);
        root.style.width = `${Math.min(width - 16, 560)}px`;
        grid.style.setProperty('--columns', 2);
        grid.style.setProperty('--gap', '12px');
        grid.style.setProperty('--size', `${Math.floor((total - 26) / 2)}px`);
      },
      actions: {
        ...levelActions(progress, start),
        async repeat() {
          if (phase !== 'repeating') throw new Error('There is no pattern to repeat right now.');
          show();
          return 'The pattern is shown again.';
        },
        async sound_on() { sound = true; return 'The sound is on.'; },
        async sound_off() { sound = false; return 'The sound is off.'; },
      },
    };
  },
});
