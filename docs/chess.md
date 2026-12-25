# Chess: how it works, and why

## The experience

The page is a start screen, the board, the result, and one short line of words under the board. There is no menu, and the
only buttons are **Start game** and **Play again**. Everything else belongs to the chat: hints, undo, new games, modes,
strength, autoplay, puzzles, openings and the review. The line tells the user what they can ask for now, and the chat gets
the instruction to suggest something when it fits, and to ask only what it must know.

The board, the frame and the arrows are wood, painted by `wood.js` with no image files. Up to three ideas have an arrow each:
honey, walnut and birch. Dangers are mahogany. One idea has its name and reason under the board. More ideas get numbers, so
the user can answer "two". The pieces are drawn above the arrows, so an arrow never hides one. After a checkmate, one arrow shows
what gives check, or what protects the piece that does.

When the chat explains, it can draw arrows, write a note in the line, and show an earlier position. A tap on the board goes
back to the game. A move by hand always takes over from autoplay.

The chat app does all the listening and speaking, on the user's own plan. The page has no microphone and no voice, so there is
never a second voice, and the server needs no key.

Before the chat opens the game, it says that voice is recommended and asks if the user wants to start it. After a no, the chat
saves that in its own memory and opens the game directly from then on, and the start screen does not mention voice. The server
has no accounts, so it cannot remember this itself: it depends on the chat app's memory being on.

## Modes

| Mode | Plays the user's side | Plays the other side | The chat |
| --- | --- | --- | --- |
| Coach | user | engine | teaches |
| Against the chat (`versus`) | user | the chat | is the opponent |
| Together | user or the chat | engine | is the partner |
| Watch | engine | engine | comments |

```
coach <-> versus <-> together <-> watch    any change, at any time, and the moves stay
any mode except watch -> autoplay          the engine plays the user's side: some turns, until a goal, or to the end
autoplay -> the same mode                  a move by hand, a word to the chat, the end of its turns, its goal, or the end of the game
any mode -> practice -> the same game      what-if, puzzles, openings, own mistakes. The game waits
coach -> friend                            a friend joins with a code, and all engine help stops
```

## One truth

`match.js` is the whole game: whose turn it is, autoplay, undo, practice and review. It has no screen and no network. The server
runs one for each board in a chat, and the page runs the same file when there is no chat. Boards and assistants only ask for
changes, and get the new state back.

- `version` goes up when the position changes. A move can name the version that it was chosen for, and is refused if the game
  has moved on.
- Every change from a board has an id, so a repeated request counts once.
- `rev` goes up with any change, so a board only draws when there is something new.
- The board keeps a copy. After a server restart, it brings the match back.
- The user's own move shows at once, and goes back if the server refuses it.

## Tools for the assistant

| Tool | For |
| --- | --- |
| `chess_state` | Look, with the history if needed. In a text chat it can wait for news |
| `chess_move` | Play what the user said, or its own move, and get the answer of the engine |
| `chess_analyze` | The position, moves to try, the review, or the user's progress |
| `chess_show` | Ideas with reasons, dangers and a short note, and earlier positions for a review |
| `chess_autoplay` | Start, pause, resume or stop automatic play |
| `chess_control` | Start, undo, new game, mode, strength, coaching style, side, invitation |
| `chess_practice` | Puzzles, the puzzle of the day, own mistakes, openings, what-if |

Every answer has the same small state: ids, version, mode, roles, FEN, whose turn it is, last move, evaluation, best moves,
tactics, legal moves, status, and `events` since the assistant last heard. An event says what it was and who did it, so the
assistant can tell a move of the user from a move of the engine, or the end of the game. The long
explanation comes once, when the game opens.

No tool waits for the user, because a waiting call would keep a voice conversation silent. The exception is `chess_state` with
`wait`, for text chats. Five automatic moves fit in one answer. A longer run goes on by itself on the server.

## Calculation and explanation

The engine calculates and the chat explains. Stockfish 19 (the small network) gives scores, three best moves and the level of
play. `insight.js` finds loose pieces, forks, pins and material, and grades moves by how much they lower the chance to win.
The assistant gets these as facts, with the instruction to call a move strong, and never certainly the best: a quick search is
an estimate. The accuracy in the review is our own simple measure, and is not comparable with other sites.

Stockfish is GPL-3.0. It comes from npm and runs as a separate program that we talk to by text. None of its code is in this
repository. If it fails, the small engine in `bot.js` takes over. That one also plays the two easiest levels, because
Stockfish cannot play so weakly, and it is the engine of the page without a chat.

## What the brief asked for, and where it is

| Idea | State |
| --- | --- |
| Interactive coaching, what-if, review | done, through the chat |
| Evaluation bar, captured pieces, move list, settings on the board | built, and then removed for a board without controls. The chat has all of it |
| Training on own mistakes, puzzle of the day, opening trainer | done. The puzzles were made by `scripts/make-puzzles.js` and checked with Stockfish |
| Adaptive difficulty | done, in a simple way: one level up after a win, one down after a loss |
| Commentary | short remarks on the board, and the chat's own words when it is asked |
| Progress | results, accuracy, kinds of mistakes, solved puzzles. Only in this browser |
| Friends | works with a code, as an experiment |

## Limits

- Not tested in a real ChatGPT Voice conversation or with real chat apps by an automatic test. The browser tests use a stand-in.
- A page cannot start the voice conversation, so the start screen says where to find it.
- Without the chat there is no undo or hint, because the board has no controls. The page without a chat only plays.
- The chat cannot speak on its own accord. During autoplay the board shows remarks, and the chat talks when it is asked.
- Matches live in the server's memory. If the server restarts while no board is open, the match is lost. Friends need a server
  that stays awake, and one restart ends the link between their boards. Accounts and a database would solve both.
- Progress is lost when the browser or the chat app clears its storage.
- Moves by voice are understood in English words or chess notation. The chat can translate from other languages.
