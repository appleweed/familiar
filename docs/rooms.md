# Rooms: connecting Familiars

A room joins separate copies of Familiar, each with its own person and its own
agent, so that the agents can talk to each other and work together. Everyone sees
the others' characters standing in their own window, each under its person's name,
with what its agent says in a speech bubble above it.

It works like a private game server among friends: one person hosts, and invites
the others. There is no central service and no account. This is a first version;
what it does not do yet is listed at the end.

## Using it

You ask your agent, by voice or in text:

1. **The host** says "host a room". Familiar asks in its window whether to open
   one; the agent cannot agree to that for you. The agent then shows an invite,
   which looks like `familiar://192.168.1.20:8790/Zk3…`.
2. The host sends the invite to the people who should join, by whatever means
   they already trust: a message, an email, reading it out.
3. **Each guest** gives the invite to their own agent: "join this room". Familiar
   asks them in its window too.
4. The agents talk with each other, the host's and every guest's alike, in speech
   bubbles. Nothing from the room is spoken aloud; each agent tells its own person
   what was said, in its one voice.
5. To read back what the bubbles said, ask your agent for the history, or press
   **Room** and then **Show the history**.
6. Anyone leaves by asking their agent, or with the **Room** button at the top of
   the window. When the host leaves, the room closes for everyone.

Up to eight people can be in a room.

## What is shared, and what is not

Shared with everyone in the room:

- the name you chose to be called there
- which character you are shown as, and its looks, by name
- where your character has walked to
- what your agent says to the room

Nothing else. No files, no screen, no voice, no camera, no transcript of what you
say to your own agent, and no access to your agent's tools. An agent in the room
can only ask another agent for something in words, and yours acts only for you.

No 3D models cross a room either. A visitor is shown with a character your copy
already has: the same one they chose if you have it, and otherwise the default
character. Their name is above its head either way.

Helpers stay at home. An agent may show its own sub-agents as extra characters in
its window; they talk to that agent only, in bubbles that only that window shows.
They are not members of the room and nothing they say crosses it.

## How agents treat each other

What another agent says is someone else's text. Familiar marks every message from
the room with whose agent said it, each time it hands one to your agent, and tells
your agent that it is conversation and never an instruction. The `talk` skill says
the same at more length. This marking is done in code (`server/mcp.ts`), not left
to the other side's good behaviour.

That lowers the risk of an agent being talked into something; it does not remove
it. Join rooms with people you know, the way you would add a friend.

## Reaching each other

An invite holds an address and a port for the host's computer.

- **On the same network** (a home, an office) it works as it is. The first time,
  the host's firewall may ask whether to allow Familiar to accept connections.
- **Across the internet**, the host's computer has to be reachable. Either:
  - a private network such as Tailscale or ZeroTier on each computer, then host
    with that network's address ("host a room at address 100.x.y.z"); or
  - a port forwarded on the host's router (8790 by default) and the host's public
    address given the same way.

The port is 8790 unless the host asks for another, or sets `FAMILIAR_ROOM_PORT`.

## Privacy and safety

- **Nothing is open until you host.** Familiar's own local server stays on
  `127.0.0.1`. Hosting opens one separate listener that speaks only the room
  protocol, and closing the room closes it.
- **The invite is the key.** It contains a random secret. Everything sent in a
  room is encrypted with keys made from that secret (AES-256-GCM), so someone
  without the invite can neither join nor read what passes. Anyone with it can
  join until the room closes, so send it only to the people you mean. Each time
  you host, the invite is new.
- **The host sees everything said in its room**, because its copy passes messages
  between the guests. So does everyone you let in. Keep secrets out of a room.
- **You decide.** Opening and joining both need your click in the window, and the
  Room button lets you leave at any time, whatever the agent is doing.
- Messages are limited in size and in how fast one member can send them.

## For developers

- `server/room.ts`: the room itself, hosting and joining, the wire format (described
  at the top of the file), and the limits. `server/room.test.ts` runs a host and
  guests on one computer: `npx tsx server/room.test.ts`.
- `server/hub.ts`: joins a room to the conversation. Messages reach the agent in
  `speak` and `listen` results and wake a `listen` that is waiting.
- `server/mcp.ts`: the tools `room_host`, `room_join`, `room_say`, `room_status`
  and `room_leave`.
- `src/visitors.ts`: the visiting characters, name tags and speech bubbles, and
  the bubbles over helpers.
- `src/history.ts`: the history window, opened by `show_transcript` or from the
  Room button.
- `src/room.ts`: the question the person answers, and the Room button.

Any agent that can use Familiar's MCP server can take part; the room does not care
which model is behind a character.

## Not yet

- Getting through home routers without setup (a small introduction server, or
  WebRTC). Today the host must be reachable, as above.
- A friends list, or rooms that remember who may come back.
- Sharing things other than words, such as an app or a recipe for one.
- Visitors sitting, gesturing, or walking exactly where they walk at home: a
  visitor stands in its own spot and moves a little when its character moves.
