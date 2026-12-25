// The frame around every game: theme, size, saving and fullscreen.
window.Arcade = (() => {
  const games = {};
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
  const embedded = window.parent !== window;
  let current = null;
  let currentId = null;
  let bridge = null;
  const hostFonts = document.createElement('style');

  const isFullscreen = () => bridge?.context.displayMode === 'fullscreen';

  /** Takes on the chat app's own colours and font. The names are the standard MCP Apps ones, used in shell.css. */
  function applyHostStyles({ variables = {}, css } = {}) {
    for (const [name, value] of Object.entries(variables)) {
      if (name.startsWith('--') && value) root.style.setProperty(name, value);
    }
    if (css?.fonts && css.fonts !== hostFonts.textContent) {
      hostFonts.textContent = css.fonts;
      document.head.append(hostFonts);
    }
  }

  function applyContext(context = {}) {
    applyHostStyles(context.styles);
    root.dataset.theme = context.theme ?? (prefersDark.matches ? 'dark' : 'light');
    root.dataset.mode = context.displayMode ?? 'inline';
    const inset = context.safeAreaInsets;
    if (inset) document.body.style.padding = `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px`;
    layout();
  }

  /** Games get a width, and a height only when the host fixes one. */
  function layout() {
    if (!current) return;
    const stage = $('stage');
    const top = stage.getBoundingClientRect().top + parseFloat(getComputedStyle(stage).paddingTop);
    const bottom = parseFloat(getComputedStyle(document.body).paddingBottom);
    const height = isFullscreen() ? window.innerHeight - top - bottom : null;
    current.layout({ width: stage.clientWidth, height });
  }

  function saveState(id, state) {
    const { viewState } = bridge?.capabilities ?? {};
    if (viewState && !viewState.readOnly) bridge.request('ui/set-view-state', { state: { id, state } }).catch(() => {});
    try {
      localStorage.setItem(`chat-arcade:${id}`, JSON.stringify(state));
    } catch {} // storage can be blocked inside a sandbox
  }

  function loadState(id) {
    const saved = bridge?.context.viewState;
    if (saved?.id === id) return saved.state;
    try {
      return JSON.parse(localStorage.getItem(`chat-arcade:${id}`));
    } catch {
      return null;
    }
  }

  function setDisplayMode(mode) {
    return bridge.request('ui/request-display-mode', { mode }).then((result) => {
      bridge.context.displayMode = result.mode;
      applyContext(bridge.context);
    }, () => {}); // the chat app may refuse
  }

  /** Does something that the assistant asked for, and resolves to a sentence about it. Throws if it cannot. */
  async function act(action) {
    if (action === 'full_screen' || action === 'exit_full_screen') {
      const full = action === 'full_screen';
      if (isFullscreen() !== full) await setDisplayMode(full ? 'fullscreen' : 'inline');
      if (isFullscreen() !== full) throw new Error('The chat app did not allow it.');
      return full ? 'The game is in full screen.' : 'The game is back in the chat.';
    }
    const actions = current?.actions ?? {};
    if (!Object.hasOwn(actions, action)) throw new Error('This game cannot do that.');
    return actions[action]();
  }

  /** Asks the server every few seconds whether the assistant wants something, and less often in a quiet game. */
  function listen(session_id) {
    const handled = new Set();
    let done = [];
    let usedAt = Date.now();
    document.addEventListener('pointerdown', () => { usedAt = Date.now(); });
    const check = async () => {
      let busy = false;
      if (!document.hidden) {
        const sent = done;
        try {
          const { actions } = await callTool('sync_game', { session_id, done: sent });
          done = done.filter((report) => !sent.includes(report));
          for (const { id, action } of actions) {
            if (handled.has(id)) continue;
            handled.add(id);
            usedAt = Date.now();
            busy = true;
            await act(action).then(
              (text) => done.push({ id, ok: true, text }),
              (error) => done.push({ id, ok: false, text: error.message }),
            );
          }
        } catch {} // the server may be asleep: try again
      }
      setTimeout(check, busy ? 0 : Date.now() - usedAt > 10 * 60000 ? 10000 : 2500);
    };
    check();
  }

  /** Calls a tool on this game's server and resolves to its structured result. */
  async function callTool(name, args) {
    const result = await bridge.request('tools/call', { name, arguments: args }, 20000);
    if (result.isError) throw new Error(result.content?.[0]?.text ?? 'The tool failed.');
    return result.structuredContent;
  }

  /** A new game starts in full screen. One that is reopened, as when scrolling back in a chat, stays in its place. */
  function startInFullscreen() {
    const { viewState, availableDisplayModes, toolInfo } = bridge?.context ?? {};
    if (viewState || isFullscreen() || !availableDisplayModes?.includes('fullscreen')) return;
    if (toolInfo?.id !== undefined) {
      const key = `chat-arcade:opened:${toolInfo.id}`;
      try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, '1');
      } catch {} // storage can be blocked inside a sandbox
    }
    setDisplayMode('fullscreen');
  }

  function showNote(text) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = text;
    $('stage').replaceChildren(note);
  }

  /** Opens a game. The details come from get_game_widget, and the game gets them too. */
  function open(details) {
    const id = details.game_id;
    if (id === currentId) return; // a host may send the result twice
    if (!Object.hasOwn(games, id)) return showNote('This game is not available.');
    const game = games[id];
    currentId = id;
    $('title').textContent = game.title;
    $('status').textContent = '';
    const isNew = !bridge?.context.viewState; // mounting saves a state, so look first
    $('stage').replaceChildren();
    current = game.mount($('stage'), {
      setStatus: (text) => { $('status').textContent = text; },
      save: (state) => saveState(id, state),
      load: () => loadState(id),
      /** False when the page is open on its own, with no chat around it. */
      inChat: embedded,
      /** Tells the assistant something, without sending a chat message. */
      tellAssistant: (text) => {
        if (bridge?.capabilities.updateModelContext) {
          bridge.request('ui/update-model-context', { content: [{ type: 'text', text }] }).catch(() => {});
        }
      },
      /** Sends a chat message as the user, so the assistant answers. Only call this after the user does something.
          Resolves to false if the chat refused it. The chat may still ask the user first. */
      sendMessage: (text) =>
        bridge.request('ui/message', { role: 'user', content: [{ type: 'text', text }] }).then((result) => !result?.isError, () => false),
      callTool,
      /** Things to keep in this browser over all games of a kind, such as the user's progress. It may come back empty. */
      remember: (value) => {
        try {
          localStorage.setItem(`chat-arcade:${id}:kept`, JSON.stringify(value));
        } catch {}
      },
      recall: () => {
        try {
          return JSON.parse(localStorage.getItem(`chat-arcade:${id}:kept`));
        } catch {
          return null;
        }
      },
      isFullscreen,
      enterFullscreen: () => setDisplayMode('fullscreen'),
      /** Goes back into the chat, where the user can reach the message box. */
      leaveFullscreen: () => { if (isFullscreen()) setDisplayMode('inline'); },
    }, details);
    applyContext(bridge?.context);
    if (isNew) startInFullscreen();
    if (embedded && details.session_id) listen(details.session_id);
  }

  function reportSize() {
    let last = 0;
    new ResizeObserver(() => {
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      if (isFullscreen()) last = 0; // report again after leaving full screen
      if (isFullscreen() || height === last) return;
      last = height;
      bridge.notify('ui/notifications/size-changed', { height });
    }).observe(document.body);
  }

  return {
    register: (id, game) => { games[id] = game; },
    start() {
      window.addEventListener('resize', layout);
      prefersDark.addEventListener('change', () => applyContext(bridge?.context));
      applyContext();
      if (!embedded) return open({ game_id: location.pathname.split('/').pop() });
      bridge = window.createBridge({ onGame: open, onError: showNote, onContext: applyContext });
      bridge.connect().then(reportSize, () => showNote('Could not connect to the chat.'));
    },
  };
})();
