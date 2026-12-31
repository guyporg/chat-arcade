# Spades: research and plan

Preview: `/preview/spades` on the server. It plays a real match with the rules in `engine.js`. The chat in it is pretended.

This folder has no `game.json` yet, so chat apps do not list the game. Adding that file is what turns the plan into a game.

## 1. The game we looked at: Spades Royale

Made by Beach Bum, in Ra'anana, Israel. Since 2021 Beach Bum belongs to the French company Voodoo.

### Players

| What | Number | How sure |
| --- | --- | --- |
| Downloads on Android, all time | about 6.4 million, and about 10,000 new ones a month | Good: AppBrain, 2026 |
| Ratings | 4.8 from 176,000 on the App Store in the US, 4.7 from about 275,000 on Google Play | Good: the stores |
| People who play each month | not published. One tracker says 41,000 on Android | Weak: AppGoblin |
| All games of Beach Bum together | more than 2 million players a month | Good, but from 2021 |

### Money

These are estimates by Sensor Tower, from its public pages. They are not from the company.

| When | iPhone, a month | Android, a month |
| --- | --- | --- |
| 2022 | $700,000 (February) | $600,000 (June), $500,000 (September) |
| August 2023 | $400,000 | |
| Latest page, no exact date (Android: about November 2025) | $200,000 | $200,000 |

Our sum: about $400,000 a month now, or near $5 million a year, down from more than $1 million a month in 2022. AppGoblin says less than
$10,000 a month for Android, which does not fit with the rest, so the true number is uncertain. The whole company had $70 million in
revenue in the year before Voodoo bought it.

### People

Nobody publishes the size of the Spades Royale team. Beach Bum had about 150 employees in 2021, and Wikipedia says 264 in 2026, for at
least six games. A team of 20 to 50 for this game is our guess, not a fact.

### How it works

- Four players in two teams, alone against three, or two players. Live opponents and chat.
- Players pay coins to sit at a table. Coins come from daily and hourly gifts, or from the shop: $0.99 to $99.99.
- Around the cards: levels, gems, daily rewards, sticker collections, avatars, card decks to unlock, season events.
- Players like the matches and the daily habit. They complain about ads, pop-ups, crashes in the middle of a match that cost coins,
  and a feeling that cards or bots are unfair.

### Could we play it?

No. It is an app for phones. The old browser version on now.gg is gone: its link opens another app. We studied the store pages, the
official screenshots and the reviews, and not the game itself.

### What it means for us

| They | We |
| --- | --- |
| Coins, a shop and ads | No coins, no shop, no ads |
| A screen full of offers | A table, and one line of words |
| A stranger as partner, who may leave | The chat as partner: it stays, and explains |
| Players do not trust the deal | The code of the deal is open, and computer players only see their own cards |
| Install, account | Say "let's play spades" |

We take the rules, which belong to nobody. We do not take the name, the pictures or the look.

## 2. Our game

**Spades with the chat as your partner.** Sit down, say your bid, play your cards. The partner talks, teaches and plays fair.

### Rules in the first version

- Four players, two teams, 13 cards each. Spades always win.
- Everybody bids 0 to 13 tricks. The bids of a team are added.
- Follow suit. Spades may not lead until one was played, or until a player has nothing else.
- A bid that is made gives 10 points for each trick, and 1 for each extra trick, which is a bag. A missed bid costs 10 for each trick.
- Ten bags cost 100 points.
- Nil, a bid of zero: 100 points when it works, minus 100 when not. Tricks of a failed nil are bags and do not help the partner.
- A match goes to 250 points, about five rounds. The chat can change it to 500.

Later: blind nil, jokers, alone against three, two players.

### Screens

The user sees only the table and one line. The other pages open when the user asks for them, or when the chat suggests them.

| Screen | What it does | How it opens |
| --- | --- | --- |
| Start | One button, after the chat asked about voice | "Let's play spades" |
| Bid | Big numbers from nil to 7. Higher ones by voice | every round |
| Play | Cards in two rows on a phone, so they are easy to touch. Cards that are not allowed are darker | every round |
| Round score | A small table for both teams | after a round |
| Result | Who won, and Play again | after a match |
| Today's hand | The same cards for everyone, once a day | "Give me today's hand" |
| Friends | A code. Every friend plays in their own chat | "Invite a friend" |
| Progress | Bids made, nils made, bags, and one thing to practise | "How do I play?" |
| Tables | Three free looks | "Use the blue table" |

### Ideas that only a chat can do

1. **Partner and coach.** Before a bid: "How much should I bid?" After a round: "What should I have done?"
2. **The coach never cheats.** For a hint it uses the user's own cards and what was played. It never uses the partner's hand.
3. **Voice.** "I bid four." "Play the queen of hearts."
4. **Characters.** Ada is careful and Max takes risks. The chat gives them a short voice, and never slows the game.
5. **Practise one thing.** Ten hands about nil, or about counting spades.
6. **Memory help.** For older players: "Which spades are gone?"

### How it is built

- `engine.js`: rules, score and computer players. Done, and tested with 300 full matches.
- `match.js`: one match on the server, as in chess: versions, safe repeats, and the board brings a match back after a restart.
- `server.js`: tools `spades_state`, `spades_bid`, `spades_play`, `spades_hint`, `spades_control`, and later `spades_table` for friends.
- `game.js` and `style.css`: the table, from this preview.
- Computer players play the other seats at once, so voice never waits. The chat does not play them itself: it would be slow and cost
  the user messages.
- Hands of other seats stay on the server. The chat gets only what the user may know.

## 3. Steps

| Step | Result |
| --- | --- |
| 1. Preview | This page. Done |
| 2. First version | A full match in the chat against computer players, by hand and by voice |
| 3. Coach | Hints, a look back, practice, stronger computer players |
| 4. Today's hand and progress | Needs a place to save: the chat's memory or the page first, a database later |
| 5. Friends | Codes, and people in the other seats. Needs a server that does not sleep |

### Risks

- **The free server sleeps and forgets.** Fine for steps 2 and 3. Steps 4 and 5 need more.
- **Friends** need rules for people who leave: a computer player takes the seat after a minute.
- **Rules at home differ.** The chat asks only if the user mentions other rules.
- **Money:** if this should earn something one day, sell extra practice or private tables, and never coins or luck. Store apps with
  simulated gambling get a teen rating.

### Questions for you

1. 250 points or 500 for a normal match? The plan says 250.
2. Should the partner be the chat by name, or a character?
3. After step 2, what first: the coach, or friends?

## Sources

Read on 25 December 2026.

- Downloads: https://www.appbrain.com/app/spades-royale/com.bbumgames.spadesroyale
- iPhone estimates: https://app.sensortower.com/ios/us/beach-bum-ltd/app/spades-royale-play-card-games/1253406625/ (and other versions of the page)
- Android estimates: https://app.sensortower.com/overview/com.bbumgames.spadesroyale?country=US (and other versions of the page)
- Players each month: https://appgoblin.info/apps/com.bbumgames.spadesroyale
- Store page, prices and reviews: https://apps.apple.com/us/app/spades-royale/id1253406625
- Company, 2021: https://techcrunch.com/2021/09/30/mobile-gaming-company-voodoo-acquires-beach-bum
  and https://www.calcalistech.com/ctech/articles/0,7340,L-3918697,00.html
- Company today: https://en.wikipedia.org/wiki/Beach_Bum_Ltd. and https://www.bbumgames.com/about-us
- Rules: https://www.pagat.com/boston/spades.html and https://worldofcardgames.com/how-to-play-spades
