"""Make Rain's head and body one surface where they meet at the base of the neck.

The two are separate meshes. Each works out its own normals, so along the join the light falls
differently on either side, and the two edges sit a hundredth of a millimetre apart and follow
the bones by slightly different amounts, so a hairline shows above the scarf's knot. This gives
every pair of touching vertices the same place, the same bone weights and the same normal,
and gives the body's skin the head's roughness so the two catch the light alike.
Run it on the exported file:

    python -P tools/rain/weld_join.py characters/rain/rain.glb

(-P keeps Python from picking up inspect.py in this folder in place of its own.)
"""
import json
import struct
import sys

import numpy as np

path = sys.argv[1]
data = bytearray(open(path, "rb").read())
magic, _version, _length = struct.unpack_from("<4sII", data, 0)
assert magic == b"glTF", "not a binary glTF file"
json_len, _ = struct.unpack_from("<II", data, 12)
doc = json.loads(data[20:20 + json_len])
bin_start = 20 + json_len + 8


KINDS = {5126: "<f4", 5121: "u1", 5123: "<u2"}
WIDTHS = {"VEC3": 3, "VEC4": 4}


def view(accessor_index):
    acc = doc["accessors"][accessor_index]
    kind, width = np.dtype(KINDS[acc["componentType"]]), WIDTHS[acc["type"]]
    bv = doc["bufferViews"][acc["bufferView"]]
    assert bv.get("byteStride", kind.itemsize * width) == kind.itemsize * width
    start = bin_start + bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    return np.frombuffer(data, dtype=kind, count=acc["count"] * width, offset=start).reshape(-1, width)


def parts(word):
    found = []
    for mesh in doc["meshes"]:
        if word in mesh["name"].lower():
            for prim in mesh["primitives"]:
                at = prim["attributes"]
                found.append(tuple(view(at[k]) for k in ("POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0")))
    return found


def key(p):
    return tuple(np.round(p / 2e-4).astype(np.int64))


sides = {"head": parts("rain-head"), "body": parts("rain-body")}
where = {name: {} for name in sides}
for name, prims in sides.items():
    for n, prim in enumerate(prims):
        for i, p in enumerate(prim[0]):
            where[name].setdefault(key(p), []).append((n, i))

welded = 0
for spot in where["head"].keys() & where["body"].keys():
    total = np.zeros(3)
    for name in sides:
        mean = np.mean([sides[name][n][1][i] for n, i in where[name][spot]], axis=0)
        total += mean / (np.linalg.norm(mean) or 1.0)
    total /= np.linalg.norm(total) or 1.0
    # The body's vertex is the one both sides copy: it has no face shapes that could move it.
    n0, i0 = where["body"][spot][0]
    place, joints, weights = (sides["body"][n0][k][i0].copy() for k in (0, 2, 3))
    for name in sides:
        for n, i in where[name][spot]:
            prim = sides[name][n]
            prim[0][i], prim[1][i], prim[2][i], prim[3][i] = place, total, joints, weights
            welded += 1


def material(word):
    mesh = next(m for m in doc["meshes"] if word in m["name"].lower())
    return doc["materials"][mesh["primitives"][0]["material"]]["pbrMetallicRoughness"]


material("rain-body")["roughnessFactor"] = material("rain-head").get("roughnessFactor", 1.0)

# The file is put back together, since the description may have changed length.
binary = bytes(data[bin_start - 8:])
text = json.dumps(doc, separators=(",", ":")).encode()
text += b" " * (-len(text) % 4)
out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(text) + len(binary)) + struct.pack("<II", len(text), 0x4E4F534A) + text + binary
open(path, "wb").write(out)
print(f"welded {welded} vertices at {len(where['head'].keys() & where['body'].keys())} places along the join")
