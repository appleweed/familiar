# Making an app for Familiar

An app is something the person and the agent use together inside Familiar's window:
a tutor, an exercise, a planner, a tool. It is a web page, like a
[game](games.md), and it is built the same way. The difference is in who leads. In
a game the two sides take turns. In an app the page holds the plan and the record,
and the agent is its voice and hands: it talks the person through what is on
screen, listens, judges, and tells the app what happened.

The French tutor in [`apps/french`](../apps/french) is a complete example to copy
from. This guide covers what is particular to apps. Read
[Making a game for Familiar](games.md) first: the files, the link to Familiar, the
closed frame the page runs in and how to test are the same, and are explained there.

## Why split the work this way

An agent is good at conversation: explaining, hearing an answer that is nearly
right, encouraging, playing a part. It is poor at being a record: it forgets across
sessions, and it will drift from a plan it has to carry in its head. A page is the
opposite. So:

| The app | The agent |
|---|---|
| holds the content and the order it comes in | says it, in its own words and voice |
| shows the person where they are | watches, listens and reacts with the character |
| decides what comes next | judges what the person said or did |
| keeps progress, on the person's computer | reports each outcome to the app |

The tutor follows this exactly. The course, the order of steps, the review schedule
and the saved progress are in the page. The agent never decides what to teach next;
it is told, one step at a time, and it does what only it can do: speak French,
hear the learner's attempt, and decide whether it was right.

## The files

An app is a folder directly under `apps/`. Its name is the app's id.

```
apps/
  familiar-app.js       the link to Familiar; comes with the app, do not copy it
  my-app/
    app.json            what the app is
    index.html          the page
    ...
```

`app.json` has the same fields as a game's `game.json`: `name`, `description`,
`entry`, `guide` and the optional `network`. An app can add one more:

| Field | |
|---|---|
| `language` | A language the person will speak in this app besides the one the conversation is in: `es`, `fr` or `it`. A tutor sets it to the language it teaches. |

Speech recognition that runs on the person's computer works out the language of
each phrase by itself, and a learner's single word, said with an accent, is easily
taken for English and written down as English words. With `language` set, each
phrase is heard as that language while the app is open: the person sees `Bonjour.`
written, not `On sure.` The agent is given the ordinary reading as well when it
differs, `Bonjour. (otherwise heard as: On sure.)`, and is told what that means;
your guide need not explain it.

From the moment the app opens, the second language is expected the whole time.
Your page knows better than anyone when it is really coming. Tell Familiar as each
step begins, and it listens for the second language only then, so an answer in the
conversation's language is heard and written as usual:

```js
familiar.expect('fr');   // the next thing they say should be French
familiar.expect(null);   // back to the conversation's language
```

The agent still gets both readings while the second language is expected, because
a learner may say "can we stop?" at any moment.

This is for speech recognition on the person's computer. The cloud recogniser
works the language out by itself and takes no notice of `language` or `expect`.
The model is a download of about 600 MB the first time it is wanted, unless the
build already includes it. A game may set `language` in its `game.json` and call
`expect` in the same way.

## The page

```html
<script type="module">
  import { connect } from '../familiar-app.js';

  const familiar = connect({
    // Where things stand, and what the agent should do about it. Called at any time.
    status() {
      return 'Card 3 of 10. On screen: the question "Capital of Peru?".\n' +
             'Answer: Lima.\n' +
             'Do: ask the question aloud. If they are right send "right", if not send "wrong".';
    },

    // The agent did something. Carry it out and say what comes next,
    // or throw an Error that says what would be accepted.
    action(text) {
      if (text === 'right') score++;
      else if (text !== 'wrong') throw new Error('Send "right" or "wrong".');
      nextCard();
      return this.status();
    },
  });

  // What was kept last time; null the first time.
  const saved = await familiar.load();

  // The person clicked something the agent should know about.
  skipButton.onclick = () => {
    nextCard();
    familiar.report('The person skipped the card. Carry on with the next one.');
  };

  // Keep progress whenever it changes.
  familiar.save({ score, card });
</script>
```

`status`, `report` and `note` work as they do for a game. `action(text)` is a game's
`move` under another name. Two calls are used more by apps than by games:

