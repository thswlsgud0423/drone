#!/usr/bin/env python3
"""Download the free (CC0) Poly Haven sky and surface textures and copy PX4's X500
meshes into control/static/assets, so the flight deck can draw a photo-real field.

    python3 sim/get_assets.py [/workspaces/PX4-Autopilot]

Runs in the Codespace (never on your PC). Safe to rerun: existing files are kept.
Sources: https://polyhaven.com (CC0), PX4 Tools/simulation/gz/models/x500_base (BSD-3).
"""
import gzip
import json
import os
import shutil
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "control", "static", "assets")
API = "https://api.polyhaven.com/files/"
UA = {"User-Agent": "drone-flight-deck-asset-fetch/1.0"}

HDRI = ("kloofendal_48d_partly_cloudy_puresky", "2k")
# name in the page -> Poly Haven texture id
TEXTURES = {
    "grass": "aerial_grass_rock",
    "lawn": "sparse_grass",
    "asphalt": "asphalt_02",
    "concrete": "concrete_floor_02",
    "blocks": "concrete_block_wall",
    "metal": "corrugated_iron_02",
    "planks": "brown_planks_03",
    "steel": "metal_plate",
    "bark": "bark_brown_02",
}
MODELS = ["shrub_02", "shrub_04"]


def get(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r, open(path + ".part", "wb") as f:
        shutil.copyfileobj(r, f)
    os.replace(path + ".part", path)
    return True


def files(asset_id):
    req = urllib.request.Request(API + asset_id, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main():
    px4 = sys.argv[1] if len(sys.argv) > 1 else "/workspaces/PX4-Autopilot"
    ok = True

    # sky (HDR image used for both the background and the lighting)
    name, res = HDRI
    try:
        url = files(name)["hdri"][res]["hdr"]["url"]
        get(url, os.path.join(OUT, "sky.hdr"))
        print("sky.hdr ok")
    except Exception as e:
        ok = False
        print(f"sky.hdr FAILED: {e}")

    # surfaces: colour, normal and AO/roughness/metal maps
    for key, tid in TEXTURES.items():
        try:
            j = files(tid)
            res = "2k" if key in ("grass", "lawn") else "1k"
            maps = {"diff": j["Diffuse"][res]["jpg"]["url"], "nor": j["nor_gl"][res]["jpg"]["url"]}
            if "arm" in j:
                maps["arm"] = j["arm"][res]["jpg"]["url"]
            elif "Rough" in j:
                maps["rough"] = j["Rough"][res]["jpg"]["url"]
            for m, url in maps.items():
                get(url, os.path.join(OUT, "tex", f"{key}_{m}.jpg"))
            print(f"texture {key} ({tid}) ok: {', '.join(maps)}")
        except Exception as e:
            ok = False
            print(f"texture {key} ({tid}) FAILED: {e}")

    # bushes (small glTF models)
    for mid in MODELS:
        try:
            g = files(mid)["gltf"]["1k"]["gltf"]
            d = os.path.join(OUT, "models", mid)
            get(g["url"], os.path.join(d, f"{mid}.gltf"))
            for rel, inc in g.get("include", {}).items():
                get(inc["url"], os.path.join(d, rel))
            print(f"model {mid} ok")
        except Exception as e:
            ok = False
            print(f"model {mid} FAILED: {e}")

    # the real X500 meshes from PX4 (the same ones Gazebo uses), gzip copies for fast loading
    src = os.path.join(px4, "Tools", "simulation", "gz", "models", "x500_base", "meshes")
    dst = os.path.join(OUT, "x500")
    os.makedirs(dst, exist_ok=True)
    for fn in ("NXP-HGD-CF.dae", "5010Base.dae", "5010Bell.dae", "1345_prop_ccw.stl", "1345_prop_cw.stl", "CF.png"):
        s, d = os.path.join(src, fn), os.path.join(dst, fn)
        if not os.path.exists(s):
            ok = False
            print(f"x500 {fn} missing in {src}")
            continue
        if not os.path.exists(d):
            shutil.copy2(s, d)
        if not fn.endswith(".png") and not os.path.exists(d + ".gz"):
            with open(d, "rb") as fi, gzip.open(d + ".gz", "wb", compresslevel=6) as fo:
                shutil.copyfileobj(fi, fo)
    print("x500 meshes ok")
    print("ASSETS OK" if ok else "ASSETS INCOMPLETE (the page falls back to simple shapes for missing items)")


if __name__ == "__main__":
    main()
