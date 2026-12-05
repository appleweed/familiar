import bpy, re
rig = bpy.data.objects["RIG-rain"]
print("COLLS", [(c.name, c.is_visible, len(c.bones)) for c in rig.data.collections_all])
head = rig.data.bones.get("DEF-Head") or next(b for b in rig.data.bones if b.name.lower().endswith("head"))
print("HEADBONE", head.name, head.head_local[:])
for c in rig.data.collections_all:
    if re.search(r"face|mouth|eye|brow|lip|head", c.name, re.I):
        print("COLL", c.name, [b.name for b in c.bones][:120])
for pb in rig.pose.bones:
    keys = [k for k in pb.keys() if not k.startswith("_")]
    if keys and re.search(r"Properties|Head|Face|Mouth|Eye|Jaw", pb.name):
        print("PROPS", pb.name, {k: (round(pb[k], 2) if isinstance(pb[k], float) else pb[k]) for k in keys if isinstance(pb[k], (int, float))})
txt = bpy.data.texts["ReadMe.txt"].as_string()
print("README", txt[:1500])