| | |
|---|---|
| `await familiar.load()` | What `save` kept last time, or `null` the first time. |
| `familiar.save(data)` | Keeps `data` for next time. Anything JSON can hold, up to 256 KB as JSON text. Each call replaces what was kept before. A save over the limit is refused: `save` throws an Error that says how big it was, nothing is kept, and the earlier save stays. |

### Saving

A page in Familiar cannot use the browser's own storage, so `save` and `load` are
how an app remembers anything. What is saved goes into one file per app, in an
`app-data` folder beside Familiar's settings, on the person's own computer. It is
theirs: it is plain JSON, it is not sent anywhere, and it survives updates to the
app.

- **Save often.** Save after every change that matters, not only at the end. The
  person may close the window half way through.
- **Expect anything from `load`.** The file may be from an older version of your
  app, or edited by hand. Read it defensively and fall back to a fresh start. The
  tutor's `readProgress` does this.
- **Never reuse an id.** If progress is stored against the ids of your content,
  changing an id orphans what was learned under it.

### Telling the agent what to do

In a game the agent knows its job: play. In an app it does not, until you tell it.
The agent's tools are `list_apps`, `open_app`, `app_status`, `app_action` and
`close_app`, and everything it knows about your app comes through them.

- **Use the `guide` for manner, and `status` for the moment.** The guide is read
  once, when the app opens: say who the agent is here, how it should speak, listen
  and correct, and how to use the character. `status` is read at every step: say
  what the person can see, what the answer is, and what to do and send next.
- **Answer every action with the next instruction.** Return from `action` what
  `status` would now say. The agent then needs one call a step, not two, and the
  session moves at the speed of conversation.
- **Say what is on screen.** The agent cannot see the page. "On screen: the English
  only" stops it reading out an answer the person is meant to recall.
- **Give the agent the judgment, and keep the bookkeeping.** Ask it for a verdict
  in a word (`right`, `wrong`, `next`) and work out the consequences yourself.
- **Use the whole character.** Familiar has a face, hands, a voice and panels
  beside it. Tell the agent in the guide to react with them, and hand it things to
  show: the tutor gives each lesson's grammar note to the agent to put in a panel
  with `show_panel`, which leaves the app's own screen for the exercise.
- **Refuse helpfully.** An action that does not fit should be refused with the
  list of what does.

## The French tutor as an example

| File | What it is |
|---|---|
| `app.json` | The name, the one-line description, and the guide: how to be a tutor. |
| `course.js` | The course and nothing else: units, lessons, phrases, notes, scenes. |
| `tutor.js` | How a lesson is put together and when a phrase returns for review. No page code, so it is tested with Node. |
| `tutor.test.mjs` | Checks the course for mistakes and the logic for the cases that matter. |
| `app.js` | The page: draws each step, takes clicks, saves, and writes the agent's instructions. |
| `index.html` | The markup and styles. |

A lesson is a list of steps. New phrases are met, then recalled from memory in a
different order with older phrases mixed in, then used in a short role-play. The
agent runs each step and reports `right`, `wrong`, `hint` or `next`. A phrase
answered correctly moves up one of five boxes and returns after a longer gap; a
miss sends it back to the first. Progress is saved after every answer.

To teach another language, copy the folder and change:

- `course.js`: the course itself. Each phrase keeps its target-language text in
  the field named `fr`, whatever the language, unless you rename it in `tutor.js`
  and `app.js` as well.
- `app.json`: `name`, `description`, `language` (`es` or `it`) and the `guide`,
  which speaks of French throughout.
- `app.js`: the language code in `SAY` and in `familiar.expect('fr')`, and the
  word "French" in the instructions it writes for the agent.

Familiar speaks and hears English, Spanish, French and Italian, so those are the
languages a tutor can teach today.

## Contributing an app to this repository

The same things apply as for [games](games.md#contributing-a-game-to-this-repository):
your own work, no build step, no `network` entry without a reason, and a test for
the logic. For an app, also:

- what it saves is small, readable JSON, and it copes with a missing or old file
- it works without the agent improvising the content: the page holds the plan
- its `guide` and `status` are enough for an agent that has never seen it
