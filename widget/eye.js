// The watching eye: a drawing that shows what the assistant is doing. It follows the pointer, blinks, and changes with
// its mood: "closed", "resting", "listening", "hearing", "thinking" or "speaking".
Arcade.eye = function createEye(canvas) {
  const context = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const MOODS = {
    closed: { lids: 0.04, pupil: 0.4, energy: 0, colour: [120, 134, 148] },
    resting: { lids: 0.62, pupil: 0.4, energy: 0.04, colour: [92, 122, 158] },
    listening: { lids: 1, pupil: 0.42, energy: 0.12, colour: [47, 125, 225] },
    hearing: { lids: 1.12, pupil: 0.58, energy: 0.85, colour: [30, 150, 245] },
    thinking: { lids: 0.72, pupil: 0.3, energy: 0.25, colour: [226, 146, 32] },
    speaking: { lids: 1, pupil: 0.48, energy: 0.7, colour: [22, 168, 138] },
  };
  const TICKS = 60;
  const fibres = Array.from({ length: 90 }, (_, i) => ({ angle: (i / 90) * Math.PI * 2, from: 0.42 + Math.random() * 0.2, to: 0.8 + Math.random() * 0.18, light: Math.random() }));
  const now = { lids: 0, pupil: 0.4, energy: 0, colour: [...MOODS.closed.colour], x: 0, y: 0 };
  let mood = 'closed';
  let size = 0;
  let frame = 0;
  let last = 0;
  let target = { x: 0, y: 0, until: 0 };
  let blinkAt = 2000;

  function lidPath(open, width) {
    context.beginPath();
    context.moveTo(-width, 0);
    context.bezierCurveTo(-width * 0.5, -width * 0.86 * open, width * 0.5, -width * 0.86 * open, width, 0);
    context.bezierCurveTo(width * 0.5, width * 0.74 * open, -width * 0.5, width * 0.74 * open, -width, 0);
    context.closePath();
  }

  function draw(time) {
    const ratio = canvas.width / 2;
    const [r, g, b] = now.colour.map(Math.round);
    const tone = (alpha, shift = 0) => `rgb(${r + shift} ${g + shift} ${b + shift} / ${alpha})`;
    context.setTransform(ratio, 0, 0, ratio, ratio, ratio); // from -1 to 1 in both directions
    context.clearRect(-1, -1, 2, 2);

    // The ring of marks moves like sound.
    context.lineCap = 'round';
    context.lineWidth = 0.022;
    for (let i = 0; i < TICKS; i++) {
      const angle = (i / TICKS) * Math.PI * 2 - Math.PI / 2;
      const wave = Math.abs(Math.sin(i * 0.9 + time / 170) * Math.sin(i * 0.37 - time / 260));
      const sweep = mood === 'thinking' ? Math.max(0, Math.cos(angle - time / 380)) ** 6 : 0;
      const length = 0.02 + 0.13 * now.energy * wave + 0.05 * sweep;
      context.strokeStyle = tone(0.28 + 0.6 * Math.max(now.energy * wave, sweep));
      context.beginPath();
      context.moveTo(Math.cos(angle) * 0.83, Math.sin(angle) * 0.83);
      context.lineTo(Math.cos(angle) * (0.83 + length), Math.sin(angle) * (0.83 + length));
      context.stroke();
    }

    const back = context.createRadialGradient(0, -0.2, 0.1, 0, 0, 0.78);
    back.addColorStop(0, '#2b333d');
    back.addColorStop(1, '#0d1116');
    context.fillStyle = back;
    context.beginPath();
    context.arc(0, 0, 0.77, 0, Math.PI * 2);
    context.fill();

    const width = 0.68;
    context.save();
    lidPath(now.lids, width);
    context.clip();
    const white = context.createRadialGradient(0, 0, 0.1, 0, 0, 0.75);
    white.addColorStop(0, '#ffffff');
    white.addColorStop(1, '#b9c6d3');
    context.fillStyle = white;
    context.fillRect(-1, -1, 2, 2);

    context.translate(now.x * 0.24, now.y * 0.15);
    const R = 0.37;
    const iris = context.createRadialGradient(0, 0, R * 0.25, 0, 0, R);
    iris.addColorStop(0, tone(1, 70));
    iris.addColorStop(0.65, tone(1));
    iris.addColorStop(1, tone(1, -75));
    context.fillStyle = iris;
    context.beginPath();
    context.arc(0, 0, R, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = 0.009;
    const turn = mood === 'thinking' && !still.matches ? time / 1400 : 0;
    for (const { angle, from, to, light } of fibres) {
      context.strokeStyle = light > 0.5 ? `rgb(255 255 255 / ${light * 0.38})` : `rgb(0 0 0 / ${0.12 + light * 0.3})`;
      context.beginPath();
      context.moveTo(Math.cos(angle + turn) * R * from, Math.sin(angle + turn) * R * from);
      context.lineTo(Math.cos(angle + turn + 0.05) * R * to, Math.sin(angle + turn + 0.05) * R * to);
      context.stroke();
    }
    context.lineWidth = 0.028;
    context.strokeStyle = 'rgb(8 14 22 / .8)';
    context.beginPath();
    context.arc(0, 0, R, 0, Math.PI * 2);
    context.stroke();

    const beat = mood === 'speaking' ? 0.07 * Math.sin(time / 90) * Math.sin(time / 210) : 0.012 * Math.sin(time / 900);
    context.fillStyle = '#05080c';
    context.beginPath();
    context.arc(0, 0, R * (now.pupil + beat), 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgb(255 255 255 / .92)';
    context.beginPath();
    context.ellipse(-0.11, -0.13, 0.062, 0.046, -0.6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgb(255 255 255 / .45)';
    context.beginPath();
    context.arc(0.1, 0.12, 0.026, 0, Math.PI * 2);
    context.fill();
    context.restore();

    // The shadow and the edge of the lids.
    context.save();
    lidPath(now.lids, width);
    context.clip();
    const shade = context.createLinearGradient(0, -0.6 * now.lids, 0, 0);
    shade.addColorStop(0, 'rgb(5 10 16 / .6)');
    shade.addColorStop(1, 'rgb(5 10 16 / 0)');
    context.fillStyle = shade;
    context.fillRect(-1, -1, 2, 1);
    context.restore();
    lidPath(now.lids, width);
    context.lineJoin = 'round';
    context.lineWidth = 0.035;
    context.strokeStyle = tone(0.95, 20);
    context.stroke();
  }

  function step(time) {
    frame = 0;
    if (!canvas.isConnected || document.hidden || !size) return;
    const pace = still.matches ? 1 : Math.min(1, (time - last) / 110);
    last = time;
    const goal = MOODS[mood];
    if (time > target.until) {
      // With nothing to follow, it looks around.
      target = mood === 'thinking'
        ? { x: Math.random() * 1.2 - 0.6, y: -0.8, until: time + 700 + Math.random() * 900 }
        : { x: Math.random() * 1.4 - 0.7, y: Math.random() * 1.1 - 0.2, until: time + 1400 + Math.random() * 2600 };
      if (still.matches) Object.assign(target, { x: 0, y: 0 });
    }
    let lids = goal.lids;
    if (mood !== 'closed' && !still.matches) {
      if (time > blinkAt + 160) blinkAt = time + 2200 + Math.random() * 4200;
      else if (time > blinkAt) lids = 0.04;
    }
    now.lids += (lids - now.lids) * Math.min(1, pace * 2.4);
    for (const key of ['pupil', 'energy']) now[key] += (goal[key] - now[key]) * pace;
    now.x += (target.x - now.x) * Math.min(1, pace * 1.6);
    now.y += (target.y - now.y) * Math.min(1, pace * 1.6);
    now.colour = now.colour.map((value, i) => value + (goal.colour[i] - value) * pace);
    draw(still.matches ? 0 : time);
    const settled = mood === 'closed' && Math.abs(now.lids - goal.lids) < 0.01 && now.energy < 0.01;
    if (!settled && !still.matches) wake();
  }

  function wake() {
    if (!frame) frame = requestAnimationFrame(step);
  }
  document.addEventListener('visibilitychange', wake);

  return {
    set(next) {
      if (mood !== next) canvas.parentElement.dataset.mood = next;
      mood = next;
      wake();
    },
    /** Looks at a place on the screen for a while. */
    look(x, y, time = 1200) {
      const box = canvas.getBoundingClientRect();
      const [dx, dy] = [x - box.x - box.width / 2, y - box.y - box.height / 2];
      const far = Math.max(1, Math.hypot(dx, dy));
      const strength = Math.min(1, far / 160);
      target = { x: (dx / far) * strength, y: (dy / far) * strength, until: performance.now() + time };
      wake();
    },
    resize(next) {
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      if (size === next && canvas.width === Math.round(next * ratio)) return;
      size = next;
      canvas.width = canvas.height = Math.round(next * ratio);
      canvas.style.width = canvas.style.height = `${next}px`;
      wake();
    },
  };
};
