"""Converts Blender Studio's Rain rig into a character Familiar can load.

    blender -b <rain_v4.blend> --python tools/rain/build_rain.py -- <out.glb> [<work dir> [<check.jpg>]]

Rain is a film rig: about 2,000 bones, lattices, smoothing and shaders that exist only inside
Blender. This script freezes all of that into things a real-time engine understands:

  1. Textures: every material's colour is baked to a plain picture.
  2. Face: each of the 52 ARKit shapes is posed with the animator controls, and the fully
     deformed result is stored as a blendshape.
  3. Body: the skin weights of her 392 deform bones are merged onto a small skeleton with
     Mixamo's bone names, which is what the app's gestures and walking clips expect.

The file is opened without running its embedded scripts; the face controls do not need them.
Rain is (CC) Blender Foundation, CC-BY 4.0: credit "Rain Rig (CC) Blender Foundation | studio.blender.org".
"""
import math
import os
import re
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
OUT = argv[0]
WORK = argv[1] if len(argv) > 1 else os.path.dirname(OUT)
CHECK = argv[2] if len(argv) > 2 else None
os.makedirs(WORK, exist_ok=True)

rig = bpy.data.objects["RIG-rain"]
scene = bpy.context.scene
view_layer = bpy.context.view_layer

# name -> (texture size, roughness). The clear cornea shell is left out: in real time it only
# mirrors the lights and turns the eyes white. The painted highlight dots do its job.
PARTS = {
    "body": ((2048, 1024), 0.55), "head": ((2048, 2048), 0.5), "eyes": ((1024, 1024), 1.0),
    "eye_dots": (None, 0.5), "eyebrows": ((256, 256), 0.7), "eyelashes": ((64, 64), 0.7), "gums_upper": ((256, 256), 0.3),
    "gums_lower": ((256, 256), 0.3), "tongue": ((256, 256), 0.4), "hair_main": ((1024, 1024), 0.45),
    "hair_ponytail": ((512, 512), 0.45), "hair_strand": ((256, 256), 0.45), "hairband": ((256, 256), 0.6),
    "jeans": ((1024, 1024), 0.8), "scarf": ((512, 512), 0.85), "shoes": ((1024, 1024), 0.6), "top": ((1024, 1024), 0.8),
}
# Meshes the face shapes can move. Hair and clothes shift by a millimetre or two with the brows; not worth storing.
FACE_PARTS = ("head", "eyes", "eye_dots", "eyebrows", "eyelashes", "gums_upper", "gums_lower", "tongue", "body")
sources = {n: bpy.data.objects["GEO-rain-" + n] for n in PARTS}

for o in bpy.data.objects:
    for m in o.modifiers:
        if m.type == "SUBSURF":
            m.show_viewport = m.show_render = False

# ---------------------------------------------------------------------------------------------
# 1. Textures
# ---------------------------------------------------------------------------------------------
# The skin is painted across three side-by-side tiles (body, hands, head). Each mesh gets a
# second UV layer that fits in one square, and that is what the baked pictures are laid out on.
for name, o in sources.items():
    me = o.data
    keep = me.uv_layers.active_render or me.uv_layers[0]
    layer = me.uv_layers.new(name="bake", do_init=True)
    keep.active_render = True
    uv = np.empty(len(layer.data) * 2, dtype=np.float32)
    me.uv_layers[keep.name].data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    if name == "body":
        uv[:, 0] /= 2
    elif name == "head":
        uv[:, 0] -= 2
    me.uv_layers["bake"].data.foreach_set("uv", uv.ravel())

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 4
scene.render.bake.margin = 8
scene.render.bake.use_selected_to_active = False
scene.render.bake.use_clear = True
textures = {}
for name, o in sources.items():
    size = PARTS[name][0]
    if not size:
        continue
    image = bpy.data.images.new("rain_" + name, size[0], size[1], alpha=False)
    for slot in o.material_slots:
        nodes = slot.material.node_tree.nodes
        node = nodes.get("BAKE_TARGET") or nodes.new("ShaderNodeTexImage")
        node.name = "BAKE_TARGET"
        node.image = image
        nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    view_layer.objects.active = o
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, uv_layer="bake", margin=8)
    image.filepath_raw = os.path.join(WORK, f"rain_{name}.png")
    image.file_format = "PNG"
    image.save()
    textures[name] = image
    px = np.array(image.pixels[:], dtype=np.float32).reshape(-1, 4)
    print("TEXTURE", name, size, "mean colour", [round(float(x), 2) for x in px[:, :3].mean(axis=0)])

