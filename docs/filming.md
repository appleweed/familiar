# Shots, lighting and scenes

Familiar can be filmed like a small stage: the agent chooses the camera shot, lights the
character, passes a spotlight across the face, and plays a whole scripted scene in one go. This
page is for the person asking for a take and for the agent making one. Every tool's own
description has the exact arguments.

Press F11 before recording: the window fills the screen with no title bar and no buttons.

## The four tools

| Tool | What it does |
| --- | --- |
| `set_camera` | Chooses or composes the shot, and times the move to it. |
| `set_lighting` | Lights the character from a named setup, or by placing the lamps. |
| `sweep_light` | Passes a narrow spotlight across the face. |
| `perform` | Plays a list of lines straight through, each with its own camera move, lighting and spotlight. |

## The camera

`close` and `wide` move by themselves: `close` frames the speaker for talking, `wide` shows the
whole room. Any other shot is composed from:

- `on`: what it looks at. `me` (the speaking character), `room`, another character, or an object.
- `framing`: `face`, `close` (to the waist), `waist` (to the hips, with room for the hands) or `full`.
- `angle_degrees`: where the camera stands, round the subject from its front. 0 is straight on,
  positive is toward the viewer's right, 90 is a profile, 180 is from behind.
- `tilt_degrees`: how far above level the camera is, looking down. Negative looks up.
- `zoom` and `raise`: move in or out, and move the middle of the picture up or down in metres.
- `seconds`: how long the move takes. 0 is a cut. A timed move eases in and out over its whole
  length, so a move as long as the line glides through the line.

A composed shot holds until another is asked for. `save_as` keeps it under a name, and `shot`
with that name brings it back in any later session.

## The lighting

Four far-away lamps light the character: `key` (the main light, and the one that casts
shadows), `fill` (lightens the shadows), and `rim` and `kicker` (edges from behind). Each has a
colour, a strength, an angle round the character from the front (positive toward the viewer's
right) and a height above level. With them go the room's even light, the exposure, the softness
of the floor shadow, and the colour behind the character.

Two setups come with the app:

- `studio`: bright and even, for talking. The app opens in it.
- `intimate`: a film close-up. A warm key well round to one side, very little fill, a cool edge
  from behind and a dark room, so the face has a lit side and a shaded one.

To make another, name a setup to start from and change only what differs, then `save_as`. The
lights fade from one setup to the next over `seconds`. Saved setups, and the one in use, are
remembered between sessions in `lighting.json`.

Two things worth knowing:

- The lamps stay where they are when the camera moves. A shot from the side away from the key
  shows the shaded cheek. For a scene that should flatter throughout, keep the camera on the
  key's side and vary the distance, not the side.
- The classic dramatic face is a key about 45 degrees round and 35 up with a fill a quarter as
  strong. A fill half as strong is softer.

## The travelling spotlight

`sweep_light` moves a lamp round the character from `from_degrees` to `to_degrees` over
`seconds`, and the beam crosses the face as it goes: dark, lit from one edge, lit whole, dark
again. It fades up as it sets off and away as it arrives. With `stay` it holds at the end as a
spotlight on the face until another sweep, or `off`. It shows best over a dark setup such as
`intimate`, and in a `face` shot. It returns at once, so the line is spoken while it travels.

## A whole scene

Separate `speak` and `set_camera` calls leave a gap between lines while the agent thinks, and
the thinking balloon can appear in it. `perform` takes the scene whole and the app plays it
without those gaps. Each line can carry:

- `expression` and `gesture`, as `speak` takes them;
- `cut_to`: a shot to cut to before the line, as the start of its move;
- `camera`: a move that begins with the line;
- `lighting`: a named setup to fade to;
- `sweep`: a spotlight that sets off with the line;
- `pause_after`: seconds of silence before the next line.

Shots and lighting names are checked before the first word, so a scene does not stop half way.
If the person speaks over it, it stops and the agent is told how far it got.

An example, in the `intimate` setup, with a saved face shot called `closeup`:

```json
{
  "beats": [
    {
      "text": "First line, as the camera moves in.",
      "cut_to": { "on": "me", "framing": "waist", "angle_degrees": 35 },
      "camera": { "on": "me", "framing": "close", "angle_degrees": 22, "seconds": 9 }
    },
    {
      "text": "The line the light passes over.",
      "expression": "concerned",
      "camera": { "shot": "closeup", "seconds": 5 },
      "sweep": { "from_degrees": 70, "to_degrees": -70, "seconds": 9 }
    },
    { "text": "The last line.", "pause_after": 1 }
  ],
  "wait_for_reply": false
}
```

A scene longer than about half a minute should set `wait_for_reply` to false and be followed by
`listen`: otherwise the one call lasts for the scene and the wait for an answer together, which
can be longer than the agent's client allows a tool call to take.

## Fine adjustments

`tune` changes numbers on the running page and saves them. For filming, the useful ones are
`key_light`, `fill_light`, `rim_light`, `room_light` and `exposure`, which multiply whatever
setup is on, and for the face `expression_strength`, `upper_face_strength` (brows and eye
shapes) and `eye_acting` (how much the eyes narrow, widen and drop away through a line).
