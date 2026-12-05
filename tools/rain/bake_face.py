"""Bakes Rain's film face rig into ARKit-named blendshapes on plain meshes.

    blender -b <rain.blend> --python tools/rain/bake_face.py -- <out.blend> [<check.jpg>]

The rig drives the face with hundreds of bones, lattices and smoothing, none of which exists
outside Blender. Each ARKit shape is posed with the animator controls, the fully deformed
meshes are read back, and the difference from the rest pose is stored as a shape key on a copy
that has no rig at all.
"""
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
OUT = argv[0]
CHECK = argv[1] if len(argv) > 1 else None

rig = bpy.data.objects["RIG-rain"]
scene = bpy.context.scene

# Controls: lip corners move x (outward on the left bone, so the right is negated), y (up) and
# z (apart); the jaw opens on +x rotation; lids and brows slide along y.
L, R = ".L", ".R"


def corner(side, x=0.0, y=0.0, z=0.0):
    return {"ACT-Lips_Corner" + side: {"loc": [x if side == L else -x, y, z]}}


def both(fn, **kw):
    return {**fn(L, **kw), **fn(R, **kw)}


def lid(side, amount):
    return {"ACT-Eyelid_Upper" + side: {"loc": [0, -0.02 * amount, 0]}, "ACT-Eyelid_Lower" + side: {"loc": [0, 0.02 * amount, 0]}}


def brow(side, y):
    return {"MSTR-Eyebrow" + side: {"loc": [0, y, 0]}}


JAW = {"MSTR-Jaw": {"rot": [0.35, 0, 0]}}
SHAPES = {
    "jawOpen": JAW,
    "mouthSmileLeft": corner(L, y=0.015),
    "mouthSmileRight": corner(R, y=0.015),
    "mouthFrownLeft": corner(L, y=-0.015),
    "mouthFrownRight": corner(R, y=-0.015),
    "mouthStretchLeft": corner(L, z=0.015),
    "mouthStretchRight": corner(R, z=0.015),
    "mouthPucker": both(corner, z=-0.015),
    "mouthFunnel": {**both(corner, z=-0.012), "MSTR-Jaw": {"rot": [0.16, 0, 0]}},
    "eyeBlinkLeft": lid(L, 1),
    "eyeBlinkRight": lid(R, 1),
    "browOuterUpLeft": brow(L, 0.012),
    "browOuterUpRight": brow(R, 0.012),
    "browDownLeft": brow(L, -0.01),
    "browDownRight": brow(R, -0.01),
}
MESHES = ["head", "eyes", "eye_cornea", "eye_dots", "eyebrows", "eyelashes", "gums_upper", "gums_lower", "tongue",
          "hair_main", "hair_ponytail", "hair_strand", "hairband"]


def pose(spec):
    for pb in rig.pose.bones:
        if any(c.name.startswith("Face") for c in pb.bone.collections):
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
    for name, value in spec.items():
        pb = rig.pose.bones[name]
        if "loc" in value:
            pb.location = value["loc"]
        if "rot" in value:
            pb.rotation_euler = value["rot"]


sources = [bpy.data.objects["GEO-rain-" + n] for n in MESHES]
for o in sources:
    for m in o.modifiers:
        if m.type in ("SUBSURF", "MASK"):
            m.show_viewport = False


def read():
    """World-space positions of every source mesh, as deformed right now."""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    out = []
    for o in sources:
        ev = o.evaluated_get(dg)
        me = ev.data
        a = np.empty(len(me.vertices) * 3, dtype=np.float32)
        me.vertices.foreach_get("co", a)
        a = a.reshape(-1, 3)
        m = np.array(ev.matrix_world, dtype=np.float32)
        out.append(a @ m[:3, :3].T + m[:3, 3])
    return out


pose({})
rest = read()
dg = bpy.context.evaluated_depsgraph_get()
baked = []
coll = bpy.data.collections.new("rain-baked")
scene.collection.children.link(coll)
for o, co in zip(sources, rest):
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    assert len(me.vertices) == len(co), (o.name, len(me.vertices), len(co))
    me.vertices.foreach_set("co", co.ravel())
    copy = bpy.data.objects.new(o.name.replace("GEO-rain-", "Rain_"), me)
    coll.objects.link(copy)
    copy.shape_key_add(name="Basis", from_mix=False)
    baked.append(copy)

for name, spec in SHAPES.items():
    pose(spec)
    now = read()
    report = []
    for copy, base, co in zip(baked, rest, now):
        moved = np.linalg.norm(co - base, axis=1)
        if moved.max() < 2e-4:
            continue
        key = copy.shape_key_add(name=name, from_mix=False)
        key.data.foreach_set("co", co.ravel())
        report.append(f"{copy.name[5:]}:{moved.max() * 1000:.1f}mm")
    print("SHAPE", name, " ".join(report))
pose({})

# From here on only the baked copies are shown: no rig is involved in what is rendered.
for o in list(bpy.data.objects):
    if o.name not in coll.objects:
        o.hide_render = True
        o.hide_viewport = True
for copy in baked:
    print("BAKED", copy.name, "verts", len(copy.data.vertices), "keys", len(copy.data.shape_keys.key_blocks) - 1, "mods", len(copy.modifiers))
bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)

if CHECK:
    head = rig.matrix_world @ rig.data.bones["DEF-Head"].head_local
    cam = bpy.data.objects.new("CheckCam", bpy.data.cameras.new("CheckCam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 85
    cam.location = (head.x + 0.12, head.y - 1.05, head.z + 0.13)
    cam.rotation_euler = (Vector((head.x, head.y, head.z + 0.11)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_cavity = True
    w, h = 380, 420
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    scene.render.image_settings.file_format = "PNG"
    smile = {"mouthSmileLeft": 1, "mouthSmileRight": 1}
    TILES = [("neutral", {}), ("jawOpen", {"jawOpen": 1}), ("jawOpen 0.5", {"jawOpen": 0.5}), ("smile", smile),
             ("pucker", {"mouthPucker": 1}), ("funnel", {"mouthFunnel": 1}), ("stretch + jaw .2", {"mouthStretchLeft": 1, "mouthStretchRight": 1, "jawOpen": 0.2}),
             ("smile + jawOpen .6", {**smile, "jawOpen": 0.6}), ("blink", {"eyeBlinkLeft": 1, "eyeBlinkRight": 1}), ("wink + smile left", {"eyeBlinkLeft": 1, "mouthSmileLeft": 1}),
             ("frown + browDown", {"mouthFrownLeft": 1, "mouthFrownRight": 1, "browDownLeft": 1, "browDownRight": 1}),
             ("browUp + jaw .3", {"browOuterUpLeft": 1, "browOuterUpRight": 1, "jawOpen": 0.3})]
    cols = 4
    rows = (len(TILES) + cols - 1) // cols
    sheet = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
    for i, (label, values) in enumerate(TILES):
        for copy in baked:
            for k in copy.data.shape_keys.key_blocks[1:]:
                k.value = values.get(k.name, 0)
        path = os.path.join(os.path.dirname(CHECK), f"_tile_{i}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        r, c = divmod(i, cols)
        sheet[(rows - 1 - r) * h:(rows - r) * h, c * w:(c + 1) * w] = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
        bpy.data.images.remove(img)
        os.remove(path)
    out = bpy.data.images.new("sheet", cols * w, rows * h)
    out.pixels = sheet.ravel()
    out.filepath_raw = CHECK
    out.file_format = "JPEG"
    out.save()
    print("CHECK", CHECK, [t[0] for t in TILES])