# ---------------------------------------------------------------------------------------------
# 2. Plain copies of every mesh, and the face shapes
# ---------------------------------------------------------------------------------------------
L, R = ".L", ".R"


def at(bone, tail=False):
    """Where a bone of the film rig starts (or ends) at rest, in world space."""
    b = rig.data.bones[bone]
    return rig.matrix_world @ (b.tail_local if tail else b.head_local)


def to_local(bone, world):
    """A pose-bone location that moves the bone by `world` metres, in the rig's own axes."""
    return list(rig.data.bones[bone].matrix_local.to_3x3().inverted() @ Vector(world))


def to_local_rot(bone, axis, angle):
    m = rig.data.bones[bone].matrix_local.to_3x3()
    return list((m.inverted() @ Matrix.Rotation(angle, 3, Vector(axis)) @ m).to_euler("XYZ"))


def corner(side, x=0.0, y=0.0, z=0.0):
    """Lip corner: x pulls it back toward the ear, y lifts it, z spreads it wide."""
    return {"ACT-Lips_Corner" + side: {"loc": [x if side == L else -x, y, z]}}


def lids(side, upper=0.0, lower=0.0):
    """Eyelids, in centimetres-ish of travel: positive opens the upper lid and lifts the lower one."""
    return {"ACT-Eyelid_Upper" + side: {"loc": [0, upper, 0]}, "ACT-Eyelid_Lower" + side: {"loc": [0, lower, 0]}}


def brow(side, up=0.0, tilt=0.0):
    """Eyebrow: `up` in metres; positive `tilt` lifts the inner end and drops the outer."""
    name = "MSTR-Eyebrow" + side
    return {name: {"loc": to_local(name, (0, 0, up)), "rot": to_local_rot(name, (0, 1, 0), tilt if side == L else -tilt)}}


def look(side, x=0.0, z=0.0):
    """Moves one eye's aim point; x is toward the character's left, z is up."""
    name = "TGT-Eye" + side
    return {name: {"loc": to_local(name, (x, 0, z))}}


def one(bone, loc=None, rot=None, world=None):
    spec = {}
    if loc:
        spec["loc"] = loc
    if world:
        spec["loc"] = to_local(bone, world)
    if rot:
        spec["rot"] = rot
    return {bone: spec}


def merge(*specs):
    out = {}
    for s in specs:
        out.update(s)
    return out


