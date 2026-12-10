#!/usr/bin/env python3
"""Flight deck: fly the simulated drone from a browser tab, in 3D.

    source .venv/bin/activate
    python control/teleop_server.py
    -> Codespaces: Ports tab -> 8765 -> globe icon

PX4 + Gazebo compute the flight (real physics) in the Codespace. This server
streams the drone's position and attitude to the page 30 times a second; the
page draws the 3D field on your own PC's graphics (drone camera, chase,
pilot-on-the-ground and free views) and sends your keyboard or gamepad sticks
back, which go to PX4 as MAVLink MANUAL_CONTROL through MAVSDK.
If the page goes quiet for 0.5 s the sticks return to centre (the drone holds).

It listens on PX4's ground-station port (14550), so the RL scripts (port 14540)
can run at the same time and you can watch the policy fly in 3D.
"""
import argparse
import asyncio
import json
import os
import time

from aiohttp import WSMsgType, web
from mavsdk_grpc import System

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(ROOT, "control", "static")
WORLD = os.path.join(ROOT, "sim", "world.json")
WIND_NOW = os.path.join(ROOT, "logs", "wind.json")   # written by sim/make_world.py at sim start
NEUTRAL = {"x": 0.0, "y": 0.0, "z": 0.5, "r": 0.0}   # pitch, roll, throttle (0..1), yaw
PX4_SHELL_MODES = {"stabilized": "stabilized", "acro": "acro"}


class Deck:
    def __init__(self, url, takeoff_alt):
        self.url, self.takeoff_alt = url, takeoff_alt
        self.drone = System(port=50052)   # own mavsdk_server port, so RL scripts (50051) can run too
        self.sticks = dict(NEUTRAL)
        self.last_input = 0.0
        self.clients = set()
        self.pose = None
        self.telem = {"connected": False, "armed": False, "in_air": False, "mode": "-",
                      "alt": 0.0, "speed": 0.0, "vz": 0.0, "battery": None}
        self.tasks = []

    # ---- MAVSDK side -------------------------------------------------------
    async def start(self, _app):
        self.tasks.append(asyncio.ensure_future(self._main()))

    async def stop(self, _app):
        for t in self.tasks:
            t.cancel()

    def spawn(self, coro):
        self.tasks.append(asyncio.ensure_future(coro))

    async def _main(self):
        await self.drone.connect(system_address=self.url)
        await self.log("PX4 기다리는 중: " + self.url)
        async for s in self.drone.core.connection_state():
            if s.is_connected:
                break
        self.telem["connected"] = True
        await self.log("PX4 연결됨")
        for name, value in (("COM_RC_IN_MODE", 1), ("COM_RCL_EXCEPT", 4)):
            try:
                await self.drone.param.set_param_int(name, value)
            except Exception as e:
                await self.log(f"param {name} not set: {e}")
        # Realistic battery: about 18 minutes of hover, low-battery warnings and failsafe as on a real flight
        for name, value in (("SIM_BAT_DRAIN", 1100.0), ("SIM_BAT_MIN_PCT", 8.0)):
            try:
                await self.drone.param.set_param_float(name, value)
            except Exception as e:
                print(f"param {name} not set: {e}", flush=True)
        tel = self.drone.telemetry
        for setter in (tel.set_rate_position_velocity_ned, tel.set_rate_attitude_quaternion):
            try:
                await setter(50.0)
            except Exception as e:
                await self.log(f"telemetry rate: {e}")
        for coro in (self._t_armed(), self._t_in_air(), self._t_mode(), self._t_alt(),
                     self._t_pv(), self._t_att(), self._t_batt(), self._push_pose(),
                     self._push_telem(), self._send_sticks_forever()):
            self.spawn(coro)

    async def _send_sticks_forever(self):
        while True:
            s = self.sticks if time.monotonic() - self.last_input < 0.5 else NEUTRAL
            try:
                await self.drone.manual_control.set_manual_control_input(s["x"], s["y"], s["z"], s["r"])
            except Exception as e:
                await self.log(f"manual control send failed: {e}")
                await asyncio.sleep(1)
            await asyncio.sleep(0.04)

    async def _t_armed(self):
        async for v in self.drone.telemetry.armed():
            self.telem["armed"] = bool(v)

    async def _t_in_air(self):
        async for v in self.drone.telemetry.in_air():
            self.telem["in_air"] = bool(v)

    async def _t_mode(self):
        async for m in self.drone.telemetry.flight_mode():
            self.telem["mode"] = getattr(m, "name", str(m))

    async def _t_alt(self):
        async for p in self.drone.telemetry.position():
            self.telem["alt"] = round(p.relative_altitude_m, 2)

    async def _t_pv(self):
        async for pv in self.drone.telemetry.position_velocity_ned():
            p, v = pv.position, pv.velocity
            self.telem["speed"] = round((v.north_m_s ** 2 + v.east_m_s ** 2) ** 0.5, 2)
            self.telem["vz"] = round(-v.down_m_s, 2)
            self.pose = self.pose or {}
            self.pose.update(n=p.north_m, e=p.east_m, d=p.down_m,
                             vn=v.north_m_s, ve=v.east_m_s, vd=v.down_m_s)

    async def _t_att(self):
        async for q in self.drone.telemetry.attitude_quaternion():
            self.pose = self.pose or {}
            self.pose.update(qw=q.w, qx=q.x, qy=q.y, qz=q.z)

    async def _t_batt(self):
        async for b in self.drone.telemetry.battery():
            self.telem["battery"] = round(b.remaining_percent, 0)

    async def _push_pose(self):
        while True:
            if self.pose and "qw" in self.pose and "n" in self.pose and self.clients:
                thr = self.sticks["z"] if time.monotonic() - self.last_input < 0.5 else 0.5
                await self.send_all({"type": "pose", "t": time.time(), "thr": thr,
                                     "armed": self.telem["armed"], **self.pose})
            await asyncio.sleep(1 / 30)

    async def _push_telem(self):
        while True:
            await self.send_all({"type": "telem", **self.telem})
            await asyncio.sleep(0.2)

    async def _position_after_takeoff(self):
        t0 = time.monotonic()
        while time.monotonic() - t0 < 40:
            await asyncio.sleep(0.25)
            if self.telem["in_air"] and self.telem["alt"] > self.takeoff_alt * 0.9:
                await asyncio.sleep(1.0)
                await self.drone.manual_control.start_position_control()
                await self.log("이륙 완료 → 위치 유지 모드. 이제 스틱으로 조종하세요")
                return

    async def command(self, name):
        a, mc = self.drone.action, self.drone.manual_control
        try:
            if name == "takeoff":
                await a.set_takeoff_altitude(self.takeoff_alt)
                if not self.telem["armed"]:
                    await a.arm()
                await a.takeoff()
                self.spawn(self._position_after_takeoff())
            elif name == "arm":
                await a.arm()
            elif name == "position":
                await mc.start_position_control()
            elif name == "altitude":
                await mc.start_altitude_control()
            elif name in PX4_SHELL_MODES:
                # Stabilized / Acro are not in MAVSDK's API: ask PX4's own shell (SITL runs in tmux "px4")
                await self.px4_shell(f"commander mode {PX4_SHELL_MODES[name]}")
            elif name == "land":
                await a.land()
            elif name == "rtl":
                await a.return_to_launch()
            elif name == "disarm":
                await a.disarm()
            elif name == "kill":
                await a.kill()
            else:
                return await self.log(f"알 수 없는 명령 {name}")
            await self.log(f"{name}: 보냄")
        except Exception as e:
            await self.log(f"{name} 거부됨: {e}")

    async def px4_shell(self, line):
        proc = await asyncio.create_subprocess_exec("tmux", "send-keys", "-t", "px4", line, "Enter")
        if await proc.wait() != 0:
            raise RuntimeError("PX4 콘솔(tmux px4)을 찾지 못함")

    # ---- web side ----------------------------------------------------------
    async def log(self, text):
        print(text, flush=True)
        await self.send_all({"type": "log", "text": text})

    async def send_all(self, msg):
        data = json.dumps(msg)
        for ws in list(self.clients):
            try:
                await ws.send_str(data)
            except Exception:
                self.clients.discard(ws)

    async def ws_handler(self, request):
        ws = web.WebSocketResponse(heartbeat=10, compress=False)
        await ws.prepare(request)
        self.clients.add(ws)
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                m = json.loads(msg.data)
                if m.get("type") == "sticks":
                    self.sticks = {
                        "x": _clip(m.get("x", 0), -1, 1), "y": _clip(m.get("y", 0), -1, 1),
                        "z": _clip(m.get("z", 0.5), 0, 1), "r": _clip(m.get("r", 0), -1, 1)}
                    self.last_input = time.monotonic()
                elif m.get("type") == "cmd":
                    self.spawn(self.command(str(m.get("name"))))
        finally:
            self.clients.discard(ws)
        return ws


