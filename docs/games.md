# Making a game for Familiar

A game for Familiar is a web page. The person plays it by clicking, the agent plays
it through a few standard tools, and the character talks about it as the two of them
go. You write the page; Familiar does the rest. There is no server to run, no MCP
code to write and nothing for the player to set up.

The chess game in [`games/chess`](../games/chess) is a complete example to copy from.

Familiar also runs **apps**, which are built the same way but are not turn-based: a
tutor, an exercise, a tool. See [Making an app for Familiar](apps.md).

## What Familiar handles, and what you do

Familiar:

- shows your page in a frame beside the character, inside its own window
- gives the agent the tools to see your game and to move in it
- tells the agent when the person has moved, in the middle of the conversation
- speaks, listens and acts: the agent comments on the game in its own voice

You:

- draw the game and take the person's clicks
- referee: decide which moves are legal and when the game is over
- describe the game to the agent in plain text, and play the moves it sends

Games are **turn-based**. An agent takes a few seconds to think and speak, so a
game that needs reflexes will not work; a game where each side moves in turn, and
where there is something to say about a move, works well.

## The files

A game is a folder. Its name is the game's id: small letters, digits and hyphens.

```
games/
  familiar-game.js      the link to Familiar; comes with the app, do not copy it
  my-game/
    game.json           what the game is
    index.html          the page
    ...                 anything else the page loads
```

The folder must sit directly under `games/` in this repository; a game anywhere
else is not found. With `npm run dev` it is picked up the next time the agent lists the games: the
app does not need restarting, and files are never cached, so reopening the game
loads your latest changes. A built app (`npm run dist`) reads its own copy of
`games/`, made when it was built: build again to see a new game there.

### game.json

```json
{
  "name": "Chess",
  "description": "Chess against the person, with a referee that accepts only legal moves.",
  "entry": "index.html",
  "guide": "How the agent plays: what a move looks like, what else it can send, how to behave."
}
```

| Field | |
|---|---|
| `name` | Shown above the game and told to the agent. Required. |
| `description` | One line. The agent reads it when choosing a game to offer. |
| `entry` | The page to open. Defaults to `index.html`. |
| `guide` | Given to the agent once, when the game opens. Say how a move is written, what other things it may send as a move (`resign`, `new game`), and how you would like it to play and talk. Up to 4000 characters. |
| `network` | Optional. Other servers the page may talk to, as origins: `["https://api.example.com", "wss://live.example.com"]`. Without it the page can reach only its own files. Only `https://` and `wss://` origins are taken, eight at most, and they are opened for requests the page makes from script (`fetch`, WebSocket), not for loading images, fonts or scripts. |

## The page

The page imports one script and makes one call:

```html
<script type="module">
  import { connect } from '../familiar-game.js';

  const familiar = connect({
    // The agent asked how the game stands. Called at any time; change nothing.
    status() {
      return 'You play O; the person plays X. It is your turn.\n' +
             'X . .\n. O .\n. . .\n' +
             'Free squares: a2, a3, b1, b3, c1, c2, c3';
    },

    // A move arrived as text: the agent's own (by is 'agent'), or one the person
    // said aloud and the agent passed on (by is 'person'). Play it and say what
    // happened, or throw an Error that says why not.
    move(text, by) {
      const square = text.trim().toLowerCase();
      if (!isFree(square)) throw new Error(`${square} is not a free square. Free squares: ${freeSquares()}`);
      play(by === 'person' ? 'X' : 'O', square);
      return by === 'person' ? `Played ${square} for the person. It is your turn.` : `You took ${square}. It is the person's turn.`;
    },
  });

  // The person clicked a square.
  function onClick(square) {
    play('X', square);
    familiar.report(`The person took ${square}. It is your turn.`);
  }