JAW = one("MSTR-Jaw", rot=[0.35, 0, 0])
SIDE, UP = 0.36, 0.30   # how far the aim point moves, 0.68 m in front of the eyes: about 28 and 24 degrees
# name: pose, or (pose, options). Options: "half" keeps one side of a pose made with a central
# control; "lips_back_from" undoes another pose around the lips only (ARKit's mouthClose is
# "the lips shut although the jaw is open", and the rig has no control that does just that).
SHAPES = {
    "browDownLeft": brow(L, up=-0.009, tilt=-0.12), "browDownRight": brow(R, up=-0.009, tilt=-0.12),
    "browInnerUp": merge(brow(L, up=0.006, tilt=0.3), brow(R, up=0.006, tilt=0.3)),
    "browOuterUpLeft": brow(L, up=0.011, tilt=-0.18), "browOuterUpRight": brow(R, up=0.011, tilt=-0.18),
    "cheekPuff": merge(one("SK-Cheek_Puff.L", loc=[0, 0.02, 0]), one("SK-Cheek_Puff.R", loc=[0, 0.02, 0])),
    "cheekSquintLeft": merge(one("ACT-Cheek_Outer.L", loc=[0, 0.02, 0]), one("ACT-Cheek_Inner.L", loc=[0, 0.015, 0])),
    "cheekSquintRight": merge(one("ACT-Cheek_Outer.R", loc=[0, 0.02, 0]), one("ACT-Cheek_Inner.R", loc=[0, 0.015, 0])),
    "eyeBlinkLeft": lids(L, upper=-0.02, lower=0.02), "eyeBlinkRight": lids(R, upper=-0.02, lower=0.02),
    "eyeLookDownLeft": look(L, z=-UP), "eyeLookDownRight": look(R, z=-UP),
    "eyeLookInLeft": look(L, x=-SIDE), "eyeLookInRight": look(R, x=SIDE),
    "eyeLookOutLeft": look(L, x=SIDE), "eyeLookOutRight": look(R, x=-SIDE),
    "eyeLookUpLeft": look(L, z=UP), "eyeLookUpRight": look(R, z=UP),
    "eyeSquintLeft": merge(lids(L, lower=0.008, upper=-0.003), one("ACT-Cheek_Outer.L", loc=[0, 0.008, 0])),
    "eyeSquintRight": merge(lids(R, lower=0.008, upper=-0.003), one("ACT-Cheek_Outer.R", loc=[0, 0.008, 0])),
    "eyeWideLeft": lids(L, upper=0.01, lower=-0.003), "eyeWideRight": lids(R, upper=0.01, lower=-0.003),
    "jawForward": one("MSTR-Jaw", world=(0, -0.009, 0)),
    "jawLeft": one("MSTR-Jaw", world=(0.01, 0, 0)), "jawRight": one("MSTR-Jaw", world=(-0.01, 0, 0)),
    "jawOpen": JAW,
    "mouthClose": ({}, {"lips_back_from": JAW}),
    "mouthDimpleLeft": corner(L, x=0.012), "mouthDimpleRight": corner(R, x=0.012),
    "mouthFrownLeft": corner(L, y=-0.015), "mouthFrownRight": corner(R, y=-0.015),
    "mouthFunnel": merge(corner(L, z=-0.012), corner(R, z=-0.012), one("MSTR-Jaw", rot=[0.16, 0, 0])),
    "mouthLeft": one("MSTR-Mouth", world=(0.008, 0, 0)), "mouthRight": one("MSTR-Mouth", world=(-0.008, 0, 0)),
    "mouthLowerDownLeft": (one("MSTR-LowerLip", loc=[0, -0.008, 0]), {"half": L}),
    "mouthLowerDownRight": (one("MSTR-LowerLip", loc=[0, -0.008, 0]), {"half": R}),
    "mouthPressLeft": (merge(one("ACT-Lip_Roll_Upper", rot=[0.35, 0, 0]), one("ACT-Lip_Roll_Lower", rot=[0.35, 0, 0]), one("MSTR-LowerLip", loc=[0, 0.003, 0])), {"half": L}),
    "mouthPressRight": (merge(one("ACT-Lip_Roll_Upper", rot=[0.35, 0, 0]), one("ACT-Lip_Roll_Lower", rot=[0.35, 0, 0]), one("MSTR-LowerLip", loc=[0, 0.003, 0])), {"half": R}),
    "mouthPucker": merge(corner(L, z=-0.015), corner(R, z=-0.015)),
    "mouthRollLower": one("ACT-Lip_Roll_Lower", rot=[0.6, 0, 0]),
    "mouthRollUpper": one("ACT-Lip_Roll_Upper", rot=[0.6, 0, 0]),
    "mouthShrugLower": one("MSTR-LowerLip", loc=[0, 0.003, -0.004]),
    "mouthShrugUpper": one("MSTR-UpperLip", loc=[0, 0.003, 0.008]),
    "mouthSmileLeft": corner(L, y=0.015), "mouthSmileRight": corner(R, y=0.015),
    "mouthStretchLeft": corner(L, z=0.015), "mouthStretchRight": corner(R, z=0.015),
    "mouthUpperUpLeft": (one("MSTR-UpperLip", loc=[0, 0.008, 0]), {"half": L}),
    "mouthUpperUpRight": (one("MSTR-UpperLip", loc=[0, 0.008, 0]), {"half": R}),
    "noseSneerLeft": one("ACT-Sneer.L", loc=[0, 0.02, 0]), "noseSneerRight": one("ACT-Sneer.R", loc=[0, 0.02, 0]),
    "tongueOut": merge(one("MSTR-Jaw", rot=[0.14, 0, 0]), one("BB-Tongue3", world=(0, -0.03, -0.004)), one("BB-Tongue2", world=(0, -0.018, 0))),
}
assert len(SHAPES) == 52, len(SHAPES)

