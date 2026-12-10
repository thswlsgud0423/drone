#!/usr/bin/env python3
"""Build the Gazebo world from sim/world.json.

Takes PX4's own default world (physics, sensors, GPS origin, lighting) and adds
the field objects as static models with real collision shapes, so the drone
can hit them. Writes <PX4>/Tools/simulation/gz/worlds/flightfield.sdf.

    python3 sim/make_world.py /workspaces/PX4-Autopilot
"""
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def rgba(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return f"{r:.3f} {g:.3f} {b:.3f} 1"


def shape(name, pose, geom, color):
    mat = f"<material><ambient>{rgba(color)}</ambient><diffuse>{rgba(color)}</diffuse></material>"
    return (f'<collision name="{name}_c"><pose>{pose}</pose><geometry>{geom}</geometry></collision>'
            f'<visual name="{name}_v"><pose>{pose}</pose><geometry>{geom}</geometry>{mat}</visual>')


def box(sx, sy, sz):
    return f"<box><size>{sx} {sy} {sz}</size></box>"


def cyl(r, h):
    return f"<cylinder><radius>{r}</radius><length>{h}</length></cylinder>"


def model_sdf(i, o):
    x, y, z = o["pos"]
    yaw = math.radians(o.get("yaw", 0))
    t, s, color = o["type"], o["size"], o.get("color", "#888888")
    parts = []
    if t == "pad":
        return ""   # drawn in the browser only: the drone spawns on it, so no collision shape
    if t == "box":
        parts.append(shape("b", f"0 0 {s[2] / 2} 0 0 0", box(*s), color))
    elif t in ("cylinder", "windsock"):
        parts.append(shape("c", f"0 0 {s[1] / 2} 0 0 0", cyl(s[0], s[1]), color))
    elif t == "gate":
        w, d, h = s
        post = 0.15
        parts.append(shape("l", f"{-w / 2} 0 {h / 2} 0 0 0", box(post * 2, d, h), color))
        parts.append(shape("r", f"{w / 2} 0 {h / 2} 0 0 0", box(post * 2, d, h), color))
        parts.append(shape("t", f"0 0 {h} 0 0 0", box(w + post * 2, d, post * 2), color))
    elif t == "tree":
        r, h = s
        trunk_h = h * 0.35
        parts.append(shape("trunk", f"0 0 {trunk_h / 2} 0 0 0", cyl(0.25, trunk_h), "#6b4a2f"))
        # Canopy is a cone in the browser; a cylinder of 70 % radius is close enough for collisions.
        canopy_h = h - trunk_h
        parts.append(shape("canopy", f"0 0 {trunk_h + canopy_h / 2} 0 0 0", cyl(r * 0.7, canopy_h), "#2f6b3a"))
    else:
        raise ValueError(f"unknown object type {t}")
    return (f'<model name="obj{i}_{t}"><static>true</static><pose>{x} {y} {z} 0 0 {yaw:.4f}</pose>'
            f'<link name="link">{"".join(parts)}</link></model>')


def wind_settings(world):
    w = dict(world.get("wind", {}))
    if os.environ.get("WIND", "") != "":
        w["speed"] = float(os.environ["WIND"])
        if w["speed"] == 0:
            w["gust"] = 0.0   # WIND=0: dead calm
    w.setdefault("speed", 0.0)
    w.setdefault("from_deg", 240)
    w.setdefault("gust", 0.3)
    return w


def wind_sdf(w):
    """Gazebo wind: mean velocity plus gusts (WindEffects system). The drone feels it
    as a drag force on its body relative to the moving air, as in reality."""
    # wind blowing FROM from_deg (compass) moves air TOWARDS from_deg + 180; ENU vector:
    to = math.radians(w["from_deg"] + 180)
    vx, vy = w["speed"] * math.sin(to), w["speed"] * math.cos(to)
    g = max(0.0, float(w["gust"]))
    return f"""
    <wind><linear_velocity>{vx:.3f} {vy:.3f} 0</linear_velocity></wind>
    <plugin filename="gz-sim-wind-effects-system" name="gz::sim::systems::WindEffects">
      <force_approximation_scaling_factor>0.15</force_approximation_scaling_factor>
      <horizontal>
        <magnitude>
          <time_for_rise>4</time_for_rise>
          <sin><amplitude_percent>{g * 0.6:.3f}</amplitude_percent><period>23</period></sin>
          <noise type="gaussian"><mean>0</mean><stddev>{0.02 + g * 0.05:.3f}</stddev></noise>
        </magnitude>
        <direction>
          <time_for_rise>20</time_for_rise>
          <sin><amplitude>12</amplitude><period>47</period></sin>
          <noise type="gaussian"><mean>0</mean><stddev>{0.5 + g * 4:.3f}</stddev></noise>
        </direction>
      </horizontal>
      <vertical>
        <noise type="gaussian"><mean>0</mean><stddev>{0.02 + g * 0.08:.3f}</stddev></noise>
      </vertical>
    </plugin>
"""


def default_systems(px4):
    """PX4's default world lists no <plugin>s: Gazebo then loads PX4's server.config systems
    (physics, sensors, scene broadcaster...). Once the world names any plugin (here wind),
    Gazebo skips those defaults, so the world must list them itself."""
    path = os.path.join(px4, "Tools", "simulation", "gz", "server.config")
    with open(path, encoding="utf-8") as f:
        cfg = re.sub(r"<!--.*?-->", "", f.read(), flags=re.S)
    plugins = re.findall(r"<plugin\b[^>]*?(?:/>|>.*?</plugin>)", cfg, flags=re.S)
    return "\n".join("    " + re.sub(r'\s+entity_(?:name|type)="[^"]*"', "", p) for p in plugins) + "\n"


def enable_wind_on_x500(px4):
    """Let the wind act on the x500 body (PX4's model does not opt in by default)."""
    path = os.path.join(px4, "Tools", "simulation", "gz", "models", "x500_base", "model.sdf")
    with open(path, encoding="utf-8") as f:
        sdf = f.read()
    if "<enable_wind>" in sdf:
        return
    new, n = re.subn(r'(<link name="base_link">)', r"\1<enable_wind>true</enable_wind>", sdf, count=1)
    if n:
        with open(path, "w", encoding="utf-8") as f:
            f.write(new)


def main():
    px4 = sys.argv[1] if len(sys.argv) > 1 else "/workspaces/PX4-Autopilot"
    worlds = os.path.join(px4, "Tools", "simulation", "gz", "worlds")
    with open(os.path.join(HERE, "world.json"), encoding="utf-8") as f:
        world = json.load(f)
    with open(os.path.join(worlds, "default.sdf"), encoding="utf-8") as f:
        sdf = f.read()
    name = world["name"]
    sdf = re.sub(r'<world name="[^"]+"', f'<world name="{name}"', sdf, count=1)
    w = wind_settings(world)
    models = "\n".join(m for m in (model_sdf(i, o) for i, o in enumerate(world["objects"])) if m)
    extra = models + "\n"
    if w["speed"] > 0 or w["gust"] > 0:
        extra = default_systems(px4) + wind_sdf(w) + extra
        enable_wind_on_x500(px4)
    idx = sdf.rfind("</world>")
    sdf = sdf[:idx] + extra + sdf[idx:]
    out = os.path.join(worlds, f"{name}.sdf")
    with open(out, "w", encoding="utf-8") as f:
        f.write(sdf)
    # the flight deck shows the wind that is actually in the simulation
    os.makedirs(os.path.join(os.path.dirname(HERE), "logs"), exist_ok=True)
    with open(os.path.join(os.path.dirname(HERE), "logs", "wind.json"), "w", encoding="utf-8") as f:
        json.dump(w, f)
    print(f"wrote {out} ({len(world['objects'])} objects, wind {w['speed']} m/s from {w['from_deg']} deg)")


if __name__ == "__main__":
    main()
