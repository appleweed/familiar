# Making a character for Familiar

A character is the body the agent speaks through: a 3D model that talks, looks at
you, gestures, walks and sits. It is a folder holding a model and a short file that
describes it. Familiar finds the folder and animates the model: there is no
animation to author and no code to write.

Rain, in [`characters/rain`](../characters/rain), is the character that comes with
the project, and [`tools/rain`](../tools/rain) holds the scripts that made her from
a film rig. Together they are the example to copy from.

Familiar is extended in three ways, each with its own guide: characters (this
page), [games](games.md) and [apps](apps.md).

## What Familiar handles, and what you do

Familiar:

- moves the mouth in time with the voice, and blinks, looks about and holds eye
  contact
- shows the expression the agent asks for, and gestures to suit what is said
- walks, sits and stands, by fitting shared animation clips to your skeleton
- swings hair on springs, lights the scene and casts the shadow
- gives the character its voice

You:

- supply a model that meets the requirements below
- describe it in a few lines: its name, its file, its voice and its credit
- make sure you have the right to use it

Getting a model into the right shape is the real work. Trying one costs nothing:
drag any `.glb` onto the app window or the dev page. It loads at once, and the
Model panel at the top left lists the face shapes and bones Familiar found.

## The files

A character is a folder directly under `characters/`. Its name is the character's
id: small letters, digits and hyphens.

```
characters/
  my-character/
    character.json        what the character is
    my-character.glb      the model
    LICENSE.md            where the model came from and its licence
    tuning.json           optional: adjustments to how it moves, written by Familiar
    clips/                optional: its own walk and sitting clips, used when
                          character.json names the folder in "animations"
```

Familiar looks in `characters/` each time it lists the characters, so a folder
added while the app is running appears in the Character list when the window is
next opened or reloaded. Nothing else has to be edited.

Do not rename the folder later: the person's choice of character and of voice is
saved under its name.

### `character.json`

```json
{
  "name": "Mika",
  "model": "mika.glb",
  "voice": { "provider": "kokoro", "voice": "af_heart" },
  "walk": "female",
  "credit": "Mika by A. Maker, CC BY 4.0"
}
```

| Field | |
|---|---|
| `name` | Required. Shown in the Character list, and told to the agent so it can play the part. |
| `model` | Required. The model's file name in this folder. It must end in `.glb`, have no spaces, and be different from every other character's file name (name it after the character, not `model.glb`). |
| `voice` | The voice the character speaks with unless the person picks another. `provider` is `kokoro` (the free voice that runs on the computer) or `elevenlabs`; `voice` is a voice within it, such as `af_heart` or `am_michael`. Left out, the app's default voice is used. |
| `walk` | `female` or `male`: which walk clip suits the character. Left out, it is guessed from the file name. |
| `credit` | The attribution the model's licence asks for. It is shown with the model. |
| `animations` | The name of a folder inside this one holding the character's own `walk_female.glb` or `walk_male.glb`, `sit_down.glb`, `sit_idle.glb` and `stand_up.glb`. Left out, the shared clips in `public/animations/` are used, which suits most models. |

A folder whose `character.json` is missing or unreadable, or whose model file is
not there, is left out of the list.

### `tuning.json`

Bodies differ: a gesture that suits one character puts another's fingers through
its face. So how a character moves is adjusted for that character alone, and the
adjustments are kept in a `tuning.json` in its folder. You do not write this file.
Ask the agent to change something while you watch ("make her gestures a bit
smaller", "her arms go through her hips when she sits"); it uses its `tune` tool,
the change shows at once, and it is saved here.

```json
{
  "gesture_size": 0.88,
  "bone.LeftForeArm.seated.x": -3
}
```

What is kept with the character: the size of its gestures, how strongly its face
takes an expression, how much its head
sways, its walking speed, how far its forearms lift when seated, the cross-fades
between its sitting clips, and a correction on any bone, standing, walking or
seated. A setting that is not in the file has its default. Settings that are not
about a body (the camera's moves, how long to wait for an unfinished phrase, how
things pop into the scene) are not a character's; they are kept once, in the
`tuning.json` beside Familiar's settings.

Commit the file with the character, so everyone gets it as you tuned it.

One case differs. A character that came inside a built app cannot have its folder
written to, so changes made to it there are kept in
`character-tuning/<name>.json` beside Familiar's settings and laid over the file
it came with. (The README says where "beside Familiar's settings" is.)

## The model

One `.glb` file, with:

- **A humanoid skeleton with Mixamo's bone names** (`Hips`, `Spine`, `LeftArm`,
  `LeftForeArm`, and so on, with or without the `mixamorig:` prefix). The walk,
  sit and gesture animations are fitted onto these names. Without them the
  character still talks, but stays where it stands.
- **Face blendshapes.** The 52 ARKit shapes (`jawOpen`, `mouthSmileLeft`,
  `eyeBlinkLeft`, ...) give the full range of expression and lip movement. Oculus
  visemes are understood too. A model with fewer shapes works, with less
  expression.
