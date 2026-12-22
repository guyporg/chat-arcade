// The frame around every game: title bar, theme, size, saving and fullscreen.
window.Arcade = (() => {
  const games = {};
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
  const embedded = window.parent !== window;
  let current = null;
  let currentId = null;
  let bridge = null;
  let fullscreenButton = null;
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
    if (fullscreenButton) {
      fullscreenButton.hidden = !context.availableDisplayModes?.includes('fullscreen');
      fullscreenButton.setAttribute('aria-label', isFullscreen() ? 'Exit full screen' : 'Full screen');
    }
    layout();
  }

  /** Games get a width, and a height only when the host fixes one. */
  function layout() {
    if (!current) return;
    const stage = $('stage');
    const height = isFullscreen() ? window.innerHeight - stage.getBoundingClientRect().top : null;
    const width = current.layout({ width: stage.clientWidth, height });
    if (width) root.style.setProperty('--width', `${width}px`); // lines the title bar up with the game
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

  /** Each game has one primary button: New game. */
  function addButton(label, onClick, { primary = false } = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'button primary' : 'button';
    button.textContent = label;
    button.addEventListener('click', onClick);
    $('actions').append(button);
    return button;
  }

  function addFullscreenButton() {
    fullscreenButton = addButton('', () => {
      const mode = isFullscreen() ? 'inline' : 'fullscreen';
      bridge.request('ui/request-display-mode', { mode }).then((result) => {
        bridge.context.displayMode = result.mode;
        applyContext(bridge.context);
      }, () => {});
    });
    fullscreenButton.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
    fullscreenButton.hidden = true;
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
    $('actions').replaceChildren();
    $('stage').replaceChildren();
    current = game.mount($('stage'), {
      addButton,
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
      /** Calls a tool on this game's server and resolves to its structured result. */
      callTool: async (name, args) => {
        const result = await bridge.request('tools/call', { name, arguments: args }, 20000);
        if (result.isError) throw new Error(result.content?.[0]?.text ?? 'The tool failed.');
        return result.structuredContent;
      },
    }, details);
    addFullscreenButton();
    applyContext(bridge?.context);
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