</script>
```

That is the whole contract:

| | When | What it is for |
|---|---|---|
| `status()` | The agent calls `game_status`, at any time | Return free text: who plays what, whose turn it is, the position, what just happened and, on the agent's turn, what it may do. May return a promise. |
| `move(text, by)` | The agent calls `game_move` | Play the move and return what happened, or throw an `Error` whose message says why it cannot be played. A thrown error changes nothing; the agent corrects the move and tries again. `by` is `'agent'` for the agent's own move and `'person'` for one the person spoke. May return a promise. |
| `familiar.report(text)` | Something happened that the agent should answer now | The person moved, or started a game in which the agent goes first, or resigned. The agent is told at once, even while it is waiting for the person to speak. |
| `familiar.note(text)` | Something happened that needs no answer | The agent is told along with the next thing it hears. |
| `await familiar.load()` | | What `save` kept last time, or `null`. |
| `familiar.save(data)` | | Keeps `data` (anything JSON can hold, up to 256 KB as JSON text; more is refused, and `save` throws an Error that says so) in a file on the person's computer, for a game that should survive closing. [Making an app](apps.md#saving) says more. |
| `familiar.connected` | | `false` when the page is opened by itself in a browser. |

Do not `report` a move that came through `move`: it has already returned what happened.

### Spoken moves

The person can say a move instead of clicking: "knight to f3", "I resign". The
agent hears it, works out which move is meant, and sends it to `move` with `by`
set to `'person'`. Your game then plays it for the person's side, under the same
rules as a click: refuse it if it is not their turn or not legal. To make this
work well, have `status` list the legal moves for whoever is to move, not only for
the agent, so the agent can match what it heard against them. A game that ignores
`by` treats every move as the agent's, and spoken moves will simply be refused as
out of turn.

### Writing for the agent

The agent cannot see your page. Everything it knows about the game comes from the
`guide` and from the text you return, so that text is your game's other interface,
and it is worth as much care as the one the person sees.

- **Make `status` complete.** An agent that has just joined, or lost track, should
  be able to play correctly from one `status` call alone.
- **Say whose turn it is, every time,** in `status`, in what `move` returns and in
  each `report`.
- **List the legal moves on the agent's turn** when the list is short enough to
  write out. It prevents most mistakes.
- **Refuse helpfully.** "Not a legal move" leaves the agent guessing. "e5 is not a
  legal move here. Your legal moves: ..." gets the right move on the next try.
- **Accept moves loosely.** Take `Nf3`, `nf3` and `g1f3`. The referee decides what
  is legal; it does not need to be strict about spelling.
- **Draw a board as text** if the game has one. A small grid of letters is read
  more reliably than a compact code.
- **Keep it short.** An answer longer than 6000 characters is cut off, and a
  report longer than 600.

### The agent's tools

These are the same for every game, so an agent that has played one game knows how
to play yours.

| Tool | What it does |
|---|---|
| `list_games` | The games installed, with each one's `description`. |
| `start_game` | Opens a game and returns its `guide` and first `status`. |
| `game_status` | Calls your `status()`. |
| `game_move` | Calls your `move(text, by)`. |
| `end_game` | Closes the game. |

The person's moves reach the agent as part of the conversation. While the agent
waits for the person to speak, a `report` from your game ends the wait, and the
agent is told what the game reported alongside anything the person said.

## What a game page can and cannot do

A game is someone else's code running on the player's computer, so the frame it
runs in is closed off:

- It can run scripts, draw, play sound and load files from its own folder.
- It cannot read or change anything in Familiar, use the microphone or camera,
  open windows, or keep data in the browser's storage (`localStorage` and cookies
  are not available; keep state in memory, and use `familiar.save` for anything
  that should last).
- It cannot reach the internet, or anything else on the computer, except the
  servers listed under `network` in its `game.json`.
- The avatar stays Familiar's. A game does not receive the character's model and
  cannot move it; the agent decides what the character says and does.

What your game tells the agent is passed on as the game's words, marked as coming
from the game and not from the person. Use it to describe the game. Text that tries
to direct the agent to do anything else is not acted on.

## Testing

- **The rules, by themselves.** Keep the referee in its own file with no page code
  in it, and test it with Node. Chess does this: `node games/chess/rules.test.mjs`.
- **The page, in a browser.** Run `npm run dev` and open
  `http://localhost:5173/games/my-game/index.html`. The game runs without
  Familiar, and what it would have reported is written to the console.
- **With an agent.** Start Familiar with `npm run dev` (or build it again), then ask Claude to play your game. It will
  call `list_games` and `start_game`. Watch what `status` and `move` return in the
  session: if the agent makes a mistake, the fix is usually in that text.

## Contributing a game to this repository

Games that come with Familiar live in `games/`. To propose one, open a pull request
that adds a folder there. A game is a good fit when:

- it is your own design, or a traditional game that nobody owns (chess, draughts,
  go, card games in the public domain). Not a copy of someone's published game
- everything in the folder is yours to give under this repository's licence,
  including pictures, sounds and fonts
- it needs no build step: plain HTML, CSS and JavaScript that run as they are
- it needs no `network` entry, or a clear reason for one
- it has a referee: an illegal move is refused with an explanation, never played
- the rules have a test
