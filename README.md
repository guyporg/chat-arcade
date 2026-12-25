# Chat Arcade

[![CI](https://github.com/guyporg/chat-arcade/actions/workflows/ci.yml/badge.svg)](https://github.com/guyporg/chat-arcade/actions/workflows/ci.yml)

Play games inside your AI chat. Chat Arcade is a remote MCP server that uses the open
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard, so one codebase works in
Claude, ChatGPT and other chat apps that support it.

## Games

- **Solitaire:** classic Klondike for one player.
- **Chess:** you play against the chat. You move on the board, and the assistant answers with its own move.
  Or tap the microphone: the chat becomes your coach, by voice, and someone else plays the other side.
- **Bridge:** you play South. The chat brings the other three players, one sub-agent for each if it can. The computer
  plays for empty seats.
- **Pairs, Follow the Lights, Shopping List, What's Missing? and Gentle Sudoku:** calm memory games with large
  pictures and no time limits. They start easy and grow with the player.

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `search_games` | `query` (optional) | Finds games. With no query, lists them all. |
| `get_game_widget` | `game_id` | Opens a playable game in the chat. |
| `control_game` | `session_id`, `action` | Does what the user asks for in an open game: new game, undo, sides, full screen. |
| `play_chess_move` | `match_id`, `move`, `bubble` | The assistant moves, says something in a bubble, or both, and waits for the user. |
| `wait_for_chess_move` | `match_id` | The assistant waits at the board for the user's move. |
| `coach_chess` | `match_id`, `say`, `ideas`, `threats`, `play`, `chat_voice` | The assistant coaches the user: speaks, draws on the board, and waits for news. |
| `sync_game` | `session_id`, `done` | Used by the game only, to learn what the assistant wants. |
| `play_bridge` | `match_id`, `seats`, `action`, `bubble` | A player from the chat makes a call or plays a card, then waits for the next turn. |
| `sync_bridge` | `match_id`, `step`, `action`, `restore` | Used by the bridge table only. |
| `sync_chess_match` | `match_id`, `round`, `user`, `moves`, `voice`, `said`, `coach`, `chat_voice`, `analysis` | Used by the board only, to exchange moves, words and ideas. |

## Run it locally

Needs Node.js 22 or newer.

```sh
npm install
npm test
npm run dev
```

- Game on its own: http://localhost:3000/play/solitaire
- MCP endpoint: http://localhost:3000/mcp

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` | Finds mistakes in the code |
| `npm test` | Tests the rules, the tools and the server |
| `npm run test:browser` | Opens every game on four screen sizes. Run `npx playwright install chromium` once first |
| `npm run check` | All of the above |
| `npm run smoke -- URL` | Checks a running server from the outside |

## How a change goes live

1. Push a branch and open a pull request.
2. GitHub runs the checks, and keeps a picture of every game under **Artifacts**.
3. Render starts a temporary server for the pull request, and links it there. Play at `/play/pairs`, or connect a chat app
   to its `/mcp`. It goes away when the pull request is closed.
4. Merge. When the checks pass on `main`, Render deploys, and GitHub checks the live server.

The branch `main` is protected: every change needs a pull request with all checks green.

Dependabot opens updates once a month, for releases that are at least a week old. When every check passes, GitHub merges
them by itself, one at a time. An update that fails a check stays open.

## Test inside a chat

To try a game in a small stand-in for a chat app:

```sh
npm run setup
npm run preview -- solitaire
```

Then open `preview/solitaire.html`. It has controls for theme, phone width and reopening the widget.

## Deploy to Vercel

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New > Project**, import the repository and deploy. No settings or keys are needed.
3. Your server is at `https://YOUR-PROJECT.vercel.app/mcp`.

Use the production address. Preview addresses can sit behind a Vercel login, which chat apps cannot pass.

## Deploy to Render

1. In Render, choose **New > Blueprint** and pick this repository. `render.yaml` holds the settings.
2. Your server is at the service's `onrender.com` address, followed by `/mcp`.

A free Render service sleeps after 15 idle minutes. The first request then takes about a minute, so open the
address in a browser before you play if the chat app reports a timeout.

## Connect it

- **Claude:** Customize > Connectors > Add > Add custom connector, then paste the `/mcp` address.
- **ChatGPT:** open chatgpt.com/plugins, add a custom MCP server, paste the address and choose no authentication.
  This needs an eligible plan, and menu names change often.

Then ask: "Let's play solitaire."

After you deploy a change, refresh the server in the chat app and start a new chat. The widget's address changes with
every new version, so a refreshed app never shows an old page.

## How it works

```
"Let's play solitaire"
  -> the model calls get_game_widget({ game_id: "solitaire" })
  -> the chat app loads ui://chat-arcade/widget-<version>.html in a sandboxed frame
  -> the frame receives the game id and starts that game
```

Solitaire runs entirely in the frame. In chess, the assistant stays at the board, so a whole game fits in one chat turn:

```
get_game_widget opens the board, and the assistant calls wait_for_chess_move
  -> the user moves, and the board sends the move with sync_chess_match
  -> the waiting call returns the move and the position
  -> the assistant calls play_chess_move, which plays, shows a bubble and waits for the next move
```

No chat messages are sent, so there is nothing to approve for each move. If the user is away for ten minutes, the
assistant leaves. The board then shows a **Call the chat** button, which does send one message.

Chess games are kept in the server's memory, with no accounts or database. After a restart, an open board sends its
game again. This needs one running server, such as a Render service. On Vercel, requests can reach different
instances, so chess would need shared storage there.

```
api/mcp.js        Vercel entry point
src/arcade.js     The shared tools and the widget resource
src/control.js    Lets the assistant do things in an open game
src/games.js      Finds games and bundles them into one page
widget/           Shared frame: theme, saving, full screen, chat connection
games/<id>/       Rules (engine.js), screen (game.js), styles, details (game.json), own tools (server.js)
scripts/          Local server, stdio server, setup, preview and smoke test
browser/          Tests in a real browser
test-host/        Stand-in chat app for previews
```

## Chess with a coach: the eye (proof of concept)

The microphone button on the chess board grows into an eye, and the roles change. The assistant becomes the user's
coach. A sub-agent plays the other side if the assistant can start one in the background, and otherwise the small engine
in the page does (`games/chess/bot.js`).

- **Speak, then tap Send.** While the eye is open, the words that it hears collect in a line under the board. Send plays
  a move such as "knight to f3", does "take that back", "new game" or "play the second one", and gives everything else
  to the coach: at the board if the coach is waiting there, and otherwise as a chat message. A tap on the eye turns the
  microphone off.
- **No long silence.** The coach's words only arrive when the assistant has finished writing them. Until then, the board
  says something short itself. To "what should I do?" it gives the engine's own idea with an arrow, and the coach goes on.
- **The coach** stays in `coach_chess`. It speaks, shows ideas as numbered blue arrows and threats as red ones, and gets
  the user's words, each new position and the engine's estimates.
- **The eye** shows its state: listening, hearing, thinking, speaking or closed (`widget/eye.js`).

`widget/voice.js` uses the browser's speech recognition, and goes deaf while the game speaks. The browser may send the
sound to its maker's speech service. The Chat Arcade server only gets text. Moves are heard in English. If the chat app
or browser refuses the microphone, the user can type, or dictate with the keyboard.

### In a voice conversation (ChatGPT Voice)

The chat app can listen and speak by itself, on the user's own plan. The assistant then calls `coach_chess` with
`chat_voice: true`. The game stays silent, the server's small engine plays the other side, and every call returns at
once, because a waiting call would keep the voice silent. The user says a move, and the result has the computer's answer.
After a move by hand, the board sends one chat message, so that the assistant hears about it.

Two taps on the eye, or "use the game's microphone" in the chat (`device_voice`), go back to the page's own microphone
and the best voice on the device. That needs no key and costs nothing either.

## Bridge with sub-agents

`get_game_widget` returns a ready prompt for West, North and East. An assistant that can start sub-agents starts three,
and each one calls `play_bridge` for its own seat, so it is told only what that seat may know. An assistant that cannot
plays all three seats itself. If nobody sits down within a minute, or a player is silent for 75 seconds, the computer
plays for that seat, so the game never stops. When North or South declares, the user plays both hands.

## Theme

All games share one look, set at the top of `widget/shell.css`. The background, text, buttons and font follow the chat
app, light or dark, through the standard MCP Apps style variables. Apps that send none get the built-in colours. Boards,
pieces and cards keep the same colours everywhere. Change a value there and every game changes.

New games ask the chat app to open in full screen. Games have no title or menu: the user asks the assistant, which calls
`control_game`. The page checks for such requests every few seconds.

## Add a game

1. Create `games/my-game/game.json`. The folder name is the game's id.

   ```json
   {
     "title": "My Game",
     "description": "One sentence for search.",
     "tags": ["puzzle"],
     "players": "1",
     "howToPlay": "One or two sentences.",
     "actions": { "new_game": "Start a new game" },
     "scripts": ["game.js"],
     "styles": ["style.css"]
   }
   ```

2. Create `games/my-game/game.js`:

   ```js
   Arcade.register('my-game', {
     title: 'My Game',
     mount(stage, arcade) {
       // Draw inside `stage`. Available: arcade.setStatus(text), for screen readers,
       // arcade.save(state), arcade.load(), arcade.tellAssistant(text). For games that play with the chat:
       // arcade.inChat, arcade.sendMessage(text), arcade.callTool(name, args). A third argument of mount
       // holds the details from get_game_widget.
       return { layout({ width, height }) { /* height is null unless full screen */ },
                // What the assistant can do. Each returns a sentence, or throws an Error that says why not.
                actions: { async new_game() { return 'A new game has started.'; } } };
     },
   });
   ```

3. Start every style rule with your own class, such as `.my-game`, because all games share one page. Take every
   colour from the variables at the top of `widget/shell.css`, so all games look the same.

4. If the assistant takes part, add `games/my-game/server.js` that exports `register(server)`, which adds the
   game's tools, and `open()`, which returns details for the widget and instructions for the assistant. See `games/chess/server.js`.

Search and the widget pick the game up by themselves. All games ship in one page, which is simplest
while there are few. Once that page passes about 500 KB, load each game on demand instead.
