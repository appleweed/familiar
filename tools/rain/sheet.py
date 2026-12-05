"""Renders the face in a list of control poses, side by side.

    blender -b <rain.blend> --python tools/rain/sheet.py -- <out.jpg> [<poses.json>]

A pose is {"bone": [x, y, z] | {"loc": [...], "rot": [...]}}; a name ending in ".*" means both sides.
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
OUT = argv[0]
rig = bpy.data.objects["RIG-rain"]
scene = bpy.context.scene

POSES = [
    ("neutral", {}),
    ("jaw rx -.35", {"MSTR-Jaw": {"rot": [-0.35, 0, 0]}}),
    ("jaw rx +.35", {"MSTR-Jaw": {"rot": [0.35, 0, 0]}}),
    ("corner x+", {"ACT-Lips_Corner.*": [0.015, 0, 0]}),
    ("corner x-", {"ACT-Lips_Corner.*": [-0.015, 0, 0]}),
    ("corner y+", {"ACT-Lips_Corner.*": [0, 0.015, 0]}),
    ("corner y-", {"ACT-Lips_Corner.*": [0, -0.015, 0]}),
    ("corner z+", {"ACT-Lips_Corner.*": [0, 0, 0.015]}),
    ("corner z-", {"ACT-Lips_Corner.*": [0, 0, -0.015]}),
    ("lids up y-.02 low y+.02", {"ACT-Eyelid_Upper.*": [0, -0.02, 0], "ACT-Eyelid_Lower.*": [0, 0.02, 0]}),
    ("brow y+", {"MSTR-Eyebrow.*": [0, 0.012, 0]}),
    ("brow z+", {"MSTR-Eyebrow.*": [0, 0, 0.012]}),
]
if len(argv) > 1:
    POSES = [(p["label"], p["pose"]) for p in json.load(open(argv[1], encoding="utf-8"))]


def apply(pose):
    for pb in rig.pose.bones:
        if pb.bone.collections and any(c.name.startswith(("Face", "Teeth", "Tongue")) for c in pb.bone.collections):
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
    for name, value in pose.items():
        names = [name[:-1] + "L", name[:-1] + "R"] if name.endswith(".*") else [name]
        for n in names:
            pb = rig.pose.bones[n]
            v = value if isinstance(value, dict) else {"loc": value}
            if "loc" in v:
                pb.location = v["loc"]
            if "rot" in v:
                pb.rotation_mode = "XYZ" if pb.rotation_mode == "QUATERNION" else pb.rotation_mode
                pb.rotation_euler = v["rot"]


for cname in ("Tongue", "Teeth", "Face Secondary"):
    print("COLL", cname, [(b.name, [round(x, 2) for x in b.head_local]) for b in rig.data.collections_all[cname].bones])
print("EYES", [(n, [round(x, 2) for x in rig.data.bones[n].head_local]) for n in ("TGT-Eyes", "TGT-Eye.L", "DEF-Eye.L")])
for o in bpy.data.objects:
    for m in o.modifiers:
        if m.type == "MASK":
            print("MASK", o.name, m.vertex_group, "invert", m.invert_vertex_group, "on", m.show_viewport, m.show_render)
for o in bpy.data.objects:
    if o.name.startswith("WGT-"):
        o.hide_render = True
    for m in o.modifiers:
        if m.type == "SUBSURF":
            m.levels = m.render_levels = 1

head = rig.matrix_world @ rig.data.bones["DEF-Head"].head_local
cam = bpy.data.objects.new("SheetCam", bpy.data.cameras.new("SheetCam"))
scene.collection.objects.link(cam)
scene.camera = cam
cam.data.lens = 85
cam.location = (head.x + 0.12, head.y - 1.05, head.z + 0.13)
aim = Vector((head.x, head.y, head.z + 0.11))
if len(argv) > 2:      # a close look at the mouth
    cam.data.lens = float(argv[2])
    cam.location = (head.x + 0.25, head.y - 1.0, head.z + 0.05)
    aim = Vector((head.x, head.y - 0.13, head.z + 0.0))
cam.rotation_euler = (aim - cam.location).to_track_quat("-Z", "Y").to_euler()

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "TEXTURE"
scene.display.shading.show_cavity = True
scene.render.resolution_x, scene.render.resolution_y = 380, 420
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.render.image_settings.file_format = "PNG"

w, h = 380, 420
cols = 4
rows = (len(POSES) + cols - 1) // cols
sheet = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
for i, (label, pose) in enumerate(POSES):
    apply(pose)
    path = os.path.join(os.path.dirname(OUT), f"_tile_{i}.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    r, c = divmod(i, cols)
    sheet[(rows - 1 - r) * h:(rows - r) * h, c * w:(c + 1) * w] = px
    bpy.data.images.remove(img)
    os.remove(path)
out = bpy.data.images.new("sheet", cols * w, rows * h)
out.pixels = sheet.ravel()
out.filepath_raw = OUT
out.file_format = "JPEG"
out.save()
print("SHEET", OUT, [p[0] for p in POSES])
