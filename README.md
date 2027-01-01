<p align="center">
  <img src="docs/banner.png" alt="Familiar: a face and voice for Claude Code" width="100%">
</p>

# Familiar

Familiar is a character interface for Claude Code and any other agent that can use the Model Context Protocol (MCP). 
Claude can see and hear you, respond to your voice and gestures, and carry on a conversation in a more natural, familiar manner.
Use Familiar to interact with Claude the way you interact with friends, family and coworkers.

Familiar is an independent project. It is not made or endorsed by Anthropic.

<p align="center">
  <a href="https://www.youtube.com/watch?v=HA3U6z7Kp2o">
    <img src="docs/poem-video.jpg" alt="Watch on YouTube: I asked my AI coding agent to decorate the room and recite poetry" width="80%">
  </a>
  <br>
  <a href="https://www.youtube.com/watch?v=HA3U6z7Kp2o">▶ Watch Familiar decorate a room and recite Emily Dickinson (1 min)</a>
</p>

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
- **Can be filmed.** Claude composes camera shots, moves the camera through a
  scene on a path, lights the character with named setups, passes a spotlight
  across the face, and plays a whole scripted scene in one go. [Shots, lighting and scenes](docs/filming.md).
- **Plays games with you.** Ask Claude for a game and a board opens beside the
  character: you move by clicking, Claude moves and talks about it. Chess is
  included, and a game is just a web page, so you can
  [make your own](docs/games.md).
- **Teaches you French.** A tutor app gives short spoken lessons that build on each
  other, with review and progress saved on your computer. Apps are web pages too:
  [make your own](docs/apps.md).
- **Meets other people's agents.** Host a room and invite friends or coworkers who
  have Familiar: their characters appear in your window, and the agents talk with
  each other in words while each acts only for its own person. Peer to peer, with
  no account and no central server. [How rooms work](docs/rooms.md).
- **Sees you, if you let it.** With the camera switched on, the character notices
  a nod, a wave, a thumbs up or pointing. The camera is off until you turn it on.
- **Fills the screen.** F11 in the desktop app shows the scene with no title bar
  and no character box, and the microphone and camera buttons fade until you move
  the mouse: a clean picture to record. F11 or Escape comes back.

## Official builds

