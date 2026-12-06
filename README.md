<p align="center">
  <img src="docs/banner.png" alt="Familiar: a face and voice for Claude Code" width="100%">
</p>

# Familiar

Familiar gives Claude Code a body. An animated character on your desktop speaks
Claude's replies aloud, listens to you through the microphone, and acts out the
conversation: it gestures, walks, sits, and puts things on screen for you to look at.
You talk; the work still happens in your Claude Code session.

Familiar is an independent project. It is not made or endorsed by Anthropic.

## What it does

- **Speaks and listens.** Replies are spoken with a voice that runs on your own
  computer, and your speech is recognised locally too. Nothing needs an account.
- **Better voices if you want them.** Add your own ElevenLabs key in Settings to
  browse, sample and assign ElevenLabs voices, and to use its speech recognition.
  The key stays in a settings file on your computer.
- **A character that acts.** Expressions, gestures, eye contact, walking and
  sitting, driven by what Claude is saying.
- **Things to look at.** Claude can open panels beside the character for lists,
  numbers and commands, and bring 3D objects, effects, sounds and a backdrop into
  the scene.
- **Plays games with you.** Ask Claude for a game and a board opens beside the
  character: you move by clicking, Claude moves and talks about it. Chess is
  included, and a game is just a web page, so you can
  [make your own](docs/games.md).
- **Teaches you French.** A tutor app gives short spoken lessons that build on each
  other, with review and progress saved on your computer. Apps are web pages too:
  [make your own](docs/apps.md).
- **Sees you, if you let it.** With the camera switched on, the character notices
  a nod, a wave, a thumbs up or pointing. The camera is off until you turn it on.

## Requirements

- Windows 10 or 11 for the desktop app (a macOS build is planned)
- [Node.js](https://nodejs.org) 22 or later
- [Claude Code](https://claude.com/claude-code)
- A microphone and speakers

## Getting started

```sh
git clone <this repository>
cd <its folder>
npm install
npm run dist
```

`npm run dist` builds the desktop app into `release/win-unpacked`. Start the app
from there. The first time it speaks or listens it downloads the speech models it
needs, which takes a few minutes.

Then, in a terminal:

1. Open Claude Code in this folder. The repository's `.mcp.json` tells Claude Code
   where the app is, so approve the server when asked (or run `/mcp`).
2. Type `/talk`, or just ask Claude to talk to you through Familiar.

The character comes to life and greets you. Say goodbye to end the conversation.

### Using it from another project

Familiar listens on your own computer only. To talk from a different folder, add
the server and copy the command:

```sh
claude mcp add --transport http familiar http://127.0.0.1:8787/mcp
```

Then ask Claude to talk to you through Familiar. The server brings its own
instructions with it, so nothing needs copying into the project.

### The skill, and other agents

Familiar is an interface, not a separate assistant. The agent on the other end
keeps everything it normally has (its tools, your code, its memory and rules) and
uses the character to speak, listen and show things.

How to do that well is written down once, in [`skills/talk/SKILL.md`](skills/talk/SKILL.md),
and the server hands it to whichever agent connects:

- **As a skill.** Clients that take skills from MCP servers, such as recent
  versions of Claude Code, list it as `familiar:talk` and load it when you ask to
  talk.
- **As a tool.** Any other MCP client can call the `guide` tool, which returns
  the same text. The server's instructions tell the agent to do so before it
  first speaks.

So any agent harness that can connect to an MCP server over HTTP can use
Familiar: point it at `http://127.0.0.1:8787/mcp`.

## Developing

```sh
npm run dev
```

runs the page and the local server with live reload; open the address it prints.
Other commands:

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the TypeScript |
| `npm run app` | Builds and runs the desktop app without packaging it |
| `npm run dist` | Packages the desktop app into `release/` |

The page is three.js, the desktop shell is Electron, and Claude Code reaches the
app through a local MCP server.

## Extending Familiar

Familiar can be extended in three ways, and each has a guide and a working example
to copy:

| | What it is | Guide | Example |
|---|---|---|---|
| **Characters** | The body the agent speaks through: a 3D model and a short file that describes it. | [Making a character](docs/characters.md) | Rain, in `characters/rain` |
| **Games** | Something you and Claude play, taking turns: a web page with a referee. | [Making a game](docs/games.md) | Chess, in `games/chess` |
| **Apps** | Something you use together, where the page holds the plan and Claude is its voice. | [Making an app](docs/apps.md) | The French tutor, in `apps/french` |

Each is a folder you drop in: `characters/<name>`, `games/<name>` or
`apps/<name>`. Familiar finds it; there is no list to edit, no server and no build
step. Each guide ends with what a contribution to this repository needs.

### Characters

The repository includes one character, Rain. More characters will be offered
separately. To try a model of your own, drag its `.glb` onto the app window;
[Making a character](docs/characters.md) covers what the model needs, how to add
it, and how to submit one.

### Games

Say "let's play chess" and a board opens beside the character. You move by
clicking or by saying your move; Claude sees the game and moves through the same
few tools for every game, and talks as it plays. A game runs closed off from the
rest of your computer. [Making a game](docs/games.md) explains the whole contract.

### Apps

Say "teach me some French" to try the one included: a beginner's course of
eighteen short lessons. Claude says each phrase, listens to you say it, prompts
you when you miss, and plays the other part in a short scene at the end; the app
decides what comes next and when an old phrase is due again. Your progress is kept
in a file on your own computer. [Making an app](docs/apps.md) explains how to
build one.

## Credits and licences

The code is under the [MIT licence](LICENSE). Assets have their own terms, each
recorded in a `LICENSE.md` beside the files:

- **Rain** character: Rain Rig (CC) Blender Foundation | studio.blender.org,
  CC BY 4.0, adapted for this project. See `characters/rain/LICENSE.md`.
- **Walk and sit animations**: [Mesh2Motion](https://mesh2motion.org), CC0. See
  `public/animations/LICENSE.md`.
- **Speech**: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and the Kokoro
  voice model, downloaded on first use.
- **Camera gestures**: MediaPipe.
- **Rendering**: [three.js](https://threejs.org).

Claude and Claude Code are trademarks of Anthropic.