def _clip(v, lo, hi):
    return max(lo, min(hi, float(v)))


@web.middleware
async def revalidate(request, handler):
    """Page code changes between versions: make browsers check for a newer copy every time.
    The large assets (textures, sky, meshes, three.js) may be cached for a day."""
    resp = await handler(request)
    p = request.path
    if p.startswith("/static/assets/") or p.startswith("/static/vendor/"):
        resp.headers["Cache-Control"] = "public, max-age=86400"
    elif p != "/ws":
        resp.headers["Cache-Control"] = "no-cache"
    return resp


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="udpin://0.0.0.0:14550", help="PX4 ground-station port")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--takeoff-alt", type=float, default=3.0)
    a = ap.parse_args()
    deck = Deck(a.url, a.takeoff_alt)
    app = web.Application(middlewares=[revalidate])
    app.router.add_get("/", lambda r: web.FileResponse(os.path.join(STATIC, "index.html")))
    app.router.add_get("/world.json", lambda r: web.FileResponse(WORLD))
    app.router.add_get("/wind.json", lambda r: web.FileResponse(WIND_NOW) if os.path.exists(WIND_NOW)
                       else web.json_response({"speed": 0, "from_deg": 0, "gust": 0}))
    app.router.add_get("/ws", deck.ws_handler)
    app.router.add_static("/static", STATIC)
    app.on_startup.append(deck.start)
    app.on_cleanup.append(deck.stop)
    print(f"Flight deck on port {a.port}  (Codespaces: Ports tab -> {a.port} -> globe icon)", flush=True)
    web.run_app(app, host="0.0.0.0", port=a.port, print=None)


if __name__ == "__main__":
    main()