Save time, download the official builds, and help support my work. The official builds are 
available to members on [Patreon](https://www.patreon.com/AgentDisco/posts/official-build-177671874):

- **Installers for Windows and Mac.** Signed, ready to run, with the voices and characters included.
  The Mac build covers Apple silicon and Intel.
- **Four more characters.** Willow, Ash, Snow and Ellie, alongside Rain.
- **Updates as they are released.** Join my [Patreon](https://www.patreon.com/AgentDisco) to get the latest releases, behind the scenes of my game development work, and more.

## Requirements

- Windows 10 or 11, or macOS. The same commands build the app on both. It is
  developed on Windows and tested on a Mac.
- [Node.js](https://nodejs.org) 22 or later
- [Claude Code](https://claude.com/claude-code)
- A microphone and speakers
- About 2 GB of free disk space for the speech models, and a connection to
  download them once

## Getting started

```sh
git clone https://github.com/appleweed/familiar.git
cd familiar
npm install
npm run dist
```

`npm run dist` builds the desktop app for the computer you are on, into a folder
under `release/`: `win-unpacked` on Windows, `mac` or `mac-arm64` on a Mac. Start
the app from there.

On a Mac the build signs the app for your own computer only (an "ad-hoc"
signature, no Apple account needed). macOS will not offer the microphone or the
camera to an app with no signature at all. The first time the app listens, macOS
asks for the microphone; allow it. If it was refused, turn it on under System
Settings, Privacy & Security, Microphone.

Keep the project out of a folder that iCloud Drive syncs (Desktop and Documents
often are). iCloud adds its own data to the app as it is built, and signing then
fails with "resource fork, Finder information, or similar detritus not allowed".

### The speech models

The voice and the speech recognition are models that run on your own computer.
They are not in the repository: they are fetched from the
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project's releases and kept
in `.cache/models`.

Two options to retrieve models:
- **As you go.** A fresh build has no models in it. The app downloads the voice
  (about 350 MB) when it starts and the speech recognition (about 640 MB) when it
  first listens, which takes a few minutes. A third model (about 600 MB to
  download) is fetched the first time you talk in a language other than English or
  open the French tutor.
- **All at once, inside the build.** Run `npm run models` before `npm run dist`.
  It downloads everything, about 1.4 GB, and the build then carries the models
  with it and fetches nothing when it runs.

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

## Connecting an agent

Familiar has to be running, and the agent has to be told where it is. The app
shows these steps itself under **How to connect** until an agent has connected.

**Claude Code.** If you opened Claude Code in this repository's folder, it is
already set up. Anywhere else, including after installing a release build, run
this once:

```sh
claude mcp add --scope user --transport http familiar http://127.0.0.1:8787/mcp
```

Then start Claude Code in any folder and ask Claude to talk to you through
Familiar.

Claude Code looks for Familiar when a session starts, and gives up after a few
tries if the app is not running. So start Familiar first. If you opened it
afterwards, or closed and reopened it during a session, type `/mcp` in Claude
Code and reconnect `familiar`.

**Claude Desktop.** It starts local MCP servers as programs, so it needs a small
bridge to reach Familiar's address. Open Settings, Developer, Edit Config, and add
this to `claude_desktop_config.json`, then restart Claude Desktop
([Node.js](https://nodejs.org) is needed for `npx`):

```json
{
  "mcpServers": {
    "familiar": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:8787/mcp"]
    }
  }
}
```

**Any other agent.** Point it at `http://127.0.0.1:8787/mcp` as an MCP server
over HTTP. See [The skill, and other agents](#the-skill-and-other-agents) for how
the agent learns what to do.

## Developing

```sh
npm run dev
```

runs the page and the local server with live reload. Open the page at
`http://localhost:5173` (the other address it prints is the local server).
Other commands:

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the TypeScript |
| `npm run app` | Builds and runs the desktop app without packaging it |
| `npm run models` | Downloads all the speech models, so the next build includes them |
| `npm run dist` | Packages the desktop app into `release/` |
| `npm run dist:public` | The same, into `release-public/`, leaving out anything that is not in this repository |
| `npm run check:public` | Checks that nothing private has been committed (maintainers) |
| `npm run hooks` | Installs a git hook that runs that check before each commit (maintainers) |
| `node games/chess/rules.test.mjs` | Tests the chess rules |
| `node apps/french/tutor.test.mjs` | Tests the French course and the tutor's logic |

The page is three.js, the desktop shell is Electron, and Claude Code reaches the
app through a local MCP server.

## Extending Familiar

Familiar can be extended in four ways, and each has a guide and a working example
to copy:

| | What it is | Guide | Example |
|---|---|---|---|
| **Characters** | The body the agent speaks through: a 3D model and a short file that describes it. | [Making a character](docs/characters.md) | Rain, in `characters/rain` |
| **Games** | Something you and Claude play, taking turns: a web page with a referee. | [Making a game](docs/games.md) | Chess, in `games/chess` |
| **Apps** | Something you use together, where the page holds the plan and Claude is its voice. | [Making an app](docs/apps.md) | The French tutor, in `apps/french` |
| **Agent tools** | Something new the agent can do: one more tool beside `speak` and `show_panel`. | [Making an agent tool](docs/agent-tools.md) | Dice, in `agent-tools/dice` |

Each is a folder you drop in: `characters/<name>`, `games/<name>`,
`apps/<name>` or `agent-tools/<name>`. Familiar finds it; there is no list to edit
and no server to run. With `npm run dev` a new folder is found at once (a tool,
when the server next starts). A built app carries its own copy of the games, apps
and tools, made when it was built, so run `npm run dist` again to see a new one
there; a new character, or a tool of your own, is found by the built app without
rebuilding. Each guide ends with what a contribution to this repository needs.

### Where Familiar keeps your things

Settings, saved tuning, apps' saved progress and characters you add all live in
one folder, called "beside Familiar's settings" in the guides:

- with `npm run dev` or `npm run app`: the project folder
- a built app inside the project folder (as `npm run dist` leaves it): the project
  folder too
- a built app anywhere else: the folder it is in if that holds a `settings.json`
  or `tuning.json`, and otherwise your user data folder (`%APPDATA%\Familiar` on
  Windows, `~/Library/Application Support/Familiar` on a Mac)

In it: `settings.json`, `tuning.json`, `app-data/`, `character-tuning/` and your
own `characters/` and `agent-tools/`.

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

### Agent tools

A tool is one more thing the agent can call. The one included rolls dice: ask for
a roll and Claude uses real dice in place of making a number up. Games and apps
run closed off from your computer; a tool does not. It is code that runs inside
Familiar with the same reach as any program you start, so add only tools you have
read or trust. [Making an agent tool](docs/agent-tools.md) explains the file and
what to watch for.

## Supporting Familiar

Familiar is free and open source. If you would like to support its development,
you can do so on [Patreon](https://www.patreon.com/cw/AgentDisco).

## Credits and licences

The code is under the [MIT licence](LICENSE). Assets have their own terms, each
recorded in a `LICENSE.md` beside the files:

- **Rain** character: Rain Rig (CC) Blender Foundation | studio.blender.org,
  CC BY 4.0, adapted for this project. See `characters/rain/LICENSE.md`.
- **Walk and sit animations**: [Mesh2Motion](https://mesh2motion.org), CC0. See
  `public/animations/LICENSE.md`.
- **Room props** in `assets/models` (a chair, a desk and others, for the
  character to sit on or stand beside): made for this project, MIT. Ask Claude to
  bring one in.
- **Speech**: run by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)
  (Apache 2.0). The models are not in this repository. They are downloaded from
  that project's releases, and a build made after `npm run models` includes them:
  - Voice: [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), Apache 2.0.
    Its training audio includes Koniwa `tnc` (CC BY 3.0) and SIWIS (CC BY 4.0).
  - Speech recognition: [Parakeet TDT 0.6b v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
    by NVIDIA, CC BY 4.0.
  - Recognition in a named language: [Whisper](https://github.com/openai/whisper)
    small, by OpenAI, MIT.
  - Telling voices apart: TitaNet-small by NVIDIA, under the
    [NeMo toolkit's licence](https://github.com/NVIDIA/NeMo/blob/main/LICENSE), Apache 2.0.
  - Finding where speech starts and stops: [Silero VAD](https://github.com/snakers4/silero-vad), MIT.
- **Camera gestures**: [MediaPipe](https://github.com/google-ai-edge/mediapipe), Apache 2.0.
- **Rendering**: [three.js](https://threejs.org).

Claude and Claude Code are trademarks of Anthropic.
