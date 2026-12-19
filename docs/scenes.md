# Scenes

A scene is a whole place for the characters to be in and walk around: rooms, corridors, a street,
furniture, lamps. It is one `.glb` file, laid out in a 3D tool such as Blender and opened by the
agent with `show_scene`. Single objects still come in with `show_object`; a scene is for when
there are walls to walk round.

## Making one

- Work in metres, with the floor at height zero. In Blender, `-Y` is toward the viewer.
- Lay it out however you like: one mesh or hundreds of pieces. Pieces that share a mesh stay cheap.
- Leave ceilings out. The camera looks in from above head height, and a ceiling would be in the way.
- Export as glTF binary (`.glb`) with lights ("Punctual Lights") turned on.

Nothing has to be said about where characters can walk. When the scene opens, Familiar reads it
off the geometry:

- **Floor** is any roughly level surface between 0.6 m below and 0.35 m above height zero.
- **In the way** is anything between 0.35 m and 1.75 m above the floor: walls, tables, pillars. A
  rug is stepped over and an arch is walked under.
- A character keeps 0.3 m clear of walls, furniture and the edge of the floor, so a doorway needs
  to be about a metre wide to be walked through.

Stairs and upper floors are scenery for now: characters stay on the ground floor.

## Naming things

Empties (in Blender: Add > Empty) tell Familiar about the place:

| Name | What it is |
|---|---|
| `start` | Where the main character stands when the scene opens. Without one, the nearest floor to the origin. |
| `entrance` | Where other characters come in and go out. Without one, they use `start`. |
| `place: <name>` | Somewhere to walk to by name, as in `walk_to` "library". The character ends up facing the way the empty faces: turned by nothing, toward the viewer. |

## Light

Lamps in the file light the scene. They are brought down to the scale the characters are lit at: a
100 W point lamp in Blender comes out as a stand of candles that lights the wall behind it, so
keep ordinary Blender wattages. `show_scene` takes `light` to turn all the lamps up or down, and
`studio` (0 to 1) for how much of the app's own even portrait light to keep: 0 for a dark place lit
only by its lamps, 1 for a bright one.

## Using one

- `show_scene` opens the file and reports its size and its named places. `remove_scene` closes it.
- `walk_to` takes a named place, or a point as `"x, z"` in metres; it goes to the nearest floor.
  Familiar's `z` is Blender's `-Y`.
- `add_character` works as in the open room; the newcomer walks in from the entrance.
- `show_object` adds single objects, placed with `x` and `z` in the scene's own coordinates.
- The camera follows the main character. Walls and furniture between the camera and the character
  are hidden while they are in the way. `set_camera` works as usual: `wide` looks down from above.