- **Real-world scale**, in metres, standing on the ground at the origin and
  facing +Z, as glTF exports normally are.
- **Plain materials.** Bake film shaders to textures, and keep eyes matte: glossy
  or transparent eye shells wash out under the app's lights.
- **Hair bones**, optionally, named `Ponytail1`, `Ponytail2`, ... or `Strand1`,
  ...: these swing on springs. So does a tail, on a chain named `Tail1`, `Tail2`,
  ... (end the chain with one more bone, of any name, so the last has a length).

### Cartoon shading

A model painted in flat colours, made for an unlit or cel-shaded look, shows every
bump of its surface under Familiar's lights. Mark its materials and they are drawn
in two flat bands, light and shadow, instead: give the material a custom property
`shading` with the value `toon` in Blender, and export with the glTF exporter's
**Custom Properties** option on (in the file that is `"extras": { "shading": "toon" }`
on the material).

### More than one look

A model can carry several colour schemes and be switched between them while it is
on screen. They are glTF material variants (`KHR_materials_variants`), which
Blender's glTF exporter can write. Familiar reads the variant names:

- A variant named `Group: Choice`, such as `Outfit: Blue`, belongs to that group.
  Choosing from one group leaves the others alone, so `Outfit: Blue` can be worn
  with `Hair: Black`.
  For that to work, a variant should change only the parts of its own group.
- A variant with no colon is in one group of its own, called Look.
- The first variant of each group should be the materials the model is built
  with: it is what is on before anything is chosen.

There is no list on screen for looks. The person asks the agent ("put the blue
outfit on"), which changes them with `set_look`; the choice is remembered for each
character.

### A face that is not ARKit

A model whose face shapes have other names can still be used. Add a rig profile
to [`src/rigs.ts`](../src/rigs.ts): it names a few shapes that identify the rig,
and says how to make each mouth shape and each ARKit shape out of the shapes the
model has. The file's first profile is a worked example. The Model panel shows
which profile, if any, a loaded model matched.

## Adding it

1. Make a folder under `characters/` and put the `.glb` in it.
2. Write its `character.json`.
3. Open Familiar, or reload its window, and pick the character from the Character
   list. The agent can switch to it too, with `set_character`.

In a copy of the project that is `npm run dev`. With an installed Familiar, make a
`characters` folder beside its settings file and put your character's folder in
it: Familiar looks there as well as in its own `characters` folder, and a
character there takes the place of one with the same name that came with the app.

## Testing

- **The Model panel.** It reports how many ARKit shapes and visemes were found,
  whether there is a head bone, and which rig profile matched. Missing shapes are
  listed.
- **In conversation.** Start a conversation and check that the mouth moves with
  the words, the eyes blink, and each expression reads: ask the agent to go through
  happy, surprised, concerned, curious and thinking, then the stronger ones: angry, sad, disgusted, scared, excited,
  smug, embarrassed, bored, sly, pleading and tired. A stylised character can take them further: ask the agent to
  raise `expression_strength` with `tune`.
- **Moving.** Ask the agent to walk left and back, and to sit on a chair (it can
  bring one in with `show_object`; `assets/models/chair.glb` in this repository is made for it). Watch the feet on the floor and the hands when
  seated.
- **Tuning.** A pose that is slightly off, such as arms through the hips when
  seated, or gestures that reach too far, can be corrected live: the agent's `tune`
  tool makes the change and saves it in this character's `tuning.json`.

## What a character is not

- **Not a personality file.** The agent is told the character's name and the
  sound of its voice, and plays the part from that. There is no script to write.
- **Not animations.** Characters share the walk and sitting clips unless you give
  one its own folder.
- **Not code.** Only models and clips are read from a character's folder (`.glb`
  files); nothing in it is run.
- **Not available to games and apps.** A game or app never receives the model. The
  character stays Familiar's, whatever is open beside it.

## Contributing a character to this repository

Characters are welcome as pull requests. Because the file is redistributed to
everyone who clones the project, the licence matters as much as the model:

- **You must have the right to share it under an open licence**: your own work,
  or a model published as CC0 or CC BY (or similar) that permits redistribution
  and adaptation. Models from asset stores, Mixamo characters, game rips, and
  likenesses of real people or existing characters cannot be accepted.
- **AI-generated models**: say which service made it and confirm that its terms
  let you release the result openly.
- **Record the licence.** Put a `LICENSE.md` in the character's folder with the
  source, the licence, the credit line it asks for, and what you changed, as
  [Rain's](../characters/rain/LICENSE.md) does. Put the same credit line in
  `credit`.
- **Keep it small.** Aim for under 10 MB, with textures no larger than 2048
  pixels.
- **Include how it was made** where you can: a conversion script under
  `tools/<name>/`, or a note on the source file and steps, so the model can be
  rebuilt.

A pull request for a character adds one folder and touches nothing else, unless
the face needs a new rig profile. Include a screenshot of the character in the app
and confirm that it talks (the mouth moves), blinks, walks and sits.
