"""Moves one face control at a time and reports how far the head mesh moves.

    blender -b <rain.blend> --python tools/rain/probe.py
"""
import bpy
import numpy as np

rig = bpy.data.objects["RIG-rain"]
head = bpy.data.objects["GEO-rain-head"]
for o in bpy.data.objects:
    for m in o.modifiers:
        if m.type == "SUBSURF":
            m.show_viewport = False
            m.show_render = False


def coords():
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = head.evaluated_get(dg).data
    a = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


FACE = ["MSTR-Jaw", "MSTR-Mouth", "MSTR-LowerLip", "MSTR-UpperLip", "ACT-Lips_Corner.L", "ACT-Eyelid_Upper.L", "ACT-Eyelid_Lower.L",
        "MSTR-Eyebrow.L", "ACT-Lip_Roll_Upper", "ACT-Lip_Roll_Lower", "SK-Lip_Puff_Upper", "SK-Cheek_Puff.L", "ACT-Sneer.L",
        "ACT-Cheek_Outer.L", "ACT-Cheek_Inner.L", "ACT-Eyering_Upper.L"]
for n in FACE:
    pb = rig.pose.bones[n]
    print("CTRL", n, "lockloc", tuple(pb.lock_location), "lockrot", tuple(pb.lock_rotation), "mode", pb.rotation_mode,
          "len", round(pb.bone.length, 3), "cons", [c.type for c in pb.constraints][:4])
base = coords()
print("BASE verts", len(base), "autoexec_fail", bpy.app.autoexec_fail)
tests = []
for n in FACE:
    pb = rig.pose.bones[n]
    for ch in range(3):
        if not pb.lock_location[ch]:
            for sign in (1, -1):
                pb.location[ch] = sign * 0.02
                d = np.linalg.norm(coords() - base, axis=1)
                tests.append((n, "loc", ch, sign * 0.02, float(d.max()), int((d > 1e-4).sum())))
                pb.location[ch] = 0
    if n == "MSTR-Jaw":
        for ch in range(3):
            if not pb.lock_rotation[ch]:
                if pb.rotation_mode == "QUATERNION":
                    pb.rotation_mode = "XYZ"
                for sign in (1, -1):
                    pb.rotation_euler[ch] = sign * 0.3
                    d = np.linalg.norm(coords() - base, axis=1)
                    tests.append((n, "rot", ch, sign * 0.3, float(d.max()), int((d > 1e-4).sum())))
                    pb.rotation_euler[ch] = 0
for t in tests:
    print("TEST %-22s %s%d %+.2f  max=%.4f  moved=%d" % t)
