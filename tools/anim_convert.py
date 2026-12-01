"""Headless: turn a Mixamo animation FBX (downloaded "without skin") into a small GLB holding one clip.
blender --background --factory-startup --python anim_convert.py -- <fbx> <out glb> <clip name>

The FBX must be imported with the same options as the character (tools/fab_convert.py),
or the bone rest poses differ and the clip twists the character.
"""
import sys
from pathlib import Path
import bpy

fbx, out, name = sys.argv[sys.argv.index("--") + 1:]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx, automatic_bone_orientation=False, ignore_leaf_bones=False)

arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
print("ARMATURE", arm.name, len(arm.data.bones), "scale", tuple(round(s, 4) for s in arm.scale))
print("BONES", [b.name for b in arm.data.bones][:8], "...")
for o in [o for o in bpy.data.objects if o.type == "MESH"]:
    bpy.data.objects.remove(o, do_unlink=True)

actions = list(bpy.data.actions)
print("ACTIONS", [(a.name, tuple(a.frame_range)) for a in actions])
action = max(actions, key=lambda a: a.frame_range[1] - a.frame_range[0])
action.name = name
for a in actions:
    if a is not action:
        bpy.data.actions.remove(a)
scene = bpy.context.scene
scene.frame_start, scene.frame_end = int(action.frame_range[0]), int(action.frame_range[1])
print("FPS", scene.render.fps, "FRAMES", scene.frame_start, scene.frame_end)

bpy.ops.export_scene.gltf(
    filepath=out, export_format="GLB", export_yup=True, export_apply=False,
    export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
    export_skins=True, export_morph=False, export_cameras=False, export_lights=False,
    export_optimize_animation_size=True)
print("DONE", Path(out).stat().st_size // 1024, "KB")
