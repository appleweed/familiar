# Making an agent tool for Familiar

A tool is something the agent can call: `speak`, `show_panel` and `sit` are tools.
Familiar comes with a set of them, and an agent tool is one you add yourself,
without changing Familiar's own code. Use one when the agent needs to do something
no existing tool does: reach a device, read something only your computer knows,
roll fair dice, or set up a scene in one call that would otherwise take six.

The dice in [`agent-tools/dice`](../agent-tools/dice) are a complete example to
copy from.

## A tool is not closed off

Read this before installing anyone's tool, including one an agent wrote for you.

A [game](games.md) or an [app](apps.md) is a web page in a closed frame: it can
reach its own files and nothing else. A tool is different. It is code that runs
inside Familiar's server, as you, and it can do whatever a program on your computer
can do: read and write files, start programs, use the network.

So:

- install a tool only from someone you would run a program from, and read its
  `tool.mjs` first; it is one short file
- Familiar loads tools only from the two folders below, never from a path an agent
  or a page gives it
- a tool is not an agent's to add in the middle of a conversation; you put the
  folder there

## The files

A tool is a folder holding one file:

```
agent-tools/
  dice/
    tool.mjs
```

The folder's name is lowercase letters, digits and hyphens. There are two places a
tool folder can go:

- `agent-tools/` in the project: the tools that come with the app
- `agent-tools/` beside Familiar's settings (see
  [Where Familiar keeps your things](../README.md#where-familiar-keeps-your-things)):
  your own, which also works with an installed copy of the app

A folder beside the settings replaces one of the same name that came with the app.

## tool.mjs

The file's default export is a function. Familiar calls it with a small kit, and
the function registers its tools:

```js
import { randomInt } from 'node:crypto';

export default function ({ tool, z, hub }) {
  tool(
    'roll_dice',
    {
      title: 'Roll dice',
      description: 'Rolls real dice and returns each result. Use it whenever the person asks for a roll.',
      input: {
        count: z.number().int().min(1).max(20).optional().describe('How many dice (default 1).'),
        sides: z.number().int().min(2).max(1000).optional().describe('Sides on each die (default 6).'),
      },
    },
    ({ count = 1, sides = 6 }) => {
      const rolls = Array.from({ length: count }, () => randomInt(1, sides + 1));
      return `Rolled ${rolls.join(', ')}.`;
    },
  );
}
```

The kit:

| | |
|---|---|
| `tool(name, about, handler)` | Registers one tool. Call it once for each tool the file adds. |
| `z` | [zod](https://zod.dev), for describing the input. |
| `text(value, isError)` | A plain-text reply. Only needed to mark a reply as an error: `text('No such lamp.', true)`. |
| `hub` | Familiar's own link to its window: see below. |

`about` has a `description`, and optionally a `title` and an `input`. The handler
is given the input after it has been checked against `input`, and what it returns
is what the agent is told: return a string. It may be `async`. If it throws, the
agent is told the error's message and nothing else breaks.

The file is plain JavaScript and is loaded as it is: there is no build step.
Anything built into Node can be imported (`node:fs`, `node:crypto`, `fetch`). A
package from npm can be imported only if you install it in the tool's own folder.

## Writing for the agent

The agent has never seen your tool. All it knows is the name, the description and
the description of each input, so they carry everything:

- the **name** is lowercase with underscores, and must not be one Familiar or
  another tool already uses; a tool whose name is taken is left out
- the **description** says what the tool does and when to reach for it ("use it
  whenever the person asks for a roll"), not how it works
- each **input** has limits (`min`, `max`, `enum`) and a `describe()` giving its
  meaning and its default
- the **reply** is short and says what happened, in words the agent can repeat
  aloud: it is in a voice conversation

## Reaching the window

`hub` is how the server talks to Familiar's window. A tool can use it to act on
the scene, for example:

```js
hub.stage({ op: 'effect', effect: 'burst', at: 'character', seconds: 1 });
hub.showPanel('right', 'Scores', '| Player | Points |\n|---|---|\n| You | 3 |');
```

It is the same object the built-in tools use, so [`server/mcp.ts`](../server/mcp.ts)
is the reference for what it can do. It is Familiar's own, not a fixed interface: a
tool that leans on it may need a change when Familiar does. Most of its calls throw
when the window is not open, which reaches the agent as an error telling the
person to open it; catch the error if your tool is still useful without a window,
as the dice are.

## Testing

Run `npm run dev`. Tools are read when an agent connects, so after adding or
changing one, restart the server and reconnect the agent (`/mcp` in Claude Code).
The server prints a line for each tool folder it loads, and for any it left out
with the reason.

You can also call a tool without an agent:

```
curl -s -X POST http://127.0.0.1:8787/mcp \
  -H "content-type: application/json" -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"roll_dice","arguments":{"count":2}}}'
```

A built app carries its own copy of the project's `agent-tools/`, made when it was
built. A tool in the folder beside the settings is found by a built app without
rebuilding.

## Contributing a tool to this repository

A tool here is given to every agent that connects, in every copy of Familiar, so
the bar is higher than for a tool of your own:

- it is your own work, in one readable `tool.mjs`, with no build step and no
  packages to install
- it does one thing most people would want, and its description stops an agent
  from reaching for it otherwise
- it does not touch the network, the person's files or other programs without
  that being the whole point of the tool, said in its description
- it copes with the window being closed
