# Chat Arcade

Play games inside your AI chat. Chat Arcade is a remote MCP server that uses the open
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard, so one codebase works in
Claude, ChatGPT and other chat apps that support it.

The first game is Solitaire.

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `search_games` | `query` (optional) | Finds games. With no query, lists them all. |
| `get_game_widget` | `game_id` | Opens a playable game in the chat. |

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

After you deploy a change, refresh or reconnect the server in the chat app, because apps can cache the widget.

## How it works

```
"Let's play solitaire"
  -> the model calls get_game_widget({ game_id: "solitaire" })
  -> the chat app loads ui://chat-arcade/widget.html in a sandboxed frame
  -> the frame receives the game id and starts that game
```

The game runs entirely in the frame. The server keeps no data and is not called for each move.

```
api/mcp.js        Vercel entry point
src/arcade.js     The two tools and the widget resource
src/games.js      Finds games and bundles them into one page
widget/           Shared frame: title bar, theme, saving, full screen, chat connection
games/solitaire/  Rules (engine.js), screen (game.js), styles, details (game.json)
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
       // arcade.save(state), arcade.load(), arcade.tellAssistant(text)
       return { layout({ width, height }) { /* height is null unless full screen */ } };
     },
   });
   ```

3. Start every style rule with your own class, such as `.my-game`, because all games share one page.

Search and the widget pick the game up by themselves. All games ship in one page, which is simplest
while there are few. Once that page passes about 500 KB, load each game on demand instead.