posable = [pb for pb in rig.pose.bones if any(c.name.startswith(("Face", "Tongue")) for c in pb.bone.collections)]


def pose(spec):
    for pb in posable:
        pb.location = (0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
    for name, value in spec.items():
        pb = rig.pose.bones[name]
        if "loc" in value:
            pb.location = value["loc"]
        if "rot" in value:
            if pb.rotation_mode == "QUATERNION":
                pb.rotation_quaternion = Euler(value["rot"], "XYZ").to_quaternion()
            else:
                pb.rotation_euler = Euler(value["rot"], "XYZ").to_quaternion().to_euler(pb.rotation_mode)


def read(names):
    """World-space positions of the named meshes, as deformed right now."""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    out = {}
    for n in names:
        ev = sources[n].evaluated_get(dg)
        a = np.empty(len(ev.data.vertices) * 3, dtype=np.float32)
        ev.data.vertices.foreach_get("co", a)
        m = np.array(ev.matrix_world, dtype=np.float32)
        out[n] = a.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
    return out


pose({})
rest = read(PARTS)
dg = bpy.context.evaluated_depsgraph_get()
coll = bpy.data.collections.new("rain-export")
scene.collection.children.link(coll)
copies = {}
group_names = {}
for name, o in sources.items():
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    assert len(me.vertices) == len(rest[name]), name
    me.vertices.foreach_set("co", rest[name].ravel())
    copy = bpy.data.objects.new("Rain_" + name, me)
    coll.objects.link(copy)
    copies[name] = copy
    group_names[name] = {g.index: g.name for g in o.vertex_groups}

for name in FACE_PARTS:
    copies[name].shape_key_add(name="Basis", from_mix=False)
for shape, spec in SHAPES.items():
    spec, options = spec if isinstance(spec, tuple) else (spec, {})
    base = rest
    pose(spec)
    now = read(FACE_PARTS)
    if "lips_back_from" in options:
        pose(options["lips_back_from"])
        opened = read(FACE_PARTS)
        mouth = (at("ACT-Lips_Corner.L") + at("ACT-Lips_Corner.R")) / 2
        d = (rest["head"] - np.array(mouth, dtype=np.float32)) / np.array([0.036, 0.03, 0.02], dtype=np.float32)
        t = np.clip((np.linalg.norm(d, axis=1) - 0.8) / 0.8, 0, 1)
        near = 1 - t * t * (3 - 2 * t)
        now = {n: rest[n].copy() for n in FACE_PARTS}
        now["head"] = rest["head"] - (opened["head"] - rest["head"]) * near[:, None]
    report = []
    for name in FACE_PARTS:
        delta = now[name] - base[name]
        if "half" in options:
            # Character's left is +x. Blend across the middle so the lips do not tear.
            t = np.clip((rest[name][:, 0] + 0.012) / 0.024, 0, 1)
            t = t * t * (3 - 2 * t)
            delta *= (t if options["half"] == L else 1 - t)[:, None]
        moved = float(np.linalg.norm(delta, axis=1).max())
        if moved < (0.0006 if name == "body" else 0.0002):
            continue
        key = copies[name].shape_key_add(name=shape, from_mix=False)
        key.data.foreach_set("co", (rest[name] + delta).ravel())
        key.value = 0      # new keys start switched on, and the export would carry that over
        report.append(f"{name}:{moved * 1000:.1f}")
    print("SHAPE", shape, " ".join(report) or "NOTHING MOVED")
pose({})

# ---------------------------------------------------------------------------------------------
# 3. A small skeleton, and the skin weights merged onto it
# ---------------------------------------------------------------------------------------------
SKELETON = [("Hips", None, at("DEF-Spine1") - Vector((0, 0, 0.04))), ("Spine", "Hips", at("DEF-Spine1")), ("Spine1", "Spine", at("DEF-Spine2")),
            ("Spine2", "Spine1", at("DEF-Spine3")), ("Neck", "Spine2", at("DEF-Neck")), ("Head", "Neck", at("DEF-Head")),
            ("HeadTop_End", "Head", at("DEF-Head_Top", tail=True))]
MERGE = {"DEF-Pelvis": "Hips", "DEF-Spine1": "Spine", "DEF-Spine2": "Spine1", "DEF-Spine3": "Spine2", "DEF-Neck": "Neck"}
# Hair that should swing keeps its own bones; the app moves any chain named like these with springs.
for chain, count in (("Hair_Ponytail", 4), ("Hair_Strand", 2)):
    short = chain.replace("Hair_", "")
    for i in range(1, count + 1):
        SKELETON.append((f"{short}{i}", "Head" if i == 1 else f"{short}{i - 1}", at(f"DEF-{chain}{i}")))
        MERGE[f"DEF-{chain}{i}"] = f"{short}{i}"
    SKELETON.append((f"{short}_End", f"{short}{count}", at(f"DEF-{chain}{count}", tail=True)))
for side, S in ((L, "Left"), (R, "Right")):
    SKELETON += [(S + "Shoulder", "Spine2", at("DEF-Clavicle" + side)), (S + "Arm", S + "Shoulder", at("DEF-Upperarm1" + side)),
                 (S + "ForeArm", S + "Arm", at("DEF-Forearm1" + side)), (S + "Hand", S + "ForeArm", at("DEF-Hand" + side)),
                 (S + "UpLeg", "Hips", at("DEF-Thigh1" + side)), (S + "Leg", S + "UpLeg", at("DEF-Shin1" + side)),
                 (S + "Foot", S + "Leg", at("DEF-Foot" + side)), (S + "ToeBase", S + "Foot", at("DEF-Toe" + side)),
                 (S + "Toe_End", S + "ToeBase", at("DEF-Toe" + side, tail=True))]
    for def_name, target in (("Clavicle", "Shoulder"), ("COR-Clavicle_Front", "Shoulder"), ("Upperarm1", "Arm"), ("Upperarm2", "Arm"),
                             ("COR-Upperarm_Bot", "Arm"), ("COR-Upperarm_Top", "Arm"), ("COR-Upperarm_Front", "Arm"),
                             ("Forearm1", "ForeArm"), ("Forearm2", "ForeArm"), ("Hand", "Hand"), ("COR-Thumb_1", "Hand"), ("COR-Thumb_3", "Hand"),
                             ("Thigh1", "UpLeg"), ("Thigh2", "UpLeg"), ("COR-Thigh_Back", "UpLeg"), ("Shin1", "Leg"), ("Shin2", "Leg"),
                             ("COR-Shin_Top", "Leg"), ("COR-Shin_Bot", "Leg"), ("COR-ShinCap", "Leg"), ("Foot", "Foot"), ("Toe", "ToeBase")):
        MERGE[f"DEF-{def_name}{side}"] = S + target
    for finger in ("Index", "Middle", "Ring", "Pinky"):
        MERGE[f"DEF-{finger}1{side}"] = S + "Hand"      # the bone inside the palm
        for i in (1, 2, 3):
            parent = S + "Hand" if i == 1 else f"{S}Hand{finger}{i - 1}"
            SKELETON.append((f"{S}Hand{finger}{i}", parent, at(f"DEF-{finger}{i + 1}{side}")))
            MERGE[f"DEF-{finger}{i + 1}{side}"] = f"{S}Hand{finger}{i}"
        SKELETON.append((f"{S}Hand{finger}4", f"{S}Hand{finger}3", at(f"DEF-{finger}4{side}", tail=True)))
    for i in (1, 2, 3):
        SKELETON.append((f"{S}HandThumb{i}", S + "Hand" if i == 1 else f"{S}HandThumb{i - 1}", at(f"DEF-Thumb{i}{side}")))
        MERGE[f"DEF-Thumb{i}{side}"] = f"{S}HandThumb{i}"
    MERGE[f"DEF-COR-Thumb_2{side}"] = S + "HandThumb2"
    SKELETON.append((S + "HandThumb4", S + "HandThumb3", at("DEF-Thumb3" + side, tail=True)))

deform = {b.name for b in rig.data.bones if b.use_deform}
unmapped = set()


def target_of(bone):
    if bone in MERGE:
        return MERGE[bone]
    if "Scarf" in bone:
        return "Spine2"
    if not re.search(r"Hair|Head|Jaw|Teeth|Tongue|Eye|Ear|Lip|Cheek|Nose|Brow|Face|Chin|Mouth|Temple|Forehead|Lid|Nostril|Neck_|Throat", bone):
        unmapped.add(bone)
    return "Head"      # everything on the head rides with it; the face itself moves by blendshape


arm_data = bpy.data.armatures.new("Rain")
skeleton = bpy.data.objects.new("Rain", arm_data)
coll.objects.link(skeleton)
bpy.ops.object.select_all(action="DESELECT")
view_layer.objects.active = skeleton
skeleton.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
children = {}
for name, parent, head in SKELETON:
    children.setdefault(parent, []).append(head)
for name, parent, head in SKELETON:
    eb = arm_data.edit_bones.new("mixamorig:" + name)
    eb.head = head
    kids = children.get(name)
    if kids and len(kids) == 1 and (kids[0] - head).length > 0.005:
        eb.tail = kids[0]
    elif name == "Hips":
        eb.tail = head + Vector((0, 0, 0.04))
    elif parent and (head - arm_data.edit_bones["mixamorig:" + parent].head).length > 0.005:
        eb.tail = head + (head - arm_data.edit_bones["mixamorig:" + parent].head).normalized() * 0.03
    else:
        eb.tail = head + Vector((0, 0, 0.03))
    if parent:
        eb.parent = arm_data.edit_bones["mixamorig:" + parent]
bpy.ops.object.mode_set(mode="OBJECT")
ENDS = ("HeadTop_End", "Toe_End", "Hand")   # tips carry no skin

for name, copy in copies.items():
    me = copy.data
    names = group_names[name]
    weights = []
    stray = 0
    for v in me.vertices:
        w = {}
        for g in v.groups:
            bone = names.get(g.group)
            if bone in deform and g.weight > 0:
                t = target_of(bone)
                w[t] = w.get(t, 0.0) + g.weight
        if not w:
            stray += 1
            w = {"Head": 1.0}
        total = sum(w.values())
        weights.append({k: x / total for k, x in w.items() if x / total > 0.002})
    copy.vertex_groups.clear()
    groups = {}
    for i, w in enumerate(weights):
        for bone, x in w.items():
            g = groups.get(bone) or groups.setdefault(bone, copy.vertex_groups.new(name="mixamorig:" + bone))
            g.add([i], x, "REPLACE")
    copy.parent = skeleton
    mod = copy.modifiers.new("Armature", "ARMATURE")
    mod.object = skeleton
    print("SKIN", name, "bones", len(groups), "unweighted", stray)
if unmapped:
    print("UNMAPPED deform bones sent to the head:", sorted(unmapped))

# ---------------------------------------------------------------------------------------------
# 4. Simple materials, and the export
# ---------------------------------------------------------------------------------------------
# Skin that lies just under the scarf is tucked further in. The film rig keeps the two apart with
# smoothing that does not survive the conversion, so in a new pose slivers of neck show through.
def tuck_under(skin, cover, reach=0.012, depth=0.007):
    from mathutils.bvhtree import BVHTree
    cm = cover.data
    tree = BVHTree.FromPolygons([v.co.copy() for v in cm.vertices], [tuple(p.vertices) for p in cm.polygons])
    me = skin.data
    # How far in each vertex goes: only where the cloth lies straight outside it, most where it is closest.
    amount = [0.0] * len(me.vertices)
    for v in me.vertices:
        hit, _normal, _index, dist = tree.ray_cast(v.co - v.normal * 0.002, v.normal, reach)
        if hit is not None:
            amount[v.index] = depth * (1.0 - (dist / reach) ** 2)
    # Spread the amounts over neighbouring vertices, so the tucked skin eases into the rest
    # with no step where the cloth ends.
    near = [[] for _ in me.vertices]
    for e in me.edges:
        a, b = e.vertices
        near[a].append(b)
        near[b].append(a)
    # Vertices on the mesh's open border stay put: the head and the body meet along one at the base
    # of the neck, and moving the two sides by different amounts opens a crack between them.
    uses = {}
    for poly in me.polygons:
        for key in poly.edge_keys:
            uses[key] = uses.get(key, 0) + 1
    border = {i for key, n in uses.items() if n == 1 for i in key}
    for _ in range(4):
        for i in border:
            amount[i] = 0.0
        amount = [(amount[i] + sum(amount[n] for n in near[i])) / (1 + len(near[i])) if near[i] else amount[i] for i in range(len(amount))]
    for i in border:
        amount[i] = 0.0
    moved = {v.index: -v.normal * amount[v.index] for v in me.vertices if amount[v.index] > 1e-5}
    keys = me.shape_keys.key_blocks if me.shape_keys else None
    for i, d in moved.items():
        me.vertices[i].co += d
        if keys:
            for k in keys:
                k.data[i].co += d
    print("TUCK", skin.name, "under", cover.name, len(moved), "vertices")


tuck_under(copies["body"], copies["scarf"])
tuck_under(copies["head"], copies["scarf"])


def material(name, roughness, image=None, colour=(1, 1, 1, 1), emission=None, alpha=None):
    mat = bpy.data.materials.new("Rain_" + name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Base Color"].default_value = colour
    if roughness >= 1.0:
        # Fully matte: no mirror-like glint at all. The eyes need this, or looking up into the
        # lights washes the iris white; their painted highlight dots give the sparkle instead.
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
    if image:
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        mat.node_tree.nodes.active = tex
    if emission:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = 1.0
    if alpha is not None:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


for name, copy in copies.items():
    me = copy.data
    for layer in [l for l in me.uv_layers if l.name != "bake"]:
        me.uv_layers.remove(layer)
    for attr in list(me.color_attributes):
        me.color_attributes.remove(attr)
    roughness = PARTS[name][1]
    if name == "eye_cornea":
        mat = material(name, roughness, colour=(1, 1, 1, 1), alpha=0.08)
    elif name == "eye_dots":
        mat = material(name, roughness, colour=(1, 1, 1, 1), emission=(1, 1, 1, 1))
    else:
        mat = material(name, roughness, image=textures[name])
    me.materials.clear()
    me.materials.append(mat)
    for poly in me.polygons:
        poly.material_index = 0
        poly.use_smooth = True

for o in list(bpy.data.objects):
    if o.name not in coll.objects:
        o.hide_render = True
        o.hide_viewport = True
        o.hide_set(True) if o.name in view_layer.objects else None

bpy.ops.object.select_all(action="DESELECT")
for o in coll.objects:
    o.select_set(True)
view_layer.objects.active = skeleton
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
                          export_morph=True, export_morph_normal=True, export_skins=True, export_animations=False,
                          export_image_format="JPEG", export_image_quality=88)
verts = sum(len(c.data.vertices) for c in copies.values())
print("WROTE", OUT, f"{os.path.getsize(OUT) / 1e6:.1f} MB", "vertices", verts, "bones", len(arm_data.bones))

if CHECK:
    head = at("DEF-Head")
    cam = bpy.data.objects.new("CheckCam", bpy.data.cameras.new("CheckCam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 120
    cam.location = (head.x + 0.1, head.y - 1.05, head.z + 0.1)
    cam.rotation_euler = (Vector((head.x, head.y - 0.05, head.z + 0.075)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    w, h = 300, 300
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    scene.render.image_settings.file_format = "PNG"
    tiles = [("neutral", {})] + [(s, {s: 1}) for s in SHAPES]
    tiles = [t for t in tiles if not t[0].endswith("Right") or t[0].startswith("eyeLook")]
    tiles.append(("jawOpen+mouthClose", {"jawOpen": 1, "mouthClose": 1}))
    cols = 8
    rows = (len(tiles) + cols - 1) // cols
    sheet = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
    for i, (label, values) in enumerate(tiles):
        for copy in copies.values():
            if copy.data.shape_keys:
                for k in copy.data.shape_keys.key_blocks[1:]:
                    k.value = values.get(k.name, 0)
        path = os.path.join(WORK, f"_tile_{i}.png")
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
    print("CHECK", [f"{i}:{t[0]}" for i, t in enumerate(tiles)])
