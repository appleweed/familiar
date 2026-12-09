# Rain

`characters/rain/rain.glb` is Blender Studio's Rain character, converted for real-time use by
`build_rain.py`.

**Licence:** CC-BY 4.0. Wherever the model is shown or shared, keep the credit:
"Rain Rig (CC) Blender Foundation | studio.blender.org". The app shows it in the Model panel.

## Rebuilding

1. Download Rain v4 (a `.blend` file) from https://studio.blender.org/characters/rain/v4/
2. Run, with Blender 4.2 or later:

       blender -b rain_v4.blend --python tools/rain/build_rain.py -- characters/rain/rain.glb <work folder> [<check.jpg>]

   The work folder receives the baked textures. The optional check picture shows the face with
   each baked shape switched on.

3. Join the head and body, which are separate meshes, so no line shows at the base of the neck:

       python -P tools/rain/weld_join.py characters/rain/rain.glb

The file is opened without running its embedded scripts (no `-y`); the conversion does not need them.

## What the conversion does

- **Textures:** each film shader's colour is baked to a plain picture.
- **Face:** the 52 ARKit shapes are posed with the animator's face controls and stored as
  blendshapes. The poses are the `SHAPES` table in the script; adjust a shape there.
- **Body:** the 392 deform bones are merged onto a skeleton with Mixamo's bone names. The
  corrective shapes that tidy the film rig's elbows and shoulders are lost.
- **Hair:** the ponytail and the loose strand keep their own bones (`Ponytail1..4`, `Strand1..2`),
  which the app swings with springs (`src/springs.ts`).

`probe.py`, `sheet.py`, `inspect.py` and `bake_face.py` are the small scripts used to find out
which control does what.
