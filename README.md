# Chat Arcade

Play games inside your AI chat. Chat Arcade is a remote MCP server that uses the open
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard, so one codebase works in
Claude, ChatGPT and other chat apps that support it.

## Games

- **Solitaire:** classic Klondike for one player.
- **Chess:** you play against the chat. You move on the board, and the assistant answers with its own move.

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `search_games` | `query` (optional) | Finds games. With no query, lists them all. |
| `get_game_widget` | `game_id` | Opens a playable game in the chat. |
| `play_chess_move` | `match_id`, `move` | The assistant plays its chess move. |
| `get_chess_position` | `match_id` | The assistant looks at the board. |
| `sync_chess_match` | `match_id`, `user`, `moves` | Used by the board only, to exchange moves. |

## Run it locally

Needs Node.js 22 or newer.

```sh
npm install
npm test
npm run dev
```

- Game on its own: http://localhost:3000/play/solitaire
- MCP endpoint: http://localhost:3000/mcp

## Test inside a chat

Open this repo with Claude and say "let's play solitaire" or "test my change". The skill in
`.claude/skills/test-arcade` explains the steps. To do it by hand:

```sh
npm run setup
npm run preview -- solitaire
```

Then open `preview/solitaire.html`. It plays the game in a small stand-in for a chat app, with controls for
theme, phone width and reopening the widget.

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

Solitaire runs entirely in the frame. Chess needs the assistant, so moves travel through the server:

```
The user moves on the board
  -> the board saves the move with sync_chess_match
  -> the board sends a chat message: "I played e4. Your turn as Black ..."
  -> the assistant picks a move and calls play_chess_move, which checks that it is legal
  -> the board, which asks the server every 1.5 seconds, shows the move
```

Chess games are kept in the server's memory, with no accounts or database. After a restart, an open board sends its
game again. This needs one running server, such as a Render service. On Vercel, requests can reach different
instances, so chess would need shared storage there.

```
api/mcp.js        Vercel entry point
src/arcade.js     The shared tools and the widget resource
src/games.js      Finds games and bundles them into one page
widget/           Shared frame: title bar, theme, saving, full screen, chat connection
games/<id>/       Rules (engine.js), screen (game.js), styles, details (game.json), own tools (server.js)
scripts/          Local server, stdio server, setup and preview
test-host/        Stand-in chat app for previews
```

## Add a game

1. Create `games/my-game/game.json`. The folder name is the game's id.

   ```json
   {
     "title": "My Game",
     "description": "One sentence for search.",
     "tags": ["puzzle"],
     "players": "1",
     "howToPlay": "One or two sentences.",
     "scripts": ["game.js"],
     "styles": ["style.css"]
   }
   ```

2. Create `games/my-game/game.js`:

   ```js
   Arcade.register('my-game', {
     title: 'My Game',
     mount(stage, arcade) {
       // Draw inside `stage`. Available: arcade.addButton(label, onClick), arcade.setStatus(text),
       // arcade.save(state), arcade.load(), arcade.tellAssistant(text). For games that play with the chat:
       // arcade.inChat, arcade.sendMessage(text), arcade.callTool(name, args)
       return { layout({ width, height }) { /* height is null unless full screen */ } };
     },
   });
   ```

3. Start every style rule with your own class, such as `.my-game`, because all games share one page.

4. If the assistant takes part, add `games/my-game/server.js` that exports `register(server)` and registers the
   game's tools. See `games/chess/server.js`.

Search and the widget pick the game up by themselves. All games ship in one page, which is simplest
while there are few. Once that page passes about 500 KB, load each game on demand instead.
